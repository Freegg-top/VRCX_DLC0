use std::collections::HashMap;

use serde::Deserialize;

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalApiAvatarSearchInput {
    #[serde(default)]
    pub(crate) url: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalApiYoutubeVideoInput {
    #[serde(default)]
    pub(crate) video_id: String,
    #[serde(default)]
    pub(crate) api_key: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalApiUrlInput {
    #[serde(default)]
    pub(crate) url: String,
    #[serde(default)]
    pub(crate) headers: HashMap<String, String>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalApiImageInput {
    #[serde(default)]
    pub(crate) url: String,
}

/// 通用外网执行入参: 供 DLCX 云端查询等服务调用, 后端仅放行 https + Bearer 授权。
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalWebExecuteInput {
    #[serde(default)]
    pub(crate) url: String,
    #[serde(default)]
    pub(crate) method: String,
    #[serde(default)]
    pub(crate) headers: HashMap<String, String>,
    #[serde(default)]
    pub(crate) body: Option<String>,
}
