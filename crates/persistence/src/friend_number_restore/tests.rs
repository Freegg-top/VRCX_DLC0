use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};

use super::*;
use crate::friends::{
    friend_log_current_list, friend_log_history_add, friend_log_history_query,
    friend_log_replace_current, FriendLogCurrentEntryInput, FriendLogHistoryEntryInput,
    FriendLogHistoryQueryInput, FriendLogReplaceOptionsInput,
};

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
            "vrcx-0-friend-restore-{name}-{}-{nonce}",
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

fn test_db(dir: &TestDir) -> DatabaseService {
    DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap()
}

fn entry(
    user_id: &str,
    display_name: &str,
    trust_level: &str,
    friend_number: i64,
) -> FriendLogCurrentEntryInput {
    FriendLogCurrentEntryInput {
        user_id: user_id.into(),
        display_name: display_name.into(),
        trust_level: Some(trust_level.into()),
        friend_number: serde_json::Value::from(friend_number),
        avatar_url: format!("https://example.test/{user_id}.png"),
        profile_json: Some(format!(r#"{{"status":"{display_name} status"}}"#)),
    }
}

fn seed_target(db: &DatabaseService, owner_user_id: &str, rows: Vec<FriendLogCurrentEntryInput>) {
    friend_log_replace_current(
        db,
        owner_user_id.into(),
        rows,
        FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();
}

fn set_target_counter(db: &DatabaseService, owner_user_id: &str, value: i64) {
    crate::config::set_string(
        db,
        &format!("VRCX_friendNumber_{owner_user_id}"),
        &value.to_string(),
    )
    .unwrap();
}

fn target_counter(db: &DatabaseService, owner_user_id: &str) -> i64 {
    crate::config::get_string(db, &format!("VRCX_friendNumber_{owner_user_id}"), "")
        .unwrap()
        .trim()
        .parse::<i64>()
        .unwrap_or(0)
}

fn target_numbers(db: &DatabaseService, owner_user_id: &str) -> HashMap<String, i64> {
    friend_log_current_list(db, owner_user_id.into())
        .unwrap()
        .into_iter()
        .map(|row| (row.user_id, row.friend_number))
        .collect()
}

fn create_legacy_db(dir: &TestDir, version: i64) -> PathBuf {
    let path = dir.path.join("VRCX.sqlite3");
    let connection = Connection::open(&path).unwrap();
    connection
        .execute_batch("CREATE TABLE configs (key TEXT PRIMARY KEY, value TEXT);")
        .unwrap();
    connection
        .execute(
            "INSERT INTO configs (key, value) VALUES ('config:vrcx_databaseversion', ?1)",
            params![version.to_string()],
        )
        .unwrap();
    path
}

fn create_legacy_roster_sql(db_path: &Path, table_prefix: &str, insert_sql: &str) {
    let connection = Connection::open(db_path).unwrap();
    connection
        .execute_batch(&format!(
            "CREATE TABLE {table_prefix}_friend_log_current (user_id TEXT PRIMARY KEY, display_name TEXT, trust_level TEXT, friend_number INTEGER, avatar_url TEXT, profile_json TEXT); {insert_sql}"
        ))
        .unwrap();
}

fn set_legacy_counter(db_path: &Path, owner_user_id: &str, value: i64) {
    let connection = Connection::open(db_path).unwrap();
    connection
        .execute(
            "INSERT OR REPLACE INTO configs (key, value) VALUES (?1, ?2)",
            params![
                format!("config:vrcx_friendnumber_{}", owner_user_id.to_lowercase()),
                value.to_string()
            ],
        )
        .unwrap();
}

#[test]
fn preview_reports_all_match_buckets_and_conflicts_without_touching_target() {
    let dir = TestDir::new("preview-buckets");
    let db = test_db(&dir);
    seed_target(
        &db,
        "usr_self",
        vec![
            entry("usr_a", "Alice", "Known User", 5),
            entry("usr_b", "Bob", "Trusted User", 2),
            entry("usr_invalid", "Ivy", "Visitor", 7),
            entry("usr_target", "Target", "Known User", 30),
        ],
    );
    friend_log_history_add(
        &db,
        "usr_self".into(),
        vec![FriendLogHistoryEntryInput {
            row_id: serde_json::Value::Null,
            created_at: "2026-06-01T00:00:00Z".into(),
            r#type: "Friend".into(),
            user_id: "usr_old".into(),
            display_name: "Old".into(),
            previous_display_name: String::new(),
            trust_level: "Known User".into(),
            previous_trust_level: String::new(),
            friend_number: serde_json::Value::from(120),
        }],
    )
    .unwrap();
    set_target_counter(&db, "usr_self", 150);

    let legacy_db = create_legacy_db(&dir, 19);
    create_legacy_roster_sql(
        &legacy_db,
        "usrself",
        "INSERT INTO usrself_friend_log_current (user_id, display_name, friend_number) VALUES
         ('usr_a', 'Alice Old', 30),
         ('usr_b', 'Bob Old', 2),
         ('usr_invalid', 'Ivy Old', NULL),
         ('usr_legacy', 'Legacy Gone', 99);",
    );
    set_legacy_counter(&legacy_db, "usr_self", 80);

    let before = target_numbers(&db, "usr_self");
    let preview = legacy_restore_preview_for_path(&db, "usr_self", &legacy_db).unwrap();

    assert!(preview.available);
    assert_eq!(preview.reason, None);
    assert_eq!(
        preview.legacy_db_path.as_deref(),
        Some(legacy_db.to_string_lossy().as_ref())
    );
    assert_eq!(preview.matched, 3);
    assert_eq!(preview.to_change, 1);
    assert_eq!(preview.unchanged, 1);
    assert_eq!(preview.target_only, 1);
    assert_eq!(preview.legacy_only, 1);
    assert_eq!(preview.invalid_source, 1);
    // usr_a 恢复到 30 与目标独有 usr_target 当前 30 重复：两行都算冲突。
    assert_eq!(preview.conflicts, 2);
    assert_eq!(preview.current_max, 30);
    assert_eq!(preview.legacy_max, 99);
    assert_eq!(preview.history_max, 120);
    assert_eq!(preview.counter, 150);
    assert_eq!(target_numbers(&db, "usr_self"), before);
    assert!(!dir.path.join(BACKUP_DIRECTORY).exists());
}

#[test]
fn preview_reports_unavailable_reasons_for_missing_incompatible_or_missing_table() {
    let dir = TestDir::new("preview-unavailable");
    let db = test_db(&dir);
    seed_target(
        &db,
        "usr_self",
        vec![entry("usr_a", "Alice", "Known User", 5)],
    );

    let missing_path = dir.path.join("missing.sqlite3");
    let preview = legacy_restore_preview_for_path(&db, "usr_self", &missing_path).unwrap();
    assert!(!preview.available);
    assert_eq!(preview.reason.as_deref(), Some("未找到老版 VRCX 数据库"));
    assert_eq!(preview.legacy_db_path, None);

    let newer_db = create_legacy_db(&dir, 999);
    create_legacy_roster_sql(&newer_db, "usrself", "");
    let preview = legacy_restore_preview_for_path(&db, "usr_self", &newer_db).unwrap();
    assert!(!preview.available);
    assert_eq!(
        preview.reason.as_deref(),
        Some("老版 VRCX 数据库版本不兼容")
    );
    assert_eq!(
        preview.legacy_db_path.as_deref(),
        Some(newer_db.to_string_lossy().as_ref())
    );

    let no_table_dir = TestDir::new("preview-no-table");
    let no_table_db = create_legacy_db(&no_table_dir, 19);
    let preview = legacy_restore_preview_for_path(&db, "usr_self", &no_table_db).unwrap();
    assert!(!preview.available);
    assert_eq!(
        preview.reason.as_deref(),
        Some("老版 VRCX 数据库中没有该账号的好友名册表")
    );
}

#[test]
fn apply_restores_matched_numbers_reassigns_conflicts_and_backs_up_the_target() {
    let dir = TestDir::new("apply-happy-path");
    let db = test_db(&dir);
    seed_target(
        &db,
        "usr_self",
        vec![
            entry("usr_a", "Alice", "Known User", 5),
            entry("usr_b", "Bob", "Trusted User", 2),
            entry("usr_invalid", "Ivy", "Visitor", 7),
            entry("usr_target", "Target", "Known User", 30),
        ],
    );
    friend_log_history_add(
        &db,
        "usr_self".into(),
        vec![FriendLogHistoryEntryInput {
            row_id: serde_json::Value::Null,
            created_at: "2026-06-01T00:00:00Z".into(),
            r#type: "Friend".into(),
            user_id: "usr_old".into(),
            display_name: "Old".into(),
            previous_display_name: String::new(),
            trust_level: "Known User".into(),
            previous_trust_level: String::new(),
            friend_number: serde_json::Value::from(120),
        }],
    )
    .unwrap();
    set_target_counter(&db, "usr_self", 150);
    let before_rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    let before_history = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: String::new(),
            types: Vec::new(),
            ..Default::default()
        },
    )
    .unwrap();

    let legacy_db = create_legacy_db(&dir, 19);
    create_legacy_roster_sql(
        &legacy_db,
        "usrself",
        "INSERT INTO usrself_friend_log_current (user_id, display_name, friend_number) VALUES
         ('usr_a', 'Alice Old', 30),
         ('usr_b', 'Bob Old', 2),
         ('usr_invalid', 'Ivy Old', 0),
         ('usr_legacy', 'Legacy Gone', 99);",
    );
    set_legacy_counter(&legacy_db, "usr_self", 80);

    let result = legacy_restore_apply_for_path(&db, "usr_self", &legacy_db).unwrap();

    // base = max(restored 30, current 30, history 120, target counter 150, legacy counter 80) = 150
    // → usr_target 冲突后重新分配到 151；计数器推进到 151。
    assert_eq!(result.total, 4);
    assert_eq!(result.changed, 1);
    assert_eq!(result.kept_target_only, 0);
    assert_eq!(result.reassigned, 1);
    let backup_path = result.backup_path.expect("backup path");
    assert!(Path::new(&backup_path).is_file());
    assert_eq!(
        target_numbers(&db, "usr_self"),
        HashMap::from([
            ("usr_a".to_string(), 30),
            ("usr_b".to_string(), 2),
            ("usr_invalid".to_string(), 7),
            ("usr_target".to_string(), 151),
        ])
    );
    assert_eq!(target_counter(&db, "usr_self"), 151);
    // 老库独有好友不复活。
    assert!(!target_numbers(&db, "usr_self").contains_key("usr_legacy"));

    // 只改 friend_number：展示名 / 信任等级 / 头像 / 档案 / 历史表都不动。
    let after_rows = friend_log_current_list(&db, "usr_self".into()).unwrap();
    for before in &before_rows {
        let after = after_rows
            .iter()
            .find(|row| row.user_id == before.user_id)
            .unwrap();
        assert_eq!(after.display_name, before.display_name);
        assert_eq!(after.trust_level, before.trust_level);
        assert_eq!(after.avatar_url, before.avatar_url);
        assert_eq!(after.profile_json, before.profile_json);
    }
    let after_history = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: String::new(),
            types: Vec::new(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        after_history
            .iter()
            .map(|row| (row.r#type.as_str(), row.user_id.as_str(), row.friend_number))
            .collect::<Vec<_>>(),
        before_history
            .iter()
            .map(|row| (row.r#type.as_str(), row.user_id.as_str(), row.friend_number))
            .collect::<Vec<_>>()
    );

    // 备份是恢复前的目标库快照。
    let backup = Connection::open(&backup_path).unwrap();
    let backup_rows: HashMap<String, i64> = backup
        .prepare("SELECT user_id, friend_number FROM usrself_friend_log_current")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert_eq!(backup_rows.get("usr_a"), Some(&5));
    assert_eq!(backup_rows.get("usr_target"), Some(&30));
}

#[test]
fn apply_keeps_non_conflicting_target_only_and_uses_both_counters_as_floor() {
    let dir = TestDir::new("apply-keep-target-only");
    let db = test_db(&dir);
    seed_target(
        &db,
        "usr_self",
        vec![
            entry("usr_a", "Alice", "Known User", 5),
            entry("usr_keep", "Keep", "Visitor", 40),
            entry("usr_conflict", "Conflict", "Visitor", 30),
        ],
    );
    set_target_counter(&db, "usr_self", 10);
    let legacy_db = create_legacy_db(&dir, 19);
    create_legacy_roster_sql(
        &legacy_db,
        "usrself",
        "INSERT INTO usrself_friend_log_current (user_id, display_name, friend_number) VALUES
         ('usr_a', 'Alice Old', 30);",
    );
    set_legacy_counter(&legacy_db, "usr_self", 80);

    let result = legacy_restore_apply_for_path(&db, "usr_self", &legacy_db).unwrap();

    assert_eq!(result.total, 3);
    assert_eq!(result.changed, 1);
    assert_eq!(result.kept_target_only, 1);
    assert_eq!(result.reassigned, 1);
    assert_eq!(
        target_numbers(&db, "usr_self"),
        HashMap::from([
            ("usr_a".to_string(), 30),
            ("usr_keep".to_string(), 40),
            ("usr_conflict".to_string(), 81),
        ])
    );
    // 计数器只增不减：目标 10 / 旧库 80 / 实际最大 81 → 81。
    assert_eq!(target_counter(&db, "usr_self"), 81);
}

#[test]
fn apply_keeps_the_target_number_when_the_legacy_number_is_invalid() {
    let dir = TestDir::new("apply-invalid-source");
    let db = test_db(&dir);
    seed_target(
        &db,
        "usr_self",
        vec![entry("usr_a", "Alice", "Known User", 7)],
    );
    let legacy_db = create_legacy_db(&dir, 19);
    create_legacy_roster_sql(
        &legacy_db,
        "usrself",
        "INSERT INTO usrself_friend_log_current (user_id, display_name, friend_number) VALUES
         ('usr_a', 'Alice Old', 'not-a-number');",
    );

    let preview = legacy_restore_preview_for_path(&db, "usr_self", &legacy_db).unwrap();
    assert_eq!(preview.matched, 1);
    assert_eq!(preview.invalid_source, 1);
    assert_eq!(preview.to_change, 0);
    assert_eq!(preview.unchanged, 0);

    let result = legacy_restore_apply_for_path(&db, "usr_self", &legacy_db).unwrap();
    assert_eq!(result.total, 1);
    assert_eq!(result.changed, 0);
    assert_eq!(result.kept_target_only, 0);
    assert_eq!(result.reassigned, 0);
    assert_eq!(
        target_numbers(&db, "usr_self"),
        HashMap::from([("usr_a".to_string(), 7)])
    );
}

#[test]
fn duplicate_legacy_numbers_roll_back_the_whole_apply() {
    let dir = TestDir::new("apply-rollback");
    let db = test_db(&dir);
    seed_target(
        &db,
        "usr_self",
        vec![
            entry("usr_a", "Alice", "Known User", 5),
            entry("usr_b", "Bob", "Known User", 6),
        ],
    );
    set_target_counter(&db, "usr_self", 10);
    let legacy_db = create_legacy_db(&dir, 19);
    create_legacy_roster_sql(
        &legacy_db,
        "usrself",
        "INSERT INTO usrself_friend_log_current (user_id, display_name, friend_number) VALUES
         ('usr_a', 'Alice Old', 30),
         ('usr_b', 'Bob Old', 30);",
    );

    let preview = legacy_restore_preview_for_path(&db, "usr_self", &legacy_db).unwrap();
    assert_eq!(preview.conflicts, 2);

    assert!(legacy_restore_apply_for_path(&db, "usr_self", &legacy_db).is_err());
    assert_eq!(
        target_numbers(&db, "usr_self"),
        HashMap::from([("usr_a".to_string(), 5), ("usr_b".to_string(), 6)])
    );
    assert_eq!(target_counter(&db, "usr_self"), 10);
}

#[test]
fn apply_only_touches_the_requested_owner_table() {
    let dir = TestDir::new("apply-owner-isolation");
    let db = test_db(&dir);
    seed_target(
        &db,
        "usr_self",
        vec![entry("usr_a", "Alice", "Known User", 5)],
    );
    seed_target(
        &db,
        "usr_other",
        vec![entry("usr_a", "Alice", "Known User", 6)],
    );
    let legacy_db = create_legacy_db(&dir, 19);
    create_legacy_roster_sql(
        &legacy_db,
        "usrself",
        "INSERT INTO usrself_friend_log_current (user_id, display_name, friend_number) VALUES
         ('usr_a', 'Alice Old', 30);",
    );

    legacy_restore_apply_for_path(&db, "usr_self", &legacy_db).unwrap();

    assert_eq!(
        target_numbers(&db, "usr_self"),
        HashMap::from([("usr_a".to_string(), 30)])
    );
    assert_eq!(
        target_numbers(&db, "usr_other"),
        HashMap::from([("usr_a".to_string(), 6)])
    );
}

#[test]
fn apply_rejects_an_unavailable_legacy_source_without_touching_target() {
    let dir = TestDir::new("apply-unavailable");
    let db = test_db(&dir);
    seed_target(
        &db,
        "usr_self",
        vec![entry("usr_a", "Alice", "Known User", 5)],
    );
    let legacy_db = create_legacy_db(&dir, 999);

    assert!(legacy_restore_apply_for_path(&db, "usr_self", &legacy_db).is_err());
    assert_eq!(
        target_numbers(&db, "usr_self"),
        HashMap::from([("usr_a".to_string(), 5)])
    );
    assert!(!dir.path.join(BACKUP_DIRECTORY).exists());
}
