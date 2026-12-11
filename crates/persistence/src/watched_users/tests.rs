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
            "vrcx-0-watched-users-{name}-{}-{nonce}",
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

#[test]
fn add_list_and_remove_are_scoped_per_owner() {
    let db = test_db("owner-scope");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");

    watched_users_add(&db, owner_a.clone(), "usr_watch_1".into(), "Alice".into()).unwrap();
    watched_users_add(&db, owner_a.clone(), "usr_watch_2".into(), "Bob".into()).unwrap();
    watched_users_add(&db, owner_b.clone(), "usr_watch_3".into(), "Carol".into()).unwrap();

    let list_a = watched_users_list(&db, owner_a.clone()).unwrap();
    assert_eq!(
        list_a
            .iter()
            .map(|entry| entry.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_watch_1", "usr_watch_2"]
    );
    assert_eq!(list_a[0].display_name, "Alice");
    assert!(!list_a[0].added_at.is_empty());

    let list_b = watched_users_list(&db, owner_b.clone()).unwrap();
    assert_eq!(
        list_b
            .iter()
            .map(|entry| entry.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_watch_3"]
    );

    assert!(watched_users_remove(&db, owner_a.clone(), "usr_watch_1".into()).unwrap());
    assert!(!watched_users_remove(&db, owner_a.clone(), "usr_watch_1".into()).unwrap());
    assert_eq!(watched_users_list(&db, owner_a).unwrap().len(), 1);
    assert_eq!(watched_users_list(&db, owner_b).unwrap().len(), 1);
}

#[test]
fn re_adding_refreshes_the_display_name_but_keeps_the_original_added_at() {
    let db = test_db("re-add");
    let owner = OwnerId::new("usr_owner");

    let first =
        watched_users_add(&db, owner.clone(), "usr_watch".into(), "Old Name".into()).unwrap();
    let second =
        watched_users_add(&db, owner.clone(), "usr_watch".into(), "New Name".into()).unwrap();

    assert_eq!(second.display_name, "New Name");
    assert_eq!(second.added_at, first.added_at);
    assert_eq!(watched_users_list(&db, owner).unwrap().len(), 1);
}

#[test]
fn toggle_switches_between_watched_and_unwatched() {
    let db = test_db("toggle");
    let owner = OwnerId::new("usr_owner");

    assert!(watched_users_toggle(&db, owner.clone(), "usr_watch".into(), "Alice".into()).unwrap());
    assert!(!watched_users_toggle(&db, owner.clone(), "usr_watch".into(), "Alice".into()).unwrap());
    assert!(watched_users_list(&db, owner).unwrap().is_empty());
}

#[test]
fn empty_owner_or_target_is_rejected_or_graceful() {
    let db = test_db("empty-inputs");
    let owner = OwnerId::new("usr_owner");
    let missing = OwnerId::default();

    assert!(watched_users_list(&db, missing.clone()).unwrap().is_empty());
    assert!(!watched_users_remove(&db, missing, "usr_watch".into()).unwrap());
    assert!(watched_users_add(&db, owner.clone(), "   ".into(), "Alice".into()).is_err());
    assert!(
        watched_users_add(&db, OwnerId::default(), "usr_watch".into(), "Alice".into()).is_err()
    );
    assert!(watched_users_list(&db, owner).unwrap().is_empty());
}

#[test]
fn watched_users_list_for_owners_dedupes_and_keeps_earliest() {
    let db = test_db("owners-merge");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");
    let prefix_a = normalize_user_table_prefix(owner_a.as_str()).unwrap();
    let prefix_b = normalize_user_table_prefix(owner_b.as_str()).unwrap();
    ensure_user_store_tables(&db, &prefix_a).unwrap();
    ensure_user_store_tables(&db, &prefix_b).unwrap();

    insert_raw_watched(
        &db,
        &prefix_a,
        "usr_w1",
        "Old Name",
        "2026-01-01T00:00:00.000Z",
    );
    insert_raw_watched(&db, &prefix_a, "usr_w2", "Bob", "2026-03-01T00:00:00.000Z");
    // 同一玩家被 B 账号更晚关注（也改过展示名）：合并后保留最早那条。
    insert_raw_watched(
        &db,
        &prefix_b,
        "usr_w1",
        "New Name",
        "2026-02-01T00:00:00.000Z",
    );
    insert_raw_watched(
        &db,
        &prefix_b,
        "usr_w3",
        "Carol",
        "2026-01-15T00:00:00.000Z",
    );

    let merged = watched_users_list_for_owners(&db, &[owner_a.clone(), owner_b]).unwrap();
    assert_eq!(
        merged
            .iter()
            .map(|entry| (
                entry.user_id.as_str(),
                entry.display_name.as_str(),
                entry.added_at.as_str(),
            ))
            .collect::<Vec<_>>(),
        vec![
            ("usr_w1", "Old Name", "2026-01-01T00:00:00.000Z"),
            ("usr_w3", "Carol", "2026-01-15T00:00:00.000Z"),
            ("usr_w2", "Bob", "2026-03-01T00:00:00.000Z"),
        ]
    );

    // 单账号旧路径仍按各自分表返回。
    let list_a = watched_users_list(&db, owner_a).unwrap();
    assert_eq!(
        list_a
            .iter()
            .map(|entry| (entry.user_id.as_str(), entry.display_name.as_str()))
            .collect::<Vec<_>>(),
        vec![("usr_w1", "Old Name"), ("usr_w2", "Bob")]
    );
    let list_b = watched_users_list(&db, OwnerId::new("usr_owner_b")).unwrap();
    assert_eq!(
        list_b
            .iter()
            .map(|entry| (entry.user_id.as_str(), entry.display_name.as_str()))
            .collect::<Vec<_>>(),
        vec![("usr_w3", "Carol"), ("usr_w1", "New Name")]
    );
}

fn insert_raw_watched(
    db: &DatabaseService,
    user_prefix: &str,
    user_id: &str,
    display_name: &str,
    added_at: &str,
) {
    db.execute_non_query(
        &format!(
            "INSERT OR REPLACE INTO {user_prefix}_watched_users (user_id, display_name, added_at)
             VALUES (@user_id, @display_name, @added_at)"
        ),
        &ParamsBuilder::new()
            .set("user_id", user_id.to_string())
            .set("display_name", display_name.to_string())
            .set("added_at", added_at.to_string())
            .build(),
    )
    .unwrap();
}

// 迁移相关测试使用带连字符的真实 usr_id，覆盖 user_prefix 派生逻辑。
const OWNER_A: &str = "usr_3e988ab8-296b-47f8-8b9e-d79a1be0f7fb";
const OWNER_B: &str = "usr_9a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9";

fn owner_a() -> OwnerId {
    OwnerId::new(OWNER_A.to_string())
}

fn owner_b() -> OwnerId {
    OwnerId::new(OWNER_B.to_string())
}

fn prefix_for(owner: &str) -> String {
    normalize_user_table_prefix(owner).unwrap()
}

/// 旧版 VRCX 全局关注表：双主键 (user_id, owner_user_id)。
fn create_legacy_watched_table(db: &DatabaseService) {
    db.execute_non_query(
        "CREATE TABLE watched_user (
            user_id TEXT NOT NULL,
            display_name TEXT,
            created_at TEXT,
            owner_user_id TEXT,
            PRIMARY KEY (user_id, owner_user_id)
        )",
        &Default::default(),
    )
    .unwrap();
}

/// 更早的旧库没有 owner_user_id 列。
fn create_legacy_watched_table_without_owner(db: &DatabaseService) {
    db.execute_non_query(
        "CREATE TABLE watched_user (
            user_id TEXT PRIMARY KEY,
            display_name TEXT,
            created_at TEXT
        )",
        &Default::default(),
    )
    .unwrap();
}

/// `owner` 为 None 时写入 NULL，覆盖历史行的两种空值形态。
fn insert_legacy_watched_row(
    db: &DatabaseService,
    user_id: &str,
    display_name: &str,
    created_at: &str,
    owner_user_id: Option<&str>,
) {
    let owner_value = match owner_user_id {
        Some(value) => serde_json::Value::String(value.to_string()),
        None => serde_json::Value::Null,
    };
    db.execute_non_query(
        "INSERT INTO watched_user (user_id, display_name, created_at, owner_user_id)
         VALUES (@user_id, @display_name, @created_at, @owner_user_id)",
        &ParamsBuilder::new()
            .set("user_id", user_id.to_string())
            .set("display_name", display_name.to_string())
            .set("created_at", created_at.to_string())
            .set("owner_user_id", owner_value)
            .build(),
    )
    .unwrap();
}

fn watched_ids(db: &DatabaseService, owner: OwnerId) -> Vec<String> {
    watched_users_list(db, owner)
        .unwrap()
        .into_iter()
        .map(|entry| entry.user_id)
        .collect()
}

#[test]
fn backfill_distributes_legacy_rows_to_each_owner_table() {
    let db = test_db("backfill-per-owner");
    create_legacy_watched_table(&db);
    insert_legacy_watched_row(
        &db,
        "usr_watch_a1",
        "Alice",
        "2024-01-02T03:04:05Z",
        Some(OWNER_A),
    );
    insert_legacy_watched_row(
        &db,
        "usr_watch_a2",
        "Bob",
        "2024-02-03T04:05:06Z",
        Some(OWNER_A),
    );
    insert_legacy_watched_row(
        &db,
        "usr_watch_b1",
        "Carol",
        "2024-03-04T05:06:07Z",
        Some(OWNER_B),
    );

    let copied_a = backfill_from_legacy(&db, &prefix_for(OWNER_A), owner_a()).unwrap();
    assert_eq!(copied_a, 2);
    let list_a = watched_users_list(&db, owner_a()).unwrap();
    assert_eq!(
        list_a
            .iter()
            .map(|entry| entry.user_id.as_str())
            .collect::<Vec<_>>(),
        vec!["usr_watch_a1", "usr_watch_a2"]
    );
    // 字段映射：display_name → display_name，created_at → added_at。
    assert_eq!(list_a[0].display_name, "Alice");
    assert_eq!(list_a[0].added_at, "2024-01-02T03:04:05Z");
    // A 的搬运不会提前给 B 建表或写入 B 数据。
    assert!(watched_users_list(&db, owner_b()).unwrap().is_empty());

    let copied_b = backfill_from_legacy(&db, &prefix_for(OWNER_B), owner_b()).unwrap();
    assert_eq!(copied_b, 1);
    let list_b = watched_users_list(&db, owner_b()).unwrap();
    assert_eq!(list_b.len(), 1);
    assert_eq!(list_b[0].user_id, "usr_watch_b1");
    assert_eq!(list_b[0].display_name, "Carol");
    assert_eq!(list_b[0].added_at, "2024-03-04T05:06:07Z");
}

#[test]
fn repeated_backfill_is_idempotent_and_keeps_newer_rows() {
    let db = test_db("backfill-idempotent");
    create_legacy_watched_table(&db);
    insert_legacy_watched_row(
        &db,
        "usr_watch_1",
        "Old Alice",
        "2024-01-02T03:04:05Z",
        Some(OWNER_A),
    );

    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_A), owner_a()).unwrap(),
        1
    );
    // 即使完成标记被清掉（例如旧版本半套实现、异常中断），重复搬运也不会覆盖新数据。
    watched_users_add(&db, owner_a(), "usr_watch_1".into(), "New Alice".into()).unwrap();
    config::remove(&db, &legacy_backfill_done_key(OWNER_A)).unwrap();
    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_A), owner_a()).unwrap(),
        0
    );

    let list = watched_users_list(&db, owner_a()).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].display_name, "New Alice");

    // 完成标记存在时，用户取消关注后再次登录不会把旧数据重新灌回来。
    assert!(watched_users_remove(&db, owner_a(), "usr_watch_1".into()).unwrap());
    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_A), owner_a()).unwrap(),
        0
    );
    assert!(watched_users_list(&db, owner_a()).unwrap().is_empty());
}

#[test]
fn ownerless_legacy_rows_go_to_the_first_account_once() {
    let db = test_db("backfill-orphans");
    create_legacy_watched_table(&db);
    insert_legacy_watched_row(
        &db,
        "usr_orphan_null",
        "OrphanNull",
        "2023-05-06T07:08:09Z",
        None,
    );
    insert_legacy_watched_row(
        &db,
        "usr_orphan_empty",
        "OrphanEmpty",
        "2023-06-07T08:09:10Z",
        Some(""),
    );

    // 空 owner 的历史行归迁移目标账号（首个执行搬运的登录账号）。
    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_A), owner_a()).unwrap(),
        2
    );
    assert_eq!(
        watched_ids(&db, owner_a()),
        vec!["usr_orphan_null", "usr_orphan_empty"]
    );

    // 之后的账号不再继承这些历史行。
    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_B), owner_b()).unwrap(),
        0
    );
    assert!(watched_users_list(&db, owner_b()).unwrap().is_empty());
}

#[test]
fn backfill_skips_databases_without_the_legacy_table() {
    let db = test_db("backfill-no-legacy-table");

    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_A), owner_a()).unwrap(),
        0
    );
    // 没有旧表时不写完成标记，用户之后再做旧库导入仍能自动搬运。
    assert_eq!(
        config::get_string(&db, &legacy_backfill_done_key(OWNER_A), "0").unwrap(),
        "0"
    );
    assert!(watched_users_list(&db, owner_a()).unwrap().is_empty());
}

#[test]
fn backfill_without_current_account_does_not_assign_orphans() {
    let db = test_db("backfill-no-current-account");
    create_legacy_watched_table(&db);
    insert_legacy_watched_row(&db, "usr_orphan", "Orphan", "2023-05-06T07:08:09Z", None);

    // 拿不到当前账号：跳过并 warn，不把历史行写给任何账号。
    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_A), OwnerId::default()).unwrap(),
        0
    );
    assert!(watched_users_list(&db, owner_a()).unwrap().is_empty());

    // 之后正常登录的账号仍能认领这些历史行。
    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_A), owner_a()).unwrap(),
        1
    );
    assert_eq!(watched_ids(&db, owner_a()), vec!["usr_orphan"]);
}

#[test]
fn legacy_tables_without_owner_column_are_owned_by_the_current_account() {
    let db = test_db("backfill-no-owner-column");
    create_legacy_watched_table_without_owner(&db);
    db.execute_non_query(
        "INSERT INTO watched_user (user_id, display_name, created_at)
         VALUES ('usr_legacy_1', 'Legacy One', '2022-01-02T03:04:05Z')",
        &Default::default(),
    )
    .unwrap();

    assert_eq!(
        backfill_from_legacy(&db, &prefix_for(OWNER_A), owner_a()).unwrap(),
        1
    );
    let list = watched_users_list(&db, owner_a()).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].user_id, "usr_legacy_1");
    assert_eq!(list[0].added_at, "2022-01-02T03:04:05Z");
}

#[test]
fn login_user_scope_ensure_triggers_the_legacy_backfill() {
    let db = test_db("backfill-login-hook");
    create_legacy_watched_table(&db);
    insert_legacy_watched_row(
        &db,
        "usr_watch_a1",
        "Alice",
        "2024-01-02T03:04:05Z",
        Some(OWNER_A),
    );
    insert_legacy_watched_row(
        &db,
        "usr_watch_b1",
        "Carol",
        "2024-03-04T05:06:07Z",
        Some(OWNER_B),
    );

    // 登录建表链：user_tables_ensure 会顺带执行一次性搬运。
    crate::maintenance::user_tables_ensure(&db, OWNER_A.to_string()).unwrap();
    assert_eq!(watched_ids(&db, owner_a()), vec!["usr_watch_a1"]);

    crate::maintenance::user_tables_ensure(&db, OWNER_B.to_string()).unwrap();
    assert_eq!(watched_ids(&db, owner_b()), vec!["usr_watch_b1"]);
}
