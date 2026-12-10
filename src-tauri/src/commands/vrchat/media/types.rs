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
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatMediaPrintIdInput {
    #[serde(default)]
    pub(crate) print_id: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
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
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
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
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) acting_user_id: Option<OwnerId>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vrcx_0_core::OwnerId;

    use super::{
        VrchatMediaLegacyImageUploadInput, VrchatMediaPrintIdInput, VrchatMediaPrintsInput,
        VrchatMediaUserInventoryItemInput,
    };

    #[test]
    fn legacy_image_upload_accepts_the_acting_identity_from_ipc() {
        let input: VrchatMediaLegacyImageUploadInput = serde_json::from_value(json!({
            "entityId": "avtr_1",
            "imageUrl": "https://api.vrchat.cloud/api/1/file/file_source/1/file",
            "base64File": "aGVsbG8=",
            "fileSizeInBytes": null,
            "actingUserId": "usr_other",
        }))
        .expect("uploadAvatarImageLegacy sends actingUserId");

        assert_eq!(input.entity_id, "avtr_1");
        assert_eq!(input.acting_user_id, Some(OwnerId::new("usr_other")));

        // 世界图片上传（不送 actingUserId）仍然按缺省 = 活跃会话处理。
        let defaulted: VrchatMediaLegacyImageUploadInput = serde_json::from_value(json!({
            "entityId": "wrld_1",
            "imageUrl": "https://api.vrchat.cloud/api/1/file/file_source/1/file",
            "base64File": "aGVsbG8=",
            "fileSizeInBytes": null,
        }))
        .unwrap();
        assert_eq!(defaulted.acting_user_id, None);

        let error = serde_json::from_value::<VrchatMediaLegacyImageUploadInput>(json!({
            "entityId": "avtr_1",
            "imageUrl": "missing",
            "base64File": "aGVsbG8=",
            "fileSizeInBytes": null,
            "unexpected": true,
        }))
        .expect_err("deny_unknown_fields must stay in effect");
        assert!(error.to_string().contains("unknown field"));
    }

    #[test]
    fn print_delete_accepts_the_acting_identity_from_ipc() {
        let input: VrchatMediaPrintIdInput = serde_json::from_value(json!({
            "printId": "prnt_1",
            "actingUserId": "usr_other",
        }))
        .expect("deletePrint sends actingUserId");

        assert_eq!(input.print_id, "prnt_1");
        assert_eq!(input.acting_user_id, Some(OwnerId::new("usr_other")));
    }

    #[test]
    fn print_inputs_accept_acting_identity_and_default_to_the_active_session() {
        let prints: VrchatMediaPrintsInput = serde_json::from_value(json!({
            "userId": "usr_target",
            "n": 30,
            "actingUserId": "usr_other",
        }))
        .expect("getPrints accepts actingUserId");
        assert_eq!(prints.n, 30);
        assert_eq!(prints.acting_user_id, Some(OwnerId::new("usr_other")));

        let print: VrchatMediaPrintIdInput =
            serde_json::from_value(json!({ "printId": "prnt_1" })).unwrap();
        assert_eq!(print.acting_user_id, None);
    }

    #[test]
    fn user_inventory_item_accepts_the_acting_identity_from_ipc() {
        let input: VrchatMediaUserInventoryItemInput = serde_json::from_value(json!({
            "userId": "usr_other",
            "inventoryId": "inv_1",
            "actingUserId": "usr_other",
        }))
        .expect("getUserInventoryItem accepts actingUserId");

        assert_eq!(input.user_id, "usr_other");
        assert_eq!(input.inventory_id, "inv_1");
        assert_eq!(input.acting_user_id, Some(OwnerId::new("usr_other")));
    }

    #[test]
    fn print_inputs_still_reject_unknown_fields() {
        let error = serde_json::from_value::<VrchatMediaPrintIdInput>(json!({
            "printId": "prnt_1",
            "unexpected": true,
        }))
        .expect_err("deny_unknown_fields must stay in effect");
        assert!(error.to_string().contains("unknown field"));
    }
}
