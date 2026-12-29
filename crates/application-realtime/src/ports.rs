use serde_json::Value;
use std::collections::HashMap;
use vrcx_0_application_core::Result;
use vrcx_0_contracts::feed::{
    FeedLatestQueryInput, FeedLiveEntryInput, FeedReadModelOutput, FeedSearchQueryInput,
};
use vrcx_0_contracts::friend_log::{
    FriendLogCurrentEntryInput, FriendLogCurrentOutput, FriendLogDeleteOptionsInput,
    FriendLogHistoryEntryInput, FriendLogMutationResult, FriendLogReplaceOptionsInput,
    FriendLogUpsertOptionsInput,
};
use vrcx_0_contracts::realtime::{RealtimePersistenceBatch, RealtimeWriteCounts};
use vrcx_0_contracts::vrchat_api::VrchatRequest;
use vrcx_0_contracts::{FavoriteRow, LocalFavoriteGroup};
use vrcx_0_core::{FavoriteEntityKind, OwnerId};

pub trait RealtimeStore: Send + Sync {
    fn write_realtime_batch(
        &self,
        owner: &OwnerId,
        batch: &RealtimePersistenceBatch,
    ) -> Result<RealtimeWriteCounts>;
    fn friend_log_current_list(&self, user_id: &str) -> Result<Vec<FriendLogCurrentOutput>>;
    fn friend_log_replace_current(
        &self,
        user_id: &str,
        entries: Vec<FriendLogCurrentEntryInput>,
        options: FriendLogReplaceOptionsInput,
    ) -> Result<FriendLogMutationResult>;
    /// 预览「从老版 VRCX 数据库恢复原始好友序号」（只读，不写库）。
    fn friend_number_legacy_restore_preview(
        &self,
        user_id: &str,
    ) -> Result<crate::social_baseline::FriendNumberLegacyRestorePreview>;
    /// 应用「从老版 VRCX 数据库恢复原始好友序号」（备份 + 单事务）。
    fn friend_number_legacy_restore_apply(
        &self,
        user_id: &str,
    ) -> Result<crate::social_baseline::FriendNumberLegacyRestoreResult>;
    fn favorite_list(
        &self,
        owner: Option<&OwnerId>,
        kind: FavoriteEntityKind,
    ) -> Result<Vec<FavoriteRow>>;
    fn favorite_group_list(
        &self,
        owner: Option<&OwnerId>,
        kind: FavoriteEntityKind,
    ) -> Result<Vec<LocalFavoriteGroup>>;
    fn lookup_game_log_world_name(&self, world_id: &str) -> Result<String>;
    fn update_feed_world_name(
        &self,
        owner: &OwnerId,
        user_id: &str,
        created_at: &str,
        location: &str,
        world_name: &str,
    ) -> Result<()>;
    fn game_log_join_count(
        &self,
        owner: &OwnerId,
        user_id: &str,
        display_name: &str,
    ) -> Result<i64>;
    /// 名册内好友「当前这次在线会话的起点」（epoch 毫秒，`user_id → 起点`）。
    ///
    /// 语义与副账号的 `SecondaryRealtimeStore::friend_online_since_ms` 一致：只包含
    /// `{prefix}_feed_online_offline` 里最近一条事件仍是 `Online` 的好友，起点取
    /// 那条事件的 `created_at`。最近一条是 `Offline`（期间下过线）/ 没有事件 /
    /// 时间戳解析不了的好友不出现在结果里——基线没有确切记录，归约 / 视图会把
    /// 基线构建时刻作为下界起点并标记 `online_since_lower_bound = true`（不会拿
    /// 当前时间或 last_activity 冒充确切起点）。
    fn friend_online_since_ms(&self, owner: &OwnerId) -> Result<HashMap<String, i64>>;
    fn feed_latest(
        &self,
        query: FeedLatestQueryInput,
        live_entries: Vec<FeedLiveEntryInput>,
        watermark: i64,
        include_persisted_rows: bool,
    ) -> Result<FeedReadModelOutput>;
    fn feed_search(
        &self,
        query: FeedSearchQueryInput,
        live_entries: Vec<FeedLiveEntryInput>,
        watermark: i64,
        include_persisted_rows: bool,
    ) -> Result<FeedReadModelOutput>;
    /// 任意玩家被观察到的 bio 写入全局 bio 变更历史（best-effort，默认不记录）。
    fn record_user_bio_change(&self, _user_id: &str, _bio: &str) -> Result<()> {
        Ok(())
    }
}

pub trait SocialMutationStore: Send + Sync {
    fn delete_current_friend(
        &self,
        owner_user_id: &str,
        target_user_ids: Vec<String>,
        options: FriendLogDeleteOptionsInput,
    ) -> Result<FriendLogMutationResult>;
    fn upsert_current_friend(
        &self,
        owner_user_id: &str,
        entry: FriendLogCurrentEntryInput,
        options: FriendLogUpsertOptionsInput,
    ) -> Result<FriendLogMutationResult>;
    fn add_friend_history(
        &self,
        owner_user_id: &str,
        entries: Vec<FriendLogHistoryEntryInput>,
    ) -> Result<i64>;
    fn expire_notification(&self, owner_user_id: &str, notification_id: &str) -> Result<()>;
}

pub trait RealtimeRemoteRequests: Send + Sync {
    fn current_user(&self, endpoint: String) -> Result<VrchatRequest>;
    fn user(&self, endpoint: String, user_id: String) -> Result<(String, VrchatRequest)>;
    /// 公开资料（profile/{id}）：bio 的唯一来源（getUser 已不再返回 bio）。
    fn profile(&self, endpoint: String, user_id: String) -> Result<(String, VrchatRequest)>;
    /// 专用群组成员端点（users/{id}/groups）：好友 + 关注玩家共用。
    fn user_groups(&self, endpoint: String, user_id: String) -> Result<(String, VrchatRequest)>;
    fn friend_status(&self, endpoint: String, user_id: String) -> Result<(String, VrchatRequest)>;
    fn favorite_limits(&self, endpoint: String) -> Result<VrchatRequest>;
    fn favorites(&self, endpoint: String, n: i32, offset: i32) -> Result<VrchatRequest>;
    fn favorite_groups(&self, endpoint: String, n: i32, offset: i32) -> Result<VrchatRequest>;
    fn friends(
        &self,
        endpoint: String,
        offline: bool,
        n: i32,
        offset: i32,
    ) -> Result<VrchatRequest>;
    fn world(&self, endpoint: String, world_id: String) -> Result<(String, VrchatRequest)>;
    fn group(&self, endpoint: String, group_id: String) -> Result<VrchatRequest>;
    fn user_mutual_friends(
        &self,
        endpoint: String,
        user_id: String,
        n: i32,
        offset: i32,
    ) -> Result<(String, VrchatRequest)>;
    fn invite_send(
        &self,
        endpoint: String,
        receiver_user_id: String,
        body: Value,
    ) -> Result<(String, VrchatRequest)>;
    fn notification_hide(
        &self,
        endpoint: String,
        notification_id: String,
        version: i64,
        notification_type: String,
        sender_user_id: String,
    ) -> Result<(String, VrchatRequest)>;
    fn notification_respond(
        &self,
        endpoint: String,
        notification_id: String,
        response_type: String,
        response_data: Value,
    ) -> Result<(String, VrchatRequest)>;
}
