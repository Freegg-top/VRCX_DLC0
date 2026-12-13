use serde::Deserialize;
pub use vrcx_0_application::social::{
    VrchatCurrentUserBadgeInput, VrchatCurrentUserProfileUpdateInput, VrchatCurrentUserTagsInput,
    VrchatCurrentUserUpdateInput,
};
pub use vrcx_0_contracts::vrchat_requests::{
    ProfileThemeCatalogOutput, ProfileThemeCreateRequest, ProfileThemeUpdateInput,
};
use vrcx_0_core::OwnerId;

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatUserInput {
    #[serde(default)]
    pub(crate) user_id: String,
    #[serde(default)]
    pub(crate) force: bool,
    #[serde(default)]
    pub(crate) dialog: bool,
    #[serde(default)]
    pub(crate) is_friend: Option<bool>,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    ///
    /// 只对 `app__vrchat_user_get` 生效（`app__vrchat_user_represented_group_get`
    /// 共用本结构但目前仍固定走主会话）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatUserProfileInput {
    #[serde(default)]
    pub(crate) user_id: String,
    #[serde(default)]
    pub(crate) as_self: bool,
}
