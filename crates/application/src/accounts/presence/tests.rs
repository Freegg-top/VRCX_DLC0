use serde_json::json;
use vrcx_0_core::presence::{LeaveTarget, Place, PresencePlace, PresenceView};

use super::{
    api_row_presence_view, api_row_presence_view_with_since, FriendPresenceKind,
    FriendPresenceStateRow, FRIEND_UNKNOWN_ONLINE_LOCATION,
};

const NOW: &str = "2026-12-11T00:00:00+00:00";
const NOW_MS: i64 = 1_800_000_000_000;

#[test]
fn api_rows_map_to_the_three_presence_buckets() {
    // platform === web → active（在线但不在游戏里）。
    assert_eq!(
        FriendPresenceKind::from_api_row(&json!({ "platform": "web" })),
        FriendPresenceKind::Active
    );
    for platform in ["standalonewindows", "standalonewindows64", "android", "ios"] {
        assert_eq!(
            FriendPresenceKind::from_api_row(&json!({ "platform": platform })),
            FriendPresenceKind::Online,
            "{platform}"
        );
    }
    for platform in ["", "offline"] {
        assert_eq!(
            FriendPresenceKind::from_api_row(&json!({ "platform": platform })),
            FriendPresenceKind::Offline,
            "{platform:?}"
        );
    }
    assert_eq!(
        FriendPresenceKind::from_api_row(&json!({})),
        FriendPresenceKind::Offline
    );
    // 平台缺失但位置是在场证据：按在线处理（绝不在场写成离线）。
    assert_eq!(
        FriendPresenceKind::from_api_row(&json!({ "location": "wrld_a:1" })),
        FriendPresenceKind::Online
    );
    assert_eq!(
        FriendPresenceKind::from_api_row(&json!({ "location": "private" })),
        FriendPresenceKind::Online
    );
    assert_eq!(
        FriendPresenceKind::from_api_row(&json!({ "location": "offline" })),
        FriendPresenceKind::Offline
    );
}

#[test]
fn api_rows_become_snapshot_rows_with_the_expected_location_and_platform() {
    let active = FriendPresenceStateRow::from_api_row(
        &json!({ "id": "usr_web", "platform": "web", "location": "" }),
        "usr_owner",
        NOW,
    )
    .expect("active row");
    assert_eq!(active.state, "active");
    assert_eq!(active.location, "");
    assert_eq!(active.platform, "web");
    assert_eq!(active.updated_at, NOW);

    let online = FriendPresenceStateRow::from_api_row(
        &json!({ "id": "usr_game", "platform": "standalonewindows", "location": "wrld_a:1" }),
        "usr_owner",
        NOW,
    )
    .expect("online row");
    assert_eq!(online.state, "online");
    assert_eq!(online.location, "wrld_a:1");

    // 平台非空但 location 缺失 / 是 offline：用 private 哨兵保持在线。
    for location in ["", "offline"] {
        let online = FriendPresenceStateRow::from_api_row(
            &json!({ "id": "usr_game", "platform": "standalonewindows", "location": location }),
            "usr_owner",
            NOW,
        )
        .expect("online row");
        assert_eq!(online.state, "online");
        assert_eq!(online.location, FRIEND_UNKNOWN_ONLINE_LOCATION);
    }

    let offline = FriendPresenceStateRow::from_api_row(
        &json!({ "id": "usr_gone", "platform": "offline", "location": "wrld_old:1" }),
        "usr_owner",
        NOW,
    )
    .expect("offline row");
    assert_eq!(offline.state, "offline");
    assert_eq!(offline.location, "");
    assert_eq!(offline.platform, "");

    // 自己 / 空 id 不进名册快照。
    assert!(FriendPresenceStateRow::from_api_row(
        &json!({ "id": "usr_owner", "platform": "web" }),
        "usr_owner",
        NOW
    )
    .is_none());
    assert!(
        FriendPresenceStateRow::from_api_row(&json!({ "id": " " }), "usr_owner", NOW).is_none()
    );
}

#[test]
fn presence_views_become_snapshot_rows() {
    let online = PresenceView::Online {
        place: PresencePlace::new(&Place::from_location("wrld_a:1", "")),
        platform: "standalonewindows".into(),
        online_since_ms: None,
        online_since_lower_bound: false,
    };
    let row =
        FriendPresenceStateRow::from_presence_view("usr_friend", &online, NOW).expect("online row");
    assert_eq!(row.state, "online");
    assert_eq!(row.location, "wrld_a:1");
    assert_eq!(row.platform, "standalonewindows");

    // pendingOffline 仍算在线（还在宽限窗口里）。
    let pending = PresenceView::PendingOffline {
        place: PresencePlace::new(&Place::Private),
        platform: "standalonewindows".into(),
        online_since_ms: Some(1),
        online_since_lower_bound: false,
        target: LeaveTarget::Active,
        deadline_ms: 2,
    };
    let row = FriendPresenceStateRow::from_presence_view("usr_friend", &pending, NOW)
        .expect("pending row");
    assert_eq!(row.state, "online");
    assert_eq!(row.location, "private");

    let active = PresenceView::Active {
        platform: "web".into(),
    };
    let row =
        FriendPresenceStateRow::from_presence_view("usr_friend", &active, NOW).expect("active row");
    assert_eq!(row.state, "active");
    assert_eq!(row.location, "");
    assert_eq!(row.platform, "web");

    let offline = FriendPresenceStateRow::from_presence_view(
        "usr_friend",
        &PresenceView::Offline { since_ms: None },
        NOW,
    )
    .expect("offline row");
    assert_eq!(offline.state, "offline");
    assert_eq!(offline.location, "");
}

#[test]
fn api_rows_build_matching_projection_views() {
    let web = json!({ "platform": "web" });
    assert_eq!(
        api_row_presence_view(FriendPresenceKind::from_api_row(&web), &web, NOW_MS),
        PresenceView::Active {
            platform: "web".into()
        }
    );

    let in_game = json!({ "platform": "standalonewindows", "location": "wrld_a:1", "travelingToLocation": "" });
    let view = api_row_presence_view(FriendPresenceKind::from_api_row(&in_game), &in_game, NOW_MS);
    assert!(matches!(
        view,
        PresenceView::Online {
            ref place,
            ref platform,
            online_since_ms: Some(NOW_MS),
            online_since_lower_bound: true,
        } if place.location.tag == "wrld_a:1" && platform == "standalonewindows"
    ));

    // 在线但位置缺失：投影用 private 哨兵，不能落成离线。
    let unknown_place = json!({ "platform": "android", "location": "offline" });
    let view = api_row_presence_view(
        FriendPresenceKind::from_api_row(&unknown_place),
        &unknown_place,
        NOW_MS,
    );
    assert!(matches!(
        view,
        PresenceView::Online { ref place, .. } if place.location.tag == FRIEND_UNKNOWN_ONLINE_LOCATION
    ));

    let gone = json!({ "platform": "" , "location": "offline" });
    assert_eq!(
        api_row_presence_view(FriendPresenceKind::from_api_row(&gone), &gone, NOW_MS),
        PresenceView::Offline { since_ms: None }
    );
}

#[test]
fn projection_views_carry_the_known_online_since() {
    let in_game = json!({ "platform": "standalonewindows", "location": "wrld_a:1", "travelingToLocation": "" });
    let view = api_row_presence_view_with_since(
        FriendPresenceKind::from_api_row(&in_game),
        &in_game,
        Some(1_700_000_000_000),
        NOW_MS,
    );
    assert!(matches!(
        view,
        PresenceView::Online {
            ref place,
            online_since_ms: Some(1_700_000_000_000),
            online_since_lower_bound: false,
            ..
        } if place.location.tag == "wrld_a:1"
    ));
    // 没有确切记录：用首次看到在线的时刻（本轮刷新时刻）作为下界起点并标记。
    let view = api_row_presence_view_with_since(
        FriendPresenceKind::from_api_row(&in_game),
        &in_game,
        None,
        NOW_MS,
    );
    assert!(matches!(
        view,
        PresenceView::Online {
            online_since_ms: Some(NOW_MS),
            online_since_lower_bound: true,
            ..
        }
    ));
    let json = serde_json::to_value(&view).unwrap();
    assert_eq!(json["onlineSinceMs"], serde_json::json!(NOW_MS));
    assert_eq!(json["onlineSinceLowerBound"], true);

    // active / offline 视图没有起点字段：传进来的值被忽略。
    let web = json!({ "platform": "web" });
    assert_eq!(
        api_row_presence_view_with_since(
            FriendPresenceKind::from_api_row(&web),
            &web,
            Some(7),
            NOW_MS,
        ),
        PresenceView::Active {
            platform: "web".into()
        }
    );
    let gone = json!({ "platform": "", "location": "offline" });
    assert_eq!(
        api_row_presence_view_with_since(
            FriendPresenceKind::from_api_row(&gone),
            &gone,
            Some(7),
            NOW_MS,
        ),
        PresenceView::Offline { since_ms: None }
    );
}
