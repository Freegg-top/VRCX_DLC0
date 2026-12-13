#![allow(non_snake_case)]

use std::collections::HashMap;

use tauri::State;

use crate::error::AppError;
use crate::state::AppState;
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_core::json::RawJson;
use vrcx_0_core::OwnerId;

use super::types::{
    ProfileThemeCatalogOutput, ProfileThemeCreateRequest, ProfileThemeUpdateInput,
    VrchatCurrentUserBadgeInput, VrchatCurrentUserProfileUpdateInput, VrchatCurrentUserTagsInput,
    VrchatCurrentUserUpdateInput, VrchatUserInput, VrchatUserProfileInput,
};

/// 当前账号的 VRC+ 个人资料主题目录（主题列表 + 当前选中项）。
///
/// 旧版没有独立的列表接口：主题来自 `GET profile/{userId}?asSelf=true`。
/// `actingUserId` 缺省 / 空 / 与活跃账号相同 → 主会话（零回归）；
/// 其他已保存账号 → 该账号隔离客户端（凭据过期返回「该账号凭据已过期，请重新登录」）。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_profile_themes_get(
    state: State<'_, AppState>,
    acting_user_id: Option<OwnerId>,
) -> Result<ProfileThemeCatalogOutput, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .profile_themes(acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

/// 创建 VRC+ 个人资料主题（`POST profile/theme`）。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_profile_theme_create(
    state: State<'_, AppState>,
    input: ProfileThemeCreateRequest,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .create_profile_theme(input, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

/// 更新 VRC+ 个人资料主题（`PUT profile/theme/{themeId}`）。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_profile_theme_update(
    state: State<'_, AppState>,
    input: ProfileThemeUpdateInput,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .update_profile_theme(input, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

/// 删除 VRC+ 个人资料主题（`DELETE profile/theme/{themeId}`）。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_profile_theme_delete(
    state: State<'_, AppState>,
    theme_id: String,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .delete_profile_theme(theme_id, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_user_profile_get(
    state: State<'_, AppState>,
    input: VrchatUserProfileInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .user_profile(input.user_id, input.as_self)
        .await
        .map_err(AppError::from)
}

/// 读取「acting 账号自己」的资料（`GET profile/{userId}?asSelf=true`）。
///
/// 旧版 `getSelfProfile` 同口径；返回原始 `VrchatResponse { status, data }`，
/// 前端用 `unwrapVrchatResponse` 解。该响应是**资料对象**，没有 `tags`，
/// VRC+ 判定读 `hasVrcPlus`（见 `profileHasVrcPlus`）。
/// `actingUserId` 缺省 / 空 / 与活跃账号相同 → 主会话（零回归）；
/// 其他已保存账号 → 该账号隔离客户端（凭据过期返回「该账号凭据已过期，请重新登录」）。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_user_profile_self_get(
    state: State<'_, AppState>,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .self_profile(acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_current_user_profile_update(
    state: State<'_, AppState>,
    input: VrchatCurrentUserProfileUpdateInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .current_user_mutations()
        .update_profile(input)
        .await
        .map_err(AppError::from)
}

/// 读取用户资料（`GET users/{id}`）。
///
/// `actingUserId` 缺省 / 空 / 与活跃账号相同 → 主会话的 user query cache 路径
/// （与本改动之前完全一致，零回归）；其他已保存账号 → 该账号隔离客户端
/// （独立 cookie jar + 该账号 endpoint，凭据过期返回「该账号凭据已过期，请重新登录」）。
/// 多账号聚合 / 聚焦副号时，好友资料卡的远端档案要靠它拿对账号视角。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_user_get(
    state: State<'_, AppState>,
    input: VrchatUserInput,
) -> Result<VrchatResponse, AppError> {
    Ok(state
        .runtime_host()
        .get_user_via_cache(
            input.user_id,
            input.force,
            input.dialog,
            input.is_friend,
            input.acting_user_id,
        )
        .await?)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_users_get_cached(
    state: State<'_, AppState>,
    user_ids: Vec<String>,
) -> Result<HashMap<String, RawJson>, AppError> {
    Ok(state.runtime_host().get_users_via_cache(user_ids).await)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_current_user_account_standing_get(
    state: State<'_, AppState>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .account_standing()
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_user_represented_group_get(
    state: State<'_, AppState>,
    input: VrchatUserInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .user_represented_group(input.user_id)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_current_user_update(
    state: State<'_, AppState>,
    input: VrchatCurrentUserUpdateInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .current_user_mutations()
        .update_user(input)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_current_user_badge_update(
    state: State<'_, AppState>,
    input: VrchatCurrentUserBadgeInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .current_user_mutations()
        .update_badge(input)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_current_user_tags_add(
    state: State<'_, AppState>,
    input: VrchatCurrentUserTagsInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .current_user_mutations()
        .add_tags(input)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_current_user_tags_remove(
    state: State<'_, AppState>,
    input: VrchatCurrentUserTagsInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .current_user_mutations()
        .remove_tags(input)
        .await
        .map_err(AppError::from)
}
