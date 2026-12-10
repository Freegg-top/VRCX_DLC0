use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarTimeSpentOutput {
    pub avatar_id: String,
    pub time_spent: i64,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarTagOutput {
    pub avatar_id: String,
    pub tag: String,
    pub color: Value,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarUsageRow {
    pub avatar_id: String,
    pub name: String,
    pub thumbnail_image_url: String,
    pub image_url: String,
    pub time_spent: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarWearSegment {
    pub avatar_id: String,
    pub name: String,
    pub thumbnail_image_url: String,
    pub image_url: String,
    pub started_at_ms: i64,
    pub ended_at_ms: i64,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarTagInput {
    #[serde(default)]
    pub tag: String,
    #[serde(default)]
    pub color: Value,
}

#[derive(Debug, Deserialize, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarTagsPatchInput {
    #[serde(default)]
    pub previous_entries: Vec<AvatarTagInput>,
    #[serde(default)]
    pub next_entries: Vec<AvatarTagInput>,
}

/// 好友的模型页：单个好友 × 单个模型的聚合行（来自 feed_avatar 换模动态）。
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendAvatarUsageRow {
    /// 穿着该模型的好友 ID。
    pub user_id: String,
    /// 好友显示名（最近一次观察到的）。
    pub display_name: String,
    /// 模型作者（拥有者）ID。
    pub owner_id: String,
    /// 模型名。
    pub avatar_name: String,
    /// 封面缩略图 URL（换模动态里的 thumbnail 列，可能为空）。
    pub thumbnail_url: String,
    /// 封面原图 URL（换模动态里的 image 列，可能为空）。
    pub image_url: String,
    /// 首次观察到使用的时间（ISO）。
    pub first_seen_at: String,
    /// 最近一次观察到使用的时间（ISO）。
    pub last_seen_at: String,
    /// 观察到的换装次数。
    pub use_count: i64,
}

/// 好友的模型页：懒探测后的单条删除状态。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendAvatarDeletedStatus {
    /// 探测键：avatarId（avtr_…）或 fileId（file_…），取决于当时可用的信号。
    pub probe_key: String,
    /// `avatar` / `file`：探测使用的信号路径。
    pub probe_kind: String,
    /// 是否确认已删除（明确 404 才置 true；网络错误等其他情况保持 false）。
    pub deleted: bool,
    /// 探测时间（ISO）。
    pub probed_at: String,
}
