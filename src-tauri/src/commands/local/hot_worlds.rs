#![allow(non_snake_case)]

use tauri::State;

use vrcx_0_contracts::hot_worlds::{HotWorldFriendDetailOutput, HotWorldOutput};
use vrcx_0_core::OwnerId;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

/// 「热门世界」榜单：好友们最近扎堆访问的世界（Top 20）。
///
/// owner 由后端从认证会话取，不信任前端传参；`ownerUserIds` 显式给出时
/// 跨账号合并（None / 空 = 当前活跃会话）。
#[tauri::command]
#[specta::specta]
pub async fn app__hot_worlds_get(
    state: State<'_, AppState>,
    days: i64,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<HotWorldOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("hot worlds get", move || {
        local_data.hot_worlds_get(days, owner_user_ids)
    })
    .await
}

/// 「热门世界」好友详情：某个世界里访问过的好友名单。
///
/// `ownerUserIds` 显式给出时跨账号合并，返回行带 `ownerUserId` 区分来源。
#[tauri::command]
#[specta::specta]
pub async fn app__hot_world_friend_detail(
    state: State<'_, AppState>,
    worldId: String,
    days: i64,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<HotWorldFriendDetailOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("hot world friend detail", move || {
        local_data.hot_world_friend_detail_get(worldId, days, owner_user_ids)
    })
    .await
}
