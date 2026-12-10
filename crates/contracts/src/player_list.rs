use serde::Serialize;

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct InstanceActivityRowOutput {
    pub id: i64,
    pub created_at: String,
    pub r#type: String,
    pub display_name: String,
    pub location: String,
    pub user_id: String,
    pub time: i64,
    /// 该活动行所属的本地账号 user_id（多账号聚合时用于画账号徽章）。
    ///
    /// 单账号读取或行本身没有归属账号（`owner_id = 0` 的历史行）时省略，
    /// 保持旧输出逐字节不变。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_user_id: Option<String>,
}
