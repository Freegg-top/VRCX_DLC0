#![allow(non_snake_case)]

use tauri::State;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

use vrcx_0_contracts::local_moderation::LocalModerationOutput;
use vrcx_0_core::OwnerId;

#[tauri::command(async)]
#[specta::specta]
pub fn app__local_moderation_get(
    state: State<'_, AppState>,
    owner_user_id: OwnerId,
    user_id: String,
) -> Result<Option<LocalModerationOutput>, AppError> {
    state
        .runtime_host()
        .local_data()
        .local_moderation_get(owner_user_id, user_id)
        .map_err(AppError::from)
}

/// 屏蔽 / 静音列表。
///
/// `ownerUserIds` 显式给出时跨账号合并（同一目标用户只出一行，标志取并集）；
/// None / 空 = 命令传入的 `ownerUserId`（与改造前完全一致）。
#[tauri::command]
#[specta::specta]
pub async fn app__local_moderation_list(
    state: State<'_, AppState>,
    owner_user_id: OwnerId,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<LocalModerationOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("local moderation list", move || {
        local_data.local_moderation_list(owner_user_id, owner_user_ids)
    })
    .await
}
