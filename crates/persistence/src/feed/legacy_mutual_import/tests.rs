use std::path::PathBuf;

use serde_json::Value;

use super::*;
use crate::common::{row_string, row_value};
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};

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
            "vrcx-0-legacy-mutual-import-{name}-{}-{nonce}",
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

fn setup(name: &str) -> (TestDir, DatabaseService, String) {
    let dir = TestDir::new(name);
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();
    let prefix = normalize_user_table_prefix("usr_self").unwrap();
    (dir, db, prefix)
}

fn create_legacy_table(db: &DatabaseService, prefix: &str) {
    db.execute_non_query(
        &format!(
            "CREATE TABLE {prefix}_mutual_event_history
             (id INTEGER PRIMARY KEY, created_at TEXT, event_type TEXT, friend_id_a TEXT, friend_id_b TEXT)"
        ),
        &Default::default(),
    )
    .unwrap();
}

fn insert_legacy_row(
    db: &DatabaseService,
    prefix: &str,
    (id, created_at, event_type, friend_id_a, friend_id_b): (i64, &str, &str, &str, &str),
) {
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_mutual_event_history (id, created_at, event_type, friend_id_a, friend_id_b)
             VALUES (@id, @created_at, @event_type, @friend_id_a, @friend_id_b)"
        ),
        &ParamsBuilder::new()
            .set("id", id)
            .set("created_at", created_at)
            .set("event_type", event_type)
            .set("friend_id_a", friend_id_a)
            .set("friend_id_b", friend_id_b)
            .build(),
    )
    .unwrap();
}

fn seed_roster_name(db: &DatabaseService, prefix: &str, user_id: &str, display_name: &str) {
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_friend_log_current (user_id, display_name) VALUES (@user_id, @display_name)"
        ),
        &ParamsBuilder::new()
            .set("user_id", user_id)
            .set("display_name", display_name)
            .build(),
    )
    .unwrap();
}

/// `created_at, user_id, display_name, friend_id, friend_display_name, type`，按 id 升序。
fn feed_rows(db: &DatabaseService, prefix: &str) -> Vec<Vec<Value>> {
    db.execute(
        &format!(
            "SELECT created_at, user_id, display_name, friend_id, friend_display_name, type
             FROM {prefix}_feed_mutual
             ORDER BY id ASC"
        ),
        &Default::default(),
    )
    .unwrap()
}

#[test]
fn missing_legacy_table_returns_zero_without_error() {
    let (_dir, db, prefix) = setup("missing");

    // 新表都还没建：旧表不存在时直接返回 0，不报错、不触碰新表。
    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 0);

    ensure_realtime_tables(&db, &prefix).unwrap();
    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 0);
    assert!(feed_rows(&db, &prefix).is_empty());
}

#[test]
fn imports_start_end_and_opt_out_with_mapped_columns() {
    let (_dir, db, prefix) = setup("three-types");
    ensure_realtime_tables(&db, &prefix).unwrap();
    create_legacy_table(&db, &prefix);
    insert_legacy_row(
        &db,
        &prefix,
        (
            1,
            "2026-11-26T12:18:07.984Z",
            "FriendshipStart",
            "usr_a",
            "usr_b",
        ),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (
            2,
            "2026-11-27T12:18:07.984Z",
            "FriendshipEnd",
            "usr_c",
            "usr_d",
        ),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (
            3,
            "2026-11-28T12:18:07.984Z",
            "MutualOptOut",
            "usr_e",
            "usr_e",
        ),
    );
    seed_roster_name(&db, &prefix, "usr_a", "Alice");
    seed_roster_name(&db, &prefix, "usr_b", "Bob");
    seed_roster_name(&db, &prefix, "usr_c", "Carol");
    seed_roster_name(&db, &prefix, "usr_e", "Eve");

    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 3);

    let rows = feed_rows(&db, &prefix);
    assert_eq!(rows.len(), 3);
    // FriendshipStart → MutualFriendshipStart：A / B 双方与名册里的展示名。
    assert_eq!(row_string(&rows[0], 0), "2026-11-26T12:18:07.984Z");
    assert_eq!(row_string(&rows[0], 1), "usr_a");
    assert_eq!(row_string(&rows[0], 2), "Alice");
    assert_eq!(row_string(&rows[0], 3), "usr_b");
    assert_eq!(row_string(&rows[0], 4), "Bob");
    assert_eq!(row_string(&rows[0], 5), "MutualFriendshipStart");
    // FriendshipEnd → MutualFriendshipEnd；B 不在名册里也照样导入（名字留空）。
    assert_eq!(row_string(&rows[1], 1), "usr_c");
    assert_eq!(row_string(&rows[1], 2), "Carol");
    assert_eq!(row_string(&rows[1], 3), "usr_d");
    assert_eq!(row_string(&rows[1], 4), "");
    assert_eq!(row_string(&rows[1], 5), "MutualFriendshipEnd");
    // MutualOptOut 只有 A 一方：friend_id / friend_display_name 为 NULL。
    assert_eq!(row_string(&rows[2], 1), "usr_e");
    assert_eq!(row_string(&rows[2], 2), "Eve");
    assert!(row_value(&rows[2], 3).is_null());
    assert!(row_value(&rows[2], 4).is_null());
    assert_eq!(row_string(&rows[2], 5), "MutualOptOut");
}

#[test]
fn repeated_runs_do_not_duplicate_rows() {
    let (_dir, db, prefix) = setup("idempotent");
    ensure_realtime_tables(&db, &prefix).unwrap();
    create_legacy_table(&db, &prefix);
    insert_legacy_row(
        &db,
        &prefix,
        (
            1,
            "2026-11-26T12:18:07.984Z",
            "FriendshipStart",
            "usr_a",
            "usr_b",
        ),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (
            2,
            "2026-11-28T12:18:07.984Z",
            "MutualOptOut",
            "usr_e",
            "usr_e",
        ),
    );

    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 2);
    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 0);
    assert_eq!(feed_rows(&db, &prefix).len(), 2);
}

#[test]
fn duplicate_legacy_rows_are_imported_once() {
    let (_dir, db, prefix) = setup("legacy-dupes");
    ensure_realtime_tables(&db, &prefix).unwrap();
    create_legacy_table(&db, &prefix);
    // 旧表里同一事件重复落了两行（id 不同、键相同）：只导入一次。
    for id in [1, 2] {
        insert_legacy_row(
            &db,
            &prefix,
            (
                id,
                "2026-11-26T12:18:07.984Z",
                "FriendshipStart",
                "usr_a",
                "usr_b",
            ),
        );
    }

    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 1);
    assert_eq!(feed_rows(&db, &prefix).len(), 1);
}

#[test]
fn unknown_event_types_are_skipped() {
    let (_dir, db, prefix) = setup("unknown-types");
    ensure_realtime_tables(&db, &prefix).unwrap();
    create_legacy_table(&db, &prefix);
    insert_legacy_row(
        &db,
        &prefix,
        (
            1,
            "2026-11-26T12:18:07.984Z",
            "FriendOnline",
            "usr_a",
            "usr_b",
        ),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (
            2,
            "2026-11-26T12:18:08.984Z",
            "MutualFriend",
            "usr_a",
            "usr_b",
        ),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (
            3,
            "2026-11-26T12:18:09.984Z",
            "friendshipstart",
            "usr_a",
            "usr_b",
        ),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (4, "2026-11-26T12:18:10.984Z", "", "usr_a", "usr_b"),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (
            5,
            "2026-11-26T12:18:11.984Z",
            "FriendshipEnd",
            "usr_a",
            "usr_b",
        ),
    );

    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 1);
    let rows = feed_rows(&db, &prefix);
    assert_eq!(rows.len(), 1);
    assert_eq!(row_string(&rows[0], 5), "MutualFriendshipEnd");
    assert_eq!(row_string(&rows[0], 0), "2026-11-26T12:18:11.984Z");
}

#[test]
fn existing_feed_rows_with_the_same_key_are_not_imported_again() {
    let (_dir, db, prefix) = setup("pre-existing");
    ensure_realtime_tables(&db, &prefix).unwrap();
    create_legacy_table(&db, &prefix);
    insert_legacy_row(
        &db,
        &prefix,
        (
            1,
            "2026-11-26T12:18:07.984Z",
            "FriendshipStart",
            "usr_a",
            "usr_b",
        ),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (
            2,
            "2026-11-28T12:18:07.984Z",
            "MutualOptOut",
            "usr_e",
            "usr_e",
        ),
    );
    // 新表里已经有同键行：Start 行完全同键；OptOut 行在实时路径里 friend_id 是
    // NULL，旧行 A=B，靠 COALESCE(friend_id, '') 视作同一个键。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_mutual (created_at, user_id, display_name, friend_id, friend_display_name, type)
             VALUES ('2026-11-26T12:18:07.984Z', 'usr_a', 'Alice', 'usr_b', 'Bob', 'MutualFriendshipStart')"
        ),
        &Default::default(),
    )
    .unwrap();
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_mutual (created_at, user_id, display_name, friend_id, friend_display_name, type)
             VALUES ('2026-11-28T12:18:07.984Z', 'usr_e', 'Eve', NULL, NULL, 'MutualOptOut')"
        ),
        &Default::default(),
    )
    .unwrap();

    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 0);
    assert_eq!(feed_rows(&db, &prefix).len(), 2);
}

#[test]
fn ensure_realtime_tables_imports_legacy_rows_once() {
    let (_dir, db, prefix) = setup("ensure-hook");
    create_legacy_table(&db, &prefix);
    insert_legacy_row(
        &db,
        &prefix,
        (
            1,
            "2026-11-26T12:18:07.984Z",
            "FriendshipStart",
            "usr_a",
            "usr_b",
        ),
    );
    insert_legacy_row(
        &db,
        &prefix,
        (
            2,
            "2026-11-28T12:18:07.984Z",
            "MutualOptOut",
            "usr_e",
            "usr_e",
        ),
    );

    ensure_realtime_tables(&db, &prefix).unwrap();

    let rows = feed_rows(&db, &prefix);
    assert_eq!(rows.len(), 2);
    assert_eq!(row_string(&rows[0], 5), "MutualFriendshipStart");
    // 名册表刚建、还是空的：展示名写空字符串，行不丢。
    assert_eq!(row_string(&rows[0], 2), "");
    assert_eq!(row_string(&rows[0], 4), "");
    assert_eq!(row_string(&rows[1], 5), "MutualOptOut");
    // 钩子之后再次导入不重复。
    assert_eq!(import_legacy_mutual_events(&db, &prefix).unwrap(), 0);
}

#[test]
fn a_broken_legacy_table_does_not_break_table_creation() {
    let (_dir, db, prefix) = setup("broken-legacy");
    // 旧表缺列（外部工具建的畸形表）：导入会报错，但建表流程必须照常完成。
    db.execute_non_query(
        &format!("CREATE TABLE {prefix}_mutual_event_history (id INTEGER PRIMARY KEY)"),
        &Default::default(),
    )
    .unwrap();

    ensure_realtime_tables(&db, &prefix).unwrap();

    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_mutual (created_at, user_id, display_name, friend_id, friend_display_name, type)
             VALUES ('2026-12-13T00:00:00Z', 'usr_a', 'A', 'usr_b', 'B', 'MutualFriendshipStart')"
        ),
        &Default::default(),
    )
    .unwrap();
    assert_eq!(feed_rows(&db, &prefix).len(), 1);
    // 直接调用方能看到真实错误（钩子处只记日志）。
    assert!(import_legacy_mutual_events(&db, &prefix).is_err());
}

#[test]
fn invalid_prefix_is_rejected() {
    let (_dir, db, _prefix) = setup("bad-prefix");
    assert!(import_legacy_mutual_events(&db, "usr; DROP TABLE owners").is_err());
    assert!(import_legacy_mutual_events(&db, "").is_err());
}
