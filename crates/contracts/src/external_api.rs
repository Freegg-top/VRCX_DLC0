use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use url::Url;

const STATUS_API_ORIGIN: &str = "https://status.vrchat.com";
const YOUTUBE_API_ORIGIN: &str = "https://www.googleapis.com";
const GITHUB_API_ORIGIN: &str = "https://api.github.com";
const TRANSLATION_GOOGLE_ORIGIN: &str = "https://translation.googleapis.com";
const TRANSLATION_DEEPL_FREE_ORIGIN: &str = "https://api-free.deepl.com";
const TRANSLATION_DEEPL_PRO_ORIGIN: &str = "https://api.deepl.com";
const BACKGROUND_IMAGE_EPIC_ORIGIN: &str = "https://epic.gsfc.nasa.gov";
/// 我们自己的更新目录镜像（与 GitHub Releases API 同构）。只放开这一条路径，
/// 其余 `s3.freegg.top` 地址仍然拒绝。
const UPDATE_CATALOG_MIRROR_ORIGIN: &str = "https://s3.freegg.top";
const UPDATE_CATALOG_MIRROR_PATH: &str = "/vrcx/dlc0-releases.json";
const COMMUNITY_THEME_CATALOG_ORIGIN: &str = "https://raw.githubusercontent.com";
const COMMUNITY_THEME_STATS_ORIGIN: &str = "https://theme.vrcx-0.dev";
const COMMUNITY_THEME_CATALOG_PATH_PREFIX: &str = "/Map1en/VRCX-0-Community-Themes/master/themes/";

#[derive(Debug, thiserror::Error)]
pub enum ExternalApiError {
    #[error("{0}")]
    Custom(String),
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, specta::Type)]
pub enum ExternalApiScope {
    #[serde(rename = "externalAvatarSearch")]
    AvatarSearch,
    #[serde(rename = "externalTranslation")]
    Translation,
    #[serde(rename = "externalYoutube")]
    Youtube,
    #[serde(rename = "externalVrcStatus")]
    VrcStatus,
    #[serde(rename = "externalUpdateRelease")]
    UpdateRelease,
    #[serde(rename = "externalGithubContributors")]
    GithubContributors,
    #[serde(rename = "externalImage")]
    Image,
    #[serde(rename = "externalBackgroundImage")]
    BackgroundImage,
    #[serde(rename = "externalCommunityTheme")]
    CommunityTheme,
    #[serde(rename = "externalDlcxCloud")]
    DlcxCloud,
}

impl ExternalApiScope {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::AvatarSearch => "externalAvatarSearch",
            Self::Translation => "externalTranslation",
            Self::Youtube => "externalYoutube",
            Self::VrcStatus => "externalVrcStatus",
            Self::UpdateRelease => "externalUpdateRelease",
            Self::GithubContributors => "externalGithubContributors",
            Self::Image => "externalImage",
            Self::BackgroundImage => "externalBackgroundImage",
            Self::CommunityTheme => "externalCommunityTheme",
            Self::DlcxCloud => "externalDlcxCloud",
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ExternalApiResponseClass {
    Ok,
    Auth,
    RateLimited,
    ClientError,
    ServerError,
    Unknown,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "UPPERCASE")]
pub enum ExternalHttpMethod {
    #[default]
    Get,
    Post,
}

impl ExternalHttpMethod {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
        }
    }
}

#[derive(Debug, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalApiResponsePolicy {
    pub class: ExternalApiResponseClass,
    pub endpoint_scope: ExternalApiScope,
    pub retryable: bool,
    pub rate_limited: bool,
    pub session_recovery_required: bool,
}

#[derive(Debug, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalHttpRequestInput {
    pub url: Option<String>,
    pub path: Option<String>,
    pub method: Option<ExternalHttpMethod>,
    pub params: Option<HashMap<String, Value>>,
    pub query_params: Option<HashMap<String, Value>>,
    pub headers: Option<HashMap<String, String>>,
    pub body: Option<Value>,
    pub json_body: Option<bool>,
    pub skip_empty_query_string: Option<bool>,
}

#[derive(Clone, Debug, Default)]
pub struct ExternalApiPolicy;

#[derive(Debug, Serialize, specta::Type)]
pub struct ExternalApiExecuteResponse {
    pub status: i32,
    pub data: String,
    pub raw: Value,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalApiAvatarSearchResponse {
    pub status: i32,
    pub avatars: Option<Vec<Value>>,
    pub server_blocked: bool,
}

pub struct ExternalWebExecuteRequest {
    pub url: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub response_body_limit: Option<usize>,
    pub follow_redirects: bool,
}

impl ExternalWebExecuteRequest {
    pub fn new(url: impl Into<String>, method: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            method: method.into(),
            headers: Vec::new(),
            body: None,
            response_body_limit: None,
            follow_redirects: true,
        }
    }
}

fn external_get_input(url: String, headers: HashMap<String, String>) -> ExternalHttpRequestInput {
    ExternalHttpRequestInput {
        url: Some(url),
        method: Some(ExternalHttpMethod::Get),
        headers: Some(headers),
        ..Default::default()
    }
}

pub fn avatar_search_get_input(url: &str) -> ExternalHttpRequestInput {
    external_get_input(url.to_string(), HashMap::new())
}

pub fn normalize_translation_method(value: &str) -> Result<ExternalHttpMethod, ExternalApiError> {
    let method = value.trim().to_ascii_uppercase();
    let method = if method.is_empty() {
        "GET".to_string()
    } else {
        method
    };
    match method.as_str() {
        "GET" => Ok(ExternalHttpMethod::Get),
        "POST" => Ok(ExternalHttpMethod::Post),
        _ => Err(ExternalApiError::Custom(
            "ExternalApiTranslationRequest supports only GET or POST.".into(),
        )),
    }
}

/// DLCX 云端查询的通用外网请求入参: 仅接受 GET/POST, 请求体按原始文本透传
/// (前端负责 JSON 序列化并携带 Content-Type).
pub fn dlcx_request_input(
    url: &str,
    method: &str,
    headers: HashMap<String, String>,
    body: Option<String>,
) -> Result<ExternalHttpRequestInput, ExternalApiError> {
    Ok(ExternalHttpRequestInput {
        url: Some(url.to_string()),
        method: Some(normalize_translation_method(method)?),
        headers: Some(headers),
        body: body.map(serde_json::Value::String),
        json_body: Some(false),
        ..Default::default()
    })
}

pub fn translation_request_input(
    url: &str,
    method: &str,
    headers: HashMap<String, String>,
    body: Value,
) -> Result<ExternalHttpRequestInput, ExternalApiError> {
    Ok(ExternalHttpRequestInput {
        url: Some(url.to_string()),
        method: Some(normalize_translation_method(method)?),
        headers: Some(headers),
        body: (!body.is_null()).then_some(body),
        json_body: Some(false),
        ..Default::default()
    })
}

pub fn youtube_video_metadata_get_input(
    youtube_id: &str,
    api_key: &str,
) -> ExternalHttpRequestInput {
    let mut request = ExternalHttpRequestInput {
        url: Some("https://www.googleapis.com/youtube/v3/videos".into()),
        method: Some(ExternalHttpMethod::Get),
        query_params: Some(HashMap::from([
            ("id".to_string(), Value::String(youtube_id.to_string())),
            (
                "part".to_string(),
                Value::String("snippet,contentDetails".to_string()),
            ),
            ("key".to_string(), Value::String(api_key.to_string())),
        ])),
        ..Default::default()
    };
    request.params = request.query_params.clone();
    request
}

pub fn vrc_status_json_get_input(path: &str) -> ExternalHttpRequestInput {
    external_get_input(
        format!(
            "{STATUS_API_ORIGIN}/api/v2/{}",
            path.trim_start_matches('/')
        ),
        HashMap::new(),
    )
}

pub fn github_releases_get_input(
    url: &str,
    headers: HashMap<String, String>,
) -> ExternalHttpRequestInput {
    external_get_input(url.to_string(), headers)
}

pub fn github_contributors_get_input(
    url: &str,
    headers: HashMap<String, String>,
) -> ExternalHttpRequestInput {
    external_get_input(url.to_string(), headers)
}

pub fn image_data_url_get_input(url: &str) -> ExternalHttpRequestInput {
    external_get_input(url.to_string(), HashMap::new())
}

pub fn background_image_get_input(url: &str) -> ExternalHttpRequestInput {
    external_get_input(url.to_string(), HashMap::new())
}

pub fn build_web_execute_request(
    input: ExternalHttpRequestInput,
    scope: ExternalApiScope,
) -> Result<ExternalWebExecuteRequest, ExternalApiError> {
    build_web_execute_request_with_policy(input, scope, &ExternalApiPolicy)
}

pub fn build_web_execute_request_with_policy(
    input: ExternalHttpRequestInput,
    scope: ExternalApiScope,
    policy: &ExternalApiPolicy,
) -> Result<ExternalWebExecuteRequest, ExternalApiError> {
    let method = input.method.unwrap_or_default();
    let mut request =
        ExternalWebExecuteRequest::new(build_request_url(&input, scope, policy)?, method.as_str());
    request.follow_redirects = scope != ExternalApiScope::CommunityTheme;

    let headers = sanitize_headers(input.headers.as_ref(), scope)?;
    request.headers = headers.into_iter().collect();

    if let Some(body) = request_body_text(&input, method)? {
        request.body = Some(body);
    }

    Ok(request)
}

pub fn execute_response(
    status: i32,
    data: String,
    scope: ExternalApiScope,
) -> ExternalApiExecuteResponse {
    let policy = classify_response(status, scope);
    ExternalApiExecuteResponse {
        status,
        data: data.clone(),
        raw: json!({
            "status": status,
            "data": data,
            "policy": policy,
        }),
    }
}

fn classify_response(status: i32, scope: ExternalApiScope) -> ExternalApiResponsePolicy {
    let class = match status {
        200..=399 => ExternalApiResponseClass::Ok,
        401 | 403 => ExternalApiResponseClass::Auth,
        429 => ExternalApiResponseClass::RateLimited,
        400..=499 => ExternalApiResponseClass::ClientError,
        500..=599 => ExternalApiResponseClass::ServerError,
        _ => ExternalApiResponseClass::Unknown,
    };
    ExternalApiResponsePolicy {
        class,
        endpoint_scope: scope,
        retryable: matches!(status, 408 | 409 | 425 | 429 | 500..=599),
        rate_limited: status == 429,
        session_recovery_required: false,
    }
}

fn build_request_url(
    input: &ExternalHttpRequestInput,
    scope: ExternalApiScope,
    policy: &ExternalApiPolicy,
) -> Result<String, ExternalApiError> {
    let url = input
        .url
        .as_deref()
        .or(input.path.as_deref())
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .ok_or_else(|| ExternalApiError::Custom("external API requests require url".into()))?;
    let mut url = parse_http_url(url)?;
    if !external_url_allowed(&url, scope, policy) {
        return Err(ExternalApiError::Custom(
            "external API URL is not allowed for this command".into(),
        ));
    }

    let query_params = input.query_params.as_ref().or(input.params.as_ref());
    if let Some(params) = query_params {
        append_query_params(
            &mut url,
            params,
            input.skip_empty_query_string.unwrap_or(false),
        );
    }
    Ok(url.to_string())
}

fn parse_http_url(url: &str) -> Result<Url, ExternalApiError> {
    let url = Url::parse(url)
        .map_err(|error| ExternalApiError::Custom(format!("bad API URL: {error}")))?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err(ExternalApiError::Custom(
            "unsupported API URL scheme".into(),
        ));
    }
    Ok(url)
}

fn external_url_allowed(url: &Url, scope: ExternalApiScope, policy: &ExternalApiPolicy) -> bool {
    let _ = policy;
    let origin = url_origin(url);
    match scope {
        ExternalApiScope::AvatarSearch | ExternalApiScope::Image => true,
        ExternalApiScope::Translation => {
            (origin == TRANSLATION_GOOGLE_ORIGIN
                && url.path().starts_with("/language/translate/v2"))
                || ((origin == TRANSLATION_DEEPL_FREE_ORIGIN
                    || origin == TRANSLATION_DEEPL_PRO_ORIGIN)
                    && url.path().starts_with("/v2/translate"))
        }
        ExternalApiScope::Youtube => {
            origin == YOUTUBE_API_ORIGIN && url.path().starts_with("/youtube/v3/videos")
        }
        ExternalApiScope::VrcStatus => {
            origin == STATUS_API_ORIGIN && url.path().starts_with("/api/v2/")
        }
        // 发行目录有两条合法来源：GitHub Releases API，以及我们自己的镜像目录
        // （同一套 JSON 形状）。镜像只允许「固定 URL」本身：路径全等、不带用户名/
        // 密码、不带 query/fragment（非默认端口已经由 origin 精确比较拒绝）；
        // 清单与安装包走 `host_desktop::updater_policy` 的更新器白名单。
        ExternalApiScope::UpdateRelease => {
            (origin == GITHUB_API_ORIGIN
                && url.path().starts_with("/repos/")
                && url.path().ends_with("/releases"))
                || (origin == UPDATE_CATALOG_MIRROR_ORIGIN
                    && url.path() == UPDATE_CATALOG_MIRROR_PATH
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.query().is_none()
                    && url.fragment().is_none())
        }
        ExternalApiScope::GithubContributors => {
            origin == GITHUB_API_ORIGIN
                && url.path().starts_with("/repos/")
                && url.path().ends_with("/contributors")
        }
        ExternalApiScope::BackgroundImage => {
            origin == BACKGROUND_IMAGE_EPIC_ORIGIN && url.path().starts_with("/api/natural")
        }
        ExternalApiScope::CommunityTheme => {
            (origin == COMMUNITY_THEME_CATALOG_ORIGIN
                && url.path().starts_with(COMMUNITY_THEME_CATALOG_PATH_PREFIX))
                || (origin == COMMUNITY_THEME_STATS_ORIGIN
                    && (url.path() == "/v1/themes/stats"
                        || (url.path().starts_with("/v1/themes/")
                            && url.path().ends_with("/install"))))
        }
        // DLCX 云端服务的 API 根地址允许用户在设置里覆盖, 无法静态列出域名;
        // 与头像搜索站同属「用户自选外部服务」, 收紧为仅允许 https。
        ExternalApiScope::DlcxCloud => url.scheme() == "https",
    }
}

pub fn request_origin(value: &str) -> Option<String> {
    Url::parse(value)
        .ok()
        .and_then(|url| normalize_url_origin(&url))
}

fn normalize_url_origin(url: &Url) -> Option<String> {
    if url.scheme() != "https" && url.scheme() != "http" {
        return None;
    }
    Some(url_origin(url))
}

fn url_origin(url: &Url) -> String {
    url.origin().unicode_serialization()
}

fn sanitize_headers(
    headers: Option<&HashMap<String, String>>,
    scope: ExternalApiScope,
) -> Result<HashMap<String, String>, ExternalApiError> {
    let Some(headers) = headers else {
        return Ok(HashMap::new());
    };
    let mut sanitized = HashMap::new();
    for (name, value) in headers {
        let normalized = name.trim().to_ascii_lowercase();
        if matches!(
            normalized.as_str(),
            "host"
                | "cookie"
                | "proxy-authorization"
                | "connection"
                | "content-length"
                | "transfer-encoding"
        ) {
            return Err(ExternalApiError::Custom(format!(
                "external API header is not allowed: {name}"
            )));
        }
        if normalized == "authorization"
            && !matches!(
                scope,
                ExternalApiScope::Translation | ExternalApiScope::DlcxCloud
            )
        {
            return Err(ExternalApiError::Custom(format!(
                "external API header is not allowed: {name}"
            )));
        }
        if normalized == "authorization"
            && scope == ExternalApiScope::Translation
            && !valid_translation_authorization(value)
        {
            return Err(ExternalApiError::Custom(
                "translation authorization must use Bearer or DeepL-Auth-Key syntax.".into(),
            ));
        }
        if normalized == "authorization"
            && scope == ExternalApiScope::DlcxCloud
            && !valid_bearer_authorization(value)
        {
            return Err(ExternalApiError::Custom(
                "DLCX authorization must use Bearer license key syntax.".into(),
            ));
        }
        if name.chars().any(|ch| ch.is_control())
            || value.chars().any(|ch| matches!(ch, '\r' | '\n'))
        {
            return Err(ExternalApiError::Custom(format!(
                "external API header contains invalid characters: {name}"
            )));
        }
        if !name.trim().is_empty() {
            sanitized.insert(name.trim().to_string(), value.to_string());
        }
    }
    Ok(sanitized)
}

fn valid_translation_authorization(value: &str) -> bool {
    let normalized = value.trim_start().to_ascii_lowercase();
    normalized.starts_with("bearer ") || normalized.starts_with("deepl-auth-key ")
}

fn valid_bearer_authorization(value: &str) -> bool {
    value
        .trim_start()
        .to_ascii_lowercase()
        .starts_with("bearer ")
}

fn request_body_text(
    input: &ExternalHttpRequestInput,
    method: ExternalHttpMethod,
) -> Result<Option<String>, ExternalApiError> {
    if method == ExternalHttpMethod::Get {
        return Ok(None);
    }

    let json_body = input.json_body.unwrap_or(true);
    if !json_body {
        return Ok(input.body.as_ref().and_then(|value| {
            value
                .as_str()
                .map(ToString::to_string)
                .or_else(|| (!value.is_null()).then(|| value.to_string()))
        }));
    }

    let body = input.body.as_ref().unwrap_or(&Value::Null);
    serde_json::to_string(&normalize_json_body(body))
        .map(Some)
        .map_err(|error| ExternalApiError::Custom(format!("serialize API body: {error}")))
}

fn normalize_json_body(value: &Value) -> Value {
    if value.is_object() {
        value.clone()
    } else {
        json!({})
    }
}

fn append_query_params(url: &mut Url, params: &HashMap<String, Value>, skip_empty_string: bool) {
    for (key, value) in params {
        if let Value::Array(values) = value {
            for item in values {
                for text in value_as_query_strings(item, skip_empty_string) {
                    url.query_pairs_mut().append_pair(key, &text);
                }
            }
            continue;
        }

        let values = value_as_query_strings(value, skip_empty_string);
        if values.len() == 1 {
            url.query_pairs_mut().append_pair(key, &values[0]);
        }
    }
}

fn value_as_query_strings(value: &Value, skip_empty_string: bool) -> Vec<String> {
    match value {
        Value::Null => Vec::new(),
        Value::String(value) => {
            if skip_empty_string && value.is_empty() {
                Vec::new()
            } else {
                vec![value.to_string()]
            }
        }
        Value::Bool(value) => vec![value.to_string()],
        Value::Number(value) => vec![value.to_string()],
        other => vec![other.to_string()],
    }
}

#[cfg(test)]
mod tests;
