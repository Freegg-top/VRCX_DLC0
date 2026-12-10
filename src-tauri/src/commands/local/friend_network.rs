#![allow(non_snake_case)]

use tauri::State;

use vrcx_0_contracts::friend_network::{
    FriendNetworkAnalysisOutput, FriendNetworkAnalysisSaveInput, FriendNetworkMetUserOutput,
};
use vrcx_0_core::OwnerId;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

/// 「好友的好友」日志池：当前账号同房遇到过的玩家。
///
/// owner 由后端从认证会话取，不信任前端传参；`ownerUserIds` 显式给出时
/// 跨账号合并（None / 空 = 当前活跃会话）。
#[tauri::command]
#[specta::specta]
pub async fn app__friend_network_met_users_get(
    state: State<'_, AppState>,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<FriendNetworkMetUserOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend network met users get", move || {
        local_data.friend_network_met_users_get(owner_user_ids)
    })
    .await
}

/// 读取已持久化的「好友的好友」反查结果。
///
/// `ownerUserIds` 显式给出时跨账号合并（None / 空 = 当前活跃会话）。
#[tauri::command]
#[specta::specta]
pub async fn app__friend_network_analysis_get(
    state: State<'_, AppState>,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<FriendNetworkAnalysisOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend network analysis get", move || {
        local_data.friend_network_analysis_get(owner_user_ids)
    })
    .await
}

/// 保存一次反查结果；`lastFetchedAt` 由后端写入，返回 null。
///
/// `ownerUserId` 显式给出时写到该账号的分表（聚焦非活跃账号的保存）；
/// None = 当前活跃会话（旧行为）。
#[tauri::command]
#[specta::specta]
pub async fn app__friend_network_analysis_save(
    state: State<'_, AppState>,
    input: FriendNetworkAnalysisSaveInput,
    owner_user_id: Option<OwnerId>,
) -> Result<(), AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend network analysis save", move || {
        local_data.friend_network_analysis_save(input, owner_user_id)
    })
    .await
}
