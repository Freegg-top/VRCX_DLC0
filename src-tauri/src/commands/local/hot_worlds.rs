#![allow(non_snake_case)]

use tauri::State;

use vrcx_0_contracts::hot_worlds::{HotWorldFriendDetailOutput, HotWorldOutput};

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

/// 「热门世界」榜单：好友们最近扎堆访问的世界（Top 20）。
///
/// owner 由后端从认证会话取，不信任前端传参。
#[tauri::command]
#[specta::specta]
pub async fn app__hot_worlds_get(
    state: State<'_, AppState>,
    days: i64,
) -> Result<Vec<HotWorldOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("hot worlds get", move || local_data.hot_worlds_get(days)).await
}

/// 「热门世界」好友详情：某个世界里访问过的好友名单。
#[tauri::command]
#[specta::specta]
pub async fn app__hot_world_friend_detail(
    state: State<'_, AppState>,
    worldId: String,
    days: i64,
) -> Result<Vec<HotWorldFriendDetailOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("hot world friend detail", move || {
        local_data.hot_world_friend_detail_get(worldId, days)
    })
    .await
}
