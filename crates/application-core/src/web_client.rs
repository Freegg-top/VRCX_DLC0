use std::sync::Arc;

use async_trait::async_trait;
use serde_json::Value;
use vrcx_0_contracts::external_api::{
    ExternalApiExecuteResponse, ExternalApiScope, ExternalHttpRequestInput,
    ExternalWebExecuteRequest,
};
use vrcx_0_contracts::{
    RealtimeAuthTokenFetch, RealtimeConnectionOptions, VrchatRequest, VrchatResponse, VrchatScope,
    WebExecuteRequest,
};

use crate::Result;

#[async_trait]
pub trait WebClientPort: Send + Sync {
    fn save_cookies(&self);
    fn proxy_url(&self) -> Option<String>;
    async fn fetch_image(&self, url: &str) -> Result<Vec<u8>>;
    fn realtime_connection_options(&self) -> RealtimeConnectionOptions;
    fn clear_cookies(&self);
    fn clear_cookies_everywhere(&self);
    fn clear_auth_cookies(&self);
    fn cookie_diagnostics(&self) -> Value;
    fn auth_cookie_value(&self) -> Option<String>;
    fn get_cookies(&self) -> String;
    fn set_cookies(&self, b64: &str) -> Result<()>;
    async fn execute(&self, request: WebExecuteRequest) -> Result<(i32, String)>;
    async fn execute_external(&self, request: ExternalWebExecuteRequest) -> Result<(i32, String)>;

    /// 执行外部请求并带回响应里的 `Set-Cookie` 头值（第三方网站登录会话刷新用）。
    /// 默认实现退化为普通 `execute_external`，不要求所有传输实现都暴露响应头。
    async fn execute_external_with_set_cookies(
        &self,
        request: ExternalWebExecuteRequest,
    ) -> Result<(i32, String, Vec<String>)> {
        let (status, data) = self.execute_external(request).await?;
        Ok((status, data, Vec::new()))
    }
    async fn execute_api(&self, input: VrchatRequest, scope: VrchatScope)
        -> Result<VrchatResponse>;
    fn vrchat_config_snapshot(&self, endpoint: &str) -> Option<VrchatResponse>;
    fn clear_vrchat_config_snapshot(&self);
    async fn fetch_realtime_auth_token(&self, endpoint: &str) -> Result<RealtimeAuthTokenFetch>;
    async fn execute_external_api(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
    ) -> Result<ExternalApiExecuteResponse>;
    async fn execute_external_api_limited(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
        max_response_bytes: usize,
    ) -> Result<ExternalApiExecuteResponse>;

    /// 执行 VRChat API 请求，并在限流响应（429）时带回 `Retry-After` 秒数。
    ///
    /// 温备同步 worker 依赖它做全局退避；默认实现退化为普通 `execute_api`，
    /// 不要求所有传输实现都暴露响应头。
    async fn execute_api_with_retry_after(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<(VrchatResponse, Option<u64>)> {
        Ok((self.execute_api(input, scope).await?, None))
    }

    /// 创建一个与当前客户端完全隔离的实例（独立 cookie jar、不写回主会话 cookie 存储）。
    /// 添加账号等“不能影响已登录账号活跃会话”的认证流程必须跑在隔离客户端上。
    /// 默认返回 None，表示当前传输实现不支持隔离实例。
    fn isolated_client(&self) -> Option<Arc<dyn WebClientPort>> {
        None
    }
}

pub struct WebClient {
    inner: Arc<dyn WebClientPort>,
    proxy_url: Option<String>,
}

impl WebClient {
    pub fn new(inner: impl WebClientPort + 'static) -> Self {
        Self::from_port(Arc::new(inner))
    }

    fn from_port(inner: Arc<dyn WebClientPort>) -> Self {
        let proxy_url = inner.proxy_url();
        Self { inner, proxy_url }
    }

    /// 返回一个独立 cookie jar 的客户端副本；传输实现不支持时返回 None。
    pub fn isolated_client(&self) -> Option<Self> {
        self.inner.isolated_client().map(Self::from_port)
    }

    pub fn save_cookies(&self) {
        self.inner.save_cookies();
    }

    pub fn proxy_url(&self) -> Option<&str> {
        self.proxy_url.as_deref()
    }

    pub async fn fetch_image(&self, url: &str) -> Result<Vec<u8>> {
        self.inner.fetch_image(url).await
    }

    pub fn realtime_connection_options(&self) -> RealtimeConnectionOptions {
        self.inner.realtime_connection_options()
    }

    pub fn clear_cookies(&self) {
        self.inner.clear_cookies();
    }

    pub fn clear_cookies_everywhere(&self) {
        self.inner.clear_cookies_everywhere();
    }

    pub fn clear_auth_cookies(&self) {
        self.inner.clear_auth_cookies();
    }

    pub fn cookie_diagnostics(&self) -> Value {
        self.inner.cookie_diagnostics()
    }

    pub fn auth_cookie_value(&self) -> Option<String> {
        self.inner.auth_cookie_value()
    }

    pub fn get_cookies(&self) -> String {
        self.inner.get_cookies()
    }

    pub fn set_cookies(&self, b64: &str) -> Result<()> {
        self.inner.set_cookies(b64)
    }

    pub async fn execute(&self, request: WebExecuteRequest) -> Result<(i32, String)> {
        self.inner.execute(request).await
    }

    pub async fn execute_external(
        &self,
        request: ExternalWebExecuteRequest,
    ) -> Result<(i32, String)> {
        self.inner.execute_external(request).await
    }

    pub async fn execute_external_with_set_cookies(
        &self,
        request: ExternalWebExecuteRequest,
    ) -> Result<(i32, String, Vec<String>)> {
        self.inner.execute_external_with_set_cookies(request).await
    }

    pub async fn execute_api(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<VrchatResponse> {
        self.inner.execute_api(input, scope).await
    }

    pub async fn execute_api_with_retry_after(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<(VrchatResponse, Option<u64>)> {
        self.inner.execute_api_with_retry_after(input, scope).await
    }

    pub fn vrchat_config_snapshot(&self, endpoint: &str) -> Option<VrchatResponse> {
        self.inner.vrchat_config_snapshot(endpoint)
    }

    pub fn clear_vrchat_config_snapshot(&self) {
        self.inner.clear_vrchat_config_snapshot();
    }

    pub async fn fetch_realtime_auth_token(
        &self,
        endpoint: &str,
    ) -> Result<RealtimeAuthTokenFetch> {
        self.inner.fetch_realtime_auth_token(endpoint).await
    }

    pub async fn execute_external_api(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
    ) -> Result<ExternalApiExecuteResponse> {
        self.inner.execute_external_api(input, scope).await
    }

    pub async fn execute_external_api_limited(
        &self,
        input: ExternalHttpRequestInput,
        scope: ExternalApiScope,
        max_response_bytes: usize,
    ) -> Result<ExternalApiExecuteResponse> {
        self.inner
            .execute_external_api_limited(input, scope, max_response_bytes)
            .await
    }
}
