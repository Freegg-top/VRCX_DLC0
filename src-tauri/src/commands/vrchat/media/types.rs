use serde::Deserialize;
use vrcx_0_application::remote::deserialize_nonnegative_i32;
use vrcx_0_application::remote::{
    EmojiUploadParams, InventoryItemUpdateRequest, InventoryListParams, MediaFileListParams,
    PrintUploadParams, ProfileDecorationEquipSlot,
};
use vrcx_0_core::OwnerId;

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaFilesInput {
    #[serde(default)]
    pub(crate) params: MediaFileListParams,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaInventoryItemsInput {
    #[serde(default)]
    pub(crate) params: InventoryListParams,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaFileIdInput {
    #[serde(default)]
    pub(crate) file_id: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaImageUploadInput {
    #[serde(default)]
    pub(crate) image_data: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaEmojiUploadInput {
    #[serde(default)]
    pub(crate) image_data: String,
    pub(crate) params: EmojiUploadParams,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaAvatarGalleryImageUploadInput {
    #[serde(default)]
    pub(crate) image_data: String,
    pub(crate) avatar_id: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaAvatarGalleryOrderInput {
    pub(crate) avatar_id: String,
    pub(crate) file_ids: Vec<String>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaPrintUploadInput {
    #[serde(default)]
    pub(crate) image_data: String,
    #[serde(default)]
    pub(crate) crop_white_border: bool,
    pub(crate) params: PrintUploadParams,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaPrintsInput {
    #[serde(default)]
    pub(crate) user_id: String,
    #[specta(type = i32)]
    #[serde(default, deserialize_with = "deserialize_nonnegative_i32")]
    pub(crate) n: i32,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaPrintIdInput {
    #[serde(default)]
    pub(crate) print_id: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatPrintFavoriteSetInput {
    #[serde(default)]
    pub(crate) print_id: String,
    #[serde(default)]
    pub(crate) favorite: bool,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatPrintFavoritesSetInput {
    #[serde(default)]
    pub(crate) print_ids: Vec<String>,
    #[serde(default)]
    pub(crate) favorite: bool,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaUserInventoryItemInput {
    #[serde(default)]
    pub(crate) user_id: String,
    #[serde(default)]
    pub(crate) inventory_id: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaInventoryItemInput {
    #[serde(default)]
    pub(crate) inventory_id: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaInventoryItemUpdateInput {
    #[serde(default)]
    pub(crate) inventory_id: String,
    pub(crate) params: InventoryItemUpdateRequest,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaInventoryTemplateInput {
    #[serde(default)]
    pub(crate) inventory_template_id: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaCosmeticsIndexInput {
    pub(crate) item_type: ProfileDecorationEquipSlot,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaProfileDecorationEquipInput {
    #[serde(default)]
    pub(crate) inventory_id: String,
    pub(crate) equip_slot: ProfileDecorationEquipSlot,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaProfileDecorationUnequipInput {
    pub(crate) equip_slot: ProfileDecorationEquipSlot,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaRewardRedeemInput {
    #[serde(default)]
    pub(crate) code: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaLegacyImageUploadInput {
    #[serde(default)]
    pub(crate) entity_id: String,
    #[serde(default)]
    pub(crate) image_url: String,
    #[serde(default)]
    pub(crate) base64_file: String,
    #[serde(default)]
    pub(crate) file_size_in_bytes: Option<i64>,
}
