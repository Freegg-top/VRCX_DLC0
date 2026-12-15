#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_application::profile::{
    AppUpdateChannel, AppUpdateDownloadStatusSnapshot, AppUpdateReleaseSnapshot,
    AppUpdateStatusSnapshot,
};
use vrcx_0_application_core::UpdaterMetadata;

use crate::error::AppError;
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub async fn app__app_update_check_run(
    state: State<'_, AppState>,
) -> Result<AppUpdateStatusSnapshot, AppError> {
    Ok(state.runtime_host().check_for_app_update().await)
}

#[tauri::command]
#[specta::specta]
pub async fn app__app_update_release_get(
    state: State<'_, AppState>,
    channel: AppUpdateChannel,
) -> Result<Option<AppUpdateReleaseSnapshot>, AppError> {
    state
        .runtime_host()
        .latest_app_update_release_for_channel(channel)
        .await
        .map_err(AppError::from)
}

#[tauri::command(async)]
#[specta::specta]
pub fn app__app_update_download_status_get(
    state: State<'_, AppState>,
) -> AppUpdateDownloadStatusSnapshot {
    state.runtime_host().app_update_download_status()
}

/// 只下载、不安装：用户的「下载」按钮。下载完成后等
/// `app__app_update_install_confirm` 安装。
#[tauri::command]
#[specta::specta]
pub async fn app__app_update_download_start(
    state: State<'_, AppState>,
    version: String,
) -> Result<AppUpdateDownloadStatusSnapshot, AppError> {
    state
        .runtime_host()
        .download_app_update(&version)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__app_update_install_confirm(
    state: State<'_, AppState>,
    version: String,
) -> Result<UpdaterMetadata, AppError> {
    state
        .runtime_host()
        .install_app_update(&version)
        .await
        .map_err(AppError::from)
}

/// 取消正在进行的下载：真的中止后端请求，下载状态复位成 idle（不是错误）。
/// 没有在下载时是幂等的空操作。
#[tauri::command(async)]
#[specta::specta]
pub fn app__app_update_download_cancel(
    state: State<'_, AppState>,
) -> AppUpdateDownloadStatusSnapshot {
    state.runtime_host().cancel_app_update_download()
}
