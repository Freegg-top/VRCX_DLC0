//! 温备同步 worker 的应用层运行时。
//!
//! 一轮同步的形状（架构定案，勿越界）：
//! 1. 从 saved credentials 列出除当前活跃会话以外的所有账号；
//!    被「按账号登出」显式禁用的账号（configs `accountRealtime_<userId>`
//!    为 false）本轮跳过；
//! 2. 每个账号用自己 cookie 快照打开的隔离会话，串行拉好友名册 + 通知
//!    （v1 / v2 / 隐藏好友请求），分页遵循 VRChat 的 `n` / `offset`；
//!    名册两段（在线 / 离线）都完整后落库，并按 API 的权威在场状态对账：
//!    与库内最近一条 Online/Offline 事件不一致的好友补一条 feed 事件，
//!    同时 emit 一次好友投影（照老 VRCX `refreshFriendsStatus` 的方案——
//!    API 说是什么状态就是什么状态，漏掉的事件最多存活到下一轮）；
//!    随后做两类低频新鲜化（失败只记日志、不阻塞已同步的数据）：
//!    - 屏蔽 / 静音快照 → 整体替换该账号自己的 `{prefix}_moderation`；
//!    - 收藏世界 / 模型 → 摘要写入实体缓存（**不写**本地自建收藏表）；
//! 3. 账号之间允许并行，但全局并发不超过 [`WARM_SYNC_MAX_ACCOUNT_CONCURRENCY`]；
//! 4. 任何请求返回 401 → 该账号标记「凭据过期」并立刻停止该账号本轮；
//! 5. 任意请求返回 429 → 读取 `Retry-After` 做全局退避，本轮剩余账号跳过。
//!
//! 状态持久化在 configs 的 `{user_id}_warmSyncState` 键里，供概览命令读取；
//! 正在同步的瞬时状态只存在内存里。

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::Utc;
use futures_util::future::BoxFuture;
use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::time::Instant;
use vrcx_0_application_core::{ConfigStore, Error, RequestPacer, Result, RuntimeEventBus};
use vrcx_0_application_realtime::{FriendProjection, FriendProjectionPatch};
use vrcx_0_contracts::account::AccountSyncStatus;
use vrcx_0_contracts::feed_live::FeedLiveEntry;
use vrcx_0_core::friends::{
    avatar_url_from_value, friend_profile_json, meaningful_display_name, FriendRecord,
};
use vrcx_0_core::json::RawJson;
use vrcx_0_core::location::parse_location;
use vrcx_0_core::presence::{Place, PresenceEntry, PresencePlace, PresenceView};
use vrcx_0_core::trust::compute_trust_level;
use vrcx_0_core::vrchat_endpoints::normalize_vrchat_api_endpoint;

use crate::auth::{saved_credential_session_data, saved_snapshot, AuthCredentialStore};
use crate::social::{build_notification_sync_write, NotificationPages};

use super::presence::{FriendPresenceKind, FriendPresenceStateRow};
use super::secondary_realtime::account_realtime_enabled;
use super::MULTI_ACCOUNT_ENABLED_CONFIG_KEY;

/// 每个账号温备状态（JSON）的 configs 键后缀。
pub const WARM_SYNC_STATE_KEY_SUFFIX: &str = "_warmSyncState";
/// 账号之间的最大并发数（VRChat 限流铁律：全局并发 ≤2）。
pub const WARM_SYNC_MAX_ACCOUNT_CONCURRENCY: usize = 2;
/// 好友名册每页条数。
pub const WARM_SYNC_FRIEND_PAGE_SIZE: i32 = 100;
/// 通知每页条数。
pub const WARM_SYNC_NOTIFICATION_PAGE_SIZE: i32 = 100;
/// 收藏（世界 / 模型）每页条数。
pub const WARM_SYNC_FAVORITE_PAGE_SIZE: i32 = 100;
/// 单个数据源的最大分页数（防止异常响应导致无限翻页）。
pub const WARM_SYNC_MAX_PAGES: usize = 50;
/// 同一账号相邻请求的最小间隔，避免突发请求。
pub const WARM_SYNC_REQUEST_SPACING: Duration = Duration::from_millis(250);
/// 429 响应没有可解析的 `Retry-After` 时的保守退避。
pub const WARM_SYNC_DEFAULT_RATE_LIMIT_BACKOFF_SECONDS: u64 = 60;
/// 全局退避上限（避免异常响应头把 worker 停太久）。
pub const WARM_SYNC_MAX_RATE_LIMIT_BACKOFF_SECONDS: u64 = 15 * 60;

/// 一个可以温备同步的已保存账号（cookie 快照已在内存里解锁）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WarmSyncAccount {
    pub user_id: String,
    pub endpoint: String,
    pub cookies: String,
}

/// 当前好友名册的一行（用于计算 upsert / delete 差异）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WarmSyncFriendRow {
    pub user_id: String,
    pub display_name: String,
    pub trust_level: String,
    pub friend_number: i64,
}

/// 名册差异中要写入/更新的一行。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WarmSyncFriendUpsert {
    pub user_id: String,
    pub display_name: String,
    pub trust_level: String,
    /// 0 表示新好友，由持久化层分配下一个编号。
    pub friend_number: i64,
    /// 名册头像 URL（缩略图尺寸）；空串不覆盖已有值。
    pub avatar_url: String,
    /// 好友档案子集 JSON（`friend_profile_json` 的产品）；
    /// None / 空白不覆盖已有值。
    pub profile_json: Option<String>,
}

/// 好友的真实在场状态（三档，与前端 / 主通道的 `StateBucket` 同义）。
///
/// 温备只按 REST 名册行的 `platform` 判定（照老 VRCX 的
/// `refreshFriendsStatus` → `refetchBrokenFriends`）：
/// `platform === 'web'` → active；`platform` 非空 → online；否则 offline。
/// 与 `social_baseline` 的 `infer_state_from_platform` 同一判定。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WarmSyncFriendState {
    Online,
    Active,
    Offline,
}

impl WarmSyncFriendState {
    /// 从一条 REST 好友行判定真实状态。
    ///
    /// 与第二通道连接刷新 / WS 事件共用同一份三档判定
    /// （[`FriendPresenceKind::from_api_row`]）：`platform === 'web'` → active；
    /// platform 非空 → online；否则 offline（平台缺失但位置是在场证据时按在线）。
    pub fn from_api_row(entry: &Value) -> Self {
        match FriendPresenceKind::from_api_row(entry) {
            FriendPresenceKind::Online => Self::Online,
            FriendPresenceKind::Active => Self::Active,
            FriendPresenceKind::Offline => Self::Offline,
        }
    }

    /// 从 `{prefix}_feed_online_offline.type` 回放状态（`Online` / `Offline`）。
    /// 未知类型返回 None（按「没有历史记录」处理，下一轮会被纠正）。
    pub fn from_feed_type(value: Option<&str>) -> Option<Self> {
        match value.map(str::trim)? {
            value if value.eq_ignore_ascii_case("online") => Some(Self::Online),
            value if value.eq_ignore_ascii_case("offline") => Some(Self::Offline),
            _ => None,
        }
    }

    /// 是否算「在场」（含 web 的 active 档）。
    pub fn is_present(self) -> bool {
        !matches!(self, Self::Offline)
    }
}

/// 库内回放出的好友在场状态（在线状态对账的输入）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WarmSyncFriendPresence {
    pub user_id: String,
    /// 最近一条 Online/Offline 事件归一化出的状态；
    /// None = 名册里从未记录过在场变化。
    pub state: Option<WarmSyncFriendState>,
    /// 最近一条 Online 事件的 `created_at`（写 Offline 事件时作为在线时长起点）。
    pub online_since: Option<String>,
    /// 最后已知位置（最近 Online 事件位置与最新 GPS 位置里更晚的那个）。
    pub last_location: Option<String>,
}

/// 一条「API 状态与库内状态不一致」的纠正（对账计划的一行）。
#[derive(Clone, Debug, PartialEq)]
pub struct WarmSyncPresenceCorrection {
    pub user_id: String,
    pub display_name: String,
    /// API 给出的真实状态（要写入 / 投影的目标状态）。
    pub state: WarmSyncFriendState,
    /// 写进 feed 事件、并参与投影 place 的位置：
    /// Online / Active 用 API 行位置，Offline 用最后已知位置。
    pub location: String,
    /// API 行的 `travelingToLocation`（在线好友正在传送时投影 place 需要）。
    pub traveling_to: String,
    /// API 行的 `platform`（Active 档投影的平台；Online 档透传）。
    pub platform: String,
    /// Offline 事件的在线时长起点（最近一次 Online 事件时间）。
    pub online_since: Option<String>,
    /// 投影补丁携带的好友记录（REST 行反序列化）。
    pub record: FriendRecord,
}

/// 温备对账投影使用的 generation。
///
/// 前端副账号名册的 generation 是「每个通道自己的代」，只对「比已见过的更小」
/// 做丢弃；`0` 既不推进水位（`generation > 0` 才更新），也永远不会被判为回退，
/// 因此固定用 0：温备轮是旁路纠错，不能挤掉 / 污染第二通道自己的代。
/// （用递增计数反而会在通道换代后把它自己的投影判成旧批次。）
pub const WARM_SYNC_PRESENCE_PROJECTION_GENERATION: u64 = 0;

/// API 行没给位置时的在线哨兵（platform 非空但 location 为空是异常数据，
/// 至少让事件保持「在线且位置未知」而不是落成离线）。
const WARM_SYNC_UNKNOWN_ONLINE_LOCATION: &str = "private";

/// 离线哨兵：好友没有任何历史位置时写进 Offline 事件的位置
/// （与老 VRCX / feed 读侧约定的 `offline` 一致）。
const WARM_SYNC_OFFLINE_LOCATION: &str = "offline";

/// 温备 worker 拉取的数据源。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum WarmSyncFetchKind {
    /// 在线好友列表（`offline=false`）。
    Friends,
    /// 离线段好友列表（`offline=true`）。
    ///
    /// 不同文档版本对 `offline=true` 的描述有歧义（“包含离线”vs“仅离线”），
    /// 因此 worker 像现有 baseline 一样两次拉取后合并，避免误删在线好友。
    FriendsOffline,
    NotificationsV1,
    NotificationsV2,
    HiddenFriendRequests,
    /// 屏蔽 / 静音列表（`GET auth/user/playermoderations`，无分页参数，
    /// 一次返回该账号全部记录）。
    PlayerModerations,
    /// 该账号收藏的世界（`GET worlds/favorites`，分页，行内带世界摘要，
    /// 直接喂给实体缓存；不写本地收藏表——本地收藏是用户自建数据）。
    FavoriteWorlds,
    /// 该账号收藏的模型（`GET avatars/favorites`，分页，行内带模型摘要）。
    FavoriteAvatars,
}

impl WarmSyncFetchKind {
    fn label(self) -> &'static str {
        match self {
            Self::Friends => "friend roster (online)",
            Self::FriendsOffline => "friend roster (offline segment)",
            Self::NotificationsV1 => "notification v1",
            Self::NotificationsV2 => "notification v2",
            Self::HiddenFriendRequests => "hidden friend requests",
            Self::PlayerModerations => "player moderation list",
            Self::FavoriteWorlds => "favorite worlds",
            Self::FavoriteAvatars => "favorite avatars",
        }
    }

    fn page_size(self) -> i32 {
        match self {
            Self::Friends | Self::FriendsOffline => WARM_SYNC_FRIEND_PAGE_SIZE,
            Self::NotificationsV1 | Self::NotificationsV2 | Self::HiddenFriendRequests => {
                WARM_SYNC_NOTIFICATION_PAGE_SIZE
            }
            Self::FavoriteWorlds | Self::FavoriteAvatars => WARM_SYNC_FAVORITE_PAGE_SIZE,
            // 播放器审核接口不分页：page_size 只用于判断「本页是否已满」，
            // 该类型在 fetch_pages 里单次请求后直接返回（见 `is_paged`）。
            Self::PlayerModerations => WARM_SYNC_NOTIFICATION_PAGE_SIZE,
        }
    }

    /// 是否支持 `n` / `offset` 分页。不分页的数据源只发一次请求。
    fn is_paged(self) -> bool {
        !matches!(self, Self::PlayerModerations)
    }
}

/// 一次分页请求的描述（endpoint 由会话自身持有）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WarmSyncFetch {
    pub kind: WarmSyncFetchKind,
    pub page_size: i32,
    pub offset: i32,
}

/// 分页请求的原始结果；状态码交给应用层判定 401 / 429 / 其它失败。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WarmSyncFetchResult {
    pub status: i32,
    pub body: String,
    pub retry_after_seconds: Option<u64>,
}

pub type WarmSyncSessionFuture<'a> = BoxFuture<'a, Result<WarmSyncFetchResult>>;

/// 单个账号的隔离网络会话。
///
/// 生产实现持有独立 cookie jar 的 Web 客户端；调用方保证同一账号的
/// `fetch` 串行执行（worker 按账号顺序 await）。
pub trait WarmSyncSession: Send + Sync {
    fn fetch<'a>(&'a self, fetch: WarmSyncFetch) -> WarmSyncSessionFuture<'a>;
}

/// 打开隔离会话的端口（每账号一次，恢复该账号的 cookie 快照）。
pub trait WarmSyncRemote: Send + Sync {
    fn open_session(&self, account: &WarmSyncAccount) -> Result<Arc<dyn WarmSyncSession>>;
}

/// 待落库的通知数据（已归一化）。
pub struct WarmSyncNotificationWrite {
    pub visible_friend_requests: Vec<RawJson>,
    pub visible_complete: bool,
    pub hidden_friend_requests: Vec<RawJson>,
    pub hidden_complete: bool,
    pub notification_v1_upserts: Vec<RawJson>,
    pub notification_v2_upserts: Vec<RawJson>,
}

/// 温备 worker 的持久化端口（所有写入都落在该账号自己的分表）。
pub trait WarmSyncStore: Send + Sync {
    fn friend_roster(&self, owner_user_id: &str) -> Result<Vec<WarmSyncFriendRow>>;

    fn write_friend_roster(
        &self,
        owner_user_id: &str,
        upserts: &[WarmSyncFriendUpsert],
        deletes: &[String],
    ) -> Result<()>;

    /// 该账号**名册里**每个好友当前的在场状态（`{prefix}_feed_online_offline`
    /// 最近一条事件回放 + 最后已知位置），供在线状态对账。
    ///
    /// 名册外的历史行不返回：对账只纠正现存好友，不复活已删除好友的旧事件。
    fn friend_presence(&self, owner_user_id: &str) -> Result<Vec<WarmSyncFriendPresence>>;

    /// 把对账差异写成 `{prefix}_feed_online_offline` 的 Online / Offline 事件。
    ///
    /// 实现侧应保证一次调用是一个事务 / 一次批量写入：一轮最多几十条差异。
    fn write_friend_presence(&self, owner_user_id: &str, entries: &[FeedLiveEntry]) -> Result<()>;

    /// 把 API 名册的权威在场写进该账号自己的 `{prefix}_friend_presence_state`。
    ///
    /// 与第二通道连接刷新 / WS 在场变化**同一套写入路径**（实现侧单调：
    /// `updated_at` 更旧的观察不会覆盖更新的行），温备轮只是兜底，不会把
    /// 副通道刚写下的新状态盖回旧值。这是 `AccountFriendEntry.state` 能表达
    /// `active` 档的持久化来源。
    fn write_friend_presence_states(
        &self,
        owner_user_id: &str,
        rows: &[FriendPresenceStateRow],
    ) -> Result<()>;

    fn write_notifications(
        &self,
        owner_user_id: &str,
        write: WarmSyncNotificationWrite,
    ) -> Result<()>;

    /// 用远程屏蔽 / 静音快照整体替换该账号的 `{prefix}_moderation`。
    ///
    /// 语义与主通道一致（`local_moderation_sync_snapshot`）：快照是权威的，
    /// 列表里已不存在的目标会被删除；未知类型 / 空行由实现侧过滤。
    fn write_moderation(
        &self,
        owner_user_id: &str,
        rows: Vec<crate::social::RemoteModerationInput>,
    ) -> Result<()>;

    /// 收藏行里的世界 / 模型摘要写进实体缓存（按该账号的 user + endpoint 作用域）。
    ///
    /// 不写本地收藏表：`vrcx0_favorite_group/item` 是用户自建的本地收藏，
    /// 与 VRChat 远程收藏是两个语义，混写会让收藏页出现重复条目。
    fn write_favorite_entities(
        &self,
        owner_user_id: &str,
        endpoint: &str,
        worlds: &[Value],
        avatars: &[Value],
    ) -> Result<()>;
}

/// 每个账号的持久化温备状态。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmSyncState {
    #[serde(default)]
    pub last_synced_at: Option<String>,
    #[serde(default)]
    pub stale_credentials: bool,
    /// 401 时记录的 cookie 快照指纹；凭据被更新（指纹变化）后才会重试。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stale_cookies_fingerprint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_attempt_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

/// 概览命令使用的账号温备状态快照。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WarmSyncAccountStatus {
    pub owner_user_id: String,
    pub last_synced_at: Option<String>,
    pub sync_status: AccountSyncStatus,
}

/// 一轮温备同步的结果（后台任务状态文案用）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WarmSyncRoundOutcome {
    /// 开关关闭：worker 完全不动。
    Disabled,
    /// 429 全局退避尚未结束。
    BackingOff { remaining_seconds: u64 },
    /// 本轮跑完（可能包含部分失败 / 跳过）。
    Completed {
        synced: u32,
        stale_credentials: u32,
        failed: u32,
        skipped: u32,
        rate_limited: bool,
    },
}

impl WarmSyncRoundOutcome {
    pub fn summary(&self) -> String {
        match self {
            Self::Disabled => "account warm sync is disabled".into(),
            Self::BackingOff { remaining_seconds } => format!(
                "account warm sync is backing off for another {remaining_seconds}s after a rate limit"
            ),
            Self::Completed {
                synced,
                stale_credentials,
                failed,
                skipped,
                rate_limited,
            } => format!(
                "account warm sync: {synced} synced, {stale_credentials} stale credentials, {failed} failed, {skipped} skipped{}",
                if *rate_limited { " (rate limited)" } else { "" }
            ),
        }
    }
}

#[derive(Default)]
struct WarmSyncLiveState {
    syncing: HashSet<String>,
    backoff_until: Option<Instant>,
}

/// 温备同步运行时。
pub struct WarmSyncRuntime {
    config: Arc<dyn ConfigStore>,
    credentials: Arc<dyn AuthCredentialStore>,
    remote: Arc<dyn WarmSyncRemote>,
    store: Arc<dyn WarmSyncStore>,
    /// 好友投影事件总线（与第二通道共用）：对账差异据此即时纠正前端名册。
    event_bus: RuntimeEventBus,
    live: Mutex<WarmSyncLiveState>,
}

impl WarmSyncRuntime {
    pub fn new(
        config: Arc<dyn ConfigStore>,
        credentials: Arc<dyn AuthCredentialStore>,
        remote: Arc<dyn WarmSyncRemote>,
        store: Arc<dyn WarmSyncStore>,
        event_bus: RuntimeEventBus,
    ) -> Self {
        Self {
            config,
            credentials,
            remote,
            store,
            event_bus,
            live: Mutex::new(WarmSyncLiveState::default()),
        }
    }

    /// 多账号总开关（configs `multiAccountEnabled`，默认开）。
    pub fn multi_account_enabled(&self) -> Result<bool> {
        self.config.get_bool(MULTI_ACCOUNT_ENABLED_CONFIG_KEY, true)
    }

    /// 写入多账号总开关；下一轮 worker 立即按新值决定是否跳过。
    pub fn set_multi_account_enabled(&self, enabled: bool) -> Result<()> {
        self.config
            .set_bool(MULTI_ACCOUNT_ENABLED_CONFIG_KEY, enabled)
    }

    /// 单账号的「在线」开关（与第二实时通道共用 configs
    /// `accountRealtime_<userId>` 键）是否被**显式**关闭。
    ///
    /// 语义（与按账号登出 / 设置页「在线」开关一致）：
    /// - 键不存在 → 默认在线：温备照常（保持既有行为，老数据账号不受影响）；
    /// - 键为 true → 在线：温备 + 实时通道都可参与；
    /// - 键为 false（登出 / 关闭「在线」开关）→ 温备与实时通道都跳过该账号。
    ///
    /// 这里读的是 [`account_realtime_enabled`]（键缺失 = 在线），**不**用第二
    /// 实时通道的平台默认值：安卓上副账号的第二 WS 默认关闭，但温备轮询照跑。
    ///
    /// 读失败按「未禁用」处理，避免配置抖动误停同步。
    fn account_disabled(&self, user_id: &str) -> bool {
        account_realtime_enabled(self.config.as_ref(), user_id)
            .map(|enabled| !enabled)
            .unwrap_or(false)
    }

    /// 单个账号的概览状态：syncing 优先于持久化的 stale / 登出。
    pub fn account_status(&self, owner_user_id: &str) -> Result<WarmSyncAccountStatus> {
        let owner_user_id = owner_user_id.trim();
        if owner_user_id.is_empty() {
            return Ok(WarmSyncAccountStatus {
                owner_user_id: String::new(),
                last_synced_at: None,
                sync_status: AccountSyncStatus::Idle,
            });
        }
        let state = self.load_state(owner_user_id)?;
        let syncing = self
            .live
            .lock()
            .map(|live| live.syncing.contains(owner_user_id))
            .unwrap_or(false);
        Ok(WarmSyncAccountStatus {
            owner_user_id: owner_user_id.to_string(),
            last_synced_at: state.last_synced_at,
            sync_status: if syncing {
                AccountSyncStatus::Syncing
            } else if self.account_disabled(owner_user_id) {
                // 按账号登出：UI 据此显示「离线」（保留账号数据）。
                AccountSyncStatus::LoggedOut
            } else if state.stale_credentials {
                AccountSyncStatus::StaleCredentials
            } else {
                AccountSyncStatus::Idle
            },
        })
    }

    pub fn account_statuses(
        &self,
        owner_user_ids: &[String],
    ) -> Result<Vec<WarmSyncAccountStatus>> {
        owner_user_ids
            .iter()
            .map(|owner_user_id| self.account_status(owner_user_id))
            .collect()
    }

    /// 执行一轮温备同步；`active_user_id` 是当前活跃会话账号（必须跳过）。
    ///
    /// 温备不再有独立开关（设置页旧「后台同步非活跃账号」已删）：它是
    /// 「所有账号数据都会拉取」的底层保障，只受多账号总开关约束。
    pub async fn run_round(&self, active_user_id: Option<&str>) -> Result<WarmSyncRoundOutcome> {
        // 多账号总开关关闭：回到单账号模式，本轮零动作（不发请求、不写表）。
        if !self.multi_account_enabled()? {
            return Ok(WarmSyncRoundOutcome::Disabled);
        }
        if let Some(remaining_seconds) = self.backoff_remaining() {
            return Ok(WarmSyncRoundOutcome::BackingOff { remaining_seconds });
        }

        let (accounts, eligible) = self.collect_accounts(active_user_id)?;
        let mut skipped =
            u32::try_from(eligible.saturating_sub(accounts.len())).unwrap_or(u32::MAX);

        let outcomes = stream::iter(accounts)
            .map(|account| self.sync_account(account))
            .buffer_unordered(WARM_SYNC_MAX_ACCOUNT_CONCURRENCY)
            .collect::<Vec<_>>()
            .await;

        let mut synced = 0_u32;
        let mut stale_credentials = 0_u32;
        let mut failed = 0_u32;
        let mut rate_limited = false;
        for outcome in outcomes {
            match outcome {
                AccountSyncOutcome::Synced => synced = synced.saturating_add(1),
                AccountSyncOutcome::StaleCredentials => {
                    stale_credentials = stale_credentials.saturating_add(1)
                }
                AccountSyncOutcome::RateLimited { .. } => {
                    rate_limited = true;
                    skipped = skipped.saturating_add(1);
                }
                AccountSyncOutcome::Failed { .. } | AccountSyncOutcome::SaveFailed { .. } => {
                    failed = failed.saturating_add(1)
                }
                AccountSyncOutcome::Skipped { .. } => skipped = skipped.saturating_add(1),
            }
        }
        Ok(WarmSyncRoundOutcome::Completed {
            synced,
            stale_credentials,
            failed,
            skipped,
            rate_limited,
        })
    }

    /// 添加账号成功后的即时同步：立即用新保存的凭据同步**单个账号**。
    ///
    /// 背景（2026-12-09 用户实测）：重新添加一个凭据过期的账号后，
    /// stale 状态要等下一轮（最长 15 分钟）才会被新 cookies 的成功覆盖，
    /// 期间 tooltip 一直显示「凭据过期」——体验缺陷。此方法在添加成功的
    /// 当下用新凭据跑一轮单账号同步，UI 立即变为「同步中…」→「同步于刚刚」。
    pub async fn sync_saved_account_now(&self, user_id: &str) -> Option<AccountSyncOutcome> {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return None;
        }
        // 总开关关闭时添加账号也不触发即时同步（回单账号模式）。
        if !self.multi_account_enabled().unwrap_or(true) {
            return None;
        }
        // 按账号登出（在线开关显式关）：重新登录 / 添加成功也不触发即时同步；
        // 概览状态直接显示 logged_out，直到用户再次「设为在线」。
        if self.account_disabled(user_id) {
            return None;
        }
        // 新凭据已知可用：先清掉可能存在的 stale 标记（指纹门随之失效）。
        if let Ok(mut state) = self.load_state(user_id) {
            if state.stale_credentials || state.stale_cookies_fingerprint.is_some() {
                state.stale_credentials = false;
                state.stale_cookies_fingerprint = None;
                state.last_error = None;
                let _ = self.save_state(user_id, &state);
            }
        }
        let account = self.resolve_account(user_id)?;
        Some(self.sync_account(account).await)
    }

    /// 从保存的凭据解析单个温备账号（不含活跃账号过滤——调用方语义上
    /// 只会传「刚添加的非活跃账号」）。
    fn resolve_account(&self, user_id: &str) -> Option<WarmSyncAccount> {
        let session_data =
            saved_credential_session_data(self.credentials.as_ref(), user_id).ok()??;
        let cookies = session_data
            .cookies
            .as_deref()
            .map(str::trim)
            .filter(|cookies| !cookies.is_empty())?;
        Some(WarmSyncAccount {
            user_id: user_id.to_string(),
            endpoint: normalize_vrchat_api_endpoint(Some(&session_data.endpoint)),
            cookies: cookies.to_string(),
        })
    }

    /// 该账号当前是否有温备同步在跑。
    ///
    /// 只读瞬时状态（不落盘）：第二通道启动时的即时同步用它做防重，
    /// 避免添加账号路径的即时同步尚未结束时又并发拉一轮全量名册。
    pub fn is_syncing(&self, user_id: &str) -> bool {
        self.live
            .lock()
            .map(|live| live.syncing.contains(user_id.trim()))
            .unwrap_or(false)
    }

    fn collect_accounts(
        &self,
        active_user_id: Option<&str>,
    ) -> Result<(Vec<WarmSyncAccount>, usize)> {
        let snapshot = saved_snapshot(self.credentials.as_ref())?;
        let mut accounts = Vec::new();
        let mut eligible = 0;
        for credential in snapshot.saved_credentials_list {
            let user_id = credential.user.id.trim();
            if user_id.is_empty() || Some(user_id) == active_user_id {
                continue;
            }
            eligible += 1;
            if self.account_disabled(user_id) {
                // 按账号登出（在线开关显式关）：跳过本轮，计入 skipped。
                continue;
            }
            let Some(session_data) =
                saved_credential_session_data(self.credentials.as_ref(), user_id)?
            else {
                continue;
            };
            let Some(cookies) = session_data
                .cookies
                .as_deref()
                .map(str::trim)
                .filter(|cookies| !cookies.is_empty())
            else {
                // 没有 cookie 快照的账号无法离线同步（需要重新登录）。
                continue;
            };
            accounts.push(WarmSyncAccount {
                user_id: user_id.to_string(),
                endpoint: normalize_vrchat_api_endpoint(Some(&session_data.endpoint)),
                cookies: cookies.to_string(),
            });
        }
        Ok((accounts, eligible))
    }

    async fn sync_account(&self, account: WarmSyncAccount) -> AccountSyncOutcome {
        let fingerprint = cookies_fingerprint(&account.cookies);
        let state = match self.load_state(&account.user_id) {
            Ok(state) => state,
            Err(error) => {
                return AccountSyncOutcome::Failed {
                    error: error.to_string(),
                }
            }
        };
        if state.stale_credentials
            && state.stale_cookies_fingerprint.as_deref() == Some(fingerprint.as_str())
        {
            // 凭据没有变化：不再用同一份失效 cookie 打 VRChat。
            return AccountSyncOutcome::Skipped {
                reason: "saved cookies were rejected by VRChat".into(),
            };
        }
        // 前一个账号触发了 429 全局退避：连隔离会话都不需要打开。
        if let Some(retry_after_seconds) = self.backoff_remaining() {
            return AccountSyncOutcome::RateLimited {
                retry_after_seconds,
            };
        }

        self.set_syncing(&account.user_id, true);
        let outcome = self.sync_account_inner(&account).await;
        self.set_syncing(&account.user_id, false);
        if let AccountSyncOutcome::Skipped { reason } = &outcome {
            tracing::debug!(user_id = %account.user_id, reason, "skipped warm account sync");
        }

        match self.record_outcome(&account.user_id, &fingerprint, &outcome) {
            Ok(()) => outcome,
            Err(error) => AccountSyncOutcome::SaveFailed {
                error: error.to_string(),
            },
        }
    }

    async fn sync_account_inner(&self, account: &WarmSyncAccount) -> AccountSyncOutcome {
        let session = match self.remote.open_session(account) {
            Ok(session) => session,
            Err(error) => {
                return AccountSyncOutcome::Failed {
                    error: error.to_string(),
                }
            }
        };
        let pacer = RequestPacer::new(WARM_SYNC_REQUEST_SPACING);

        // 1) 好友名册快照：在线段 + 离线（含离线）段合并，只有两段都完整才落库
        //    （避免把「没翻到的好友」误删）。
        let online = match self
            .fetch_pages(session.as_ref(), WarmSyncFetchKind::Friends, &pacer)
            .await
        {
            FetchOutcome::Complete(pages) => pages,
            FetchOutcome::AuthExpired => return AccountSyncOutcome::StaleCredentials,
            FetchOutcome::RateLimited {
                retry_after_seconds,
            } => {
                return AccountSyncOutcome::RateLimited {
                    retry_after_seconds,
                }
            }
            FetchOutcome::Failed(error) => return AccountSyncOutcome::Failed { error },
        };
        let offline = match self
            .fetch_pages(session.as_ref(), WarmSyncFetchKind::FriendsOffline, &pacer)
            .await
        {
            FetchOutcome::Complete(pages) => pages,
            FetchOutcome::AuthExpired => return AccountSyncOutcome::StaleCredentials,
            FetchOutcome::RateLimited {
                retry_after_seconds,
            } => {
                return AccountSyncOutcome::RateLimited {
                    retry_after_seconds,
                }
            }
            FetchOutcome::Failed(error) => return AccountSyncOutcome::Failed { error },
        };
        if !online.complete || !offline.complete {
            return AccountSyncOutcome::Failed {
                error: "friend roster pagination was truncated; keeping the old roster".into(),
            };
        }
        let roster_rows = merge_friend_roster_rows(online.rows, offline.rows);
        let existing = match self.store.friend_roster(&account.user_id) {
            Ok(existing) => existing,
            Err(error) => {
                return AccountSyncOutcome::Failed {
                    error: error.to_string(),
                }
            }
        };
        let (upserts, deletes) = plan_friend_roster_sync(&roster_rows, &existing, &account.user_id);
        if let Err(error) = self
            .store
            .write_friend_roster(&account.user_id, &upserts, &deletes)
        {
            return AccountSyncOutcome::Failed {
                error: error.to_string(),
            };
        }
        // 1b) 在线状态对账（照老 VRCX `refreshFriendsStatus` 的方案）：
        //     API 名册是权威在场状态，与库内回放的最近一条 Online/Offline 事件
        //     比较，差异写成 feed 事件并投影一次好友补丁。任何漏掉的事件最多
        //     存活到下一轮（15 分钟），比原版的 1 小时全量刷新更密。
        //
        //     先把三档快照（含 active）写进 `{prefix}_friend_presence_state`：
        //     名册读侧优先消费它，feed 事件只负责动态流与离线时长。两条写入
        //     共用同一张快照表的单调保护，不会互相盖回旧值。
        //
        //     顺序：先对账 feed 事件、再写快照。快照的 `updated_at` 因此严格
        //     晚于本轮纠正事件的 `created_at`，名册读侧（按时间戳取新者）才会
        //     选到能表达 active 的快照，而不是本轮刚落库的 Online 事件。
        self.reconcile_friend_presence(&account.user_id, &roster_rows);
        self.write_friend_presence_snapshot(&account.user_id, &roster_rows);

        // 2) 通知（v1 / v2 / 隐藏好友请求）按账号自己的 owner 分表写入。
        let mut pages = HashMap::new();
        for kind in [
            WarmSyncFetchKind::NotificationsV1,
            WarmSyncFetchKind::NotificationsV2,
            WarmSyncFetchKind::HiddenFriendRequests,
        ] {
            match self.fetch_pages(session.as_ref(), kind, &pacer).await {
                FetchOutcome::Complete(fetched) => {
                    pages.insert(kind, fetched);
                }
                FetchOutcome::AuthExpired => return AccountSyncOutcome::StaleCredentials,
                FetchOutcome::RateLimited {
                    retry_after_seconds,
                } => {
                    return AccountSyncOutcome::RateLimited {
                        retry_after_seconds,
                    }
                }
                FetchOutcome::Failed(error) => return AccountSyncOutcome::Failed { error },
            }
        }
        let v1 = pages
            .remove(&WarmSyncFetchKind::NotificationsV1)
            .unwrap_or(NotificationPages {
                rows: Vec::new(),
                complete: true,
            });
        let v2 = pages
            .remove(&WarmSyncFetchKind::NotificationsV2)
            .unwrap_or(NotificationPages {
                rows: Vec::new(),
                complete: true,
            });
        let hidden = pages
            .remove(&WarmSyncFetchKind::HiddenFriendRequests)
            .unwrap_or(NotificationPages {
                rows: Vec::new(),
                complete: true,
            });
        let now = Utc::now().to_rfc3339();
        let built = build_notification_sync_write(
            &account.user_id,
            &account.endpoint,
            &now,
            v1,
            v2,
            hidden,
        );
        if let Err(error) = self
            .store
            .write_notifications(&account.user_id, built.write.into())
        {
            return AccountSyncOutcome::Failed {
                error: error.to_string(),
            };
        }

        // 3) 低频数据新鲜化：屏蔽 / 静音 + 收藏实体摘要。
        //
        // 这两类数据不参与「同步成功/失败」判定：失败只记日志，已写好的名册 /
        // 通知不回滚（下一轮重试）。但认证过期与 429 是全局信号，仍然按原有
        // 语义中止本账号本轮，避免继续用失效凭据或继续打限流接口。
        if let Some(outcome) = self
            .sync_optional_sources(session.as_ref(), account, &pacer)
            .await
        {
            return outcome;
        }

        AccountSyncOutcome::Synced
    }

    /// 把 API 名册的权威在场（三档：online / active / offline）写进该账号的
    /// `{prefix}_friend_presence_state`。
    ///
    /// 这是副账号名册读侧（`AccountFriendEntry.state`）的持久化来源：过去
    /// 只能回放 Online/Offline 事件，web 在线的好友只能落成 online，离线期间
    /// 状态没变过的好友也停在旧事件上。失败只记日志、不算本轮失败（名册 /
    /// 通知已落库，下一轮会重写；快照表的单调保护让重写安全）。
    fn write_friend_presence_snapshot(&self, owner_user_id: &str, roster_rows: &[Value]) {
        let updated_at = Utc::now().to_rfc3339();
        let rows = roster_rows
            .iter()
            .filter_map(|entry| {
                FriendPresenceStateRow::from_api_row(entry, owner_user_id, &updated_at)
            })
            .collect::<Vec<_>>();
        if rows.is_empty() {
            return;
        }
        if let Err(error) = self
            .store
            .write_friend_presence_states(owner_user_id, &rows)
        {
            tracing::warn!(
                user_id = owner_user_id,
                error = %error,
                rows = rows.len(),
                "warm sync friend presence snapshot write failed; the next round will retry"
            );
        }
    }

    /// 把 API 权威在场状态与库内回放状态对账：差异写成 Online/Offline 事件，
    /// 落库成功后 emit 一次好友投影（一次性带全部补丁）。
    ///
    /// 失败只记日志、不算本轮失败：名册 / 通知已经落库，对账是幂等的
    /// （下一轮会基于同样的库内状态重算），不该因为一次本地写失败把
    /// `last_synced_at` 推后。
    fn reconcile_friend_presence(&self, owner_user_id: &str, roster_rows: &[Value]) {
        let current = match self.store.friend_presence(owner_user_id) {
            Ok(current) => current,
            Err(error) => {
                tracing::warn!(
                    user_id = owner_user_id,
                    error = %error,
                    "warm sync friend presence read failed; skipping the presence reconciliation"
                );
                return;
            }
        };
        let corrections = plan_friend_presence_sync(roster_rows, &current, owner_user_id);
        if corrections.is_empty() {
            // 无差异 = 不写行、不发投影（每轮只写真实变化，天然节流）。
            return;
        }
        let now = Utc::now();
        let created_at = now.to_rfc3339();
        let now_ms = now.timestamp_millis();
        let entries = corrections
            .iter()
            .map(|correction| presence_feed_entry(correction, &created_at, now_ms))
            .collect::<Vec<_>>();
        if let Err(error) = self.store.write_friend_presence(owner_user_id, &entries) {
            tracing::warn!(
                user_id = owner_user_id,
                error = %error,
                corrections = corrections.len(),
                "warm sync friend presence write failed; the next round will retry"
            );
            return;
        }
        tracing::info!(
            user_id = owner_user_id,
            corrections = corrections.len(),
            online = corrections
                .iter()
                .filter(|correction| correction.state.is_present())
                .count(),
            "warm sync corrected friend presence from the roster API"
        );
        self.emit_presence_corrections(owner_user_id, &corrections, now_ms);
    }

    /// 把对账差异投影给前端（owner = 该账号）。
    ///
    /// 与其他好友投影同款载荷：`patches` 里每个差异好友带完整记录 + 新在场，
    /// 前端按 `ownerUserId` 路由到副账号名册后直接应用 presence 补丁；
    /// generation 固定 [`WARM_SYNC_PRESENCE_PROJECTION_GENERATION`]。
    fn emit_presence_corrections(
        &self,
        owner_user_id: &str,
        corrections: &[WarmSyncPresenceCorrection],
        now_ms: i64,
    ) {
        let mut projection = FriendProjection::new(WARM_SYNC_PRESENCE_PROJECTION_GENERATION, 0)
            .with_owner_user_id(owner_user_id);
        projection.patches = corrections
            .iter()
            .map(|correction| FriendProjectionPatch {
                user_id: correction.user_id.clone(),
                record: correction.record.clone(),
                presence: PresenceEntry {
                    // 主通道 commit 也是 rev 0：副账号名册完全不看 rev，
                    // 主通道若因会话切换收到这批补丁会按自己的水位决定取舍。
                    rev: 0,
                    view: correction.presence_view(now_ms),
                },
            })
            .collect();
        self.event_bus.emit(projection);
    }

    /// 可选低频数据源（屏蔽 / 静音、收藏实体缓存）。
    ///
    /// 返回 `Some(outcome)` 表示必须中止本轮（401 / 429）；
    /// 其他失败仅记日志并继续（`None`）。
    async fn sync_optional_sources(
        &self,
        session: &dyn WarmSyncSession,
        account: &WarmSyncAccount,
        pacer: &RequestPacer,
    ) -> Option<AccountSyncOutcome> {
        match self
            .fetch_pages(session, WarmSyncFetchKind::PlayerModerations, pacer)
            .await
        {
            FetchOutcome::Complete(pages) => {
                let rows = crate::social::remote_moderation_inputs(&Value::Array(pages.rows));
                if let Err(error) = self.store.write_moderation(&account.user_id, rows) {
                    tracing::warn!(
                        user_id = %account.user_id,
                        error = %error,
                        "warm sync moderation write failed; keeping the previous snapshot"
                    );
                }
            }
            FetchOutcome::AuthExpired => return Some(AccountSyncOutcome::StaleCredentials),
            FetchOutcome::RateLimited {
                retry_after_seconds,
            } => {
                return Some(AccountSyncOutcome::RateLimited {
                    retry_after_seconds,
                })
            }
            FetchOutcome::Failed(error) => {
                tracing::warn!(
                    user_id = %account.user_id,
                    error = %error,
                    "warm sync moderation fetch failed; continuing with the rest of the account"
                );
            }
        }

        let mut favorite_worlds = Vec::new();
        let mut favorite_avatars = Vec::new();
        for (kind, target) in [
            (WarmSyncFetchKind::FavoriteWorlds, &mut favorite_worlds),
            (WarmSyncFetchKind::FavoriteAvatars, &mut favorite_avatars),
        ] {
            match self.fetch_pages(session, kind, pacer).await {
                FetchOutcome::Complete(pages) => target.extend(pages.rows),
                FetchOutcome::AuthExpired => return Some(AccountSyncOutcome::StaleCredentials),
                FetchOutcome::RateLimited {
                    retry_after_seconds,
                } => {
                    return Some(AccountSyncOutcome::RateLimited {
                        retry_after_seconds,
                    })
                }
                FetchOutcome::Failed(error) => tracing::warn!(
                    user_id = %account.user_id,
                    kind = kind.label(),
                    error = %error,
                    "warm sync optional fetch failed; continuing"
                ),
            }
        }
        if favorite_worlds.is_empty() && favorite_avatars.is_empty() {
            return None;
        }
        if let Err(error) = self.store.write_favorite_entities(
            &account.user_id,
            &account.endpoint,
            &favorite_worlds,
            &favorite_avatars,
        ) {
            tracing::warn!(
                user_id = %account.user_id,
                error = %error,
                "warm sync favorite entity cache write failed"
            );
        }
        None
    }

    async fn fetch_pages(
        &self,
        session: &dyn WarmSyncSession,
        kind: WarmSyncFetchKind,
        pacer: &RequestPacer,
    ) -> FetchOutcome<NotificationPages> {
        let page_size = kind.page_size();
        let mut rows = Vec::new();
        for page in 0..WARM_SYNC_MAX_PAGES {
            if let Some(remaining_seconds) = self.backoff_remaining() {
                return FetchOutcome::RateLimited {
                    retry_after_seconds: remaining_seconds,
                };
            }
            pacer.acquire_slot().await;
            let fetch = WarmSyncFetch {
                kind,
                page_size,
                offset: i32::try_from(page).unwrap_or(i32::MAX) * page_size,
            };
            let result = match session.fetch(fetch).await {
                Ok(result) => result,
                Err(error) => return FetchOutcome::Failed(error.to_string()),
            };
            match result.status {
                401 => return FetchOutcome::AuthExpired,
                429 => {
                    let retry_after_seconds = result
                        .retry_after_seconds
                        .unwrap_or(WARM_SYNC_DEFAULT_RATE_LIMIT_BACKOFF_SECONDS)
                        .clamp(1, WARM_SYNC_MAX_RATE_LIMIT_BACKOFF_SECONDS);
                    self.note_rate_limit(retry_after_seconds);
                    return FetchOutcome::RateLimited {
                        retry_after_seconds,
                    };
                }
                200..=299 => {
                    let values = match serde_json::from_str::<Value>(&result.body) {
                        Ok(Value::Array(values)) => values,
                        _ => {
                            return FetchOutcome::Failed(format!(
                                "{} returned a non-array payload (HTTP {})",
                                kind.label(),
                                result.status
                            ))
                        }
                    };
                    // 不分页的数据源（屏蔽 / 静音）：一次请求即完整快照。
                    if !kind.is_paged() {
                        rows.extend(values);
                        return FetchOutcome::Complete(NotificationPages {
                            rows,
                            complete: true,
                        });
                    }
                    let complete = values.len() < page_size as usize;
                    rows.extend(values);
                    if complete {
                        return FetchOutcome::Complete(NotificationPages {
                            rows,
                            complete: true,
                        });
                    }
                }
                status => {
                    return FetchOutcome::Failed(format!(
                        "{} failed with HTTP {status}",
                        kind.label()
                    ))
                }
            }
        }
        FetchOutcome::Complete(NotificationPages {
            rows,
            complete: false,
        })
    }

    fn record_outcome(
        &self,
        owner_user_id: &str,
        fingerprint: &str,
        outcome: &AccountSyncOutcome,
    ) -> Result<()> {
        if matches!(outcome, AccountSyncOutcome::Skipped { .. }) {
            return Ok(());
        }
        let mut state = self.load_state(owner_user_id)?;
        let now = Utc::now().to_rfc3339();
        match outcome {
            AccountSyncOutcome::Synced => {
                state.last_synced_at = Some(now.clone());
                state.stale_credentials = false;
                state.stale_cookies_fingerprint = None;
                state.last_error = None;
                state.last_attempt_at = Some(now);
            }
            AccountSyncOutcome::StaleCredentials => {
                state.stale_credentials = true;
                state.stale_cookies_fingerprint = Some(fingerprint.to_string());
                state.last_error = Some(
                    "VRChat rejected the saved cookies (HTTP 401); log in again to refresh them."
                        .into(),
                );
                state.last_attempt_at = Some(now);
            }
            AccountSyncOutcome::RateLimited {
                retry_after_seconds,
            } => {
                state.last_error = Some(format!(
                    "VRChat rate limited the warm sync; backing off for {retry_after_seconds}s."
                ));
                state.last_attempt_at = Some(now);
            }
            AccountSyncOutcome::Failed { error } | AccountSyncOutcome::SaveFailed { error } => {
                state.last_error = Some(error.clone());
                state.last_attempt_at = Some(now);
            }
            AccountSyncOutcome::Skipped { .. } => {}
        }
        self.save_state(owner_user_id, &state)
    }

    fn set_syncing(&self, owner_user_id: &str, syncing: bool) {
        if let Ok(mut live) = self.live.lock() {
            if syncing {
                live.syncing.insert(owner_user_id.to_string());
            } else {
                live.syncing.remove(owner_user_id);
            }
        }
    }

    fn backoff_remaining(&self) -> Option<u64> {
        let until = self.live.lock().ok()?.backoff_until?;
        let remaining = until.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return None;
        }
        Some(
            u64::try_from(remaining.as_millis().div_ceil(1000))
                .unwrap_or(u64::MAX)
                .max(1),
        )
    }

    fn note_rate_limit(&self, seconds: u64) {
        if let Ok(mut live) = self.live.lock() {
            live.backoff_until = Some(Instant::now() + Duration::from_secs(seconds));
        }
    }

    fn state_key(&self, owner_user_id: &str) -> String {
        format!("{}{}", owner_user_id.trim(), WARM_SYNC_STATE_KEY_SUFFIX)
    }

    fn load_state(&self, owner_user_id: &str) -> Result<WarmSyncState> {
        let value = self
            .config
            .get_json(&self.state_key(owner_user_id), json!({}))?;
        Ok(serde_json::from_value(value).unwrap_or_default())
    }

    fn save_state(&self, owner_user_id: &str, state: &WarmSyncState) -> Result<()> {
        let value = serde_json::to_value(state).map_err(|error| {
            Error::Custom(format!("warm sync state serialization failed: {error}"))
        })?;
        self.config.set_json(&self.state_key(owner_user_id), &value)
    }
}

#[derive(Debug)]
pub enum AccountSyncOutcome {
    Synced,
    StaleCredentials,
    RateLimited {
        retry_after_seconds: u64,
    },
    Failed {
        error: String,
    },
    /// 状态落盘失败（同步本身可能已经成功，但前端看不到新鲜度）。
    SaveFailed {
        error: String,
    },
    Skipped {
        reason: String,
    },
}

enum FetchOutcome<T> {
    Complete(T),
    AuthExpired,
    RateLimited { retry_after_seconds: u64 },
    Failed(String),
}

impl From<crate::social::NotificationSyncWrite> for WarmSyncNotificationWrite {
    fn from(write: crate::social::NotificationSyncWrite) -> Self {
        Self {
            visible_friend_requests: write.visible_friend_requests,
            visible_complete: write.visible_complete,
            hidden_friend_requests: write.hidden_friend_requests,
            hidden_complete: write.hidden_complete,
            notification_v1_upserts: write.notification_v1_upserts,
            notification_v2_upserts: write.notification_v2_upserts,
        }
    }
}

/// 合并在线段与离线段的好友名册，按 user id 去重。
///
/// VRChat 的 `offline` 查询参数在不同文档版本里既有「包含离线好友」也有
/// 「仅离线好友」的描述；两段都拉取后合并，两种语义下都能得到完整名册。
fn merge_friend_roster_rows(online: Vec<Value>, offline: Vec<Value>) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    for entry in online.into_iter().chain(offline) {
        let Some(user_id) = entry.get("id").and_then(Value::as_str).map(str::trim) else {
            continue;
        };
        if user_id.is_empty() || !seen.insert(user_id.to_string()) {
            continue;
        }
        rows.push(entry);
    }
    rows
}

/// 计算名册差异：API 返回的是权威名册。
///
/// - 旧好友保留原有 `friend_number`，新好友用 0 让持久化层分配编号；
/// - API 里已经不存在的好友进入删除列表；
/// - 信任等级优先用显式字段，其次按 tags / developerType 计算。
pub fn plan_friend_roster_sync(
    entries: &[Value],
    existing: &[WarmSyncFriendRow],
    owner_user_id: &str,
) -> (Vec<WarmSyncFriendUpsert>, Vec<String>) {
    let owner_user_id = owner_user_id.trim();
    let existing_by_id = existing
        .iter()
        .map(|row| (row.user_id.as_str(), row))
        .collect::<HashMap<_, _>>();
    let mut seen = HashSet::new();
    let mut upserts = Vec::new();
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
        let display_name = object
            .get("displayName")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();
        let tags = object
            .get("tags")
            .and_then(Value::as_array)
            .map(|values| {
                values
                    .iter()
                    .filter_map(Value::as_str)
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let developer_type = object
            .get("developerType")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let trust_level = match object
            .get("trustLevel")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|trust_level| !trust_level.is_empty())
        {
            Some(trust_level) => trust_level.to_string(),
            // API 没给任何信任元数据时传空串，让持久化层保留现有等级，
            // 避免把已有的 Trusted User 误降级成 Visitor。
            None if tags.is_empty() && developer_type.is_empty() => String::new(),
            None => compute_trust_level(&tags, developer_type)
                .trust_level()
                .to_string(),
        };
        let friend_number = existing_by_id
            .get(user_id)
            .map(|row| row.friend_number)
            .unwrap_or(0);
        upserts.push(WarmSyncFriendUpsert {
            user_id: user_id.to_string(),
            display_name,
            trust_level,
            friend_number,
            // 名册 API 行里带 currentAvatarThumbnailImageUrl（缩略图），
            // 与活跃账号内存名册 / 列表渲染用的尺寸保持一致。
            avatar_url: avatar_url_from_value(entry).to_string(),
            // REST 好友对象是完整档案：签名 / 头像框 / 铭牌 / 资料特效 /
            // 横幅 / 图标 / 徽章一次带齐，温备同步据此刷新「最后已知」。
            profile_json: friend_profile_json(entry),
        });
    }
    let deletes = existing
        .iter()
        .filter(|row| row.user_id != owner_user_id && !seen.contains(row.user_id.as_str()))
        .map(|row| row.user_id.clone())
        .collect();
    (upserts, deletes)
}

/// 计算在线状态对账差异（照老 VRCX `refreshFriendsStatus`：API 说什么是状态，
/// 就是什么状态）。
///
/// 判定规则（只在两个方向上写事件）：
/// - API online / active，库内最近一条不是 Online（Offline 或无记录）→ Online 事件。
///   库内没有 active 这种落库形态（`feed_online_offline` 只存 Online / Offline），
///   web 在线的好友在库里也记成 Online —— 否则名册读侧回放出来的状态会把
///   他们显示成离线；
/// - API offline，库内最近一条是 Online → Offline 事件（幽灵在线的主场景）；
/// - 其余组合 = 无差异，不写事件、不投影（对账本身即节流）。
///
/// 首轮全量对账会一次性把历史遗留的幽灵在线全部纠成 Offline——这是期望行为。
/// 只对传入的 API 名册行做判定（名册外的好友 / 历史行不碰）。
pub fn plan_friend_presence_sync(
    entries: &[Value],
    current: &[WarmSyncFriendPresence],
    owner_user_id: &str,
) -> Vec<WarmSyncPresenceCorrection> {
    let owner_user_id = owner_user_id.trim();
    let current_by_id = current
        .iter()
        .map(|row| (row.user_id.as_str(), row))
        .collect::<HashMap<_, _>>();
    let mut seen = HashSet::new();
    let mut corrections = Vec::new();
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
        let next = WarmSyncFriendState::from_api_row(entry);
        let known = current_by_id.get(user_id).copied();
        let known_state = known.and_then(|row| row.state);
        let needs_correction = if next.is_present() {
            known_state != Some(WarmSyncFriendState::Online)
        } else {
            known_state == Some(WarmSyncFriendState::Online)
        };
        if !needs_correction {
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
        let row_location = object
            .get("location")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim();
        let location = if next.is_present() {
            // platform 有值但 location 为空 / 是 offline 是异常数据：至少别把
            // 在线好友的位置写成 offline（会让动态流看起来像下线）。
            if row_location.is_empty() || row_location.eq_ignore_ascii_case("offline") {
                WARM_SYNC_UNKNOWN_ONLINE_LOCATION.to_string()
            } else {
                row_location.to_string()
            }
        } else {
            known
                .and_then(|row| row.last_location.as_deref())
                .map(str::trim)
                .filter(|location| !location.is_empty())
                .unwrap_or(WARM_SYNC_OFFLINE_LOCATION)
                .to_string()
        };
        let traveling_to = object
            .get("travelingToLocation")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();
        let platform = object
            .get("platform")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();
        corrections.push(WarmSyncPresenceCorrection {
            user_id: user_id.to_string(),
            display_name: display_name.clone(),
            state: next,
            location,
            traveling_to,
            platform,
            // 在线时长只对 Offline 事件有意义（Online 方向的旧时间会误导读者）。
            online_since: matches!(next, WarmSyncFriendState::Offline)
                .then(|| known.and_then(|row| row.online_since.clone()))
                .flatten(),
            record: friend_record_from_api_row(entry, user_id, &display_name),
        });
    }
    corrections
}

impl WarmSyncPresenceCorrection {
    /// 对账差异的在场投影视图（形态与主通道 commit 的 `presence_view` 一致）。
    ///
    /// 温备轮询第一次看到某好友在线时，只知道「这一轮轮询的时刻他在线」：
    /// 起点取本轮时刻 `now_ms` 并标记为下界（`online_since_lower_bound = true`），
    /// 确切起点由实时通道 / 名册水合后续校正。
    fn presence_view(&self, now_ms: i64) -> PresenceView {
        match self.state {
            WarmSyncFriendState::Active => PresenceView::Active {
                platform: self.platform.clone(),
            },
            WarmSyncFriendState::Online => PresenceView::Online {
                place: PresencePlace::new(&Place::from_location(
                    &self.location,
                    &self.traveling_to,
                )),
                platform: self.platform.clone(),
                online_since_ms: Some(now_ms),
                online_since_lower_bound: true,
            },
            WarmSyncFriendState::Offline => PresenceView::Offline { since_ms: None },
        }
    }

    /// 这段在线的时长（起点 = 最近一次 Online 事件时间）；web active 也算在线。
    fn online_duration(&self, now_ms: i64) -> Option<i64> {
        let since_ms = self
            .online_since
            .as_deref()
            .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
            .map(|value| value.timestamp_millis())?;
        let duration = now_ms - since_ms;
        (duration > 0).then_some(duration)
    }
}

/// 一条 REST 名册行 → 投影用的 `FriendRecord`。
///
/// 行本身就是完整用户对象（camelCase / snake_case 混用，`date_joined` 等
/// 历史键由 `FriendRecord` 的 rename 兼容），未知键原样进 `extra`，
/// 前端读档案字段时与活跃账号名册同源。
fn friend_record_from_api_row(entry: &Value, user_id: &str, display_name: &str) -> FriendRecord {
    let mut record = serde_json::from_value::<FriendRecord>(entry.clone())
        .ok()
        .and_then(|record| record.normalized(user_id))
        .unwrap_or_default();
    record.id = user_id.to_string();
    if record.display_name.trim().is_empty() {
        record.display_name = display_name.into();
    }
    record
}

/// 对账差异 → `{prefix}_feed_online_offline` 的一条事件。
///
/// 形态与主通道 `friends/presence/feed.rs` 的 online / offline 一致：
/// - Online：位置取 API 行（真实实例 / private / traveling）；
/// - Offline：位置取最后已知位置（主通道写的是下线时仍持有的位置），
///   `time` 是这段在线的时长（起点 = 最近一次 Online 事件时间）。
fn presence_feed_entry(
    correction: &WarmSyncPresenceCorrection,
    created_at: &str,
    now_ms: i64,
) -> FeedLiveEntry {
    let (world_name, group_name) = feed_location_names(&correction.location);
    match correction.state {
        WarmSyncFriendState::Online | WarmSyncFriendState::Active => FeedLiveEntry::Online {
            created_at: created_at.to_string(),
            user_id: correction.user_id.clone(),
            display_name: correction.display_name.clone(),
            location: correction.location.clone(),
            world_name,
            group_name,
            time: None,
            world_id: None,
            display_location: None,
            owner_user_id: String::new(),
        },
        WarmSyncFriendState::Offline => FeedLiveEntry::Offline {
            created_at: created_at.to_string(),
            user_id: correction.user_id.clone(),
            display_name: correction.display_name.clone(),
            location: correction.location.clone(),
            world_name,
            group_name,
            time: correction.online_duration(now_ms),
            world_id: None,
            display_location: None,
            owner_user_id: String::new(),
        },
    }
}

/// feed 事件的世界 / 群组名（与主通道 `presence/feed.rs::location_names` 同款）：
/// 真实实例给世界 id / 群组 id；private / offline / traveling 等哨兵不给。
/// 温备轮保持轻量，不为此额外查世界缓存。
fn feed_location_names(location: &str) -> (String, String) {
    let parsed = parse_location(location);
    if !parsed.is_real_instance {
        return (String::new(), String::new());
    }
    (parsed.world_id, parsed.group_id.unwrap_or_default())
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
