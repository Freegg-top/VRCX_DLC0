mod group_changes;
mod instance_dwell;
mod mutual_sync;
mod mutual_watch;
mod notification_observer;
mod ports;
mod realtime;
mod secondary;
mod social_baseline;
#[cfg(any(test, feature = "test-utils"))]
mod test_store;

mod watched_users;
mod world_enrich;

#[cfg(any(test, feature = "test-utils"))]
pub mod test_support {
    pub use crate::realtime::service::test_support::{
        feed_lookup_input, runtime_with_active_session, seed_friend_baseline, TestDir,
        TestRealtimeHostRuntime,
    };
}

pub use group_changes::{
    normalize_group_memberships, GroupApiBreaker, GroupChangeMonitor, GroupChangeSummary,
    GroupChangeTarget, GROUP_CHANGE_CADENCE_SECONDS, GROUP_CHANGE_DEDUP_WINDOW_MS,
    GROUP_CHANGE_JOINED, GROUP_CHANGE_LEFT, GROUP_CHANGE_REQUEST_SPACING,
};
pub use instance_dwell::{
    FriendLocationTime, FriendLocationTimeSource, FriendPlace, InstanceDwellRegistry,
};
pub use mutual_sync::{
    compute_mutual_events, mutual_day_key, mutual_day_start_iso, mutual_friendship_end_entry,
    mutual_friendship_start_entry, mutual_opt_out_entry, mutual_pair_key, mutual_sync_freshness_ms,
    mutual_sync_interval_minutes, mutual_sync_interval_minutes_from_config, parse_iso_ms,
    select_mutual_sync_batch, MutualDiffContext, MutualDiffOutput, MutualEvent, MutualEventKind,
    MutualSyncBatchEntry, MutualSyncMeta, MutualSyncStore, MutualSyncSummary, RecordedMutualEvent,
    DEFAULT_MUTUAL_SYNC_INTERVAL_MINUTES, MUTUAL_SYNC_BATCH_SIZE, MUTUAL_SYNC_CONFIG_KEY,
    MUTUAL_SYNC_EVENT_RETENTION_DAYS, MUTUAL_SYNC_INTERVAL_MINUTES_MAX, MUTUAL_SYNC_MAX_REFETCH,
    MUTUAL_SYNC_OPT_OUT_RETRY_MS, MUTUAL_SYNC_REQUEST_SPACING,
};
pub use mutual_watch::{
    mutual_friend_feed_entry, mutual_watch_scope_key, MutualWatchBreaker, MutualWatchMonitor,
    MutualWatchSummary, MUTUAL_WATCH_CADENCE_SECONDS,
};
pub use notification_observer::{
    RealtimeNotificationProjectionObserver, RealtimeNotificationProjectionObserverRegistry,
};
pub use ports::{RealtimeRemoteRequests, RealtimeStore, SocialMutationStore};
pub use realtime::replay::{replay_logger_frames, ReplayOutcome, ReplayResolvers};
pub use realtime::PENDING_OFFLINE_DELAY_MS;
pub use realtime::{
    is_print_created_content_refresh, FriendIconChange, FriendProfileBioLoader,
    FriendProfileBulkLoadStatus, FriendProfileLoadStatusPayload, FriendProjection,
    FriendProjectionObserver, FriendProjectionPatch, FriendProjectionSink, FriendRosterSnapshot,
    FriendWake, RealtimeCurrentUserProjection, RealtimeCurrentUserSnapshotSink,
    RealtimeEconomyBalancePayload, RealtimeEntryCorrection, RealtimeEntryCorrectionFields,
    RealtimeEntryCorrectionStream, RealtimeFeedProjection, RealtimeFeedUpsert,
    RealtimeFriendOutput, RealtimeFriendRosterSnapshot, RealtimeFriendSnapshot,
    RealtimeHostRuntime, RealtimeHostRuntimeDeps, RealtimeInstanceClosedProjection,
    RealtimeInstanceQueueKind, RealtimeInstanceQueueProjection, RealtimeMessageSink,
    RealtimeNotificationOutput, RealtimeNotificationProjection, RealtimeNotificationUpsert,
    RealtimeSessionContext, RealtimeStopRequest, RealtimeTransport, RealtimeTransportFuture,
    RealtimeTransportLifecycleEvent, RealtimeTransportStartResult, RealtimeTransportTermination,
    RealtimeUserProjection, RealtimeWsMessagePayload, RealtimeWsStatus, RealtimeWsStatusPayload,
    SyntheticFriendEventOutcome, UserQueryCachePolicy, UserQueryKind, UserQueryOptions,
};
pub use realtime::{normalize_v1_notification, normalize_v2_notification};
pub use secondary::{
    resolve_secondary_avatar_feed_entry, self_profile_bio_observation, SecondaryPresenceSnapshot,
    SecondaryRealtimeChannel, SecondaryRosterEntry,
};
pub use social_baseline::{
    build_favorites_baseline, build_favorites_baseline_from_friend_ids,
    build_synced_friend_roster_baseline, preview_legacy_friend_number_restore,
    resolve_repair_owner, restore_legacy_friend_numbers, BaselineActingSend,
    FavoriteBaselineSnapshot, FriendNumberLegacyRestorePreview, FriendNumberLegacyRestoreResult,
    SocialBaselineDeps, SocialFavoritesBaselineInput, SocialFavoritesBaselineOutput,
    SocialFavoritesBaselineRequest, SocialFriendRosterBaselineInput,
    SocialFriendRosterBaselineOutput,
};
pub use watched_users::{WatchedUserDiff, WatchedUserMonitor, WatchedUserRefreshSummary};
