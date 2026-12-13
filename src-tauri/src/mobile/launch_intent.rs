//! 冷启动点击通知：从 Activity 的**启动 intent** 里认出「这次启动来自点通知」。
//!
//! ## 为什么要绕这一步
//! `tauri-plugin-notification` 2.8.1 的安卓端在用户点通知时，Activity 会带着一个
//! `ACTION_MAIN` + `CATEGORY_LAUNCHER` 的 intent 被唤起（`TauriNotificationManager.
//! buildIntent`），extras 里固定有：
//! - `"NotificationId"`（`NOTIFICATION_INTENT_KEY`，int，= 我们投递时的通知 id）；
//! - `"NotificationUserAction"`（`ACTION_INTENT_KEY`，tap / 动作按钮 id）；
//! - `"LocalNotficationObject"`（原通知 JSON，插件 2.8.1 里是 null）。
//!
//! 进程被杀后点通知时，插件在 Kotlin `load()` 里就把 `actionPerformed` 发完了，
//! 早于 `mobile::notification::after_setup` 的监听注册，这一次事件接不到；但 Activity
//! 的 intent 一直在（`Activity.getIntent()`），setup 之后随时能读。读到的
//! `NotificationId` 命中 [`super::notification::MOBILE_NOTIFICATION_ID`] 时，就用
//! 投递时持久化到 configs 的路由把这次点击补回来（见 `notification` 模块文档）。
//!
//! ## 怎么拿到 Activity
//! `ndk_context::android_context().context()` 是 **Application** context（tao 用
//! `getApplicationContext()` 初始化），没有 `getIntent()`。真正的 Activity 只在
//! wry 的 JNI 回调里给：`PlatformWebview::jni_handle().exec(|env, activity, _| ...)`
//! 把闭包投递到 UI 线程，参数就是当前 Activity 对象。
//!
//! 三个实现细节：
//! 1. **不在 setup 里阻塞**：`Webview::with_webview` 是往事件循环投消息，而 setup
//!    本身就跑在事件循环线程上，直接 `recv` 会把自己卡死。这里起一个后台线程投递 +
//!    等结果。
//! 2. **不命名 wry 的 jni 类型**：wry 0.58 用的是 `jni` 0.21，本 crate 依赖 0.22
//!    （证书校验 / 外链用它），两份类型不能互操作。闭包参数类型由 wry 决定，所以这里
//!    只做方法调用 + 类型推断（`(&key).into()` 之类），结果以纯 Rust 值（i32 / String）
//!    经 `std::sync::mpsc` 传回，避免为一个指针再加一份 jni 依赖。
//! 3. **UI 线程只读 intent**：闭包里不碰数据库（SQLite 写放在后台线程），JNI 读很快。
//!
//! 已知限制（写进报告）：
//! - 只在进程启动时探测一次。Activity 被系统回收重建（进程还活着）不会重新跑；
//! - 读不到 `getIntent()`（极少数 ROM / 被插件提前清空）时退化为「只开应用不跳页」。

use std::time::Duration;

use tauri::AppHandle;
#[cfg(target_os = "android")]
use tauri::Manager;

/// 等 UI 线程回传 intent 读数的上限。
///
/// 正常情况下事件循环启动后几十毫秒内就有结果；超时只影响冷启动是否补跳一次，
/// 不阻塞任何东西（探测在后台线程上）。
const LAUNCH_INTENT_TIMEOUT: Duration = Duration::from_secs(3);

/// `NotificationId` extra 缺失时 Android 侧 `getIntExtra` 的哨兵值。
///
/// 与插件 Kotlin `TauriNotificationManager.handleNotificationActionPerformed` 的
/// `data.getIntExtra(NOTIFICATION_INTENT_KEY, Int.MIN_VALUE)` 保持同一个哨兵：
/// 这里用 `Bundle.getInt`（缺失返回 0），所以另外把 0 也当作「没有 id」。
const NO_NOTIFICATION_ID: i32 = i32::MIN;

/// 进程内只探测一次（`after_setup` 只调一次，这里再兜一层）。
static PROBE_STARTED: std::sync::Once = std::sync::Once::new();

/// 启动一次启动 intent 探测（异步，不阻塞调用方）。
///
/// `slot_notification_id` 是移动壳唯一的通知槽 id；命中就交给
/// [`super::notification::on_launch_notification_intent`] 补跳。
pub(crate) fn start_launch_probe(app: AppHandle, slot_notification_id: i32) {
    let mut start = false;
    PROBE_STARTED.call_once(|| start = true);
    if !start {
        return;
    }
    spawn_probe(app, slot_notification_id);
}

/// 回前台时重读一次启动 intent。
///
/// 进程被杀但任务记录还在时，系统先用记录里**原来的** intent 重建 Activity，再通过
/// `onNewIntent` 投递通知点击的 intent——这一步可能晚于 `after_setup` 的首次探测。
/// 我们的 `MainActivity.onNewIntent` 会先 `setIntent(intent)`（见
/// `agents-work/android-setup/patch-android-debug.mjs`），所以回前台时重读能拿到
/// 最新投递的 intent。
///
/// 重复探测是安全的：路由被消费后持久化项已删除，再读只会得到「没有」。
pub(crate) fn reprobe_launch_intent(app: AppHandle, slot_notification_id: i32) {
    spawn_probe(app, slot_notification_id);
}

fn spawn_probe(app: AppHandle, slot_notification_id: i32) {
    let spawn = std::thread::Builder::new()
        .name("mobile-launch-intent".into())
        .spawn(move || match read_launch_notification_id(&app) {
            Some(notification_id) => {
                tracing::info!(
                    notification_id,
                    slot_notification_id,
                    "mobile launch intent carries a notification id"
                );
                super::notification::on_launch_notification_intent(&app, notification_id);
            }
            None => tracing::info!(
                "mobile launch intent has no notification extra \
                     (launcher start, deep link, or the intent was consumed)"
            ),
        });
    if let Err(error) = spawn {
        tracing::warn!(error = %error, "failed to spawn the mobile launch intent probe");
    }
}

/// 读 Activity 启动 intent 里的 `NotificationId` extra（没有则 `None`）。
fn read_launch_notification_id(app: &AppHandle) -> Option<i32> {
    #[cfg(not(target_os = "android"))]
    {
        // 移动壳只在安卓上运行；桌面目标编译期只需要这个空实现。
        let _ = app;
        None
    }

    #[cfg(target_os = "android")]
    {
        let Some(window) = app.get_webview_window("main") else {
            tracing::warn!("cannot read the launch intent: the main window is missing");
            return None;
        };
        let (tx, rx) = std::sync::mpsc::channel::<Result<i32, String>>();
        let dispatched = window.with_webview(move |webview| {
            // 两步投递：事件循环 → wry 的 JNI 管道 → UI 线程（Activity 在这里）。
            webview.jni_handle().exec(move |env, activity, _webview| {
                // wry 的 jni 0.21 类型：只做方法调用，不写类型名。结果以纯 Rust 值回传。
                let result: Result<i32, String> = (|| {
                    let intent = env
                        .call_method(activity, "getIntent", "()Landroid/content/Intent;", &[])
                        .map_err(|error| format!("Activity.getIntent: {error}"))?
                        .l()
                        .map_err(|error| format!("Activity.getIntent value type: {error}"))?;
                    if intent.is_null() {
                        return Ok(NO_NOTIFICATION_ID);
                    }
                    let extras = env
                        .call_method(&intent, "getExtras", "()Landroid/os/Bundle;", &[])
                        .map_err(|error| format!("Intent.getExtras: {error}"))?
                        .l()
                        .map_err(|error| format!("Intent.getExtras value type: {error}"))?;
                    if extras.is_null() {
                        return Ok(NO_NOTIFICATION_ID);
                    }
                    let key = env
                        .new_string("NotificationId")
                        .map_err(|error| format!("new_string(NotificationId): {error}"))?;
                    env.call_method(&extras, "getInt", "(Ljava/lang/String;)I", &[(&key).into()])
                        .map_err(|error| format!("Bundle.getInt(NotificationId): {error}"))?
                        .i()
                        .map_err(|error| format!("Bundle.getInt value type: {error}"))
                })();
                let _ = tx.send(result);
            });
        });
        if let Err(error) = dispatched {
            tracing::warn!(error = %error, "failed to dispatch the launch intent probe");
            return None;
        }
        match rx.recv_timeout(LAUNCH_INTENT_TIMEOUT) {
            // `Bundle.getInt` 缺失返回 0，与哨兵一起当作「没有通知 id」。
            Ok(Ok(id)) if id == NO_NOTIFICATION_ID || id == 0 => None,
            Ok(Ok(id)) => Some(id),
            Ok(Err(error)) => {
                tracing::warn!(error, "failed to read the launch intent");
                None
            }
            Err(error) => {
                tracing::warn!(
                    error = %error,
                    timeout_ms = LAUNCH_INTENT_TIMEOUT.as_millis(),
                    "timed out reading the launch intent"
                );
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_absent_extra_sentinel_matches_the_notification_plugin() {
        // 插件 Kotlin 侧用 `Int.MIN_VALUE` 当「没有 NotificationId」的哨兵；
        // 这里再显式确认一次，改动时不会悄悄和插件对不上。
        assert_eq!(NO_NOTIFICATION_ID, i32::MIN);
    }

    #[test]
    fn the_launch_probe_timeout_stays_bounded() {
        // 探测在后台线程上跑，但也不该把「启动补跳」拖到几秒以上。
        assert!(LAUNCH_INTENT_TIMEOUT >= Duration::from_secs(1));
        assert!(LAUNCH_INTENT_TIMEOUT <= Duration::from_secs(5));
    }
}
