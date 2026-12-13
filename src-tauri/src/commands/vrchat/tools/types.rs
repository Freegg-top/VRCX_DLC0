use serde::Deserialize;
use vrcx_0_application::remote::{
    CalendarDiscoverParams, CalendarListParams, GroupCalendarEventMutation, InfoPushContentParams,
    InfoPushListParams, InviteMessageType, ModerationReportType,
};
use vrcx_0_core::OwnerId;

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsCalendarListInput {
    #[serde(default)]
    pub(crate) params: CalendarListParams,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsCalendarDiscoverInput {
    #[serde(default)]
    pub(crate) params: CalendarDiscoverParams,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsCalendarGroupInput {
    #[serde(default)]
    pub(crate) group_id: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsCalendarEventInput {
    #[serde(default)]
    pub(crate) group_id: String,
    #[serde(default)]
    pub(crate) event_id: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsGroupEventCreateInput {
    pub(crate) group_id: String,
    pub(crate) event: GroupCalendarEventMutation,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsGroupEventUpdateInput {
    pub(crate) group_id: String,
    pub(crate) event_id: String,
    pub(crate) event: GroupCalendarEventMutation,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsFollowGroupEventInput {
    #[serde(default)]
    pub(crate) group_id: String,
    #[serde(default)]
    pub(crate) event_id: String,
    #[serde(default)]
    pub(crate) is_following: bool,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsUserNoteSaveInput {
    #[serde(default)]
    pub(crate) target_user_id: String,
    #[serde(default)]
    pub(crate) note: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsUserReportInput {
    pub(crate) user_id: String,
    pub(crate) category: String,
    pub(crate) reason: String,
    #[serde(default)]
    pub(crate) description: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsModerationReportsInput {
    #[serde(default)]
    pub(crate) current_user_id: String,
    #[serde(default)]
    pub(crate) offset: i32,
    #[serde(default)]
    pub(crate) closed_only: bool,
    #[serde(default)]
    pub(crate) report_type: Option<ModerationReportType>,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端
    /// 执行，且查询主体强制为该账号（`currentUserId` 忽略）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsInviteMessagesInput {
    #[serde(default)]
    pub(crate) current_user_id: String,
    pub(crate) message_type: InviteMessageType,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsInviteMessageEditInput {
    #[serde(default)]
    pub(crate) current_user_id: String,
    pub(crate) message_type: InviteMessageType,
    pub(crate) slot: i32,
    #[serde(default)]
    pub(crate) message: String,
}

/// 官方信息推送列表：`require` / `include` / `discover` 语义与旧版一致。
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsInfoPushListInput {
    #[serde(default)]
    pub(crate) params: InfoPushListParams,
}

/// 官方信息推送正文：`n` 缺省 5、`languageCode` 缺省 `en`（旧版口径）。
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatToolsInfoPushContentInput {
    #[serde(default)]
    pub(crate) entry_id: String,
    #[serde(default)]
    pub(crate) params: InfoPushContentParams,
}
