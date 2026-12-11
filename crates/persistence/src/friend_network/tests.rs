use std::path::PathBuf;

use super::*;
use crate::ownership::owner_id_get_or_insert;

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
            "vrcx-0-friend-network-{name}-{}-{nonce}",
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

fn test_db(name: &str) -> DatabaseService {
    let dir = TestDir::new(name);
    DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap()
}

fn owner_row_id(db: &DatabaseService, owner: &OwnerId) -> i64 {
    owner_id_get_or_insert(db, owner).unwrap().value()
}

fn insert_join_leave(
    db: &DatabaseService,
    owner_id: i64,
    created_at: &str,
    kind: &str,
    display_name: &str,
    user_id: &str,
    location: &str,
) {
    db.execute_non_query(
        &format!(
            "INSERT INTO {TABLE_JOIN_LEAVE}
                (created_at, type, display_name, location, user_id, time, owner_id)
             VALUES (@created_at, @type, @display_name, @location, @user_id, 0, @owner_id)"
        ),
        &ParamsBuilder::new()
            .set("created_at", created_at.to_string())
            .set("type", kind.to_string())
            .set("display_name", display_name.to_string())
            .set("location", location.to_string())
            .set("user_id", user_id.to_string())
            .set("owner_id", owner_id)
            .build(),
    )
    .unwrap();
}

#[test]
fn met_users_aggregates_owner_rows_and_excludes_self() {
    let db = test_db("met-users");
    let owner_a = OwnerId::new("usr_3e988ab8-296b-47f8-8b9e-d79a1be0f7fb");
    let owner_b = OwnerId::new("usr_9a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9");
    let row_a = owner_row_id(&db, &owner_a);
    let row_b = owner_row_id(&db, &owner_b);
    ensure_game_log_tables(&db).unwrap();

    // 同一个玩家在不同世界出现两次：COUNT(DISTINCT location) = 2。
    insert_join_leave(
        &db,
        row_a,
        "2026-01-01T10:00:00.000Z",
        "OnPlayerJoined",
        "Alice",
        "usr_met_1",
        "wrld_a:1",
    );
    insert_join_leave(
        &db,
        row_a,
        "2026-01-03T10:00:00.000Z",
        "OnPlayerJoined",
        "Alice",
        "usr_met_1",
        "wrld_a:2",
    );
    // 同一世界重复出现不增加 join_count。
    insert_join_leave(
        &db,
        row_a,
        "2026-01-04T10:00:00.000Z",
        "OnPlayerJoined",
        "Alice",
        "usr_met_1",
        "wrld_a:2",
    );
    // 离开事件不参与聚合。
    insert_join_leave(
        &db,
        row_a,
        "2026-01-05T10:00:00.000Z",
        "OnPlayerLeft",
        "Alice",
        "usr_met_1",
        "wrld_a:3",
    );
    insert_join_leave(
        &db,
        row_a,
        "2026-01-02T10:00:00.000Z",
        "OnPlayerJoined",
        "Bob",
        "usr_met_2",
        "wrld_b:1",
    );
    // 自己出现在日志里：必须排除。
    insert_join_leave(
        &db,
        row_a,
        "2026-01-06T10:00:00.000Z",
        "OnPlayerJoined",
        "Me",
        owner_a.as_str(),
        "wrld_a:1",
    );
    // 空 user_id 行（世界切换等）必须跳过。
    insert_join_leave(
        &db,
        row_a,
        "2026-01-07T10:00:00.000Z",
        "OnPlayerJoined",
        "World",
        "   ",
        "wrld_a:1",
    );
    // 另一个账号的行不能串进来。
    insert_join_leave(
        &db,
        row_b,
        "2026-01-08T10:00:00.000Z",
        "OnPlayerJoined",
        "Carol",
        "usr_met_b",
        "wrld_c:1",
    );
    // 旧库 owner_id = 0 的历史行两个账号都可见。
    insert_join_leave(
        &db,
        0,
        "2026-01-09T10:00:00.000Z",
        "OnPlayerJoined",
        "Legacy",
        "usr_legacy",
        "wrld_d:1",
    );

    let rows_a = friend_network_met_users(&db, owner_a.clone()).unwrap();
    let summary_a = rows_a
        .iter()
        .map(|row| {
            (
                row.user_id.as_str(),
                row.display_name.as_str(),
                row.join_count,
                row.last_seen.as_str(),
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(
        summary_a,
        vec![
            ("usr_legacy", "Legacy", 1, "2026-01-09T10:00:00.000Z"),
            ("usr_met_1", "Alice", 2, "2026-01-04T10:00:00.000Z"),
            ("usr_met_2", "Bob", 1, "2026-01-02T10:00:00.000Z"),
        ]
    );

    let ids_b = friend_network_met_users(&db, owner_b)
        .unwrap()
        .into_iter()
        .map(|row| row.user_id)
        .collect::<Vec<_>>();
    assert_eq!(ids_b, vec!["usr_legacy", "usr_met_b"]);
}

#[test]
fn analysis_save_and_list_round_trip() {
    let db = test_db("analysis-round-trip");
    let owner = OwnerId::new("usr_owner");

    friend_network_analysis_save(
        &db,
        owner.clone(),
        FriendNetworkAnalysisSaveInput {
            user_id: "usr_target".into(),
            friend_ids: vec![
                "usr_friend_1".into(),
                " usr_friend_2 ".into(),
                "usr_friend_1".into(),
                String::new(),
            ],
            opted_out: false,
        },
    )
    .unwrap();

    let rows = friend_network_analysis_list(&db, owner.clone()).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].user_id, "usr_target");
    assert_eq!(rows[0].friend_ids, vec!["usr_friend_1", "usr_friend_2"]);
    assert!(!rows[0].last_fetched_at.is_empty());
    assert!(!rows[0].opted_out);

    // 覆盖写：friend_ids 被替换，opted_out 落库为 true。
    friend_network_analysis_save(
        &db,
        owner.clone(),
        FriendNetworkAnalysisSaveInput {
            user_id: "usr_target".into(),
            friend_ids: vec!["usr_friend_3".into()],
            opted_out: true,
        },
    )
    .unwrap();

    let rows = friend_network_analysis_list(&db, owner).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].friend_ids, vec!["usr_friend_3"]);
    assert!(rows[0].opted_out);
    assert!(!rows[0].last_fetched_at.is_empty());
}

#[test]
fn analysis_rows_are_isolated_per_owner() {
    let db = test_db("analysis-owner-scope");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");

    for (owner, friend_id) in [(&owner_a, "usr_friend_a"), (&owner_b, "usr_friend_b")] {
        friend_network_analysis_save(
            &db,
            owner.clone(),
            FriendNetworkAnalysisSaveInput {
                user_id: "usr_target".into(),
                friend_ids: vec![friend_id.into()],
                opted_out: false,
            },
        )
        .unwrap();
    }

    let rows_a = friend_network_analysis_list(&db, owner_a).unwrap();
    assert_eq!(rows_a.len(), 1);
    assert_eq!(rows_a[0].friend_ids, vec!["usr_friend_a"]);
    let rows_b = friend_network_analysis_list(&db, owner_b).unwrap();
    assert_eq!(rows_b.len(), 1);
    assert_eq!(rows_b[0].friend_ids, vec!["usr_friend_b"]);
}

#[test]
fn empty_owner_or_target_is_rejected_or_graceful() {
    let db = test_db("empty-inputs");
    let owner = OwnerId::new("usr_owner");
    let missing = OwnerId::default();

    ensure_game_log_tables(&db).unwrap();
    assert!(friend_network_met_users(&db, missing.clone())
        .unwrap()
        .is_empty());
    assert!(friend_network_analysis_list(&db, missing.clone())
        .unwrap()
        .is_empty());
    assert!(friend_network_analysis_save(
        &db,
        missing,
        FriendNetworkAnalysisSaveInput {
            user_id: "usr_target".into(),
            friend_ids: Vec::new(),
            opted_out: false,
        },
    )
    .is_err());
    assert!(friend_network_analysis_save(
        &db,
        owner.clone(),
        FriendNetworkAnalysisSaveInput {
            user_id: "   ".into(),
            friend_ids: Vec::new(),
            opted_out: false,
        },
    )
    .is_err());
    assert!(friend_network_analysis_list(&db, owner).unwrap().is_empty());
}

#[test]
fn met_users_for_owners_merges_accounts_and_excludes_all_owners() {
    let db = test_db("met-users-owners");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");
    let row_a = owner_row_id(&db, &owner_a);
    let row_b = owner_row_id(&db, &owner_b);
    ensure_game_log_tables(&db).unwrap();

    // 两个账号在同一个实例遇到同一位玩家：COUNT(DISTINCT location) 只算一次。
    insert_join_leave(
        &db,
        row_a,
        "2026-01-01T10:00:00.000Z",
        "OnPlayerJoined",
        "Alice",
        "usr_met_1",
        "wrld_shared:1",
    );
    insert_join_leave(
        &db,
        row_b,
        "2026-01-02T11:00:00.000Z",
        "OnPlayerJoined",
        "Alice",
        "usr_met_1",
        "wrld_shared:1",
    );
    // B 账号独有的玩家。
    insert_join_leave(
        &db,
        row_b,
        "2026-01-01T09:00:00.000Z",
        "OnPlayerJoined",
        "Bob",
        "usr_met_2",
        "wrld_b:1",
    );
    // 两个账号自己出现在日志里：都必须排除。
    insert_join_leave(
        &db,
        row_a,
        "2026-01-03T10:00:00.000Z",
        "OnPlayerJoined",
        "Me A",
        owner_a.as_str(),
        "wrld_shared:1",
    );
    insert_join_leave(
        &db,
        row_b,
        "2026-01-03T11:00:00.000Z",
        "OnPlayerJoined",
        "Me B",
        owner_b.as_str(),
        "wrld_shared:1",
    );
    // 旧库未归属的历史行仍是公共可见的。
    insert_join_leave(
        &db,
        0,
        "2026-01-01T08:00:00.000Z",
        "OnPlayerJoined",
        "Legacy",
        "usr_legacy",
        "wrld_d:1",
    );
    // 离开事件不参与聚合。
    insert_join_leave(
        &db,
        row_b,
        "2026-01-01T12:00:00.000Z",
        "OnPlayerLeft",
        "Alice",
        "usr_met_1",
        "wrld_shared:1",
    );

    let merged = friend_network_met_users_for_owners(&db, &[owner_a.clone(), owner_b]).unwrap();
    assert_eq!(
        merged
            .iter()
            .map(|row| (
                row.user_id.as_str(),
                row.display_name.as_str(),
                row.join_count,
                row.last_seen.as_str(),
            ))
            .collect::<Vec<_>>(),
        vec![
            ("usr_met_1", "Alice", 1, "2026-01-02T11:00:00.000Z"),
            ("usr_met_2", "Bob", 1, "2026-01-01T09:00:00.000Z"),
            ("usr_legacy", "Legacy", 1, "2026-01-01T08:00:00.000Z"),
        ]
    );

    // 单账号旧路径只看到自己的行 + 历史行（另一个账号的不串进来）。
    let single = friend_network_met_users(&db, owner_a).unwrap();
    assert_eq!(
        single
            .iter()
            .map(|row| row.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_met_1", "usr_legacy"]
    );
}

#[test]
fn analysis_list_for_owners_keeps_latest_result_per_user() {
    let db = test_db("analysis-owners");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");
    let prefix_a = normalize_user_table_prefix(owner_a.as_str()).unwrap();
    let prefix_b = normalize_user_table_prefix(owner_b.as_str()).unwrap();
    ensure_user_store_tables(&db, &prefix_a).unwrap();
    ensure_user_store_tables(&db, &prefix_b).unwrap();

    insert_raw_analysis(
        &db,
        &prefix_a,
        "usr_shared",
        r#"["usr_friend_a"]"#,
        "2026-01-01T00:00:00.000Z",
        false,
    );
    insert_raw_analysis(
        &db,
        &prefix_b,
        "usr_shared",
        r#"["usr_friend_b1","usr_friend_b2"]"#,
        "2026-02-01T00:00:00.000Z",
        false,
    );
    insert_raw_analysis(
        &db,
        &prefix_a,
        "usr_only_a",
        r#"["usr_friend_a"]"#,
        "2026-01-03T00:00:00.000Z",
        true,
    );

    let merged = friend_network_analysis_list_for_owners(&db, &[owner_a.clone(), owner_b]).unwrap();
    assert_eq!(
        merged
            .iter()
            .map(|row| (
                row.user_id.as_str(),
                row.friend_ids.clone(),
                row.last_fetched_at.as_str(),
                row.opted_out,
            ))
            .collect::<Vec<_>>(),
        vec![
            (
                "usr_only_a",
                vec!["usr_friend_a".to_string()],
                "2026-01-03T00:00:00.000Z",
                true
            ),
            (
                "usr_shared",
                vec!["usr_friend_b1".to_string(), "usr_friend_b2".to_string()],
                "2026-02-01T00:00:00.000Z",
                false
            ),
        ]
    );

    // 单账号路径保持原样。
    let single = friend_network_analysis_list(&db, owner_a).unwrap();
    let shared = single
        .iter()
        .find(|row| row.user_id == "usr_shared")
        .unwrap();
    assert_eq!(shared.friend_ids, vec!["usr_friend_a"]);
}

fn insert_raw_analysis(
    db: &DatabaseService,
    user_prefix: &str,
    user_id: &str,
    mutual_ids: &str,
    last_fetched_at: &str,
    opted_out: bool,
) {
    db.execute_non_query(
        &format!(
            "INSERT OR REPLACE INTO {user_prefix}_friend_network_user
                (user_id, mutual_ids, last_fetched_at, opted_out)
             VALUES (@user_id, @mutual_ids, @last_fetched_at, @opted_out)"
        ),
        &ParamsBuilder::new()
            .set("user_id", user_id.to_string())
            .set("mutual_ids", mutual_ids.to_string())
            .set("last_fetched_at", last_fetched_at.to_string())
            .set("opted_out", if opted_out { 1 } else { 0 })
            .build(),
    )
    .unwrap();
}
