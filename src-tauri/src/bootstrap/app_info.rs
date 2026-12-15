//! 桌面/移动共用的宿主信息、日志初始化与构建期元数据。
//!
//! 这些函数只依赖 `vrcx-0-platform` 与 `rustls`，没有 Tauri 插件或桌面 API，
//! 因此从 `setup.rs`（桌面壳）里抽出来，移动端壳也能直接用。

use std::path::PathBuf;
use tracing::Level;
use tracing_subscriber::filter::filter_fn;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::Layer;

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

fn should_capture_gui_error(level: &Level, target: &str) -> bool {
    level == &Level::ERROR
        && (target == "vrcx_0" || target.starts_with("vrcx_0::") || target.starts_with("vrcx_0_"))
}

pub fn init_error_logging(app_data: Option<PathBuf>) {
    let Some(app_data) = app_data.or_else(vrcx_0_platform::error_log::default_app_data_dir) else {
        return;
    };

    let default_panic_hook = std::panic::take_hook();
    let panic_app_data = app_data.clone();
    std::panic::set_hook(Box::new(move |panic_info| {
        vrcx_0_platform::error_log::append_panic_error_log_with_version(
            &panic_app_data,
            panic_info,
            APP_VERSION,
        );
        default_panic_hook(panic_info);
    }));

    let tracing_app_data = app_data;
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::fmt::layer().with_filter(
                tracing_subscriber::EnvFilter::try_from_default_env()
                    .unwrap_or_else(|_| "vrcx_0=info".into()),
            ),
        )
        .with(
            tracing_subscriber::fmt::layer()
                .with_ansi(false)
                .with_writer(move || {
                    vrcx_0_platform::error_log::ErrorLogWriter::new_with_version(
                        tracing_app_data.clone(),
                        APP_VERSION,
                    )
                })
                .with_filter(filter_fn(|metadata| {
                    should_capture_gui_error(metadata.level(), metadata.target())
                })),
        )
        .init();
}

pub fn init_tls_crypto_provider() {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
}

// 桌面只给 `tauri-plugin-updater` 用；移动端第 1 波做 APK 更新校验时也会用
// （见 `mobile::updater`），所以函数本身保留在两套目标里，只是移动端暂未引用。
//
// 编译期没有配置公钥时必须返回 `None`：`tauri-plugin-updater` 在没被显式覆盖时
// 会用 `tauri.conf.json` 的 `plugins.updater.pubkey`，而以前退回的占位串会让
// base64 解码在安装校验时失败（`Invalid symbol 95, offset 5`）。
#[cfg_attr(mobile, allow(dead_code))]
pub fn updater_public_key() -> Option<String> {
    configured_updater_public_key(option_env!("TAURI_UPDATER_PUBLIC_KEY"))
}

/// 历史占位串：曾经被当作公钥传给更新器插件，现在一律视为「未配置」。
const UPDATER_PUBLIC_KEY_PLACEHOLDER: &str = "TAURI_UPDATER_PUBLIC_KEY_NOT_CONFIGURED";

fn configured_updater_public_key(raw: Option<&str>) -> Option<String> {
    let value = raw?.trim();
    if value.is_empty() || value == UPDATER_PUBLIC_KEY_PLACEHOLDER {
        return None;
    }
    Some(value.to_string())
}

pub fn app_update_build_label() -> String {
    option_env!("VRCX_0_BUILD_LABEL")
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

pub fn app_update_build_badge() -> String {
    option_env!("VRCX_0_BUILD_BADGE")
        .unwrap_or("")
        .trim()
        .to_string()
}

pub fn app_update_check_disabled() -> bool {
    option_env!("VRCX_0_DISABLE_UPDATE_CHECK") == Some("1")
}

#[cfg(test)]
mod tests {
    use super::{configured_updater_public_key, should_capture_gui_error};
    use tracing::Level;

    #[test]
    fn a_missing_updater_public_key_falls_back_to_the_plugin_configuration() {
        assert_eq!(configured_updater_public_key(None), None);
        assert_eq!(configured_updater_public_key(Some("")), None);
        assert_eq!(configured_updater_public_key(Some("   \n\t")), None);
        // 旧占位串绝不能再被当成公钥（那正是安装校验失败的根因）。
        assert_eq!(
            configured_updater_public_key(Some("TAURI_UPDATER_PUBLIC_KEY_NOT_CONFIGURED")),
            None
        );
        assert_eq!(
            configured_updater_public_key(Some("  TAURI_UPDATER_PUBLIC_KEY_NOT_CONFIGURED  ")),
            None
        );
    }

    #[test]
    fn a_configured_updater_public_key_is_trimmed_and_returned() {
        let key = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IERFNTJGOEE3N0RGMkQyOTEK";
        assert_eq!(
            configured_updater_public_key(Some(key)).as_deref(),
            Some(key)
        );
        assert_eq!(
            configured_updater_public_key(Some(&format!(" {key} "))).as_deref(),
            Some(key)
        );
    }

    #[test]
    fn gui_error_log_captures_only_own_error_targets() {
        for target in [
            "vrcx_0",
            "vrcx_0::bootstrap::adapters",
            "vrcx_0_application",
            "vrcx_0_application::auth",
        ] {
            assert!(should_capture_gui_error(&Level::ERROR, target), "{target}");
        }

        for target in [
            "rustls_platform_verifier::verification::windows",
            "tauri_plugin_updater::updater",
            "tauri_runtime_wry",
            "vrcx_0x",
            "vrcx",
        ] {
            assert!(!should_capture_gui_error(&Level::ERROR, target), "{target}");
        }

        for level in [Level::WARN, Level::INFO, Level::DEBUG, Level::TRACE] {
            assert!(!should_capture_gui_error(
                &level,
                "vrcx_0::bootstrap::adapters"
            ));
        }
    }
}
