use serde::{Deserialize, Serialize};

/// 关注的非好友玩家条目。
///
/// 用户可把任意非好友玩家加入关注：程序定时拉取其公开档案，
/// 并把模型/状态/简介/上线/下线变化像好友一样写进动态流（不弹桌面通知）。
/// 关注列表按账号隔离并跨重启持久化。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WatchedUser {
    /// 被关注玩家的 user_id（usr_ 前缀）。
    pub user_id: String,
    /// 加入关注时记录的展示名（仅用于列表展示，动态流里的名字取实时档案）。
    pub display_name: String,
    /// 加入关注的 ISO-8601 时间戳。
    pub added_at: String,
}
