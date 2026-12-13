//! 多账号阶段②/③：非活跃账号的温备同步与第二实时 WS 通道。
//!
//! - 温备同步：每个账号的隔离网络会话通过 `WarmSyncRemote` 端口打开，
//!   数据通过 `WarmSyncStore` 写到该账号自己的 `{prefix}_*` 分表。
//! - 第二实时通道：每个开启开关的非活跃账号一条独立 pipeline WS 连接
//!   （`SecondaryRealtimeRemote`），好友事件复用 realtime 解析/落库链路。
//!
//! 与主会话隔离：这里不读也不写主会话的 cookie / auth scope / 会话投影，
//! 只从 saved credentials 里恢复每个账号自己的 cookie 快照。

mod acting;
mod presence;
mod secondary_realtime;
mod warm_sync;

/// 多账号总开关的 configs 键（默认开）。
///
/// 关闭后第二实时通道对账与温备同步 worker 都跳过（回单账号模式），
/// 主会话永远不受影响。
pub const MULTI_ACCOUNT_ENABLED_CONFIG_KEY: &str = "multiAccountEnabled";

pub use acting::{
    acting_client_unavailable, acting_target, resolve_acting, ActingAccountClient,
    ActingAccountFuture, ActingRequest, ACTING_ACCOUNT_CREDENTIALS_EXPIRED,
};
pub use presence::{
    api_row_presence_view, api_row_presence_view_with_since, FriendPresenceKind,
    FriendPresenceStateRow, FRIEND_STATE_ACTIVE, FRIEND_STATE_OFFLINE, FRIEND_STATE_ONLINE,
    FRIEND_UNKNOWN_ONLINE_LOCATION,
};
pub use secondary_realtime::{
    account_realtime_channel_default_enabled, account_realtime_channel_enabled,
    account_realtime_enabled, account_sync_mode_from_config, AccountSyncMode,
    SavedCredentialRealtimeAccountSource, SecondaryGroupInstancesFuture, SecondaryGroupOrderSource,
    SecondaryRealtimeAccount, SecondaryRealtimeAccountSource, SecondaryRealtimeAccountStatus,
    SecondaryRealtimeChannelState, SecondaryRealtimeFriendRosterFuture, SecondaryRealtimeFuture,
    SecondaryRealtimeProfileFuture, SecondaryRealtimeRemote, SecondaryRealtimeRosterRow,
    SecondaryRealtimeRuntime, SecondaryRealtimeRuntimeDeps, SecondaryRealtimeStore,
    SecondaryRealtimeSyncTrigger, SecondarySelfUpdateProjection, WarmSyncStartTrigger,
    ACCOUNT_REALTIME_CONFIG_KEY_PREFIX, REALTIME_CHANNEL_STATE_KEY_SUFFIX,
    SECONDARY_GROUP_INSTANCE_CADENCE, SECONDARY_REALTIME_RECONNECT_INITIAL,
    SECONDARY_REALTIME_RECONNECT_MAX, SECONDARY_REALTIME_START_SYNC_MIN_INTERVAL,
    SECONDARY_ROSTER_PAGE_SIZE, SECONDARY_ROSTER_REFRESH_MIN_INTERVAL,
};
pub use vrcx_0_contracts::account::{
    AccountMultiAccountSettings, AccountPresence, AccountPresenceState, AccountRealtimeSettings,
    AccountSyncStatus, RuntimeSessionState,
};
pub use warm_sync::{
    plan_friend_presence_sync, plan_friend_roster_sync, WarmSyncAccount, WarmSyncAccountStatus,
    WarmSyncFetch, WarmSyncFetchKind, WarmSyncFetchResult, WarmSyncFriendPresence,
    WarmSyncFriendRow, WarmSyncFriendState, WarmSyncFriendUpsert, WarmSyncNotificationWrite,
    WarmSyncPresenceCorrection, WarmSyncRemote, WarmSyncRoundOutcome, WarmSyncRuntime,
    WarmSyncSession, WarmSyncSessionFuture, WarmSyncState, WarmSyncStore,
    WARM_SYNC_DEFAULT_RATE_LIMIT_BACKOFF_SECONDS, WARM_SYNC_FRIEND_PAGE_SIZE,
    WARM_SYNC_MAX_ACCOUNT_CONCURRENCY, WARM_SYNC_MAX_PAGES,
    WARM_SYNC_MAX_RATE_LIMIT_BACKOFF_SECONDS, WARM_SYNC_NOTIFICATION_PAGE_SIZE,
    WARM_SYNC_PRESENCE_PROJECTION_GENERATION, WARM_SYNC_REQUEST_SPACING,
    WARM_SYNC_STATE_KEY_SUFFIX,
};
