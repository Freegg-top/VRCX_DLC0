#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_application::favorites::{
    FavoriteBulkRemoveInput, FavoriteBulkRemoveResult, FavoriteTransferSelectionInput,
    FavoriteTransferSelectionResult,
};
use vrcx_0_core::OwnerId;

use crate::error::AppError;
use crate::state::AppState;

/// 批量移动 / 复制收藏。
///
/// `actingUserId` 为 Some(其他已保存账号) 时以该账号执行：本地写入落该账号的
/// owner 分表、远端请求走该账号的隔离客户端；缺省 / 空 / 与会话账号相同 = 主会话。
#[tauri::command]
#[specta::specta]
pub async fn app__favorites_transfer_selection(
    state: State<'_, AppState>,
    input: FavoriteTransferSelectionInput,
    acting_user_id: Option<OwnerId>,
) -> Result<FavoriteTransferSelectionResult, AppError> {
    state
        .runtime_host()
        .transfer_favorite_selection(input, acting_user_id)
        .await
        .map_err(AppError::from)
}

/// 批量取消收藏；`actingUserId` 语义同 [`app__favorites_transfer_selection`]。
#[tauri::command]
#[specta::specta]
pub async fn app__favorites_remove_selection(
    state: State<'_, AppState>,
    input: FavoriteBulkRemoveInput,
    acting_user_id: Option<OwnerId>,
) -> Result<FavoriteBulkRemoveResult, AppError> {
    state
        .runtime_host()
        .remove_favorite_selection(input, acting_user_id)
        .await
        .map_err(AppError::from)
}
