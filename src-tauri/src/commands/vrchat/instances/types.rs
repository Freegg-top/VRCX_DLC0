use serde::Deserialize;
use vrcx_0_application::remote::{InstanceAnnouncementRequest, InstanceCreateRequest};
use vrcx_0_core::OwnerId;

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatInstanceIdentityInput {
    #[serde(default)]
    pub(crate) world_id: String,
    #[serde(default)]
    pub(crate) instance_id: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatInstanceShortNameInput {
    #[serde(default)]
    pub(crate) world_id: String,
    #[serde(default)]
    pub(crate) instance_id: String,
    #[serde(default)]
    pub(crate) short_name: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatInstanceCreateInput {
    pub(crate) params: InstanceCreateRequest,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatInstanceSelfInviteInput {
    #[serde(default)]
    pub(crate) world_id: String,
    #[serde(default)]
    pub(crate) instance_id: String,
    #[serde(default)]
    pub(crate) short_name: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatInstanceDisplayNameInput {
    pub(crate) location: String,
    pub(crate) display_name: Option<String>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatInstanceCalendarLinkInput {
    pub(crate) location: String,
    pub(crate) calendar_entry_id: Option<String>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatInstanceCloseInput {
    #[serde(default)]
    pub(crate) location: String,
    #[serde(default)]
    pub(crate) hard_close: bool,
}

/// 房间公告：`params.title` 缺省 → `Instance Announcement`（与旧版一致）。
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatInstanceAnnounceInput {
    #[serde(default)]
    pub(crate) location: String,
    #[serde(default)]
    pub(crate) params: InstanceAnnouncementRequest,
}
