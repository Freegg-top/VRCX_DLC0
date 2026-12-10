#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_application::social::{RoomMutualCountsEntry, RoomMutualCountsInput};

use crate::error::AppError;
use crate::state::AppState;

/// 房内玩家共同好友/共同群组计数批量查询。
/// 缓存与限速语义由应用层 RoomMutualCountsRuntime 保证。
#[tauri::command]
#[specta::specta]
pub async fn app__room_mutual_counts_get(
    state: State<'_, AppState>,
    input: RoomMutualCountsInput,
) -> Result<Vec<RoomMutualCountsEntry>, AppError> {
    Ok(state.runtime_host().room_mutual_counts(input).await?)
}
