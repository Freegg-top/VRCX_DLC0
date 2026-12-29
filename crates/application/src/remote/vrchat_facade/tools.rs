use vrcx_0_application_core::Result;
use vrcx_0_contracts::vrchat_api::{VrchatResponse, VrchatScope};
use vrcx_0_core::vrchat_endpoints::default_vrchat_api_endpoint;
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_protocol::tools::{
    discover_calendars_get_input, following_calendars_get_input, group_calendar_event_get_input,
    group_calendar_get_input, group_calendar_ics_get_input, group_event_create_input,
    group_event_delete_input, group_event_follow_input, group_event_update_input,
    info_push_content_get_input, info_push_get_input, invite_message_edit_input,
    invite_messages_get_input, moderation_reports_get_input, user_note_save_input,
    user_report_input, CalendarDiscoverParams, CalendarListParams, GroupCalendarEventMutation,
    InfoPushContentParams, InfoPushListParams, InviteMessageType, ModerationReportType,
};

use super::{acting_target, VrchatRemoteFacade};
use crate::social::record_saved_user_note;

impl VrchatRemoteFacade {
    pub async fn group_calendar(&self, group_id: String) -> Result<VrchatResponse> {
        let (group_id, request) =
            group_calendar_get_input(default_vrchat_api_endpoint(), group_id)?;
        self.execute(
            "app__vrchat_tools_group_calendar_get",
            format!("Getting group calendar {group_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    pub async fn following_calendars(&self, params: CalendarListParams) -> Result<VrchatResponse> {
        self.execute(
            "app__vrchat_tools_following_calendars_get",
            "Getting followed group calendars.",
            following_calendars_get_input(default_vrchat_api_endpoint(), params),
            VrchatScope::Vrchat,
        )
        .await
    }

    /// 探索日历事件。
    ///
    /// `acting_user_id` 为 Some(其他已保存账号) 时走该账号的隔离客户端；缺省 /
    /// 空 / 与会话账号相同 → 主会话（零回归）。
    pub async fn discover_calendars(
        &self,
        params: CalendarDiscoverParams,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        self.execute_as(
            "app__vrchat_tools_calendar_discover_get",
            "Discovering calendar events.",
            discover_calendars_get_input(default_vrchat_api_endpoint(), params),
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn follow_group_event(
        &self,
        group_id: String,
        event_id: String,
        is_following: bool,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let (event_id, request) = group_event_follow_input(
            default_vrchat_api_endpoint(),
            group_id,
            event_id,
            is_following,
        )?;
        self.execute_as(
            "app__vrchat_tools_group_event_follow",
            format!("Updating follow state for event {event_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn create_group_event(
        &self,
        group_id: String,
        event: GroupCalendarEventMutation,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let (group_id, request) =
            group_event_create_input(default_vrchat_api_endpoint(), group_id, event)?;
        self.execute_as(
            "app__vrchat_tools_group_event_create",
            format!("Creating an event for group {group_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn update_group_event(
        &self,
        group_id: String,
        event_id: String,
        event: GroupCalendarEventMutation,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let (event_id, request) =
            group_event_update_input(default_vrchat_api_endpoint(), group_id, event_id, event)?;
        self.execute_as(
            "app__vrchat_tools_group_event_update",
            format!("Updating group event {event_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn delete_group_event(
        &self,
        group_id: String,
        event_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let (event_id, request) =
            group_event_delete_input(default_vrchat_api_endpoint(), group_id, event_id)?;
        self.execute_as(
            "app__vrchat_tools_group_event_delete",
            format!("Deleting group event {event_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn group_calendar_event(
        &self,
        group_id: String,
        event_id: String,
    ) -> Result<VrchatResponse> {
        let (event_id, request) =
            group_calendar_event_get_input(default_vrchat_api_endpoint(), group_id, event_id)?;
        self.execute(
            "app__vrchat_tools_group_calendar_event_get",
            format!("Getting group event {event_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    pub async fn group_calendar_ics(
        &self,
        group_id: String,
        event_id: String,
    ) -> Result<VrchatResponse> {
        let (event_id, request) =
            group_calendar_ics_get_input(default_vrchat_api_endpoint(), group_id, event_id)?;
        self.execute(
            "app__vrchat_tools_group_calendar_ics_get",
            format!("Getting calendar ICS for event {event_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    pub async fn save_user_note(
        &self,
        target_user_id: String,
        note: String,
    ) -> Result<VrchatResponse> {
        let (target_user_id, request) =
            user_note_save_input(default_vrchat_api_endpoint(), target_user_id, note.clone())?;
        let owner = OwnerId::new(self.auth_scope.snapshot().current_user_id);
        let response = self
            .execute(
                "app__vrchat_tools_user_note_save",
                format!("Saving note for user {target_user_id}."),
                request,
                VrchatScope::Vrchat,
            )
            .await?;
        if let Err(error) = record_saved_user_note(
            self.user_notes.as_ref(),
            &owner,
            &target_user_id,
            &note,
            &response,
        ) {
            tracing::warn!(error = %error, "failed to store a saved user note");
        }
        Ok(response)
    }

    /// 举报用户。
    ///
    /// `acting_user_id` 为 Some(其他已保存账号) 时以该账号身份提交（隔离客户端）；
    /// 缺省 / 空 / 与会话账号相同 → 主会话（零回归）。
    pub async fn report_user(
        &self,
        user_id: String,
        category: String,
        reason: String,
        description: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let (user_id, request) = user_report_input(
            default_vrchat_api_endpoint(),
            user_id,
            category,
            reason,
            description,
        )?;
        self.execute_as(
            "app__vrchat_tools_user_report",
            format!("Reporting user {user_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    /// 我提交的举报记录。
    ///
    /// 动作身份：`acting_user_id` 为 Some(其他已保存账号) 时查询主体强制为该账号
    /// （`reportingUserId` 忽略调用方传参）并用它的隔离客户端执行 —— 聚焦副号就是
    /// 副号的举报记录；缺省 / 空 / 与会话账号相同 → 主会话（零回归）。
    pub async fn moderation_reports(
        &self,
        current_user_id: String,
        offset: i32,
        closed_only: bool,
        report_type: Option<ModerationReportType>,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        let reporting_user_id = match acting_target(acting_user_id, &active_user_id) {
            Some(owner) => owner.as_str().to_string(),
            None => current_user_id,
        };
        let (reporting_user_id, request) = moderation_reports_get_input(
            default_vrchat_api_endpoint(),
            reporting_user_id,
            100,
            offset,
            closed_only,
            report_type,
        )?;
        self.execute_as(
            "app__vrchat_tools_moderation_reports_get",
            format!("Getting moderation reports submitted by {reporting_user_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn invite_messages(
        &self,
        current_user_id: String,
        message_type: InviteMessageType,
    ) -> Result<VrchatResponse> {
        let (current_user_id, request) = invite_messages_get_input(
            default_vrchat_api_endpoint(),
            current_user_id,
            message_type,
        )?;
        self.execute(
            "app__vrchat_tools_invite_messages_get",
            format!("Getting invite messages for {current_user_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    pub async fn edit_invite_message(
        &self,
        current_user_id: String,
        message_type: InviteMessageType,
        slot: i32,
        message: String,
    ) -> Result<VrchatResponse> {
        let (slot, request) = invite_message_edit_input(
            default_vrchat_api_endpoint(),
            current_user_id,
            message_type,
            slot,
            message,
        )?;
        self.execute(
            "app__vrchat_tools_invite_message_edit",
            format!("Editing invite message {slot}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    /// 官方信息推送列表（纯读）。
    ///
    /// `acting_user_id` 为 Some(其他已保存账号) 时走该账号的隔离客户端；
    /// 缺省 / 空 / 同会话账号 → 主会话（零回归）。
    pub async fn info_push(
        &self,
        params: InfoPushListParams,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        self.execute_as(
            "app__vrchat_info_push_get",
            "Getting official info push entries.",
            info_push_get_input(default_vrchat_api_endpoint(), params),
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    /// 官方信息推送正文（纯读，详情 / 分页）。
    pub async fn info_push_content(
        &self,
        entry_id: String,
        params: InfoPushContentParams,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let (entry_id, request) =
            info_push_content_get_input(default_vrchat_api_endpoint(), entry_id, params)?;
        self.execute_as(
            "app__vrchat_info_push_content_get",
            format!("Getting content for info push {entry_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }
}
