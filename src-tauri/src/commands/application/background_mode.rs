#![allow(non_snake_case)]

#[cfg(not(target_os = "android"))]
use tauri::AppHandle;
use tauri::State;

#[cfg(not(target_os = "android"))]
use crate::bootstrap;
use crate::error::AppError;
use crate::state::AppState;
#[cfg(not(target_os = "android"))]
use vrcx_0_application_core::BackendRuntimeSnapshot;
use vrcx_0_composition::BackendRuntimeCombinedSnapshot;

// 桌面专属：进入后台模式依赖主窗口/托盘生命周期。
#[cfg(not(target_os = "android"))]
#[tauri::command]
#[specta::specta]
pub async fn app__start_background_mode(
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<BackendRuntimeSnapshot, AppError> {
    bootstrap::start_background_mode_for_current_session(&app_handle, &state).await
}

// 共用：移动端冷启动用它一次性水合运行时会话、好友名册等快照。
#[tauri::command(async)]
#[specta::specta]
pub fn app__backend_runtime_combined_snapshot_get(
    state: State<'_, AppState>,
) -> Result<BackendRuntimeCombinedSnapshot, AppError> {
    Ok(state.runtime_host().backend_runtime_combined_snapshot())
}

// 桌面专属：主窗口重建只存在于桌面壳。
#[cfg(not(target_os = "android"))]
#[tauri::command]
#[specta::specta]
pub fn app__ensure_main_window(app_handle: AppHandle) -> Result<(), AppError> {
    bootstrap::ensure_main_window(&app_handle)
        .map_err(|error| AppError::Custom(format!("ensure main window: {error}")))
}
