#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_application_realtime::{
    resolve_repair_owner, FriendNumberLegacyRestorePreview, FriendNumberLegacyRestoreResult,
};

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

/// 预览「从老版 VRCX 数据库恢复原始好友序号」：只读老库与目标名册，不写库、
/// 不自动执行。`actingUserId` 为空 = 活跃账号；其他账号必须是已保存凭据；
/// 聚合态没有归属账号时拒绝。
#[tauri::command]
#[specta::specta]
pub async fn app__friend_numbers_legacy_restore_preview(
    state: State<'_, AppState>,
    acting_user_id: String,
) -> Result<FriendNumberLegacyRestorePreview, AppError> {
    let scope = state
        .runtime_host()
        .require_active_scope("Previewing legacy friend number restore")?;
    let owner = resolve_repair_owner(&scope.current_user_id, &acting_user_id)?;
    let social = state.runtime_host().social().clone();
    run_blocking("friend numbers legacy restore preview", move || {
        social.friend_numbers_legacy_restore_preview(Some(owner))
    })
    .await
}

/// 从老版 VRCX 数据库恢复某个账号的原始好友序号（显式动作）。
///
/// 先在线备份目标新库，再在单个写事务里只改匹配行的 `friend_number`、只增
/// 不减地推进计数器；老库不可用时直接报错，不复活老库独有好友、不改元数据与
/// 历史表。成功后刷新该账号（含副账号通道）的名册投影。
#[tauri::command]
#[specta::specta]
pub async fn app__friend_numbers_legacy_restore_apply(
    state: State<'_, AppState>,
    acting_user_id: String,
) -> Result<FriendNumberLegacyRestoreResult, AppError> {
    let scope = state
        .runtime_host()
        .require_active_scope("Restoring legacy friend numbers")?;
    let owner = resolve_repair_owner(&scope.current_user_id, &acting_user_id)?;
    let refresh_owner = owner.clone();
    let social = state.runtime_host().social().clone();
    let result = run_blocking("friend numbers legacy restore apply", move || {
        social.friend_numbers_legacy_restore_apply(Some(owner))
    })
    .await?;
    state
        .runtime_host()
        .refresh_friend_number_projections(refresh_owner.as_str());
    Ok(result)
}
