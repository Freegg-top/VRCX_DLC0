//! 安卓通知：权限、渠道、实时事件 → 系统通知、点击回到应用并跳页。
//!
//! 分工（桌面分发器一行不动）：
//! - **管道复用**：`runtime-host-desktop` 的 `NotificationDispatcher` 仍然是唯一
//!   的活动事件出口（活动过滤、免打扰、隐私锁、群组 / 世界名补全全部沿用）；
//! - **投递自建**：桌面往 Windows 走 `DesktopNotifier`（toast），移动端在这里
//!   实现同一个 trait，落到 `tauri_plugin_notification` 的安卓通知上；
//! - **点击路由自建**：整机只维护**一个**通知槽（固定 id，新通知替换旧通知），
//!   用户点通知时插件触发 `actionPerformed`，本模块取出那次投递的路由目标入
//!   pending 队列并广播 `mobileNotificationActivation`（空 payload 信号，与桌面
//!   `desktopNotificationActivated` 一致）；前端收到事件或启动时调
//!   `app__mobile_notification_activation_take`（take 语义）拿目标并跳页。
//!
//!   为什么是「一个槽」：`tauri-plugin-notification` 2.8.1 的安卓端回传点击时
//!   不带原通知 JSON（Kotlin 侧 `sourceJson` 没有赋值），拿不到通知 id / `extra`；
//!   一次只显示一条时，「最后一次投递的路由目标」与用户点的那条通知精确对应。
//!   插件将来修好回传后会自动改用 `extra` 里的 payload（代码里两条路径都在）。
//!
//!   点击监听在 [`after_setup`] 里注册（不能更早：`.build()` 阶段安卓插件实例还在
//!   主线程队列里没 load，注册会被拒绝且那时 tracing 还没初始化、失败不可见）。
//!   每一步都有 INFO 日志（投递 / 点击 / payload / 回退 / 入队 / take），排查时
//!   直接过滤 `mobile notification` 即可。
//!
//! ## 冷启动点击（进程被杀后点通知）
//! 这条路径上 Kotlin 插件在 `load()` 里就把 `actionPerformed` 发完了（早于本模块的
//! 监听注册），所以点击事件本身接不到。绕开方式：
//! 1. **投递即持久化**：`post()` 成功后把这次的路由写进 configs（键
//!    [`ACTIVATION_CONFIG_KEY_PREFIX`] + 通知 id，见 [`write_persisted_activation`]），
//!    进程被杀也不丢；
//! 2. **启动时读 intent**：`mobile::launch_intent` 在 setup 之后从 Activity 的启动
//!    intent 里读插件常量 `"NotificationId"` extra（`tauri-plugin-notification`
//!    `TauriNotificationManager.NOTIFICATION_INTENT_KEY`，值就是我们投递时的通知 id），
//!    命中 [`MOBILE_NOTIFICATION_ID`] 就把持久化的路由**入队**（走 [`queue_activation`]），
//!    前端冷启动的那次 take 就能拿到；
//! 3. **运行中补一次**：进程没死但重启过界面（或者启动时没带 intent、之后用户又从
//!    通知栏点进来）时，`on_action` 的 payload / `lastPosted` 两条都是空，退回
//!    configs 里的持久化路由（同样一次消费）。
//!
//! 第 1 波已验证的三条路径不受影响：payload → `lastPosted` → 无目标，优先级不变；
//! 持久化只是两者都拿不到时的第三条回退。
//!
//! 渠道（Android 8+）：`realtime`（好友 / 邀请 / 通知等实时活动）、`auth`（登录
//! 失效）、`background`（后台同步结果，暂时没有发送方，保留给后续波次）。
//!
//! 通知权限：Android 13+ 的 `POST_NOTIFICATIONS` 由插件运行时申请；未授权时
//! 发送侧直接跳过（不刷错误日志），权限拿到后下一条通知自动恢复。

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::{NotificationExt, PermissionState};
use vrcx_0_runtime_host_desktop::notification::{
    DesktopNotificationAction, DesktopNotificationTarget, DesktopNotifier,
};

use crate::state::AppState;

/// 通知渠道 id。前端 / Rust 侧发通知时用 `NotificationBuilder::channel_id` 指定。
/// 渠道是 Android 8+ 的概念，其他目标只是普通字符串（移动壳在桌面目标下不运行）。
pub(crate) const CHANNEL_REALTIME: &str = "realtime";
pub(crate) const CHANNEL_AUTH: &str = "auth";
pub(crate) const CHANNEL_BACKGROUND: &str = "background";

/// 通知点击事件名（前端按 `MobileNotificationActivation` 解析）。
pub(crate) const NOTIFICATION_ACTIVATION_EVENT: &str = "mobileNotificationActivation";
/// 通知 `extra` 里保存路由目标的键。
const NOTIFICATION_ACTIVATION_EXTRA: &str = "vrcxActivation";

/// 通知点击后的目标（等价于桌面 `DesktopNotificationTarget`，但可序列化 +
/// 能进 `specta` 类型表，安卓侧要把它塞进通知 `extra` 再读回来）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MobileNotificationTarget {
    OpenUserProfile {
        #[serde(rename = "userId")]
        user_id: String,
    },
    OpenGroupProfile {
        #[serde(rename = "groupId")]
        group_id: String,
    },
    OpenLocation {
        location: String,
    },
}

/// 一次通知点击（pending 队列的元素 / 前端事件的 payload）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileNotificationActivation {
    /// 通知所属账号（多账号下决定前端切到哪个账号的资料页）。
    pub owner_user_id: String,
    pub target: MobileNotificationTarget,
}

impl MobileNotificationActivation {
    fn from_action(action: &DesktopNotificationAction) -> Self {
        let target = match &action.target {
            DesktopNotificationTarget::OpenUserProfile { user_id } => {
                MobileNotificationTarget::OpenUserProfile {
                    user_id: user_id.clone(),
                }
            }
            DesktopNotificationTarget::OpenGroupProfile { group_id } => {
                MobileNotificationTarget::OpenGroupProfile {
                    group_id: group_id.clone(),
                }
            }
            DesktopNotificationTarget::OpenLocation { location } => {
                MobileNotificationTarget::OpenLocation {
                    location: location.clone(),
                }
            }
        };
        Self {
            owner_user_id: action.owner_user_id.as_str().to_string(),
            target,
        }
    }
}

/// 待消费的通知点击（进程级）。与桌面的 pending 语义一致：只保留最新的一条，
/// 避免用户连点几条通知后前端依次弹出好几个页面。
static PENDING_ACTIVATION: Mutex<Option<MobileNotificationActivation>> = Mutex::new(None);
/// 当前「那一条」移动通知的 id：整机只维护一个通知槽（见 [`post`]）。
///
/// 这个值也会出现在通知点击的 PendingIntent extra 里（插件常量 `"NotificationId"`），
/// 冷启动时 `mobile::launch_intent` 就是靠它认出「这次启动来自点通知」。
pub(crate) const MOBILE_NOTIFICATION_ID: i32 = 74_001;
/// 最近一次成功投递的通知携带的路由目标（`None` = 该通知没有跳页目标）。
///
/// `tauri-plugin-notification` 2.8.1 在安卓上回传的点击事件不带原通知 JSON
/// （Kotlin 侧 `sourceJson` 没有赋值），拿不到 `extra` / 通知 id；既然整机
/// 只有一个通知槽，点击时用「最后一次投递的路由目标」就是精确的对应关系。
static LAST_POSTED_ACTIVATION: Mutex<Option<MobileNotificationActivation>> = Mutex::new(None);

/// 路由目标的紧凑描述（日志用，不含全量字段）。
fn describe_activation(activation: &MobileNotificationActivation) -> String {
    let (kind, id) = match &activation.target {
        MobileNotificationTarget::OpenUserProfile { user_id } => ("user", user_id.as_str()),
        MobileNotificationTarget::OpenGroupProfile { group_id } => ("group", group_id.as_str()),
        MobileNotificationTarget::OpenLocation { location } => ("location", location.as_str()),
    };
    format!("owner={} {kind}={id}", activation.owner_user_id)
}

/// 取走待处理的点击目标（没有则 `None`）。
pub(crate) fn take_pending_activation() -> Option<MobileNotificationActivation> {
    let activation = PENDING_ACTIVATION.lock().ok()?.take();
    match activation.as_ref() {
        Some(activation) => tracing::info!(
            route = %describe_activation(activation),
            "mobile notification activation taken"
        ),
        None => tracing::info!("mobile notification activation taken: none pending"),
    }
    activation
}

fn take_last_posted_activation() -> Option<MobileNotificationActivation> {
    LAST_POSTED_ACTIVATION.lock().ok()?.take()
}

/// 点击路由的回退顺序（第 1 波语义不变，第 2 波只在末尾补一条）：
/// 插件回传的 payload → 内存里的「最后一次投递」→ configs 里的持久化路由。
///
/// 两个回退都用 `FnOnce` 传进来，没走到就不执行（持久化那条要读 configs，
/// 不应该为每次普通点击都付一次数据库查询）。
fn resolve_tap_activation(
    from_payload: Option<MobileNotificationActivation>,
    take_last_posted: impl FnOnce() -> Option<MobileNotificationActivation>,
    take_persisted: impl FnOnce() -> Option<MobileNotificationActivation>,
) -> (Option<MobileNotificationActivation>, &'static str) {
    if let Some(activation) = from_payload {
        return (Some(activation), "payload");
    }
    if let Some(activation) = take_last_posted() {
        return (Some(activation), "lastPosted");
    }
    if let Some(activation) = take_persisted() {
        return (Some(activation), "persisted");
    }
    (None, "none")
}

/// 持久化路由的 configs 键前缀（完整键 = `<前缀>.<通知 id>`）。
///
/// `vrcx_0_contracts::resolve_config_key` 会把它规整成
/// `config:vrcx_mobilenotificationactivation.<id>`（全小写），值是一段 JSON
/// （[`PersistedMobileNotificationActivation`]）。用 configs 而不是新文件 / 新表：
/// 移动壳已经有这套存储（`app__config_set_values` / `ConfigStore`），不需要新依赖。
const ACTIVATION_CONFIG_KEY_PREFIX: &str = "mobileNotificationActivation";

fn activation_config_key(notification_id: i32) -> String {
    format!("{ACTIVATION_CONFIG_KEY_PREFIX}.{notification_id}")
}

/// 落盘的「那一条通知的跳页目标」。
///
/// 只在**冷启动**这条路径上用（见模块文档）：投递成功时写入，点击消费时删除。
/// `notification_id` 冗余存在值里，读回时和键里的 id 互相校验，避免不同槽位的
/// 数据串台。
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedMobileNotificationActivation {
    notification_id: i32,
    activation: MobileNotificationActivation,
}

fn encode_persisted_activation(
    notification_id: i32,
    activation: &MobileNotificationActivation,
) -> Result<String, String> {
    serde_json::to_string(&PersistedMobileNotificationActivation {
        notification_id,
        activation: activation.clone(),
    })
    .map_err(|error| format!("encode the persisted mobile notification route: {error}"))
}

fn decode_persisted_activation(
    raw: &str,
    expected_notification_id: i32,
) -> Result<MobileNotificationActivation, String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err("empty persisted mobile notification route".into());
    }
    let payload: PersistedMobileNotificationActivation = serde_json::from_str(raw)
        .map_err(|error| format!("decode the persisted mobile notification route: {error}"))?;
    if payload.notification_id != expected_notification_id {
        return Err(format!(
            "persisted mobile notification route belongs to notification {}, not {expected_notification_id}",
            payload.notification_id
        ));
    }
    Ok(payload.activation)
}

/// 投递成功后把路由写进 configs（`None` = 这条通知没有跳页目标，顺手清掉旧值）。
///
/// 有路由的通知写值；没有路由的通知（登录失效提醒等）**清掉**上一个槽位的值，
/// 否则用户点开「不该跳页」的旧通知时会被带到上一条通知的目标页。
fn write_persisted_activation(
    app: &AppHandle,
    notification_id: i32,
    activation: Option<&MobileNotificationActivation>,
) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let local_data = state.runtime_host().local_data();
    let key = activation_config_key(notification_id);
    match activation {
        Some(activation) => {
            let value = match encode_persisted_activation(notification_id, activation) {
                Ok(value) => value,
                Err(error) => {
                    tracing::warn!(%error, "failed to encode the mobile notification route");
                    return;
                }
            };
            match local_data
                .config_set_values(vec![vrcx_0_contracts::ConfigWriteEntry { key, value }])
            {
                Ok(()) => tracing::info!(
                    notification_id,
                    route = %describe_activation(activation),
                    "mobile notification route persisted"
                ),
                Err(error) => {
                    tracing::warn!(error = %error, "failed to persist the mobile notification route")
                }
            }
        }
        None => match local_data.config_remove_value(key) {
            Ok(_) => tracing::debug!(
                notification_id,
                "cleared the persisted mobile notification route"
            ),
            Err(error) => {
                tracing::warn!(error = %error, "failed to clear the persisted mobile notification route")
            }
        },
    }
}

/// 清掉持久化路由（不关心内容）。
fn clear_persisted_activation(app: &AppHandle, notification_id: i32) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if let Err(error) = state
        .runtime_host()
        .local_data()
        .config_remove_value(activation_config_key(notification_id))
    {
        tracing::warn!(error = %error, "failed to clear the persisted mobile notification route");
    }
}

/// 取走持久化的路由（**一次消费**：读出来就删掉，避免同一次点击被两条路径各跳一遍）。
fn take_persisted_activation(
    app: &AppHandle,
    notification_id: i32,
) -> Option<MobileNotificationActivation> {
    let state = app.try_state::<AppState>()?;
    let host = state.runtime_host();
    let raw = host.config_string(&activation_config_key(notification_id), "");
    if raw.trim().is_empty() {
        return None;
    }
    clear_persisted_activation(app, notification_id);
    match decode_persisted_activation(&raw, notification_id) {
        Ok(activation) => {
            tracing::info!(
                notification_id,
                route = %describe_activation(&activation),
                "mobile notification route restored from the config store"
            );
            Some(activation)
        }
        Err(error) => {
            tracing::warn!(%error, "ignored an unreadable persisted mobile notification route");
            None
        }
    }
}

/// 冷启动点击通知的落点：`mobile::launch_intent` 的探测线程读到 Activity 启动
/// intent 里的 `NotificationId` extra 后调用。
///
/// 命中当前通知槽（[`MOBILE_NOTIFICATION_ID`]）才继续：把持久化的路由入队，
/// 前端的首次 take / `mobileNotificationActivation` 事件都能拿到。
pub(crate) fn on_launch_notification_intent(app: &AppHandle, notification_id: i32) {
    if notification_id != MOBILE_NOTIFICATION_ID {
        tracing::info!(
            notification_id,
            slot = MOBILE_NOTIFICATION_ID,
            "ignored a launch intent carrying a foreign notification id"
        );
        return;
    }
    tracing::info!(
        notification_id,
        "mobile app was cold started by tapping the notification"
    );
    match take_persisted_activation(app, notification_id) {
        Some(activation) => queue_activation(app, activation),
        None => tracing::info!(
            notification_id,
            "no persisted route for the launch notification \
             (already consumed, or the post predates persistence)"
        ),
    }
}

fn queue_activation(app: &AppHandle, activation: MobileNotificationActivation) {
    tracing::info!(
        route = %describe_activation(&activation),
        "mobile notification activation queued"
    );
    if let Ok(mut slot) = PENDING_ACTIVATION.lock() {
        *slot = Some(activation);
    }
    // 与桌面 `desktopNotificationActivated` 同一套语义：事件只是「有东西可取」的
    // 信号（空 payload），真正的路由目标由前端调
    // `app__mobile_notification_activation_take` 取走（take 语义，只消费一次）。
    if let Err(error) = app.emit(NOTIFICATION_ACTIVATION_EVENT, serde_json::json!({})) {
        tracing::warn!(error = %error, "failed to emit the mobile notification activation");
    }
}

pub(crate) fn after_setup(app: &tauri::AppHandle) {
    // 点击监听必须在这里注册（不能更早）：
    // - 更早的 `.build()` 阶段（plugin setup）里安卓插件实例还在主线程队列里没 load，
    //   `run_mobile_plugin("registerListener")` 会被 "Plugin ... not initialized" 拒掉，
    //   而且那时 tracing 订阅者还没装，失败日志也看不到；
    // - `.setup()` 时插件已经 load 完成（同处调用的 `permission_state` /
    //   `create_channel` 都正常工作），注册一定成功且可观测。
    install_tap_listener(app);
    ensure_permission(app);

    #[cfg(target_os = "android")]
    create_android_channels(app);

    seed_android_notification_defaults(app);

    // 冷启动补跳：进程被杀后点通知时，Kotlin 插件在 `load()` 里就发完了
    // `actionPerformed`（那时上面的监听还没注册），只能从 Activity 的启动 intent
    // 读 `NotificationId` extra + configs 里持久化的路由还原这一次点击。
    // 放在最后：点击监听 / 渠道 / 默认值都就绪后再读，失败也不影响它们。
    super::launch_intent::start_launch_probe(app.clone(), MOBILE_NOTIFICATION_ID);
}

/// 安卓默认打开「桌面通知」投递条件。
///
/// `desktopToast` 在桌面的默认值是 `Never`（桌面弹窗只给显式开启的用户），
/// 但安卓上系统通知就是唯一出口，沿用 `Never` 会让实时通知永远不显示。
/// 这里只在**用户从未设置过**（configs 里没有该键）时写入 `Always`：
/// 用户之后在设置页改动照常生效，旧安卓安装升级后也能补上默认值。
fn seed_android_notification_defaults(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let host = state.runtime_host();
    let key = vrcx_0_contracts::resolve_config_key("desktopToast");
    match host.local_data().config_list_values() {
        Ok(entries) if entries.iter().any(|entry| entry.key == key) => return,
        Ok(_) => {}
        Err(error) => {
            tracing::warn!(error = %error, "failed to read notification preferences");
            return;
        }
    }
    let entries = vec![vrcx_0_contracts::ConfigWriteEntry {
        key,
        value: "Always".into(),
    }];
    match host.config_set_values(entries) {
        Ok(()) => tracing::info!("seeded the android desktop notification default"),
        Err(error) => tracing::warn!(error = %error, "failed to seed the notification default"),
    }
}

fn ensure_permission(app: &tauri::AppHandle) {
    match app.notification().permission_state() {
        Ok(PermissionState::Granted) => {
            tracing::info!("notification permission granted");
        }
        Ok(state) => {
            tracing::info!(?state, "notification permission not granted; requesting");
            request_permission(app);
        }
        Err(error) => {
            tracing::warn!(error = %error, "failed to read notification permission state");
        }
    }
}

fn request_permission(app: &tauri::AppHandle) {
    match app.notification().request_permission() {
        Ok(state) => tracing::info!(?state, "notification permission request finished"),
        Err(error) => tracing::warn!(error = %error, "failed to request notification permission"),
    }
}

/// 通知点击监听：安卓插件把用户点过的那条通知的原 JSON 回传，我们从 `extra`
/// 里取出路由目标；安卓 2.8.1 回传的 `notification` 是 null（`sourceJson` 未赋值），
/// 所以实际走「最后一次投递的路由目标」这条回退路径。只处理「点通知本体」
/// （`tap`），忽略划掉 / 动作按钮。
///
/// 注册时机见 [`after_setup`]：只能放在 `.setup()` 之后（插件已 load、tracing 已装）。
///
/// 冷启动（进程被杀后点通知）这条路径在 Kotlin `load()` 里就发完了 `actionPerformed`，
/// 这里接不到；由 `mobile::launch_intent` 读启动 intent + [`take_persisted_activation`]
/// 补齐（见模块文档）。本监听额外把持久化路由作为第三条回退，覆盖「进程没死但重启过
/// 界面 / 启动 intent 已消费、之后又从通知栏点进来」的情况。
#[cfg(target_os = "android")]
pub(crate) fn install_tap_listener(app: &tauri::AppHandle) {
    static INSTALLED: std::sync::Once = std::sync::Once::new();
    let mut install = false;
    INSTALLED.call_once(|| install = true);
    if !install {
        return;
    }
    tracing::info!("registering the mobile notification tap listener");
    let handle = app.clone();
    let result = app.notification().on_action(move |performed| {
        let has_notification = performed.notification().is_some();
        let has_extra = performed.notification().is_some_and(|notification| {
            notification
                .extra()
                .contains_key(NOTIFICATION_ACTIVATION_EXTRA)
        });
        tracing::info!(
            action_id = performed.action_id(),
            has_notification,
            has_extra,
            has_input = performed.input_value().is_some(),
            "mobile notification action received"
        );
        if performed.action_id() != "tap" {
            tracing::info!(
                action_id = performed.action_id(),
                "mobile notification action ignored (not a tap on the notification body)"
            );
            return;
        }
        // 先试插件回传的原通知 JSON（iOS / 未来版本插件可用），拿不到就退回
        // 「最后一次投递的路由目标」（安卓 2.8.1 的唯一可靠路径）；进程在投递之后
        // 被杀过时内存里已经没有那条记录了，再退回 configs 里的持久化路由。
        let from_payload = performed
            .notification()
            .and_then(|notification| notification.extra().get(NOTIFICATION_ACTIVATION_EXTRA))
            .and_then(|value| {
                serde_json::from_value::<MobileNotificationActivation>(value.clone()).ok()
            });
        let (activation, source) =
            resolve_tap_activation(from_payload, take_last_posted_activation, || {
                take_persisted_activation(&handle, MOBILE_NOTIFICATION_ID)
            });
        tracing::info!(
            source,
            has_notification,
            payload_target = source == "payload",
            fallback_target = source == "lastPosted" && activation.is_some(),
            persisted_target = source == "persisted" && activation.is_some(),
            route = activation.as_ref().map(describe_activation),
            "mobile notification tap route resolved"
        );
        let Some(activation) = activation else {
            // 没有路由目标的通知（登录失效提醒 / 桌面分发器没给出 action）：
            // 点开应用即可。
            tracing::info!(
                "mobile notification tap has no route target (the app is only brought to front)"
            );
            return;
        };
        queue_activation(&handle, activation);
        if source == "payload" || source == "lastPosted" {
            // 这次点击已经被内存里的状态接住了；同一个槽位的持久化路由随之过时
            // （插件在点击时就把那条通知撤掉了），顺手清掉，别留一条陈旧路由。
            // 放在入队之后：清 configs 不该拖慢跳页。
            clear_persisted_activation(&handle, MOBILE_NOTIFICATION_ID);
        }
    });
    match result {
        Ok(()) => tracing::info!("mobile notification tap listener registered"),
        Err(error) => {
            tracing::warn!(error = %error, "failed to register the notification tap listener")
        }
    }
}

#[cfg(not(target_os = "android"))]
pub(crate) fn install_tap_listener(_app: &tauri::AppHandle) {}

/// Android 8+ 必须先建渠道；插件在 Android 13+ 首次申请权限时也会用到默认渠道。
#[cfg(target_os = "android")]
fn create_android_channels(app: &tauri::AppHandle) {
    use tauri_plugin_notification::{Channel, Importance, Visibility};

    let channels = [
        (CHANNEL_REALTIME, "VRChat 实时", Importance::Default),
        (CHANNEL_AUTH, "登录与账号", Importance::High),
        (CHANNEL_BACKGROUND, "后台同步", Importance::Low),
    ];

    for (id, name, importance) in channels {
        let channel = Channel::builder(id, name)
            .description("VRCX_DLC0")
            .importance(importance)
            .visibility(Visibility::Private)
            .build();
        match app.notification().create_channel(channel) {
            Ok(()) => tracing::debug!(channel = id, "android notification channel ready"),
            Err(error) => {
                tracing::warn!(error = %error, channel = id, "failed to create notification channel")
            }
        }
    }
}

/// 桌面 `DesktopNotifier` 端口的移动实现：把活动通知投递到安卓通知栏。
///
/// 只由 `bootstrap::wire_runtime_host` 在移动壳里安装；桌面宿主有自己的
/// Windows toast 实现，互不影响。
pub(crate) struct MobileDesktopNotifier {
    app: AppHandle,
}

impl MobileDesktopNotifier {
    pub(crate) fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl DesktopNotifier for MobileDesktopNotifier {
    fn show(
        &self,
        title: &str,
        body: Option<&str>,
        _image: Option<&str>,
        play_sound: bool,
        _attention: bool,
        action: Option<&DesktopNotificationAction>,
    ) -> Result<(), String> {
        // 图片：桌面的 `local_image` 是本地缓存文件路径，安卓通知要 `asset://`
        // 或 `file://` URL 才能当大图标；转换链路由后续波次补，现在不传。
        let activation = action.map(MobileNotificationActivation::from_action);
        match activation.as_ref() {
            Some(activation) => tracing::info!(
                title,
                play_sound,
                route = %describe_activation(activation),
                "mobile notification delivery includes a route target"
            ),
            None => tracing::info!(
                title,
                play_sound,
                action_present = action.is_some(),
                "mobile notification delivery has no route target (tap will only open the app)"
            ),
        }
        post(
            &self.app,
            CHANNEL_REALTIME,
            title,
            body,
            play_sound,
            activation.as_ref(),
        )
    }
}

/// 登录失效提醒（`RuntimeHostActions::vrchat_auth_failed` 调用）。
pub(crate) fn post_auth_failure(app: &AppHandle, _reason: &str) {
    let body = "VRChat 登录状态已失效，请重新登录相关账号。";
    if let Err(error) = post(
        app,
        CHANNEL_AUTH,
        "VRCX_DLC0 需要重新登录",
        Some(body),
        true,
        None,
    ) {
        tracing::warn!(error = %error, "failed to post the auth failure notification");
    }
}

/// 投递一条系统通知。
///
/// 整机只维护**一个**移动通知槽（固定 id，新通知替换旧通知）：插件 2.8.1 的安卓
/// 点击事件不带原通知标识，只有「一次只显示一条」才能把点击精确映射回路由目标。
/// `activation` 在投递成功后写进 [`LAST_POSTED_ACTIVATION`]（前台 / 后台存活时点击
/// 消费）**并**持久化到 configs（进程被杀后冷启动点击消费）。
fn post(
    app: &AppHandle,
    channel: &str,
    title: &str,
    body: Option<&str>,
    play_sound: bool,
    activation: Option<&MobileNotificationActivation>,
) -> Result<(), String> {
    let title = title.trim();
    if title.is_empty() {
        return Ok(());
    }
    match app.notification().permission_state() {
        Ok(PermissionState::Granted) => {}
        Ok(state) => {
            tracing::debug!(?state, "notification skipped: permission not granted");
            return Ok(());
        }
        Err(error) => {
            tracing::debug!(error = %error, "notification skipped: permission state unavailable");
            return Ok(());
        }
    }

    let mut builder = app
        .notification()
        .builder()
        .id(MOBILE_NOTIFICATION_ID)
        .channel_id(channel)
        .title(title);
    if let Some(body) = body.map(str::trim).filter(|body| !body.is_empty()) {
        builder = builder.body(body);
    }
    if !play_sound {
        builder = builder.silent();
    }
    if let Some(activation) = activation {
        builder = builder.extra(NOTIFICATION_ACTIVATION_EXTRA, activation);
    }
    builder
        .show()
        .map_err(|error| format!("show android notification: {error}"))?;
    tracing::info!(
        channel,
        title,
        notification_id = MOBILE_NOTIFICATION_ID,
        has_activation = activation.is_some(),
        route = activation.map(describe_activation),
        "mobile notification posted"
    );
    if let Ok(mut slot) = LAST_POSTED_ACTIVATION.lock() {
        *slot = activation.cloned();
    }
    // 冷启动路径的唯一凭据：进程被杀后内存里的状态全丢，只有这里落盘的路由能还原。
    write_persisted_activation(app, MOBILE_NOTIFICATION_ID, activation);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn action() -> DesktopNotificationAction {
        DesktopNotificationAction::open_user_profile(
            &vrcx_0_core::OwnerId::new("usr_12345678-1234-1234-1234-1234567890ab"),
            "usr_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        )
        .expect("valid user action")
    }

    #[test]
    fn desktop_actions_convert_into_route_payloads() {
        let activation = MobileNotificationActivation::from_action(&action());
        assert_eq!(
            activation,
            MobileNotificationActivation {
                owner_user_id: "usr_12345678-1234-1234-1234-1234567890ab".into(),
                target: MobileNotificationTarget::OpenUserProfile {
                    user_id: "usr_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa".into(),
                },
            }
        );
    }

    #[test]
    fn activation_round_trips_through_the_notification_extra_payload() {
        let activation = MobileNotificationActivation::from_action(&action());
        let encoded = serde_json::to_value(&activation).expect("serialize activation");

        assert_eq!(encoded["target"]["kind"], "openUserProfile");
        assert_eq!(
            encoded["target"]["userId"],
            "usr_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
        );
        assert_eq!(
            serde_json::from_value::<MobileNotificationActivation>(encoded).expect("deserialize"),
            activation
        );
    }

    #[test]
    fn activation_descriptions_name_the_owner_and_the_target_kind() {
        let activation = MobileNotificationActivation::from_action(&action());
        assert_eq!(
            describe_activation(&activation),
            "owner=usr_12345678-1234-1234-1234-1234567890ab user=usr_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
        );
    }

    #[test]
    fn pending_activation_keeps_only_the_latest_tap() {
        let first = MobileNotificationActivation::from_action(&action());
        let second = MobileNotificationActivation {
            owner_user_id: first.owner_user_id.clone(),
            target: MobileNotificationTarget::OpenLocation {
                location: "wrld_12345678-1234-1234-1234-1234567890ab:12345".into(),
            },
        };
        *PENDING_ACTIVATION.lock().expect("pending slot") = Some(first);
        *PENDING_ACTIVATION.lock().expect("pending slot") = Some(second.clone());

        assert_eq!(take_pending_activation(), Some(second));
        assert!(take_pending_activation().is_none());
    }

    #[test]
    fn the_single_notification_slot_remembers_only_the_last_route() {
        let first = MobileNotificationActivation::from_action(&action());
        let second = MobileNotificationActivation {
            owner_user_id: first.owner_user_id.clone(),
            target: MobileNotificationTarget::OpenGroupProfile {
                group_id: "grp_12345678-1234-1234-1234-1234567890ab".into(),
            },
        };
        *LAST_POSTED_ACTIVATION.lock().expect("posted slot") = Some(first);
        *LAST_POSTED_ACTIVATION.lock().expect("posted slot") = Some(second.clone());

        // 点击消费一次；没有投递路由的通知把槽清成 None（点击只开应用）。
        assert_eq!(take_last_posted_activation(), Some(second));
        assert!(take_last_posted_activation().is_none());
        *LAST_POSTED_ACTIVATION.lock().expect("posted slot") = None;
        assert!(take_last_posted_activation().is_none());
    }

    #[test]
    fn the_persisted_route_uses_a_config_key_that_carries_the_notification_id() {
        let key = activation_config_key(MOBILE_NOTIFICATION_ID);
        assert_eq!(key, "mobileNotificationActivation.74001");
        // configs 存储会再做一次规整（`config:vrcx_` 前缀 + 全小写），键名规则要和
        // 前端 / 手写排查时看到的一致。
        assert_eq!(
            vrcx_0_contracts::resolve_config_key(&key),
            "config:vrcx_mobilenotificationactivation.74001"
        );
    }

    #[test]
    fn the_persisted_route_round_trips_through_its_config_value() {
        let activation = MobileNotificationActivation::from_action(&action());
        let raw = encode_persisted_activation(MOBILE_NOTIFICATION_ID, &activation)
            .expect("encode persisted route");

        // 值里带通知 id（与键互相校验）+ 完整目标，冷启动读回时不需要额外字段。
        assert!(raw.contains("\"notificationId\":74001"), "{raw}");
        assert_eq!(
            decode_persisted_activation(&raw, MOBILE_NOTIFICATION_ID)
                .expect("decode persisted route"),
            activation
        );
    }

    #[test]
    fn the_persisted_route_rejects_a_foreign_notification_id() {
        let activation = MobileNotificationActivation::from_action(&action());
        let raw = encode_persisted_activation(1_234, &activation).expect("encode persisted route");

        let error = decode_persisted_activation(&raw, MOBILE_NOTIFICATION_ID)
            .expect_err("a route for another notification slot must be rejected");
        assert!(error.contains("1234"), "{error}");
    }

    #[test]
    fn the_persisted_route_ignores_empty_and_corrupt_values() {
        assert!(decode_persisted_activation("", MOBILE_NOTIFICATION_ID).is_err());
        assert!(decode_persisted_activation("   ", MOBILE_NOTIFICATION_ID).is_err());
        assert!(decode_persisted_activation("not json", MOBILE_NOTIFICATION_ID).is_err());
        // 旧版本 / 未来版本多出来的字段不影响读回（serde 默认忽略未知字段）。
        let activation = MobileNotificationActivation::from_action(&action());
        let raw = encode_persisted_activation(MOBILE_NOTIFICATION_ID, &activation)
            .expect("encode persisted route");
        let extended = raw.replacen('{', "{\"postedAt\":123,", 1);
        assert_eq!(
            decode_persisted_activation(&extended, MOBILE_NOTIFICATION_ID)
                .expect("unknown fields are ignored"),
            activation
        );
    }

    #[test]
    fn tap_routes_fall_back_from_payload_to_last_posted_to_the_persisted_route() {
        use std::cell::Cell;

        let activation = MobileNotificationActivation::from_action(&action());
        let other = MobileNotificationActivation {
            owner_user_id: activation.owner_user_id.clone(),
            target: MobileNotificationTarget::OpenGroupProfile {
                group_id: "grp_12345678-1234-1234-1234-1234567890ab".into(),
            },
        };

        // 1) payload 命中：两个回退都不该被调用（持久化那条要读 configs）。
        let last_posted_calls = Cell::new(0);
        let persisted_calls = Cell::new(0);
        let (resolved, source) = resolve_tap_activation(
            Some(activation.clone()),
            || {
                last_posted_calls.set(last_posted_calls.get() + 1);
                Some(other.clone())
            },
            || {
                persisted_calls.set(persisted_calls.get() + 1);
                Some(other.clone())
            },
        );
        assert_eq!(source, "payload");
        assert_eq!(resolved, Some(activation.clone()));
        assert_eq!(last_posted_calls.get(), 0);
        assert_eq!(persisted_calls.get(), 0);

        // 2) payload 为空、内存里有最后一次投递：走 lastPosted，不碰持久化。
        let persisted_calls = Cell::new(0);
        let (resolved, source) = resolve_tap_activation(
            None,
            || Some(other.clone()),
            || {
                persisted_calls.set(persisted_calls.get() + 1);
                Some(activation.clone())
            },
        );
        assert_eq!(source, "lastPosted");
        assert_eq!(resolved, Some(other.clone()));
        assert_eq!(persisted_calls.get(), 0);

        // 3) 进程被杀过：内存空了，退回持久化路由。
        let (resolved, source) = resolve_tap_activation(None, || None, || Some(activation.clone()));
        assert_eq!(source, "persisted");
        assert_eq!(resolved, Some(activation.clone()));

        // 4) 三条都没有：点击只把应用拉到前台。
        let (resolved, source) = resolve_tap_activation(None, || None, || None);
        assert_eq!(source, "none");
        assert!(resolved.is_none());
    }
}
