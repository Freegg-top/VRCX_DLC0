#![allow(non_snake_case)]

pub use vrcx_0_host_desktop::app_icon::{AppIconMode, AppIconState, AppIconWarning};

#[cfg(windows)]
use std::path::PathBuf;

use tauri::{AppHandle, State};

use crate::error::AppError;
use crate::state::AppState;
#[cfg(windows)]
use vrcx_0_contracts::ConfigWriteEntry;
#[cfg(not(windows))]
use vrcx_0_host_desktop::app_icon::APP_ICON_UNSUPPORTED_PLATFORM_MESSAGE;
#[cfg(windows)]
use vrcx_0_host_desktop::app_icon::{
    self, AppIconRuntime, ShortcutApplyResult, APP_ICON_CUSTOM_SOURCE_CONFIG_KEY,
    APP_ICON_INVALID_IMAGE_MESSAGE, APP_ICON_MODE_CONFIG_KEY, APP_ICON_NO_CUSTOM_ICON_MESSAGE,
};

#[cfg(windows)]
static APP_ICON_OPERATION: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// 图标应用操作串行化：设置模式、选图、启动时重新套用快捷方式都走这把锁，
/// 避免「生成文件 → 写配置 → 更新运行时 → 应用」这几步被并发操作交错
/// （例如连续点两次、或启动任务与用户操作同时进行）。这把锁只做串行化，
/// 获取它的时候不持有其它锁。
#[cfg(windows)]
pub(crate) fn lock_app_icon_operation() -> std::sync::MutexGuard<'static, ()> {
    APP_ICON_OPERATION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(not(windows))]
fn default_icon_state() -> AppIconState {
    AppIconState {
        mode: AppIconMode::Default,
        custom_source_path: None,
        custom_preview_data_url: None,
        shortcut_count: 0,
        warning: None,
    }
}

#[cfg(windows)]
fn icon_state(app_icon: &AppIconRuntime, warning: Option<AppIconWarning>) -> AppIconState {
    let mode = app_icon.mode();
    AppIconState {
        mode,
        // 只要选过自定义图标就返回来源路径（与当前模式无关）：
        // 设置页在「默认 / 透明 / 浅色」模式下也要显示自定义项的文件名。
        custom_source_path: app_icon.custom_source_path(),
        custom_preview_data_url: app_icon.custom_preview_data_url(),
        shortcut_count: app_icon.shortcut_count(),
        warning,
    }
}

#[cfg(windows)]
fn map_icon_error(error: app_icon::AppIconError) -> AppError {
    match error {
        app_icon::AppIconError::InvalidImage => {
            AppError::Custom(APP_ICON_INVALID_IMAGE_MESSAGE.to_string())
        }
        app_icon::AppIconError::Io(error) => AppError::Io(error),
    }
}

#[cfg(windows)]
fn apply_shortcuts(app_icon: &AppIconRuntime, mode: AppIconMode) -> ShortcutApplyResult {
    let executable = match std::env::current_exe() {
        Ok(path) => path,
        Err(error) => {
            tracing::warn!(%error, "failed to resolve the application executable for shortcuts");
            return ShortcutApplyResult {
                updated: 0,
                failed: true,
            };
        }
    };
    app_icon::apply_shortcut_icons(mode, &executable, app_icon.app_data_dir())
}

#[cfg(windows)]
fn apply_decoded_window_icon(
    window: &tauri::WebviewWindow,
    window_handle: isize,
    icon: app_icon::DecodedIcon,
) -> bool {
    let icon_applied = vrcx_0_host_desktop::window_icon::apply_window_icon_image(
        window_handle,
        icon.width,
        icon.height,
        &icon.rgba,
    );
    let set_icon_ok = match window.set_icon(tauri::image::Image::new_owned(
        icon.rgba,
        icon.width,
        icon.height,
    )) {
        Ok(()) => true,
        Err(error) => {
            tracing::warn!(%error, "failed to call set_icon on the main window");
            false
        }
    };
    icon_applied && set_icon_ok
}

#[cfg(windows)]
fn apply_window_icon(app_handle: &AppHandle, app_icon: &AppIconRuntime) -> bool {
    use tauri::Manager;

    let Some(window) = app_handle.get_webview_window("main") else {
        tracing::debug!("main window is not available; skipping window icon update");
        return true;
    };
    let window_handle = match window.hwnd() {
        Ok(handle) => handle.0 as isize,
        Err(error) => {
            tracing::warn!(%error, "failed to resolve the main window handle for the app icon");
            return false;
        }
    };
    match app_icon.mode() {
        AppIconMode::Default => {
            let icon = match tauri::image::Image::from_app_icon_resource(256) {
                Ok(icon) => icon,
                Err(error) => {
                    tracing::warn!(%error, "failed to load the embedded default app icon");
                    return false;
                }
            };
            let set_icon_ok = match window.set_icon(icon) {
                Ok(()) => true,
                Err(error) => {
                    tracing::warn!(%error, "failed to call set_icon with the default app icon");
                    false
                }
            };
            let resource_ok = vrcx_0_host_desktop::window_icon::apply_window_icon(window_handle);
            set_icon_ok && resource_ok
        }
        AppIconMode::Transparent => match app_icon::transparent_window_icon() {
            Some(icon) => apply_decoded_window_icon(&window, window_handle, icon),
            None => {
                tracing::warn!("failed to decode the embedded transparent app icon");
                false
            }
        },
        AppIconMode::Light => match app_icon::light_window_icon() {
            Some(icon) => apply_decoded_window_icon(&window, window_handle, icon),
            None => {
                tracing::warn!("failed to decode the embedded light app icon");
                false
            }
        },
        AppIconMode::Custom => match app_icon.custom_window_icon() {
            Some(icon) => apply_decoded_window_icon(&window, window_handle, icon),
            None => {
                tracing::warn!("custom app icon is unavailable");
                false
            }
        },
    }
}

#[cfg(windows)]
fn apply_icon_mode(app_handle: &AppHandle, state: &AppState) -> AppIconState {
    let app_icon = state.runtime_host().app_icon();
    let mode = app_icon.mode();
    let window_ok = apply_window_icon(app_handle, app_icon);
    let tray_ok =
        crate::commands::host::window::refresh_tray_icon_for_current_state(app_handle, app_icon);
    let shortcut_result = apply_shortcuts(app_icon, mode);
    app_icon.set_shortcut_count(shortcut_result.updated);

    let warning = if shortcut_result.failed {
        Some(AppIconWarning::ShortcutUpdateFailed)
    } else if !window_ok {
        Some(AppIconWarning::WindowIconFailed)
    } else if !tray_ok {
        Some(AppIconWarning::TrayIconFailed)
    } else {
        None
    };
    icon_state(app_icon, warning)
}

#[tauri::command(async)]
#[specta::specta]
#[allow(unused_variables)]
pub fn app__app_icon_get(state: State<'_, AppState>) -> AppIconState {
    #[cfg(not(windows))]
    {
        default_icon_state()
    }
    #[cfg(windows)]
    {
        icon_state(state.runtime_host().app_icon(), None)
    }
}

#[tauri::command]
#[specta::specta]
pub async fn app__app_icon_set(
    app_handle: AppHandle,
    mode: AppIconMode,
) -> Result<AppIconState, AppError> {
    #[cfg(not(windows))]
    {
        let _ = (app_handle, mode);
        Err(AppError::Custom(
            APP_ICON_UNSUPPORTED_PLATFORM_MESSAGE.to_string(),
        ))
    }
    #[cfg(windows)]
    {
        crate::commands::blocking::run_blocking("set app icon", move || {
            use tauri::Manager;

            let _operation = lock_app_icon_operation();
            let state = app_handle.state::<AppState>();
            let app_icon = state.runtime_host().app_icon();
            if mode == AppIconMode::Custom && !app_icon.has_custom_icon() {
                return Err(AppError::Custom(
                    APP_ICON_NO_CUSTOM_ICON_MESSAGE.to_string(),
                ));
            }
            state
                .runtime_host()
                .config_set_values(vec![ConfigWriteEntry {
                    key: APP_ICON_MODE_CONFIG_KEY.to_string(),
                    value: mode.as_config_value().to_string(),
                }])?;
            app_icon.set_mode(mode);
            Ok(apply_icon_mode(&app_handle, &state))
        })
        .await
    }
}

#[tauri::command]
#[specta::specta]
pub async fn app__app_icon_pick_custom(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<AppIconState, AppError> {
    #[cfg(not(windows))]
    {
        let _ = (app_handle, state, path);
        Err(AppError::Custom(
            APP_ICON_UNSUPPORTED_PLATFORM_MESSAGE.to_string(),
        ))
    }
    #[cfg(windows)]
    {
        use tauri::Manager;

        let selected_path = match path {
            Some(path) => Some(PathBuf::from(path)),
            None => {
                use tauri_plugin_dialog::DialogExt;

                let result = super::dialog::pick_file(
                    app_handle
                        .dialog()
                        .file()
                        .add_filter("Image Files", &["png", "jpg", "jpeg", "ico", "webp", "bmp"]),
                )
                .await;
                result.map(|file_path| match file_path {
                    tauri_plugin_dialog::FilePath::Path(path) => path,
                    other => PathBuf::from(other.to_string()),
                })
            }
        };
        let Some(selected_path) = selected_path else {
            return Ok(icon_state(state.runtime_host().app_icon(), None));
        };
        let app_icon = state.runtime_host().app_icon().clone();
        crate::commands::blocking::run_blocking::<AppIconState, AppError>(
            "pick custom app icon",
            move || {
                let _operation = lock_app_icon_operation();
                vrcx_0_host_desktop::app_icon::validate_custom_icon_source(&selected_path)
                    .map_err(map_icon_error)?;
                app_icon::generate_custom_icon(&selected_path, app_icon.app_data_dir())
                    .map_err(map_icon_error)?;
                let source_path = selected_path.to_string_lossy().to_string();
                let state = app_handle.state::<AppState>();
                state.runtime_host().config_set_values(vec![
                    ConfigWriteEntry {
                        key: APP_ICON_MODE_CONFIG_KEY.to_string(),
                        value: AppIconMode::Custom.as_config_value().to_string(),
                    },
                    ConfigWriteEntry {
                        key: APP_ICON_CUSTOM_SOURCE_CONFIG_KEY.to_string(),
                        value: source_path.clone(),
                    },
                ])?;
                app_icon.set_custom_icon_chosen(source_path);
                Ok(apply_icon_mode(&app_handle, &state))
            },
        )
        .await
    }
}
