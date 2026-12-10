use serde::Deserialize;
use vrcx_0_contracts::vrchat_requests::{
    CurrentUserProfileUpdateRequest, CurrentUserUpdateRequest,
};
use vrcx_0_core::OwnerId;

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatCurrentUserProfileUpdateInput {
    pub params: CurrentUserProfileUpdateRequest,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatCurrentUserUpdateInput {
    pub params: CurrentUserUpdateRequest,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub acting_user_id: Option<OwnerId>,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatCurrentUserBadgeInput {
    #[serde(default)]
    pub badge_id: String,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub showcased: bool,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatCurrentUserTagsInput {
    #[serde(default)]
    pub tags: Vec<String>,
}
