use serde::{Deserialize, Serialize};

/// 「好友的好友」日志池里的一位同房玩家。
///
/// 由 `gamelog_join_leave` 的 `OnPlayerJoined` 行按 (user_id, display_name)
/// 聚合而来：同一玩家改过名会出现多行，由前端合并。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendNetworkMetUserOutput {
    /// 同房玩家的 user_id（usr_ 前缀）。
    pub user_id: String,
    /// 日志里该行记录的展示名。
    pub display_name: String,
    /// 同房次数：`COUNT(DISTINCT location)`。
    pub join_count: i64,
    /// 最近一次同房的 ISO-8601 时间戳。
    pub last_seen: String,
}

/// 已持久化的一位玩家的「TA 是我哪些好友的好友」反查结果。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendNetworkAnalysisOutput {
    /// 被反查的玩家 user_id。
    pub user_id: String,
    /// TA 是我这些好友的共同好友（好友 user_id 列表）。
    pub friend_ids: Vec<String>,
    /// 后端写入结果的 ISO-8601 时间戳。
    pub last_fetched_at: String,
    /// 对方关闭了共同好友显示（403/404），视为最终答案，不再重试。
    pub opted_out: bool,
}

/// 保存一次反查结果。
///
/// 前端传入的 `friend_ids` 会先去空白、去重；`last_fetched_at` 由后端写入，
/// 不接受前端传参。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendNetworkAnalysisSaveInput {
    /// 被反查的玩家 user_id。
    pub user_id: String,
    /// TA 是我这些好友的共同好友；空列表表示当前没有结果。
    #[serde(default)]
    pub friend_ids: Vec<String>,
    /// 对方是否关闭了共同好友显示。
    #[serde(default)]
    pub opted_out: bool,
}
