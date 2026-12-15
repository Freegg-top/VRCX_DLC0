use super::*;
use std::path::PathBuf;

struct TestDir {
    path: PathBuf,
}

impl TestDir {
    fn new(name: &str) -> Self {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "vrcx-0-friends-{name}-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&path).unwrap();
        Self { path }
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn test_db(name: &str) -> (TestDir, DatabaseService) {
    let dir = TestDir::new(name);
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();
    (dir, db)
}

fn current_entry(
    user_id: &str,
    display_name: &str,
    trust_level: Option<&str>,
    friend_number: i64,
) -> FriendLogCurrentEntryInput {
    FriendLogCurrentEntryInput {
        user_id: user_id.into(),
        display_name: display_name.into(),
        trust_level: trust_level.map(String::from),
        friend_number: Value::from(friend_number),
        avatar_url: String::new(),
        profile_json: None,
    }
}

fn history_entry(user_id: &str, kind: &str) -> FriendLogHistoryEntryInput {
    FriendLogHistoryEntryInput {
        row_id: Value::Null,
        created_at: "2026-06-01T00:00:00Z".into(),
        r#type: kind.into(),
        user_id: user_id.into(),
        display_name: String::new(),
        previous_display_name: String::new(),
        trust_level: String::new(),
        previous_trust_level: String::new(),
        friend_number: Value::Null,
    }
}

fn all_history(db: &DatabaseService) -> Vec<FriendLogHistoryOutput> {
    friend_log_history_query(
        db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: String::new(),
            types: Vec::new(),
            ..Default::default()
        },
    )
    .unwrap()
}

#[test]
fn friend_log_current_list_returns_empty_for_blank_user_id() {
    let (_dir, db) = test_db("current-list-blank");

    let rows = friend_log_current_list(&db, "   ".into()).unwrap();

    assert!(rows.is_empty());
}

#[test]
fn friend_log_current_list_orders_by_friend_number_then_name_then_id() {
    let (_dir, db) = test_db("current-list-order");
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_b", "Zed", Some("Known"), 2),
            current_entry("usr_a", "Alice", Some("Trusted"), 1),
            current_entry("usr_c", "alice", Some("Known"), 1),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();

    let ids = rows
        .iter()
        .map(|row| row.user_id.as_str())
        .collect::<Vec<_>>();
    assert_eq!(ids, vec!["usr_a", "usr_c", "usr_b"]);
}

#[test]
fn friend_display_names_returns_empty_when_owner_or_ids_are_missing() {
    let (_dir, db) = test_db("display-names-empty");

    assert!(
        friend_display_names(&db, OwnerId::new(""), &["usr_a".into()])
            .unwrap()
            .is_empty()
    );
    assert!(friend_display_names(&db, OwnerId::new("usr_self"), &[])
        .unwrap()
        .is_empty());
}

#[test]
fn friend_display_names_scopes_to_requested_ids_only() {
    let (_dir, db) = test_db("display-names-scoped");
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_a", "Alice", Some("Known"), 1),
            current_entry("usr_b", "Bob", Some("Known"), 2),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let names =
        friend_display_names(&db, OwnerId::new("usr_self"), &["usr_a".to_string()]).unwrap();

    assert_eq!(names.len(), 1);
    assert_eq!(names.get("usr_a").map(String::as_str), Some("Alice"));
}

#[test]
fn friend_log_replace_current_defaults_trust_level_to_visitor_when_missing() {
    let (_dir, db) = test_db("replace-default-trust");

    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![current_entry("usr_a", "Alice", None, 1)],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(rows[0].trust_level, "Visitor");
}

#[test]
fn friend_log_replace_current_logs_history_only_for_friends_that_existed() {
    let (_dir, db) = test_db("replace-removed-history");
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_alice", "Alice", Some("Known"), 1),
            current_entry("usr_bob", "Bob", Some("Known"), 2),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let result = friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![current_entry("usr_carol", "Carol", Some("Known"), 3)],
        FriendLogReplaceOptionsInput {
            history_entries: vec![
                history_entry("usr_alice", "Unfriend"),
                history_entry("usr_dave", "Unfriend"),
            ],
            added_history_entries: Vec::new(),
        },
    )
    .unwrap();

    assert_eq!(result.history_count, 1);
    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(
        rows.iter()
            .map(|row| row.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_carol"]
    );
    let history = all_history(&db);
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].user_id, "usr_alice");
}

#[test]
fn friend_log_replace_current_logs_added_history_only_for_new_friends() {
    let (_dir, db) = test_db("replace-added-history");
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![current_entry("usr_alice", "Alice", Some("Known"), 1)],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let result = friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_alice", "Alice", Some("Known"), 1),
            current_entry("usr_bob", "Bob", Some("Known"), 2),
        ],
        FriendLogReplaceOptionsInput {
            history_entries: Vec::new(),
            added_history_entries: vec![
                history_entry("usr_alice", "Friend"),
                history_entry("usr_bob", "Friend"),
            ],
        },
    )
    .unwrap();

    assert_eq!(result.history_count, 1);
    let history = all_history(&db);
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].user_id, "usr_bob");
}

#[test]
fn friend_log_delete_current_array_short_circuits_for_empty_ids() {
    let (_dir, db) = test_db("delete-array-empty");

    let result =
        friend_log_delete_current_array(&db, "usr_self".into(), vec![], Default::default())
            .unwrap();

    assert_eq!(result.count, 0);
    assert_eq!(result.history_count, 0);
}

#[test]
fn friend_log_delete_current_array_counts_only_ids_that_existed_and_logs_matched_history() {
    let (_dir, db) = test_db("delete-array-counts");
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_alice", "Alice", Some("Known"), 1),
            current_entry("usr_bob", "Bob", Some("Known"), 2),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let result = friend_log_delete_current_array(
        &db,
        "usr_self".into(),
        vec!["usr_alice".into(), "usr_ghost".into()],
        FriendLogDeleteOptionsInput {
            history_entries: vec![history_entry("usr_alice", "Unfriend")],
        },
    )
    .unwrap();

    assert_eq!(result.count, 1);
    assert_eq!(result.history_count, 1);
    let remaining = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(
        remaining
            .iter()
            .map(|row| row.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_bob"]
    );
}

#[test]
fn friend_log_upsert_current_short_circuits_for_blank_target_user_id() {
    let (_dir, db) = test_db("upsert-blank-target");

    let result = friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("  ", "Nobody", Some("Known"), 1),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();

    assert_eq!(result.inserted, Some(false));
    assert_eq!(result.count, 0);
}

#[test]
fn friend_log_upsert_current_inserts_new_friend_and_logs_history_when_provided() {
    let (_dir, db) = test_db("upsert-insert");

    let result = friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Alice", Some("Known"), 1),
        FriendLogUpsertOptionsInput {
            history_entry: Some(history_entry("usr_mismatched", "Friend")),
            force_history: false,
        },
    )
    .unwrap();

    assert_eq!(result.inserted, Some(true));
    assert_eq!(result.history_count, 1);
    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].display_name, "Alice");
    let history = all_history(&db);
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].user_id, "usr_alice");
}

#[test]
fn friend_log_upsert_current_never_lets_an_update_overwrite_a_stored_friend_number() {
    let (_dir, db) = test_db("upsert-update-friend-number");
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Alice", Some("Known"), 5),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();

    let unchanged = friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "AliceRenamed", Some("Trusted"), 0),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();
    assert_eq!(unchanged.inserted, Some(false));
    let after_zero = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(after_zero[0].display_name, "AliceRenamed");
    assert_eq!(after_zero[0].trust_level, "Trusted");
    assert_eq!(after_zero[0].friend_number, 5);

    // 库内已有序号：外部传入的正数（内存临时序号 / 旧事件）不得改写它。
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "AliceRenamed", Some("Trusted"), 9),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();
    let after_positive = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(after_positive[0].friend_number, 5);
}

#[test]
fn friend_log_upsert_current_numbers_new_friends_like_the_realtime_writer() {
    let (_dir, db) = test_db("upsert-next-friend-number");
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Alice", Some("Known"), 5),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();

    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        FriendLogCurrentEntryInput {
            user_id: "usr_bob".into(),
            display_name: "Bob".into(),
            trust_level: None,
            friend_number: Value::Null,
            avatar_url: String::new(),
            profile_json: None,
        },
        FriendLogUpsertOptionsInput {
            history_entry: Some(history_entry("usr_bob", "Friend")),
            force_history: false,
        },
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    let bob = rows.iter().find(|row| row.user_id == "usr_bob").unwrap();
    assert_eq!(bob.friend_number, 6);
    assert_eq!(bob.trust_level, "Visitor");
    let history = all_history(&db);
    assert_eq!(history[0].friend_number, 6);
    assert_eq!(history[0].trust_level, "Visitor");
}

#[test]
fn new_friend_number_skips_numbers_held_by_unfriended_users() {
    let (_dir, db) = test_db("next-friend-number-after-unfriend");
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Alice", Some("Known"), 3),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_carol", "Carol", Some("Known"), 8),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();
    db.write_transaction(|tx| {
        delete_friend_log_current(
            tx,
            "usrself",
            &FriendLogDelete {
                target_user_id: "usr_carol".into(),
                created_at: "2026-06-01T00:00:00Z".into(),
            },
        )
    })
    .unwrap();

    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_bob", "Bob", None, 0),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    let bob = rows.iter().find(|row| row.user_id == "usr_bob").unwrap();
    assert_eq!(bob.friend_number, 9);
}

#[test]
fn friend_log_upsert_current_keeps_known_trust_and_name_when_the_update_lacks_them() {
    let (_dir, db) = test_db("upsert-keep-known-facts");
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Alice", Some("Trusted"), 3),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();

    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Unknown", None, 0),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(rows[0].display_name, "Alice");
    assert_eq!(rows[0].trust_level, "Trusted");
    assert_eq!(rows[0].friend_number, 3);
}

#[test]
fn friend_log_upsert_current_skips_history_on_update_unless_forced() {
    let (_dir, db) = test_db("upsert-update-history");
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Alice", Some("Known"), 1),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();

    let without_force = friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Alice", Some("Known"), 1),
        FriendLogUpsertOptionsInput {
            history_entry: Some(history_entry("usr_alice", "TrustLevel")),
            force_history: false,
        },
    )
    .unwrap();
    assert_eq!(without_force.history_count, 0);

    let with_force = friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_alice", "Alice", Some("Known"), 1),
        FriendLogUpsertOptionsInput {
            history_entry: Some(history_entry("usr_alice", "TrustLevel")),
            force_history: true,
        },
    )
    .unwrap();
    assert_eq!(with_force.history_count, 1);
}

#[test]
fn friend_log_history_add_skips_entries_missing_type_or_user_id() {
    let (_dir, db) = test_db("history-add-skip");

    let count = friend_log_history_add(
        &db,
        "usr_self".into(),
        vec![
            history_entry("usr_alice", "Friend"),
            history_entry("usr_bob", ""),
            history_entry("", "Friend"),
        ],
    )
    .unwrap();

    assert_eq!(count, 1);
    let history = all_history(&db);
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].user_id, "usr_alice");
}

#[test]
fn friend_log_history_delete_uses_row_id_when_positive_and_composite_key_otherwise() {
    let (_dir, db) = test_db("history-delete");
    friend_log_history_add(
        &db,
        "usr_self".into(),
        vec![
            history_entry("usr_alice", "Friend"),
            history_entry("usr_bob", "Friend"),
        ],
    )
    .unwrap();
    let rows = all_history(&db);
    assert_eq!(rows.len(), 2);
    let alice_row_id = rows
        .iter()
        .find(|row| row.user_id == "usr_alice")
        .unwrap()
        .row_id;

    let mut by_id = history_entry("usr_alice", "Friend");
    by_id.row_id = Value::from(alice_row_id);
    friend_log_history_delete(&db, "usr_self".into(), by_id).unwrap();

    let remaining_after_id_delete = all_history(&db);
    assert_eq!(remaining_after_id_delete.len(), 1);
    assert_eq!(remaining_after_id_delete[0].user_id, "usr_bob");

    friend_log_history_delete(&db, "usr_self".into(), history_entry("usr_bob", "Friend")).unwrap();

    assert!(all_history(&db).is_empty());
}

#[test]
fn friend_log_history_query_filters_by_target_user_and_types() {
    let (_dir, db) = test_db("history-query-filters");
    friend_log_history_add(
        &db,
        "usr_self".into(),
        vec![
            history_entry("usr_alice", "Friend"),
            history_entry("usr_alice", "TrustLevel"),
            history_entry("usr_bob", "Friend"),
        ],
    )
    .unwrap();

    let alice_only = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: "usr_alice".into(),
            types: Vec::new(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(alice_only.len(), 2);

    let alice_trust_level_only = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: "usr_alice".into(),
            types: vec!["TrustLevel".into()],
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(alice_trust_level_only.len(), 1);
    assert_eq!(alice_trust_level_only[0].r#type, "TrustLevel");
}

#[test]
fn friend_log_history_pages_keep_equal_timestamps_and_owner_filters() {
    use vrcx_0_contracts::friend_log::FriendLogHistoryCursor;
    let (_dir, db) = test_db("history-cursor");
    friend_log_history_add(
        &db,
        "usr_self".into(),
        vec![
            history_entry("usr_a", "Friend"),
            history_entry("usr_b", "Unfriend"),
            history_entry("usr_c", "Friend"),
            history_entry("usr_d", "Friend"),
        ],
    )
    .unwrap();
    friend_log_history_add(
        &db,
        "usr_other".into(),
        vec![history_entry("usr_foreign", "Friend")],
    )
    .unwrap();
    let query = FriendLogHistoryQueryInput {
        user_id: "usr_self".into(),
        excluded_types: vec!["Unfriend".into()],
        limit: Some(2),
        ..Default::default()
    };
    let first = friend_log_history_query(&db, query.clone()).unwrap();
    assert_eq!(
        first
            .iter()
            .map(|row| row.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_d", "usr_c"]
    );
    let cursor = FriendLogHistoryCursor {
        created_at: first[1].created_at.clone(),
        row_id: first[1].row_id,
    };
    friend_log_history_add(
        &db,
        "usr_self".into(),
        vec![history_entry("usr_new", "Friend")],
    )
    .unwrap();
    let older = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            cursor: Some(cursor),
            ..query
        },
    )
    .unwrap();
    assert_eq!(older.len(), 1);
    assert_eq!(older[0].user_id, "usr_a");
}

#[test]
fn friend_log_history_date_range_includes_endpoints_and_handles_timestamp_offsets() {
    let (_dir, db) = test_db("history-date-range");
    let entries = [
        ("usr_before", "2026-08-31T14:59:59.999Z"),
        ("usr_start", "2026-09-01T00:00:00+09:00"),
        ("usr_end", "2026-09-01T14:59:59.999Z"),
        ("usr_after", "2026-09-01T15:00:00Z"),
    ]
    .into_iter()
    .map(|(id, date)| {
        let mut entry = history_entry(id, "Friend");
        entry.created_at = date.into();
        entry
    })
    .collect();
    friend_log_history_add(&db, "usr_self".into(), entries).unwrap();
    let query = FriendLogHistoryQueryInput {
        user_id: "usr_self".into(),
        date_from: "2026-08-31T15:00:00.000Z".into(),
        date_to: "2026-09-01T14:59:59.999Z".into(),
        ..Default::default()
    };
    let rows = friend_log_history_query(&db, query.clone()).unwrap();
    assert_eq!(rows.len(), 2);
    assert!(rows
        .iter()
        .all(|row| ["usr_start", "usr_end"].contains(&row.user_id.as_str())));
    let from_only = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            date_to: String::new(),
            ..query
        },
    )
    .unwrap();
    assert_eq!(from_only.len(), 3);
}

#[test]
fn friend_log_history_cursor_orders_actual_times_across_legacy_formats() {
    use vrcx_0_contracts::friend_log::FriendLogHistoryCursor;
    let (_dir, db) = test_db("history-time-order");
    let entries = [
        ("usr_older", "2026-09-01T00:00:00Z"),
        ("usr_newer", "2026-09-01T00:00:00.500Z"),
        ("usr_same_time", "2026-09-01T09:00:00+09:00"),
        ("usr_unknown_time", ""),
    ]
    .into_iter()
    .map(|(id, date)| {
        let mut entry = history_entry(id, "Friend");
        entry.created_at = date.into();
        entry
    })
    .collect();
    friend_log_history_add(&db, "usr_self".into(), entries).unwrap();
    let first = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            limit: Some(2),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        first
            .iter()
            .map(|row| row.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_newer", "usr_same_time"]
    );
    let second = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            limit: Some(2),
            cursor: Some(FriendLogHistoryCursor {
                created_at: first[1].created_at.clone(),
                row_id: first[1].row_id,
            }),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        second
            .iter()
            .map(|row| row.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_older", "usr_unknown_time"]
    );
}

#[test]
fn friend_log_replace_current_persists_roster_avatar_urls() {
    let (_dir, db) = test_db("replace-avatar");

    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            FriendLogCurrentEntryInput {
                user_id: "usr_alice".into(),
                display_name: "Alice".into(),
                trust_level: Some("Known".into()),
                friend_number: Value::from(1),
                avatar_url: "https://images.example/alice-thumb.png".into(),
                profile_json: None,
            },
            FriendLogCurrentEntryInput {
                user_id: "usr_bob".into(),
                display_name: "Bob".into(),
                trust_level: None,
                friend_number: Value::from(2),
                avatar_url: String::new(),
                profile_json: None,
            },
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    let alice = rows.iter().find(|row| row.user_id == "usr_alice").unwrap();
    assert_eq!(alice.avatar_url, "https://images.example/alice-thumb.png");
    let bob = rows.iter().find(|row| row.user_id == "usr_bob").unwrap();
    assert_eq!(bob.avatar_url, "");
}

#[test]
fn friend_log_upsert_current_keeps_avatar_when_the_update_has_none() {
    let (_dir, db) = test_db("upsert-avatar");
    let with_avatar = |avatar_url: &str| FriendLogCurrentEntryInput {
        user_id: "usr_alice".into(),
        display_name: "Alice".into(),
        trust_level: Some("Known".into()),
        friend_number: Value::from(1),
        avatar_url: avatar_url.into(),
        profile_json: None,
    };

    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        with_avatar("https://images.example/old.png"),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();
    // 空串不覆盖：没有头像信息的更新保留旧头像。
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        with_avatar(""),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();
    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(rows[0].avatar_url, "https://images.example/old.png");

    // 非空头像覆盖旧值。
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        with_avatar("https://images.example/new.png"),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();
    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(rows[0].avatar_url, "https://images.example/new.png");
}

#[test]
fn friend_log_replace_current_keeps_stored_friend_numbers_and_appends_new_friends() {
    let (_dir, db) = test_db("replace-preserve-friend-numbers");
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_alice", "Alice", Some("Known"), 30),
            current_entry("usr_bob", "Bob", Some("Known"), 98),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    // 整表重建（老库迁移后的首次初始化）不是重排序号：已有行即使传入 0 或
    // 临时序号，也必须保留库内的官方好友序；新行追加在 MAX(current)+1 上。
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_bob", "Bob", Some("Known"), 2),
            current_entry("usr_alice", "Alice", Some("Known"), 0),
            current_entry("usr_carol", "Carol", Some("Known"), 0),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    let number = |user_id: &str| {
        rows.iter()
            .find(|row| row.user_id == user_id)
            .unwrap()
            .friend_number
    };
    assert_eq!(number("usr_alice"), 30);
    assert_eq!(number("usr_bob"), 98);
    assert_eq!(number("usr_carol"), 99);
}

#[test]
fn friend_log_replace_current_allocates_numbers_for_rows_without_one() {
    let (_dir, db) = test_db("replace-allocate-friend-number");
    // 旧导入的行没有序号（0）：replace 必须补一个，而不是把 0 留在库里。
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_alice", "Alice", Some("Known"), 0),
            current_entry("usr_bob", "Bob", Some("Known"), 0),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(rows[0].friend_number, 1);
    assert_eq!(rows[1].friend_number, 2);

    // 再次重建：上面分到的号变成库值，必须被保留。
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_bob", "Bob", Some("Known"), 0),
            current_entry("usr_alice", "Alice", Some("Known"), 0),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();
    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    let bob = rows.iter().find(|row| row.user_id == "usr_bob").unwrap();
    let alice = rows.iter().find(|row| row.user_id == "usr_alice").unwrap();
    assert_eq!(bob.friend_number, 2);
    assert_eq!(alice.friend_number, 1);
}

#[test]
fn friend_log_replace_current_appends_after_numbers_held_by_unfriended_users() {
    let (_dir, db) = test_db("replace-next-number-after-unfriend");
    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![current_entry("usr_alice", "Alice", Some("Known"), 30)],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();
    friend_log_upsert_current(
        &db,
        "usr_self".into(),
        current_entry("usr_carol", "Carol", Some("Known"), 0),
        FriendLogUpsertOptionsInput::default(),
    )
    .unwrap();
    // carol 拿到 31；删掉后她的号进入历史表，新行不能回收这个号。
    db.write_transaction(|tx| {
        delete_friend_log_current(
            tx,
            "usrself",
            &FriendLogDelete {
                target_user_id: "usr_carol".into(),
                created_at: "2026-06-01T00:00:00Z".into(),
            },
        )
    })
    .unwrap();

    friend_log_replace_current(
        &db,
        "usr_self".into(),
        vec![
            current_entry("usr_alice", "Alice", Some("Known"), 0),
            current_entry("usr_dave", "Dave", Some("Known"), 0),
        ],
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    let dave = rows.iter().find(|row| row.user_id == "usr_dave").unwrap();
    assert_eq!(dave.friend_number, 32);
}

#[test]
fn latest_friend_event_times_keeps_the_most_recent_friend_event_per_friend() {
    let (_dir, db) = test_db("latest-friend-event-times");
    let mut entries = Vec::new();
    for (user_id, kind, created_at) in [
        ("usr_a", "Friend", "2025-01-01T00:00:00.000Z"),
        ("usr_b", "Friend", "2025-01-01T00:00:00.000Z"),
        ("usr_b", "Unfriend", "2025-02-01T00:00:00.000Z"),
        ("usr_b", "Friend", "2025-03-01T00:00:00.000Z"),
        ("usr_c", "TrustLevel", "2025-04-01T00:00:00.000Z"),
    ] {
        let mut entry = history_entry(user_id, kind);
        entry.created_at = created_at.into();
        entries.push(entry);
    }
    friend_log_history_add(&db, "usr_self".into(), entries).unwrap();

    let latest = friend_log_latest_friend_event_times(&db, "usr_self".into()).unwrap();

    assert_eq!(
        latest.get("usr_a").map(String::as_str),
        Some("2025-01-01T00:00:00.000Z")
    );
    // 被删过又重新加回：取最近一次 Friend 事件，忽略 Unfriend 事件。
    assert_eq!(
        latest.get("usr_b").map(String::as_str),
        Some("2025-03-01T00:00:00.000Z")
    );
    assert!(!latest.contains_key("usr_c"));
}

fn seeded_roster(db: &DatabaseService, user_id: &str, entries: Vec<FriendLogCurrentEntryInput>) {
    friend_log_replace_current(
        db,
        user_id.into(),
        entries,
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();
}

fn numbers_by_id(db: &DatabaseService, user_id: &str) -> Vec<(String, i64)> {
    friend_log_current_list(db, user_id.into())
        .unwrap()
        .into_iter()
        .map(|row| (row.user_id, row.friend_number))
        .collect()
}

#[test]
fn renumbering_follows_the_official_friend_order_and_appends_leftovers() {
    let (_dir, db) = test_db("renumber-order");
    seeded_roster(
        &db,
        "usr_self",
        vec![
            current_entry("usr_a", "Alice", Some("Known"), 5),
            current_entry("usr_b", "Bob", Some("Known"), 9),
            current_entry("usr_c", "Carol", Some("Known"), 3),
            current_entry("usr_d", "Dave", Some("Known"), 7),
        ],
    );

    let result = friend_log_current_renumber(
        &db,
        "usr_self".into(),
        &[
            "usr_d".to_string(),
            // 表里没有的 id 不占号。
            "usr_missing".to_string(),
            "usr_a".to_string(),
        ],
    )
    .unwrap();

    assert_eq!(
        result,
        RenumberResult {
            total: 4,
            renumbered: 2,
            appended: 2,
            // d(7→1)、a(5→2)、b(9→4) 被改写；c 追加时正好仍是 3，不算改动。
            changed: 3,
        }
    );
    // 官方序前两号，随后是库内剩余行：按原 friend_number 保持相对顺序。
    assert_eq!(
        numbers_by_id(&db, "usr_self"),
        vec![
            ("usr_d".to_string(), 1),
            ("usr_a".to_string(), 2),
            ("usr_c".to_string(), 3),
            ("usr_b".to_string(), 4),
        ]
    );
}

#[test]
fn renumbering_keeps_display_name_order_for_leftover_rows_with_equal_numbers() {
    let (_dir, db) = test_db("renumber-name-order");
    seeded_roster(
        &db,
        "usr_self",
        vec![
            current_entry("usr_z", "zoe", Some("Known"), 0),
            current_entry("usr_y", "Amy", Some("Known"), 0),
            current_entry("usr_x", "Bob", Some("Known"), 0),
        ],
    );
    // 老库迁来的行可能全是同一个（0）号：此时按 display_name 保持相对顺序。
    db.execute_non_query(
        "UPDATE usrself_friend_log_current SET friend_number = 0",
        &Default::default(),
    )
    .unwrap();

    let result =
        friend_log_current_renumber(&db, "usr_self".into(), &["usr_missing".to_string()]).unwrap();

    assert_eq!(result.renumbered, 0);
    assert_eq!(result.appended, 3);
    // 全是 0 号行：三行都要重新落号。
    assert_eq!(result.changed, 3);
    assert_eq!(
        numbers_by_id(&db, "usr_self"),
        vec![
            ("usr_y".to_string(), 1),
            ("usr_x".to_string(), 2),
            ("usr_z".to_string(), 3),
        ]
    );
}

#[test]
fn renumbering_ignores_duplicate_ids_in_the_official_order() {
    let (_dir, db) = test_db("renumber-duplicates");
    seeded_roster(
        &db,
        "usr_self",
        vec![
            current_entry("usr_a", "Alice", Some("Known"), 2),
            current_entry("usr_b", "Bob", Some("Known"), 1),
        ],
    );

    let result = friend_log_current_renumber(
        &db,
        "usr_self".into(),
        &[
            "usr_b".to_string(),
            "usr_b".to_string(),
            "usr_a".to_string(),
        ],
    )
    .unwrap();

    assert_eq!(result.renumbered, 2);
    // b=1、a=2 本来就在正确位置，一行都不该被写。
    assert_eq!(result.changed, 0);
    assert_eq!(
        numbers_by_id(&db, "usr_self"),
        vec![("usr_b".to_string(), 1), ("usr_a".to_string(), 2)]
    );
}

#[test]
fn renumbering_with_an_empty_order_and_empty_roster_is_a_no_op() {
    let (_dir, db) = test_db("renumber-empty");
    friend_log_current_list(&db, "usr_self".into()).unwrap();

    let empty = friend_log_current_renumber(&db, "usr_self".into(), &[]).unwrap();
    assert_eq!(empty, RenumberResult::default());

    seeded_roster(
        &db,
        "usr_self",
        vec![current_entry("usr_a", "Alice", Some("Known"), 1)],
    );
    let unchanged = friend_log_current_renumber(&db, "usr_self".into(), &[]).unwrap();
    assert_eq!(
        unchanged,
        RenumberResult {
            total: 1,
            renumbered: 0,
            appended: 1,
            // 唯一一行本来就是 1 号，空官方序重排后不变。
            changed: 0,
        }
    );
    assert_eq!(
        numbers_by_id(&db, "usr_self"),
        vec![("usr_a".to_string(), 1)]
    );
}

#[test]
fn renumbering_only_touches_the_requested_owner_table() {
    let (_dir, db) = test_db("renumber-owner-isolation");
    seeded_roster(
        &db,
        "usr_self",
        vec![
            current_entry("usr_a", "Alice", Some("Known"), 2),
            current_entry("usr_b", "Bob", Some("Known"), 1),
        ],
    );
    seeded_roster(
        &db,
        "usr_other",
        vec![
            current_entry("usr_a", "Alice", Some("Known"), 2),
            current_entry("usr_b", "Bob", Some("Known"), 1),
        ],
    );

    let result =
        friend_log_current_renumber(&db, "usr_self".into(), &["usr_a".to_string()]).unwrap();
    assert_eq!(result.changed, 2);

    assert_eq!(
        numbers_by_id(&db, "usr_self"),
        vec![("usr_a".to_string(), 1), ("usr_b".to_string(), 2)]
    );
    assert_eq!(
        numbers_by_id(&db, "usr_other"),
        vec![("usr_b".to_string(), 1), ("usr_a".to_string(), 2)]
    );
}

#[test]
fn renumbering_rejects_a_blank_owner_id() {
    let (_dir, db) = test_db("renumber-blank-owner");

    assert!(friend_log_current_renumber(&db, "   ".into(), &[]).is_err());
}

#[test]
fn renumbering_leaves_display_names_trust_and_history_alone() {
    let (_dir, db) = test_db("renumber-keeps-metadata");
    seeded_roster(
        &db,
        "usr_self",
        vec![
            current_entry("usr_a", "Alice", Some("Trusted"), 2),
            current_entry("usr_b", "Bob", Some("Known"), 1),
        ],
    );

    let result =
        friend_log_current_renumber(&db, "usr_self".into(), &["usr_b".to_string()]).unwrap();
    // b=1 已在正确位置，a 追加后仍落在 2：一行都不该被写。
    assert_eq!(result.renumbered, 1);
    assert_eq!(result.appended, 1);
    assert_eq!(result.changed, 0);

    let rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    assert_eq!(rows[0].user_id, "usr_b");
    assert_eq!(rows[0].display_name, "Bob");
    assert_eq!(rows[0].trust_level, "Known");
    assert_eq!(rows[1].user_id, "usr_a");
    assert_eq!(rows[1].trust_level, "Trusted");
    assert!(all_history(&db).is_empty());
}

#[test]
fn renumbering_reports_only_the_rows_that_actually_moved() {
    let (_dir, db) = test_db("renumber-changed-count");
    // 大部分号已经是对的（a=1,b=2,c=3），官方序只在尾部交换了 d/e。
    seeded_roster(
        &db,
        "usr_self",
        vec![
            current_entry("usr_a", "Alice", Some("Known"), 1),
            current_entry("usr_b", "Bob", Some("Known"), 2),
            current_entry("usr_c", "Carol", Some("Known"), 3),
            current_entry("usr_d", "Dave", Some("Known"), 4),
            current_entry("usr_e", "Eve", Some("Known"), 5),
        ],
    );

    let result = friend_log_current_renumber(
        &db,
        "usr_self".into(),
        &[
            "usr_a".to_string(),
            "usr_b".to_string(),
            "usr_c".to_string(),
            "usr_e".to_string(),
            "usr_d".to_string(),
        ],
    )
    .unwrap();

    assert_eq!(
        result,
        RenumberResult {
            total: 5,
            // 仍然整段落在官方序 1..=N 里。
            renumbered: 5,
            appended: 0,
            // 只有 d、e 两个号被改写。
            changed: 2,
        }
    );
    assert_eq!(
        numbers_by_id(&db, "usr_self"),
        vec![
            ("usr_a".to_string(), 1),
            ("usr_b".to_string(), 2),
            ("usr_c".to_string(), 3),
            ("usr_e".to_string(), 4),
            ("usr_d".to_string(), 5),
        ]
    );
}

#[test]
fn renumbering_a_correct_roster_changes_nothing() {
    let (_dir, db) = test_db("renumber-already-correct");
    seeded_roster(
        &db,
        "usr_self",
        vec![
            current_entry("usr_a", "Alice", Some("Known"), 1),
            current_entry("usr_b", "Bob", Some("Known"), 2),
            current_entry("usr_c", "Carol", Some("Known"), 3),
        ],
    );

    let result = friend_log_current_renumber(
        &db,
        "usr_self".into(),
        &[
            "usr_a".to_string(),
            "usr_b".to_string(),
            "usr_c".to_string(),
        ],
    )
    .unwrap();

    assert_eq!(result.renumbered, 3);
    assert_eq!(result.appended, 0);
    assert_eq!(result.changed, 0);
}

#[test]
fn renumbering_reports_leftover_rows_that_moved_after_the_number_run() {
    let (_dir, db) = test_db("renumber-appended-changed");
    // 已不在官方好友序里、号也很靠后的旧行：保留但需要被排进紧邻的号段。
    seeded_roster(
        &db,
        "usr_self",
        vec![
            current_entry("usr_a", "Alice", Some("Known"), 1),
            current_entry("usr_old", "Old Friend", Some("Known"), 97),
        ],
    );

    let result =
        friend_log_current_renumber(&db, "usr_self".into(), &["usr_a".to_string()]).unwrap();

    assert_eq!(result.renumbered, 1);
    assert_eq!(result.appended, 1);
    assert_eq!(result.changed, 1);
    assert_eq!(
        numbers_by_id(&db, "usr_self"),
        vec![("usr_a".to_string(), 1), ("usr_old".to_string(), 2)]
    );
}
