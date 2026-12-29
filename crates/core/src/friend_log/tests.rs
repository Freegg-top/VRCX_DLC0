use super::{
    plan_friend_log_upsert, FriendLogCurrent, FriendLogEntryType, FriendLogHistoryPlan,
    FriendLogUpsertInput,
};

fn upsert<'a>(display_name: &'a str, trust_level: &'a str) -> FriendLogUpsertInput<'a> {
    FriendLogUpsertInput {
        target_user_id: " usr_friend ",
        display_name,
        trust_level,
        friend_number: 0,
        avatar_url: "",
        profile_json: None,
        force_history: false,
    }
}

fn current<'a>(display_name: &'a str, trust_level: &'a str) -> FriendLogCurrent<'a> {
    FriendLogCurrent {
        display_name,
        trust_level,
        friend_number: 7,
        avatar_url: "",
        profile_json: None,
    }
}

fn history(
    entry_type: FriendLogEntryType,
    previous_display_name: &str,
    previous_trust_level: &str,
) -> FriendLogHistoryPlan {
    FriendLogHistoryPlan {
        entry_type,
        previous_display_name: previous_display_name.into(),
        previous_trust_level: previous_trust_level.into(),
    }
}

#[test]
fn a_new_friend_gets_a_friend_row_with_visitor_and_unknown_defaults() {
    let plan = plan_friend_log_upsert(upsert("", ""), None, || Ok::<i64, ()>(12))
        .unwrap()
        .unwrap();

    assert_eq!(plan.user_id, "usr_friend");
    assert_eq!(plan.display_name, "Unknown");
    assert_eq!(plan.trust_level, "Visitor");
    assert_eq!(plan.friend_number, 12);
    assert_eq!(
        plan.history,
        vec![history(FriendLogEntryType::Friend, "", "")]
    );
}

#[test]
fn a_rename_and_trust_change_record_their_previous_values() {
    let plan = plan_friend_log_upsert(
        upsert("New Name", "Trusted User"),
        Some(current("Old Name", "Known User")),
        || Ok::<i64, ()>(99),
    )
    .unwrap()
    .unwrap();

    assert_eq!(plan.friend_number, 7);
    assert_eq!(
        plan.history,
        vec![
            history(FriendLogEntryType::DisplayName, "Old Name", ""),
            history(FriendLogEntryType::TrustLevel, "", "Known User"),
        ]
    );
}

#[test]
fn an_incoming_friend_number_never_overwrites_the_stored_one() {
    // 实时投影 / WS 补丁可能带着内存临时序号（1..N）进来；库里的官方
    // 好友序必须优先，否则每次改名 / 头像变化都会把名册序号重编一遍。
    let incoming = FriendLogUpsertInput {
        friend_number: 3,
        ..upsert("Renamed", "Trusted User")
    };
    let plan = plan_friend_log_upsert(incoming, Some(current("Old Name", "Known User")), || {
        Ok::<i64, ()>(99)
    })
    .unwrap()
    .unwrap();

    assert_eq!(plan.friend_number, 7);
}

#[test]
fn an_existing_row_without_a_stored_number_keeps_zero() {
    // 已有行只信库值：0 表示「还没分配过」，补号由名册重建（replace）负责，
    // 事件载荷里的序号不能把它钉在任何外部值上。
    let incoming = FriendLogUpsertInput {
        friend_number: 42,
        ..upsert("New Name", "Trusted User")
    };
    let plan = plan_friend_log_upsert(
        incoming,
        Some(FriendLogCurrent {
            friend_number: 0,
            ..current("Old Name", "Known User")
        }),
        || Ok::<i64, ()>(99),
    )
    .unwrap()
    .unwrap();

    assert_eq!(plan.friend_number, 0);
}

#[test]
fn a_new_friend_still_gets_the_allocated_friend_number() {
    let plan = plan_friend_log_upsert(upsert("New Name", "Trusted User"), None, || {
        Ok::<i64, ()>(99)
    })
    .unwrap()
    .unwrap();

    assert_eq!(plan.friend_number, 99);
}

#[test]
fn unknown_names_and_blank_trust_keep_the_existing_values() {
    let plan = plan_friend_log_upsert(
        upsert("Unknown", ""),
        Some(current("Kept Name", "")),
        || Ok::<i64, ()>(99),
    )
    .unwrap()
    .unwrap();

    assert_eq!(plan.display_name, "Kept Name");
    assert_eq!(plan.trust_level, "Visitor");
    assert!(plan.history.is_empty());

    let plan = plan_friend_log_upsert(
        upsert("Kept Name", ""),
        Some(current("Kept Name", "Known User")),
        || Ok::<i64, ()>(99),
    )
    .unwrap()
    .unwrap();

    assert_eq!(plan.trust_level, "Known User");
    assert!(plan.history.is_empty());
}

#[test]
fn a_name_resolved_from_unknown_is_not_a_rename() {
    let plan = plan_friend_log_upsert(
        upsert("Resolved", "Visitor"),
        Some(current("Unknown", "Visitor")),
        || Ok::<i64, ()>(99),
    )
    .unwrap()
    .unwrap();

    assert_eq!(plan.display_name, "Resolved");
    assert!(plan.history.is_empty());
}

#[test]
fn forced_history_appends_a_friend_row_for_an_existing_friend() {
    let mut entry = upsert("Name", "Visitor");
    entry.force_history = true;

    let plan = plan_friend_log_upsert(entry, Some(current("Name", "Visitor")), || {
        Ok::<i64, ()>(99)
    })
    .unwrap()
    .unwrap();

    assert_eq!(
        plan.history,
        vec![history(FriendLogEntryType::Friend, "", "")]
    );
}

#[test]
fn a_blank_target_has_no_plan() {
    let mut entry = upsert("Name", "Visitor");
    entry.target_user_id = "  ";

    assert!(plan_friend_log_upsert(entry, None, || Ok::<i64, ()>(1))
        .unwrap()
        .is_none());
}

#[test]
fn an_avatar_is_carried_into_the_plan_and_trims_whitespace() {
    let mut entry = upsert("Name", "Visitor");
    entry.avatar_url = "  https://images.example/thumb.png  ";

    let plan = plan_friend_log_upsert(entry, None, || Ok::<i64, ()>(1))
        .unwrap()
        .unwrap();

    assert_eq!(plan.avatar_url, "https://images.example/thumb.png");
}

#[test]
fn a_blank_avatar_keeps_the_existing_one() {
    let avatar_url = "https://images.example/old.png";
    let existing = FriendLogCurrent {
        avatar_url,
        ..current("Name", "Visitor")
    };

    let plan = plan_friend_log_upsert(upsert("Name", "Visitor"), Some(existing), || {
        Ok::<i64, ()>(1)
    })
    .unwrap()
    .unwrap();

    assert_eq!(plan.avatar_url, avatar_url);
    assert!(plan.history.is_empty());
}

#[test]
fn a_new_avatar_replaces_the_existing_one_without_history() {
    let existing = FriendLogCurrent {
        avatar_url: "https://images.example/old.png",
        ..current("Name", "Visitor")
    };
    let mut entry = upsert("Name", "Visitor");
    entry.avatar_url = "https://images.example/new.png";

    let plan = plan_friend_log_upsert(entry, Some(existing), || Ok::<i64, ()>(1))
        .unwrap()
        .unwrap();

    assert_eq!(plan.avatar_url, "https://images.example/new.png");
    assert!(plan.history.is_empty());
}

#[test]
fn profile_json_is_carried_into_the_plan() {
    let mut entry = upsert("Name", "Visitor");
    entry.profile_json = Some(" {\"status\":\"join me\"} ");

    let plan = plan_friend_log_upsert(entry, None, || Ok::<i64, ()>(1))
        .unwrap()
        .unwrap();

    assert_eq!(
        plan.profile_json.as_deref(),
        Some("{\"status\":\"join me\"}")
    );
}

#[test]
fn a_missing_or_blank_profile_json_keeps_the_existing_one() {
    let existing = FriendLogCurrent {
        profile_json: Some("{\"status\":\"active\"}"),
        ..current("Name", "Visitor")
    };

    let plan = plan_friend_log_upsert(upsert("Name", "Visitor"), Some(existing), || {
        Ok::<i64, ()>(1)
    })
    .unwrap()
    .unwrap();
    assert_eq!(
        plan.profile_json.as_deref(),
        Some("{\"status\":\"active\"}")
    );

    // 空白串同样视为「本次没有档案信息」，不清旧值。
    let mut blank = upsert("Name", "Visitor");
    blank.profile_json = Some("   ");
    let plan = plan_friend_log_upsert(blank, Some(existing), || Ok::<i64, ()>(1))
        .unwrap()
        .unwrap();
    assert_eq!(
        plan.profile_json.as_deref(),
        Some("{\"status\":\"active\"}")
    );
}

#[test]
fn a_new_profile_json_replaces_the_existing_one_without_history() {
    let existing = FriendLogCurrent {
        profile_json: Some("{\"status\":\"active\"}"),
        ..current("Name", "Visitor")
    };
    let mut entry = upsert("Name", "Visitor");
    entry.profile_json = Some("{\"status\":\"busy\"}");

    let plan = plan_friend_log_upsert(entry, Some(existing), || Ok::<i64, ()>(1))
        .unwrap()
        .unwrap();

    assert_eq!(plan.profile_json.as_deref(), Some("{\"status\":\"busy\"}"));
    assert!(plan.history.is_empty());
}
