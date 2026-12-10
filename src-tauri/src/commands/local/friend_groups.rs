#![allow(non_snake_case)]

use tauri::State;

use vrcx_0_contracts::friend_groups::{FriendGroupSnapshotOutput, FriendGroupSnapshotSaveInput};
use vrcx_0_core::OwnerId;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

/// 好友分组快照：缓存下来的各玩家分组列表。
///
/// owner 由后端从认证会话取，不信任前端传参；未登录时返回空列表。
/// `ownerUserIds` 显式给出时跨账号合并（分组取并集）。
#[tauri::command]
#[specta::specta]
pub async fn app__friend_groups_snapshot_get(
    state: State<'_, AppState>,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<Vec<FriendGroupSnapshotOutput>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend groups snapshot get", move || {
        local_data.friend_groups_snapshot_get(owner_user_ids)
    })
    .await
}

/// 保存一份好友分组快照；`updatedAt` 由后端写入，返回 null。
///
/// `ownerUserId` 显式给出时写到该账号的分表（聚焦非活跃账号的保存）；
/// None = 当前活跃会话（旧行为）。
#[tauri::command]
#[specta::specta]
pub async fn app__friend_groups_snapshot_save(
    state: State<'_, AppState>,
    input: FriendGroupSnapshotSaveInput,
    owner_user_id: Option<OwnerId>,
) -> Result<(), AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("friend groups snapshot save", move || {
        local_data.friend_groups_snapshot_save(input, owner_user_id)
    })
    .await
}
