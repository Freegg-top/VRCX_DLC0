use std::time::Duration;

use reqwest::Client;
use serde::Serialize;

/// 没有显式配置时使用的接收端：VRCX_DLC0 自己的反馈服务。
///
/// 上游这里默认指向原作者的服务器（`stats.vrcx-0.dev`）；改版后反馈要发到
/// 我们自己的接收端，而且**开发版也要能用**——用户日常跑的就是开发版，
/// 以前开发版只在启动时专门设了环境变量才开启反馈通道，否则点「发送反馈」
/// 直接报「反馈通道未启用」。
const DEFAULT_ENDPOINT: &str = "https://api.freegg.top";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, thiserror::Error)]
pub enum TelemetryError {
    #[error("telemetry transport error: {0}")]
    Http(#[from] reqwest::Error),
    #[error("telemetry rejected ({status})")]
    Rejected { status: u16 },
}

#[derive(Clone)]
pub struct TelemetryClient {
    http: Client,
    endpoint: String,
}

impl TelemetryClient {
    pub fn new(endpoint: String) -> Self {
        let http = Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()
            .unwrap_or_default();
        Self {
            http,
            endpoint: normalize_endpoint(&endpoint),
        }
    }

    pub fn is_enabled(&self) -> bool {
        !self.endpoint.is_empty()
    }

    pub async fn post<T>(&self, path: &str, payload: &T) -> Result<(), TelemetryError>
    where
        T: Serialize + ?Sized,
    {
        if !self.is_enabled() {
            return Ok(());
        }
        let response = self
            .http
            .post(format!("{}{}", self.endpoint, normalize_path(path)))
            .json(payload)
            .send()
            .await?;
        if response.status().is_success() {
            return Ok(());
        }
        Err(TelemetryError::Rejected {
            status: response.status().as_u16(),
        })
    }
}

pub fn resolve_endpoint() -> String {
    resolve_endpoint_for(
        cfg!(debug_assertions),
        std::env::var("VRCX_0_TELEMETRY_ENDPOINT").ok().as_deref(),
        option_env!("VRCX_0_TELEMETRY_ENDPOINT"),
    )
}

/// 接收端地址的优先级（开发版与正式版一致）：运行期环境变量 → 编译期环境变量
/// → 内置默认值。调试版优先认运行期变量，方便把反馈指到本地测试服务。
pub fn resolve_endpoint_for(
    debug_assertions: bool,
    runtime_env: Option<&str>,
    compile_env: Option<&str>,
) -> String {
    let runtime = normalize_endpoint(runtime_env.unwrap_or_default());
    if debug_assertions && !runtime.is_empty() {
        return runtime;
    }
    normalize_endpoint(compile_env.unwrap_or(DEFAULT_ENDPOINT))
}

fn normalize_endpoint(value: &str) -> String {
    value.trim().trim_end_matches('/').to_string()
}

fn normalize_path(path: &str) -> String {
    if path.starts_with('/') {
        path.to_string()
    } else {
        format!("/{path}")
    }
}
