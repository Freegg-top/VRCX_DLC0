//! 桌面壳的启动装配。
//!
//! 只编译桌面目标（`bootstrap/mod.rs` 里 `#[cfg(desktop)] mod setup;`）：里面用到托盘、
//! 窗口状态、deep-link、更新器与自启动等桌面插件。与移动端共用的部分（错误日志、
//! TLS provider、构建期元数据）在 `bootstrap::app_info`。

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use vrcx_0_application_core::RuntimeOperationStatus;

use tauri::{Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::error::AppError;
use crate::state::{AppState, BACKGROUND_MODE_RESUME_ROUTE_STORAGE_KEY};
use vrcx_0_runtime_host_desktop::deep_link::{parse_deep_link, queue_deep_link_action};

use super::adapters::{
    observe_tray_realtime_phase, start_host_services, start_mcp_server_if_enabled,
    TauriDesktopNotifier, TauriUpdaterPort,
};
use super::autostart::{apply_autostart_window_state_if_needed, sync_autostart_from_db};
use super::shared::app_language;
use super::task_executor::TauriRuntimeTaskExecutor;
use super::window::{configure_tray, configure_windows_webview_settings, create_main_window};

#[cfg(target_os = "windows")]
const WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: &str = "--disable-back-forward-cache --disable-domain-reliability --disable-features=AutofillServerCommunication,BackgroundFetch,MediaRouter --disable-file-system --disable-notifications --disable-presentation-api --disable-remote-playback-api --disable-shared-workers --disable-speech-api --force-prefers-no-reduced-motion";

pub fn configure_webview2_environment() {
    #[cfg(target_os = "windows")]
    {
        const KEY: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
        let arguments = append_browser_arguments(
            std::env::var_os(KEY).as_deref(),
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS,
        );
        std::env::set_var(KEY, arguments);
    }
}

#[cfg(target_os = "windows")]
fn append_browser_arguments(
    existing: Option<&std::ffi::OsStr>,
    additional: &str,
) -> std::ffi::OsString {
    let mut arguments = existing.unwrap_or_default().to_os_string();
    if !arguments.is_empty() {
        arguments.push(" ");
    }
    arguments.push(additional);
    arguments
}

fn initialize_app_state(
    app: &tauri::App,
    app_data_dir: vrcx_0_platform::app_paths::AppDataDirResolution,
    updater_port: Arc<TauriUpdaterPort>,
) -> AppState {
    let database_maintenance_cache_dir = match app.path().app_cache_dir() {
        Ok(path) => Some(path),
        Err(error) => {
            tracing::warn!(
                error = %error,
                "failed to resolve Tauri cache directory for database maintenance"
            );
            None
        }
    };
    let error = match AppState::new(
        app_data_dir.clone(),
        database_maintenance_cache_dir.clone(),
        updater_port.clone(),
        Arc::new(TauriRuntimeTaskExecutor),
    ) {
        Ok(state) => return state,
        Err(error) => error,
    };

    if is_database_corruption_error(&error) {
        match quarantine_corrupt_database(&app_data_dir.current_dir) {
            Ok(quarantined) => {
                tracing::error!(
                    error = %error,
                    quarantined = %quarantined.display(),
                    "local database is corrupted; quarantined it to recreate a fresh database"
                );
                match AppState::new(
                    app_data_dir,
                    database_maintenance_cache_dir,
                    updater_port,
                    Arc::new(TauriRuntimeTaskExecutor),
                ) {
                    Ok(state) => {
                        show_blocking_dialog(
                            app,
                            MessageDialogKind::Warning,
                            &format!(
                                "The local database was corrupted and could not be opened.\n\n\
                                 It was moved to:\n{}\n\n\
                                 VRCX_DLC0 created a fresh database; please sign in again.",
                                quarantined.display()
                            ),
                        );
                        return state;
                    }
                    Err(retry_error) => exit_with_startup_error(app, &retry_error),
                }
            }
            Err(quarantine_error) => {
                tracing::error!(
                    error = %quarantine_error,
                    "failed to quarantine the corrupted local database"
                );
            }
        }
    }

    exit_with_startup_error(app, &error)
}

fn is_database_corruption_error(error: &AppError) -> bool {
    let message = error.to_string().to_ascii_lowercase();
    message.contains("malformed") || message.contains("not a database")
}

fn quarantine_corrupt_database(app_data: &std::path::Path) -> std::io::Result<PathBuf> {
    let db_file =
        vrcx_0_platform::app_paths::AppPaths::from_app_data(app_data.to_path_buf()).db_file;
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0);
    let quarantined = appended_path(&db_file, &format!(".corrupt-{timestamp}"));
    std::fs::rename(&db_file, &quarantined)?;
    for suffix in ["-wal", "-shm"] {
        let sidecar = appended_path(&db_file, suffix);
        if sidecar.exists() {
            let _ = std::fs::rename(&sidecar, appended_path(&quarantined, suffix));
        }
    }
    Ok(quarantined)
}

fn appended_path(path: &std::path::Path, suffix: &str) -> PathBuf {
    let mut appended = path.as_os_str().to_os_string();
    appended.push(suffix);
    PathBuf::from(appended)
}

fn exit_with_startup_error(app: &tauri::App, error: &AppError) -> ! {
    tracing::error!(error = %error, "failed to initialize app state");
    show_blocking_dialog(
        app,
        MessageDialogKind::Error,
        &format!("VRCX_DLC0 failed to start.\n\n{error}"),
    );
    std::process::exit(1);
}

const WEBVIEW_DATA_FOLDER_IN_USE_RETRIES: usize = 10;
const WEBVIEW_DATA_FOLDER_IN_USE_RETRY_DELAY: Duration = Duration::from_millis(500);

fn create_startup_main_window(
    app: &tauri::AppHandle,
    proxy_url: Option<&str>,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut attempt = 0;
    loop {
        match create_main_window(app, proxy_url, true) {
            Err(error)
                if attempt < WEBVIEW_DATA_FOLDER_IN_USE_RETRIES
                    && is_webview_data_folder_in_use(error.as_ref()) =>
            {
                attempt += 1;
                tracing::warn!(
                    attempt,
                    "WebView2 user data folder is still held by a previous instance; retrying"
                );
                std::thread::sleep(WEBVIEW_DATA_FOLDER_IN_USE_RETRY_DELAY);
            }
            result => return result,
        }
    }
}

fn is_webview_data_folder_in_use(error: &dyn std::fmt::Display) -> bool {
    let message = error.to_string().to_ascii_lowercase();
    ["hresult(0x80070020)", "hresult(0x800700aa)"]
        .iter()
        .any(|code| message.contains(code))
}

fn exit_with_main_window_error(app: &tauri::App, error: &dyn std::error::Error) -> ! {
    tracing::error!(error = %error, "failed to create the main window");
    show_blocking_dialog(
        app,
        MessageDialogKind::Error,
        &main_window_error_message(error),
    );
    std::process::exit(1);
}

#[cfg(target_os = "windows")]
fn main_window_error_message(error: &dyn std::fmt::Display) -> String {
    format!(
        "VRCX_DLC0 could not open its window.\n\n{error}\n\n\
         VRCX_DLC0 needs the Microsoft Edge WebView2 Runtime. Install or repair it from:\n\
         https://go.microsoft.com/fwlink/p/?LinkId=2124703\n\n\
         Then start VRCX_DLC0 again."
    )
}

#[cfg(not(target_os = "windows"))]
fn main_window_error_message(error: &dyn std::fmt::Display) -> String {
    format!("VRCX_DLC0 could not open its window.\n\n{error}")
}

fn show_blocking_dialog(app: &tauri::App, kind: MessageDialogKind, message: &str) {
    app.dialog()
        .message(message)
        .kind(kind)
        .title("VRCX_DLC0")
        .blocking_show();
}

pub fn setup_app_with_data_dir(
    app: &mut tauri::App,
    app_data_dir: vrcx_0_platform::app_paths::AppDataDirResolution,
) -> Result<(), Box<dyn std::error::Error>> {
    let updater_port = Arc::new(TauriUpdaterPort::new(app.handle().clone()));
    let app_state = initialize_app_state(app, app_data_dir, updater_port);
    let language = app_language(&app_state);
    app.manage(app_state);
    let cache_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("VRCX_DLC0"));
    app.manage(vrcx_0_runtime_host_desktop::RecapAudioRuntime::new(
        cache_dir.join("recap-audio"),
    ));
    app.manage(vrcx_0_runtime_host_desktop::AnnualRecapPreparation::default());

    let state = app.state::<AppState>();
    state
        .runtime_host()
        .set_notification_desktop_notifier(Arc::new(TauriDesktopNotifier::new(
            app.handle().clone(),
        )));
    let _ = state
        .runtime_host()
        .storage_remove(BACKGROUND_MODE_RESUME_ROUTE_STORAGE_KEY);
    state.runtime_host().record_lifecycle_phase(
        "appState",
        RuntimeOperationStatus::Completed,
        "Backend AppState initialized.",
    );
    state.runtime_host().record_sync(
        "startup",
        RuntimeOperationStatus::Running,
        "Tauri setup is wiring runtime services.",
        0,
    );
    if let Err(error) = create_startup_main_window(app.handle(), state.runtime_host().proxy_url()) {
        exit_with_main_window_error(app, error.as_ref());
    }
    super::linux_rendering::start_fallback(app.handle());
    state.runtime_host().record_lifecycle_phase(
        "mainWindow",
        RuntimeOperationStatus::Completed,
        "Main webview window created.",
    );

    configure_windows_webview_settings(app.handle());

    let state = app.state::<AppState>();
    configure_tray(app, &state)?;
    super::tray_shortcut::setup(app.handle(), &state);
    state.runtime_host().record_lifecycle_phase(
        "tray",
        RuntimeOperationStatus::Completed,
        "System tray configured.",
    );
    #[cfg(target_os = "macos")]
    crate::macos_menu::configure_macos_app_menu(app.handle(), &language)?;
    #[cfg(not(target_os = "macos"))]
    let _ = language;
    sync_autostart_from_db(app, &state);
    apply_autostart_window_state_if_needed(app, &state);
    start_host_services(app.handle(), &state);
    observe_tray_realtime_phase(app.handle(), &state);
    start_mcp_server_if_enabled(app.handle());
    wire_deep_links(app.handle());
    #[cfg(unix)]
    exit_on_terminate_signal(app.handle());
    state.runtime_host().record_sync(
        "startup",
        RuntimeOperationStatus::Ready,
        "Backend host services are ready.",
        0,
    );
    #[cfg(target_os = "windows")]
    schedule_shortcut_icon_reapply(app.handle().clone());

    Ok(())
}

/// 启动完成后在后台重新套用快捷方式图标：安装包重建快捷方式后也能纠正回来，
/// 重复执行无副作用。
#[cfg(target_os = "windows")]
fn schedule_shortcut_icon_reapply(app_handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let task = tauri::async_runtime::spawn_blocking(move || {
            let Some(state) = app_handle.try_state::<AppState>() else {
                return;
            };
            // 与用户的「设置图标 / 选图」操作串行，避免启动任务把旧的计数写回去。
            let _operation = crate::commands::host::app_icon::lock_app_icon_operation();
            let app_icon = state.runtime_host().app_icon();
            let executable = match std::env::current_exe() {
                Ok(path) => path,
                Err(error) => {
                    tracing::warn!(
                        %error,
                        "failed to resolve the executable for startup shortcut icon reapply"
                    );
                    return;
                }
            };
            let result = vrcx_0_host_desktop::app_icon::apply_shortcut_icons(
                app_icon.mode(),
                &executable,
                app_icon.app_data_dir(),
            );
            app_icon.set_shortcut_count(result.updated);
            if result.failed {
                tracing::warn!(
                    updated = result.updated,
                    "failed to reapply shortcut icons after startup"
                );
            }
        });
        if let Err(error) = task.await {
            tracing::warn!(%error, "shortcut icon reapply task failed");
        }
    });
}

#[cfg(unix)]
fn exit_on_terminate_signal(app: &tauri::AppHandle) {
    use tokio::signal::unix::{signal, SignalKind};

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut terminate = match signal(SignalKind::terminate()) {
            Ok(terminate) => terminate,
            Err(error) => {
                tracing::warn!(error = %error, "failed to listen for SIGTERM");
                return;
            }
        };
        if terminate.recv().await.is_some() {
            crate::commands::host::window::request_application_exit(&app);
        }
    });
}

fn wire_deep_links(app: &tauri::AppHandle) {
    #[cfg(all(debug_assertions, any(windows, target_os = "linux")))]
    if let Err(error) = app.deep_link().register_all() {
        tracing::warn!(error = %error, "failed to register development deep link schemes");
    }

    match app.deep_link().get_current() {
        Ok(Some(urls)) => {
            for url in urls {
                queue_deep_link_url(app, url.as_str());
            }
        }
        Ok(None) => {}
        Err(error) => {
            tracing::warn!(error = %error, "failed to read launch deep links");
        }
    }

    let app_handle = app.clone();
    app.deep_link().on_open_url(move |event| {
        for url in event.urls() {
            queue_deep_link_url(&app_handle, url.as_str());
        }
    });
}

fn queue_deep_link_url(app: &tauri::AppHandle, value: &str) {
    let Some(action) = parse_deep_link(value) else {
        tracing::warn!(url = %value, "ignored unsupported deep link");
        return;
    };
    let Some(state) = app.try_state::<AppState>() else {
        tracing::warn!(url = %value, "ignored deep link before app state was ready");
        return;
    };
    if state.runtime_host().privacy_lock().is_locked() {
        tracing::info!("dropped deep link while the privacy lock is engaged");
        return;
    }
    queue_deep_link_action(state.pending_deep_links(), action, || {
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            let main_thread_handle = app_handle.clone();
            if let Err(error) = app_handle.run_on_main_thread(move || {
                show_main_window_for_deep_link(&main_thread_handle);
                emit_deep_link_arrived(&main_thread_handle);
            }) {
                tracing::warn!(error = %error, "failed to schedule deep link window restore");
            }
        });
    });
}

fn show_main_window_for_deep_link(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Err(error) =
            super::window::restore_foreground_window_from_background_mode(app, &state)
        {
            tracing::warn!(error = %error, "failed to show main window from deep link");
        }
        return;
    }

    if let Err(error) = super::window::ensure_main_window(app) {
        tracing::warn!(error = %error, "failed to show main window from deep link");
    }
}

fn emit_deep_link_arrived(app: &tauri::AppHandle) {
    if let Err(error) = app.emit("deepLinkArrived", serde_json::json!({})) {
        tracing::warn!(error = %error, "failed to emit deep link wake event");
    }
}

#[cfg(test)]
mod tests {
    use super::is_webview_data_folder_in_use;
    #[cfg(target_os = "windows")]
    use super::{append_browser_arguments, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS};

    #[test]
    fn webview_sharing_violation_is_retried_but_other_webview_errors_are_not() {
        assert!(is_webview_data_folder_in_use(
            &"runtime error: failed to create webview: WebView2 error: WindowsError(Error { code: HRESULT(0x80070020), message: \"in use\" })"
        ));
        assert!(is_webview_data_folder_in_use(
            &"runtime error: failed to create webview: WebView2 error: WindowsError(Error { code: HRESULT(0x800700AA), message: \"La ressource demandée est en cours d’utilisation.\" })"
        ));
        assert!(!is_webview_data_folder_in_use(
            &"runtime error: failed to create webview: WebView2 error: WindowsError(Error { code: HRESULT(0x80070002), message: \"missing\" })"
        ));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn webview2_browser_arguments_preserve_existing_overrides() {
        let arguments = append_browser_arguments(
            Some(std::ffi::OsStr::new("--remote-debugging-port=9222")),
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS,
        );

        assert_eq!(
            arguments,
            std::ffi::OsString::from(format!(
                "--remote-debugging-port=9222 {WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS}"
            ))
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn webview2_browser_arguments_do_not_add_a_leading_separator() {
        assert_eq!(
            append_browser_arguments(None, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS),
            std::ffi::OsString::from(WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS)
        );
    }
}
