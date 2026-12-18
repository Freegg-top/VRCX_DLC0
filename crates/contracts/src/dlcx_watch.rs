//! DLCX 云端观测 (SSE 人口流) 的线格式契约。
//!
//! 旧版渲染层用 `fetch` 直连 `GET {base}/v1/watch?license=<key>`, license 走 query
//! 参数而不是 Bearer 头; 新版由 Rust 侧持有长连接, 通过两条全局事件把状态与原始
//! 文本块推给前端, 因此这里只放纯数据 (URL 构造 + 事件 payload), 不含任何 IO。

use serde::{Deserialize, Serialize};
use url::Url;

/// 流连接状态。前端据此决定是否退避重连:
/// - `connecting` 握手中
/// - `live` 已收到 200, 开始推 chunk
/// - `error` 本次连接失败 (网络 / 握手超时 / 非 401/403 的 HTTP 错误), 可重连
/// - `expired` 握手 403: license 过期, 永久停止
/// - `invalid` 握手 401: license 无效, 永久停止
/// - `closed` 已建立的流 EOF 或读中断, 可重连
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum DlcxWatchState {
    Connecting,
    Live,
    Error,
    Expired,
    Invalid,
    Closed,
}

/// `dlcx-watch-state` 事件 payload。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DlcxWatchStatePayload {
    pub state: DlcxWatchState,
    pub message: Option<String>,
    pub http_status: Option<u16>,
}

impl DlcxWatchStatePayload {
    pub fn new(state: DlcxWatchState, message: Option<String>, http_status: Option<u16>) -> Self {
        Self {
            state,
            message,
            http_status,
        }
    }
}

/// `dlcx-watch-chunk` 事件 payload: 服务端原始文本块, 可能含半行。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DlcxWatchChunkPayload {
    pub chunk: String,
}

impl DlcxWatchChunkPayload {
    pub fn new(chunk: impl Into<String>) -> Self {
        Self {
            chunk: chunk.into(),
        }
    }
}

crate::runtime_event_payload!(DlcxWatchStatePayload, "dlcx-watch-state");
crate::runtime_event_payload!(DlcxWatchChunkPayload, "dlcx-watch-chunk");

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum DlcxWatchUrlError {
    #[error("DLCX watch requires a base URL.")]
    MissingBaseUrl,
    #[error("DLCX watch requires a license key.")]
    MissingLicenseKey,
    #[error("DLCX watch base URL must use https.")]
    InsecureScheme,
    #[error("invalid DLCX watch base URL: {0}")]
    InvalidUrl(String),
}

/// 构造 `{base_url 去尾部斜杠}/v1/watch`。
///
/// - 只接受 https, 拒绝空地址 / 无 host / 带账号密码的地址
/// - base_url 自带的 query 与 fragment 会被丢弃
/// - **凭证不放在网址里**：由 HTTP 出口通过 `Authorization: Bearer` 请求头携带。
///   网址里的凭证会被服务器访问日志、代理等原样记录；服务端同时兼容
///   `?license=` 查询参数（旧版本客户端仍在使用）。空的凭证在这里直接拒绝。
pub fn dlcx_watch_url(base_url: &str, license_key: &str) -> Result<String, DlcxWatchUrlError> {
    let base_url = base_url.trim();
    if base_url.is_empty() {
        return Err(DlcxWatchUrlError::MissingBaseUrl);
    }
    if license_key.trim().is_empty() {
        return Err(DlcxWatchUrlError::MissingLicenseKey);
    }
    let mut url = Url::parse(base_url.trim_end_matches('/'))
        .map_err(|error| DlcxWatchUrlError::InvalidUrl(error.to_string()))?;
    if url.scheme() != "https" {
        return Err(DlcxWatchUrlError::InsecureScheme);
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(DlcxWatchUrlError::InvalidUrl("missing host".into()));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(DlcxWatchUrlError::InvalidUrl(
            "credentials in URL are not allowed".into(),
        ));
    }
    url.set_query(None);
    url.set_fragment(None);
    let path = format!("{}/v1/watch", url.path().trim_end_matches('/'));
    url.set_path(&path);
    // 凭证走请求头，不进网址（见函数说明）。
    Ok(url.to_string())
}

#[cfg(test)]
mod tests {
    use super::{
        dlcx_watch_url, DlcxWatchChunkPayload, DlcxWatchState, DlcxWatchStatePayload,
        DlcxWatchUrlError,
    };
    use crate::RuntimeEventPayload;

    #[test]
    fn url_appends_watch_path_without_the_license() {
        // 凭证走请求头，网址里不能出现 license。
        let url = dlcx_watch_url("https://dlcx.example.com", "lic key/+").unwrap();
        assert_eq!(url, "https://dlcx.example.com/v1/watch");
    }

    #[test]
    fn url_trims_trailing_slashes_and_keeps_a_base_path_prefix() {
        assert_eq!(
            dlcx_watch_url("  https://dlcx.example.com/api///  ", "lic").unwrap(),
            "https://dlcx.example.com/api/v1/watch"
        );
        assert_eq!(
            dlcx_watch_url("https://dlcx.example.com/", "lic").unwrap(),
            "https://dlcx.example.com/v1/watch"
        );
    }

    #[test]
    fn url_drops_base_query_and_fragment() {
        assert_eq!(
            dlcx_watch_url("https://dlcx.example.com/base?token=x#frag", "lic").unwrap(),
            "https://dlcx.example.com/base/v1/watch"
        );
    }

    #[test]
    fn url_rejects_missing_insecure_or_malformed_bases() {
        assert!(dlcx_watch_url("", "lic").is_err());
        assert!(dlcx_watch_url("   ", "lic").is_err());
        assert!(dlcx_watch_url("http://dlcx.example.com", "lic").is_err());
        assert!(dlcx_watch_url("dlcx.example.com", "lic").is_err());
        assert!(dlcx_watch_url("https://user:pass@dlcx.example.com", "lic").is_err());
    }

    #[test]
    fn url_rejects_an_empty_license() {
        assert_eq!(
            dlcx_watch_url("https://dlcx.example.com", "   "),
            Err(DlcxWatchUrlError::MissingLicenseKey)
        );
    }

    #[test]
    fn state_payload_serializes_lowercase_state_and_camel_case_status() {
        let payload =
            DlcxWatchStatePayload::new(DlcxWatchState::Invalid, Some("nope".into()), Some(401));
        assert_eq!(
            serde_json::to_value(&payload).unwrap(),
            serde_json::json!({ "state": "invalid", "message": "nope", "httpStatus": 401 })
        );
        let payload = DlcxWatchStatePayload::new(DlcxWatchState::Live, None, None);
        assert_eq!(
            serde_json::to_value(&payload).unwrap(),
            serde_json::json!({ "state": "live", "message": null, "httpStatus": null })
        );
    }

    #[test]
    fn chunk_payload_serializes_the_raw_text() {
        assert_eq!(
            serde_json::to_value(DlcxWatchChunkPayload::new("data: {}\n\n")).unwrap(),
            serde_json::json!({ "chunk": "data: {}\n\n" })
        );
    }

    #[test]
    fn event_names_are_the_frontend_contract() {
        assert_eq!(DlcxWatchStatePayload::EVENT_NAME, "dlcx-watch-state");
        assert_eq!(DlcxWatchChunkPayload::EVENT_NAME, "dlcx-watch-chunk");
    }
}
