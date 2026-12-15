#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_application_realtime::{resolve_repair_owner, FriendNumberRepairOutput};

use crate::error::AppError;
use crate::state::AppState;

/// 按 VRChat 官方好友序（`currentUser.friends` 的顺序）重编好友序号。
///
/// - 只能修「自己的账号」：没有活跃会话直接拒绝（`NoActiveSession`）；账号 id
///   拿不到时同样拒绝（`resolve_repair_owner`）；
/// - `actingUserId` 为空 / 与活跃账号相同 → 修活跃账号；指向另一个已保存账号
///   → 以该账号的隔离凭据取官方好友序并修它自己的名册（未保存 / 凭据缺失的
///   账号会被动作身份适配器拒绝，不会误改别人的数据）；
/// - 拿不到完整的官方好友序（请求失败、`friends` 缺失或为空）整体报错，不做
///   部分重编；成功返回 `{ total, renumbered, appended, orderedCount }`。
#[tauri::command]
#[specta::specta]
pub async fn app__friend_numbers_repair(
    state: State<'_, AppState>,
    acting_user_id: String,
) -> Result<FriendNumberRepairOutput, AppError> {
    // owner 缺失就拒绝：没有活跃会话时不需要（也不能）猜一个账号去改号。
    let scope = state
        .runtime_host()
        .require_active_scope("Repairing friend numbers")?;
    let owner = resolve_repair_owner(&scope.current_user_id, &acting_user_id)?;
    Ok(state
        .runtime_host()
        .social()
        .friend_numbers_repair(Some(owner))
        .await?)
}
