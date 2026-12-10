use serde::Serialize;

#[derive(Clone, Debug)]
pub struct MutualGraphSnapshotEntryInput {
    pub friend_id: String,
    pub mutual_ids: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct MutualGraphMetaInput {
    pub friend_id: String,
    pub last_fetched_at: String,
    pub opted_out: bool,
    pub total_count: Option<usize>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MutualGraphLinkOutput {
    pub friend_id: String,
    pub mutual_id: String,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MutualGraphMetaOutput {
    pub friend_id: String,
    pub last_fetched_at: String,
    pub opted_out: bool,
    pub total_count: Option<u32>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MutualGraphSnapshotOutput {
    pub friend_ids: Vec<String>,
    pub links: Vec<MutualGraphLinkOutput>,
    pub meta: Vec<MutualGraphMetaOutput>,
}

/// 关注玩家的共同好友快照（档案对话框「共同好友」页签数据通路，
/// VRCX_DLC 原版 mutualSyncCoordinator 降级语义：只要 mutual 比对得出就双向展示）。
#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WatchedUserMutualFriendsOutput {
    /// 查询目标玩家 id。
    pub user_id: String,
    /// 目标是关注玩家时：后台比对得出的共同好友（我的好友 id，按字典序）。
    pub mutual_friend_ids: Vec<String>,
    /// 目标是我的好友时：把该好友记为共同好友的关注玩家 id 列表（反向可见）。
    pub watched_mutual_user_ids: Vec<String>,
    /// 最近一次成功比对的 ISO-8601 时间戳（未比对过为空串）。
    pub last_refreshed_at: String,
}
