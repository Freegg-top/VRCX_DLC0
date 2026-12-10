#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_runtime_host_desktop::{ExternalApiAvatarSearchResponse, ExternalApiExecuteResponse};

use crate::error::AppError;
use crate::state::AppState;

use super::types::{
    ExternalApiAvatarSearchInput, ExternalApiImageInput, ExternalApiUrlInput,
    ExternalApiYoutubeVideoInput, ExternalWebExecuteInput,
};

#[tauri::command]
#[specta::specta]
pub async fn app__external_api_avatar_search_get(
    state: State<'_, AppState>,
    input: ExternalApiAvatarSearchInput,
) -> Result<ExternalApiAvatarSearchResponse, AppError> {
    state
        .runtime_host()
        .external_api()
        .avatar_search(input.url)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__external_api_youtube_video_metadata_get(
    state: State<'_, AppState>,
    input: ExternalApiYoutubeVideoInput,
) -> Result<ExternalApiExecuteResponse, AppError> {
    state
        .runtime_host()
        .external_api()
        .youtube_video_metadata(input.video_id, input.api_key)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__external_api_github_releases_get(
    state: State<'_, AppState>,
    input: ExternalApiUrlInput,
) -> Result<ExternalApiExecuteResponse, AppError> {
    state
        .runtime_host()
        .external_api()
        .github_releases(input.url, input.headers)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__external_api_github_contributors_get(
    state: State<'_, AppState>,
    input: ExternalApiUrlInput,
) -> Result<ExternalApiExecuteResponse, AppError> {
    state
        .runtime_host()
        .external_api()
        .github_contributors(input.url, input.headers)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__external_api_image_data_url_get(
    state: State<'_, AppState>,
    input: ExternalApiImageInput,
) -> Result<ExternalApiExecuteResponse, AppError> {
    state
        .runtime_host()
        .external_api()
        .image_data_url(input.url)
        .await
        .map_err(AppError::from)
}

/// 通用外网执行: 入参 {url, method, headers, body}, 返回 {status, data, raw}。
/// 仅放行 https 地址与 Bearer 授权头, 供 DLCX 云端查询等用户自选服务使用。
#[tauri::command]
#[specta::specta]
pub async fn app__web_execute_external(
    state: State<'_, AppState>,
    input: ExternalWebExecuteInput,
) -> Result<ExternalApiExecuteResponse, AppError> {
    state
        .runtime_host()
        .external_api()
        .web_execute_external(input.url, input.method, input.headers, input.body)
        .await
        .map_err(AppError::from)
}
