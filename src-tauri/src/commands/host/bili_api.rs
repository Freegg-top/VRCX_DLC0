#![allow(non_snake_case)]

//! B 站（bilibili.com）网页 JSON API 客户端。
//!
//! 登录态完全由本机配置保存：cookie 头字符串写入混淆白名单键
//! `VRCX_biliSessionCookie`，显示名 `VRCX_biliSessionUsername` 明文保存。
//! 所有请求走桌面壳的隔离 HTTP 客户端（沿用应用代理与 TLS 配置，且不污染
//! VRChat 共享 cookie jar）；cookie 的值只放请求头，不写日志。
//!
//! 命令返回统一响应里的 `data`；错误消息带稳定前缀（`bili:not_logged_in`、
//! `bili:blocked`、`bili:risk_control` 等）供界面分支。

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use thirdparty_api::bili::{
    classify_response, comment_mode, comment_next, cookie_value, cookies_to_header,
    encode_gray_png, encode_query, extract_message_cursor, live_room_sort, map_comments,
    map_dynamics, map_live_areas, map_live_rooms, map_live_search, map_messages, map_notifications,
    map_system_notifications, map_unread, map_uploader_videos, merge_cookies, message_category,
    message_query_params, parse_cookie_header, parse_danmaku_xml, pick_login_cookies, png_data_url,
    qr_status_from_poll, session_from_nav, validate_area_id, validate_bvid, validate_mid,
    validate_page, validate_search_keyword, wbi_keys_from_nav, wbi_signed_query, BiliApiError,
    BiliApiErrorKind, MessageCategory, MessageCursor, QrLoginStatus,
};
use vrcx_0_contracts::external_api::ExternalWebExecuteRequest;
use vrcx_0_contracts::ConfigWriteEntry;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

pub(crate) const BILI_API_BASE_URL: &str = "https://api.bilibili.com";
const BILI_PASSPORT_BASE_URL: &str = "https://passport.bilibili.com";
/// 旧的弹幕服务器：`/<cid>.xml`，与 `x/v1/dm/list.so` 内容相同，风控是分开的。
const BILI_COMMENT_BASE_URL: &str = "https://comment.bilibili.com";
pub(crate) const BILI_LIVE_API_BASE_URL: &str = "https://api.live.bilibili.com";
const BILI_VC_API_BASE_URL: &str = "https://api.vc.bilibili.com";
const BILI_MESSAGE_BASE_URL: &str = "https://message.bilibili.com";
pub(crate) const BILI_REFERER: &str = "https://www.bilibili.com/";
pub(crate) const BILI_LIVE_REFERER: &str = "https://live.bilibili.com/";
pub(crate) const BILI_ACCEPT: &str = "application/json, text/plain, */*";
pub(crate) const BILI_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BILI_SESSION_COOKIE_CONFIG_KEY: &str = "VRCX_biliSessionCookie";
const BILI_SESSION_USERNAME_CONFIG_KEY: &str = "VRCX_biliSessionUsername";
const BILI_REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const DECODE_RETRY_DELAY: Duration = Duration::from_millis(400);
const BILI_WBI_KEYS_TTL: Duration = Duration::from_secs(30 * 60);
const BILI_SEARCH_ORDERS: [&str; 6] = ["totalrank", "click", "pubdate", "dm", "stow", "scores"];
const BILI_COMMENT_PAGE_SIZE: u32 = 20;
const BILI_LIVE_ROOM_PAGE_SIZE: u32 = 30;

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BiliSessionSummary {
    pub logged_in: bool,
    pub uid: Option<i64>,
    pub uname: Option<String>,
    pub face: Option<String>,
    pub vip: bool,
    pub level: Option<i64>,
}

impl From<thirdparty_api::bili::SessionSummary> for BiliSessionSummary {
    fn from(session: thirdparty_api::bili::SessionSummary) -> Self {
        Self {
            logged_in: session.logged_in,
            uid: session.uid,
            uname: session.uname,
            face: session.face,
            vip: session.vip,
            level: session.level,
        }
    }
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BiliQrNew {
    pub qrcode_key: String,
    pub qr_image_data_url: String,
    pub login_url: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BiliQrPoll {
    pub status: String,
    pub code: i64,
    pub session: Option<BiliSessionSummary>,
}

struct CachedWbiKeys {
    img_key: String,
    sub_key: String,
    fetched_at: Instant,
}

static WBI_KEYS_CACHE: OnceLock<Mutex<Option<CachedWbiKeys>>> = OnceLock::new();

fn cached_wbi_keys() -> Option<(String, String)> {
    let guard = WBI_KEYS_CACHE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()?;
    let cached = guard.as_ref()?;
    (cached.fetched_at.elapsed() < BILI_WBI_KEYS_TTL)
        .then(|| (cached.img_key.clone(), cached.sub_key.clone()))
}

fn store_wbi_keys(img_key: &str, sub_key: &str) {
    if let Ok(mut guard) = WBI_KEYS_CACHE.get_or_init(|| Mutex::new(None)).lock() {
        *guard = Some(CachedWbiKeys {
            img_key: img_key.to_string(),
            sub_key: sub_key.to_string(),
            fetched_at: Instant::now(),
        });
    }
}

fn non_empty(value: String) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_string())
}

pub(crate) fn cookie_header_value(pairs: &[(String, String)]) -> Option<String> {
    non_empty(cookies_to_header(pairs))
}

fn pairs_logged_in(pairs: &[(String, String)]) -> bool {
    cookie_value(pairs, "SESSDATA").is_some_and(|value| !value.trim().is_empty())
}

fn local_session_summary(
    pairs: &[(String, String)],
    username: Option<String>,
) -> BiliSessionSummary {
    let logged_in = pairs_logged_in(pairs);
    let uid = cookie_value(pairs, "DedeUserID").and_then(|value| value.trim().parse::<i64>().ok());
    BiliSessionSummary {
        logged_in,
        uid: if logged_in { uid } else { None },
        uname: if logged_in { username } else { None },
        face: None,
        vip: false,
        level: None,
    }
}

async fn read_cookie_string(app_handle: &AppHandle) -> Result<Option<String>, AppError> {
    let app_handle = app_handle.clone();
    run_blocking(
        "bili session cookie read",
        move || -> Result<Option<String>, AppError> {
            let state = app_handle.state::<AppState>();
            Ok(non_empty(
                state
                    .runtime_host()
                    .config_string(BILI_SESSION_COOKIE_CONFIG_KEY, ""),
            ))
        },
    )
    .await
}

async fn read_session_snapshot(
    app_handle: &AppHandle,
) -> Result<(Option<String>, Option<String>), AppError> {
    let app_handle = app_handle.clone();
    run_blocking(
        "bili session read",
        move || -> Result<(Option<String>, Option<String>), AppError> {
            let state = app_handle.state::<AppState>();
            let runtime_host = state.runtime_host();
            let cookie = non_empty(runtime_host.config_string(BILI_SESSION_COOKIE_CONFIG_KEY, ""));
            let username =
                non_empty(runtime_host.config_string(BILI_SESSION_USERNAME_CONFIG_KEY, ""));
            Ok((cookie, username))
        },
    )
    .await
}

pub(crate) async fn read_cookie_pairs(
    app_handle: &AppHandle,
) -> Result<Vec<(String, String)>, AppError> {
    Ok(read_cookie_string(app_handle)
        .await?
        .map(|header| parse_cookie_header(&header))
        .unwrap_or_default())
}

async fn store_cookie_header(
    app_handle: &AppHandle,
    header: Option<String>,
) -> Result<(), AppError> {
    let app_handle = app_handle.clone();
    run_blocking(
        "bili session cookie write",
        move || -> Result<(), AppError> {
            let state = app_handle.state::<AppState>();
            let runtime_host = state.runtime_host();
            match header
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                Some(value) => runtime_host
                    .config_set_values(vec![ConfigWriteEntry {
                        key: BILI_SESSION_COOKIE_CONFIG_KEY.to_string(),
                        value: value.to_string(),
                    }])
                    .map_err(AppError::from),
                None => {
                    runtime_host.config_remove_value(BILI_SESSION_COOKIE_CONFIG_KEY.to_string())?;
                    Ok(())
                }
            }
        },
    )
    .await
}

async fn save_cookie_pairs(
    app_handle: &AppHandle,
    pairs: &[(String, String)],
) -> Result<(), AppError> {
    store_cookie_header(app_handle, cookie_header_value(pairs)).await
}

async fn apply_session_username(
    app_handle: &AppHandle,
    username: Option<String>,
) -> Result<(), AppError> {
    let app_handle = app_handle.clone();
    run_blocking(
        "bili session username update",
        move || -> Result<(), AppError> {
            let state = app_handle.state::<AppState>();
            let runtime_host = state.runtime_host();
            match username
                .map(|name| name.trim().to_string())
                .filter(|name| !name.is_empty())
            {
                Some(username) => runtime_host
                    .config_set_values(vec![ConfigWriteEntry {
                        key: BILI_SESSION_USERNAME_CONFIG_KEY.to_string(),
                        value: username,
                    }])
                    .map_err(AppError::from),
                None => runtime_host
                    .config_remove_value(BILI_SESSION_USERNAME_CONFIG_KEY.to_string())
                    .map(|_| ())
                    .map_err(AppError::from),
            }
        },
    )
    .await
}

fn bili_headers_with_referer(cookie_header: Option<&str>, referer: &str) -> Vec<(String, String)> {
    let mut headers = vec![
        ("User-Agent".to_string(), BILI_USER_AGENT.to_string()),
        ("Referer".to_string(), referer.to_string()),
        ("Accept".to_string(), BILI_ACCEPT.to_string()),
        // 只要 gzip：B 站个别节点会把 deflate 内容标错，解压时报
        // 「incorrect header check」，整次请求作废。
        ("Accept-Encoding".to_string(), "gzip".to_string()),
    ];
    if let Some(cookie_header) = cookie_header.filter(|value| !value.is_empty()) {
        headers.push(("Cookie".to_string(), cookie_header.to_string()));
    }
    headers
}

fn bili_headers(cookie_header: Option<&str>) -> Vec<(String, String)> {
    bili_headers_with_referer(cookie_header, BILI_REFERER)
}

async fn send_bili_request(
    app_handle: &AppHandle,
    method: &str,
    url: &str,
    body: Option<&str>,
    cookie_header: Option<&str>,
    referer: &str,
) -> Result<(i32, String, Vec<String>), AppError> {
    // 隔离客户端：共享客户端的 cookie jar 归 VRChat 会话所有，不能让 B 站
    // cookie 混进去被持久化，也不能让共享 jar 自动带出无关 cookie。
    let web = app_handle
        .state::<AppState>()
        .runtime_host()
        .web_client()
        .isolated_client()
        .ok_or_else(|| {
            AppError::WebClient("Bilibili API requires an isolated HTTP client.".into())
        })?;
    let mut headers = bili_headers_with_referer(cookie_header, referer);
    if body.is_some() {
        headers.push((
            "Content-Type".to_string(),
            "application/x-www-form-urlencoded".to_string(),
        ));
    }
    let body = body.map(ToOwned::to_owned);
    let mut attempt = 0;
    loop {
        attempt += 1;
        let mut request = ExternalWebExecuteRequest::new(url, method);
        request.headers = headers.clone();
        request.body = body.clone();
        request.follow_redirects = false;
        let result = tokio::time::timeout(
            BILI_REQUEST_TIMEOUT,
            web.execute_external_with_set_cookies(request),
        )
        .await
        .map_err(|_| AppError::WebClient("Bilibili API request timed out.".into()))?;
        match result {
            // 压缩内容偶发标错导致解压失败：这次响应不可用，原样再请求一次即可。
            Err(error) if attempt < 2 && is_body_decode_error(&error.to_string()) => {
                tokio::time::sleep(DECODE_RETRY_DELAY).await;
                continue;
            }
            other => {
                let (status, data, set_cookies) = other?;
                if status < 0 {
                    return Err(AppError::WebClient(data));
                }
                tracing::debug!(
                    status,
                    body_len = data.len(),
                    set_cookie_count = set_cookies.len(),
                    "bilibili api response received"
                );
                return Ok((status, data, set_cookies));
            }
        }
    }
}

async fn send_bili_get(
    app_handle: &AppHandle,
    url: &str,
    cookie_header: Option<&str>,
) -> Result<(i32, String, Vec<String>), AppError> {
    send_bili_request(app_handle, "GET", url, None, cookie_header, BILI_REFERER).await
}

async fn send_bili_get_with_referer(
    app_handle: &AppHandle,
    url: &str,
    cookie_header: Option<&str>,
    referer: &str,
) -> Result<(i32, String, Vec<String>), AppError> {
    send_bili_request(app_handle, "GET", url, None, cookie_header, referer).await
}

/// 取**原始字节**的 GET（不自动解压）：给弹幕这类压缩格式标错的接口用。
async fn send_bili_get_raw(
    app_handle: &AppHandle,
    url: &str,
    cookie_header: Option<&str>,
) -> Result<(i32, Vec<u8>, Vec<String>), AppError> {
    let proxy_url = app_handle
        .state::<AppState>()
        .runtime_host()
        .web_client()
        .proxy_url()
        .map(str::to_string);
    let client = super::media_transfer::build_raw_client(proxy_url.as_deref())?;
    let mut request = client.get(url);
    for (name, value) in bili_headers(cookie_header) {
        request = request.header(name, value);
    }
    let web_error = |error: reqwest::Error| AppError::WebClient(error.to_string());
    let response = tokio::time::timeout(BILI_REQUEST_TIMEOUT, request.send())
        .await
        .map_err(|_| AppError::WebClient("Bilibili API request timed out.".into()))?
        .map_err(web_error)?;
    let status = i32::from(response.status().as_u16());
    let set_cookies = response
        .headers()
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok().map(ToOwned::to_owned))
        .collect();
    let bytes = response.bytes().await.map_err(web_error)?;
    Ok((status, bytes.to_vec(), set_cookies))
}

/// 响应体解压失败（HTTP 层报错，内容不可用）。
fn is_body_decode_error(message: &str) -> bool {
    message.contains("error decoding response body")
}

fn parse_bili_json(status: i32, body: &str) -> Result<Value, AppError> {
    let trimmed = body.trim();
    if status == 412 {
        let detail = serde_json::from_str::<Value>(trimmed)
            .ok()
            .and_then(|json| {
                json.get("message")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|message| !message.is_empty())
                    .map(ToOwned::to_owned)
            });
        return Err(AppError::Custom(match detail {
            Some(message) => format!("bili:blocked: {message} (HTTP 412)"),
            None => "bili:blocked: HTTP 412 请求被拦截".to_string(),
        }));
    }
    if trimmed.is_empty() {
        return Err(AppError::Custom(format!(
            "bili:bad_response: HTTP {status} 返回空响应"
        )));
    }
    serde_json::from_str::<Value>(trimmed).map_err(|error| {
        let excerpt: String = trimmed.chars().take(160).collect();
        AppError::Custom(format!(
            "bili:bad_response: HTTP {status} JSON 解析失败: {error}; body={excerpt}"
        ))
    })
}

fn bili_api_error(error: BiliApiError) -> AppError {
    AppError::Custom(error.formatted_message())
}

fn data_from_response(status: i32, json: &Value) -> Result<Value, AppError> {
    let data = classify_response(json).map_err(bili_api_error)?;
    if !(200..300).contains(&status) {
        return Err(AppError::Custom(format!("bili:http_error: HTTP {status}")));
    }
    Ok(data.clone())
}

async fn refresh_cookies_from_response(
    app_handle: &AppHandle,
    pairs: &mut Vec<(String, String)>,
    set_cookies: &[String],
) -> Result<(), AppError> {
    let updates = pick_login_cookies(set_cookies);
    if updates.is_empty() {
        return Ok(());
    }
    let merged = merge_cookies(pairs, &updates);
    if merged == *pairs {
        return Ok(());
    }
    save_cookie_pairs(app_handle, &merged).await?;
    *pairs = merged;
    Ok(())
}

async fn ensure_buvid_cookies(app_handle: &AppHandle) -> Result<Vec<(String, String)>, AppError> {
    let pairs = read_cookie_pairs(app_handle).await?;
    let has_buvid3 = cookie_value(&pairs, "buvid3").is_some_and(|value| !value.trim().is_empty());
    let has_buvid4 = cookie_value(&pairs, "buvid4").is_some_and(|value| !value.trim().is_empty());
    if has_buvid3 && has_buvid4 {
        return Ok(pairs);
    }
    // 首次调用先拿 buvid3/buvid4，后续请求带上它们可避免大多数 412/风控。
    let cookie_header = cookie_header_value(&pairs);
    let url = format!("{BILI_API_BASE_URL}/x/frontend/finger/spi");
    let (status, body, set_cookies) =
        send_bili_get(app_handle, &url, cookie_header.as_deref()).await?;
    let json = parse_bili_json(status, &body)?;
    let data = data_from_response(status, &json)?;
    let mut merged = pairs;
    let mut changed = false;
    let updates = pick_login_cookies(&set_cookies);
    if !updates.is_empty() {
        merged = merge_cookies(&merged, &updates);
        changed = true;
    }
    let mut buvid_updates = Vec::new();
    if let Some(buvid3) = data
        .get("b_3")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        buvid_updates.push(("buvid3".to_string(), buvid3.to_string()));
    }
    if let Some(buvid4) = data
        .get("b_4")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        buvid_updates.push(("buvid4".to_string(), buvid4.to_string()));
    }
    if !buvid_updates.is_empty() {
        merged = merge_cookies(&merged, &buvid_updates);
        changed = true;
    }
    if changed {
        save_cookie_pairs(app_handle, &merged).await?;
    }
    Ok(merged)
}

async fn wbi_keys_for_request(
    app_handle: &AppHandle,
    pairs: &mut Vec<(String, String)>,
) -> Result<(String, String), AppError> {
    if let Some(keys) = cached_wbi_keys() {
        return Ok(keys);
    }
    let cookie_header = cookie_header_value(pairs);
    let url = format!("{BILI_API_BASE_URL}/x/web-interface/nav");
    let (status, body, set_cookies) =
        send_bili_get(app_handle, &url, cookie_header.as_deref()).await?;
    refresh_cookies_from_response(app_handle, pairs, &set_cookies).await?;
    let json = parse_bili_json(status, &body)?;
    // 未登录时 nav 返回 code:-101，但 data.wbi_img 仍然可用。
    let Some((img_key, sub_key)) = wbi_keys_from_nav(&json) else {
        return Err(AppError::Custom(
            "bili:bad_response: 无法从 nav 响应获取 WBI 密钥".to_string(),
        ));
    };
    store_wbi_keys(&img_key, &sub_key);
    Ok((img_key, sub_key))
}

async fn fetch_nav_json(app_handle: &AppHandle) -> Result<(i32, Value), AppError> {
    let mut pairs = ensure_buvid_cookies(app_handle).await?;
    let cookie_header = cookie_header_value(&pairs);
    let url = format!("{BILI_API_BASE_URL}/x/web-interface/nav");
    let (status, body, set_cookies) =
        send_bili_get(app_handle, &url, cookie_header.as_deref()).await?;
    refresh_cookies_from_response(app_handle, &mut pairs, &set_cookies).await?;
    let json = parse_bili_json(status, &body)?;
    if let Some((img_key, sub_key)) = wbi_keys_from_nav(&json) {
        store_wbi_keys(&img_key, &sub_key);
    }
    Ok((status, json))
}

async fn fetch_nav_session(
    app_handle: &AppHandle,
) -> Result<thirdparty_api::bili::SessionSummary, AppError> {
    let (status, json) = fetch_nav_json(app_handle).await?;
    let session = session_from_nav(&json);
    if !session.logged_in {
        let error = classify_response(&json).err().unwrap_or(BiliApiError {
            code: -101,
            message: "账号未登录".to_string(),
            kind: BiliApiErrorKind::NotLoggedIn,
        });
        return Err(bili_api_error(error));
    }
    if !(200..300).contains(&status) {
        return Err(AppError::Custom(format!("bili:http_error: HTTP {status}")));
    }
    Ok(session)
}

async fn request_api_data(
    app_handle: &AppHandle,
    url: &str,
    pairs: &mut Vec<(String, String)>,
) -> Result<Value, AppError> {
    let cookie_header = cookie_header_value(pairs);
    let (status, body, set_cookies) =
        send_bili_get(app_handle, url, cookie_header.as_deref()).await?;
    refresh_cookies_from_response(app_handle, pairs, &set_cookies).await?;
    let json = parse_bili_json(status, &body)?;
    data_from_response(status, &json)
}

async fn get_unsigned_data(
    app_handle: &AppHandle,
    path_and_query: &str,
) -> Result<Value, AppError> {
    let mut pairs = ensure_buvid_cookies(app_handle).await?;
    let url = format!("{BILI_API_BASE_URL}{path_and_query}");
    request_api_data(app_handle, &url, &mut pairs).await
}

async fn get_signed_data(
    app_handle: &AppHandle,
    path: &str,
    params: &[(&str, String)],
) -> Result<Value, AppError> {
    let mut pairs = ensure_buvid_cookies(app_handle).await?;
    let (img_key, sub_key) = wbi_keys_for_request(app_handle, &mut pairs).await?;
    let query = wbi_signed_query(params, &img_key, &sub_key, chrono::Utc::now().timestamp());
    let url = format!("{BILI_API_BASE_URL}{path}?{query}");
    request_api_data(app_handle, &url, &mut pairs).await
}

pub(crate) fn bad_request(message: String) -> AppError {
    AppError::Custom(format!("bili:bad_request: {message}"))
}

fn not_logged_in_error() -> AppError {
    AppError::Custom("bili:not_logged_in: 账号未登录".to_string())
}

fn is_not_logged_in_error(error: &AppError) -> bool {
    matches!(error, AppError::Custom(message) if message.starts_with("bili:not_logged_in"))
}

/// 直播接口单独走 live 主机的 Referer 与 host。
pub(crate) async fn request_live_data(
    app_handle: &AppHandle,
    path_and_query: &str,
    pairs: &mut Vec<(String, String)>,
) -> Result<Value, AppError> {
    let cookie_header = cookie_header_value(pairs);
    let url = format!("{BILI_LIVE_API_BASE_URL}{path_and_query}");
    let (status, body, set_cookies) = send_bili_get_with_referer(
        app_handle,
        &url,
        cookie_header.as_deref(),
        BILI_LIVE_REFERER,
    )
    .await?;
    refresh_cookies_from_response(app_handle, pairs, &set_cookies).await?;
    let json = parse_bili_json(status, &body)?;
    data_from_response(status, &json)
}

/// 消息汇总等聚合接口的子请求：失败时降级为 None（未登录错误除外）。
async fn fetch_optional_bili_data(
    app_handle: &AppHandle,
    url: &str,
    pairs: &mut Vec<(String, String)>,
    label: &str,
) -> Result<Option<Value>, AppError> {
    match request_api_data(app_handle, url, pairs).await {
        Ok(data) => Ok(Some(data)),
        Err(error) if is_not_logged_in_error(&error) => Err(error),
        Err(error) => {
            tracing::warn!(error = %error, label, "bilibili sub-request failed");
            Ok(None)
        }
    }
}

struct QrGrayImage {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}

#[derive(Clone, Copy)]
struct QrGrayPixel(u8);

struct QrGrayCanvas {
    width: u32,
    height: u32,
    dark: QrGrayPixel,
    pixels: Vec<u8>,
}

impl qrcode::render::Pixel for QrGrayPixel {
    type Image = QrGrayImage;
    type Canvas = QrGrayCanvas;

    fn default_unit_size() -> (u32, u32) {
        (8, 8)
    }

    fn default_color(color: qrcode::Color) -> Self {
        QrGrayPixel(match color {
            qrcode::Color::Dark => 0,
            qrcode::Color::Light => 255,
        })
    }
}

impl qrcode::render::Canvas for QrGrayCanvas {
    type Pixel = QrGrayPixel;
    type Image = QrGrayImage;

    fn new(width: u32, height: u32, dark_pixel: Self::Pixel, light_pixel: Self::Pixel) -> Self {
        QrGrayCanvas {
            width,
            height,
            dark: dark_pixel,
            pixels: vec![light_pixel.0; width as usize * height as usize],
        }
    }

    fn draw_dark_pixel(&mut self, x: u32, y: u32) {
        if x < self.width && y < self.height {
            self.pixels[(y as usize) * (self.width as usize) + x as usize] = self.dark.0;
        }
    }

    fn into_image(self) -> QrGrayImage {
        QrGrayImage {
            width: self.width,
            height: self.height,
            pixels: self.pixels,
        }
    }
}

fn render_qr_data_url(login_url: &str) -> Result<String, AppError> {
    let code = qrcode::QrCode::new(login_url.as_bytes())
        .map_err(|error| AppError::Custom(format!("bili:qr_render: 渲染二维码失败: {error}")))?;
    let image = code
        .render::<QrGrayPixel>()
        .min_dimensions(220, 220)
        .build();
    let png = encode_gray_png(image.width, image.height, &image.pixels)
        .map_err(|error| AppError::Custom(format!("bili:qr_render: {error}")))?;
    Ok(png_data_url(&png))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__session_get(app_handle: AppHandle) -> Result<BiliSessionSummary, AppError> {
    // 只读本地状态、不发网络请求：界面可立即渲染，有效性由 nav 等接口校验。
    let (cookie, username) = read_session_snapshot(&app_handle).await?;
    let pairs = cookie
        .as_deref()
        .map(parse_cookie_header)
        .unwrap_or_default();
    Ok(local_session_summary(&pairs, username))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__logout(app_handle: AppHandle) -> Result<(), AppError> {
    // 不调服务端：本地删除 cookie 与显示名即视为退出，下次请求会重新拿 buvid。
    run_blocking("bili logout", move || -> Result<(), AppError> {
        let state = app_handle.state::<AppState>();
        let runtime_host = state.runtime_host();
        runtime_host.config_remove_value(BILI_SESSION_COOKIE_CONFIG_KEY.to_string())?;
        runtime_host.config_remove_value(BILI_SESSION_USERNAME_CONFIG_KEY.to_string())?;
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__qr_new(app_handle: AppHandle) -> Result<BiliQrNew, AppError> {
    let mut pairs = read_cookie_pairs(&app_handle).await?;
    let cookie_header = cookie_header_value(&pairs);
    let url = format!("{BILI_PASSPORT_BASE_URL}/x/passport-login/web/qrcode/generate");
    let (status, body, set_cookies) =
        send_bili_get(&app_handle, &url, cookie_header.as_deref()).await?;
    refresh_cookies_from_response(&app_handle, &mut pairs, &set_cookies).await?;
    let json = parse_bili_json(status, &body)?;
    let data = data_from_response(status, &json)?;
    let login_url = data
        .get("url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .ok_or_else(|| AppError::Custom("bili:bad_response: 二维码接口未返回 url".to_string()))?;
    let qrcode_key = data
        .get("qrcode_key")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .ok_or_else(|| {
            AppError::Custom("bili:bad_response: 二维码接口未返回 qrcode_key".to_string())
        })?;
    let render_url = login_url.clone();
    let qr_image_data_url = tokio::task::spawn_blocking(move || render_qr_data_url(&render_url))
        .await
        .map_err(|error| AppError::Custom(format!("bili:qr_render: {error}")))??;
    Ok(BiliQrNew {
        qrcode_key,
        qr_image_data_url,
        login_url,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn bili__qr_poll(
    app_handle: AppHandle,
    qrcode_key: String,
) -> Result<BiliQrPoll, AppError> {
    let qrcode_key = qrcode_key.trim();
    if qrcode_key.is_empty() {
        return Err(AppError::Custom(
            "bili:bad_request: qrcode_key 不能为空".to_string(),
        ));
    }
    let mut pairs = read_cookie_pairs(&app_handle).await?;
    let cookie_header = cookie_header_value(&pairs);
    let query = encode_query(&[
        ("qrcode_key".to_string(), qrcode_key.to_string()),
        ("source".to_string(), "main-fe-header".to_string()),
    ]);
    let url = format!("{BILI_PASSPORT_BASE_URL}/x/passport-login/web/qrcode/poll?{query}");
    let (status, body, set_cookies) =
        send_bili_get(&app_handle, &url, cookie_header.as_deref()).await?;
    refresh_cookies_from_response(&app_handle, &mut pairs, &set_cookies).await?;
    let json = parse_bili_json(status, &body)?;
    let data = data_from_response(status, &json)?;
    let code = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
    let poll_status = qr_status_from_poll(&data);
    let status_string = poll_status.as_str().to_string();
    if poll_status != QrLoginStatus::Confirmed {
        return Ok(BiliQrPoll {
            status: status_string,
            code,
            session: None,
        });
    }
    // 确认成功：poll 的 Set-Cookie（SESSDATA/bili_jct/DedeUserID 等）已在上面落盘，
    // 再请求 nav 补全昵称、头像与等级；nav 失败时退回本地状态，避免吞掉登录成功。
    let session = match fetch_nav_session(&app_handle).await {
        Ok(session) => {
            apply_session_username(&app_handle, session.uname.clone()).await?;
            BiliSessionSummary::from(session)
        }
        Err(error) => {
            tracing::warn!(error = %error, "bilibili nav after qr login failed");
            let (cookie, username) = read_session_snapshot(&app_handle).await?;
            let pairs = cookie
                .as_deref()
                .map(parse_cookie_header)
                .unwrap_or_default();
            local_session_summary(&pairs, username)
        }
    };
    Ok(BiliQrPoll {
        status: status_string,
        code,
        session: Some(session),
    })
}

#[tauri::command]
#[specta::specta]
pub async fn bili__nav(app_handle: AppHandle) -> Result<Value, AppError> {
    let (status, json) = fetch_nav_json(&app_handle).await?;
    data_from_response(status, &json)
}

#[tauri::command]
#[specta::specta]
pub async fn bili__video_detail(app_handle: AppHandle, bvid: String) -> Result<Value, AppError> {
    let bvid = bvid.trim();
    if bvid.is_empty() {
        return Err(AppError::Custom(
            "bili:bad_request: bvid 不能为空".to_string(),
        ));
    }
    let query = encode_query(&[("bvid".to_string(), bvid.to_string())]);
    get_unsigned_data(&app_handle, &format!("/x/web-interface/view?{query}")).await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__play_urls(
    app_handle: AppHandle,
    bvid: String,
    cid: i64,
    dash: bool,
    quality: Option<i64>,
) -> Result<Value, AppError> {
    let bvid = bvid.trim();
    if bvid.is_empty() {
        return Err(AppError::Custom(
            "bili:bad_request: bvid 不能为空".to_string(),
        ));
    }
    if cid <= 0 {
        return Err(AppError::Custom("bili:bad_request: cid 无效".to_string()));
    }
    let qn = quality.unwrap_or(if dash { 80 } else { 64 });
    let mut params: Vec<(&str, String)> = vec![
        ("bvid", bvid.to_string()),
        ("cid", cid.to_string()),
        ("fnver", "0".to_string()),
        ("fourk", "1".to_string()),
        ("qn", qn.to_string()),
    ];
    if dash {
        params.push(("fnval", "4048".to_string()));
    } else {
        params.push(("fnval", "0".to_string()));
        params.push(("platform", "html5".to_string()));
    }
    let mut pairs = ensure_buvid_cookies(&app_handle).await?;
    let url = if pairs_logged_in(&pairs) {
        let (img_key, sub_key) = wbi_keys_for_request(&app_handle, &mut pairs).await?;
        let query = wbi_signed_query(&params, &img_key, &sub_key, chrono::Utc::now().timestamp());
        format!("{BILI_API_BASE_URL}/x/player/playurl?{query}")
    } else {
        let owned: Vec<(String, String)> = params
            .iter()
            .map(|(key, value)| ((*key).to_string(), value.clone()))
            .collect();
        let query = encode_query(&owned);
        format!("{BILI_API_BASE_URL}/x/player/playurl?{query}")
    };
    request_api_data(&app_handle, &url, &mut pairs).await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__history(
    app_handle: AppHandle,
    view_at: Option<i64>,
    page_size: Option<i64>,
) -> Result<Value, AppError> {
    let ps = page_size.unwrap_or(20).max(1);
    let view_at = view_at.unwrap_or(0).max(0);
    let params = vec![
        ("ps", ps.to_string()),
        ("view_at", view_at.to_string()),
        ("business", "archive".to_string()),
    ];
    get_signed_data(&app_handle, "/x/web-interface/history/cursor", &params).await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__favorite_folders(app_handle: AppHandle) -> Result<Value, AppError> {
    let pairs = ensure_buvid_cookies(&app_handle).await?;
    let mut mid =
        cookie_value(&pairs, "DedeUserID").and_then(|value| value.trim().parse::<i64>().ok());
    if mid.is_none() {
        // 本地 cookie 没带 DedeUserID 时用 nav 兜底（同时会刷新 cookie）。
        let (status, json) = fetch_nav_json(&app_handle).await?;
        let data = data_from_response(status, &json)?;
        mid = data.get("mid").and_then(Value::as_i64);
    }
    let mid = mid
        .ok_or_else(|| AppError::Custom("bili:not_logged_in: 无法确定登录用户 mid".to_string()))?;
    let query = encode_query(&[("up_mid".to_string(), mid.to_string())]);
    get_unsigned_data(
        &app_handle,
        &format!("/x/v3/fav/folder/created/list-all?{query}"),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__favorite_resources(
    app_handle: AppHandle,
    folder_id: i64,
    page: Option<i64>,
    page_size: Option<i64>,
) -> Result<Value, AppError> {
    if folder_id <= 0 {
        return Err(AppError::Custom(
            "bili:bad_request: folderId 无效".to_string(),
        ));
    }
    let pn = page.unwrap_or(1).max(1);
    let ps = page_size.unwrap_or(20).max(1);
    let params = vec![
        ("media_id", folder_id.to_string()),
        ("pn", pn.to_string()),
        ("ps", ps.to_string()),
        ("platform", "web".to_string()),
    ];
    get_signed_data(&app_handle, "/x/v3/fav/resource/list", &params).await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__search(
    app_handle: AppHandle,
    keyword: String,
    page: Option<i64>,
    order: Option<String>,
) -> Result<Value, AppError> {
    let keyword = keyword.trim();
    if keyword.is_empty() {
        return Err(AppError::Custom(
            "bili:bad_request: 搜索关键词不能为空".to_string(),
        ));
    }
    let page = page.unwrap_or(1).max(1);
    let mut params: Vec<(&str, String)> = vec![
        ("search_type", "video".to_string()),
        ("keyword", keyword.to_string()),
        ("page", page.to_string()),
    ];
    if let Some(order) = order
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
    {
        if !BILI_SEARCH_ORDERS.contains(&order.as_str()) {
            return Err(AppError::Custom(format!(
                "bili:bad_request: 不支持的排序方式 {order}"
            )));
        }
        params.push(("order", order));
    }
    get_signed_data(&app_handle, "/x/web-interface/wbi/search/type", &params).await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__recommend(
    app_handle: AppHandle,
    page: Option<i64>,
    page_size: Option<i64>,
) -> Result<Value, AppError> {
    let ps = page_size.unwrap_or(10).max(1);
    let mut params: Vec<(&str, String)> =
        vec![("ps", ps.to_string()), ("fresh_type", "4".to_string())];
    if let Some(page) = page.filter(|value| *value > 0) {
        // 首页推荐没有真正的页码，用 fresh_idx 作为刷新批次游标。
        params.push(("fresh_idx", page.to_string()));
    }
    get_signed_data(
        &app_handle,
        "/x/web-interface/wbi/index/top/feed/rcmd",
        &params,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__ranking(app_handle: AppHandle, rid: Option<i64>) -> Result<Value, AppError> {
    let rid = rid.unwrap_or(0).max(0);
    let query = encode_query(&[
        ("rid".to_string(), rid.to_string()),
        ("type".to_string(), "all".to_string()),
    ]);
    get_unsigned_data(&app_handle, &format!("/x/web-interface/ranking/v2?{query}")).await
}

#[tauri::command]
#[specta::specta]
pub async fn bili__danmaku(app_handle: AppHandle, cid: i64) -> Result<Value, AppError> {
    if cid <= 0 {
        return Err(AppError::Custom("bili:bad_request: cid 无效".to_string()));
    }
    let mut pairs = ensure_buvid_cookies(&app_handle).await?;
    let cookie_header = cookie_header_value(&pairs);
    let query = encode_query(&[("oid".to_string(), cid.to_string())]);
    let primary = format!("{BILI_API_BASE_URL}/x/v1/dm/list.so?{query}");
    let mut response = send_bili_get_raw(&app_handle, &primary, cookie_header.as_deref()).await?;
    if response.0 == 412 {
        // 主弹幕接口被风控拦截（短时间请求多了会这样）时，改走旧的弹幕服务器，内容相同。
        let fallback = format!("{BILI_COMMENT_BASE_URL}/{cid}.xml");
        response = send_bili_get_raw(&app_handle, &fallback, cookie_header.as_deref()).await?;
    }
    let (status, raw_body, set_cookies) = response;
    refresh_cookies_from_response(&app_handle, &mut pairs, &set_cookies).await?;
    // 弹幕接口把原始 deflate 标成 deflate，HTTP 库自动解压会失败：这里按实际字节解压。
    let inflated = thirdparty_api::bili::inflate_body(&raw_body).ok();
    let body = match inflated {
        Some(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        None => String::from_utf8_lossy(&raw_body).into_owned(),
    };
    if status == 412 {
        return Err(AppError::Custom(
            "bili:blocked: HTTP 412 请求被拦截".to_string(),
        ));
    }
    let trimmed = body.trim();
    if trimmed.starts_with('{') {
        if let Ok(json) = serde_json::from_str::<Value>(trimmed) {
            if let Err(error) = classify_response(&json) {
                return Err(bili_api_error(error));
            }
        }
    }
    if !(200..300).contains(&status) {
        return Err(AppError::Custom(format!("bili:http_error: HTTP {status}")));
    }
    if trimmed.starts_with('<') || trimmed.contains("<d ") {
        let items = parse_danmaku_xml(&body);
        let count = items.len();
        let items: Vec<Value> = items
            .into_iter()
            .map(|item| {
                json!({
                    "time": item.time,
                    "mode": item.mode,
                    "size": item.size,
                    "color": item.color,
                    "text": item.text,
                })
            })
            .collect();
        return Ok(json!({ "count": count, "items": items }));
    }
    if trimmed.is_empty() {
        return Ok(json!({ "count": 0, "items": [] }));
    }
    // 共享客户端已开启 gzip/deflate/brotli 自动解压，正常会走上面的 XML 分支；
    // 若仍拿到非 XML 文本（例如压缩字节被按文本解码），把原文交给界面并标记 undecoded。
    Ok(json!({ "count": 0, "items": [], "raw": body, "undecoded": true }))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__comments(
    app_handle: AppHandle,
    bvid: String,
    page: u32,
    sort: Option<String>,
) -> Result<Value, AppError> {
    let bvid = validate_bvid(&bvid).map_err(bad_request)?;
    let page = validate_page(page).map_err(bad_request)?;
    let mode = comment_mode(sort.as_deref()).map_err(bad_request)?;
    let view_query = encode_query(&[("bvid".to_string(), bvid)]);
    let view =
        get_unsigned_data(&app_handle, &format!("/x/web-interface/view?{view_query}")).await?;
    let aid = view
        .get("aid")
        .and_then(Value::as_i64)
        .ok_or_else(|| AppError::Custom("bili:bad_response: 视频信息缺少 aid".to_string()))?;
    let query = encode_query(&[
        ("type".to_string(), "1".to_string()),
        ("oid".to_string(), aid.to_string()),
        ("mode".to_string(), mode.to_string()),
        ("next".to_string(), comment_next(mode, page).to_string()),
        ("ps".to_string(), BILI_COMMENT_PAGE_SIZE.to_string()),
    ]);
    let data = get_unsigned_data(&app_handle, &format!("/x/v2/reply/main?{query}")).await?;
    Ok(map_comments(&data, page))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__uploader_videos(
    app_handle: AppHandle,
    mid: i64,
    page: u32,
    page_size: Option<u32>,
) -> Result<Value, AppError> {
    let mid = validate_mid(mid).map_err(bad_request)?;
    let page = validate_page(page).map_err(bad_request)?;
    let page_size = page_size.unwrap_or(30).clamp(1, 50);
    let params: Vec<(&str, String)> = vec![
        ("mid", mid.to_string()),
        ("ps", page_size.to_string()),
        ("pn", page.to_string()),
        ("order", "pubdate".to_string()),
    ];
    let data = get_signed_data(&app_handle, "/x/space/wbi/arc/search", &params).await?;
    Ok(map_uploader_videos(&data, mid, page, page_size))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__live_areas(app_handle: AppHandle) -> Result<Value, AppError> {
    let mut pairs = read_cookie_pairs(&app_handle).await?;
    let data = request_live_data(&app_handle, "/room/v1/Area/getList", &mut pairs).await?;
    Ok(map_live_areas(&data))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__live_rooms(
    app_handle: AppHandle,
    area_id: i64,
    page: u32,
    sort: Option<String>,
) -> Result<Value, AppError> {
    let area_id = validate_area_id(area_id).map_err(bad_request)?;
    let page = validate_page(page).map_err(bad_request)?;
    let sort_type = live_room_sort(sort.as_deref()).map_err(bad_request)?;
    let mut pairs = read_cookie_pairs(&app_handle).await?;
    // 多取 1 条用于判断是否还有下一页，映射时截断到 30 条。
    let page_size = BILI_LIVE_ROOM_PAGE_SIZE + 1;
    let query = encode_query(&[
        ("platform".to_string(), "web".to_string()),
        ("parent_area_id".to_string(), area_id.to_string()),
        ("page".to_string(), page.to_string()),
        ("sort_type".to_string(), sort_type.to_string()),
        ("page_size".to_string(), page_size.to_string()),
    ]);
    let mut data = request_live_data(
        &app_handle,
        &format!("/room/v1/area/getRoomList?{query}"),
        &mut pairs,
    )
    .await?;
    // 契约把 area_id 当父分区传；若界面传的是子分区 id，父分区筛选会返回空，
    // 此时按子分区 id 再查一次（该接口用 area_id 过滤子分区）。
    let is_empty = data.as_array().map_or(true, Vec::is_empty);
    if is_empty && area_id > 0 {
        let child_query = encode_query(&[
            ("platform".to_string(), "web".to_string()),
            ("area_id".to_string(), area_id.to_string()),
            ("page".to_string(), page.to_string()),
            ("sort_type".to_string(), sort_type.to_string()),
            ("page_size".to_string(), page_size.to_string()),
        ]);
        if let Ok(child_data) = request_live_data(
            &app_handle,
            &format!("/room/v1/area/getRoomList?{child_query}"),
            &mut pairs,
        )
        .await
        {
            if !child_data.as_array().is_some_and(Vec::is_empty) {
                data = child_data;
            }
        }
    }
    Ok(map_live_rooms(&data, BILI_LIVE_ROOM_PAGE_SIZE))
}

/// 直播间搜索：只读的 wbi 签名搜索接口，匿名（仅带 buvid3/buvid4 + wbi）即可访问。
#[tauri::command]
#[specta::specta]
pub async fn bili__live_search(
    app_handle: AppHandle,
    keyword: String,
    page: u32,
) -> Result<Value, AppError> {
    let keyword = validate_search_keyword(&keyword).map_err(bad_request)?;
    let page = validate_page(page).map_err(bad_request)?;
    let params = vec![
        ("search_type", "live_room".to_string()),
        ("keyword", keyword),
        ("page", page.to_string()),
    ];
    let data = get_signed_data(&app_handle, "/x/web-interface/wbi/search/type", &params).await?;
    Ok(map_live_search(&data, page))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__dynamics(app_handle: AppHandle, page: Option<u32>) -> Result<Value, AppError> {
    let page = validate_page(page.unwrap_or(1)).map_err(bad_request)?;
    let mut pairs = ensure_buvid_cookies(&app_handle).await?;
    if !pairs_logged_in(&pairs) {
        return Err(not_logged_in_error());
    }
    let query = encode_query(&[
        ("page".to_string(), page.to_string()),
        ("features".to_string(), "itemOpusStyle".to_string()),
    ]);
    let url = format!("{BILI_API_BASE_URL}/x/polymer/web-dynamic/v1/feed/all?{query}");
    let data = request_api_data(&app_handle, &url, &mut pairs).await?;
    Ok(map_dynamics(&data))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__message_summary(app_handle: AppHandle) -> Result<Value, AppError> {
    let mut pairs = ensure_buvid_cookies(&app_handle).await?;
    if !pairs_logged_in(&pairs) {
        return Err(not_logged_in_error());
    }
    let unread = fetch_optional_bili_data(
        &app_handle,
        &format!("{BILI_API_BASE_URL}/x/msgfeed/unread?build=0&mobi_app=web"),
        &mut pairs,
        "unread",
    )
    .await?;
    let private_unread = fetch_optional_bili_data(
        &app_handle,
        &format!(
            "{BILI_VC_API_BASE_URL}/session_svr/v1/session_svr/single_unread?unread_type=0&show_unfollow_list=1&show_dustbin=1&build=0&mobi_app=web"
        ),
        &mut pairs,
        "private_unread",
    )
    .await?;
    let (unread_value, total) = map_unread(unread.as_ref(), private_unread.as_ref());
    let mut notifications = Vec::new();
    for (kind, path) in [
        ("reply", "/x/msgfeed/reply"),
        ("at", "/x/msgfeed/at"),
        ("like", "/x/msgfeed/like"),
    ] {
        let url = format!("{BILI_API_BASE_URL}{path}");
        if let Some(data) = fetch_optional_bili_data(&app_handle, &url, &mut pairs, kind).await? {
            notifications.extend(map_notifications(kind, &data));
        }
    }
    let csrf = cookie_value(&pairs, "bili_jct")
        .unwrap_or_default()
        .trim()
        .to_string();
    let system_query = encode_query(&[
        ("csrf".to_string(), csrf),
        ("build".to_string(), "0".to_string()),
        ("mobi_app".to_string(), "web".to_string()),
    ]);
    let system_url = format!("{BILI_MESSAGE_BASE_URL}/x/sys-msg/query_notify_list?{system_query}");
    if let Some(data) =
        fetch_optional_bili_data(&app_handle, &system_url, &mut pairs, "system").await?
    {
        notifications.extend(map_system_notifications(&data));
    }
    Ok(json!({
        "unread": unread_value,
        "total": total,
        "notifications": notifications,
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__messages(
    app_handle: AppHandle,
    category: String,
    page: u32,
) -> Result<Value, AppError> {
    let category = message_category(&category).map_err(bad_request)?;
    let page = validate_page(page).map_err(bad_request)?;
    let mut pairs = ensure_buvid_cookies(&app_handle).await?;
    if !pairs_logged_in(&pairs) {
        return Err(not_logged_in_error());
    }
    let csrf = cookie_value(&pairs, "bili_jct")
        .unwrap_or_default()
        .trim()
        .to_string();
    let mut cursor: Option<MessageCursor> = None;
    let mut current_page = 1u32;
    loop {
        let query = encode_query(&message_query_params(category, cursor.as_ref(), &csrf));
        let url = match category {
            MessageCategory::System => {
                format!("{BILI_MESSAGE_BASE_URL}/x/sys-msg/query_notify_list?{query}")
            }
            _ => format!(
                "{BILI_API_BASE_URL}/x/msgfeed/{}?{query}",
                category.as_str()
            ),
        };
        let data = request_api_data(&app_handle, &url, &mut pairs).await?;
        if current_page == page {
            return Ok(map_messages(category, &data));
        }
        // 消息接口没有页码，只能沿上一页返回的游标逐页前进；没有游标说明已到底。
        let Some(next_cursor) = extract_message_cursor(category, &data) else {
            return Ok(json!({ "hasMore": false, "items": [] }));
        };
        if cursor.as_ref() == Some(&next_cursor) {
            return Ok(json!({ "hasMore": false, "items": [] }));
        }
        cursor = Some(next_cursor);
        current_page += 1;
    }
}
