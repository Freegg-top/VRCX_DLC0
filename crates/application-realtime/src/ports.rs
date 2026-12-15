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
    /// 按传入的好友添加先后顺序重编一个账号的好友序号。
    ///
    /// 实现必须在一个写事务里完成，且只动该账号自己的名册表：命中的 id 按出现
    /// 顺序赋 `1..=N`，没有命中的旧行保留并接在 N 之后（按原号保持相对顺序）。
    /// 只改 `friend_number`，展示名 / 头像 / 档案与历史表一律不碰。
    fn friend_log_current_renumber(
        &self,
        user_id: &str,
        ordered_ids: &[String],
    ) -> Result<crate::social_baseline::FriendNumberRenumberOutput>;
    /// 每个好友最近一次 `Friend` 事件的时间（`user_id → created_at`）。
    ///
    /// 只包含好友日志历史表里有 `Friend` 事件的好友；同一好友被删过又重新
    /// 加回时取最近一次事件时间。没有记录的好友不出现在结果里，由调用方
    /// 按 `currentUser.friends` 数组顺序兜底。
    fn friend_log_latest_friend_event_times(
        &self,
        user_id: &str,
    ) -> Result<HashMap<String, String>>;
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
    /// 时间戳解析不了的好友不出现在结果里——基线按「起点未知」处理，绝不能拿
    /// 当前时间或 last_activity 硬造。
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
