use serde::{Deserialize, Serialize};

/// 好友分组的最小引用：稳定 id + 展示名。
///
/// 快照只保留「这个分组存在、叫什么」，不携带成员列表。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendGroupRefOutput {
    /// 分组 id（VRChat 分组 id 或本地分组 key）。
    pub id: String,
    /// 分组展示名。
    pub name: String,
}

/// 某位玩家已持久化的好友分组快照。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendGroupSnapshotOutput {
    /// 被快照的玩家 user_id。
    pub user_id: String,
    /// 该玩家当前可见的好友分组；空列表表示没有分组或历史数据不可解析。
    pub groups: Vec<FriendGroupRefOutput>,
    /// 后端写入快照的 ISO-8601 时间戳。
    pub updated_at: String,
}

/// 保存一份好友分组快照。
///
/// `groups` 的 id 会先去空白、按 id 去重；`updated_at` 由后端写入，
/// 不接受前端传参。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendGroupSnapshotSaveInput {
    /// 被快照的玩家 user_id。
    pub user_id: String,
    /// 该玩家当前可见的好友分组；空列表表示没有分组。
    #[serde(default)]
    pub groups: Vec<FriendGroupRefOutput>,
}
