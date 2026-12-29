//! Tauri 壳的启动装配，按目标拆成桌面 / 通用两层。
//!
//! 桌面专属模块（托盘、窗口状态、deep-link、更新器、自启动、截图协议……）全部
//! `#[cfg(desktop)]`；两根目标都要用的部分：
//! - `app_info`：错误日志 / panic hook、TLS provider、构建期元数据；
//! - `task_executor`：`RuntimeTaskExecutor` 的 Tauri 实现；
//! - `linux_rendering`：内部已按平台 cfg 好（非 Linux 是空实现）。

#[cfg(desktop)]
mod adapters;
mod app_info;
#[cfg(desktop)]
mod autostart;
#[cfg(desktop)]
mod background_delay;
pub(crate) mod linux_rendering;
#[cfg(desktop)]
mod notification;
#[cfg(desktop)]
mod protocol;
#[cfg(desktop)]
mod setup;
#[cfg(desktop)]
mod shared;
#[cfg(desktop)]
pub(crate) mod sidebar_auto_hide;
mod task_executor;
#[cfg(desktop)]
pub(crate) mod tray_shortcut;
#[cfg(desktop)]
mod webview_crash;
#[cfg(target_os = "windows")]
mod webview_visibility;
#[cfg(desktop)]
mod window;

#[cfg(desktop)]
pub(crate) use autostart::request_startup_foreground;
#[cfg(desktop)]
pub(crate) use background_delay::{arm_background_delay, cancel_background_delay};
#[cfg(desktop)]
pub(crate) use notification::{
    show_auth_failure_notification_after_backend_start_error, show_auth_failure_notification_once,
    show_background_mode_started_notification, tray_realtime_reconnecting_label,
};
#[cfg(desktop)]
pub use protocol::{
    background_image_protocol_response, recap_audio_protocol_response,
    screenshot_protocol_response, screenshot_thumbnail_protocol_response,
};
pub(crate) use task_executor::TauriRuntimeTaskExecutor;
// `block_on_runtime_task` 只被桌面命令（`commands::host::window`）使用。
#[cfg(desktop)]
pub(crate) use task_executor::block_on_runtime_task;

pub use app_info::{
    app_update_build_badge, app_update_build_label, app_update_check_disabled, init_error_logging,
    init_tls_crypto_provider,
};
// 只有桌面更新器插件用得上公钥。
#[cfg(desktop)]
pub use app_info::updater_public_key;
#[cfg(desktop)]
pub use setup::{configure_webview2_environment, setup_app_with_data_dir};
#[cfg(desktop)]
pub use window::{
    capture_background_resume_route, destroy_main_window_for_background_mode, ensure_main_window,
    refresh_tray_menu, restore_foreground_window_from_background_mode,
    start_background_mode_for_current_session,
};
#[cfg(desktop)]
pub(crate) use window::{rebuild_main_window, MAIN_WINDOW_STATE_FLAGS};
