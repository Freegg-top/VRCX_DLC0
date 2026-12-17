#![allow(non_snake_case)]

//! 网站 JSON API 客户端。
//!
//! 视频/直播解析与歌单/单曲解析页面共用：解析接口匿名可用，音乐接口需要网站
//! 登录会话 cookie `local_user`（HttpOnly）。cookie 等同登录凭据，落盘走配置
//! 混淆白名单（`VRCX_freeggSessionCookie`），显示名 `VRCX_freeggSessionUsername`
//! 保持明文。

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use vrcx_0_contracts::external_api::ExternalWebExecuteRequest;
use vrcx_0_contracts::ConfigWriteEntry;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

/// 网站接口的直连域名。网站主域名（egg.freegg.top）走加速通道，通道到源站
/// 不稳时会出现几十秒的超时；这个域名直接指向同一台服务器，nginx 把同样的
/// 接口路径转给同一个网站应用。
pub(crate) const FREEGG_API_BASE_URL: &str = "https://api.freegg.top";
const FREEGG_LOGIN_PATH: &str = "/api/local/login";
const FREEGG_LOCAL_ME_PATH: &str = "/api/local/me";
pub(crate) const FREEGG_SESSION_COOKIE_NAME: &str = "local_user";
const FREEGG_SESSION_COOKIE_CONFIG_KEY: &str = "VRCX_freeggSessionCookie";
const FREEGG_SESSION_USERNAME_CONFIG_KEY: &str = "VRCX_freeggSessionUsername";
const FREEGG_REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
/// 含第一次在内最多尝试两次：网络抖一下就自动重试一次。
const FREEGG_MAX_ATTEMPTS: usize = 2;
const FREEGG_RETRY_DELAY: Duration = Duration::from_millis(400);
/// 网关类状态码：请求没有到达网站应用，重试一定是安全的。
const FREEGG_GATEWAY_STATUSES: [i32; 8] = [502, 503, 504, 520, 521, 522, 523, 524];
const FREEGG_ALLOWED_PATH_PREFIXES: [&str; 3] = ["/api/bili/", "/api/live/", "/api/music/"];

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FreeggApiRequestInput {
    #[serde(default)]
    pub method: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub auth: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FreeggApiResponse {
    pub status: u16,
    pub data: String,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FreeggLoginInput {
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub remember: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FreeggSessionState {
    pub logged_in: bool,
    pub username: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum SessionCookieUpdate {
    Store(String),
    Clear,
}

fn validate_request_method(method: &str) -> Result<&'static str, AppError> {
    let method = method.trim();
    if method.eq_ignore_ascii_case("GET") {
        Ok("GET")
    } else if method.eq_ignore_ascii_case("POST") {
        Ok("POST")
    } else {
        Err(AppError::Custom(format!(
            "Freegg API method is not supported: {method}"
        )))
    }
}

/// 只放行网站公开解析接口与 `/api/local/me`；任何绝对 URL、协议相对路径、
/// 路径穿越和其它 `/api/local/*` 都拒绝。
fn validate_request_path(path: &str, method: &str) -> Result<(), AppError> {
    if path.is_empty() {
        return Err(AppError::Custom("Freegg API path is empty.".into()));
    }
    if !path.starts_with('/') || path.starts_with("//") {
        return Err(AppError::Custom(format!(
            "Freegg API path must be root-relative: {path}"
        )));
    }
    if path.chars().any(|ch| ch.is_control() || ch == '\\') {
        return Err(AppError::Custom(
            "Freegg API path contains invalid characters.".into(),
        ));
    }
    let path_only = path.split('?').next().unwrap_or("");
    if path_only
        .split('/')
        .any(|segment| segment == ".." || segment == ".")
    {
        return Err(AppError::Custom(
            "Freegg API path must not contain dot segments.".into(),
        ));
    }
    if path_only == FREEGG_LOCAL_ME_PATH {
        if method != "GET" {
            return Err(AppError::Custom(
                "Freegg API path /api/local/me only supports GET.".into(),
            ));
        }
        return Ok(());
    }
    if FREEGG_ALLOWED_PATH_PREFIXES
        .iter()
        .any(|prefix| path_only.starts_with(prefix))
    {
        return Ok(());
    }
    Err(AppError::Custom(format!(
        "Freegg API path is not allowed: {path}"
    )))
}

fn is_local_me_path(path: &str) -> bool {
    path.split('?').next().unwrap_or("") == FREEGG_LOCAL_ME_PATH
}

/// 解析单条 `Set-Cookie`：
/// - `None` 表示不是 `local_user`（忽略）；
/// - `Some(Some(value))` 表示服务端下发了新会话值；
/// - `Some(None)` 表示空值或 `Max-Age<=0`（会话已清除）。
fn parse_local_user_set_cookie(header: &str) -> Option<Option<String>> {
    let mut parts = header.split(';');
    let first = parts.next()?.trim();
    let (name, value) = first.split_once('=')?;
    if name.trim() != FREEGG_SESSION_COOKIE_NAME {
        return None;
    }
    let value = value.trim();
    let mut expired = false;
    for attribute in parts {
        let Some((attribute_name, attribute_value)) = attribute.trim().split_once('=') else {
            continue;
        };
        if attribute_name.trim().eq_ignore_ascii_case("max-age") {
            let attribute_value = attribute_value.trim();
            let is_expired = attribute_value == "0"
                || attribute_value
                    .parse::<i64>()
                    .is_ok_and(|seconds| seconds <= 0);
            expired = expired || is_expired;
        }
    }
    if expired || value.is_empty() {
        return Some(None);
    }
    if value.chars().any(|ch| ch.is_control() || ch == ';') {
        return None;
    }
    Some(Some(value.to_string()))
}

pub(crate) fn local_user_cookie_update(
    set_cookie_headers: &[String],
) -> Option<SessionCookieUpdate> {
    // 网站登录成功时会一次发两条同名记录：先发新的会话凭证（带 Domain），紧接着发一条
    // 清空旧版凭证的记录（不带 Domain、Max-Age=0）。那条清空记录针对的是浏览器里另一种
    // 旧凭证，不能让它盖掉刚下发的新凭证。所以：有带值的记录就以它为准（多条时取最后
    // 一条），只有清空记录时才算是清除会话。
    let mut update = None;
    let mut saw_clear = false;
    for header in set_cookie_headers {
        if let Some(parsed) = parse_local_user_set_cookie(header) {
            match parsed {
                Some(value) => update = Some(SessionCookieUpdate::Store(value)),
                None => saw_clear = true,
            }
        }
    }
    update.or_else(|| saw_clear.then_some(SessionCookieUpdate::Clear))
}

fn string_field(map: &serde_json::Map<String, serde_json::Value>, key: &str) -> Option<String> {
    map.get(key)
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn collect_user_names(
    value: &serde_json::Value,
    username: &mut Option<String>,
    name: &mut Option<String>,
    display_name: &mut Option<String>,
) {
    match value {
        serde_json::Value::Object(map) => {
            if username.is_none() {
                *username = string_field(map, "username");
            }
            if name.is_none() {
                *name = string_field(map, "name");
            }
            if display_name.is_none() {
                *display_name = string_field(map, "displayName");
            }
            if username.is_some() && name.is_some() && display_name.is_some() {
                return;
            }
            for child in map.values() {
                collect_user_names(child, username, name, display_name);
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                collect_user_names(item, username, name, display_name);
            }
        }
        _ => {}
    }
}

/// 登录 / `/api/local/me` 的响应里读取用户名（`username` > `name` > `displayName`）。
fn extract_username(data: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(data).ok()?;
    let mut username = None;
    let mut name = None;
    let mut display_name = None;
    collect_user_names(&value, &mut username, &mut name, &mut display_name);
    username.or(name).or(display_name)
}

pub(crate) fn extract_server_message(data: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(data).ok()?;
    for key in ["message", "msg", "error"] {
        match value.get(key) {
            Some(serde_json::Value::String(message)) => {
                let message = message.trim();
                if !message.is_empty() {
                    return Some(message.to_string());
                }
            }
            Some(serde_json::Value::Object(error)) => {
                if let Some(message) = error.get("message").and_then(serde_json::Value::as_str) {
                    let message = message.trim();
                    if !message.is_empty() {
                        return Some(message.to_string());
                    }
                }
            }
            _ => {}
        }
    }
    None
}

fn non_empty(value: String) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_string())
}

fn session_state(
    cookie: Option<String>,
    username: Option<String>,
    message: Option<String>,
) -> FreeggSessionState {
    let logged_in = cookie.is_some();
    FreeggSessionState {
        logged_in,
        username: if logged_in { username } else { None },
        message,
    }
}

pub(crate) async fn read_stored_cookie(app_handle: &AppHandle) -> Result<Option<String>, AppError> {
    let app_handle = app_handle.clone();
    run_blocking(
        "freegg session cookie read",
        move || -> Result<Option<String>, AppError> {
            let state = app_handle.state::<AppState>();
            Ok(non_empty(
                state
                    .runtime_host()
                    .config_string(FREEGG_SESSION_COOKIE_CONFIG_KEY, ""),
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
        "freegg session read",
        move || -> Result<(Option<String>, Option<String>), AppError> {
            let state = app_handle.state::<AppState>();
            let runtime_host = state.runtime_host();
            let cookie =
                non_empty(runtime_host.config_string(FREEGG_SESSION_COOKIE_CONFIG_KEY, ""));
            let username =
                non_empty(runtime_host.config_string(FREEGG_SESSION_USERNAME_CONFIG_KEY, ""));
            Ok((cookie, username))
        },
    )
    .await
}

pub(crate) async fn apply_session_cookie_update(
    app_handle: AppHandle,
    update: SessionCookieUpdate,
) -> Result<(), AppError> {
    run_blocking(
        "freegg session cookie update",
        move || -> Result<(), AppError> {
            let state = app_handle.state::<AppState>();
            let runtime_host = state.runtime_host();
            match update {
                SessionCookieUpdate::Store(value) => runtime_host
                    .config_set_values(vec![ConfigWriteEntry {
                        key: FREEGG_SESSION_COOKIE_CONFIG_KEY.to_string(),
                        value,
                    }])
                    .map_err(AppError::from),
                SessionCookieUpdate::Clear => {
                    runtime_host
                        .config_remove_value(FREEGG_SESSION_COOKIE_CONFIG_KEY.to_string())?;
                    runtime_host
                        .config_remove_value(FREEGG_SESSION_USERNAME_CONFIG_KEY.to_string())?;
                    Ok(())
                }
            }
        },
    )
    .await
}

async fn apply_session_username(
    app_handle: AppHandle,
    username: Option<String>,
) -> Result<(), AppError> {
    run_blocking(
        "freegg session username update",
        move || -> Result<(), AppError> {
            let state = app_handle.state::<AppState>();
            let runtime_host = state.runtime_host();
            match username {
                Some(username) => runtime_host
                    .config_set_values(vec![ConfigWriteEntry {
                        key: FREEGG_SESSION_USERNAME_CONFIG_KEY.to_string(),
                        value: username,
                    }])
                    .map_err(AppError::from),
                None => runtime_host
                    .config_remove_value(FREEGG_SESSION_USERNAME_CONFIG_KEY.to_string())
                    .map(|_| ())
                    .map_err(AppError::from),
            }
        },
    )
    .await
}

/// 这一次的结果要不要重试：网关类状态码一律重试（请求没到达网站应用）；没拿到
/// 响应（超时、网络错误）只有幂等的请求才重试（`retry_network`），因为服务端
/// 可能已经处理过。
fn should_retry_freegg(
    outcome: &Result<(i32, String, Vec<String>), AppError>,
    retry_network: bool,
) -> bool {
    match outcome {
        Err(_) => retry_network,
        Ok((status, _, _)) => FREEGG_GATEWAY_STATUSES.contains(status),
    }
}

/// `build_request` 每次尝试各调用一次（请求对象在发出时被消耗掉）。
async fn send_freegg_request<F>(
    app_handle: &AppHandle,
    build_request: F,
    retry_network: bool,
) -> Result<(i32, String, Vec<String>), AppError>
where
    F: Fn() -> ExternalWebExecuteRequest,
{
    // 用隔离客户端：共享客户端的 cookie jar 归 VRChat 会话所有，不能让网站的
    // local_user 混进去被持久化，也不能让 auth=false 的请求被 jar 自动带上 cookie。
    let web = app_handle
        .state::<AppState>()
        .runtime_host()
        .web_client()
        .isolated_client()
        .ok_or_else(|| {
            AppError::WebClient("Freegg API requires an isolated HTTP client.".into())
        })?;
    for attempt in 1..=FREEGG_MAX_ATTEMPTS {
        let result = match tokio::time::timeout(
            FREEGG_REQUEST_TIMEOUT,
            web.execute_external_with_set_cookies(build_request()),
        )
        .await
        {
            Ok(inner) => inner.map_err(AppError::from),
            Err(_) => Err(AppError::WebClient("Freegg API request timed out.".into())),
        };
        if attempt < FREEGG_MAX_ATTEMPTS && should_retry_freegg(&result, retry_network) {
            tracing::warn!(attempt, "freegg api request failed, retrying");
            tokio::time::sleep(FREEGG_RETRY_DELAY).await;
            continue;
        }
        let (status, data, set_cookies) = result?;
        if status < 0 {
            return Err(AppError::WebClient(data));
        }
        tracing::debug!(
            status,
            body_len = data.len(),
            set_cookie_count = set_cookies.len(),
            "freegg api response received"
        );
        return Ok((status, data, set_cookies));
    }
    unreachable!("FREEGG_MAX_ATTEMPTS is at least 1")
}

#[tauri::command]
#[specta::specta]
pub async fn app__freegg_api_request(
    app_handle: AppHandle,
    input: FreeggApiRequestInput,
) -> Result<FreeggApiResponse, AppError> {
    let method = validate_request_method(&input.method)?;
    let path = input.path.trim();
    validate_request_path(path, method)?;
    let url = format!("{FREEGG_API_BASE_URL}{path}");
    let body = if method == "POST" { input.body } else { None };
    let mut headers = vec![("Accept".to_string(), "application/json".to_string())];
    if body.is_some() {
        headers.push(("Content-Type".to_string(), "application/json".to_string()));
    }
    if input.auth {
        if let Some(cookie) = read_stored_cookie(&app_handle).await? {
            headers.push((
                "Cookie".to_string(),
                format!("{FREEGG_SESSION_COOKIE_NAME}={cookie}"),
            ));
        }
    }
    // API 返回 JSON；部分兄弟端点 302 到流地址，前端不会通过本命令调用它们。
    // GET 是幂等的，超时后可以放心重试；POST 只有在请求没到达应用时才重试。
    let (status, data, set_cookies) = send_freegg_request(
        &app_handle,
        || {
            let mut request = ExternalWebExecuteRequest::new(&url, method);
            request.headers = headers.clone();
            request.body = body.clone();
            request.follow_redirects = false;
            request
        },
        method == "GET",
    )
    .await?;
    if let Some(update) = local_user_cookie_update(&set_cookies) {
        let cleared = update == SessionCookieUpdate::Clear;
        apply_session_cookie_update(app_handle.clone(), update).await?;
        tracing::debug!(cleared, "freegg session cookie updated from response");
    }
    if is_local_me_path(path) && (200..300).contains(&status) {
        if let Some(username) = extract_username(&data) {
            // 只有本地确实持有会话 cookie 时才记录显示名，避免匿名响应污染状态。
            if read_stored_cookie(&app_handle).await?.is_some() {
                apply_session_username(app_handle.clone(), Some(username)).await?;
            }
        }
    }
    Ok(FreeggApiResponse {
        status: u16::try_from(status).unwrap_or(0),
        data,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn app__freegg_login(
    app_handle: AppHandle,
    input: FreeggLoginInput,
) -> Result<FreeggSessionState, AppError> {
    let body = serde_json::json!({
        "username": input.username,
        "password": input.password,
        "remember": input.remember,
    })
    .to_string();
    let url = format!("{FREEGG_API_BASE_URL}{FREEGG_LOGIN_PATH}");
    // 登录没有副作用，超时后重试也是安全的。
    let (status, data, set_cookies) = send_freegg_request(
        &app_handle,
        || {
            let mut request = ExternalWebExecuteRequest::new(&url, "POST");
            request.headers = vec![
                ("Accept".to_string(), "application/json".to_string()),
                ("Content-Type".to_string(), "application/json".to_string()),
            ];
            request.body = Some(body.clone());
            request.follow_redirects = false;
            request
        },
        true,
    )
    .await?;
    if !(200..300).contains(&status) {
        // 凭据错误由服务端用 401/400 + JSON message 表达，属于正常结果而非命令错误。
        let message = extract_server_message(&data)
            .unwrap_or_else(|| format!("Freegg API returned HTTP {status}."));
        tracing::debug!(status, "freegg login rejected");
        return Ok(FreeggSessionState {
            logged_in: false,
            username: None,
            message: Some(message),
        });
    }

    let cookie_update = local_user_cookie_update(&set_cookies);
    let stored_cookie = match &cookie_update {
        Some(SessionCookieUpdate::Store(value)) => Some(value.clone()),
        Some(SessionCookieUpdate::Clear) | None => None,
    };
    if let Some(update) = cookie_update {
        apply_session_cookie_update(app_handle.clone(), update).await?;
    }
    let Some(cookie) = stored_cookie else {
        let message = extract_server_message(&data)
            .unwrap_or_else(|| "Freegg login did not return a session cookie.".to_string());
        tracing::debug!(status, "freegg login returned no session cookie");
        return Ok(FreeggSessionState {
            logged_in: false,
            username: None,
            message: Some(message),
        });
    };

    let username = extract_username(&data);
    apply_session_username(app_handle.clone(), username.clone()).await?;
    tracing::debug!(
        status,
        cookie_len = cookie.len(),
        has_username = username.is_some(),
        "freegg login succeeded"
    );
    Ok(FreeggSessionState {
        logged_in: true,
        username,
        message: None,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn app__freegg_logout(app_handle: AppHandle) -> Result<(), AppError> {
    // 不调服务端：本地删除 cookie 即视为退出（没有可依赖的登出端点）。
    run_blocking("freegg logout", move || -> Result<(), AppError> {
        let state = app_handle.state::<AppState>();
        let runtime_host = state.runtime_host();
        runtime_host.config_remove_value(FREEGG_SESSION_COOKIE_CONFIG_KEY.to_string())?;
        runtime_host.config_remove_value(FREEGG_SESSION_USERNAME_CONFIG_KEY.to_string())?;
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn app__freegg_session_get(
    app_handle: AppHandle,
) -> Result<FreeggSessionState, AppError> {
    // 只读本地状态、不发网络请求：界面可立即渲染，会话有效性由前端另行调用 /api/local/me 校验。
    let (cookie, username) = read_session_snapshot(&app_handle).await?;
    Ok(session_state(cookie, username, None))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn freegg_ok(status: i32) -> Result<(i32, String, Vec<String>), AppError> {
        Ok((status, String::new(), Vec::new()))
    }

    #[test]
    fn gateway_statuses_are_retried_for_every_method() {
        for status in FREEGG_GATEWAY_STATUSES {
            assert!(should_retry_freegg(&freegg_ok(status), false), "{status}");
            assert!(should_retry_freegg(&freegg_ok(status), true), "{status}");
        }
    }

    #[test]
    fn network_errors_are_retried_only_for_idempotent_requests() {
        let timeout = Err(AppError::WebClient("Freegg API request timed out.".into()));
        assert!(!should_retry_freegg(&timeout, false));
        assert!(should_retry_freegg(&timeout, true));
    }

    #[test]
    fn application_responses_are_never_retried() {
        for status in [200, 400, 401, 404, 429, 500] {
            assert!(!should_retry_freegg(&freegg_ok(status), true), "{status}");
        }
    }

    #[test]
    fn path_allowlist_accepts_website_parse_and_music_paths() {
        for path in [
            "/api/bili/parse",
            "/api/live/douyin/room?input=x",
            "/api/music/state",
        ] {
            assert!(validate_request_path(path, "GET").is_ok(), "{path}");
            assert!(validate_request_path(path, "POST").is_ok(), "{path}");
        }
        assert!(validate_request_path("/api/local/me", "GET").is_ok());
        assert!(validate_request_path("/api/local/me?refresh=1", "GET").is_ok());
        assert!(validate_request_path("/api/local/me", "POST").is_err());
    }

    #[test]
    fn path_allowlist_rejects_admin_login_absolute_and_traversal_paths() {
        for path in [
            "/api/admin/x",
            "/api/local/login",
            "//evil.example/api/bili/x",
            "http://egg.freegg.top/api/bili/parse",
            "/api/bili/../admin",
            "",
        ] {
            assert!(validate_request_path(path, "GET").is_err(), "{path}");
        }
    }

    #[test]
    fn method_validation_allows_only_get_and_post() {
        assert_eq!(validate_request_method("GET").unwrap(), "GET");
        assert_eq!(validate_request_method(" post ").unwrap(), "POST");
        for method in ["PUT", "DELETE", "PATCH", "", "GETT"] {
            assert!(validate_request_method(method).is_err(), "{method}");
        }
    }

    #[test]
    fn set_cookie_parsing_extracts_refreshes_and_clears_local_user() {
        assert_eq!(
            parse_local_user_set_cookie(
                "local_user=abc123; Path=/; HttpOnly; Secure; SameSite=Lax; Domain=.freegg.top"
            ),
            Some(Some("abc123".to_string()))
        );
        assert_eq!(
            parse_local_user_set_cookie("local_user=abc=def; Path=/"),
            Some(Some("abc=def".to_string()))
        );
        assert_eq!(
            parse_local_user_set_cookie("local_user=; Path=/; HttpOnly"),
            Some(None)
        );
        assert_eq!(
            parse_local_user_set_cookie("local_user=abc123; Max-Age=0; Path=/"),
            Some(None)
        );
        assert_eq!(
            parse_local_user_set_cookie("local_user=abc123; max-age = 0"),
            Some(None)
        );
        assert_eq!(parse_local_user_set_cookie("other=xyz; Path=/"), None);
    }

    #[test]
    fn local_user_cookie_update_prefers_the_last_local_user_header() {
        let headers = vec![
            "other=xyz; Path=/".to_string(),
            "local_user=first; Path=/".to_string(),
            "local_user=second; Path=/; HttpOnly".to_string(),
        ];
        assert_eq!(
            local_user_cookie_update(&headers),
            Some(SessionCookieUpdate::Store("second".to_string()))
        );
        let cleared = vec!["local_user=; Max-Age=0".to_string()];
        assert_eq!(
            local_user_cookie_update(&cleared),
            Some(SessionCookieUpdate::Clear)
        );
        assert_eq!(local_user_cookie_update(&["other=1".to_string()]), None);
    }

    #[test]
    fn login_cookie_wins_over_the_legacy_clearing_header() {
        // 网站登录成功时回应里的真实顺序：先下发带 Domain 的新凭证，
        // 再清掉浏览器里旧版的不带 Domain 的凭证（2026-12-17 实测服务器代码）。
        let headers = vec![
            "local_user=abc123; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax; Secure; Domain=.freegg.top"
                .to_string(),
            "local_user=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure".to_string(),
        ];
        assert_eq!(
            local_user_cookie_update(&headers),
            Some(SessionCookieUpdate::Store("abc123".to_string()))
        );
    }

    #[test]
    fn username_extraction_reads_username_name_or_display_name() {
        assert_eq!(
            extract_username(r#"{"user":{"username":"alice"}}"#).as_deref(),
            Some("alice")
        );
        assert_eq!(
            extract_username(r#"{"data":{"profile":{"name":"bob"}}}"#).as_deref(),
            Some("bob")
        );
        assert_eq!(
            extract_username(r#"{"displayName":"carol"}"#).as_deref(),
            Some("carol")
        );
        assert_eq!(
            extract_username(r#"{"name":"bob","user":{"username":"alice"}}"#).as_deref(),
            Some("alice")
        );
        assert_eq!(extract_username(r#"{"success":true}"#), None);
        assert_eq!(extract_username("not json"), None);
    }

    #[test]
    fn server_message_extraction_reads_json_message_fields() {
        assert_eq!(
            extract_server_message(r#"{"success":false,"message":"密码错误"}"#).as_deref(),
            Some("密码错误")
        );
        assert_eq!(
            extract_server_message(r#"{"error":{"message":"invalid token"}}"#).as_deref(),
            Some("invalid token")
        );
        assert_eq!(extract_server_message("not json"), None);
    }
}
