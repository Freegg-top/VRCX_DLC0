use std::path::PathBuf;

use super::*;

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
            "vrcx-0-friend-groups-{name}-{}-{nonce}",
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

fn group(id: &str, name: &str) -> FriendGroupRefOutput {
    FriendGroupRefOutput {
        id: id.into(),
        name: name.into(),
    }
}

fn insert_raw_snapshot(
    db: &DatabaseService,
    user_prefix: &str,
    user_id: &str,
    group_ids: &str,
    updated_at: &str,
) {
    db.execute_non_query(
        &format!(
            "INSERT OR REPLACE INTO {user_prefix}_friend_group_snapshot
                (user_id, group_ids, updated_at)
             VALUES (@user_id, @group_ids, @updated_at)"
        ),
        &ParamsBuilder::new()
            .set("user_id", user_id.to_string())
            .set("group_ids", group_ids.to_string())
            .set("updated_at", updated_at.to_string())
            .build(),
    )
    .unwrap();
}

fn stored_group_ids(db: &DatabaseService, user_prefix: &str, user_id: &str) -> String {
    db.execute(
        &format!(
            "SELECT group_ids FROM {user_prefix}_friend_group_snapshot WHERE user_id = @user_id"
        ),
        &ParamsBuilder::new()
            .set("user_id", user_id.to_string())
            .build(),
    )
    .unwrap()
    .first()
    .map(|row| row_string(row, 0))
    .unwrap_or_default()
}

#[test]
fn snapshot_save_and_list_round_trip() {
    let db = test_db("round-trip");
    let owner = OwnerId::new("usr_owner");

    friend_group_snapshot_save(
        &db,
        owner.clone(),
        FriendGroupSnapshotSaveInput {
            user_id: " usr_target ".into(),
            groups: vec![
                group("group_a", "Close friends"),
                group(" group_b ", "Favorites"),
                // 重复 id 只保留第一次出现的名字。
                group("group_a", "Duplicated"),
                // 空白 id 直接丢弃。
                group("   ", "Empty"),
            ],
        },
    )
    .unwrap();

    let rows = friend_group_snapshot_list(&db, owner.clone()).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].user_id, "usr_target");
    assert_eq!(
        rows[0].groups,
        vec![
            group("group_a", "Close friends"),
            group("group_b", "Favorites")
        ]
    );
    assert!(!rows[0].updated_at.is_empty());

    // 名字必须真的落库，而不是只留 id。
    let user_prefix = normalize_user_table_prefix(owner.as_str()).unwrap();
    let stored = stored_group_ids(&db, &user_prefix, "usr_target");
    assert!(stored.contains("Close friends"));
    assert!(stored.contains("group_b"));

    // 覆盖写：空分组列表把旧快照清空，updated_at 重新写入。
    friend_group_snapshot_save(
        &db,
        owner.clone(),
        FriendGroupSnapshotSaveInput {
            user_id: "usr_target".into(),
            groups: Vec::new(),
        },
    )
    .unwrap();

    let rows = friend_group_snapshot_list(&db, owner).unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0].groups.is_empty());
    assert!(!rows[0].updated_at.is_empty());
}

#[test]
fn snapshot_tolerates_bad_group_json() {
    let db = test_db("bad-json");
    let owner = OwnerId::new("usr_owner");
    let user_prefix = normalize_user_table_prefix(owner.as_str()).unwrap();
    ensure_user_store_tables(&db, &user_prefix).unwrap();

    insert_raw_snapshot(
        &db,
        &user_prefix,
        "usr_not_json",
        "not json",
        "2026-01-01T00:00:00.000Z",
    );
    insert_raw_snapshot(
        &db,
        &user_prefix,
        "usr_not_array",
        "{\"id\":\"group_a\",\"name\":\"Close\"}",
        "2026-01-02T00:00:00.000Z",
    );
    insert_raw_snapshot(
        &db,
        &user_prefix,
        "usr_wrong_shape",
        "[1,2,3]",
        "2026-01-03T00:00:00.000Z",
    );
    insert_raw_snapshot(
        &db,
        &user_prefix,
        "usr_ok",
        "[{\"id\":\"group_a\",\"name\":\"Close\"}]",
        "2026-01-04T00:00:00.000Z",
    );
    // 空 user_id 行必须跳过（哪怕 JSON 合法）。
    insert_raw_snapshot(
        &db,
        &user_prefix,
        "",
        "[{\"id\":\"group_b\",\"name\":\"Ghost\"}]",
        "2026-01-05T00:00:00.000Z",
    );

    let rows = friend_group_snapshot_list(&db, owner).unwrap();
    assert_eq!(
        rows.iter()
            .map(|row| row.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_not_array", "usr_not_json", "usr_ok", "usr_wrong_shape"]
    );
    for row in rows.iter().filter(|row| row.user_id != "usr_ok") {
        assert!(
            row.groups.is_empty(),
            "row {} should fall back to empty groups",
            row.user_id
        );
    }
    let ok = rows.iter().find(|row| row.user_id == "usr_ok").unwrap();
    assert_eq!(ok.groups, vec![group("group_a", "Close")]);
    assert_eq!(ok.updated_at, "2026-01-04T00:00:00.000Z");
}

#[test]
fn snapshot_rows_are_isolated_per_owner() {
    let db = test_db("owner-scope");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");

    for (owner, group_id, group_name) in [
        (&owner_a, "group_a", "Close"),
        (&owner_b, "group_b", "Favorites"),
    ] {
        friend_group_snapshot_save(
            &db,
            owner.clone(),
            FriendGroupSnapshotSaveInput {
                user_id: "usr_target".into(),
                groups: vec![group(group_id, group_name)],
            },
        )
        .unwrap();
    }

    let rows_a = friend_group_snapshot_list(&db, owner_a).unwrap();
    assert_eq!(rows_a.len(), 1);
    assert_eq!(rows_a[0].groups, vec![group("group_a", "Close")]);
    let rows_b = friend_group_snapshot_list(&db, owner_b).unwrap();
    assert_eq!(rows_b.len(), 1);
    assert_eq!(rows_b[0].groups, vec![group("group_b", "Favorites")]);
}

#[test]
fn empty_owner_or_target_is_rejected_or_graceful() {
    let db = test_db("empty-inputs");
    let owner = OwnerId::new("usr_owner");
    let missing = OwnerId::default();

    assert!(friend_group_snapshot_list(&db, missing.clone())
        .unwrap()
        .is_empty());
    assert!(friend_group_snapshot_save(
        &db,
        missing,
        FriendGroupSnapshotSaveInput {
            user_id: "usr_target".into(),
            groups: Vec::new(),
        },
    )
    .is_err());
    assert!(friend_group_snapshot_save(
        &db,
        owner.clone(),
        FriendGroupSnapshotSaveInput {
            user_id: "   ".into(),
            groups: Vec::new(),
        },
    )
    .is_err());
    assert!(friend_group_snapshot_list(&db, owner).unwrap().is_empty());
}

#[test]
fn snapshot_list_for_owners_merges_groups_and_latest_timestamp() {
    let db = test_db("owners-merge");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");
    let prefix_a = normalize_user_table_prefix(owner_a.as_str()).unwrap();
    let prefix_b = normalize_user_table_prefix(owner_b.as_str()).unwrap();
    ensure_user_store_tables(&db, &prefix_a).unwrap();
    ensure_user_store_tables(&db, &prefix_b).unwrap();

    insert_raw_snapshot(
        &db,
        &prefix_a,
        "usr_target",
        r#"[{"id":"group_a","name":"Close"}]"#,
        "2026-01-01T00:00:00.000Z",
    );
    insert_raw_snapshot(
        &db,
        &prefix_b,
        "usr_target",
        r#"[{"id":"group_b","name":"Favorites"}]"#,
        "2026-02-01T00:00:00.000Z",
    );
    // 只在 B 账号出现的玩家。
    insert_raw_snapshot(
        &db,
        &prefix_b,
        "usr_solo",
        r#"[{"id":"group_s","name":"Solo"}]"#,
        "2026-01-15T00:00:00.000Z",
    );

    let merged = friend_group_snapshot_list_for_owners(&db, &[owner_a.clone(), owner_b]).unwrap();
    assert_eq!(
        merged
            .iter()
            .map(|row| row.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_solo", "usr_target"]
    );
    assert_eq!(merged[0].groups, vec![group("group_s", "Solo")]);
    assert_eq!(
        merged[1].groups,
        vec![group("group_a", "Close"), group("group_b", "Favorites")]
    );
    // 合并后取最新的更新时间。
    assert_eq!(merged[1].updated_at, "2026-02-01T00:00:00.000Z");

    // 单账号旧路径保持只看自己的分表。
    let single = friend_group_snapshot_list(&db, owner_a).unwrap();
    assert_eq!(single.len(), 1);
    assert_eq!(single[0].groups, vec![group("group_a", "Close")]);
    assert_eq!(single[0].updated_at, "2026-01-01T00:00:00.000Z");
}
