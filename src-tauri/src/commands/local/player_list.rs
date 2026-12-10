#![allow(non_snake_case)]

use std::collections::HashMap;
use tauri::State;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

use vrcx_0_application_game::PlayerListSnapshotOutput;
use vrcx_0_contracts::player_list::InstanceActivityRowOutput;
use vrcx_0_contracts::WorldSummaryOutput;
use vrcx_0_core::OwnerId;

#[tauri::command(async)]
#[specta::specta]
pub fn app__player_list_current_snapshot(
    state: State<'_, AppState>,
    current_location: String,
) -> Result<PlayerListSnapshotOutput, AppError> {
    Ok(state
        .runtime_host()
        .current_player_list_snapshot(&current_location))
}

/// 某位玩家的活动日期；`ownerUserIds` 显式给出时跨账号取并集
/// （None / 空 = 当前活跃会话）。
#[tauri::command(async)]
#[specta::specta]
pub fn app__instance_activity_dates_get(
    state: State<'_, AppState>,
    user_id: String,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<String>, AppError> {
    state
        .runtime_host()
        .local_data()
        .instance_activity_dates_get(user_id, owner_user_ids)
        .map_err(AppError::from)
}

/// 好友的活动行；`ownerUserIds` 显式给出时跨账号去重合流
/// （None / 空 = 当前活跃会话）。
#[tauri::command]
#[specta::specta]
pub async fn app__instance_activity_rows_get(
    state: State<'_, AppState>,
    start_date: String,
    end_date: String,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<InstanceActivityRowOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("instance activity rows query", move || {
        local_data.instance_activity_rows_get(start_date, end_date, owner_user_ids)
    })
    .await
}

/// 世界摘要；`ownerUserIds` 显式给出时世界名回退合并各账号日志
/// （None / 空 = 当前活跃会话）。
#[tauri::command(async)]
#[specta::specta]
pub fn app__world_summaries_get(
    state: State<'_, AppState>,
    world_ids: Vec<String>,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<HashMap<String, WorldSummaryOutput>, AppError> {
    state
        .runtime_host()
        .local_data()
        .world_summaries_get(world_ids, owner_user_ids)
        .map_err(AppError::from)
}
