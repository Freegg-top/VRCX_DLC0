use std::sync::Arc;

use async_trait::async_trait;
use serde_json::Value;
use vrcx_0_application_core::{Result, RuntimeAuthScope, WebClientPort};
use vrcx_0_contracts::external_api::{
    ExternalApiExecuteResponse, ExternalApiScope, ExternalHttpRequestInput,
    ExternalWebExecuteRequest,
};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_contracts::{RealtimeAuthTokenFetch, RealtimeConnectionOptions, WebExecuteRequest};
use vrcx_0_core::demo_account::is_demo_account;

use crate::demo_data::{demo_api_response, demo_forbidden_response};

/// 示例账号的网络出口装饰器。
///
/// 当认证作用域里的当前账号是示例账号时，VRChat REST 请求直接返回内置的
/// 虚构 JSON（写操作统一 403），绝不落到真实传输层；其他账号 / 其他作用域
/// 原样透传给内层实现。`isolated_client()` 原样透传内层结果（添加真实账号
/// 的隔离客户端不经过示例分支）。
pub struct DemoWebClient {
    inner: Arc<dyn WebClientPort>,
    auth_scope: RuntimeAuthScope,
}

impl DemoWebClient {
    pub fn new(inner: impl WebClientPort + 'static, auth_scope: RuntimeAuthScope) -> Self {
        Self {
            inner: Arc::new(inner),
            auth_scope,
        }
    }

    pub fn from_port(inner: Arc<dyn WebClientPort>, auth_scope: RuntimeAuthScope) -> Self {
        Self { inner, auth_scope }
    }

    fn demo_active(&self) -> bool {
        let snapshot = self.auth_scope.snapshot();
        snapshot.active && is_demo_account(&snapshot.current_user_id)
    }
}

#[async_trait]
impl WebClientPort for DemoWebClient {
    fn save_cookies(&self) {
        self.inner.save_cookies();
    }

    fn proxy_url(&self) -> Option<String> {
        self.inner.proxy_url()
    }

    async fn fetch_image(&self, url: &str) -> Result<Vec<u8>> {
        self.inner.fetch_image(url).await
    }

    fn realtime_connection_options(&self) -> RealtimeConnectionOptions {
        let mut options = self.inner.realtime_connection_options();
        if self.demo_active() {
            options.disabled = true;
        }
        options
    }

    fn clear_cookies(&self) {
        self.inner.clear_cookies();
    }

    fn clear_cookies_everywhere(&self) {
        self.inner.clear_cookies_everywhere();
    }

    fn clear_auth_cookies(&self) {
        self.inner.clear_auth_cookies();
    }

    fn cookie_diagnostics(&self) -> Value {
        self.inner.cookie_diagnostics()
    }

    fn auth_cookie_value(&self) -> Option<String> {
        self.inner.auth_cookie_value()
    }

    fn get_cookies(&self) -> String {
        self.inner.get_cookies()
    }

    fn set_cookies(&self, b64: &str) -> Result<()> {
        self.inner.set_cookies(b64)
    }

    async fn execute(&self, request: WebExecuteRequest) -> Result<(i32, String)> {
        self.inner.execute(request).await
    }

    async fn execute_external(&self, request: ExternalWebExecuteRequest) -> Result<(i32, String)> {
        self.inner.execute_external(request).await
    }

    async fn execute_external_with_set_cookies(
        &self,
        request: ExternalWebExecuteRequest,
    ) -> Result<(i32, String, Vec<String>)> {
        self.inner.execute_external_with_set_cookies(request).await
    }

    async fn execute_api(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<VrchatResponse> {
        if scope == VrchatScope::Vrchat && self.demo_active() {
            let method = input
                .method
                .as_deref()
                .unwrap_or("GET")
                .trim()
                .to_ascii_uppercase();
            return Ok(if method == "GET" {
                demo_api_response(&input)
            } else {
                demo_forbidden_response()
            });
        }
        self.inner.execute_api(input, scope).await
    }

    fn vrchat_config_snapshot(&self, endpoint: &str) -> Option<VrchatResponse> {
        self.inner.vrchat_config_snapshot(endpoint)
    }

    fn clear_vrchat_config_snapshot(&self) {
        self.inner.clear_vrchat_config_snapshot();
    }

    async fn fetch_realtime_auth_token(&self, endpoint: &str) -> Result<RealtimeAuthTokenFetch> {
        if self.demo_active() {
            return Err(crate::Error::Custom("示例账号不连接实时通道。".into()));
        }
        self.inner.fetch_realtime_auth_token(endpoint).await
    }

    async fn execute_external_api(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
    ) -> Result<ExternalApiExecuteResponse> {
        self.inner.execute_external_api(input, scope).await
    }

    async fn execute_external_api_limited(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
        max_response_bytes: usize,
    ) -> Result<ExternalApiExecuteResponse> {
        self.inner
            .execute_external_api_limited(input, scope, max_response_bytes)
            .await
    }

    fn isolated_client(&self) -> Option<Arc<dyn WebClientPort>> {
        self.inner.isolated_client()
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    use serde_json::json;
    use vrcx_0_contracts::vrchat_api::VrchatRequestBody;
    use vrcx_0_core::demo_account::DEMO_ACCOUNT_USER_ID;

    use super::*;

    struct RecordingPort {
        calls: AtomicUsize,
        isolated_calls: AtomicUsize,
        last_request: Mutex<Option<VrchatRequest>>,
    }

    impl RecordingPort {
        fn new() -> Self {
            Self {
                calls: AtomicUsize::new(0),
                isolated_calls: AtomicUsize::new(0),
                last_request: Mutex::new(None),
            }
        }
    }

    #[async_trait]
    impl WebClientPort for RecordingPort {
        fn save_cookies(&self) {}
        fn proxy_url(&self) -> Option<String> {
            Some("http://proxy.example.test".into())
        }
        async fn fetch_image(&self, _url: &str) -> Result<Vec<u8>> {
            Ok(vec![1, 2, 3])
        }
        fn realtime_connection_options(&self) -> RealtimeConnectionOptions {
            RealtimeConnectionOptions {
                origin: "http://tauri.localhost".into(),
                proxy_url: Some("http://proxy.example.test".into()),
                disabled: false,
            }
        }
        fn clear_cookies(&self) {}
        fn clear_cookies_everywhere(&self) {}
        fn clear_auth_cookies(&self) {}
        fn cookie_diagnostics(&self) -> Value {
            Value::Null
        }
        fn auth_cookie_value(&self) -> Option<String> {
            Some("real-cookie".into())
        }
        fn get_cookies(&self) -> String {
            "real-cookies".into()
        }
        fn set_cookies(&self, _b64: &str) -> Result<()> {
            Ok(())
        }
        async fn execute(&self, _request: WebExecuteRequest) -> Result<(i32, String)> {
            Ok((200, "transport".into()))
        }
        async fn execute_external(
            &self,
            _request: ExternalWebExecuteRequest,
        ) -> Result<(i32, String)> {
            Ok((200, "external".into()))
        }
        async fn execute_api(
            &self,
            input: VrchatRequest,
            _scope: VrchatScope,
        ) -> Result<VrchatResponse> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            *self.last_request.lock().unwrap() = Some(input);
            Ok(VrchatResponse {
                status: 200,
                data: r#"{"from":"inner"}"#.into(),
            })
        }
        fn vrchat_config_snapshot(&self, _endpoint: &str) -> Option<VrchatResponse> {
            None
        }
        fn clear_vrchat_config_snapshot(&self) {}
        async fn fetch_realtime_auth_token(
            &self,
            _endpoint: &str,
        ) -> Result<RealtimeAuthTokenFetch> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            Ok(RealtimeAuthTokenFetch {
                response: VrchatResponse {
                    status: 200,
                    data: r#"{"ok":true,"token":"real"}"#.into(),
                },
                rejected_pooled_status: None,
            })
        }
        async fn execute_external_api(
            &self,
            _input: ExternalHttpRequestInput,
            _scope: ExternalApiScope,
        ) -> Result<ExternalApiExecuteResponse> {
            Err(crate::Error::Custom("unused".into()))
        }
        async fn execute_external_api_limited(
            &self,
            _input: ExternalHttpRequestInput,
            _scope: ExternalApiScope,
            _max_response_bytes: usize,
        ) -> Result<ExternalApiExecuteResponse> {
            Err(crate::Error::Custom("unused".into()))
        }
        fn isolated_client(&self) -> Option<Arc<dyn WebClientPort>> {
            self.isolated_calls.fetch_add(1, Ordering::SeqCst);
            Some(Arc::new(RecordingPort::new()))
        }
    }

    fn get(path: &str) -> VrchatRequest {
        VrchatRequest {
            path: Some(path.into()),
            method: Some("GET".into()),
            ..Default::default()
        }
    }

    #[tokio::test]
    async fn demo_account_gets_built_in_responses_without_touching_the_inner_port() {
        let inner = Arc::new(RecordingPort::new());
        let scope = RuntimeAuthScope::new();
        scope.set(DEMO_ACCOUNT_USER_ID, "");
        let client = DemoWebClient::from_port(inner.clone(), scope);

        let current = client
            .execute_api(get("auth/user"), VrchatScope::Vrchat)
            .await
            .unwrap();
        assert_eq!(current.status, 200);
        let current_json: Value = serde_json::from_str(&current.data).unwrap();
        assert_eq!(current_json["id"], DEMO_ACCOUNT_USER_ID);

        let online = client
            .execute_api(
                VrchatRequest {
                    path: Some("auth/user/friends".into()),
                    method: Some("GET".into()),
                    query_params: Some(std::collections::HashMap::from([(
                        "offline".into(),
                        json!(false),
                    )])),
                    ..Default::default()
                },
                VrchatScope::Vrchat,
            )
            .await
            .unwrap();
        let rows: Vec<Value> = serde_json::from_str(&online.data).unwrap();
        assert_eq!(rows.len(), 5);

        for method in ["POST", "PUT", "DELETE", "PATCH"] {
            let response = client
                .execute_api(
                    VrchatRequest {
                        path: Some("auth/user/friends/usr_demo_friend_01".into()),
                        method: Some(method.into()),
                        body: VrchatRequestBody::Json(json!({})),
                        ..Default::default()
                    },
                    VrchatScope::Vrchat,
                )
                .await
                .unwrap();
            assert_eq!(response.status, 403, "{method}");
            let error: Value = serde_json::from_str(&response.data).unwrap();
            assert_eq!(error["error"]["message"], "示例账号不支持这个操作");
            assert_eq!(error["error"]["status_code"], 403);
        }

        assert_eq!(
            inner.calls.load(Ordering::SeqCst),
            0,
            "demo responses must never reach the real transport"
        );
    }

    #[tokio::test]
    async fn non_demo_sessions_and_other_scopes_pass_through_to_the_inner_port() {
        let inner = Arc::new(RecordingPort::new());
        let scope = RuntimeAuthScope::new();
        let client = DemoWebClient::from_port(inner.clone(), scope.clone());

        // 无会话：透传。
        let response = client
            .execute_api(get("auth/user"), VrchatScope::Vrchat)
            .await
            .unwrap();
        assert_eq!(response.data, r#"{"from":"inner"}"#);
        assert_eq!(inner.calls.load(Ordering::SeqCst), 1);

        // 真实账号：透传。
        scope.set("usr_real_account", "");
        let response = client
            .execute_api(get("auth/user"), VrchatScope::Vrchat)
            .await
            .unwrap();
        assert_eq!(response.data, r#"{"from":"inner"}"#);
        assert_eq!(inner.calls.load(Ordering::SeqCst), 2);

        // 示例账号但非 Vrchat 作用域：透传。
        scope.set(DEMO_ACCOUNT_USER_ID, "");
        let response = client
            .execute_api(get("file/demo"), VrchatScope::VrchatMedia)
            .await
            .unwrap();
        assert_eq!(response.data, r#"{"from":"inner"}"#);
        assert_eq!(inner.calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn demo_realtime_options_are_disabled_and_isolated_client_is_passed_through() {
        let inner = Arc::new(RecordingPort::new());
        let scope = RuntimeAuthScope::new();
        let client = DemoWebClient::from_port(inner.clone(), scope.clone());

        assert!(!client.realtime_connection_options().disabled);
        let isolated = client.isolated_client().expect("inner isolated client");
        assert_eq!(
            inner.isolated_calls.load(Ordering::SeqCst),
            1,
            "isolated_client delegates to the inner port"
        );
        assert!(!isolated.realtime_connection_options().disabled);
        assert_eq!(isolated.get_cookies(), "real-cookies");

        scope.set(DEMO_ACCOUNT_USER_ID, "");
        let options = client.realtime_connection_options();
        assert!(options.disabled);
        assert_eq!(
            options.origin, "http://tauri.localhost",
            "other option fields still come from the inner port"
        );

        let isolated = client.isolated_client().expect("inner isolated client");
        assert_eq!(
            inner.isolated_calls.load(Ordering::SeqCst),
            2,
            "isolated client stays unwrapped even while the demo account is active"
        );
        assert!(!isolated.realtime_connection_options().disabled);

        let error = client
            .fetch_realtime_auth_token("https://api.vrchat.cloud/api/1")
            .await
            .unwrap_err();
        assert!(error.to_string().contains("示例账号"));
        assert_eq!(inner.calls.load(Ordering::SeqCst), 0);
    }
}
