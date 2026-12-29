//! 多账号最终形态：非内部会话账号的第二条实时 WS 通道。
//!
//! 所有账号平级：`accountRealtime_<userId>` 是每个账号的「在线」开关，
//! 键缺失 = 平台默认（桌面在线；**安卓下线**，副账号默认只做温备轮询省电，
//! 见 [`account_realtime_channel_default_enabled`]）。内部会话（auth_scope / 主 WS）
//! 由其中一个在线账号提供（见 composition 的会话轮换），其余在线账号各走本模块的
//! 第二通道。
//!
//! 与温备同步（阶段②）互补：温备 worker 用 15 分钟一轮的 REST 轮询兜底，
//! 本模块让**非内部会话账号**打开常驻 `pipeline.vrchat.cloud` WS 连接，
//! 好友的上线 / 下线 / 位置 / 状态 / 换模事件可秒级进入动态流。
//!
//! 架构边界（架构定案，勿越界）：
//! - 这是**平行的第二通道**：不触碰主会话的 auth_scope / 会话投影 /
//!   主 `RealtimeHostRuntime` / 主 feed live cache；
//! - 每个账号一条独立的 tokio supervisor task，连接由
//!   [`SecondaryRealtimeRemote`] 端口在隔离 Web 客户端上建立（saved cookies
//!   快照，绝不读写共享 jar）；
//! - 好友事件复用 `application-realtime` 的
//!   [`vrcx_0_application_realtime::SecondaryRealtimeChannel`]（presence /
//!   feed entry / 名册 upsert 语义与主通道一致），落库复用既有
//!   `write_realtime_batch` owner 分表路径；
//! - 通知事件（notification / notification-v2 / 更新 / 删除 / 已读）同样
//!   归一化后写进该账号自己的 `{prefix}_notifications` 并 emit
//!   `RealtimeNotificationProjection`（ownerUserId = 该账号）；只做「面板
//!   可见」，不做重富化 / 桌面通知 / 自动化；
//! - 同一通道的自身用户事件（user-update / user-location）归约为该账号的
//!   在场快照（[`Self::presence_snapshot`]），供 `app__account_presence_list`
//!   聚合；快照**变化时**同时 emit `secondarySelfUpdate`
//!   （[`SecondarySelfUpdateProjection`]），前端自卡不用再等 30 秒轮询；
//!   通道停止时快照清空；
//! - 通道连接成功后立刻用该账号隔离客户端拉一次自己的完整档案
//!   （`GET /users/{self}`），把头像框 / 铭牌 / 资料特效 / 横幅 / 资料图 /
//!   徽章写进在场快照并发一次 `secondarySelfUpdate`：前端聚焦副账号时，
//!   自卡显示的也是该账号自己的个性装扮（与活跃账号 currentUser 路径对齐）。
//!   在线期间自身 user-update 到达时按 60 秒节流补拉（常量
//!   `SECONDARY_SELF_PROFILE_REFRESH_THROTTLE`），通道停止 / 换代后结果丢弃；
//! - 通道连接成功后**立刻拉一次全量好友名册**（与主会话同一 API 口径：
//!   `GET auth/user/friends`，`n=50` + `offline=false/true` 两段合并、`offset`
//!   分页），按 API 的权威在场把三档状态（`active` / `online` / `offline`）
//!   写进该账号的 `{prefix}_friend_presence_state`，并把**全部好友**的在场
//!   逐条投影给前端（复用既有 friend projection 事件，owner = 该通道账号，
//!   按块发送）。WS 只推动增量，连接期间状态没变过 / 离线期间上下线的好友
//!   不会自己纠正——这里是权威快照的即时对齐点（30 秒节流 + 在途防重）。
//!   15 分钟温备对账继续兜底，两条路径共用同一张快照表的单调写入，不会
//!   互相盖回旧值；
//! - 通道存活期间每 300 秒用该账号隔离客户端刷新一次群组实例
//!   （[`SecondaryRealtimeRemote::group_instances`]），投影的 `userId` 是
//!   本通道账号；前端按 payload 的 userId 分流各账号的群组实例列表。
//!   通道停止 / 换代后轮询循环自灭（`is_current_generation` 检查）；
//! - 通道**首次**启动时触发一次该账号的单账号温备同步（补齐本地落后的
//!   全量名册；5 分钟护栏 + 在途防重），同一通道内的重连不重复触发；
//! - WS 事件里的「档案有变化但字段不全」信号（`profile_refetch_user_ids`，
//!   与主通道同一份输出字段）触发一次按（账号, 好友）10 秒节流、跨账号
//!   小并发（3）的完整档案补拉（`GET /users/{id}`，走该账号隔离客户端）；
//!   补拉结果整份刷新该好友的 `profile_json` 并发好友投影，副账号好友的
//!   装扮字段刷新节奏与主通道一致；通道停止 / 换代后补拉结果直接丢弃；
//! - 断线指数退避重连，同一账号同一时刻只允许一个 supervisor（防重入）；
//! - WS 认证被拒（401/403）→ 停止该通道并标记 `stale_credentials`，
//!   直到该账号的 cookie 快照被更新（重新登录）后才自动恢复；
//! - 多账号总开关（configs `multiAccountEnabled`）关闭时对账直接停掉全部
//!   通道且不再启动（回单账号模式），主会话零接触。
//!
//! 风控：单 IP 多 WS 未经 VRChat 验证；默认在线意味着老账号会自动建立
//! 第二通道，用户仍可通过「在线」开关逐账号下线（键写 false）。

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use chrono::Utc;
use futures_util::future::BoxFuture;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::sync::watch;
use vrcx_0_application_core::{
    ConfigStore, Error, FileCache, Result, RuntimeEventBus, TaskSpawnOutcome, TaskSupervisor,
};
use vrcx_0_application_realtime::{
    resolve_secondary_avatar_feed_entry, self_profile_bio_observation, FriendIconChange,
    FriendProjection, FriendProjectionPatch, FriendWake, InstanceDwellRegistry,
    RealtimeFeedProjection, RealtimeFeedUpsert, RealtimeFriendOutput, RealtimeMessageSink,
    RealtimeNotificationOutput, RealtimeSessionContext, RealtimeTransportTermination,
    RealtimeWsMessagePayload, RealtimeWsStatus, SecondaryPresenceSnapshot,
    SecondaryRealtimeChannel, SecondaryRosterEntry,
};
use vrcx_0_contracts::account::{AccountRealtimeSettings, AccountSyncStatus};
use vrcx_0_contracts::feed_live::FeedLiveEntry;
use vrcx_0_contracts::realtime::RealtimePersistenceBatch;
use vrcx_0_core::friends::{avatar_url_from_value, meaningful_display_name, FriendRecord};
use vrcx_0_core::presence::PresenceEntry;
use vrcx_0_core::vrchat_endpoints::{
    normalize_vrchat_api_endpoint, normalize_vrchat_websocket_endpoint,
};
use vrcx_0_core::OwnerId;

use super::presence::{
    api_row_presence_view_with_since, FriendPresenceKind, FriendPresenceStateRow,
    FRIEND_STATE_OFFLINE, FRIEND_STATE_ONLINE,
};
use super::MULTI_ACCOUNT_ENABLED_CONFIG_KEY;
use crate::auth::{saved_credential_session_data, saved_snapshot, AuthCredentialStore};
use crate::game::{BackgroundGroupInstancesRefresh, RuntimeGroupInstancesProjection};

/// 单账号「在线」开关的 configs 键前缀（`accountRealtime_<userId>`）。
///
/// 「键缺失」的默认值分两处：内部会话轮换 / 温备同步按**在线**处理
/// （[`account_realtime_enabled`]），第二实时 WS 通道按**平台默认**处理
/// （[`account_realtime_channel_default_enabled`]：安卓下线、桌面在线）。
pub const ACCOUNT_REALTIME_CONFIG_KEY_PREFIX: &str = "accountRealtime_";

/// 第二实时 WS 通道在**键缺失**时的默认值：桌面在线，安卓下线。
///
/// 省电口径（安卓）：副账号默认只走 15 分钟一轮的温备轮询，不建立常驻
/// `pipeline.vrchat.cloud` 连接；用户可以在账号设置里显式打开某个账号的
/// 第二通道（写入 `accountRealtime_<userId> = true`），之后照旧生效。
///
/// 注意：这里只影响**第二实时通道**。内部会话轮换（“哪些账号算在线、谁来
/// 提供内部会话”）与温备同步仍读 [`account_realtime_enabled`]（键缺失 =
/// 在线），所以安卓上的副账号照样被温备同步覆盖，主会话也照常建立。
pub const fn account_realtime_channel_default_enabled() -> bool {
    !cfg!(target_os = "android")
}

/// 单账号同步档位 —— `accountRealtime_<userId>` 的三种落库状态。
///
/// 一个键承担两件事（温备轮询的「按账号停用」判定 + 第二 WS 通道的开关），所以
/// 三种状态要分开看：
/// - [`AccountSyncMode::Realtime`]：键 = true → 温备轮询 + 常驻第二 WS 通道；
/// - [`AccountSyncMode::PollingOnly`]：键**缺失** → 只做 15 分钟一轮的温备轮询
///   （安卓副账号默认，省电）。桌面键缺失 = 实时，所以桌面读不到这一档；
/// - [`AccountSyncMode::Off`]：键 = false → 用户显式停用，温备与通道都跳过
///   （历史数据照常可读）。
///
/// 2026-12-13 实测教训：安卓上把新账号的键显式写成 `false`（想表达「只轮询、
/// 不建常驻连接」）会让温备 worker 把该账号当「按账号停用」整轮跳过，聚合列表里
/// 永远没有它的好友。**省电档必须用「键缺失」表达，不能写 false。**
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AccountSyncMode {
    Realtime,
    PollingOnly,
    Off,
}

impl AccountSyncMode {
    /// 档位的稳定字符串（移动端命令面用，避免把新枚举塞进桌面共享契约）。
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Realtime => "realtime",
            Self::PollingOnly => "polling",
            Self::Off => "off",
        }
    }

    /// 解析 [`Self::as_str`] 的输出；未知值返回 `None`（调用方报错，不静默兜底）。
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim() {
            "realtime" => Some(Self::Realtime),
            "polling" => Some(Self::PollingOnly),
            "off" => Some(Self::Off),
            _ => None,
        }
    }
}

/// 读单账号同步档位：看 `accountRealtime_<userId>` 的**原始**落库状态。
///
/// `force_realtime_default` = 该账号当前提供内部会话（活跃账号）：它走主通道，
/// 永远在线，键缺失不能读成「仅轮询」。空 user id 读成 [`AccountSyncMode::Off`]
/// （与 [`account_realtime_enabled`] 的空 id 语义一致）。
pub fn account_sync_mode_from_config(
    config: &dyn ConfigStore,
    user_id: &str,
    force_realtime_default: bool,
) -> Result<AccountSyncMode> {
    let user_id = user_id.trim();
    if user_id.is_empty() {
        return Ok(AccountSyncMode::Off);
    }
    let missing = if force_realtime_default || account_realtime_channel_default_enabled() {
        AccountSyncMode::Realtime
    } else {
        AccountSyncMode::PollingOnly
    };
    let key = format!("{ACCOUNT_REALTIME_CONFIG_KEY_PREFIX}{user_id}");
    let Some(raw) = config.get_raw(&key)? else {
        return Ok(missing);
    };
    Ok(match parse_bool_like(&raw) {
        Some(true) => AccountSyncMode::Realtime,
        Some(false) => AccountSyncMode::Off,
        // 落库值坏掉（历史脏数据）：按平台默认处理，与 `get_bool` 的兜底一致。
        None => missing,
    })
}

/// 与持久化层 `parse_bool_config` 同口径的布尔解析（含 JSON 引号包裹的旧值）。
fn parse_bool_like(value: &str) -> Option<bool> {
    let trimmed = value.trim();
    match trimmed.to_ascii_lowercase().as_str() {
        "true" | "1" => return Some(true),
        "false" | "0" => return Some(false),
        _ => {}
    }
    serde_json::from_str::<bool>(trimmed).ok().or_else(|| {
        serde_json::from_str::<String>(trimmed)
            .ok()
            .and_then(|inner| parse_bool_like(&inner))
    })
}

/// 第二实时通道的单账号开关（configs `accountRealtime_<userId>`）。
///
/// 键缺失时用调用方给的默认值（见 [`account_realtime_channel_default_enabled`]）；
/// 显式写入的 true / false 在桌面 / 安卓一致生效。
pub fn account_realtime_channel_enabled(
    config: &dyn ConfigStore,
    user_id: &str,
    default_enabled: bool,
) -> Result<bool> {
    let user_id = user_id.trim();
    if user_id.is_empty() {
        return Ok(false);
    }
    config.get_bool(
        &format!("{ACCOUNT_REALTIME_CONFIG_KEY_PREFIX}{user_id}"),
        default_enabled,
    )
}

/// 单账号实时通道持久化状态（JSON）的 configs 键后缀。
pub const REALTIME_CHANNEL_STATE_KEY_SUFFIX: &str = "_realtimeChannelState";
/// 断线重连的初始退避。
pub const SECONDARY_REALTIME_RECONNECT_INITIAL: Duration = Duration::from_secs(2);
/// 断线重连的退避上限。
pub const SECONDARY_REALTIME_RECONNECT_MAX: Duration = Duration::from_secs(120);
/// 群组实例 per-account 轮询间隔（与主通道后台 tick 的 300 秒一致）。
pub const SECONDARY_GROUP_INSTANCE_CADENCE: Duration = Duration::from_secs(300);
/// 通道首次启动触发即时同步的防重间隔（温备刚同步过就跳过，避免重复请求）。
///
/// 覆盖三条启动路径：启动恢复 / 手动「设为在线」/ 添加账号（添加路径本身
/// 已同步一次，会命中护栏不再重复）。
pub const SECONDARY_REALTIME_START_SYNC_MIN_INTERVAL: Duration = Duration::from_secs(5 * 60);
/// 同一（账号, 好友）两次档案补拉之间的最小间隔（与主通道
/// `FRIEND_PROFILE_REFETCH_THROTTLE_MS` 一致）：WS 事件可能短时间成串到达，
/// 每个事件都补拉会把单账号打成限流。
const SECONDARY_PROFILE_REFETCH_THROTTLE_MS: i64 = 10_000;
/// 跨账号全局的档案补拉并发上限（与主通道 `USER_BATCH_CONCURRENCY` 对齐）：
/// 多账号同时收到档案变化信号时也不能一次性打出几十个 GET。
const SECONDARY_PROFILE_REFETCH_CONCURRENCY: usize = 3;
/// 自身完整档案（自卡装扮）补拉的节流间隔：每条通道 60 秒最多一次。
///
/// 通道连接成功后总会立刻拉一次（自卡的装扮只能来自这里）；之后的补拉只为
/// 「在线期间改资料」兜底（自身 user-update 是唯一信号）。装扮变化比好友档案
/// 信号稀疏得多，60 秒窗口足以覆盖，又不会让改一次资料连打几个 GET。
const SECONDARY_SELF_PROFILE_REFRESH_THROTTLE: Duration = Duration::from_secs(60);
/// 连接时全量好友名册刷新的最小间隔（同一账号）。
///
/// WS 连接抖动（连上→立刻断）会让每次 `Connected` 都触发一次名册拉取；
/// 30 秒窗口足够覆盖一次重连风暴，又不会让「刚上线」的账号等下一轮温备。
/// 连接立即断开再重连时，上一次刷新最多 30 秒旧，仍在可接受范围内。
pub const SECONDARY_ROSTER_REFRESH_MIN_INTERVAL: Duration = Duration::from_secs(30);
/// 全量好友名册每页条数（与主会话 `FRIEND_PAGE_SIZE` 同口径）。
pub const SECONDARY_ROSTER_PAGE_SIZE: i32 = 50;
/// 连接时全量投影每块的好友数。
///
/// 名册可能有上千好友：一次事件塞全文会让 IPC 序列化与前端批量应用出现
/// 长任务。分块后前端逐块增量应用（同一通道代，顺序无关）。
const SECONDARY_ROSTER_PROJECTION_CHUNK: usize = 250;

/// 一个可以从 saved credentials 恢复的第二通道账号。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SecondaryRealtimeAccount {
    pub user_id: String,
    pub endpoint: String,
    pub websocket: String,
    /// 该账号 saved cookies 快照（base64，与温备 worker 同格式）。
    pub cookies: String,
}

/// 第二通道账号来源（生产实现读 saved credentials，测试注入内存账号）。
pub trait SecondaryRealtimeAccountSource: Send + Sync {
    fn accounts(&self) -> Result<Vec<SecondaryRealtimeAccount>>;
    fn account(&self, user_id: &str) -> Result<Option<SecondaryRealtimeAccount>>;
}

/// 生产实现：从 saved credentials 恢复每个账号的隔离会话信息。
pub struct SavedCredentialRealtimeAccountSource {
    credentials: Arc<dyn AuthCredentialStore>,
}

impl SavedCredentialRealtimeAccountSource {
    pub fn new(credentials: Arc<dyn AuthCredentialStore>) -> Self {
        Self { credentials }
    }
}

impl SecondaryRealtimeAccountSource for SavedCredentialRealtimeAccountSource {
    fn accounts(&self) -> Result<Vec<SecondaryRealtimeAccount>> {
        let snapshot = saved_snapshot(self.credentials.as_ref())?;
        let mut accounts = Vec::new();
        for credential in snapshot.saved_credentials_list {
            let user_id = credential.user.id.trim();
            if user_id.is_empty() {
                continue;
            }
            if let Some(account) = resolve_saved_account(self.credentials.as_ref(), user_id)? {
                accounts.push(account);
            }
        }
        Ok(accounts)
    }

    fn account(&self, user_id: &str) -> Result<Option<SecondaryRealtimeAccount>> {
        resolve_saved_account(self.credentials.as_ref(), user_id)
    }
}

fn resolve_saved_account(
    credentials: &dyn AuthCredentialStore,
    user_id: &str,
) -> Result<Option<SecondaryRealtimeAccount>> {
    let user_id = user_id.trim();
    if user_id.is_empty() {
        return Ok(None);
    }
    let Some(session_data) = saved_credential_session_data(credentials, user_id)? else {
        return Ok(None);
    };
    let Some(cookies) = session_data
        .cookies
        .as_deref()
        .map(str::trim)
        .filter(|cookies| !cookies.is_empty())
    else {
        // 没有 cookie 快照的账号无法离线恢复 WS（需要重新登录）。
        return Ok(None);
    };
    Ok(Some(SecondaryRealtimeAccount {
        user_id: user_id.to_string(),
        endpoint: normalize_vrchat_api_endpoint(Some(&session_data.endpoint)),
        websocket: normalize_vrchat_websocket_endpoint(&session_data.websocket),
        cookies: cookies.to_string(),
    }))
}

/// 单次 WS 连接的运行结果（由 outbound 适配器返回）。
pub type SecondaryRealtimeFuture = BoxFuture<'static, RealtimeTransportTermination>;

/// 单次档案补拉的结果：完整用户对象（`GET /users/{id}` 的原样 JSON）。
pub type SecondaryRealtimeProfileFuture = BoxFuture<'static, Result<Value>>;

/// 单次全量好友名册拉取的结果：好友对象数组（在线段 + `offline=true` 段合并去重后）。
pub type SecondaryRealtimeFriendRosterFuture = BoxFuture<'static, Result<Vec<Value>>>;

/// 单次群组实例刷新的结果（实例行 + 抓取时间）。
pub type SecondaryGroupInstancesFuture =
    BoxFuture<'static, Result<BackgroundGroupInstancesRefresh>>;

/// 单账号群组实例顺序来源（与主通道同一个 `GroupOrderSource`，按账号读取）。
///
/// 定义在应用层而不是直接用 composition 的 trait：应用层不依赖宿主；
/// 宿主在装配完成后通过 [`SecondaryRealtimeRuntime::set_group_order_source`]
/// 注入。缺失时投影的 `groupOrder = None`，前端按默认顺序渲染。
pub trait SecondaryGroupOrderSource: Send + Sync {
    fn group_order(&self, user_id: &str) -> Vec<String>;
}

/// 打开一条第二通道 WS 连接的端口。
///
/// 生产实现（`VrchatSecondaryRealtimeRemote`）在每次 `run` 时现开一个隔离
/// Web 客户端并恢复该账号的 cookie 快照；返回的 future 在连接存活期间
/// 持续向 `sink` 推送消息，直到断线 / 取消（`cancel_rx` 值变化）为止。
pub trait SecondaryRealtimeRemote: Send + Sync {
    fn run(
        &self,
        account: SecondaryRealtimeAccount,
        sink: Arc<dyn RealtimeMessageSink>,
        generation: u64,
        cancel_rx: watch::Receiver<u64>,
    ) -> SecondaryRealtimeFuture;

    /// 以该账号身份补拉单个用户的完整档案（`GET /users/{id}`）。
    ///
    /// WS 好友事件常常只带「档案有变化」的信号而不带变化后的字段；补拉是
    /// 让第二通道好友行的装扮字段刷新节奏与主通道一致的关键。请求必须走
    /// **该账号自己的隔离客户端**（saved cookies 快照），绝不碰共享 jar。
    ///
    /// 错误保留 HTTP 状态（401 / 429 由调用方按现有惯例只记日志、不重试）。
    fn fetch_user_profile(
        &self,
        account: SecondaryRealtimeAccount,
        user_id: String,
    ) -> SecondaryRealtimeProfileFuture;

    /// 以该账号身份刷新「当前用户可见的群组实例」（`GET users/{id}/instances/groups`
    /// + 缺失组信息富化）。
    ///
    /// 与主通道后台 tick 完全同一份 REST 形态与富化逻辑，只是客户端来自
    /// **该账号自己的隔离会话**（saved cookies 快照）。第二通道据此按账号
    /// 产出 `RuntimeGroupInstancesProjection`，前端按 payload 的 `userId` 分流。
    fn group_instances(&self, account: SecondaryRealtimeAccount) -> SecondaryGroupInstancesFuture;

    /// 以该账号身份拉取**全量好友名册**（`GET auth/user/friends`）。
    ///
    /// 与主会话同一 API 口径：`n` 每页 [`SECONDARY_ROSTER_PAGE_SIZE`] 条、
    /// `offset` 分页，`offline=false`（在线段）与 `offline=true`（离线 /
    /// 含离线段，不同文档版本语义有歧义）两段都拉后按 user id 合并去重。
    ///
    /// 第二通道只订阅 WS 增量，连接期间状态没变过的好友不会自己纠正；
    /// 连接成功后的这一次全量拉取是「权威快照即时对齐」的数据源。请求走
    /// 该账号自己的隔离客户端（saved cookies 快照），401 / 403 / 429 的
    /// 状态码保留在错误里，由调用方只记日志、不重试（下一轮温备兜底）。
    fn friend_roster(
        &self,
        account: SecondaryRealtimeAccount,
    ) -> SecondaryRealtimeFriendRosterFuture;
}

/// 第二通道落库端口（owner 分表由实现保证）。
pub trait SecondaryRealtimeStore: Send + Sync {
    fn friend_roster(&self, owner_user_id: &str) -> Result<Vec<SecondaryRealtimeRosterRow>>;
    fn write_batch(&self, owner_user_id: &OwnerId, batch: &RealtimePersistenceBatch) -> Result<()>;

    /// 写入该账号的好友在场快照（`{prefix}_friend_presence_state`）。
    ///
    /// 三档状态（`active` / `online` / `offline`）来自连接时的全量名册刷新
    /// 或 WS 在场变化；实现侧应保证单调（`updated_at` 更旧的观察不覆盖更新
    /// 的行），这样连接刷新、WS 事件与 15 分钟温备对账可以安全交错。
    fn write_friend_presence_states(
        &self,
        owner_user_id: &str,
        rows: &[FriendPresenceStateRow],
    ) -> Result<()>;

    /// 名册内好友「当前这次在线会话的确切起点」（epoch 毫秒，`user_id → 起点`）。
    ///
    /// 连接时的全量名册刷新用它补齐投影里的 `onlineSinceMs`：REST 好友行只
    /// 说明「现在在线」，不带起点；库里该好友最近一条在场事件仍是 `Online`
    /// 时，那条事件的 `created_at` 就是本次会话的确切起点（与落库名册读侧的
    /// `AccountFriendEntry.onlineSinceMs` 同一判定）。
    ///
    /// 缺省实现返回空表 = 没有确切起点：投影仍会带上首次看到在线的时刻（本轮
    /// 名册刷新时刻），但 `onlineSinceLowerBound: true` 标记它只是下界（测试
    /// 替身 / 不关心确切起点的实现不必修改）。
    fn friend_online_since_ms(&self, _owner_user_id: &str) -> Result<HashMap<String, i64>> {
        Ok(HashMap::new())
    }
}

/// 通道首次启动时的即时同步端口（生产实现转发给温备单账号同步）。
///
/// 第二通道只订阅 WS 增量事件，不拉 REST 全量名册；账号刚上线时本地名册
/// 可能落后于服务端（新增 / 删除好友、改名），由这里触发一次单账号温备
/// 同步补齐。失败静默：常规 15 分钟轮询仍然兜底。
pub trait SecondaryRealtimeSyncTrigger: Send + Sync {
    fn sync_account_now(&self, user_id: &str) -> BoxFuture<'static, ()>;

    /// 该账号当前是否已有温备同步在跑。
    ///
    /// 添加账号路径会先 fire-and-forget 一次即时同步，`lastSyncedAt`
    /// 要等同步成功后才落盘；这段时间里通道启动护栏读不到新时间戳，
    /// 需要这个在途标记兜底，避免同账号并发两次 REST 全量拉取。
    fn is_syncing(&self, _user_id: &str) -> bool {
        false
    }
}

/// 生产实现：把「通道启动即同步」转发给温备运行时。
///
/// 用独立的适配器（而不是给 `WarmSyncRuntime` 加方法）的原因：温备运行时
/// 的 `sync_saved_account_now` 需要 `&self`，而端口回调是 'static future；
/// 这里持有 `Arc<WarmSyncRuntime>` 来克隆进异步任务。
pub struct WarmSyncStartTrigger {
    runtime: Arc<super::warm_sync::WarmSyncRuntime>,
}

impl WarmSyncStartTrigger {
    pub fn new(runtime: Arc<super::warm_sync::WarmSyncRuntime>) -> Self {
        Self { runtime }
    }
}

impl SecondaryRealtimeSyncTrigger for WarmSyncStartTrigger {
    fn sync_account_now(&self, user_id: &str) -> BoxFuture<'static, ()> {
        let runtime = Arc::clone(&self.runtime);
        let user_id = user_id.trim().to_string();
        Box::pin(async move {
            if let Some(outcome) = runtime.sync_saved_account_now(&user_id).await {
                tracing::info!(
                    user_id = %user_id,
                    ?outcome,
                    "secondary realtime start sync finished"
                );
            }
        })
    }

    fn is_syncing(&self, user_id: &str) -> bool {
        self.runtime.is_syncing(user_id)
    }
}

/// `{prefix}_friend_log_current` 的一行（构造第二通道离线基线用）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SecondaryRealtimeRosterRow {
    pub user_id: String,
    pub display_name: String,
    pub trust_level: String,
    /// 名册落库的好友序号（0 表示无序号）。
    pub friend_number: i64,
    /// 本地名册的档案子集 JSON（好友行离线渲染 + WS 补丁合并的底档）。
    pub profile_json: Option<String>,
}

/// 每个账号持久化的第二通道状态。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecondaryRealtimeChannelState {
    #[serde(default)]
    pub stale_credentials: bool,
    /// 认证被拒时记录的 cookie 快照指纹；凭据被更新后才允许重连。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stale_cookies_fingerprint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_connected_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_attempt_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

/// 概览命令使用的账号第二通道状态快照。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SecondaryRealtimeAccountStatus {
    pub owner_user_id: String,
    pub sync_status: AccountSyncStatus,
    pub last_connected_at: Option<String>,
}

/// 第二通道自身状态变化的轻量投影（事件名见 [`RuntimeEventPayload::EVENT_NAME`]）。
///
/// 每个账号一条 WS，自身的 user-update / user-location 过去只落在内存快照里，
/// 前端要等 30 秒轮询 `accountPresenceList` 才能看到变化。这个投影在快照
/// **变化时**立刻推送，payload 与主通道 currentUser 投影的字段语义一致，
/// `ownerUserId` 让前端把更新落到对应账号的自卡上。
///
/// 装扮字段（iconFrame 起）是可选的：第二通道连接后补拉一次自己的完整档案
/// （`GET /users/{self}`），拉回来才带上；None 不序列化，前端保留现值。
#[derive(Clone, Debug, PartialEq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SecondarySelfUpdateProjection {
    pub owner_user_id: OwnerId,
    /// pipeline 的 `user.state` 原值（online / active / idle / offline）。
    pub state: String,
    /// 自定义状态（active / join me / ask me / busy）。
    pub status: String,
    pub status_description: String,
    pub location: String,
    pub world_id: String,
    pub world_name: String,
    /// 头像框（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_frame: Option<String>,
    /// 铭牌特效（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nameplate_effect: Option<String>,
    /// 资料页特效（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_effect: Option<String>,
    /// 资料横幅图片 URL。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_url: Option<String>,
    /// 横幅类型（`color` / `image` / `avatarBanner` 等）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_type: Option<String>,
    /// 横幅纯色（六位十六进制，无 `#`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_color: Option<String>,
    /// 资料图 URL（`iconUrl`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_url: Option<String>,
    /// 勋章数组（原样保存 VRChat 载荷里的徽章对象；结构未知；
    /// 架构边界：公开 JSON 载荷在类型上用 RawJson 显式标注）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub badges: Option<Vec<vrcx_0_core::json::RawJson>>,
    /// 该账号自己的信任等级（`Trusted User` / `Known User` / `User` /
    /// `New User` / `Visitor`）。只在档案补拉 / 自身 user-update 后带上：
    /// 自卡的信任档配色与装扮同源，不能等 30 秒轮询。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trust_level: Option<String>,
    /// 产生本投影的时间（RFC3339）。
    pub updated_at: String,
}

impl vrcx_0_contracts::RuntimeEventPayload for SecondarySelfUpdateProjection {
    const EVENT_NAME: &'static str = "secondarySelfUpdate";
}

pub struct SecondaryRealtimeRuntimeDeps {
    pub config: Arc<dyn ConfigStore>,
    pub accounts: Arc<dyn SecondaryRealtimeAccountSource>,
    pub remote: Arc<dyn SecondaryRealtimeRemote>,
    pub store: Arc<dyn SecondaryRealtimeStore>,
    pub file_cache: FileCache,
    pub event_bus: RuntimeEventBus,
    pub tasks: TaskSupervisor,
    reconnect_initial: Duration,
    reconnect_max: Duration,
    /// 群组实例轮询间隔（生产 300s；测试注入更短的节奏）。
    group_instance_interval: Duration,
    /// 自身档案补拉的节流窗口（生产 60s；测试注入更短的窗口）。
    self_profile_refresh_throttle: Duration,
    /// 连接时全量好友名册刷新的最小间隔（生产 30s；测试注入更短的间隔）。
    roster_refresh_interval: Duration,
    /// 群组顺序来源（宿主注入；缺失 = 投影带 None）。
    group_order: Option<Arc<dyn SecondaryGroupOrderSource>>,
    /// 通道首次启动时的即时同步（None = 不触发，测试 / 精简宿主）。
    sync_trigger: Option<Arc<dyn SecondaryRealtimeSyncTrigger>>,
}

impl SecondaryRealtimeRuntimeDeps {
    pub fn new(
        config: Arc<dyn ConfigStore>,
        accounts: Arc<dyn SecondaryRealtimeAccountSource>,
        remote: Arc<dyn SecondaryRealtimeRemote>,
        store: Arc<dyn SecondaryRealtimeStore>,
        file_cache: FileCache,
        event_bus: RuntimeEventBus,
        tasks: TaskSupervisor,
    ) -> Self {
        Self {
            config,
            accounts,
            remote,
            store,
            file_cache,
            event_bus,
            tasks,
            reconnect_initial: SECONDARY_REALTIME_RECONNECT_INITIAL,
            reconnect_max: SECONDARY_REALTIME_RECONNECT_MAX,
            group_instance_interval: SECONDARY_GROUP_INSTANCE_CADENCE,
            self_profile_refresh_throttle: SECONDARY_SELF_PROFILE_REFRESH_THROTTLE,
            roster_refresh_interval: SECONDARY_ROSTER_REFRESH_MIN_INTERVAL,
            group_order: None,
            sync_trigger: None,
        }
    }

    /// 测试 / 未来调参用：覆盖退避节奏。
    pub fn with_reconnect_backoff(mut self, initial: Duration, max: Duration) -> Self {
        self.reconnect_initial = initial;
        self.reconnect_max = max.max(initial);
        self
    }

    /// 测试用：覆盖群组实例轮询节奏。
    pub fn with_group_instance_interval(mut self, interval: Duration) -> Self {
        self.group_instance_interval = interval;
        self
    }

    /// 测试用：覆盖自身档案补拉的节流窗口。
    pub fn with_self_profile_refresh_throttle(mut self, throttle: Duration) -> Self {
        self.self_profile_refresh_throttle = throttle;
        self
    }

    /// 测试用：覆盖连接时全量好友名册刷新的最小间隔。
    pub fn with_roster_refresh_interval(mut self, interval: Duration) -> Self {
        self.roster_refresh_interval = interval;
        self
    }

    /// 注入「通道首次启动即同步」的端口（生产实现 = [`WarmSyncStartTrigger`]）。
    pub fn with_sync_trigger(mut self, trigger: Arc<dyn SecondaryRealtimeSyncTrigger>) -> Self {
        self.sync_trigger = Some(trigger);
        self
    }

    /// 注入群组顺序来源（宿主装配阶段用；生产实现转发主通道同一个源）。
    pub fn with_group_order_source(mut self, source: Arc<dyn SecondaryGroupOrderSource>) -> Self {
        self.group_order = Some(source);
        self
    }
}

struct ChannelContext {
    owner_user_id: OwnerId,
    /// 该通道账号的隔离会话信息（档案补拉时交给 remote 现开隔离客户端）。
    account: SecondaryRealtimeAccount,
    endpoint: String,
    generation: u64,
    connected: AtomicBool,
    channel: Mutex<SecondaryRealtimeChannel>,
}

struct ChannelHandle {
    generation: u64,
    cancel_tx: watch::Sender<u64>,
    context: Arc<ChannelContext>,
}

#[derive(Default)]
struct SecondaryRealtimeLiveState {
    channels: HashMap<String, ChannelHandle>,
    /// 每个 owner 的 feed live sequence（跨重连保持单调，与主通道一致）。
    feed_sequences: HashMap<String, i64>,
    /// (owner, 好友) → 上次档案补拉的毫秒时间戳（10 秒节流）。
    ///
    /// 与主通道的 `friend_profile.refetches` 同义：记录「已经安排过补拉」，
    /// 与结果成败无关（失败的下一个 WS 事件再触发，不做重试风暴）。
    profile_refetch_at: HashMap<(String, String), i64>,
    /// 在途档案补拉任务数（跨账号全局并发上限）。
    profile_refetch_in_flight: usize,
    /// owner → 上次自身完整档案补拉的毫秒时间戳（60 秒节流）。
    ///
    /// 与好友侧补拉同样在排程时写入（失败不重试）。通道停止 / 换代时随
    /// 通道一起清掉：重新上线必须先拉一次，自卡不能空着等 60 秒。
    self_profile_fetch_at: HashMap<String, i64>,
    /// owner → 上次连接时全量好友名册刷新的毫秒时间戳（30 秒节流）。
    ///
    /// 与自身档案不同，通道停止时**不清**：WS 抖动导致的快速「断开→重连」
    /// 不该把每个 `Connected` 都变成一次两段分页的 REST 拉取。
    roster_refresh_at: HashMap<String, i64>,
    /// 正在进行连接时全量名册刷新的账号（在途防重：重连不并发拉两份名册）。
    ///
    /// 用 RAII guard 清理，panic / 任务取消时不会把账号永久卡在「在途」。
    roster_refresh_in_flight: HashSet<String>,
    next_generation: u64,
}

/// 单账号「在线」开关（configs `accountRealtime_<userId>`）的共享读取。
///
/// 语义（所有账号平级）：键缺失 = 默认在线；键为 true = 在线；
/// 键为 false = 用户显式下线（历史数据照常可读，只是没有新数据）。
/// 新添加账号会在登录成功路径显式写入 true（见 `add_account`）。
pub fn account_realtime_enabled(config: &dyn ConfigStore, user_id: &str) -> Result<bool> {
    let user_id = user_id.trim();
    if user_id.is_empty() {
        return Ok(false);
    }
    config.get_bool(
        &format!("{ACCOUNT_REALTIME_CONFIG_KEY_PREFIX}{user_id}"),
        true,
    )
}

/// 非活跃账号第二通道的运行时。
pub struct SecondaryRealtimeRuntime {
    config: Arc<dyn ConfigStore>,
    accounts: Arc<dyn SecondaryRealtimeAccountSource>,
    remote: Arc<dyn SecondaryRealtimeRemote>,
    store: Arc<dyn SecondaryRealtimeStore>,
    file_cache: FileCache,
    event_bus: RuntimeEventBus,
    tasks: TaskSupervisor,
    reconnect_initial: Duration,
    reconnect_max: Duration,
    group_instance_interval: Duration,
    self_profile_refresh_throttle: Duration,
    roster_refresh_interval: Duration,
    /// 可后置注入（组装时拿不到宿主的分组顺序源）。
    group_order: Mutex<Option<Arc<dyn SecondaryGroupOrderSource>>>,
    sync_trigger: Option<Arc<dyn SecondaryRealtimeSyncTrigger>>,
    live: Mutex<SecondaryRealtimeLiveState>,
    /// 最近一次对账时的活跃账号（内部会话提供者）。
    ///
    /// 只用于开关读数的默认值：活跃账号走主通道，它的「在线」默认值永远是
    /// 在线；非活跃账号在安卓上默认下线（温备轮询省电，见
    /// [`account_realtime_channel_default_enabled`]）。
    active_user_id: Mutex<Option<String>>,
}

impl SecondaryRealtimeRuntime {
    pub fn new(deps: SecondaryRealtimeRuntimeDeps) -> Self {
        Self {
            config: deps.config,
            accounts: deps.accounts,
            remote: deps.remote,
            store: deps.store,
            file_cache: deps.file_cache,
            event_bus: deps.event_bus,
            tasks: deps.tasks,
            reconnect_initial: deps.reconnect_initial,
            reconnect_max: deps.reconnect_max,
            group_instance_interval: deps.group_instance_interval,
            self_profile_refresh_throttle: deps.self_profile_refresh_throttle,
            roster_refresh_interval: deps.roster_refresh_interval,
            group_order: Mutex::new(deps.group_order),
            sync_trigger: deps.sync_trigger,
            live: Mutex::new(SecondaryRealtimeLiveState::default()),
            active_user_id: Mutex::new(None),
        }
    }

    /// 装配完成后的分组顺序注入（宿主在此之后才会拿到分组排序源）。
    pub fn set_group_order_source(&self, source: Arc<dyn SecondaryGroupOrderSource>) {
        if let Ok(mut slot) = self.group_order.lock() {
            *slot = Some(source);
        }
    }

    /// 单账号第二实时通道是否启用。
    ///
    /// 键缺失时按「活跃账号 vs 副账号」取默认值：
    /// - 活跃账号（内部会话提供者）默认在线——它走主通道，开关读数不能是关；
    /// - 副账号用平台默认（桌面在线 / 安卓下线，见
    ///   [`account_realtime_channel_default_enabled`]）。
    pub fn enabled(&self, user_id: &str) -> Result<bool> {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return Ok(false);
        }
        let default_enabled =
            self.is_active_account(user_id) || account_realtime_channel_default_enabled();
        account_realtime_channel_enabled(self.config.as_ref(), user_id, default_enabled)
    }

    fn is_active_account(&self, user_id: &str) -> bool {
        self.active_user_id
            .lock()
            .map(|active| active.as_deref() == Some(user_id.trim()))
            .unwrap_or(false)
    }

    fn record_active_account(&self, active_user_id: Option<&str>) {
        let active_user_id = active_user_id
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        if let Ok(mut slot) = self.active_user_id.lock() {
            *slot = active_user_id;
        }
    }

    /// 多账号总开关（configs `multiAccountEnabled`，默认开）。
    pub fn multi_account_enabled(&self) -> Result<bool> {
        self.config.get_bool(MULTI_ACCOUNT_ENABLED_CONFIG_KEY, true)
    }

    /// 写入多账号总开关；实际启停由调用方随后调用 [`Self::reconcile`]。
    pub fn set_multi_account_enabled(&self, enabled: bool) -> Result<()> {
        self.config
            .set_bool(MULTI_ACCOUNT_ENABLED_CONFIG_KEY, enabled)
    }

    /// 单账号在场快照：通道存在且当前连接在线时返回；否则 None（调用方按
    /// offline + 空字段处理）。通道停止时会清空快照。
    pub fn presence_snapshot(&self, user_id: &str) -> Option<SecondaryPresenceSnapshot> {
        let live = self.live.lock().ok()?;
        let handle = live.channels.get(user_id.trim())?;
        if !handle.context.connected.load(Ordering::Acquire) {
            return None;
        }
        let channel = handle
            .context
            .channel
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        Some(channel.presence_snapshot())
    }

    /// 单账号设置快照。
    pub fn settings(&self, user_id: &str) -> Result<AccountRealtimeSettings> {
        Ok(AccountRealtimeSettings {
            owner_user_id: OwnerId::new(user_id.trim()),
            enabled: self.enabled(user_id)?,
        })
    }

    /// 单账号同步档位（原始落库状态；活跃账号键缺失 = 实时）。
    pub fn account_sync_mode(&self, user_id: &str) -> Result<AccountSyncMode> {
        account_sync_mode_from_config(
            self.config.as_ref(),
            user_id,
            self.is_active_account(user_id),
        )
    }

    /// 写单账号同步档位并即时生效。
    ///
    /// - [`AccountSyncMode::Realtime`]：写 true 并启动第二通道（总开关关闭时只写值）；
    /// - [`AccountSyncMode::PollingOnly`]：**删键**（回到平台默认：安卓仅轮询、桌面实时）
    ///   并停掉该账号的第二通道；温备 worker 仍把它当在线账号（键缺失 = 在线）；
    /// - [`AccountSyncMode::Off`]：写 false 并停掉第二通道；温备 worker 整轮跳过该账号。
    pub fn set_account_sync_mode(
        self: &Arc<Self>,
        user_id: &str,
        mode: AccountSyncMode,
    ) -> Result<AccountSyncMode> {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return Err(Error::Custom(
                "account sync mode requires a saved account user id.".into(),
            ));
        }
        let key = self.config_key(user_id);
        match mode {
            AccountSyncMode::Realtime => self.config.set_bool(&key, true)?,
            AccountSyncMode::PollingOnly => self.config.remove(&key)?,
            AccountSyncMode::Off => self.config.set_bool(&key, false)?,
        }
        if mode == AccountSyncMode::Realtime {
            // 总开关关闭时只保留开关值，不建立任何连接（回单账号模式）。
            if self.multi_account_enabled()? {
                self.start_account(user_id);
            }
        } else {
            self.stop_account(user_id);
        }
        Ok(mode)
    }

    /// 打开 / 关闭单个账号的实时通道；开关即时生效。
    pub fn set_enabled(
        self: &Arc<Self>,
        user_id: &str,
        enabled: bool,
    ) -> Result<AccountRealtimeSettings> {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return Err(Error::Custom(
                "account realtime requires a saved account user id.".into(),
            ));
        }
        self.config.set_bool(&self.config_key(user_id), enabled)?;
        if enabled {
            // 总开关关闭时只保留开关值，不建立任何连接（回单账号模式）。
            if self.multi_account_enabled()? {
                self.start_account(user_id);
            }
        } else {
            self.stop_account(user_id);
        }
        Ok(AccountRealtimeSettings {
            owner_user_id: OwnerId::new(user_id),
            enabled,
        })
    }

    /// 概览命令使用的单账号状态。
    pub fn account_status(&self, owner_user_id: &str) -> Result<SecondaryRealtimeAccountStatus> {
        let owner_user_id = owner_user_id.trim();
        if owner_user_id.is_empty() {
            return Ok(SecondaryRealtimeAccountStatus {
                owner_user_id: String::new(),
                sync_status: AccountSyncStatus::Idle,
                last_connected_at: None,
            });
        }
        let state = self.load_state(owner_user_id)?;
        let enabled = self.enabled(owner_user_id)?;
        let connected = self
            .live
            .lock()
            .map(|live| {
                live.channels
                    .get(owner_user_id)
                    .is_some_and(|handle| handle.context.connected.load(Ordering::Acquire))
            })
            .unwrap_or(false);
        Ok(SecondaryRealtimeAccountStatus {
            owner_user_id: owner_user_id.to_string(),
            sync_status: if !enabled {
                AccountSyncStatus::Idle
            } else if state.stale_credentials {
                AccountSyncStatus::StaleCredentials
            } else if connected {
                AccountSyncStatus::Realtime
            } else {
                AccountSyncStatus::Idle
            },
            last_connected_at: state.last_connected_at,
        })
    }

    pub fn account_statuses(
        &self,
        owner_user_ids: &[String],
    ) -> Result<Vec<SecondaryRealtimeAccountStatus>> {
        owner_user_ids
            .iter()
            .map(|owner_user_id| self.account_status(owner_user_id))
            .collect()
    }

    pub fn is_channel_connected(&self, user_id: &str) -> bool {
        self.live
            .lock()
            .map(|live| {
                live.channels
                    .get(user_id.trim())
                    .is_some_and(|handle| handle.context.connected.load(Ordering::Acquire))
            })
            .unwrap_or(false)
    }

    /// 好友序号被外部改写（老库恢复）后，把最新库值回灌该账号第二通道的
    /// 内存名册并推一次好友投影。通道未启动 / 不在运行时不报错（前端名册
    /// 会在重新水合或下一次事件时拿到新值）。
    pub fn refresh_friend_numbers(&self, owner_user_id: &str) {
        let owner_user_id = owner_user_id.trim();
        if owner_user_id.is_empty() {
            return;
        }
        let rows = match self.store.friend_roster(owner_user_id) {
            Ok(rows) => rows,
            Err(error) => {
                tracing::warn!(
                    user_id = %owner_user_id,
                    error = %error,
                    "secondary friend numbers refresh roster read failed"
                );
                return;
            }
        };
        let numbers: HashMap<String, i64> = rows
            .into_iter()
            .filter(|row| row.friend_number > 0)
            .map(|row| (row.user_id, row.friend_number))
            .collect();
        if numbers.is_empty() {
            return;
        }
        let (generation, context) = {
            let live = match self.live.lock() {
                Ok(live) => live,
                Err(error) => {
                    tracing::warn!("secondary realtime live lock failed: {error}");
                    return;
                }
            };
            let Some(handle) = live.channels.get(owner_user_id) else {
                return;
            };
            (handle.generation, Arc::clone(&handle.context))
        };
        let patches = {
            let mut channel = match context.channel.lock() {
                Ok(channel) => channel,
                Err(error) => {
                    tracing::warn!("secondary realtime channel lock failed: {error}");
                    return;
                }
            };
            channel.apply_friend_numbers(&numbers)
        };
        if patches.is_empty() {
            return;
        }
        let mut projection = FriendProjection::new(generation, 0).with_owner_user_id(owner_user_id);
        projection.patches = patches;
        self.event_bus.emit(projection);
    }

    /// 按开关与活跃会话对账：
    /// - 多账号总开关关闭 → 停掉全部通道（不启动任何新通道）；
    /// - `active_user_id == None`（登出 / 无活跃会话）→ 全部停止；
    /// - 未开启 / 已变为活跃账号 / 已删除的账号 → 停通道；
    /// - 已开启的非活跃账号 → 确保通道在跑（幂等，防重入）。
    pub fn reconcile(self: &Arc<Self>, active_user_id: Option<&str>) {
        // 先记住活跃账号：开关读数（`settings`）依赖它决定「键缺失」时的默认值
        // （活跃账号默认在线；副账号按平台默认，安卓下线）。
        self.record_active_account(active_user_id);
        if !self.multi_account_enabled().unwrap_or(true) {
            self.stop_all();
            return;
        }
        let Some(active_user_id) = active_user_id
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            self.stop_all();
            return;
        };
        let accounts = match self.accounts.accounts() {
            Ok(accounts) => accounts,
            Err(error) => {
                tracing::warn!(error = %error, "secondary realtime failed to list saved accounts");
                return;
            }
        };
        let mut wanted = HashSet::new();
        for account in accounts {
            let user_id = account.user_id.trim();
            if user_id.is_empty() || user_id == active_user_id {
                continue;
            }
            if !self.enabled(user_id).unwrap_or(false) {
                continue;
            }
            wanted.insert(user_id.to_string());
            self.start_account(user_id);
        }
        let stale = self
            .live
            .lock()
            .map(|live| {
                live.channels
                    .keys()
                    .filter(|owner| !wanted.contains(*owner))
                    .cloned()
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        for owner in stale {
            self.stop_account(&owner);
        }
    }

    /// 登出 / 会话失效时停止所有通道。
    pub fn stop_all(&self) {
        let owners = self
            .live
            .lock()
            .map(|live| live.channels.keys().cloned().collect::<Vec<_>>())
            .unwrap_or_default();
        for owner in owners {
            self.stop_account(&owner);
        }
    }

    fn start_account(self: &Arc<Self>, user_id: &str) -> bool {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return false;
        }
        if self
            .live
            .lock()
            .map(|live| live.channels.contains_key(user_id))
            .unwrap_or(false)
        {
            // 防重入：同一账号只允许一个 supervisor。
            return false;
        }
        let account = match self.accounts.account(user_id) {
            Ok(Some(account)) => account,
            Ok(None) => {
                tracing::debug!(user_id, "secondary realtime account has no saved cookies");
                return false;
            }
            Err(error) => {
                tracing::warn!(user_id, error = %error, "secondary realtime account lookup failed");
                return false;
            }
        };
        let fingerprint = cookies_fingerprint(&account.cookies);
        let state = match self.load_state(user_id) {
            Ok(state) => state,
            Err(error) => {
                tracing::warn!(user_id, error = %error, "secondary realtime state read failed");
                SecondaryRealtimeChannelState::default()
            }
        };
        if state.stale_credentials
            && state.stale_cookies_fingerprint.as_deref() == Some(fingerprint.as_str())
        {
            // 同一份被拒绝的 cookie：不重连，等用户重新登录该账号。
            return false;
        }
        if state.stale_credentials {
            // 凭据已更新：清除 stale，允许重新连接。
            let mut state = state;
            state.stale_credentials = false;
            state.stale_cookies_fingerprint = None;
            state.last_error = None;
            let _ = self.save_state(user_id, &state);
        }
        let roster = match self.store.friend_roster(user_id) {
            Ok(rows) => rows,
            Err(error) => {
                // 本地名册读失败不阻塞连接：空基线也能由 friend-add 兜底。
                tracing::warn!(user_id, error = %error, "secondary realtime roster read failed");
                Vec::new()
            }
        };
        let mut live = match self.live.lock() {
            Ok(live) => live,
            Err(error) => {
                tracing::warn!("secondary realtime live lock failed: {error}");
                return false;
            }
        };
        if live.channels.contains_key(user_id) {
            return false;
        }
        live.next_generation = live.next_generation.saturating_add(1);
        let generation = live.next_generation;
        let context = Arc::new(ChannelContext {
            owner_user_id: OwnerId::new(user_id),
            account: account.clone(),
            endpoint: account.endpoint.clone(),
            generation,
            connected: AtomicBool::new(false),
            channel: Mutex::new(SecondaryRealtimeChannel::new(
                generation,
                Arc::new(InstanceDwellRegistry::new()),
            )),
        });
        let wakes = {
            let mut channel = context
                .channel
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            channel.set_roster(
                user_id,
                &account.endpoint,
                &account.websocket,
                roster
                    .into_iter()
                    .map(|row| SecondaryRosterEntry {
                        user_id: row.user_id,
                        display_name: row.display_name,
                        trust_level: row.trust_level,
                        friend_number: row.friend_number,
                        profile_json: row.profile_json,
                    })
                    .collect(),
            )
        };
        let (cancel_tx, cancel_rx) = watch::channel(generation);
        live.channels.insert(
            user_id.to_string(),
            ChannelHandle {
                generation,
                cancel_tx,
                context: Arc::clone(&context),
            },
        );
        drop(live);

        for wake in wakes {
            self.schedule_wake(&context, wake);
        }
        tracing::info!(user_id, generation, "secondary realtime channel started");
        let runtime = Arc::clone(self);
        // 群组实例轮询与 WS supervisor 同生共死：独立的 watch 接收者，
        // 停通道时由 stop_account / finish_channel 递增取消值，循环自灭。
        let group_cancel_rx = cancel_rx.clone();
        let group_account = account.clone();
        let group_context = Arc::clone(&context);
        let outcome = self.tasks.spawn(async move {
            runtime.run_channel(account, context, cancel_rx).await;
        });
        if outcome != TaskSpawnOutcome::Scheduled {
            tracing::warn!(
                user_id,
                generation,
                "secondary realtime supervisor could not be scheduled"
            );
            self.finish_channel(user_id, generation);
            return false;
        }
        let runtime = Arc::clone(self);
        let outcome = self.tasks.spawn(async move {
            runtime
                .run_group_instance_loop(group_account, group_context, group_cancel_rx)
                .await;
        });
        if outcome != TaskSpawnOutcome::Scheduled {
            tracing::warn!(
                user_id,
                generation,
                "secondary realtime group instance loop could not be scheduled"
            );
        }
        // 首次启动（同一通道内的重连不会再次走到这里）触发一次单账号温备
        // 同步：本地名册可能落后于服务端，WS 只补增量。5 分钟护栏在
        // `trigger_start_sync` 内检查，添加账号路径已同步过会直接命中。
        self.trigger_start_sync(user_id);
        true
    }

    /// 通道启动的即时同步：注入端口 + 5 分钟防重护栏。
    fn trigger_start_sync(self: &Arc<Self>, user_id: &str) {
        let Some(trigger) = self.sync_trigger.clone() else {
            return;
        };
        if !self.start_sync_due(user_id) {
            tracing::debug!(
                user_id,
                "secondary realtime start sync skipped; a recent warm sync already ran"
            );
            return;
        }
        if trigger.is_syncing(user_id) {
            // 添加账号路径的即时同步可能还在跑（lastSyncedAt 尚未落盘）：
            // 不重复发起同账号的第二轮 REST 全量拉取。
            tracing::debug!(
                user_id,
                "secondary realtime start sync skipped; warm sync is already running"
            );
            return;
        }
        let sync_user_id = user_id.to_string();
        let outcome = self.tasks.spawn(async move {
            trigger.sync_account_now(&sync_user_id).await;
        });
        if outcome != TaskSpawnOutcome::Scheduled {
            tracing::warn!(
                user_id,
                "secondary realtime start sync could not be scheduled"
            );
        }
    }

    /// 5 分钟护栏：温备状态里 `lastSyncedAt` 距现在不足 5 分钟则跳过。
    ///
    /// 时间戳缺失 / 不可解析 / 配置读失败都按「需要同步」处理——宁可多跑
    /// 一次单账号同步，也不能让刚上线的账号停在过期名册上。
    fn start_sync_due(&self, user_id: &str) -> bool {
        let Ok(value) = self
            .config
            .get_json(&self.warm_sync_state_key(user_id), json!({}))
        else {
            return true;
        };
        let last_synced_at = value
            .get("lastSyncedAt")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim();
        if last_synced_at.is_empty() {
            return true;
        }
        let Ok(last_synced_at) = chrono::DateTime::parse_from_rfc3339(last_synced_at) else {
            return true;
        };
        let elapsed_ms = Utc::now().timestamp_millis() - last_synced_at.timestamp_millis();
        elapsed_ms
            >= i64::try_from(SECONDARY_REALTIME_START_SYNC_MIN_INTERVAL.as_millis())
                .unwrap_or(i64::MAX)
    }

    fn warm_sync_state_key(&self, user_id: &str) -> String {
        format!(
            "{}{}",
            user_id.trim(),
            super::warm_sync::WARM_SYNC_STATE_KEY_SUFFIX
        )
    }

    fn stop_account(&self, user_id: &str) {
        let handle = self.live.lock().ok().and_then(|mut live| {
            // 通道拆掉时清掉自身档案节流痕迹：重新上线必须立刻再拉一次。
            live.self_profile_fetch_at.remove(user_id.trim());
            live.channels.remove(user_id.trim())
        });
        if let Some(handle) = handle {
            handle.context.connected.store(false, Ordering::Release);
            // 通道停止：清空该账号的在场快照（聚合卡立刻回到 offline）。
            handle
                .context
                .channel
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .clear_presence();
            // 唤醒 supervisor 的取消监听；值变化即代表本代通道作废。
            handle
                .cancel_tx
                .send_replace(handle.generation.saturating_add(1));
            tracing::info!(
                user_id = handle.context.owner_user_id.as_str(),
                generation = handle.generation,
                "secondary realtime channel stopped"
            );
        }
    }

    async fn run_channel(
        self: Arc<Self>,
        account: SecondaryRealtimeAccount,
        context: Arc<ChannelContext>,
        mut cancel_rx: watch::Receiver<u64>,
    ) {
        let owner_user_id = account.user_id.clone();
        let fingerprint = cookies_fingerprint(&account.cookies);
        let sink: Arc<dyn RealtimeMessageSink> = Arc::new(SecondaryRealtimeMessageSink {
            runtime: Arc::downgrade(&self),
            generation: context.generation,
            context: Arc::clone(&context),
        });
        let mut attempt: u32 = 0;
        loop {
            if *cancel_rx.borrow() != context.generation {
                break;
            }
            self.note_attempt(&owner_user_id);
            let termination = self
                .remote
                .run(
                    account.clone(),
                    Arc::clone(&sink),
                    context.generation,
                    cancel_rx.clone(),
                )
                .await;
            context.connected.store(false, Ordering::Release);
            match termination {
                RealtimeTransportTermination::Stopped => break,
                RealtimeTransportTermination::AuthExpired {
                    reason,
                    status_code,
                } => {
                    self.mark_stale(&owner_user_id, &fingerprint, &reason, status_code);
                    break;
                }
                RealtimeTransportTermination::UnexpectedExit {
                    reason,
                    connected_secs,
                } => {
                    if *cancel_rx.borrow() != context.generation {
                        break;
                    }
                    self.record_error(&owner_user_id, &reason);
                    // 连上过就重置退避；从未连上则逐次加长。
                    if connected_secs.is_some() {
                        attempt = 0;
                    }
                    let delay =
                        reconnect_delay(attempt, self.reconnect_initial, self.reconnect_max);
                    attempt = attempt.saturating_add(1);
                    tracing::warn!(
                        user_id = %owner_user_id,
                        attempt,
                        delay_ms = delay.as_millis() as u64,
                        reason,
                        "secondary realtime disconnected; retrying"
                    );
                    tokio::select! {
                        _ = tokio::time::sleep(delay) => {}
                        _ = wait_cancelled(&mut cancel_rx, context.generation) => break,
                    }
                }
            }
        }
        self.finish_channel(&owner_user_id, context.generation);
    }

    /// 群组实例 per-account 轮询循环（通道存活期间）。
    ///
    /// 节奏与主通道后台 tick 一致（300s），但作用域是该账号自己的隔离
    /// 客户端：拉到的实例投影 `userId` 就是本通道账号，前端据此分流。
    /// 通道停止 / 换代后循环在下一个检查点退出，不做任何写入或投影。
    async fn run_group_instance_loop(
        self: Arc<Self>,
        account: SecondaryRealtimeAccount,
        context: Arc<ChannelContext>,
        mut cancel_rx: watch::Receiver<u64>,
    ) {
        let interval = self.group_instance_interval;
        loop {
            if !self.is_current_generation(&context.owner_user_id, context.generation) {
                break;
            }
            self.refresh_group_instances_for_account(&account, &context)
                .await;
            tokio::select! {
                _ = tokio::time::sleep(interval) => {}
                _ = wait_cancelled(&mut cancel_rx, context.generation) => break,
            }
        }
    }

    /// 拉一次该账号的群组实例并按 running → ready / failed 三轮投影发射。
    async fn refresh_group_instances_for_account(
        &self,
        account: &SecondaryRealtimeAccount,
        context: &ChannelContext,
    ) {
        let user_id = context.owner_user_id.as_str().to_string();
        let endpoint = context.endpoint.clone();
        if !self.is_current_generation(&context.owner_user_id, context.generation) {
            return;
        }
        self.event_bus
            .emit(RuntimeGroupInstancesProjection::running(
                user_id.clone(),
                endpoint.clone(),
            ));
        let result = self.remote.group_instances(account.clone()).await;
        // 请求期间通道可能已停止 / 换代：结果一律丢弃（与档案补拉同策略）。
        if !self.is_current_generation(&context.owner_user_id, context.generation) {
            return;
        }
        match result {
            Ok(refresh) => {
                let group_order =
                    self.group_order.lock().ok().and_then(|source| {
                        source.as_ref().map(|source| source.group_order(&user_id))
                    });
                self.event_bus
                    .emit(RuntimeGroupInstancesProjection::ready_with_group_order(
                        user_id,
                        endpoint,
                        refresh.fetched_at,
                        refresh.instances,
                        group_order,
                    ));
            }
            Err(error) => {
                tracing::warn!(
                    user_id = %user_id,
                    error = %error,
                    "secondary realtime group instance refresh failed"
                );
                self.event_bus.emit(RuntimeGroupInstancesProjection::failed(
                    user_id,
                    endpoint,
                    error.to_string(),
                ));
            }
        }
    }

    fn finish_channel(&self, owner_user_id: &str, generation: u64) {
        let mut cleared_presence = false;
        let removed = self
            .live
            .lock()
            .map(|mut live| {
                let matches = live
                    .channels
                    .get(owner_user_id)
                    .is_some_and(|handle| handle.generation == generation);
                if matches {
                    // 通道正常退出（非 stop_account 路径）同样清掉节流痕迹。
                    live.self_profile_fetch_at.remove(owner_user_id);
                    if let Some(handle) = live.channels.remove(owner_user_id) {
                        handle
                            .context
                            .channel
                            .lock()
                            .unwrap_or_else(|error| error.into_inner())
                            .clear_presence();
                        cleared_presence = true;
                    }
                }
                matches
            })
            .unwrap_or(false);
        if removed && cleared_presence {
            tracing::info!(
                user_id = owner_user_id,
                generation,
                "secondary realtime channel finished"
            );
        }
    }

    fn handle_message(
        self: &Arc<Self>,
        owner_user_id: &OwnerId,
        generation: u64,
        context: &Arc<ChannelContext>,
        payload: &RealtimeWsMessagePayload,
    ) {
        if !self.is_current_generation(owner_user_id, generation) {
            return;
        }
        // 通知事件与好友 / 自身在场事件共用一条 WS，但输出类型不同；
        // 先让通知解析器尝试（非通知事件返回 None）。
        let notification = {
            let channel = context
                .channel
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            channel.apply_notification_message(payload)
        };
        if let Some(output) = notification {
            self.apply_notification_output(owner_user_id, generation, output);
            return;
        }
        let (output, presence, profile_update) = {
            let channel = context
                .channel
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            // 自身 user-update 是「自卡装扮可能变了」的唯一信号（VRChat 的
            // user-update 常常只带增量字段），交给 60 秒节流的档案补拉兜底。
            let profile_update = channel.own_profile_update(payload);
            let (output, presence) = channel.apply_message_tracking_presence(payload);
            (output, presence, profile_update)
        };
        // 自身状态变化：立即投影（前端自卡秒级响应，不再等 30 秒轮询）。
        // 通道已停止 / 换代时不推，避免停通道后仍出现滞后事件。
        if let Some(snapshot) = presence {
            self.emit_self_update(owner_user_id, generation, &snapshot);
        }
        if profile_update {
            self.schedule_self_profile_fetch(context, generation);
        }
        if let Some(output) = output {
            self.apply_friend_output(owner_user_id, generation, context, output);
        }
    }

    /// 发射该账号自身状态投影（调用方负责确认通道代仍是当前代）。
    fn emit_self_update(
        &self,
        owner_user_id: &OwnerId,
        generation: u64,
        snapshot: &vrcx_0_application_realtime::SecondaryPresenceSnapshot,
    ) {
        if !self.is_current_generation(owner_user_id, generation) {
            return;
        }
        self.event_bus.emit(SecondarySelfUpdateProjection {
            owner_user_id: owner_user_id.clone(),
            state: snapshot.state.clone(),
            status: snapshot.status.clone(),
            status_description: snapshot.status_description.clone(),
            location: snapshot.location.clone(),
            world_id: snapshot.world_id.clone(),
            world_name: snapshot.world_name.clone(),
            icon_frame: snapshot.icon_frame.clone(),
            nameplate_effect: snapshot.nameplate_effect.clone(),
            profile_effect: snapshot.profile_effect.clone(),
            banner_url: snapshot.banner_url.clone(),
            banner_type: snapshot.banner_type.clone(),
            banner_color: snapshot.banner_color.clone(),
            icon_url: snapshot.icon_url.clone(),
            badges: snapshot.badges.clone(),
            trust_level: snapshot.trust_level.clone(),
            updated_at: Utc::now().to_rfc3339(),
        });
    }

    /// 安排一次自身完整档案补拉（自卡装扮），节流见
    /// [`SECONDARY_SELF_PROFILE_REFRESH_THROTTLE`]。
    ///
    /// 触发点两处：通道连接成功（自卡装扮只能来自档案，连上就该拉）与自身
    /// user-update（在线期间改资料）。时间戳在排程时就写入（与好友侧补拉
    /// 一致）：失败等下一个 user-update / 重连，不做重试风暴。
    fn schedule_self_profile_fetch(
        self: &Arc<Self>,
        context: &Arc<ChannelContext>,
        generation: u64,
    ) {
        let owner_user_id = context.owner_user_id.clone();
        let now_ms = Utc::now().timestamp_millis();
        let throttle_ms =
            i64::try_from(self.self_profile_refresh_throttle.as_millis()).unwrap_or(i64::MAX);
        {
            let mut live = match self.live.lock() {
                Ok(live) => live,
                Err(error) => {
                    tracing::warn!("secondary realtime live lock failed: {error}");
                    return;
                }
            };
            // 锁内复查通道代：与 stop_account / finish_channel 的移除串行化，
            // 换代后旧任务不再排新请求。
            if !live
                .channels
                .get(owner_user_id.as_str())
                .is_some_and(|handle| handle.generation == generation)
            {
                return;
            }
            if live
                .self_profile_fetch_at
                .get(owner_user_id.as_str())
                .is_some_and(|last_ms| now_ms.saturating_sub(*last_ms) < throttle_ms)
            {
                return;
            }
            live.self_profile_fetch_at
                .insert(owner_user_id.as_str().to_string(), now_ms);
        }
        let runtime = Arc::clone(self);
        let context = Arc::clone(context);
        let outcome = self.tasks.spawn(async move {
            runtime.refetch_self_profile(context, generation).await;
        });
        if outcome != TaskSpawnOutcome::Scheduled {
            tracing::warn!(
                user_id = owner_user_id.as_str(),
                "secondary realtime self profile fetch could not be scheduled"
            );
        }
    }

    /// 拉取该通道账号自己的完整档案（`GET /users/{self}`），刷新自卡装扮快照
    /// 并发一次 `secondarySelfUpdate`。
    ///
    /// 通道停止 / 换代后结果整份丢弃（与好友侧补拉同策略）。
    async fn refetch_self_profile(self: Arc<Self>, context: Arc<ChannelContext>, generation: u64) {
        let owner_user_id = context.owner_user_id.clone();
        let user_id = owner_user_id.as_str().to_string();
        let result = self
            .remote
            .fetch_user_profile(context.account.clone(), user_id.clone())
            .await;
        if !self.is_current_generation(&owner_user_id, generation) {
            return;
        }
        let profile = match result {
            Ok(profile) => profile,
            Err(error) => {
                tracing::warn!(
                    user_id = %user_id,
                    error = %error,
                    "secondary realtime self profile fetch failed"
                );
                return;
            }
        };
        // cookie 快照串号保护：返回的必须就是本通道账号自己。
        let profile_user_id = profile
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if profile_user_id != user_id {
            tracing::warn!(
                expected_user_id = %user_id,
                profile_user_id = %profile_user_id,
                "secondary realtime self profile fetch returned a different user"
            );
            return;
        }
        // 自身 bio 变更历史：与主通道 `append_self_profile_observations` 同口径，
        // 记到该账号自己的 `{prefix}_self_profile_log`（owner = 本通道账号）。
        if let Some(observation) = self_profile_bio_observation(&profile, &Utc::now().to_rfc3339())
        {
            let batch = RealtimePersistenceBatch {
                self_profile_observations: vec![observation],
                ..RealtimePersistenceBatch::default()
            };
            if let Err(error) = self.store.write_batch(&owner_user_id, &batch) {
                tracing::warn!(
                    user_id = %user_id,
                    error = %error,
                    "secondary realtime self profile bio persistence failed"
                );
            }
        }
        let snapshot = {
            let channel = context
                .channel
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            channel.apply_self_profile(&profile)
        };
        // 装扮与上次拉回的一样：不发投影（避免同一快照重复刷屏）。
        let Some(snapshot) = snapshot else {
            return;
        };
        self.emit_self_update(&owner_user_id, generation, &snapshot);
    }

    /// 连接成功后的全量好友名册刷新（30 秒节流 + 在途防重）。
    ///
    /// 触发点只有一处：WS `Connected`（见 `SecondaryRealtimeMessageSink`）。
    /// 第二通道只订阅增量事件——连接期间状态没变过的好友不会自己纠正，离线
    /// 期间上下线的好友也只有在「下一条事件」到达时才会被看到。连接时的全量
    /// 拉取是权威快照的即时对齐点；15 分钟温备对账继续兜底。
    ///
    /// 与自身档案补拉的差别：通道停止时不清节流痕迹（WS 抖动的快速重连
    /// 不该每次都打一轮分页 REST），但在途标记一定会清（RAII guard）。
    fn schedule_roster_refresh(self: &Arc<Self>, context: &Arc<ChannelContext>, generation: u64) {
        let owner_user_id = context.owner_user_id.as_str().to_string();
        let now_ms = Utc::now().timestamp_millis();
        let throttle_ms =
            i64::try_from(self.roster_refresh_interval.as_millis()).unwrap_or(i64::MAX);
        {
            let mut live = match self.live.lock() {
                Ok(live) => live,
                Err(error) => {
                    tracing::warn!("secondary realtime live lock failed: {error}");
                    return;
                }
            };
            // 锁内复查通道代：与 stop_account / finish_channel 的移除串行化，
            // 换代后旧连接不再排新请求。
            if !live
                .channels
                .get(owner_user_id.as_str())
                .is_some_and(|handle| handle.generation == generation)
            {
                return;
            }
            if live
                .roster_refresh_in_flight
                .contains(owner_user_id.as_str())
            {
                tracing::debug!(
                    user_id = %owner_user_id,
                    "secondary realtime roster refresh skipped; one is already running"
                );
                return;
            }
            if live
                .roster_refresh_at
                .get(owner_user_id.as_str())
                .is_some_and(|last_ms| now_ms.saturating_sub(*last_ms) < throttle_ms)
            {
                tracing::debug!(
                    user_id = %owner_user_id,
                    "secondary realtime roster refresh skipped; a recent one already ran"
                );
                return;
            }
            live.roster_refresh_at.insert(owner_user_id.clone(), now_ms);
            live.roster_refresh_in_flight.insert(owner_user_id.clone());
        }
        let runtime = Arc::clone(self);
        let task_context = Arc::clone(context);
        let guard = RosterRefreshGuard {
            runtime: Arc::downgrade(self),
            owner_user_id: owner_user_id.clone(),
        };
        let outcome = self.tasks.spawn(async move {
            let _guard = guard;
            runtime
                .refresh_friend_roster(task_context, generation)
                .await;
        });
        if outcome != TaskSpawnOutcome::Scheduled {
            // 任务没跑起来：在途标记与节流痕迹都要回滚，下一次 Connected 还能重试。
            self.clear_roster_refresh(&owner_user_id);
            tracing::warn!(
                user_id = %owner_user_id,
                "secondary realtime friend roster refresh could not be scheduled"
            );
        }
    }

    fn clear_roster_refresh(&self, owner_user_id: &str) {
        if let Ok(mut live) = self.live.lock() {
            live.roster_refresh_in_flight.remove(owner_user_id);
            live.roster_refresh_at.remove(owner_user_id);
        }
    }

    /// 拉一次全量好友名册 → 落库三档在场快照 → 全量投影给前端。
    ///
    /// 调用方负责节流 / 在途防重；这里只做一次「拉取 → 写入 → 投影」。
    /// 通道停止 / 换代后结果整份丢弃（与档案补拉同策略），绝不写入过期名册。
    async fn refresh_friend_roster(self: Arc<Self>, context: Arc<ChannelContext>, generation: u64) {
        let owner_user_id = context.owner_user_id.clone();
        // 排程到真正开跑之间通道可能已经停止：先校验一次代，省掉一次无用请求。
        if !self.is_current_generation(&owner_user_id, generation) {
            return;
        }
        let result = self.remote.friend_roster(context.account.clone()).await;
        let roster = match result {
            Ok(roster) => roster,
            Err(error) => {
                // 401 / 403 / 429 保留在错误里只记日志：WS 认证状态由 supervisor
                // 自己判定（AuthExpired 会走既有 stale 语义），一次 REST 失败不该
                // 停通道；下一轮温备对账会兜底。
                tracing::warn!(
                    user_id = %owner_user_id.as_str(),
                    error = %error,
                    "secondary realtime friend roster refresh failed"
                );
                return;
            }
        };
        if !self.is_current_generation(&owner_user_id, generation) {
            return;
        }
        let now = Utc::now();
        let updated_at = now.to_rfc3339();
        let now_ms = now.timestamp_millis();
        let rows = roster
            .iter()
            .filter_map(|entry| {
                FriendPresenceStateRow::from_api_row(entry, owner_user_id.as_str(), &updated_at)
            })
            .collect::<Vec<_>>();
        if !rows.is_empty() {
            if let Err(error) = self
                .store
                .write_friend_presence_states(owner_user_id.as_str(), &rows)
            {
                // 落库失败仍继续投影：前端当前会话的在场是对的，库里由下一轮
                // WS 事件 / 温备对账补齐。
                tracing::warn!(
                    user_id = %owner_user_id.as_str(),
                    error = %error,
                    rows = rows.len(),
                    "secondary realtime friend presence snapshot persistence failed"
                );
            }
        }
        // 库里已知的确切在线起点：REST 行只说明「现在在线」，不带起点；不带上它
        // 整批刷新会把前端已有的 `onlineSinceMs` 覆写成 null（排序丢失）。
        // 读失败按「没有确切记录」继续投影：在线好友改用本轮刷新时刻作为下界起点。
        let online_since = match self.store.friend_online_since_ms(owner_user_id.as_str()) {
            Ok(map) => map,
            Err(error) => {
                tracing::warn!(
                    user_id = %owner_user_id.as_str(),
                    error = %error,
                    "secondary realtime friend online-since read failed"
                );
                HashMap::new()
            }
        };
        let patches =
            roster_projection_patches(&roster, owner_user_id.as_str(), &online_since, now_ms);
        if patches.is_empty() {
            return;
        }
        // 拉取是 HTTP 往返，返回时通道可能已停止 / 换代：投影前再校验一次。
        if !self.is_current_generation(&owner_user_id, generation) {
            return;
        }
        let total = patches.len();
        for chunk in patches.chunks(SECONDARY_ROSTER_PROJECTION_CHUNK) {
            let mut projection =
                FriendProjection::new(generation, 0).with_owner_user_id(owner_user_id.as_str());
            projection.patches = chunk.to_vec();
            self.event_bus.emit(projection);
        }
        tracing::info!(
            user_id = %owner_user_id.as_str(),
            friends = total,
            "secondary realtime friend roster refreshed on connect"
        );
    }

    /// 第二通道通知落库 + 投影发射。
    ///
    /// 与主通道不同，这里**不**做重富化（世界名 / 图片 / 发送者名补全），
    /// 也不触发桌面通知 / webhook / 自动化：第二通道只负责把 WS 载荷写进
    /// 该账号自己的 `{prefix}_notifications` 并让软件内通知面板可见。
    fn apply_notification_output(
        &self,
        owner_user_id: &OwnerId,
        generation: u64,
        output: RealtimeNotificationOutput,
    ) {
        // 通道取消 / 停用竞态：消息可能在 supervisor 退出前一刻到达。
        // 用通道代做轻量校验（等价主通道的 is_notification_context_current）。
        if !self.is_current_generation(owner_user_id, generation) {
            return;
        }
        let projection = output.projection;
        let persisted = match self.store.write_batch(owner_user_id, &output.persistence) {
            Ok(()) => true,
            Err(error) => {
                tracing::warn!(
                    user_id = owner_user_id.as_str(),
                    error = %error,
                    "secondary realtime notification persistence failed"
                );
                false
            }
        };
        if !persisted {
            return;
        }
        // 落库可能跨越通道停止：emit 前再校验一次通道代，避免停通道后仍推前端。
        if !self.is_current_generation(owner_user_id, generation) {
            return;
        }
        self.event_bus.emit(projection);
    }

    fn apply_friend_output(
        self: &Arc<Self>,
        owner_user_id: &OwnerId,
        generation: u64,
        context: &Arc<ChannelContext>,
        mut output: RealtimeFriendOutput,
    ) {
        // WS 里检测到的「档案有变化但字段不全」的好友：与主通道一样交给
        // 限速补拉（同一份 RealtimeFriendOutput 字段，第二通道过去直接丢弃）。
        let refetch_user_ids = std::mem::take(&mut output.profile_refetch_user_ids);
        let feed_entries = output.persistence.feed_entries.clone();
        let projection = output.projection;
        let persisted = match self.store.write_batch(owner_user_id, &output.persistence) {
            Ok(()) => true,
            Err(error) => {
                tracing::warn!(
                    user_id = owner_user_id.as_str(),
                    error = %error,
                    "secondary realtime batch persistence failed"
                );
                false
            }
        };
        if let Some(wake) = output.wake {
            self.schedule_wake(context, wake);
        }
        for change in output.icon_changes {
            self.schedule_avatar(owner_user_id, generation, context, change);
        }
        // 补拉不依赖本批落库结果：补拉结果会走自己的一轮落库 + 投影，
        // 主通道同样是在输出应用末尾无条件排程（失败丢弃，不重试风暴）。
        self.schedule_profile_refetches(owner_user_id, generation, context, refetch_user_ids);
        if !persisted {
            return;
        }
        // 在场切换同步写三档快照（`{prefix}_friend_presence_state`）：名册读侧
        // 优先消费它，重启 / 重连后不会退回旧档位；`active` 只有好友投影补丁
        // 的视图能区分。只有真正的 Online/Offline 事件才会走到这里（天然节流）。
        let presence_rows =
            presence_state_rows_from_output(&feed_entries, &projection, &Utc::now().to_rfc3339());
        if !presence_rows.is_empty() {
            if let Err(error) = self
                .store
                .write_friend_presence_states(owner_user_id.as_str(), &presence_rows)
            {
                tracing::warn!(
                    user_id = owner_user_id.as_str(),
                    error = %error,
                    rows = presence_rows.len(),
                    "secondary realtime friend presence snapshot persistence failed"
                );
            }
        }
        // 多账号：好友投影与主通道同款 payload，owner = 本通道账号，
        // generation = 本通道代；前端按 owner 把名册补丁分流到对应账号。
        let mut projection = projection;
        if projection.owner_user_id.trim().is_empty() {
            projection.owner_user_id = owner_user_id.as_str().to_string();
        }
        projection.generation = generation;
        self.event_bus.emit(projection);
        self.publish_feed_entries(owner_user_id, generation, context, feed_entries);
    }

    /// 为「档案有变化」的好友安排一次限速的完整档案补拉。
    ///
    /// 与主通道三条约束对齐：
    /// - 每（账号, 好友）10 秒最多一次（[`SECONDARY_PROFILE_REFETCH_THROTTLE_MS`]）；
    /// - 跨账号全局最多 [`SECONDARY_PROFILE_REFETCH_CONCURRENCY`] 个在途请求；
    /// - 排程时捕获好友 rev，补拉返回后若 rev 已被更新的 WS 事件推进则丢弃。
    ///
    /// 名额满时不排队（本通道保持轻量）：消息丢弃，下一个 WS 事件会再次触发。
    fn schedule_profile_refetches(
        self: &Arc<Self>,
        owner_user_id: &OwnerId,
        generation: u64,
        context: &Arc<ChannelContext>,
        user_ids: Vec<String>,
    ) {
        if user_ids.is_empty() || !self.is_current_generation(owner_user_id, generation) {
            return;
        }
        let mut seen = HashSet::new();
        let user_ids = user_ids
            .into_iter()
            .map(|user_id| user_id.trim().to_string())
            .filter(|user_id| !user_id.is_empty() && seen.insert(user_id.clone()))
            .collect::<Vec<_>>();
        if user_ids.is_empty() {
            return;
        }
        // 先在通道内捕获 rev（补拉期间若有更新的 WS 事件，apply 时会被 rev 检查拦下）。
        let revs = {
            let channel = context
                .channel
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            user_ids
                .iter()
                .filter_map(|user_id| {
                    channel
                        .friend_rev_of(user_id)
                        .map(|rev| (user_id.clone(), rev))
                })
                .collect::<HashMap<_, _>>()
        };
        let now_ms = Utc::now().timestamp_millis();
        let mut refetches = Vec::new();
        let reached_capacity = {
            let mut live = match self.live.lock() {
                Ok(live) => live,
                Err(error) => {
                    tracing::warn!("secondary realtime live lock failed: {error}");
                    return;
                }
            };
            // 锁内复查通道代：与 stop_account / finish_channel 的移除串行化。
            if !live
                .channels
                .get(owner_user_id.as_str())
                .is_some_and(|handle| handle.generation == generation)
            {
                return;
            }
            let mut reached_capacity = false;
            for user_id in user_ids {
                let Some(&expected_rev) = revs.get(&user_id) else {
                    continue;
                };
                let key = (owner_user_id.as_str().to_string(), user_id.clone());
                if live.profile_refetch_at.get(&key).is_some_and(|last_ms| {
                    now_ms.saturating_sub(*last_ms) < SECONDARY_PROFILE_REFETCH_THROTTLE_MS
                }) {
                    continue;
                }
                if live.profile_refetch_in_flight >= SECONDARY_PROFILE_REFETCH_CONCURRENCY {
                    reached_capacity = true;
                    break;
                }
                live.profile_refetch_at.insert(key, now_ms);
                live.profile_refetch_in_flight += 1;
                refetches.push((user_id, expected_rev));
            }
            reached_capacity
        };
        if reached_capacity {
            tracing::debug!(
                user_id = owner_user_id.as_str(),
                "secondary realtime profile refetch skipped; global concurrency limit reached"
            );
        }
        for (user_id, expected_rev) in refetches {
            let runtime = Arc::clone(self);
            let owner_user_id = owner_user_id.clone();
            let context = Arc::clone(context);
            let outcome = self.tasks.spawn(async move {
                runtime
                    .refetch_friend_profile(
                        owner_user_id,
                        generation,
                        context,
                        user_id,
                        expected_rev,
                    )
                    .await;
            });
            if outcome != TaskSpawnOutcome::Scheduled {
                // supervisor 已关闭：回滚在途计数（排程痕迹留给节流自然过期）。
                self.release_profile_refetch_slot();
            }
        }
    }

    /// 执行一次完整档案补拉：GET 该好友 → 应用 → 落库 + 投影（走常规输出路径）。
    async fn refetch_friend_profile(
        self: Arc<Self>,
        owner_user_id: OwnerId,
        generation: u64,
        context: Arc<ChannelContext>,
        user_id: String,
        expected_rev: u64,
    ) {
        let result = self
            .remote
            .fetch_user_profile(context.account.clone(), user_id.clone())
            .await;
        // 成功与失败都要释放并发名额，否则连续失败会把补拉通道锁死。
        self.release_profile_refetch_slot();
        let profile = match result {
            Ok(profile) => profile,
            Err(error) => {
                tracing::warn!(
                    user_id = %user_id,
                    error = %error,
                    "secondary realtime profile refetch failed"
                );
                return;
            }
        };
        // 通道停止 / 换代：补拉结果一律丢弃，不写库、不投影（自灭式退出）。
        if !self.is_current_generation(&owner_user_id, generation) {
            return;
        }
        let profile_user_id = profile
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if profile_user_id != user_id {
            tracing::warn!(
                expected_user_id = %user_id,
                profile_user_id = %profile_user_id,
                "secondary realtime profile refetch returned a different user"
            );
            return;
        }
        let now = Utc::now().to_rfc3339();
        let output = {
            let channel = context
                .channel
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            channel.apply_refetched_user_profile(&user_id, expected_rev, profile, &now)
        };
        let Some(output) = output else {
            // rev 已被更新的 WS 事件推进 / 好友已不在名册：旧档案直接作废。
            return;
        };
        self.apply_friend_output(&owner_user_id, generation, &context, output);
    }

    fn release_profile_refetch_slot(&self) {
        if let Ok(mut live) = self.live.lock() {
            live.profile_refetch_in_flight = live.profile_refetch_in_flight.saturating_sub(1);
        }
    }

    fn publish_feed_entries(
        &self,
        owner_user_id: &OwnerId,
        generation: u64,
        _context: &Arc<ChannelContext>,
        entries: Vec<FeedLiveEntry>,
    ) {
        if entries.is_empty() {
            return;
        }
        let mut live = match self.live.lock() {
            Ok(live) => live,
            Err(error) => {
                tracing::warn!("secondary realtime live lock failed: {error}");
                return;
            }
        };
        let current = live
            .channels
            .get(owner_user_id.as_str())
            .is_some_and(|handle| handle.generation == generation);
        if !current {
            return;
        }
        let sequence = live
            .feed_sequences
            .entry(owner_user_id.as_str().to_string())
            .or_insert(0);
        let mut upserts = Vec::with_capacity(entries.len());
        for mut entry in entries {
            entry.set_owner_user_id(owner_user_id.to_string());
            *sequence = sequence.saturating_add(1);
            upserts.push(RealtimeFeedUpsert {
                sequence: *sequence,
                entry,
            });
        }
        drop(live);
        // 与主通道完全一致的 payload 结构，仅 ownerUserId 是第二账号。
        self.event_bus.emit(RealtimeFeedProjection {
            generation,
            owner_user_id: owner_user_id.clone(),
            upserts,
            patches: Vec::new(),
        });
    }

    fn schedule_wake(self: &Arc<Self>, context: &Arc<ChannelContext>, wake: FriendWake) {
        let runtime = Arc::clone(self);
        let context = Arc::clone(context);
        self.tasks.spawn(async move {
            sleep_until_ms(wake.at_ms).await;
            let owner_user_id = context.owner_user_id.clone();
            let generation = context.generation;
            if !runtime.is_current_generation(&owner_user_id, generation) {
                return;
            }
            let now = Utc::now().to_rfc3339();
            let output = {
                let channel = context
                    .channel
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                channel.wake(&wake.user_id, &now)
            };
            if let Some(output) = output {
                runtime.apply_friend_output(&owner_user_id, generation, &context, output);
            }
        });
    }

    fn schedule_avatar(
        self: &Arc<Self>,
        owner_user_id: &OwnerId,
        generation: u64,
        context: &Arc<ChannelContext>,
        change: FriendIconChange,
    ) {
        let runtime = Arc::clone(self);
        let owner_user_id = owner_user_id.clone();
        let context = Arc::clone(context);
        let file_cache = self.file_cache.clone();
        let endpoint = context.endpoint.clone();
        self.tasks.spawn(async move {
            let Some(entry) =
                resolve_secondary_avatar_feed_entry(&file_cache, &endpoint, &change).await
            else {
                return;
            };
            if !runtime.is_current_generation(&owner_user_id, generation) {
                return;
            }
            let batch = RealtimePersistenceBatch {
                feed_entries: vec![entry.clone()],
                ..RealtimePersistenceBatch::default()
            };
            match runtime.store.write_batch(&owner_user_id, &batch) {
                Ok(()) => {
                    runtime.publish_feed_entries(&owner_user_id, generation, &context, vec![entry])
                }
                Err(error) => tracing::warn!(
                    user_id = owner_user_id.as_str(),
                    error = %error,
                    "secondary realtime avatar feed persistence failed"
                ),
            }
        });
    }

    fn is_current_generation(&self, owner_user_id: &OwnerId, generation: u64) -> bool {
        self.live
            .lock()
            .map(|live| {
                live.channels
                    .get(owner_user_id.as_str())
                    .is_some_and(|handle| handle.generation == generation)
            })
            .unwrap_or(false)
    }

    fn mark_connected(&self, owner_user_id: &OwnerId, generation: u64) {
        if !self.is_current_generation(owner_user_id, generation) {
            return;
        }
        let Ok(mut state) = self.load_state(owner_user_id.as_str()) else {
            return;
        };
        state.last_connected_at = Some(Utc::now().to_rfc3339());
        state.last_error = None;
        state.stale_credentials = false;
        state.stale_cookies_fingerprint = None;
        if let Err(error) = self.save_state(owner_user_id.as_str(), &state) {
            tracing::warn!(error = %error, "secondary realtime connected state save failed");
        }
    }

    fn mark_stale(&self, user_id: &str, fingerprint: &str, reason: &str, status_code: Option<i32>) {
        let mut state = self.load_state(user_id).unwrap_or_default();
        let now = Utc::now().to_rfc3339();
        state.stale_credentials = true;
        state.stale_cookies_fingerprint = Some(fingerprint.to_string());
        state.last_attempt_at = Some(now);
        state.last_error = Some(format!(
            "VRChat rejected the saved cookies for the realtime channel ({}{}); log in again to refresh them.",
            status_code
                .map(|code| format!("HTTP {code}"))
                .unwrap_or_else(|| "auth failure".into()),
            if reason.trim().is_empty() {
                String::new()
            } else {
                format!(": {reason}")
            }
        ));
        if let Err(error) = self.save_state(user_id, &state) {
            tracing::warn!(user_id, error = %error, "secondary realtime stale state save failed");
        }
        tracing::warn!(
            user_id,
            status_code,
            "secondary realtime stopped after VRChat rejected the saved credentials"
        );
    }

    fn record_error(&self, user_id: &str, reason: &str) {
        let Ok(mut state) = self.load_state(user_id) else {
            return;
        };
        state.last_attempt_at = Some(Utc::now().to_rfc3339());
        state.last_error = Some(reason.to_string());
        let _ = self.save_state(user_id, &state);
    }

    fn note_attempt(&self, user_id: &str) {
        let Ok(mut state) = self.load_state(user_id) else {
            return;
        };
        state.last_attempt_at = Some(Utc::now().to_rfc3339());
        let _ = self.save_state(user_id, &state);
    }

    fn config_key(&self, user_id: &str) -> String {
        format!("{}{}", ACCOUNT_REALTIME_CONFIG_KEY_PREFIX, user_id.trim())
    }

    fn state_key(&self, user_id: &str) -> String {
        format!("{}{}", user_id.trim(), REALTIME_CHANNEL_STATE_KEY_SUFFIX)
    }

    fn load_state(&self, user_id: &str) -> Result<SecondaryRealtimeChannelState> {
        let value = self.config.get_json(&self.state_key(user_id), json!({}))?;
        Ok(serde_json::from_value(value).unwrap_or_default())
    }

    fn save_state(&self, user_id: &str, state: &SecondaryRealtimeChannelState) -> Result<()> {
        let value = serde_json::to_value(state).map_err(|error| {
            Error::Custom(format!(
                "secondary realtime state serialization failed: {error}"
            ))
        })?;
        self.config.set_json(&self.state_key(user_id), &value)
    }
}

struct SecondaryRealtimeMessageSink {
    runtime: Weak<SecondaryRealtimeRuntime>,
    generation: u64,
    context: Arc<ChannelContext>,
}

impl RealtimeMessageSink for SecondaryRealtimeMessageSink {
    fn handle_realtime_transport_status(
        &self,
        generation: u64,
        _session_generation: u64,
        _session: &RealtimeSessionContext,
        status: RealtimeWsStatus,
    ) {
        if generation != self.context.generation || generation != self.generation {
            return;
        }
        match status {
            RealtimeWsStatus::Connected => {
                self.context.connected.store(true, Ordering::Release);
                // 连接即在线证据：无明确 state 时给在场快照一个 online 兜底。
                // 兜底改变了快照（空 → online）时同样投影，前端自卡在连上的
                // 瞬间就能亮起来，不必等第一条 user-update。
                let snapshot = {
                    let channel = self
                        .context
                        .channel
                        .lock()
                        .unwrap_or_else(|error| error.into_inner());
                    let before = channel.presence_snapshot();
                    channel.mark_connected();
                    let after = channel.presence_snapshot();
                    (after != before).then_some(after)
                };
                if let Some(runtime) = self.runtime.upgrade() {
                    runtime.mark_connected(&self.context.owner_user_id, generation);
                    if let Some(snapshot) = snapshot {
                        runtime.emit_self_update(
                            &self.context.owner_user_id,
                            generation,
                            &snapshot,
                        );
                    }
                    // 自卡装扮只能来自该账号自己的完整档案（WS 自身事件不带
                    // 完整装扮）：连上就补拉一次，60 秒节流防重连风暴。
                    runtime.schedule_self_profile_fetch(&self.context, generation);
                    // 全量好友名册刷新：WS 只推增量，连接期间状态没变过 /
                    // 离线期间上下线的好友不会自己纠正——连上就按 API 的
                    // 权威在场对齐一次，并全量投影响应前端名册。
                    runtime.schedule_roster_refresh(&self.context, generation);
                }
            }
            RealtimeWsStatus::Idle
            | RealtimeWsStatus::Connecting
            | RealtimeWsStatus::Disconnected
            | RealtimeWsStatus::Error
            | RealtimeWsStatus::AuthFailure => {
                self.context.connected.store(false, Ordering::Release);
            }
        }
    }

    fn handle_realtime_ws_message(
        &self,
        generation: u64,
        _session_generation: u64,
        _session: &RealtimeSessionContext,
        payload: &RealtimeWsMessagePayload,
    ) {
        if generation != self.context.generation || generation != self.generation {
            return;
        }
        let Some(runtime) = self.runtime.upgrade() else {
            return;
        };
        runtime.handle_message(
            &self.context.owner_user_id,
            generation,
            &self.context,
            payload,
        );
    }
}

fn reconnect_delay(attempt: u32, initial: Duration, max: Duration) -> Duration {
    let factor = 1_u32.checked_shl(attempt.min(16)).unwrap_or(u32::MAX);
    initial.saturating_mul(factor).min(max)
}

/// 在途名册刷新标记的清理守卫。
///
/// 任务 panic / 被丢弃 / 正常完成都会 drop 它并把账号从 `roster_refresh_in_flight`
/// 移除——否则一次异常会把该账号的连接刷新永久卡死（只能重启进程）。
struct RosterRefreshGuard {
    runtime: Weak<SecondaryRealtimeRuntime>,
    owner_user_id: String,
}

impl Drop for RosterRefreshGuard {
    fn drop(&mut self) {
        let Some(runtime) = self.runtime.upgrade() else {
            return;
        };
        let Ok(mut live) = runtime.live.lock() else {
            return;
        };
        live.roster_refresh_in_flight.remove(&self.owner_user_id);
    }
}

/// 全量名册 → 好友投影补丁（每位好友一条，覆盖全部好友，含离线纠正）。
///
/// `record` 只带最小可渲染字段（id / 名字 / 名册头像 + `last_activity` /
/// `last_login`）：档案字段由落库名册水合与后续 WS 补丁维护，这里不重复搬运
/// 整份用户对象（上千好友时事件会膨胀到兆级）。`presence` 用与主通道同形的
/// 视图，`active` 档由此进入前端。
///
/// `online_since`（`user_id → 确切起点 epoch ms`，来自 `friend_online_since_ms`）
/// 只对在线好友生效：REST 行不带在线起点，缺了它整批刷新会把前端已有的
/// `onlineSinceMs` 冲成 null；表里没有的好友用本轮刷新时刻 `now_ms` 作为
/// 首次看到在线的下界起点（`onlineSinceLowerBound: true`）。
fn roster_projection_patches(
    entries: &[Value],
    owner_user_id: &str,
    online_since: &HashMap<String, i64>,
    now_ms: i64,
) -> Vec<FriendProjectionPatch> {
    let owner_user_id = owner_user_id.trim();
    let mut seen = HashSet::new();
    let mut patches = Vec::new();
    for entry in entries {
        let Some(object) = entry.as_object() else {
            continue;
        };
        let user_id = object
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim();
        if user_id.is_empty() || user_id == owner_user_id || !seen.insert(user_id.to_string()) {
            continue;
        }
        let display_name = meaningful_display_name(
            object
                .get("displayName")
                .and_then(Value::as_str)
                .unwrap_or_default(),
            object
                .get("username")
                .and_then(Value::as_str)
                .unwrap_or_default(),
            user_id,
        )
        .unwrap_or_else(|| user_id.to_string());
        let mut record = FriendRecord {
            id: user_id.to_string(),
            display_name: display_name.into(),
            ..FriendRecord::default()
        };
        // 名册头像（缩略图尺寸，与落库 `avatar_url` 同一取值函数）：前端补丁
        // 合并只从 `iconUrl` 读头像，缺失好友（本地名册还没有的）也能先显示。
        record.icon_url = avatar_url_from_value(entry).to_string();
        // 离线行的「最后活跃 / 最后登录」排序吃这两个键（主通道基线的
        // `FriendRecord` 同样保留它们）：REST 行带了就透出，缺失 / null 保持
        // `OptionalCompactString` 的「缺失」语义，不写空串。
        let text = |key: &str| {
            object
                .get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
        };
        if let Some(last_activity) = text("last_activity") {
            record.last_activity = last_activity.into();
        }
        if let Some(last_login) = text("last_login") {
            record.last_login = last_login.into();
        }
        let kind = FriendPresenceKind::from_api_row(entry);
        patches.push(FriendProjectionPatch {
            user_id: user_id.to_string(),
            record,
            presence: PresenceEntry {
                // 与主通道 / 温备对账一致用 rev 0：副账号名册不看 rev。
                rev: 0,
                view: api_row_presence_view_with_since(
                    kind,
                    entry,
                    online_since.get(user_id).copied(),
                    now_ms,
                ),
            },
        });
    }
    patches
}

/// 从一批落库结果里挑出「在场刚发生变化」的好友，生成三档快照行。
///
/// WS 输出里只有真正的在场切换才会产生 Online / Offline feed 事件（状态 /
/// 位置之外的事件不会），所以这里天然按变化节流。档位与位置优先取同一份
/// 输出里好友投影补丁的在场视图（`active` 只有那里能区分）；补丁缺该好友时
/// 回退到 feed 事件本身（Online / Offline 两档）。
fn presence_state_rows_from_output(
    entries: &[FeedLiveEntry],
    projection: &FriendProjection,
    updated_at: &str,
) -> Vec<FriendPresenceStateRow> {
    let patches_by_id = projection
        .patches
        .iter()
        .map(|patch| (patch.user_id.as_str(), patch))
        .collect::<HashMap<_, _>>();
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    for entry in entries {
        let (user_id, fallback_state, fallback_location) = match entry {
            FeedLiveEntry::Online {
                user_id, location, ..
            } => (user_id, FRIEND_STATE_ONLINE, location.as_str()),
            FeedLiveEntry::Offline { user_id, .. } => (user_id, FRIEND_STATE_OFFLINE, ""),
            _ => continue,
        };
        if user_id.trim().is_empty() || !seen.insert(user_id.clone()) {
            continue;
        }
        let row = patches_by_id
            .get(user_id.as_str())
            .and_then(|patch| {
                FriendPresenceStateRow::from_presence_view(
                    user_id,
                    &patch.presence.view,
                    updated_at,
                )
            })
            .unwrap_or_else(|| FriendPresenceStateRow {
                user_id: user_id.clone(),
                state: fallback_state.to_string(),
                location: fallback_location.to_string(),
                platform: String::new(),
                updated_at: updated_at.to_string(),
            });
        rows.push(row);
    }
    rows
}

async fn wait_cancelled(cancel_rx: &mut watch::Receiver<u64>, generation: u64) {
    loop {
        if *cancel_rx.borrow() != generation {
            return;
        }
        if cancel_rx.changed().await.is_err() {
            return;
        }
    }
}

async fn sleep_until_ms(at_ms: i64) {
    loop {
        let remaining_ms = at_ms.saturating_sub(Utc::now().timestamp_millis());
        if remaining_ms <= 0 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(
            u64::try_from(remaining_ms).unwrap_or(u64::MAX),
        ))
        .await;
    }
}

fn cookies_fingerprint(cookies: &str) -> String {
    let digest = Sha256::digest(cookies.as_bytes());
    digest
        .iter()
        .take(16)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(test)]
mod tests;
