use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogHistoryEntryInput {
    #[serde(default)]
    pub row_id: Value,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub r#type: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub previous_display_name: String,
    #[serde(default)]
    pub trust_level: String,
    #[serde(default)]
    pub previous_trust_level: String,
    #[serde(default)]
    pub friend_number: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogCurrentEntryInput {
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub trust_level: Option<String>,
    #[serde(default)]
    pub friend_number: Value,
    /// 名册头像 URL（缩略图尺寸）；空串不覆盖已有值。
    #[serde(default)]
    pub avatar_url: String,
    /// 好友档案子集 JSON（`friend_profile_json` 的产品）；None / 空串不覆盖已有值。
    #[serde(default)]
    pub profile_json: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogReplaceOptionsInput {
    #[serde(default)]
    pub history_entries: Vec<FriendLogHistoryEntryInput>,
    #[serde(default)]
    pub added_history_entries: Vec<FriendLogHistoryEntryInput>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogDeleteOptionsInput {
    #[serde(default)]
    pub history_entries: Vec<FriendLogHistoryEntryInput>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogUpsertOptionsInput {
    #[serde(default)]
    pub history_entry: Option<FriendLogHistoryEntryInput>,
    #[serde(default)]
    pub force_history: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogMutationResult {
    pub user_id: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub target_user_id: String,
    pub count: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inserted: Option<bool>,
    pub history_count: i64,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogCurrentOutput {
    pub user_id: String,
    pub display_name: String,
    pub trust_level: String,
    pub friend_number: i64,
    /// 名册头像 URL（缩略图尺寸）；空串表示未记录。
    pub avatar_url: String,
    /// 好友档案子集 JSON（`friend_profile_json` 的产品）；None 表示未记录。
    ///
    /// 第二通道用它给好友事件基线补水合档案，避免局部 WS 补丁把整份
    /// 档案快照冲成只剩一个字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile_json: Option<String>,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogHistoryCursor {
    pub created_at: String,
    pub row_id: i64,
}

#[derive(Clone, Debug, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogHistoryQueryInput {
    pub user_id: String,
    #[serde(default)]
    pub target_user_id: String,
    #[serde(default)]
    pub types: Vec<String>,
    #[serde(default)]
    pub excluded_types: Vec<String>,
    #[serde(default)]
    pub date_from: String,
    #[serde(default)]
    pub date_to: String,
    pub cursor: Option<FriendLogHistoryCursor>,
    pub limit: Option<u32>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogHistoryOutput {
    pub row_id: i64,
    pub created_at: String,
    pub r#type: String,
    pub user_id: String,
    pub display_name: String,
    pub previous_display_name: String,
    pub trust_level: String,
    pub previous_trust_level: String,
    pub friend_number: i64,
}

/// 好友日志历史行（查询结果）：在原有行字段上带来源账号，供多账号聚合
/// 视图画账号徽章 / 生成行 key。
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendLogHistoryRowOutput {
    /// 行所属账号（单账号模式 = 查询账号；聚合模式 = 该行所在的 owner 分表）。
    pub owner_user_id: String,
    /// 跨账号全局唯一的游标用 row id。
    ///
    /// 单账号模式 = 该账号分表的真实 row id；多账号聚合模式 = 编码后的
    /// 全局 id（高位是 owner 排序位次，低位是真实 row id），保证前端沿用
    /// `{createdAt, rowId}` 游标翻页时不漏不重。
    pub row_id: i64,
    /// 该行在自己账号分表里的真实 row id（聚合模式下行 key / 删除用）。
    pub source_row_id: i64,
    pub created_at: String,
    pub r#type: String,
    pub user_id: String,
    pub display_name: String,
    pub previous_display_name: String,
    pub trust_level: String,
    pub previous_trust_level: String,
    pub friend_number: i64,
}
