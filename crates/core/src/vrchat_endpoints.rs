pub const VRCHAT_API_DEFAULT_ENDPOINT: &str = "https://api.vrchat.cloud/api/1";
pub const VRCHAT_API_HOST: &str = "api.vrchat.cloud";
pub const VRCHAT_FILES_HOST: &str = "files.vrchat.cloud";
pub const VRCHAT_FILES_S3_HOST: &str = "files.vrchat.cloud.s3.amazonaws.com";
pub const VRCHAT_FILES_S3_HOST_PREFIX: &str = "files.vrchat.cloud.";
pub const VRCHAT_ASSETS_HOST: &str = "assets.vrchat.com";
pub const VRCHAT_LEGACY_CLOUDFRONT_HOST: &str = "d348imysud55la.cloudfront.net";
pub const VRCHAT_SITE_ORIGIN: &str = "https://vrchat.com";
pub const VRCHAT_SITE_HOST: &str = "vrchat.com";
pub const VRCHAT_CLOUD_ROOT_HOST: &str = "vrchat.cloud";
pub const VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT: &str = "wss://pipeline.vrchat.cloud";

/// 仅调试版生效：把 VRChat REST 接口指向自定义地址（演示 / 录屏用的本地模拟服务）。
pub const VRCHAT_API_ENDPOINT_ENV: &str = "VRCX_DLC0_VRCHAT_API_ENDPOINT";
/// 仅调试版生效：把 VRChat 实时通道指向自定义地址（演示 / 录屏用的本地模拟服务）。
pub const VRCHAT_WEBSOCKET_ENDPOINT_ENV: &str = "VRCX_DLC0_VRCHAT_WEBSOCKET_ENDPOINT";

/// 运行期使用的 VRChat REST 默认地址：debug 构建下环境变量优先，否则为官方默认常量。
pub fn default_vrchat_api_endpoint() -> String {
    demo_env_endpoint(VRCHAT_API_ENDPOINT_ENV)
        .unwrap_or_else(|| VRCHAT_API_DEFAULT_ENDPOINT.to_string())
}

/// 运行期使用的 VRChat 实时通道默认地址：debug 构建下环境变量优先，否则为官方默认常量。
pub fn default_vrchat_websocket_endpoint() -> String {
    demo_env_endpoint(VRCHAT_WEBSOCKET_ENDPOINT_ENV)
        .unwrap_or_else(|| VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT.to_string())
}

/// 调试版 REST 覆盖地址的 host（供主机校验 / 白名单放行）；release 或未设置环境变量时为 `None`。
pub fn demo_endpoint_override_host() -> Option<String> {
    demo_env_endpoint(VRCHAT_API_ENDPOINT_ENV).and_then(|endpoint| endpoint_host(&endpoint))
}

/// 调试版实时通道覆盖地址的 host；release 或未设置环境变量时为 `None`。
pub fn demo_websocket_endpoint_override_host() -> Option<String> {
    demo_env_endpoint(VRCHAT_WEBSOCKET_ENDPOINT_ENV).and_then(|endpoint| endpoint_host(&endpoint))
}

/// 仅调试版生效：宿主用代码设置 VRChat 接口覆盖地址。
///
/// 环境变量在桌面调试版上够用，但安卓应用无法从外部注入环境变量，所以移动宿主
/// 在启动时（例如读完数据目录里的一个 JSON 文件后）用这个入口设置同样的覆盖。
/// 传入 `None` 表示清除对应项。
#[cfg(debug_assertions)]
pub fn set_demo_endpoint_overrides(api: Option<String>, websocket: Option<String>) {
    if let Ok(mut overrides) = demo_endpoint_overrides().lock() {
        overrides.api = api;
        overrides.websocket = websocket;
    }
}

#[cfg(not(debug_assertions))]
pub fn set_demo_endpoint_overrides(_api: Option<String>, _websocket: Option<String>) {}

#[cfg(debug_assertions)]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct DemoEndpointOverrides {
    api: Option<String>,
    websocket: Option<String>,
}

#[cfg(debug_assertions)]
fn demo_endpoint_overrides() -> &'static std::sync::Mutex<DemoEndpointOverrides> {
    static OVERRIDES: std::sync::OnceLock<std::sync::Mutex<DemoEndpointOverrides>> =
        std::sync::OnceLock::new();
    OVERRIDES.get_or_init(|| std::sync::Mutex::new(DemoEndpointOverrides::default()))
}

#[cfg(debug_assertions)]
fn demo_process_override(var: &str) -> Option<String> {
    let overrides = demo_endpoint_overrides().lock().ok()?;
    let endpoint = if var == VRCHAT_API_ENDPOINT_ENV {
        overrides.api.clone()
    } else if var == VRCHAT_WEBSOCKET_ENDPOINT_ENV {
        overrides.websocket.clone()
    } else {
        None
    }?;
    let endpoint = endpoint.trim().trim_end_matches('/');
    if endpoint.is_empty() {
        None
    } else {
        Some(endpoint.to_string())
    }
}

#[cfg(debug_assertions)]
fn demo_env_endpoint(var: &str) -> Option<String> {
    // 宿主设置的覆盖优先于环境变量：安卓上没有环境变量，桌面上两者等价。
    if let Some(endpoint) = demo_process_override(var) {
        return Some(endpoint);
    }
    let endpoint = std::env::var(var).ok()?;
    let endpoint = endpoint.trim().trim_end_matches('/');
    if endpoint.is_empty() {
        None
    } else {
        Some(endpoint.to_string())
    }
}

#[cfg(not(debug_assertions))]
fn demo_env_endpoint(_var: &str) -> Option<String> {
    None
}

fn endpoint_host(endpoint: &str) -> Option<String> {
    let url = url::Url::parse(endpoint).ok()?;
    url.host_str().map(|host| host.to_ascii_lowercase())
}

pub fn normalize_vrchat_api_endpoint(endpoint: Option<&str>) -> String {
    let endpoint = endpoint.unwrap_or("").trim().trim_end_matches('/');
    if endpoint.is_empty() {
        default_vrchat_api_endpoint()
    } else {
        endpoint.to_string()
    }
}

pub fn normalize_vrchat_websocket_endpoint(endpoint: &str) -> String {
    let endpoint = endpoint.trim().trim_end_matches('/');
    if endpoint.is_empty() {
        default_vrchat_websocket_endpoint()
    } else {
        endpoint.to_string()
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Mutex, MutexGuard};

    use super::{
        default_vrchat_api_endpoint, default_vrchat_websocket_endpoint,
        demo_endpoint_override_host, demo_websocket_endpoint_override_host,
        normalize_vrchat_api_endpoint, normalize_vrchat_websocket_endpoint,
        set_demo_endpoint_overrides, VRCHAT_API_DEFAULT_ENDPOINT, VRCHAT_API_ENDPOINT_ENV,
        VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT, VRCHAT_WEBSOCKET_ENDPOINT_ENV,
    };

    /// 环境变量是进程级状态，本模块的测试串行执行，避免相互污染。
    static ENV_LOCK: Mutex<()> = Mutex::new(());

    struct EnvCleanup;

    impl Drop for EnvCleanup {
        fn drop(&mut self) {
            std::env::remove_var(VRCHAT_API_ENDPOINT_ENV);
            std::env::remove_var(VRCHAT_WEBSOCKET_ENDPOINT_ENV);
            set_demo_endpoint_overrides(None, None);
        }
    }

    fn lock_env() -> (MutexGuard<'static, ()>, EnvCleanup) {
        let guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        std::env::remove_var(VRCHAT_API_ENDPOINT_ENV);
        std::env::remove_var(VRCHAT_WEBSOCKET_ENDPOINT_ENV);
        set_demo_endpoint_overrides(None, None);
        (guard, EnvCleanup)
    }

    #[test]
    fn api_endpoint_normalization_preserves_default_trim_and_trailing_slash_rules() {
        let (_guard, _cleanup) = lock_env();
        assert_eq!(
            normalize_vrchat_api_endpoint(None),
            VRCHAT_API_DEFAULT_ENDPOINT
        );
        assert_eq!(
            normalize_vrchat_api_endpoint(Some("  ")),
            VRCHAT_API_DEFAULT_ENDPOINT
        );
        assert_eq!(
            normalize_vrchat_api_endpoint(Some(" https://example.test/api/1/// ")),
            "https://example.test/api/1"
        );
    }

    #[test]
    fn websocket_endpoint_normalization_preserves_default_trim_and_trailing_slash_rules() {
        let (_guard, _cleanup) = lock_env();
        assert_eq!(
            normalize_vrchat_websocket_endpoint(""),
            VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT
        );
        assert_eq!(
            normalize_vrchat_websocket_endpoint("  wss://example.test/// "),
            "wss://example.test"
        );
    }

    #[test]
    fn default_endpoints_use_builtin_constants_without_env_overrides() {
        let (_guard, _cleanup) = lock_env();
        assert_eq!(default_vrchat_api_endpoint(), VRCHAT_API_DEFAULT_ENDPOINT);
        assert_eq!(
            default_vrchat_websocket_endpoint(),
            VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT
        );
        assert_eq!(demo_endpoint_override_host(), None);
        assert_eq!(demo_websocket_endpoint_override_host(), None);
    }

    #[test]
    fn blank_env_overrides_still_fall_back_to_builtin_constants() {
        let (_guard, _cleanup) = lock_env();
        std::env::set_var(VRCHAT_API_ENDPOINT_ENV, "   ");
        std::env::set_var(VRCHAT_WEBSOCKET_ENDPOINT_ENV, "///");
        assert_eq!(default_vrchat_api_endpoint(), VRCHAT_API_DEFAULT_ENDPOINT);
        assert_eq!(
            default_vrchat_websocket_endpoint(),
            VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT
        );
        assert_eq!(demo_endpoint_override_host(), None);
        assert_eq!(demo_websocket_endpoint_override_host(), None);
    }

    #[test]
    fn debug_build_honors_endpoint_env_overrides() {
        let (_guard, _cleanup) = lock_env();
        std::env::set_var(VRCHAT_API_ENDPOINT_ENV, " http://127.0.0.1:8090/api/1/// ");
        std::env::set_var(VRCHAT_WEBSOCKET_ENDPOINT_ENV, " ws://127.0.0.1:8090/ ");

        let api = default_vrchat_api_endpoint();
        let websocket = default_vrchat_websocket_endpoint();
        let api_host = demo_endpoint_override_host();
        let websocket_host = demo_websocket_endpoint_override_host();

        if cfg!(debug_assertions) {
            assert_eq!(api, "http://127.0.0.1:8090/api/1");
            assert_eq!(websocket, "ws://127.0.0.1:8090");
            assert_eq!(api_host.as_deref(), Some("127.0.0.1"));
            assert_eq!(websocket_host.as_deref(), Some("127.0.0.1"));
            assert_eq!(normalize_vrchat_api_endpoint(None), api);
            assert_eq!(normalize_vrchat_api_endpoint(Some("   ")), api);
            assert_eq!(normalize_vrchat_websocket_endpoint(""), websocket);
        } else {
            assert_eq!(api, VRCHAT_API_DEFAULT_ENDPOINT);
            assert_eq!(websocket, VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT);
            assert_eq!(api_host, None);
            assert_eq!(websocket_host, None);
            assert_eq!(normalize_vrchat_api_endpoint(None), api);
            assert_eq!(normalize_vrchat_websocket_endpoint(""), websocket);
        }
    }

    #[test]
    fn explicit_endpoints_win_over_env_overrides() {
        let (_guard, _cleanup) = lock_env();
        std::env::set_var(VRCHAT_API_ENDPOINT_ENV, "http://127.0.0.1:8090/api/1");
        std::env::set_var(VRCHAT_WEBSOCKET_ENDPOINT_ENV, "ws://127.0.0.1:8090");
        assert_eq!(
            normalize_vrchat_api_endpoint(Some("https://example.test/api/1")),
            "https://example.test/api/1"
        );
        assert_eq!(
            normalize_vrchat_websocket_endpoint("wss://example.test"),
            "wss://example.test"
        );
    }

    #[test]
    fn process_overrides_win_over_env_and_can_be_cleared() {
        let (_guard, _cleanup) = lock_env();
        std::env::set_var(VRCHAT_API_ENDPOINT_ENV, "http://127.0.0.1:8090/api/1");
        std::env::set_var(VRCHAT_WEBSOCKET_ENDPOINT_ENV, "ws://127.0.0.1:8090");
        set_demo_endpoint_overrides(
            Some(" http://10.0.2.2:8090/api/1/// ".to_string()),
            Some(" ws://10.0.2.2:8090/ ".to_string()),
        );

        if cfg!(debug_assertions) {
            assert_eq!(default_vrchat_api_endpoint(), "http://10.0.2.2:8090/api/1");
            assert_eq!(default_vrchat_websocket_endpoint(), "ws://10.0.2.2:8090");
            assert_eq!(demo_endpoint_override_host().as_deref(), Some("10.0.2.2"));
            assert_eq!(
                demo_websocket_endpoint_override_host().as_deref(),
                Some("10.0.2.2")
            );
        } else {
            assert_eq!(default_vrchat_api_endpoint(), VRCHAT_API_DEFAULT_ENDPOINT);
            assert_eq!(
                default_vrchat_websocket_endpoint(),
                VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT
            );
            assert_eq!(demo_endpoint_override_host(), None);
            assert_eq!(demo_websocket_endpoint_override_host(), None);
        }

        // 清除后回到环境变量（debug）或官方默认（release）。
        set_demo_endpoint_overrides(None, None);
        if cfg!(debug_assertions) {
            assert_eq!(default_vrchat_api_endpoint(), "http://127.0.0.1:8090/api/1");
            assert_eq!(default_vrchat_websocket_endpoint(), "ws://127.0.0.1:8090");
        } else {
            assert_eq!(default_vrchat_api_endpoint(), VRCHAT_API_DEFAULT_ENDPOINT);
        }
    }

    #[test]
    fn blank_process_overrides_fall_back_to_env_or_defaults() {
        let (_guard, _cleanup) = lock_env();
        std::env::set_var(VRCHAT_API_ENDPOINT_ENV, "http://127.0.0.1:8090/api/1");
        set_demo_endpoint_overrides(Some("   ".to_string()), Some(String::new()));

        if cfg!(debug_assertions) {
            assert_eq!(default_vrchat_api_endpoint(), "http://127.0.0.1:8090/api/1");
            assert_eq!(
                default_vrchat_websocket_endpoint(),
                VRCHAT_WEBSOCKET_DEFAULT_ENDPOINT
            );
        } else {
            assert_eq!(default_vrchat_api_endpoint(), VRCHAT_API_DEFAULT_ENDPOINT);
        }
    }
}
