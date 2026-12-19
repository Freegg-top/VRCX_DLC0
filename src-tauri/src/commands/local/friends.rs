#![allow(non_snake_case)]

use tauri::{AppHandle, Manager, State};

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

use vrcx_0_contracts::friend_log::{
    FriendLogCurrentOutput, FriendLogHistoryEntryInput, FriendLogHistoryQueryInput,
    FriendLogHistoryRowOutput,
};
use vrcx_0_contracts::profile_bio::ProfileBioOutput;
use vrcx_0_contracts::realtime::{
    SelfProfileBioHistoryRow, UserBioHistoryRow, UserProfileViewRecord,
};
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

/// 任意玩家的 bio 变更历史（全局表，最新在前；`limit <= 0` / None 用默认 50）。
///
/// 命令注册（`bindings_export.rs`）不在本改动范围内；注册前先关掉未引用告警。
#[tauri::command]
#[specta::specta]
pub async fn app__user_bio_history_list(
    app_handle: AppHandle,
    user_id: String,
    limit: Option<i64>,
) -> Result<Vec<UserBioHistoryRow>, AppError> {
    let local_data = app_handle
        .state::<AppState>()
        .runtime_host()
        .local_data()
        .clone();
    run_blocking("user bio history list", move || {
        local_data.user_bio_history_list(user_id, limit)
    })
    .await
}

/// 任意玩家的 bio 变更历史条数。
#[tauri::command]
#[specta::specta]
pub async fn app__user_bio_history_count(
    app_handle: AppHandle,
    user_id: String,
) -> Result<i64, AppError> {
    let local_data = app_handle
        .state::<AppState>()
        .runtime_host()
        .local_data()
        .clone();
    run_blocking("user bio history count", move || {
        local_data.user_bio_history_count(user_id)
    })
    .await
}

/// 记录一次玩家资料卡查看（首次插入，否则计数 +1 并刷新最近查看时间）。
#[tauri::command]
#[specta::specta]
pub async fn app__user_profile_view_record(
    app_handle: AppHandle,
    user_id: String,
) -> Result<Option<UserProfileViewRecord>, AppError> {
    let local_data = app_handle
        .state::<AppState>()
        .runtime_host()
        .local_data()
        .clone();
    run_blocking("user profile view record", move || {
        local_data.user_profile_view_record(user_id)
    })
    .await
}

/// 读取玩家资料卡本地查看计数；从未查看过返回 None。
#[tauri::command]
#[specta::specta]
pub async fn app__user_profile_view_get(
    app_handle: AppHandle,
    user_id: String,
) -> Result<Option<UserProfileViewRecord>, AppError> {
    let local_data = app_handle
        .state::<AppState>()
        .runtime_host()
        .local_data()
        .clone();
    run_blocking("user profile view get", move || {
        local_data.user_profile_view_get(user_id)
    })
    .await
}
