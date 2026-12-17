use serde::{Deserialize, Serialize};

/// 可选的字符串字段：缺省或显式 `null` 都当空串（前端的可选字段常以 null 传入）。
fn null_to_default<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = Option::<String>::deserialize(deserializer)?;
    Ok(value.unwrap_or_default())
}

/// 一条「视频/直播解析」历史记录。
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaParseHistoryRow {
    pub id: i64,
    /// ISO 8601 UTC（毫秒精度）。
    pub created_at: String,
    /// `video` | `live`
    pub kind: String,
    /// `bili` | `douyin` | `douyu` | `huya`
    pub platform: String,
    /// 解析结果的稳定键（bvid / 房间号）。
    pub item_key: String,
    /// 用户粘贴的原始输入。
    pub input: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub title: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub owner: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub cover_url: String,
    /// 额外信息（JSON 字符串）。
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub extra: String,
}

/// 写入解析历史的入参（`id` / `created_at` 由持久层生成）。
#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaParseHistoryInput {
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub kind: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub platform: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub item_key: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub input: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub title: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub owner: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub cover_url: String,
    #[serde(default, deserialize_with = "null_to_default")]
    #[specta(type = String)]
    pub extra: String,
}
