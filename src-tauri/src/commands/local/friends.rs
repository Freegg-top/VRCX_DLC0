#![allow(non_snake_case)]

use tauri::State;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

use vrcx_0_contracts::friend_log::{
    FriendLogCurrentOutput, FriendLogHistoryEntryInput, FriendLogHistoryQueryInput,
    FriendLogHistoryRowOutput,
};
use vrcx_0_contracts::profile_bio::ProfileBioOutput;
use vrcx_0_contracts::realtime::SelfProfileBioHistoryRow;
use vrcx_0_core::OwnerId;

#[tauri::command]
#[specta::specta]
pub async fn app__friend_log_current_list(
    state: State<'_, AppState>,
    user_id: String,
) -> Result<Vec<FriendLogCurrentOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend log current list", move || {
        local_data.friend_log_current_list(user_id)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn app__friend_log_history_delete(
    state: State<'_, AppState>,
    user_id: String,
    entry: FriendLogHistoryEntryInput,
) -> Result<i64, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend log history delete", move || {
        local_data.friend_log_history_delete(user_id, entry)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn app__friend_log_history_query(
    state: State<'_, AppState>,
    query: FriendLogHistoryQueryInput,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<FriendLogHistoryRowOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend log history query", move || {
        local_data.friend_log_history_query(query, owner_user_ids)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn app__friend_profile_bio_list(
    state: State<'_, AppState>,
    owner_user_id: OwnerId,
) -> Result<Vec<ProfileBioOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend profile bio list", move || {
        local_data.profile_bio_list(owner_user_id)
    })
    .await
}

/// 自身 bio 变更历史（按 owner 账号分表；`limit` 缺省 50，持久化层夹在 1..=200）。
#[tauri::command]
#[specta::specta]
pub async fn app__self_profile_bio_history(
    state: State<'_, AppState>,
    owner_user_id: OwnerId,
    limit: Option<i64>,
) -> Result<Vec<SelfProfileBioHistoryRow>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("self profile bio history", move || {
        local_data.self_profile_bio_history(owner_user_id, limit.unwrap_or(50))
    })
    .await
}
