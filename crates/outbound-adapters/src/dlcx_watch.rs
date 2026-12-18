use futures_util::future::BoxFuture;
use futures_util::stream::StreamExt;
use reqwest::header::{ACCEPT, AUTHORIZATION, CACHE_CONTROL};
use vrcx_0_application::dlcx_watch::{DlcxWatchConnection, DlcxWatchTransport};
use vrcx_0_application_core::{Error, Result};

const USER_AGENT: &str = "VRCX_DLC0";

/// DLCX watch 的 reqwest 出口。
///
/// 不设置应用内代理, 也不主动禁用代理: 交给 reqwest 默认的系统代理探测
/// (Windows 的 Internet Settings / 环境变量), 与旧版渲染层 fetch 行为一致。
pub struct ReqwestDlcxWatchTransport;

impl ReqwestDlcxWatchTransport {
    pub fn new() -> Self {
        Self
    }
}

impl Default for ReqwestDlcxWatchTransport {
    fn default() -> Self {
        Self::new()
    }
}

impl DlcxWatchTransport for ReqwestDlcxWatchTransport {
    fn connect<'a>(
        &'a self,
        url: &'a str,
        license_key: &'a str,
    ) -> BoxFuture<'a, Result<DlcxWatchConnection>> {
        Box::pin(async move {
            let client = reqwest::Client::builder()
                .user_agent(USER_AGENT)
                .build()
                .map_err(|error| {
                    Error::Custom(format!("DLCX watch HTTP client failed: {error}"))
                })?;
            // 凭证走 Authorization 请求头（服务端与 ?license= 查询参数两者都接受）：
            // 放在网址里会被服务器访问日志、代理等原样记录。
            let authorization = format!("Bearer {}", license_key.trim());
            let response = client
                .get(url)
                .header(AUTHORIZATION, authorization)
                .header(ACCEPT, "text/event-stream")
                .header(CACHE_CONTROL, "no-store")
                .send()
                .await
                .map_err(|error| Error::Custom(format!("DLCX watch request failed: {error}")))?;
            let status = response.status().as_u16();
            let body = futures_util::stream::try_unfold(response, |mut response| async move {
                match response.chunk().await {
                    Ok(Some(bytes)) => Ok(Some((bytes.to_vec(), response))),
                    Ok(None) => Ok(None),
                    Err(error) => Err(Error::Custom(format!("DLCX watch stream failed: {error}"))),
                }
            })
            .boxed();
            Ok(DlcxWatchConnection { status, body })
        })
    }
}
