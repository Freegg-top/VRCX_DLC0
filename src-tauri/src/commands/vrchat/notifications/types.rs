use serde::Deserialize;
use vrcx_0_application::remote::RequestInviteRequest;
use vrcx_0_core::OwnerId;

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatRequestInviteSendInput {
    #[serde(default)]
    pub(crate) receiver_user_id: String,
    pub(crate) params: RequestInviteRequest,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号执行。
    #[serde(default)]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatRequestInvitePhotoSendInput {
    #[serde(default)]
    pub(crate) receiver_user_id: String,
    pub(crate) params: RequestInviteRequest,
    #[serde(default)]
    pub(crate) image_data: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号执行。
    #[serde(default)]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatBoopInput {
    #[serde(default)]
    pub(crate) user_id: String,
    #[serde(default)]
    pub(crate) emoji_id: String,
    #[serde(default)]
    pub(crate) inventory_item_id: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号执行。
    #[serde(default)]
    pub(crate) acting_user_id: Option<OwnerId>,
}
