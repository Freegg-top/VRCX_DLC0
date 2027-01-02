//! 多账号：动作身份的 outbound 适配器。
//!
//! [`VrchatActingAccountRemote`] 按 owner 维护隔离 Web 客户端（独立 cookie
//! jar，从 saved credentials 恢复 cookie 快照），同一账号连续操作复用同一个
//! 客户端；cookie 快照变化（重新登录）或 VRChat 返回 401/403 时淘汰缓存。
//!
//! 绝不读写主会话的 cookie 存储：隔离客户端的 `save_cookies` 是空操作
//! （见 `WebClient::save_cookies` 的 `isolated` 分支）。

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use vrcx_0_application::accounts::{
    ActingAccountClient, ActingAccountFuture, ACTING_ACCOUNT_CREDENTIALS_EXPIRED,
};
use vrcx_0_application::auth::{saved_credential_session_data, AuthCredentialStore};
use vrcx_0_application_core::{Error, Result, WebClient};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatScope};
use vrcx_0_core::vrchat_endpoints::normalize_vrchat_api_endpoint;
use vrcx_0_core::OwnerId;

/// 动作身份的相邻请求最小间隔（与主会话 250ms 的 mutation 门限对齐）。
const ACTING_REQUEST_INTERVAL: Duration = Duration::from_millis(250);

struct CachedActingClient {
    /// 恢复进隔离 jar 的 cookie 快照原值；变化即代表该账号重新登录过。
    cookies: String,
    endpoint: String,
    client: Arc<WebClient>,
}

/// 按账号缓存的隔离客户端 + cookie 快照恢复。
pub struct VrchatActingAccountRemote {
    web: Arc<WebClient>,
    credentials: Arc<dyn AuthCredentialStore>,
    clients: Mutex<HashMap<String, CachedActingClient>>,
    last_request: Mutex<Option<tokio::time::Instant>>,
}

impl VrchatActingAccountRemote {
    pub fn new(web: Arc<WebClient>, credentials: Arc<dyn AuthCredentialStore>) -> Self {
        Self {
            web,
            credentials,
            clients: Mutex::new(HashMap::new()),
            last_request: Mutex::new(None),
        }
    }

    /// 读取该账号 saved credentials 的端点与 cookie 快照。
    fn resolve_credentials(&self, owner: &OwnerId) -> Result<(String, String)> {
        let session = saved_credential_session_data(self.credentials.as_ref(), owner.as_str())?
            .ok_or_else(credentials_expired)?;
        let endpoint = normalize_vrchat_api_endpoint(Some(&session.endpoint));
        let cookies = session
            .cookies
            .as_deref()
            .map(str::trim)
            .filter(|cookies| !cookies.is_empty())
            .map(ToOwned::to_owned)
            .ok_or_else(credentials_expired)?;
        Ok((endpoint, cookies))
    }

    /// 取得（或创建）该账号的隔离客户端；cookie 快照变化时重建。
    fn client_for(&self, owner: &OwnerId, endpoint: &str, cookies: &str) -> Result<Arc<WebClient>> {
        let mut clients = self
            .clients
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(cached) = clients.get(owner.as_str()) {
            if cached.cookies == cookies && cached.endpoint == endpoint {
                return Ok(Arc::clone(&cached.client));
            }
            // 凭据已更新：淘汰旧客户端后重建（旧 jar 里的会话作废）。
            clients.remove(owner.as_str());
        }
        let isolated = self.web.isolated_client().ok_or_else(|| {
            Error::Custom(
                "the current web transport does not support isolated clients, so acting-account \
                 requests cannot run"
                    .into(),
            )
        })?;
        isolated.clear_cookies();
        isolated.set_cookies(cookies)?;
        let client = Arc::new(isolated);
        clients.insert(
            owner.as_str().to_string(),
            CachedActingClient {
                cookies: cookies.to_string(),
                endpoint: endpoint.to_string(),
                client: Arc::clone(&client),
            },
        );
        Ok(client)
    }

    fn invalidate(&self, owner: &OwnerId) {
        self.clients
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(owner.as_str());
    }

    /// 相邻请求限速（跨账号全局串行到 250ms 间隔）。
    async fn pace(&self) {
        let wait = {
            let mut last = self
                .last_request
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            let now = tokio::time::Instant::now();
            let wait = last
                .map(|previous| (previous + ACTING_REQUEST_INTERVAL).saturating_duration_since(now))
                .unwrap_or_default();
            *last = Some(now + wait);
            wait
        };
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
    }
}

fn credentials_expired() -> Error {
    Error::Custom(ACTING_ACCOUNT_CREDENTIALS_EXPIRED.into())
}

impl ActingAccountClient for VrchatActingAccountRemote {
    fn send<'a>(
        &'a self,
        acting_user_id: &'a OwnerId,
        request: VrchatRequest,
        scope: VrchatScope,
    ) -> ActingAccountFuture<'a> {
        Box::pin(async move {
            let (endpoint, cookies) = self.resolve_credentials(acting_user_id)?;
            let client = self.client_for(acting_user_id, &endpoint, &cookies)?;
            // 用该账号 saved credentials 的 endpoint（调用方可用默认端点占位）。
            let request = VrchatRequest {
                endpoint: Some(endpoint),
                ..request
            };
            self.pace().await;
            let response = client.execute_api(request, scope).await?;
            if matches!(response.status, 401 | 403) {
                // cookie 失效：淘汰缓存，下一次调用会重新读凭据（通常也是过期，
                // 但用户重新登录后立即恢复）。
                self.invalidate(acting_user_id);
                return Err(credentials_expired());
            }
            Ok(response)
        })
    }

    fn endpoint(&self, acting_user_id: &OwnerId) -> Result<String> {
        Ok(self.resolve_credentials(acting_user_id)?.0)
    }
}

/// 供测试与其他适配器复用的错误文案断言辅助。
#[cfg(test)]
fn credentials_expired_message() -> &'static str {
    ACTING_ACCOUNT_CREDENTIALS_EXPIRED
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use async_trait::async_trait;
    use vrcx_0_application_core::{ConfigStore, Result, WebClientPort};
    use vrcx_0_contracts::vrchat_api::{VrchatRequestBody, VrchatScope};
    use vrcx_0_contracts::WebExecuteRequest;

    use super::*;

    /// 只实现动作身份需要的最小 ConfigStore 子集 + 凭据存储。
    #[derive(Default)]
    struct TestCredentials {
        saved: Mutex<Option<serde_json::Value>>,
    }

    impl TestCredentials {
        fn seed(&self, user_id: &str, endpoint: &str, cookies: &str) {
            let value = serde_json::json!({
                user_id: {
                    "user": { "id": user_id, "displayName": "Other" },
                    "loginParams": {
                        "username": "other",
                        "endpoint": endpoint,
                        "websocket": "wss://pipeline.vrchat.cloud"
                    },
                    "cookies": cookies,
                }
            });
            *self.saved.lock().unwrap() = Some(value);
        }
    }

    impl ConfigStore for TestCredentials {
        fn get_raw(&self, key: &str) -> Result<Option<String>> {
            if key != "savedCredentials" {
                return Ok(None);
            }
            Ok(self.saved.lock().unwrap().as_ref().map(ToString::to_string))
        }

        fn get_bool(&self, _key: &str, default: bool) -> Result<bool> {
            Ok(default)
        }

        fn get_string(&self, _key: &str, default: &str) -> Result<String> {
            Ok(default.to_string())
        }

        fn get_json(&self, _key: &str, default: serde_json::Value) -> Result<serde_json::Value> {
            Ok(default)
        }

        fn set_bool(&self, _key: &str, _value: bool) -> Result<()> {
            Ok(())
        }

        fn set_string(&self, _key: &str, _value: &str) -> Result<()> {
            Ok(())
        }

        fn set_json(&self, _key: &str, _value: &serde_json::Value) -> Result<()> {
            Ok(())
        }

        fn remove(&self, _key: &str) -> Result<()> {
            Ok(())
        }

        fn write_generation(&self) -> u64 {
            0
        }
    }

    impl AuthCredentialStore for TestCredentials {
        fn is_encrypting_writes(&self) -> bool {
            false
        }

        fn is_secret_store_initialized(&self) -> bool {
            false
        }

        fn open_secret(&self, stored: &str) -> Option<String> {
            Some(stored.to_string())
        }

        fn seal_secret(
            &self,
            _previous: Option<&str>,
            plaintext: &str,
        ) -> vrcx_0_application::auth::SealedAuthSecret {
            vrcx_0_application::auth::SealedAuthSecret {
                stored: plaintext.to_string(),
                encrypted: false,
            }
        }

        fn is_sealed_secret(&self, _value: &str) -> bool {
            false
        }

        fn is_other_machine_secret(&self, _value: &str) -> bool {
            false
        }

        fn is_own_secret_behind_other_machines(&self, _value: &str) -> bool {
            false
        }
    }

    #[derive(Default)]
    struct FakeTransport {
        requests: Mutex<Vec<WebExecuteRequest>>,
        isolated: AtomicUsize,
        status: AtomicUsize,
    }

    impl FakeTransport {
        fn with_ok() -> Self {
            Self {
                requests: Mutex::new(Vec::new()),
                isolated: AtomicUsize::new(0),
                status: AtomicUsize::new(200),
            }
        }
    }

    /// 共享句柄：测试需要同时观察 transport 与把它交给 WebClient。
    struct FakeTransportHandle(Arc<FakeTransport>);

    #[async_trait]
    impl WebClientPort for FakeTransportHandle {
        fn save_cookies(&self) {}

        fn proxy_url(&self) -> Option<String> {
            None
        }

        async fn fetch_image(&self, _url: &str) -> Result<Vec<u8>> {
            Ok(Vec::new())
        }

        fn realtime_connection_options(&self) -> vrcx_0_contracts::RealtimeConnectionOptions {
            vrcx_0_contracts::RealtimeConnectionOptions {
                origin: "wss://pipeline.vrchat.cloud".into(),
                proxy_url: None,
                disabled: false,
            }
        }

        fn clear_cookies(&self) {}

        fn clear_cookies_everywhere(&self) {}

        fn clear_auth_cookies(&self) {}

        fn cookie_diagnostics(&self) -> serde_json::Value {
            serde_json::json!({})
        }

        fn auth_cookie_value(&self) -> Option<String> {
            None
        }

        fn get_cookies(&self) -> String {
            String::new()
        }

        fn set_cookies(&self, _b64: &str) -> Result<()> {
            Ok(())
        }

        async fn execute(&self, request: WebExecuteRequest) -> Result<(i32, String)> {
            let status = self.0.status.load(Ordering::SeqCst) as i32;
            self.0.requests.lock().unwrap().push(request);
            Ok((status, "{}".into()))
        }

        async fn execute_external(
            &self,
            _request: vrcx_0_contracts::external_api::ExternalWebExecuteRequest,
        ) -> Result<(i32, String)> {
            Ok((200, "{}".into()))
        }

        async fn execute_api(
            &self,
            _input: VrchatRequest,
            _scope: VrchatScope,
        ) -> Result<vrcx_0_contracts::VrchatResponse> {
            Ok(vrcx_0_contracts::VrchatResponse {
                status: self.0.status.load(Ordering::SeqCst) as i32,
                data: "{}".into(),
            })
        }

        fn vrchat_config_snapshot(
            &self,
            _endpoint: &str,
        ) -> Option<vrcx_0_contracts::VrchatResponse> {
            None
        }

        fn clear_vrchat_config_snapshot(&self) {}

        async fn fetch_realtime_auth_token(
            &self,
            _endpoint: &str,
        ) -> Result<vrcx_0_contracts::RealtimeAuthTokenFetch> {
            Err(Error::Custom("unused".into()))
        }

        async fn execute_external_api(
            &self,
            _input: vrcx_0_contracts::external_api::ExternalHttpRequestInput,
            _scope: vrcx_0_contracts::external_api::ExternalApiScope,
        ) -> Result<vrcx_0_contracts::external_api::ExternalApiExecuteResponse> {
            Err(Error::Custom("unused".into()))
        }

        async fn execute_external_api_limited(
            &self,
            _input: vrcx_0_contracts::external_api::ExternalHttpRequestInput,
            _scope: vrcx_0_contracts::external_api::ExternalApiScope,
            _max_response_bytes: usize,
        ) -> Result<vrcx_0_contracts::external_api::ExternalApiExecuteResponse> {
            Err(Error::Custom("unused".into()))
        }

        fn isolated_client(&self) -> Option<Arc<dyn WebClientPort>> {
            self.0.isolated.fetch_add(1, Ordering::SeqCst);
            // 隔离实例继承同一份测试 transport 观察点。
            Some(Arc::new(FakeTransportHandle(Arc::clone(&self.0))))
        }
    }

    fn remote(transport: Arc<FakeTransport>) -> (VrchatActingAccountRemote, Arc<TestCredentials>) {
        let credentials = Arc::new(TestCredentials::default());
        credentials.seed(
            "usr_other",
            "https://api.vrchat.cloud/api/1",
            "cookies-other",
        );
        (
            VrchatActingAccountRemote::new(
                Arc::new(WebClient::new(FakeTransportHandle(transport))),
                credentials.clone(),
            ),
            credentials,
        )
    }

    fn request() -> VrchatRequest {
        VrchatRequest {
            method: Some("POST".into()),
            path: Some("invite/usr_friend".into()),
            body: VrchatRequestBody::Json(serde_json::json!({})),
            ..Default::default()
        }
    }

    #[tokio::test]
    async fn missing_credentials_report_the_shared_expired_message() {
        let (remote, credentials) = remote(Arc::new(FakeTransport::with_ok()));
        *credentials.saved.lock().unwrap() = None;

        let error = remote
            .send(&OwnerId::new("usr_other"), request(), VrchatScope::Vrchat)
            .await
            .unwrap_err();
        assert_eq!(error.to_string(), credentials_expired_message());
    }

    #[tokio::test]
    async fn isolated_client_is_cached_per_owner() {
        let transport = Arc::new(FakeTransport::with_ok());
        let (remote, _) = remote(transport.clone());

        let first = remote
            .send(&OwnerId::new("usr_other"), request(), VrchatScope::Vrchat)
            .await
            .unwrap();
        let second = remote
            .send(&OwnerId::new("usr_other"), request(), VrchatScope::Vrchat)
            .await
            .unwrap();
        assert_eq!(first.status, 200);
        assert_eq!(second.status, 200);
        assert_eq!(
            transport.isolated.load(Ordering::SeqCst),
            1,
            "the same owner reuses one isolated client"
        );
    }

    #[tokio::test]
    async fn auth_failure_evicts_the_cached_client() {
        let transport = Arc::new(FakeTransport::with_ok());
        transport.status.store(401, Ordering::SeqCst);
        let (remote, _) = remote(transport.clone());

        let error = remote
            .send(&OwnerId::new("usr_other"), request(), VrchatScope::Vrchat)
            .await
            .unwrap_err();
        assert_eq!(error.to_string(), credentials_expired_message());

        transport.status.store(200, Ordering::SeqCst);
        remote
            .send(&OwnerId::new("usr_other"), request(), VrchatScope::Vrchat)
            .await
            .unwrap();
        assert_eq!(
            transport.isolated.load(Ordering::SeqCst),
            2,
            "a rejected client is rebuilt from saved credentials"
        );
    }

    #[tokio::test]
    async fn refreshed_cookies_replace_the_cached_client() {
        let transport = Arc::new(FakeTransport::with_ok());
        let (remote, credentials) = remote(transport.clone());
        remote
            .send(&OwnerId::new("usr_other"), request(), VrchatScope::Vrchat)
            .await
            .unwrap();

        credentials.seed(
            "usr_other",
            "https://api.vrchat.cloud/api/1",
            "cookies-other-v2",
        );
        remote
            .send(&OwnerId::new("usr_other"), request(), VrchatScope::Vrchat)
            .await
            .unwrap();
        assert_eq!(transport.isolated.load(Ordering::SeqCst), 2);
    }
}
