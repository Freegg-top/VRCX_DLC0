use serde::{Deserialize, Serialize};

/// 「热门世界」榜单里的一行：好友们最近扎堆访问的世界。
///
/// 由 `{prefix}_feed_gps` 按 world_id 聚合而来（location 去掉冒号后的
/// 实例部分），`unique_friends` 是访问过该世界的不同好友人数，
/// `trend` 比较所选周期的前半段与后半段的好友人数变化。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HotWorldOutput {
    /// 世界 ID（wrld_ 前缀）。
    pub world_id: String,
    /// 日志里记录的世界名。
    pub world_name: String,
    /// 好友访问行数（COUNT(*)）。
    pub visit_count: i64,
    /// 访问过该世界的不同好友数（COUNT(DISTINCT user_id)）。
    pub unique_friends: i64,
    /// 最近一次访问的 ISO-8601 时间戳。
    pub last_visited: String,
    /// 趋势："rising"（后半段好友更多）/ "cooling"（更少）/ "stable"（持平）。
    pub trend: String,
}

/// 「热门世界」好友详情 Sheet 里的一位好友。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HotWorldFriendDetailOutput {
    /// 这条访问记录所属的本地账号 user_id（多账号聚合时用于区分来源）。
    pub owner_user_id: String,
    /// 好友的 user_id（usr_ 前缀）。
    pub user_id: String,
    /// 日志里该行记录的展示名。
    pub display_name: String,
    /// 该好友在这个世界的访问行数。
    pub visit_count: i64,
    /// 最近一次访问的 ISO-8601 时间戳。
    pub last_visit: String,
}
