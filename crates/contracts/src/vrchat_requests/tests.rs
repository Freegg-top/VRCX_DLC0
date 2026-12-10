use serde_json::json;
use vrcx_0_core::OwnerId;

use super::{
    EmojiUploadParams, ImageAnimationStyle, ImageMaskTag, InstanceCreateRegion,
    InstanceCreateRequest, InstanceCreateType, MediaAssetUploadRequest, MediaFileListParams,
    ProfileDecorationEquipSlot,
};

#[test]
fn media_asset_upload_accepts_the_acting_identity_for_every_asset_kind() {
    let inputs = [
        json!({ "assetKind": "gallery", "imageData": "g", "actingUserId": "usr_other" }),
        json!({ "assetKind": "icons", "imageData": "i", "actingUserId": "usr_other" }),
        json!({
            "assetKind": "emojis",
            "imageData": "e",
            "params": { "tag": "emoji", "animationStyle": "bounce", "maskTag": "square" },
            "actingUserId": "usr_other"
        }),
        json!({ "assetKind": "stickers", "imageData": "s", "actingUserId": "usr_other" }),
        json!({
            "assetKind": "prints",
            "imageData": "p",
            "cropWhiteBorder": false,
            "params": { "note": "n", "timestamp": "2026-08-19T00:00:00Z" },
            "actingUserId": "usr_other"
        }),
    ];
    for input in inputs {
        let parsed: MediaAssetUploadRequest =
            serde_json::from_value(input).expect("uploadAssetImage sends actingUserId");
        assert_eq!(
            parsed.acting_user_id(),
            Some(&OwnerId::new("usr_other")),
            "every asset kind must expose the acting identity"
        );
    }

    let defaulted: MediaAssetUploadRequest =
        serde_json::from_value(json!({ "assetKind": "gallery", "imageData": "g" })).unwrap();
    assert_eq!(defaulted.acting_user_id(), None);

    // 未知字段仍然被拒绝（deny_unknown_fields 保留）。
    assert!(serde_json::from_value::<MediaAssetUploadRequest>(json!({
        "assetKind": "gallery",
        "imageData": "g",
        "future": true
    }))
    .is_err());
}

#[test]
fn remote_inputs_reject_invalid_pagination_and_unknown_fields() {
    assert!(serde_json::from_value::<MediaFileListParams>(json!({ "n": -1 })).is_err());
    assert!(serde_json::from_value::<MediaFileListParams>(json!({ "future": true })).is_err());
}

#[test]
fn instance_create_contract_keeps_protocol_field_names() {
    let input = InstanceCreateRequest {
        r#type: InstanceCreateType::Public,
        can_request_invite: false,
        world_id: "wrld_test".into(),
        owner_id: None,
        region: InstanceCreateRegion::Jp,
        group_access_type: None,
        queue_enabled: None,
        role_ids: None,
        age_gate: None,
        display_name: None,
        description: None,
        category_id: None,
        vibe_ids: None,
        languages: None,
        minimum_avatar_performance: None,
    };

    assert_eq!(
        serde_json::to_value(&input).unwrap(),
        json!({
            "type": "public",
            "canRequestInvite": false,
            "worldId": "wrld_test",
            "region": "jp"
        })
    );

    let described = InstanceCreateRequest {
        description: Some("Movie night".into()),
        category_id: Some("icat_watch".into()),
        vibe_ids: Some(vec!["ivib_chill".into()]),
        languages: Some(vec!["jpn".into()]),
        ..input
    };
    assert_eq!(
        serde_json::to_value(described).unwrap(),
        json!({
            "type": "public",
            "canRequestInvite": false,
            "worldId": "wrld_test",
            "region": "jp",
            "description": "Movie night",
            "categoryId": "icat_watch",
            "vibeIds": ["ivib_chill"],
            "languages": ["jpn"]
        })
    );
}

#[test]
fn tagged_media_input_and_equip_slot_keep_ipc_shape() {
    let params = EmojiUploadParams::Emoji {
        animation_style: ImageAnimationStyle::Aura,
        mask_tag: ImageMaskTag::Square,
    };
    assert_eq!(
        serde_json::to_value(params).unwrap(),
        json!({ "tag": "emoji", "animationStyle": "aura", "maskTag": "square" })
    );
    assert_eq!(
        serde_json::to_value(ProfileDecorationEquipSlot::NameplateEffect).unwrap(),
        json!("nameplateEffect")
    );
}
