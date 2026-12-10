use serde::{Deserialize, Serialize};
use vrcx_0_core::FavoriteEntityKind;

use super::TimeWindow;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchWorldsVisitedInput {
    pub time_window: TimeWindow,
    pub limit: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchWorldsVisitedOutput {
    pub rows: Vec<VisitedWorldRow>,
    pub summary: String,
    pub caveats: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VisitedWorldRow {
    pub world_id: String,
    pub world_name: String,
    #[serde(skip_serializing, default)]
    pub location: String,
    #[serde(skip_serializing_if = "String::is_empty", default)]
    pub access_type: String,
    pub visited_at: String,
    pub left_at: Option<String>,
    pub stay_minutes: i64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub people: Option<Vec<String>>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorldVisitHistory {
    pub visits: i64,
    pub total_minutes: i64,
    pub first_visited_at: String,
    pub last_visited_at: String,
    pub recent_visits: Vec<VisitedWorldRow>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VisitedWorldMatch {
    pub world_id: String,
    pub world_name: String,
    pub last_visited_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TopVisitedWorldsInput {
    pub time_window: TimeWindow,
    pub limit: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TopVisitedWorldRow {
    pub world_id: String,
    pub world_name: String,
    pub visits: i64,
    pub total_minutes: i64,
    pub last_visited_at: String,
}

/// 「好友的世界」单行：某个好友在某个世界的累计时长与次数。
/// 数据来自本机观察到的 feed_gps / feed_online_offline 记录聚合，
/// 与原版 VRCX_DLC FriendWorlds 口径一致（单段时长封顶 8 小时）。
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendWorldsOutput {
    pub user_id: String,
    pub rows: Vec<FriendWorldRow>,
    /// 覆盖期内所有世界合计的游玩毫秒数。
    pub total_time_ms: i64,
    /// 数据最早可回溯到的时间（无记录时为空）。
    pub first_seen_at: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendWorldRow {
    pub world_id: String,
    pub world_name: String,
    /// 该世界的游玩次数（同世界连续记录合并为一次）。
    pub visit_count: i64,
    /// 该世界累计游玩毫秒数。
    pub total_time_ms: i64,
    pub first_seen_at: String,
    pub last_seen_at: String,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FriendWorldsSort {
    #[default]
    /// 按游玩总时长降序。
    Time,
    /// 按次数降序。
    Count,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteLocalInput {
    pub kind: FavoriteEntityKind,
    pub entity_id: String,
    pub group: String,
    #[serde(default)]
    pub action: FavoriteAction,
    #[serde(default = "default_true")]
    pub dry_run: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteOutput {
    pub kind: FavoriteEntityKind,
    pub entity_id: String,
    pub group: String,
    pub action: FavoriteAction,
    pub dry_run: bool,
    pub affected_rows: i64,
    pub caveats: Vec<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FavoriteAction {
    #[default]
    Add,
    Remove,
}
