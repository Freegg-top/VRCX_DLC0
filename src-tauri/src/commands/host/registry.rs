#![allow(non_snake_case)]

use crate::commands::blocking::run_blocking;
use crate::{error::AppError, state::AppState};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use vrcx_0_core::OwnerId;
use vrcx_0_host_desktop::vrchat_registry;

use vrcx_0_host_desktop::host_capabilities::{require_host_capability, HostCapability};

#[tauri::command]
#[specta::specta]
pub async fn app__delete_vrchat_registry_folder(app_handle: AppHandle) -> Result<(), AppError> {
    require_host_capability(HostCapability::RegistryPrefs)?;
    let confirmed = super::dialog::show_message(
        app_handle
            .dialog()
            .message("Delete the VRChat registry preferences folder? This cannot be undone.")
            .title("Delete VRChat registry preferences")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Delete".into(),
                "Cancel".into(),
            )),
    )
    .await;
    if !confirmed {
        return Err(AppError::Custom(
            "VRChat registry folder delete was cancelled.".into(),
        ));
    }
    Ok(vrchat_registry::delete_registry_folder()?)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_group_order_get(
    state: State<'_, AppState>,
    acting_user_id: Option<OwnerId>,
) -> Result<Vec<String>, AppError> {
    require_host_capability(HostCapability::RegistryPrefs)?;
    // 读路径降级：没有内部会话时返回空列表（明确空状态），不报错。
    let scope = match state
        .runtime_host()
        .require_active_scope("Reading the in-game group order")
    {
        Ok(scope) => scope,
        Err(vrcx_0_composition::Error::NoActiveSession(_)) => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    // 群组顺序是本地注册表里按账号 id 分键的数据：聚焦副号时读写副号的键。
    let owner_user_id = registry_owner_user_id(&scope.current_user_id, acting_user_id.as_ref());
    run_blocking("group order read", move || {
        vrchat_registry::get_group_order(&owner_user_id)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_group_order_set(
    state: State<'_, AppState>,
    group_ids: Vec<String>,
    acting_user_id: Option<OwnerId>,
) -> Result<bool, AppError> {
    require_host_capability(HostCapability::RegistryPrefs)?;
    let scope = state
        .runtime_host()
        .require_active_scope("Saving the in-game group order")?;
    // 群组顺序是本地注册表里按账号 id 分键的数据：聚焦副号时读写副号的键。
    let owner_user_id = registry_owner_user_id(&scope.current_user_id, acting_user_id.as_ref());
    run_blocking("group order write", move || {
        vrchat_registry::set_group_order(&owner_user_id, &group_ids)
    })
    .await
}

/// `actingUserId` 指向其他已保存账号时用该账号的 id，否则用活跃会话 id。
fn registry_owner_user_id(active_user_id: &str, acting_user_id: Option<&OwnerId>) -> String {
    vrcx_0_application::accounts::acting_target(acting_user_id, active_user_id)
        .map(|owner| owner.as_str().to_string())
        .unwrap_or_else(|| active_user_id.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn app__set_vrchat_registry_key(
    key: String,
    value: serde_json::Value,
    type_int: i32,
) -> Result<bool, AppError> {
    require_host_capability(HostCapability::RegistryPrefs)?;
    vrchat_registry::validate_registry_entry(&key, &value, type_int)?;
    run_blocking("registry key write", move || {
        vrchat_registry::set_registry_key(&key, &value, type_int)
    })
    .await
}

/// 读单个 VRChat 注册表键（物品栏位分组等按账号 id 分键的本地数据）。
/// 键不存在时返回 `null`，不报错。
#[tauri::command]
#[specta::specta]
pub async fn app__get_vrchat_registry_key(key: String) -> Result<serde_json::Value, AppError> {
    require_host_capability(HostCapability::RegistryPrefs)?;
    run_blocking("registry key read", move || {
        vrchat_registry::get_registry_key(&key)
    })
    .await
}
