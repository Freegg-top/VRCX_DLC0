use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use vrcx_0_contracts::external_api::{
    self, ExternalApiExecuteResponse, ExternalApiScope, ExternalHttpRequestInput,
    ExternalWebExecuteRequest,
};
use vrcx_0_contracts::vrchat_api::{vrchat_response, VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_contracts::{
    RealtimeConnectionOptions as ApplicationRealtimeConnectionOptions, WebExecuteRequest,
    WebUploadMode,
};
use vrcx_0_persistence::cookies;
use vrcx_0_persistence::storage::StorageService;
use vrcx_0_persistence::DatabaseService;
use vrcx_0_vrchat_client::image_fetcher::ImageFetcher;
use vrcx_0_vrchat_client::realtime::RealtimeConnectionOptions;
use vrcx_0_vrchat_client::web_client as transport;
use vrcx_0_vrchat_protocol::http_api::{self, normalize_vrchat_api_endpoint};

use crate::Result;

fn vrchat_config_request_endpoint(input: &VrchatRequest, scope: VrchatScope) -> Option<String> {
    if scope != VrchatScope::Vrchat
        || input.path.as_deref() != Some("config")
        || input
            .query_params
            .as_ref()
            .is_some_and(|params| !params.is_empty())
    {
        return None;
    }
    Some(normalize_vrchat_api_endpoint(input.endpoint.as_deref()))
}

pub struct WebClient {
    inner: transport::WebClient,
    db: Arc<DatabaseService>,
    realtime_origin: String,
    image_fetcher: Arc<ImageFetcher>,
    vrchat_config: VrchatConfigCache,
    drop_other_machine_cookies: AtomicBool,
    app_version: String,
    /// 隔离客户端（添加账号等认证流程专用）：cookie 只存在内存，绝不写回主会话的持久化 cookie。
    isolated: bool,
}

struct VrchatConfigSnapshot {
    endpoint: String,
    response: VrchatResponse,
}

#[derive(Default)]
struct VrchatConfigCache {
    snapshot: Mutex<Option<VrchatConfigSnapshot>>,
}

impl VrchatConfigCache {
    fn get(&self, endpoint: &str) -> Option<VrchatResponse> {
        let endpoint = normalize_vrchat_api_endpoint(Some(endpoint));
        self.snapshot.lock().ok().and_then(|snapshot| {
            snapshot
                .as_ref()
                .filter(|snapshot| snapshot.endpoint == endpoint)
                .map(|snapshot| snapshot.response.clone())
        })
    }

    fn store(&self, endpoint: String, response: VrchatResponse) {
        if let Ok(mut snapshot) = self.snapshot.lock() {
            *snapshot = Some(VrchatConfigSnapshot { endpoint, response });
        }
    }

    fn clear(&self) {
        if let Ok(mut snapshot) = self.snapshot.lock() {
            *snapshot = None;
        }
    }
}

impl WebClient {
    pub fn new(
        storage: &StorageService,
        db: Arc<DatabaseService>,
        realtime_origin: String,
        app_version: &str,
    ) -> Result<Self> {
        let raw_enabled = storage.get(vrcx_0_application_core::PROXY_ENABLED_STORAGE_KEY);
        let raw_proxy_url = storage
            .get(vrcx_0_application_core::PROXY_STORAGE_KEY)
            .unwrap_or_default();
        let proxy_url =
            vrcx_0_application_core::load_proxy_url(raw_enabled.as_deref(), &raw_proxy_url);
        let persisted_cookies = cookies::get_default_cookies(db.as_ref())?;
        let inner =
            transport::WebClient::new(proxy_url, persisted_cookies.as_deref(), app_version)?;
        let image_fetcher = Arc::new(ImageFetcher::new(
            inner.cookie_jar(),
            inner.proxy_url(),
            app_version,
        )?);
        Ok(Self {
            inner,
            db,
            realtime_origin,
            image_fetcher,
            vrchat_config: VrchatConfigCache::default(),
            drop_other_machine_cookies: AtomicBool::new(false),
            app_version: app_version.to_string(),
            isolated: false,
        })
    }

    pub fn save_cookies(&self) {
        // 隔离客户端只服务单次认证流程，cookie 必须留在内存里由凭据存储加密落盘，
        // 不能覆盖主会话持久化的 cookie。
        if self.isolated {
            return;
        }
        let jar = self.inner.cookie_jar();
        let Some(maybe_b64) = jar.flush_if_dirty(transport::serialize_cookie_store) else {
            return;
        };
        let Some(b64) = maybe_b64 else {
            jar.mark_dirty();
            return;
        };
        let drop_other_machines = self.drop_other_machine_cookies.load(Ordering::Acquire);
        let saved = if drop_other_machines {
            cookies::save_default_cookies_dropping_other_machines(self.db.as_ref(), &b64)
        } else {
            cookies::save_default_cookies(self.db.as_ref(), &b64)
        };
        if let Err(error) = saved {
            jar.mark_dirty();
            tracing::warn!("failed to persist cookies: {error}");
        } else if drop_other_machines {
            self.drop_other_machine_cookies
                .store(false, Ordering::Release);
        }
    }

    pub fn proxy_url(&self) -> Option<&str> {
        self.inner.proxy_url()
    }

    pub fn image_fetcher(&self) -> Result<Arc<ImageFetcher>> {
        Ok(Arc::clone(&self.image_fetcher))
    }

    pub fn realtime_connection_options(&self) -> RealtimeConnectionOptions {
        RealtimeConnectionOptions {
            origin: self.realtime_origin.clone(),
            proxy_url: self.inner.proxy_url().map(ToString::to_string),
            disabled: false,
        }
    }

    pub fn clear_cookies(&self) {
        self.inner.clear_cookies();
    }

    pub fn clear_cookies_everywhere(&self) {
        self.inner.clear_cookies();
        self.drop_other_machine_cookies
            .store(true, Ordering::Release);
    }

    pub fn clear_auth_cookies(&self) {
        self.inner.clear_auth_cookies();
    }

    pub fn cookie_diagnostics(&self) -> serde_json::Value {
        let summary = self.inner.auth_cookie_summary();
        serde_json::json!({
            "cookieCount": summary.total_cookie_count,
            "authCookies": summary
                .auth_cookies
                .into_iter()
                .map(|cookie| serde_json::json!({ "domain": cookie.domain, "expired": cookie.expired }))
                .collect::<Vec<_>>(),
        })
    }

    pub fn auth_cookie_value(&self) -> Option<String> {
        self.inner.auth_cookie_value()
    }

    pub fn get_cookies(&self) -> String {
        self.inner.get_cookies()
    }

    pub fn set_cookies(&self, b64: &str) -> Result<()> {
        self.inner.set_cookies(b64).map_err(crate::Error::from)
    }

    pub async fn execute(&self, request: WebExecuteRequest) -> Result<(i32, String)> {
        self.inner
            .execute(request)
            .await
            .map_err(crate::Error::from)
    }

    pub async fn execute_external(
        &self,
        request: ExternalWebExecuteRequest,
    ) -> Result<(i32, String)> {
        let follow_redirects = request.follow_redirects;
        self.inner
            .execute_external(external_request_to_transport(request), follow_redirects)
            .await
            .map_err(crate::Error::from)
    }

    pub async fn execute_external_with_set_cookies(
        &self,
        request: ExternalWebExecuteRequest,
    ) -> Result<(i32, String, Vec<String>)> {
        let follow_redirects = request.follow_redirects;
        self.inner
            .execute_external_with_set_cookies(
                external_request_to_transport(request),
                follow_redirects,
            )
            .await
            .map_err(crate::Error::from)
    }

    pub async fn execute_api(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<VrchatResponse> {
        let vrchat_config_endpoint = vrchat_config_request_endpoint(&input, scope);
        if let Some(response) = vrchat_config_endpoint
            .as_deref()
            .and_then(|endpoint| self.vrchat_config.get(endpoint))
        {
            return Ok(response);
        }
        let field_log_context = crate::user_api_field_log::request_context(&input, scope);
        let request = self.build_api_request(input, scope)?;
        let (status, data) = self.execute(request).await?;
        if let Some(context) = field_log_context {
            if !self.isolated {
                crate::user_api_field_log::record(self.db.db_path(), context, status, &data).await;
            }
        }
        let response = self.finish_api_request(status, data)?;
        if response.status == 200 {
            if let Some(endpoint) = vrchat_config_endpoint {
                self.vrchat_config.store(endpoint, response.clone());
            }
        }
        Ok(response)
    }

    pub fn vrchat_config_snapshot(&self, endpoint: &str) -> Option<VrchatResponse> {
        self.vrchat_config.get(endpoint)
    }

    /// 同步执行 VRChat API 请求并带回 `Retry-After` 秒数（429 全局退避用）。
    ///
    /// 与 `execute_api` 的区别只有响应头元数据；不参与 `config` 快照缓存
    /// （温备同步只拉好友/通知，不请求 config）。
    pub async fn execute_api_with_retry_after(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<(VrchatResponse, Option<u64>)> {
        let request = self.build_api_request(input, scope)?;
        let (status, data, retry_after) = self.inner.execute_with_retry_after(request).await?;
        // 隔离客户端上 save_cookies 是空操作，不会覆盖主会话 cookie。
        self.save_cookies();
        if status == -1 {
            return Err(crate::Error::Custom(data));
        }
        Ok((vrchat_response(status, data), retry_after))
    }

    pub fn clear_vrchat_config_snapshot(&self) {
        self.vrchat_config.clear();
    }

    pub async fn fetch_realtime_auth_token(
        &self,
        endpoint: &str,
    ) -> Result<vrcx_0_contracts::RealtimeAuthTokenFetch> {
        let input = vrcx_0_vrchat_protocol::auth::session_get_input(endpoint.to_string());
        let scope = VrchatScope::Vrchat;
        let (pooled_status, pooled_data) = self
            .inner
            .execute(self.build_api_request(input.clone(), scope)?)
            .await?;
        if (200..300).contains(&pooled_status) {
            return Ok(vrcx_0_contracts::RealtimeAuthTokenFetch {
                response: self.finish_api_request(pooled_status, pooled_data)?,
                rejected_pooled_status: None,
            });
        }

        let (status, data) = self
            .inner
            .execute_fresh_standard(self.build_api_request(input, scope)?)
            .await?;
        Ok(vrcx_0_contracts::RealtimeAuthTokenFetch {
            response: self.finish_api_request(status, data)?,
            rejected_pooled_status: Some(pooled_status),
        })
    }

    pub async fn execute_external_api(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
    ) -> Result<ExternalApiExecuteResponse> {
        self.execute_external_api_with_limit(input, scope, None)
            .await
    }

    pub async fn execute_external_api_limited(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
        max_response_bytes: usize,
    ) -> Result<ExternalApiExecuteResponse> {
        self.execute_external_api_with_limit(input, scope, Some(max_response_bytes))
            .await
    }

    async fn execute_external_api_with_limit(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
        max_response_bytes: Option<usize>,
    ) -> Result<ExternalApiExecuteResponse> {
        let mut request = external_api::build_web_execute_request(input, scope)
            .map_err(|error| crate::Error::Custom(error.to_string()))?;
        request.response_body_limit = max_response_bytes;
        let (status, data) = self.execute_external(request).await?;
        if status == -1 {
            return Err(crate::Error::Custom(data));
        }
        Ok(external_api::execute_response(status, data, scope))
    }

    fn build_api_request(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<WebExecuteRequest> {
        http_api::build_web_execute_request(input, scope)
            .map_err(|error| crate::Error::Custom(error.to_string()))
    }

    fn finish_api_request(&self, status: i32, data: String) -> Result<VrchatResponse> {
        self.save_cookies();
        if status == -1 {
            return Err(crate::Error::Custom(data));
        }
        Ok(vrchat_response(status, data))
    }
}

#[async_trait::async_trait]
impl vrcx_0_application_core::WebClientPort for WebClient {
    fn save_cookies(&self) {
        WebClient::save_cookies(self);
    }

    fn proxy_url(&self) -> Option<String> {
        WebClient::proxy_url(self).map(ToOwned::to_owned)
    }

    async fn fetch_image(&self, url: &str) -> crate::Result<Vec<u8>> {
        self.image_fetcher
            .fetch_image(url)
            .await
            .map(|bytes| bytes.to_vec())
            .map_err(|error| crate::Error::Custom(error.to_string()))
    }

    fn realtime_connection_options(&self) -> ApplicationRealtimeConnectionOptions {
        let options = WebClient::realtime_connection_options(self);
        ApplicationRealtimeConnectionOptions {
            origin: options.origin,
            proxy_url: options.proxy_url,
            disabled: options.disabled,
        }
    }

    fn clear_cookies(&self) {
        WebClient::clear_cookies(self);
    }

    fn clear_cookies_everywhere(&self) {
        WebClient::clear_cookies_everywhere(self);
    }

    fn clear_auth_cookies(&self) {
        WebClient::clear_auth_cookies(self);
    }

    fn cookie_diagnostics(&self) -> serde_json::Value {
        WebClient::cookie_diagnostics(self)
    }

    fn auth_cookie_value(&self) -> Option<String> {
        WebClient::auth_cookie_value(self)
    }

    fn get_cookies(&self) -> String {
        WebClient::get_cookies(self)
    }

    fn set_cookies(&self, b64: &str) -> crate::Result<()> {
        WebClient::set_cookies(self, b64)
    }

    async fn execute(&self, request: WebExecuteRequest) -> crate::Result<(i32, String)> {
        WebClient::execute(self, request).await
    }

    async fn execute_external(
        &self,
        request: ExternalWebExecuteRequest,
    ) -> crate::Result<(i32, String)> {
        WebClient::execute_external(self, request).await
    }

    async fn execute_external_with_set_cookies(
        &self,
        request: ExternalWebExecuteRequest,
    ) -> crate::Result<(i32, String, Vec<String>)> {
        WebClient::execute_external_with_set_cookies(self, request).await
    }

    async fn execute_api(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> crate::Result<VrchatResponse> {
        WebClient::execute_api(self, input, scope).await
    }

    async fn execute_api_with_retry_after(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> crate::Result<(VrchatResponse, Option<u64>)> {
        WebClient::execute_api_with_retry_after(self, input, scope).await
    }

    fn vrchat_config_snapshot(&self, endpoint: &str) -> Option<VrchatResponse> {
        WebClient::vrchat_config_snapshot(self, endpoint)
    }

    fn clear_vrchat_config_snapshot(&self) {
        WebClient::clear_vrchat_config_snapshot(self);
    }

    async fn fetch_realtime_auth_token(
        &self,
        endpoint: &str,
    ) -> crate::Result<vrcx_0_contracts::RealtimeAuthTokenFetch> {
        WebClient::fetch_realtime_auth_token(self, endpoint).await
    }

    async fn execute_external_api(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
    ) -> crate::Result<ExternalApiExecuteResponse> {
        WebClient::execute_external_api(self, input, scope).await
    }

    async fn execute_external_api_limited(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
        max_response_bytes: usize,
    ) -> crate::Result<ExternalApiExecuteResponse> {
        WebClient::execute_external_api_limited(self, input, scope, max_response_bytes).await
    }

    fn isolated_client(&self) -> Option<Arc<dyn vrcx_0_application_core::WebClientPort>> {
        let proxy_url = self.inner.proxy_url().map(ToOwned::to_owned);
        let inner = transport::WebClient::new(proxy_url.clone(), None, &self.app_version).ok()?;
        let image_fetcher =
            ImageFetcher::new(inner.cookie_jar(), proxy_url.as_deref(), &self.app_version).ok()?;
        Some(Arc::new(Self {
            inner,
            db: Arc::clone(&self.db),
            realtime_origin: self.realtime_origin.clone(),
            image_fetcher: Arc::new(image_fetcher),
            vrchat_config: VrchatConfigCache::default(),
            drop_other_machine_cookies: AtomicBool::new(false),
            app_version: self.app_version.clone(),
            isolated: true,
        }))
    }
}

fn external_request_to_transport(request: ExternalWebExecuteRequest) -> WebExecuteRequest {
    WebExecuteRequest {
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: request.body,
        upload: WebUploadMode::None,
        response_body_limit: request.response_body_limit,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::path::PathBuf;

    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine as _;
    use serde_json::json;
    use vrcx_0_application_core::WebClientPort;
    use vrcx_0_vrchat_protocol::auth::config_get_input;

    use super::*;

    struct TestDir {
        path: PathBuf,
    }

    impl TestDir {
        fn new(name: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "vrcx-0-outbound-web-client-{name}-{}-{nonce}",
                std::process::id()
            ));
            std::fs::create_dir_all(&path).unwrap();
            Self { path }
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn legacy_cookies(name: &str, value: &str) -> String {
        let entries = json!([{
            "Name": name,
            "Value": value,
            "Domain": ".vrchat.cloud",
            "Path": "/",
        }]);
        B64.encode(serde_json::to_vec(&entries).unwrap())
    }

    #[test]
    fn isolated_client_has_its_own_jar_and_never_overwrites_the_main_cookies() {
        let dir = TestDir::new("isolated-auth-client");
        let db = Arc::new(DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap());
        let storage =
            vrcx_0_persistence::storage::StorageService::new(&dir.path.join("storage.json"))
                .unwrap();
        let main = WebClient::new(
            &storage,
            Arc::clone(&db),
            "wss://pipeline.vrchat.cloud".to_string(),
            "test-version",
        )
        .unwrap();

        main.set_cookies(&legacy_cookies("auth", "owner-session"))
            .unwrap();
        let owner_cookies = main.get_cookies();
        assert!(!owner_cookies.is_empty());
        main.save_cookies();
        assert_eq!(
            vrcx_0_persistence::cookies::get_default_cookies(db.as_ref())
                .unwrap()
                .as_deref(),
            Some(owner_cookies.as_str())
        );

        let isolated = main
            .isolated_client()
            .expect("desktop transport supports isolated clients");
        // 隔离客户端从空 jar 开始，看不到主会话的 cookies。
        assert!(isolated.get_cookies().is_empty());

        isolated
            .set_cookies(&legacy_cookies("auth", "account-b"))
            .unwrap();
        // 隔离客户端的 save_cookies 是空操作：绝不写回主会话的持久化 cookie。
        isolated.save_cookies();
        assert_ne!(isolated.get_cookies(), owner_cookies);
        assert_eq!(main.get_cookies(), owner_cookies);
        assert_eq!(
            vrcx_0_persistence::cookies::get_default_cookies(db.as_ref())
                .unwrap()
                .as_deref(),
            Some(owner_cookies.as_str())
        );

        isolated.clear_cookies();
        assert!(isolated.get_cookies().is_empty());
        assert_eq!(main.get_cookies(), owner_cookies);
    }

    #[test]
    fn config_snapshot_matching_is_limited_to_plain_vrchat_config_gets() {
        let input = config_get_input("https://api.example.test/api/1/".into());
        assert_eq!(
            vrchat_config_request_endpoint(&input, VrchatScope::Vrchat).as_deref(),
            Some("https://api.example.test/api/1")
        );
        assert_eq!(
            vrchat_config_request_endpoint(&input, VrchatScope::VrchatMedia),
            None
        );

        let mut queried_input = input.clone();
        queried_input.query_params = Some(HashMap::from([("x".into(), json!(1))]));
        assert_eq!(
            vrchat_config_request_endpoint(&queried_input, VrchatScope::Vrchat),
            None
        );

        let mut other_input = input;
        other_input.path = Some("auth/user".into());
        assert_eq!(
            vrchat_config_request_endpoint(&other_input, VrchatScope::Vrchat),
            None
        );
    }

    #[test]
    fn config_cache_is_endpoint_scoped_and_explicitly_cleared() {
        let cache = VrchatConfigCache::default();
        let response = vrchat_response(200, r#"{"sdkUnityVersion":"test"}"#.into());

        cache.store("https://api.example.test/api/1".into(), response.clone());

        assert_eq!(
            cache
                .get("https://api.example.test/api/1/")
                .map(|snapshot| snapshot.data),
            Some(response.data)
        );
        assert!(cache.get("https://api.other.test/api/1").is_none());

        cache.clear();

        assert!(cache.get("https://api.example.test/api/1").is_none());
    }
}
