use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

use crate::feed_live::FeedLiveEntry;
use crate::game_log::{GameLogLocationEntry, GameLogLocationTimeUpdate};
use crate::notifications::AppNotification;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogUpsert {
    pub target_user_id: String,
    pub display_name: String,
    pub trust_level: String,
    pub friend_number: i64,
    pub created_at: String,
    /// 好友名册头像 URL（缩略图尺寸，与前端列表渲染一致）。
    ///
    /// 空串表示本次事件没有头像信息：持久化层会保留已有值，不会被清空。
    #[serde(default)]
    pub avatar_url: String,
    /// 好友档案子集 JSON（`vrcx_0_core::friends::friend_profile_json` 的产品，
    /// 驼峰键：status / statusDescription / iconFrame / nameplateEffect /
    /// profileEffect / bannerUrl / bannerType / bannerColor / iconUrl /
    /// badges / ageVerified / allowAvatarCopying）。
    ///
    /// None 或空白表示本次事件没有档案信息：持久化层保留已有值，不会被清空。
    #[serde(default)]
    pub profile_json: Option<String>,
    #[serde(default)]
    pub force_history: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogDelete {
    pub target_user_id: String,
    pub created_at: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SelfProfileField {
    Status,
    StatusDescription,
    Bio,
}

impl SelfProfileField {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::StatusDescription => "statusDescription",
            Self::Bio => "bio",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfProfileObservation {
    pub observed_at: String,
    pub field: SelfProfileField,
    pub value: String,
}

/// 自身 bio 变更历史的一行（`{prefix}_self_profile_log` 的只读投影）。
///
/// `previous_known = false` 表示这是该字段的第一条记录：没有可比对的旧值，
/// 与「曾经有值、后来被清空」（`previous_value = ""` 且 `previous_known = true`）区分开。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SelfProfileBioHistoryRow {
    pub id: i64,
    pub created_at: String,
    pub value: String,
    pub previous_value: String,
    pub previous_known: bool,
}

/// 任意玩家 bio 变更历史的一行（全局 `user_bio_history` 表的只读投影）。
///
/// `previous_known = false` 表示这是该玩家的第一条记录：没有可比对的旧值，
/// 与「曾经有值、后来被清空」（`previous_value = ""` 且 `previous_known = true`）区分开。
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UserBioHistoryRow {
    pub id: i64,
    /// ISO 8601 UTC with milliseconds (same format as the self-profile history rows)
    pub created_at: String,
    pub value: String,
    pub previous_value: String,
    pub previous_known: bool,
}

/// 玩家资料卡本地查看计数（全局 `user_profile_views` 表的一行）。
///
/// 每次打开玩家资料对话框记录一次查看：`view_count` 递增，
/// `first_viewed_at` 保留首次查看时间，`last_viewed_at` 刷新为最近一次。
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UserProfileViewRecord {
    pub user_id: String,
    pub view_count: i64,
    /// ISO 8601 UTC with milliseconds (same format as the bio history rows)
    pub first_viewed_at: String,
    /// ISO 8601 UTC with milliseconds (same format as the bio history rows)
    pub last_viewed_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RealtimePersistenceBatch {
    #[serde(default)]
    pub friend_log_upserts: Vec<FriendLogUpsert>,
    #[serde(default)]
    pub friend_log_deletes: Vec<FriendLogDelete>,
    #[serde(default)]
    pub feed_entries: Vec<FeedLiveEntry>,
    #[serde(default)]
    pub notification_v1_upserts: Vec<Value>,
    #[serde(default)]
    pub notification_v2_upserts: Vec<Value>,
    #[serde(default)]
    pub notification_v2_updates: Vec<NotificationV2Update>,
    #[serde(default)]
    pub notification_expirations: Vec<NotificationExpiration>,
    #[serde(default)]
    pub notification_seen: Vec<String>,
    #[serde(default)]
    pub app_notification_upserts: Vec<AppNotification>,
    #[serde(default)]
    pub avatar_history_upserts: Vec<AvatarHistoryUpsert>,
    #[serde(default)]
    pub avatar_time_spent_upserts: Vec<AvatarTimeSpentUpsert>,
    #[serde(default)]
    pub game_log_locations: Vec<GameLogLocationEntry>,
    #[serde(default)]
    pub game_log_location_time_updates: Vec<GameLogLocationTimeUpdate>,
    #[serde(default)]
    pub self_profile_observations: Vec<SelfProfileObservation>,
}

impl RealtimePersistenceBatch {
    pub fn is_empty(&self) -> bool {
        self.friend_log_upserts.is_empty()
            && self.friend_log_deletes.is_empty()
            && self.feed_entries.is_empty()
            && self.notification_v1_upserts.is_empty()
            && self.notification_v2_upserts.is_empty()
            && self.notification_v2_updates.is_empty()
            && self.notification_expirations.is_empty()
            && self.notification_seen.is_empty()
            && self.app_notification_upserts.is_empty()
            && self.avatar_history_upserts.is_empty()
            && self.avatar_time_spent_upserts.is_empty()
            && self.game_log_locations.is_empty()
            && self.game_log_location_time_updates.is_empty()
            && self.self_profile_observations.is_empty()
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RealtimeWriteCounts {
    pub affected_count: u64,
    pub game_log_affected_count: u64,
    /// 本次批次实际写入 `{prefix}_friend_log_history` 的行数。
    ///
    /// 与 `affected_count` 刻意分开：后者是「名册行有行被写入 / 更新」的口径，
    /// 头像、档案（签名 / 横幅 / 头像框 …）更新也会让它增长，但历史表不会新增行。
    /// 好友日志红点只能由本字段驱动。
    pub friend_log_history_count: u64,
}

impl RealtimeWriteCounts {
    pub fn add_realtime_rows(&mut self, count: u64) {
        self.affected_count = self.affected_count.saturating_add(count);
    }

    pub fn add_game_log_rows(&mut self, count: u64) {
        self.affected_count = self.affected_count.saturating_add(count);
        self.game_log_affected_count = self.game_log_affected_count.saturating_add(count);
    }

    pub fn add_friend_log_history_rows(&mut self, count: u64) {
        self.friend_log_history_count = self.friend_log_history_count.saturating_add(count);
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationExpiration {
    pub id: String,
    pub expired_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationV2Update {
    pub id: String,
    pub updates: Value,
    #[serde(default)]
    pub received_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarHistoryUpsert {
    pub avatar_id: String,
    pub created_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarTimeSpentUpsert {
    pub avatar_id: String,
    pub created_at: String,
    pub time_spent: i64,
    pub started_at_ms: i64,
    pub ended_at_ms: i64,
}
