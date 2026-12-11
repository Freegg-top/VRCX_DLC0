use std::path::PathBuf;

use serde_json::json;

use super::*;
use crate::cache_entities::CacheEntityInput;
use crate::game_log::{
    write_batch, GameLogJoinLeaveEntry, GameLogLocationEntry, GameLogWriteBatch,
};
use crate::worlds::world_cache_upsert;

struct TestDatabase {
    _dir: TestDir,
    db: DatabaseService,
}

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
            "vrcx-0-player-list-{name}-{}-{nonce}",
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

fn test_db(name: &str) -> Result<TestDatabase, Error> {
    let dir = TestDir::new(name);
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    Ok(TestDatabase { _dir: dir, db })
}

fn location(
    created_at: &str,
    location: &str,
    world_id: &str,
    world_name: &str,
) -> GameLogLocationEntry {
    GameLogLocationEntry {
        created_at: created_at.into(),
        location: location.into(),
        world_id: world_id.into(),
        world_name: world_name.into(),
        time: 60_000,
        group_name: String::new(),
    }
}

fn join_leave(
    created_at: &str,
    event_type: &str,
    display_name: &str,
    location: &str,
    user_id: &str,
    time: i64,
) -> GameLogJoinLeaveEntry {
    GameLogJoinLeaveEntry {
        created_at: created_at.into(),
        event_type: event_type.into(),
        display_name: display_name.into(),
        location: location.into(),
        user_id: user_id.into(),
        world_name: String::new(),
        time,
    }
}

fn cache_world(id: &str, name: &str) -> CacheEntityInput {
    CacheEntityInput {
        id: json!(id),
        author_id: json!("usr_author"),
        author_name: json!("Author"),
        created_at: json!("2026-01-01T00:00:00Z"),
        description: json!("Description"),
        image_url: json!("image.png"),
        name: json!(name),
        release_status: json!("public"),
        thumbnail_image_url: json!("thumb.png"),
        updated_at: json!("2026-01-02T00:00:00Z"),
        version: json!(1),
    }
}

#[test]
fn activity_includes_duration_start_across_range_and_filters_traveling() -> Result<(), Error> {
    let test_db = test_db("activity-range")?;
    write_batch(
        &test_db.db,
        &OwnerId::new("usr_test"),
        &GameLogWriteBatch {
            join_leave: vec![
                join_leave(
                    "2026-07-01T10:10:00Z",
                    "OnPlayerLeft",
                    "Spanning",
                    "wrld_a:instance",
                    "usr_spanning",
                    1_200_000,
                ),
                join_leave(
                    "2026-07-01T10:20:00Z",
                    "OnPlayerLeft",
                    "Covering",
                    "wrld_a:instance",
                    "usr_covering",
                    3_600_000,
                ),
                join_leave(
                    "2026-07-01T09:52:00Z",
                    "OnPlayerLeft",
                    "Traveling",
                    " traveling:traveling ",
                    "usr_traveling",
                    0,
                ),
                join_leave(
                    "2026-07-01T09:53:00Z",
                    "OnPlayerJoined",
                    "Joined",
                    "wrld_a:instance",
                    "usr_joined",
                    0,
                ),
            ],
            ..GameLogWriteBatch::default()
        },
    )?;

    let rows = instance_activity_rows_get(
        &test_db.db,
        &OwnerId::new("usr_test"),
        "2026-07-01T09:49:00Z".into(),
        "2026-07-01T09:55:00Z".into(),
    )?;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].display_name, "Spanning");
    assert_eq!(rows[0].created_at, "2026-07-01T10:10:00Z");
    assert_eq!(rows[1].display_name, "Covering");
    Ok(())
}

#[test]
fn world_summaries_prefer_cache_and_fall_back_to_latest_game_log_name() -> Result<(), Error> {
    let test_db = test_db("world-summaries")?;
    world_cache_upsert(&test_db.db, cache_world("wrld_cached", "Cached Name"))?;
    world_cache_upsert(&test_db.db, cache_world("wrld_empty_cache", ""))?;
    write_batch(
        &test_db.db,
        &OwnerId::new("usr_test"),
        &GameLogWriteBatch {
            locations: vec![
                location(
                    "2026-07-01T00:00:00Z",
                    "cached:1",
                    "wrld_cached",
                    "Game Log Name",
                ),
                location(
                    "2026-07-01T00:01:00Z",
                    "fallback:1",
                    "wrld_fallback",
                    "Old Fallback",
                ),
                location(
                    "2026-07-01T00:02:00Z",
                    "fallback:2",
                    "wrld_fallback",
                    "Latest Fallback",
                ),
                location(
                    "2026-07-01T00:03:00Z",
                    "empty:1",
                    "wrld_empty_cache",
                    "Recovered Name",
                ),
            ],
            ..GameLogWriteBatch::default()
        },
    )?;

    let summaries = world_summaries_get(
        &test_db.db,
        &OwnerId::new("usr_test"),
        vec![
            " wrld_cached ".into(),
            "wrld_cached".into(),
            "wrld_fallback".into(),
            "wrld_empty_cache".into(),
            "wrld_missing".into(),
            " ".into(),
        ],
    )?;
    assert_eq!(summaries.len(), 3);
    assert_eq!(summaries["wrld_cached"].name, "Cached Name");
    assert_eq!(summaries["wrld_cached"].author_name, "Author");
    assert_eq!(summaries["wrld_fallback"].name, "Latest Fallback");
    assert!(summaries["wrld_fallback"].author_name.is_empty());
    assert_eq!(summaries["wrld_empty_cache"].name, "Recovered Name");
    assert!(!summaries.contains_key("wrld_missing"));
    Ok(())
}

#[test]
fn activity_dates_merge_across_accounts_as_union() -> Result<(), Error> {
    let test_db = test_db("activity-dates-multi-owner")?;
    let event = |created_at: &str| {
        join_leave(
            created_at,
            "OnPlayerJoined",
            "Friend",
            "wrld_a:instance",
            "usr_friend",
            0,
        )
    };
    write_batch(
        &test_db.db,
        &OwnerId::new("usr_a"),
        &GameLogWriteBatch {
            join_leave: vec![event("2026-07-01T10:00:00Z"), event("2026-07-02T10:00:00Z")],
            ..GameLogWriteBatch::default()
        },
    )?;
    write_batch(
        &test_db.db,
        &OwnerId::new("usr_b"),
        &GameLogWriteBatch {
            join_leave: vec![event("2026-07-02T11:00:00Z"), event("2026-07-03T10:00:00Z")],
            ..GameLogWriteBatch::default()
        },
    )?;

    let dates = instance_activity_dates_get_for_owners(
        &test_db.db,
        &[OwnerId::new("usr_a"), OwnerId::new("usr_b")],
        "usr_friend".into(),
    )?;
    assert_eq!(
        dates,
        vec![
            "2026-07-03T10:00:00Z",
            "2026-07-02T11:00:00Z",
            "2026-07-02T10:00:00Z",
            "2026-07-01T10:00:00Z"
        ]
    );

    // 单账号入口只看自己的分表（旧行为）。
    let single =
        instance_activity_dates_get(&test_db.db, &OwnerId::new("usr_a"), "usr_friend".into())?;
    assert_eq!(single, vec!["2026-07-02T10:00:00Z", "2026-07-01T10:00:00Z"]);
    Ok(())
}

#[test]
fn activity_rows_merge_across_accounts_dedupes_and_tags_owner() -> Result<(), Error> {
    let test_db = test_db("activity-rows-multi-owner")?;
    let event = |created_at: &str| {
        join_leave(
            created_at,
            "OnPlayerLeft",
            "Friend",
            "wrld_a:instance",
            "usr_friend",
            60_000,
        )
    };
    // 两个账号都观测到同一段游玩（同 user/location/created_at/time），
    // 聚合视图只保留一行；usr_b 还有一段独立记录。
    write_batch(
        &test_db.db,
        &OwnerId::new("usr_a"),
        &GameLogWriteBatch {
            join_leave: vec![event("2026-07-01T10:10:00Z")],
            ..GameLogWriteBatch::default()
        },
    )?;
    write_batch(
        &test_db.db,
        &OwnerId::new("usr_b"),
        &GameLogWriteBatch {
            join_leave: vec![event("2026-07-01T10:10:00Z"), event("2026-07-01T11:10:00Z")],
            ..GameLogWriteBatch::default()
        },
    )?;

    let rows = instance_activity_rows_get_for_owners(
        &test_db.db,
        &[OwnerId::new("usr_a"), OwnerId::new("usr_b")],
        "2026-07-01T09:00:00Z".into(),
        "2026-07-01T12:00:00Z".into(),
    )?;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].created_at, "2026-07-01T10:10:00Z");
    assert_eq!(rows[0].user_id, "usr_friend");
    // 代表行取 MIN(id)，即先写入的 usr_a。
    assert_eq!(rows[0].owner_user_id.as_deref(), Some("usr_a"));
    assert_eq!(rows[1].created_at, "2026-07-01T11:10:00Z");
    assert_eq!(rows[1].owner_user_id.as_deref(), Some("usr_b"));

    // 单账号入口不带来源账号（输出与改造前逐字节一致）。
    // 注：gamelog_join_leave 的唯一索引是 (created_at, type, display_name)，
    // 两个账号写同一条事件时后写入的行会被 INSERT OR IGNORE 丢弃，因此
    // usr_b 只剩 11:10 那一行。
    let single = instance_activity_rows_get(
        &test_db.db,
        &OwnerId::new("usr_b"),
        "2026-07-01T09:00:00Z".into(),
        "2026-07-01T12:00:00Z".into(),
    )?;
    assert_eq!(single.len(), 1);
    assert_eq!(single[0].created_at, "2026-07-01T11:10:00Z");
    assert!(single.iter().all(|row| row.owner_user_id.is_none()));
    Ok(())
}

#[test]
fn world_summaries_merge_fallback_names_across_accounts() -> Result<(), Error> {
    let test_db = test_db("world-summaries-multi-owner")?;
    world_cache_upsert(&test_db.db, cache_world("wrld_cached", "Cached Name"))?;
    write_batch(
        &test_db.db,
        &OwnerId::new("usr_a"),
        &GameLogWriteBatch {
            locations: vec![
                location(
                    "2026-07-01T00:00:00Z",
                    "cached:1",
                    "wrld_cached",
                    "Game Log Name",
                ),
                location(
                    "2026-07-01T00:01:00Z",
                    "fallback:1",
                    "wrld_fallback",
                    "Old A Name",
                ),
            ],
            ..GameLogWriteBatch::default()
        },
    )?;
    write_batch(
        &test_db.db,
        &OwnerId::new("usr_b"),
        &GameLogWriteBatch {
            locations: vec![location(
                "2026-07-01T00:02:00Z",
                "fallback:2",
                "wrld_fallback",
                "New B Name",
            )],
            ..GameLogWriteBatch::default()
        },
    )?;

    let summaries = world_summaries_get_for_owners(
        &test_db.db,
        &[OwnerId::new("usr_a"), OwnerId::new("usr_b")],
        vec!["wrld_cached".into(), "wrld_fallback".into()],
    )?;
    assert_eq!(summaries.len(), 2);
    // 全局缓存优先。
    assert_eq!(summaries["wrld_cached"].name, "Cached Name");
    // 回退名取各账号里 id 最新的那条日志行。
    assert_eq!(summaries["wrld_fallback"].name, "New B Name");

    // 单账号入口只看自己的日志行。
    let single = world_summaries_get(
        &test_db.db,
        &OwnerId::new("usr_a"),
        vec!["wrld_fallback".into()],
    )?;
    assert_eq!(single["wrld_fallback"].name, "Old A Name");
    Ok(())
}
