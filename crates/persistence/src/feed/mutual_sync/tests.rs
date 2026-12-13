use std::path::PathBuf;

use vrcx_0_contracts::feed_live::FeedLiveEntry;

use super::*;
use crate::realtime::{write_realtime_batch, RealtimePersistenceBatch};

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
            "vrcx-0-mutual-sync-{name}-{}-{nonce}",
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

fn setup(name: &str) -> (TestDir, DatabaseService, OwnerId) {
    let dir = TestDir::new(name);
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();
    (dir, db, OwnerId::new("usr_self"))
}

fn meta_of(db: &DatabaseService, owner: &OwnerId, owner_id: &str) -> Option<MutualSyncMetaRow> {
    mutual_sync_meta_list(db, owner)
        .unwrap()
        .into_iter()
        .find(|row| row.owner_id == owner_id)
}

fn ids(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| value.to_string()).collect()
}

fn start_entry(created_at: &str, a: &str, b: &str) -> FeedLiveEntry {
    FeedLiveEntry::MutualFriendshipStart {
        created_at: created_at.into(),
        user_id: a.into(),
        display_name: format!("name-{a}"),
        friend_id: b.into(),
        friend_display_name: format!("name-{b}"),
        owner_user_id: String::new(),
    }
}

fn opt_out_entry(created_at: &str, a: &str) -> FeedLiveEntry {
    FeedLiveEntry::MutualOptOut {
        created_at: created_at.into(),
        user_id: a.into(),
        display_name: format!("name-{a}"),
        owner_user_id: String::new(),
    }
}

fn append_events(db: &DatabaseService, owner: &OwnerId, entries: Vec<FeedLiveEntry>) {
    write_realtime_batch(
        db,
        owner,
        &RealtimePersistenceBatch {
            feed_entries: entries,
            ..RealtimePersistenceBatch::default()
        },
    )
    .unwrap();
}

#[test]
fn edges_round_trip_and_first_fetch_only_seeds_the_baseline() {
    let (_dir, db, owner) = setup("edges");
    // 首抓前：没有 meta、没有边，也没有基线。
    assert!(meta_of(&db, &owner, "usr_a").is_none());
    assert!(mutual_sync_edges_for(&db, &owner, "usr_a")
        .unwrap()
        .is_empty());

    mutual_sync_edges_replace(
        &db,
        &owner,
        "usr_a",
        &ids(&["usr_b", "usr_c", "usr_b", "usr_a", " "]),
        "2026-12-13T00:00:00Z",
    )
    .unwrap();

    let meta = meta_of(&db, &owner, "usr_a").expect("meta row");
    assert!(meta.has_baseline);
    assert!(!meta.opted_out);
    assert_eq!(
        meta.last_fetched_at.as_deref(),
        Some("2026-12-13T00:00:00Z")
    );
    assert_eq!(meta.opt_out_detected_at, None);
    let mut edges = mutual_sync_edges_for(&db, &owner, "usr_a").unwrap();
    edges.sort();
    // 去重、丢弃空 id 与自反边。
    assert_eq!(edges, ids(&["usr_b", "usr_c"]));

    // 空集合也是有效基线：has_baseline 保持 true，边清空。
    mutual_sync_edges_replace(&db, &owner, "usr_a", &[], "2026-12-13T00:05:00Z").unwrap();
    let meta = meta_of(&db, &owner, "usr_a").expect("meta row");
    assert!(meta.has_baseline);
    assert_eq!(
        meta.last_fetched_at.as_deref(),
        Some("2026-12-13T00:05:00Z")
    );
    assert!(mutual_sync_edges_for(&db, &owner, "usr_a")
        .unwrap()
        .is_empty());
}

#[test]
fn opted_out_keeps_the_edges_and_the_real_last_fetch_time() {
    let (_dir, db, owner) = setup("opted-out");
    mutual_sync_edges_replace(
        &db,
        &owner,
        "usr_a",
        &ids(&["usr_b"]),
        "2026-12-13T00:00:00Z",
    )
    .unwrap();

    mutual_sync_meta_mark_opted_out(&db, &owner, "usr_a", "2026-12-13T01:00:00Z").unwrap();

    let meta = meta_of(&db, &owner, "usr_a").expect("meta row");
    assert!(meta.opted_out);
    assert!(meta.has_baseline);
    // 失败路径不推进真实最后成功抓取时间，也不抹掉冻结期前的边。
    assert_eq!(
        meta.last_fetched_at.as_deref(),
        Some("2026-12-13T00:00:00Z")
    );
    assert_eq!(
        meta.opt_out_detected_at.as_deref(),
        Some("2026-12-13T01:00:00Z")
    );
    assert_eq!(
        mutual_sync_edges_for(&db, &owner, "usr_a").unwrap(),
        ids(&["usr_b"])
    );

    // 从 opted-out 恢复：只清状态，不推进抓取时间、不动边。
    mutual_sync_meta_clear_opted_out(&db, &owner, "usr_a").unwrap();
    let meta = meta_of(&db, &owner, "usr_a").expect("meta row");
    assert!(!meta.opted_out);
    assert_eq!(meta.opt_out_detected_at, None);
    assert_eq!(
        meta.last_fetched_at.as_deref(),
        Some("2026-12-13T00:00:00Z")
    );
    assert_eq!(
        mutual_sync_edges_for(&db, &owner, "usr_a").unwrap(),
        ids(&["usr_b"])
    );
}

#[test]
fn first_fetch_opt_out_records_meta_without_a_baseline() {
    let (_dir, db, owner) = setup("first-opt-out");
    mutual_sync_meta_mark_opted_out(&db, &owner, "usr_a", "2026-12-13T01:00:00Z").unwrap();
    let meta = meta_of(&db, &owner, "usr_a").expect("meta row");
    assert!(meta.opted_out);
    assert!(!meta.has_baseline);
    assert_eq!(meta.last_fetched_at, None);
}

#[test]
fn events_are_deduped_for_the_day_in_both_directions() {
    let (_dir, db, owner) = setup("dedup");
    append_events(
        &db,
        &owner,
        vec![start_entry("2026-12-13T02:00:00Z", "usr_a", "usr_b")],
    );

    // 正反两向都算同一对。
    assert!(mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriendshipStart",
        "usr_a",
        "usr_b",
        "2026-12-13T00:00:00Z",
    )
    .unwrap());
    assert!(mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriendshipStart",
        "usr_b",
        "usr_a",
        "2026-12-13T00:00:00Z",
    )
    .unwrap());
    // 不同类别 / 不同当日窗口不算重复。
    assert!(!mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriendshipEnd",
        "usr_a",
        "usr_b",
        "2026-12-13T00:00:00Z",
    )
    .unwrap());
    assert!(!mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriendshipStart",
        "usr_a",
        "usr_b",
        "2026-12-14T00:00:00Z",
    )
    .unwrap());
    // 参与方不同的对不算重复。
    assert!(!mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriendshipStart",
        "usr_a",
        "usr_c",
        "2026-12-13T00:00:00Z",
    )
    .unwrap());

    // OptOut 没有 B：按 (type, user_id) 去重。
    append_events(
        &db,
        &owner,
        vec![opt_out_entry("2026-12-13T03:00:00Z", "usr_a")],
    );
    assert!(mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualOptOut",
        "usr_a",
        "",
        "2026-12-13T00:00:00Z",
    )
    .unwrap());
    assert!(!mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualOptOut",
        "usr_b",
        "",
        "2026-12-13T00:00:00Z",
    )
    .unwrap());
}

#[test]
fn only_events_older_than_the_cutoff_are_purged() {
    let (_dir, db, owner) = setup("purge");
    append_events(
        &db,
        &owner,
        vec![
            start_entry("2026-01-01T00:00:00Z", "usr_a", "usr_b"),
            start_entry("2026-12-12T00:00:00Z", "usr_a", "usr_c"),
        ],
    );

    let deleted = mutual_sync_events_purge_before(&db, &owner, "2026-06-16T00:00:00Z").unwrap();

    assert_eq!(deleted, 1);
    assert!(!mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriendshipStart",
        "usr_a",
        "usr_b",
        "2025-01-01T00:00:00Z",
    )
    .unwrap());
    assert!(mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriendshipStart",
        "usr_a",
        "usr_c",
        "2025-01-01T00:00:00Z",
    )
    .unwrap());
}

#[test]
fn pruning_drops_baselines_of_users_outside_the_roster() {
    let (_dir, db, owner) = setup("prune");
    for owner_id in ["usr_a", "usr_b"] {
        mutual_sync_edges_replace(
            &db,
            &owner,
            owner_id,
            &ids(&["usr_x"]),
            "2026-12-13T00:00:00Z",
        )
        .unwrap();
    }

    let keep = ["usr_a".to_string()].into_iter().collect();
    let pruned = mutual_sync_prune(&db, &owner, &keep).unwrap();

    assert_eq!(pruned, 1);
    assert!(meta_of(&db, &owner, "usr_a").is_some());
    assert_eq!(
        mutual_sync_edges_for(&db, &owner, "usr_a").unwrap(),
        ids(&["usr_x"])
    );
    assert!(meta_of(&db, &owner, "usr_b").is_none());
    assert!(mutual_sync_edges_for(&db, &owner, "usr_b")
        .unwrap()
        .is_empty());
}

#[test]
fn tables_are_created_for_existing_databases_without_the_type_column() {
    // 旧库模拟：先建不带 type 列的 feed_mutual 表，ensure 迁移后仍可读写四类事件。
    let dir = TestDir::new("legacy");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();
    let owner = OwnerId::new("usr_self");
    let prefix = normalize_user_table_prefix(owner.as_str()).unwrap();
    db.execute_non_query(
        &format!(
            "CREATE TABLE {prefix}_feed_mutual (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, friend_id TEXT, friend_display_name TEXT)"
        ),
        &Default::default(),
    )
    .unwrap();
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_mutual (created_at, user_id, display_name, friend_id, friend_display_name) VALUES ('2026-05-20T00:00:01Z', 'usr_watched', 'Watched', 'usr_friend', 'Friend')"
        ),
        &Default::default(),
    )
    .unwrap();

    append_events(
        &db,
        &owner,
        vec![start_entry("2026-12-13T02:00:00Z", "usr_a", "usr_b")],
    );

    // 历史行被回填为 MutualFriend（type 默认值），新行带自己的类别。
    assert!(mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriend",
        "usr_watched",
        "usr_friend",
        "2025-01-01T00:00:00Z",
    )
    .unwrap());
    assert!(mutual_sync_event_recorded_since(
        &db,
        &owner,
        "MutualFriendshipStart",
        "usr_a",
        "usr_b",
        "2025-01-01T00:00:00Z",
    )
    .unwrap());
}
