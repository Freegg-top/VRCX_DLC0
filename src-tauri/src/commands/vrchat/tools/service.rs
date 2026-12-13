#![allow(non_snake_case)]

use tauri::State;

use crate::error::AppError;
use crate::state::AppState;
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_core::OwnerId;

use super::types::{
    VrchatToolsCalendarDiscoverInput, VrchatToolsCalendarEventInput, VrchatToolsCalendarGroupInput,
    VrchatToolsCalendarListInput, VrchatToolsFollowGroupEventInput,
    VrchatToolsGroupEventCreateInput, VrchatToolsGroupEventUpdateInput,
    VrchatToolsInfoPushContentInput, VrchatToolsInfoPushListInput,
    VrchatToolsInviteMessageEditInput, VrchatToolsInviteMessagesInput,
    VrchatToolsModerationReportsInput, VrchatToolsUserNoteSaveInput, VrchatToolsUserReportInput,
};

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_group_calendar_get(
    state: State<'_, AppState>,
    input: VrchatToolsCalendarGroupInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .group_calendar(input.group_id)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_following_calendars_get(
    state: State<'_, AppState>,
    input: VrchatToolsCalendarListInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .following_calendars(input.params)
        .await
        .map_err(AppError::from)
}

/// 探索日历事件。
///
/// `actingUserId` 为 Some(其他已保存账号) 时走该账号的隔离客户端；缺省 / 空 /
/// 与会话账号相同 = 主会话（零回归）。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_calendar_discover_get(
    state: State<'_, AppState>,
    input: VrchatToolsCalendarDiscoverInput,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .discover_calendars(input.params, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_group_event_follow(
    state: State<'_, AppState>,
    input: VrchatToolsFollowGroupEventInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .follow_group_event(
            input.group_id,
            input.event_id,
            input.is_following,
            input.acting_user_id.as_ref(),
        )
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_group_event_create(
    state: State<'_, AppState>,
    input: VrchatToolsGroupEventCreateInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .create_group_event(input.group_id, input.event, input.acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_group_event_update(
    state: State<'_, AppState>,
    input: VrchatToolsGroupEventUpdateInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .update_group_event(
            input.group_id,
            input.event_id,
            input.event,
            input.acting_user_id.as_ref(),
        )
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_group_event_delete(
    state: State<'_, AppState>,
    input: VrchatToolsCalendarEventInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .delete_group_event(
            input.group_id,
            input.event_id,
            input.acting_user_id.as_ref(),
        )
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_group_calendar_event_get(
    state: State<'_, AppState>,
    input: VrchatToolsCalendarEventInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .group_calendar_event(input.group_id, input.event_id)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_group_calendar_ics_get(
    state: State<'_, AppState>,
    input: VrchatToolsCalendarEventInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .group_calendar_ics(input.group_id, input.event_id)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_user_note_save(
    state: State<'_, AppState>,
    input: VrchatToolsUserNoteSaveInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .save_user_note(input.target_user_id, input.note)
        .await
        .map_err(AppError::from)
}

/// 举报用户（写操作）。
///
/// `actingUserId` 为 Some(其他已保存账号) 时以该账号身份提交（隔离客户端，
/// 401/403 → 「该账号凭据已过期，请重新登录」）；缺省 / 空 / 同会话账号 = 主会话。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_user_report(
    state: State<'_, AppState>,
    input: VrchatToolsUserReportInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .report_user(
            input.user_id,
            input.category,
            input.reason,
            input.description,
            input.acting_user_id.as_ref(),
        )
        .await
        .map_err(AppError::from)
}

/// 我提交的举报记录（纯读）。
///
/// `actingUserId` 为 Some(其他已保存账号) 时查询主体强制为该账号（`currentUserId`
/// 忽略）并用它的隔离客户端执行；缺省 / 空 / 同会话账号 = 主会话。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_moderation_reports_get(
    state: State<'_, AppState>,
    input: VrchatToolsModerationReportsInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .moderation_reports(
            input.current_user_id,
            input.offset,
            input.closed_only,
            input.report_type,
            input.acting_user_id.as_ref(),
        )
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_invite_messages_get(
    state: State<'_, AppState>,
    input: VrchatToolsInviteMessagesInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .invite_messages(input.current_user_id, input.message_type)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_tools_invite_message_edit(
    state: State<'_, AppState>,
    input: VrchatToolsInviteMessageEditInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .edit_invite_message(
            input.current_user_id,
            input.message_type,
            input.slot,
            input.message,
        )
        .await
        .map_err(AppError::from)
}

/// 官方信息推送列表（纯读）。
///
/// `actingUserId` 为 Some(其他已保存账号) 时以该账号身份执行（隔离客户端，
/// 401/403 → 「该账号凭据已过期，请重新登录」）；缺省 / 空 / 同会话账号 = 主会话。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_info_push_get(
    state: State<'_, AppState>,
    input: VrchatToolsInfoPushListInput,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .info_push(input.params, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

/// 官方信息推送正文（纯读 / 分页）；`actingUserId` 语义同
/// [`app__vrchat_info_push_get`]。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_info_push_content_get(
    state: State<'_, AppState>,
    input: VrchatToolsInfoPushContentInput,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .info_push_content(input.entry_id, input.params, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}
