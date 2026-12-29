use std::collections::HashMap;
use std::io::Cursor;
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use cookie_store::{CookieStore, RawCookie};
use reqwest::header::{HeaderName, HeaderValue, CONTENT_TYPE, REFERER, USER_AGENT};
use reqwest::multipart::{Form, Part};
use reqwest::redirect::Policy;
use reqwest::{Client, Method, Proxy};
use vrcx_0_core::vrchat_endpoints::{
    demo_endpoint_override_host, VRCHAT_CLOUD_ROOT_HOST, VRCHAT_SITE_HOST,
};
use vrcx_0_core::{image_sniff::sniff_image_mime, proxy::with_remote_dns};

pub type Result<T> = std::result::Result<T, WebClientError>;
pub(crate) const BASE_USER_AGENT: &str = "VRCX_DLC0";
const EXTERNAL_USER_AGENT: &str = "VRCX_DLC0/2.0.0";

#[derive(Debug, thiserror::Error)]
pub enum WebClientError {
    #[error("{0}")]
    Custom(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

impl vrcx_0_contracts::ApplicationErrorSource for WebClientError {
    fn into_application_error(self) -> vrcx_0_contracts::ApplicationErrorPayload {
        use vrcx_0_contracts::ApplicationErrorPayload;

        match self {
            Self::Custom(message) => ApplicationErrorPayload::WebClient(message),
            Self::Io(error) => ApplicationErrorPayload::Io(error),
        }
    }
}

use crate::cookies::{CookieEntry, CookieJar};
use WebClientError as Error;

pub use crate::cookies::{
    deserialize_cookie_store, deserialize_legacy_cookie_entries, serialize_cookie_store,
};
pub use vrcx_0_contracts::{WebExecuteRequest, WebMultipartPart, WebUploadMode};

pub(crate) fn build_vrcx_user_agent(app_version: &str) -> String {
    let app_version = app_version.trim();
    if app_version.is_empty() {
        BASE_USER_AGENT.into()
    } else {
        format!("{BASE_USER_AGENT}/{app_version}")
    }
}

#[derive(Clone, Debug)]
pub struct AuthCookieState {
    pub domain: String,
    pub expired: bool,
}

#[derive(Clone, Debug)]
pub struct AuthCookieSummary {
    pub total_cookie_count: usize,
    pub auth_cookies: Vec<AuthCookieState>,
}

pub fn validate_vrchat_cookies_b64(b64: &str) -> Result<()> {
    const MAX_COOKIE_STORE_BYTES: usize = 1024 * 1024;

    let value = b64.trim();
    if value.is_empty() {
        return Ok(());
    }

    let bytes = B64
        .decode(value)
        .map_err(|error| Error::Custom(format!("bad cookie payload: {error}")))?;
    if bytes.len() > MAX_COOKIE_STORE_BYTES {
        return Err(Error::Custom("cookie payload is too large".into()));
    }

    if let Ok(entries) = serde_json::from_slice::<Vec<CookieEntry>>(&bytes) {
        return validate_legacy_cookie_entries(&entries);
    }

    let store = load_cookie_store(&bytes)?;
    validate_cookie_store_domains(&store)
}

fn load_cookie_store(bytes: &[u8]) -> Result<CookieStore> {
    #[allow(deprecated)]
    CookieStore::load_json_all(Cursor::new(bytes))
        .map_err(|error| Error::Custom(format!("bad cookie store JSON: {error}")))
}

fn validate_cookie_store_domains(store: &CookieStore) -> Result<()> {
    let mut saw_domain = false;
    for domain in store.iter_any().filter_map(|cookie| cookie.domain.as_cow()) {
        saw_domain = true;
        if !is_vrchat_cookie_domain(&domain) {
            return Err(Error::Custom(format!(
                "cookie domain is not allowed: {domain}"
            )));
        }
    }

    if !saw_domain {
        return Err(Error::Custom(
            "cookie payload does not contain any cookie domains".into(),
        ));
    }

    Ok(())
}

fn validate_legacy_cookie_entries(entries: &[CookieEntry]) -> Result<()> {
    if entries.is_empty() {
        return Err(Error::Custom(
            "cookie payload does not contain any cookie domains".into(),
        ));
    }
    for entry in entries {
        legacy_cookie_url(entry)?;
        legacy_raw_cookie(entry)?;
    }
    Ok(())
}

fn legacy_cookie_url(entry: &CookieEntry) -> Result<reqwest::Url> {
    if !is_vrchat_cookie_domain(&entry.domain) {
        return Err(Error::Custom(format!(
            "cookie domain is not allowed: {}",
            entry.domain
        )));
    }
    if entry.path.is_empty()
        || !entry.path.starts_with('/')
        || entry.path.chars().any(|ch| ch.is_control() || ch == ';')
    {
        return Err(Error::Custom("cookie path is not allowed".into()));
    }
    let domain = entry.domain.trim().trim_start_matches('.');
    format!("https://{}{}", domain, entry.path)
        .parse::<reqwest::Url>()
        .map_err(|error| Error::Custom(format!("bad cookie URL: {error}")))
}

fn legacy_raw_cookie(entry: &CookieEntry) -> Result<RawCookie<'static>> {
    if entry.name.is_empty()
        || entry
            .name
            .chars()
            .any(|ch| ch.is_control() || matches!(ch, '=' | ';'))
        || entry.value.chars().any(|ch| ch.is_control() || ch == ';')
    {
        return Err(Error::Custom(
            "legacy cookie name or value is not allowed".into(),
        ));
    }
    let cookie_str = format!(
        "{}={}; Domain={}; Path={}",
        entry.name, entry.value, entry.domain, entry.path
    );
    RawCookie::parse(cookie_str)
        .map(|cookie| cookie.into_owned())
        .map_err(|error| Error::Custom(format!("bad legacy cookie entry: {error}")))
}

fn is_vrchat_cookie_domain(domain: &str) -> bool {
    let domain = domain
        .trim()
        .trim_start_matches('.')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    is_domain_or_subdomain(&domain, VRCHAT_SITE_HOST)
        || is_domain_or_subdomain(&domain, VRCHAT_CLOUD_ROOT_HOST)
        // 仅调试版演示覆盖：环境变量指定的主机可保存 / 恢复 cookie（release 恒为 None）。
        || demo_endpoint_override_host().is_some_and(|host| host == domain)
}

fn is_domain_or_subdomain(domain: &str, root: &str) -> bool {
    domain == root
        || domain
            .strip_suffix(root)
            .is_some_and(|prefix| prefix.ends_with('.'))
}

pub struct WebClient {
    client: Client,
    jar: Arc<CookieJar>,
    proxy_url: Option<String>,
    user_agent: String,
}

/// HTTP 出口的代理策略：应用内显式配置优先，未配置则跟随操作系统代理。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ProxyPolicy<'a> {
    /// 跟随系统代理（Windows 读注册表 Internet Settings\ProxyEnable/ProxyServer）。
    System,
    /// 用户在应用内显式配置的代理地址。
    Explicit(&'a str),
}

/// 把 `Option<&str>` 形式的代理配置翻译成出口策略。
///
/// 抽成纯函数是为了让「None 跟系统代理、Some 用显式代理」这条规则能被单测
/// 直接断言：reqwest 的 builder 内部状态不可观察，策略决定只能在这里兜住。
///
/// 注意 `Some("")` 仍归为显式代理——`load_proxy_url` 不会产出空串，但若真出现，
/// 旧行为是 build 时报 `bad proxy`，不能悄悄退化成跟随系统代理。
pub(crate) fn proxy_policy(proxy_url: Option<&str>) -> ProxyPolicy<'_> {
    match proxy_url {
        Some(url) => ProxyPolicy::Explicit(url),
        None => ProxyPolicy::System,
    }
}

fn build_http_client(
    jar: Arc<CookieJar>,
    proxy_url: Option<&str>,
    user_agent: &str,
) -> Result<Client> {
    build_http_client_with_redirects(jar, proxy_url, user_agent, true)
}

fn build_http_client_with_redirects(
    jar: Arc<CookieJar>,
    proxy_url: Option<&str>,
    user_agent: &str,
    follow_redirects: bool,
) -> Result<Client> {
    let mut builder = Client::builder()
        .cookie_provider(jar)
        .user_agent(user_agent)
        .gzip(true)
        .brotli(true)
        .deflate(true)
        .pool_max_idle_per_host(10)
        .pool_idle_timeout(std::time::Duration::from_secs(300))
        .tcp_keepalive(std::time::Duration::from_secs(60))
        .connect_timeout(std::time::Duration::from_secs(10))
        .read_timeout(std::time::Duration::from_secs(30));
    if !follow_redirects {
        builder = builder.redirect(Policy::none());
    }

    match proxy_policy(proxy_url) {
        // 用户没有配置应用内代理时跟随系统代理，对齐老 VRCX 的
        // WebRequest.DefaultWebProxy：UU 等加速器改的就是 Windows Internet
        // Settings 注册表。reqwest 0.13 的 `system-proxy` feature 默认开启且
        // `auto_sys_proxy` 默认为 true，只要不调用 `.proxy()` / `.no_proxy()`
        // 关闭它，build() 时就会挂上系统代理 matcher（含 ProxyOverride 排除规则）。
        // 因此这里刻意什么都不做，不要在此处加 `.no_proxy()`。
        ProxyPolicy::System => {}
        // 显式代理沿用旧行为：先关掉系统代理再挂显式代理，避免两套代理叠加
        // （例如用户配了 socks5 而系统代理指向另一个 http 代理）。
        ProxyPolicy::Explicit(url) => {
            builder = builder.no_proxy().proxy(
                Proxy::all(with_remote_dns(url).as_ref())
                    .map_err(|e| Error::Custom(format!("bad proxy: {e}")))?,
            );
        }
    }

    builder
        .build()
        .map_err(|e| Error::Custom(format!("http client: {}", error_with_causes(&e))))
}

fn error_with_causes(error: &dyn std::error::Error) -> String {
    let mut message = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        message.push_str(&format!(": {cause}"));
        source = cause.source();
    }
    message
}

fn normalize_execute_result(result: Result<(i32, String)>) -> Result<(i32, String)> {
    match result {
        Ok(pair) => Ok(pair),
        Err(error) => Ok((-1, error.to_string())),
    }
}

fn normalize_execute_result_with_retry_after(
    result: Result<(i32, String, Option<u64>)>,
) -> Result<(i32, String, Option<u64>)> {
    match result {
        Ok(values) => Ok(values),
        Err(error) => Ok((-1, error.to_string(), None)),
    }
}

fn normalize_execute_result_with_set_cookies(
    result: Result<(i32, String, Vec<String>)>,
) -> Result<(i32, String, Vec<String>)> {
    match result {
        Ok(values) => Ok(values),
        Err(error) => Ok((-1, error.to_string(), Vec::new())),
    }
}

fn response_body_from_bytes(status: i32, content_type: &str, bytes: &[u8]) -> (i32, String) {
    if content_type.starts_with("image/") {
        return (
            status,
            format!("data:{content_type};base64,{}", B64.encode(bytes)),
        );
    }
    if content_type == "application/octet-stream" {
        if let Some(image_mime) = sniff_image_mime(bytes) {
            return (
                status,
                format!("data:{image_mime};base64,{}", B64.encode(bytes)),
            );
        }
    }
    (status, String::from_utf8_lossy(bytes).into_owned())
}

async fn execute_request(
    client: &Client,
    request: reqwest::Request,
    response_body_limit: Option<usize>,
) -> Result<(i32, String)> {
    let (status, body, _retry_after) =
        execute_request_with_retry_after(client, request, response_body_limit).await?;
    Ok((status, body))
}

/// 收集响应里的所有 `Set-Cookie` 头值（一个响应可能下发多条 cookie）。
fn set_cookie_values(headers: &reqwest::header::HeaderMap) -> Vec<String> {
    headers
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok().map(ToOwned::to_owned))
        .collect()
}

/// 从响应头读取 `Retry-After`（秒）。
///
/// VRChat 的限流响应给的是整数秒；HTTP-date 形式（RFC7231 允许）这里不解码，
/// 调用方会退回到保守的默认退避时间。
fn retry_after_seconds(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    let value = headers
        .get(reqwest::header::RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim();
    value.parse::<u64>().ok()
}

/// 与 `execute_request` 相同，但把 `Retry-After`（秒）一并带回给调用方，
/// 供 429 全局退避使用。
/// reqwest 的 `Display` 只有「error sending request for url (…)」，真正的死因
/// （DNS 解析失败 / 连接被拒 / 证书校验不过 / 超时）在 `source` 链里。这里把整条链
/// 拼出来，并带上粗分类（timeout / connect / body / decode / request）。
///
/// 2026-12-14 真机实测：手机上登录失败只显示一句「error sending request for url
/// (https://api.vrchat.cloud/api/1/config)」，无从判断是网络、代理还是证书——
/// 带上死因之后才能对症处理。
fn transport_error_detail(error: &reqwest::Error) -> String {
    let kind = if error.is_timeout() {
        Some("timeout")
    } else if error.is_connect() {
        Some("connect")
    } else if error.is_body() {
        Some("body")
    } else if error.is_decode() {
        Some("decode")
    } else if error.is_request() {
        Some("request")
    } else {
        None
    };
    let mut chain = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(cause) = source {
        let message = cause.to_string();
        if !message.is_empty() && !chain.contains(&message) {
            chain.push_str(": ");
            chain.push_str(&message);
        }
        source = cause.source();
    }
    match kind {
        Some(kind) => format!("{kind}: {chain}"),
        None => chain,
    }
}

async fn execute_request_with_retry_after(
    client: &Client,
    request: reqwest::Request,
    response_body_limit: Option<usize>,
) -> Result<(i32, String, Option<u64>)> {
    let (status, body, retry_after, _set_cookies) =
        execute_request_with_headers(client, request, response_body_limit).await?;
    Ok((status, body, retry_after))
}

async fn execute_request_with_headers(
    client: &Client,
    request: reqwest::Request,
    response_body_limit: Option<usize>,
) -> Result<(i32, String, Option<u64>, Vec<String>)> {
    let mut response = client
        .execute(request)
        .await
        .map_err(|e| Error::Custom(transport_error_detail(&e)))?;
    let status = response.status().as_u16() as i32;
    let retry_after = retry_after_seconds(response.headers());
    let set_cookies = set_cookie_values(response.headers());
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();

    if let Some(max_bytes) = response_body_limit {
        if response
            .content_length()
            .is_some_and(|content_length| content_length > max_bytes as u64)
        {
            return Err(Error::Custom(format!(
                "HTTP response body exceeds the {max_bytes} byte limit"
            )));
        }
        let mut bytes = Vec::with_capacity(
            response
                .content_length()
                .unwrap_or_default()
                .min(max_bytes as u64) as usize,
        );
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| Error::Custom(error.to_string()))?
        {
            if bytes.len().saturating_add(chunk.len()) > max_bytes {
                return Err(Error::Custom(format!(
                    "HTTP response body exceeds the {max_bytes} byte limit"
                )));
            }
            bytes.extend_from_slice(&chunk);
        }
        let (status, body) = response_body_from_bytes(status, &content_type, &bytes);
        return Ok((status, body, retry_after, set_cookies));
    }

    if content_type.starts_with("image/") || content_type == "application/octet-stream" {
        let bytes = response
            .bytes()
            .await
            .map_err(|e| Error::Custom(transport_error_detail(&e)))?;
        let (status, body) = response_body_from_bytes(status, &content_type, &bytes);
        Ok((status, body, retry_after, set_cookies))
    } else {
        let body = response
            .text()
            .await
            .map_err(|e| Error::Custom(transport_error_detail(&e)))?;
        Ok((status, body, retry_after, set_cookies))
    }
}

impl WebClient {
    pub fn new(
        proxy_url: Option<String>,
        cookies_b64: Option<&str>,
        app_version: &str,
    ) -> Result<Self> {
        let cookie_store = CookieStore::default();
        let jar = Arc::new(CookieJar::new(cookie_store));
        let user_agent = build_vrcx_user_agent(app_version);
        let client = build_http_client(jar.clone(), proxy_url.as_deref(), &user_agent)?;

        let wc = Self {
            client,
            jar,
            proxy_url,
            user_agent,
        };

        if let Some(cookies_b64) = cookies_b64 {
            let _ = wc.restore_cookies(cookies_b64);
            wc.jar.clear_dirty();
        }

        Ok(wc)
    }

    fn restore_cookies(&self, b64: &str) -> Result<bool> {
        if let Some(new_store) = crate::cookies::deserialize_cookie_store(b64) {
            self.jar.update(|store_mut| *store_mut = new_store);
            return Ok(true);
        }
        if let Some(entries) = crate::cookies::deserialize_legacy_cookie_entries(b64) {
            self.apply_cookie_entries(&entries)?;
            return Ok(true);
        }
        Ok(false)
    }

    fn cookies_snapshot_b64(&self) -> Option<String> {
        self.jar.read_with(crate::cookies::serialize_cookie_store)
    }

    fn apply_cookie_entries(&self, entries: &[CookieEntry]) -> Result<()> {
        self.jar.update(|store| {
            for e in entries {
                let url = legacy_cookie_url(e)?;
                let cookie = legacy_raw_cookie(e)?;
                store
                    .insert_raw(&cookie, &url)
                    .map_err(|error| Error::Custom(format!("insert legacy cookie: {error}")))?;
            }
            Ok(())
        })
    }

    pub fn cookie_jar(&self) -> Arc<CookieJar> {
        self.jar.clone()
    }

    pub fn proxy_url(&self) -> Option<&str> {
        self.proxy_url.as_deref()
    }

    pub fn clear_cookies(&self) {
        self.jar.update(|store| store.clear());
    }

    pub fn clear_auth_cookies(&self) {
        self.jar.update(|store| {
            let targets: Vec<(String, String)> = store
                .iter_any()
                .filter(|cookie| cookie.name() == "auth")
                .map(|cookie| (String::from(&cookie.domain), String::from(&cookie.path)))
                .collect();
            for (domain, path) in &targets {
                store.remove(domain, path, "auth");
            }
        });
    }

    pub fn auth_cookie_summary(&self) -> AuthCookieSummary {
        self.jar.read_with(|store| {
            let total_cookie_count = store.iter_any().count();
            let auth_cookies = store
                .iter_any()
                .filter(|cookie| cookie.name() == "auth")
                .map(|cookie| AuthCookieState {
                    domain: String::from(&cookie.domain),
                    expired: cookie.is_expired(),
                })
                .collect();
            AuthCookieSummary {
                total_cookie_count,
                auth_cookies,
            }
        })
    }

    pub fn auth_cookie_value(&self) -> Option<String> {
        self.jar.read_with(|store| {
            store
                .iter_any()
                .filter(|cookie| cookie.name() == "auth" && !cookie.is_expired())
                .map(|cookie| cookie.value().to_string())
                .next()
        })
    }

    pub fn get_cookies(&self) -> String {
        self.cookies_snapshot_b64().unwrap_or_default()
    }

    pub fn set_cookies(&self, b64: &str) -> Result<()> {
        if b64.trim().is_empty() {
            return Ok(());
        }
        validate_vrchat_cookies_b64(b64)?;
        if self.restore_cookies(b64)? {
            Ok(())
        } else {
            Err(Error::Custom("cookie payload could not be restored".into()))
        }
    }

    pub async fn execute(&self, request: WebExecuteRequest) -> Result<(i32, String)> {
        let result = self.do_execute(request).await;

        normalize_execute_result_with_retry_after(result).map(|(status, body, _)| (status, body))
    }

    /// 执行请求并带回 `Retry-After`（秒），429 全局退避依赖它。
    pub async fn execute_with_retry_after(
        &self,
        request: WebExecuteRequest,
    ) -> Result<(i32, String, Option<u64>)> {
        let result = self.do_execute(request).await;

        normalize_execute_result_with_retry_after(result)
    }

    pub async fn execute_external(
        &self,
        request: WebExecuteRequest,
        follow_redirects: bool,
    ) -> Result<(i32, String)> {
        let result = self.do_execute_external(request, follow_redirects).await;

        normalize_execute_result(result)
    }

    /// 与 `execute_external` 相同，但把响应头里的 `Set-Cookie` 一并带回。
    ///
    /// 第三方网站 API 的登录会话靠它刷新；在隔离客户端上调用可避免
    /// 这些 cookie 混进 VRChat 共享 cookie jar。
    pub async fn execute_external_with_set_cookies(
        &self,
        request: WebExecuteRequest,
        follow_redirects: bool,
    ) -> Result<(i32, String, Vec<String>)> {
        let result = self
            .do_execute_external_with_set_cookies(request, follow_redirects)
            .await;

        normalize_execute_result_with_set_cookies(result)
    }

    async fn do_execute_external(
        &self,
        request: WebExecuteRequest,
        follow_redirects: bool,
    ) -> Result<(i32, String)> {
        let (status, body, _set_cookies) = self
            .do_execute_external_with_set_cookies(request, follow_redirects)
            .await?;
        Ok((status, body))
    }

    async fn do_execute_external_with_set_cookies(
        &self,
        mut request: WebExecuteRequest,
        follow_redirects: bool,
    ) -> Result<(i32, String, Vec<String>)> {
        if !matches!(&request.upload, WebUploadMode::None) {
            return Err(Error::Custom(
                "external HTTP execution does not support uploads".into(),
            ));
        }
        let fresh_client;
        let client = if follow_redirects {
            &self.client
        } else {
            fresh_client = build_http_client_with_redirects(
                Arc::clone(&self.jar),
                self.proxy_url.as_deref(),
                &self.user_agent,
                false,
            )?;
            &fresh_client
        };
        let response_body_limit = request.response_body_limit;
        let mut http_request = self.build_standard_request_with(client, &mut request)?;
        http_request
            .headers_mut()
            .insert(USER_AGENT, HeaderValue::from_static(EXTERNAL_USER_AGENT));
        let (status, body, _retry_after, set_cookies) =
            execute_request_with_headers(client, http_request, response_body_limit).await?;
        Ok((status, body, set_cookies))
    }

    pub async fn execute_fresh_standard(
        &self,
        request: WebExecuteRequest,
    ) -> Result<(i32, String)> {
        let result = self.do_execute_fresh_standard(request).await;

        normalize_execute_result(result)
    }

    async fn do_execute_fresh_standard(
        &self,
        mut request: WebExecuteRequest,
    ) -> Result<(i32, String)> {
        if !matches!(&request.upload, WebUploadMode::None) {
            return Err(Error::Custom(
                "fresh HTTP client execution does not support uploads".into(),
            ));
        }
        let client = build_http_client(
            Arc::clone(&self.jar),
            self.proxy_url.as_deref(),
            &self.user_agent,
        )?;
        let response_body_limit = request.response_body_limit;
        let request = self.build_standard_request_with(&client, &mut request)?;
        execute_request(&client, request, response_body_limit).await
    }

    async fn do_execute(
        &self,
        mut request: WebExecuteRequest,
    ) -> Result<(i32, String, Option<u64>)> {
        let response_body_limit = request.response_body_limit;
        let upload = std::mem::take(&mut request.upload);
        let request = match upload {
            WebUploadMode::None => self.build_standard_request(&mut request)?,
            WebUploadMode::FilePut {
                file_data,
                file_mime,
                file_md5,
            } => {
                self.build_file_put_request(&request, file_data, &file_mime, file_md5.as_deref())?
            }
            WebUploadMode::LegacyImage {
                image_data,
                post_data,
            } => {
                self.build_legacy_image_upload_request(&request, &image_data, post_data.as_deref())?
            }
            WebUploadMode::Image {
                image_data,
                post_data,
            } => self.build_image_upload_request(&request, &image_data, post_data.as_deref())?,
            WebUploadMode::PrintImage {
                image_data,
                post_data,
            } => {
                self.build_print_image_upload_request(&request, &image_data, post_data.as_deref())?
            }
            WebUploadMode::Multipart { parts } => self.build_multipart_request(&request, parts)?,
        };

        execute_request_with_retry_after(&self.client, request, response_body_limit).await
    }

    fn build_standard_request(&self, request: &mut WebExecuteRequest) -> Result<reqwest::Request> {
        self.build_standard_request_with(&self.client, request)
    }

    fn build_standard_request_with(
        &self,
        client: &Client,
        request: &mut WebExecuteRequest,
    ) -> Result<reqwest::Request> {
        let method = Method::from_bytes(request.method.as_bytes())
            .map_err(|e| Error::Custom(format!("bad method: {e}")))?;

        let mut builder = client.request(method.clone(), &request.url);

        let mut content_type_override: Option<String> = None;
        for (key, val_str) in &request.headers {
            if key.eq_ignore_ascii_case("content-type") {
                content_type_override = Some(val_str.to_string());
                continue;
            }
            if key.eq_ignore_ascii_case("user-agent") {
                continue;
            }
            if key.eq_ignore_ascii_case("referer") {
                builder = builder.header(REFERER, val_str);
            } else if let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(key.as_bytes()),
                HeaderValue::from_str(val_str),
            ) {
                builder = builder.header(name, value);
            }
        }

        if method != Method::GET {
            if let Some(body) = request.body.take() {
                let ct = content_type_override
                    .as_deref()
                    .unwrap_or("application/json; charset=utf-8");
                builder = builder.header(CONTENT_TYPE, ct).body(body);
            }
        }

        builder
            .build()
            .map_err(|e| Error::Custom(format!("build request: {e}")))
    }

    fn build_file_put_request(
        &self,
        request: &WebExecuteRequest,
        file_data: Vec<u8>,
        file_mime: &str,
        file_md5: Option<&str>,
    ) -> Result<reqwest::Request> {
        let mut builder = self
            .client
            .put(&request.url)
            .header(CONTENT_TYPE, file_mime)
            .body(file_data);

        if let Some(md5) = file_md5 {
            let md5_bytes = B64
                .decode(md5)
                .map_err(|e| Error::Custom(format!("bad file MD5 base64: {e}")))?;
            builder = builder.header("Content-MD5", B64.encode(&md5_bytes));
        }

        for (key, val_str) in &request.headers {
            if key.eq_ignore_ascii_case("content-type") {
                continue;
            }
            if key.eq_ignore_ascii_case("user-agent") {
                continue;
            }
            if let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(key.as_bytes()),
                HeaderValue::from_str(val_str),
            ) {
                builder = builder.header(name, value);
            }
        }

        builder
            .build()
            .map_err(|e| Error::Custom(format!("build PUT: {e}")))
    }

    fn build_legacy_image_upload_request(
        &self,
        request: &WebExecuteRequest,
        image_data: &str,
        post_data: Option<&str>,
    ) -> Result<reqwest::Request> {
        let image_bytes = B64
            .decode(image_data)
            .map_err(|e| Error::Custom(format!("bad imageData base64: {e}")))?;

        let mut form = Form::new().part(
            "image",
            Part::bytes(image_bytes)
                .file_name("image.png")
                .mime_str("image/png")
                .map_err(|e| Error::Custom(format!("image mime: {e}")))?,
        );

        if let Some(post_data) = post_data {
            form = form.text("data", post_data.to_string());
        }

        self.client
            .post(&request.url)
            .multipart(form)
            .build()
            .map_err(|e| Error::Custom(format!("build legacy upload: {e}")))
    }

    fn build_multipart_request(
        &self,
        request: &WebExecuteRequest,
        parts: Vec<WebMultipartPart>,
    ) -> Result<reqwest::Request> {
        let mut form = Form::new();
        for part in parts {
            let mut body = Part::bytes(part.data)
                .mime_str(&part.mime)
                .map_err(|e| Error::Custom(format!("multipart mime: {e}")))?;
            if let Some(file_name) = part.file_name {
                body = body.file_name(file_name);
            }
            form = form.part(part.name, body);
        }
        self.client
            .post(&request.url)
            .multipart(form)
            .build()
            .map_err(|e| Error::Custom(format!("build multipart upload: {e}")))
    }

    fn build_image_upload_request(
        &self,
        request: &WebExecuteRequest,
        image_data: &str,
        post_data: Option<&str>,
    ) -> Result<reqwest::Request> {
        let image_bytes = B64
            .decode(image_data)
            .map_err(|e| Error::Custom(format!("bad imageData base64: {e}")))?;

        let mut form = Form::new().part(
            "file",
            Part::bytes(image_bytes)
                .file_name("blob")
                .mime_str("image/png")
                .map_err(|e| Error::Custom(format!("image mime: {e}")))?,
        );

        if let Some(post_data) = post_data {
            let json =
                serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(post_data)
                    .map_err(|e| Error::Custom(format!("bad postData: {e}")))?;
            for (key, value) in json {
                let text = match value {
                    serde_json::Value::String(s) => s,
                    other => other.to_string(),
                };
                form = form.text(key, text);
            }
        }

        self.client
            .post(&request.url)
            .multipart(form)
            .build()
            .map_err(|e| Error::Custom(format!("build image upload: {e}")))
    }

    fn build_print_image_upload_request(
        &self,
        request: &WebExecuteRequest,
        image_data: &str,
        post_data: Option<&str>,
    ) -> Result<reqwest::Request> {
        let image_bytes = B64
            .decode(image_data)
            .map_err(|e| Error::Custom(format!("bad imageData base64: {e}")))?;
        let mut form = Form::new().part(
            "image",
            Part::bytes(image_bytes)
                .file_name("image")
                .mime_str("image/png")
                .map_err(|e| Error::Custom(format!("print image mime: {e}")))?,
        );

        if let Some(post_data) = post_data {
            let json = serde_json::from_str::<HashMap<String, String>>(post_data)
                .map_err(|e| Error::Custom(format!("bad postData: {e}")))?;
            for (key, value) in json {
                form = form.text(key, value);
            }
        }

        self.client
            .post(&request.url)
            .multipart(form)
            .build()
            .map_err(|e| Error::Custom(format!("build print upload: {e}")))
    }
}

#[cfg(test)]
mod tests;
