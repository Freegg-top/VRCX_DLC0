#![allow(non_snake_case)]

use tauri::State;

use vrcx_0_contracts::watched_users::WatchedUser;
use vrcx_0_core::OwnerId;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

/// 读取关注的非好友玩家列表（owner 由后端从认证会话取，不信任前端传参）。
///
/// `ownerUserIds` 显式给出时跨账号合并（None / 空 = 当前活跃会话）。
#[tauri::command]
#[specta::specta]
pub async fn app__watched_users_list(
    state: State<'_, AppState>,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<WatchedUser>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("watched users list", move || {
        local_data.watched_users_list(owner_user_ids)
    })
    .await
}

/// 把一个非好友玩家加入关注（重复添加仅刷新展示名）。
///
/// `ownerUserId` 指定写到哪个账号的分表；缺省为当前活跃会话。
#[tauri::command]
#[specta::specta]
pub async fn app__watched_users_add(
    state: State<'_, AppState>,
    user_id: String,
    display_name: String,
    owner_user_id: Option<OwnerId>,
) -> Result<WatchedUser, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("watched users add", move || {
        local_data.watched_users_add(user_id, display_name, owner_user_id)
    })
    .await
}

/// 取消关注；返回此前是否在关注列表中。
///
/// `ownerUserId` 指定操作哪个账号的分表；缺省为当前活跃会话。
#[tauri::command]
#[specta::specta]
pub async fn app__watched_users_remove(
    state: State<'_, AppState>,
    user_id: String,
    owner_user_id: Option<OwnerId>,
) -> Result<bool, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("watched users remove", move || {
        local_data.watched_users_remove(user_id, owner_user_id)
    })
    .await
}

/// 切换关注状态；返回切换后的关注状态（true = 已加入关注）。
///
/// `ownerUserId` 指定操作哪个账号的分表；缺省为当前活跃会话。
#[tauri::command]
#[specta::specta]
pub async fn app__watched_users_toggle(
    state: State<'_, AppState>,
    user_id: String,
    display_name: String,
    owner_user_id: Option<OwnerId>,
) -> Result<bool, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("watched users toggle", move || {
        local_data.watched_users_toggle(user_id, display_name, owner_user_id)
    })
    .await
}
