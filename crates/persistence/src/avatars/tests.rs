use std::path::PathBuf;

use serde_json::json;
use vrcx_0_core::ReleaseStatus;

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
            "vrcx-0-avatars-{name}-{}-{nonce}",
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

fn avatar_entry(id: &str) -> CacheEntityInput {
    CacheEntityInput {
        id: json!(id),
        author_id: json!("usr_author"),
        author_name: json!("Author"),
        created_at: json!("2026-01-01T00:00:00Z"),
        description: json!("Description"),
        image_url: json!("https://example.com/avatar.png"),
        name: json!("Shared Avatar"),
        release_status: json!("public"),
        thumbnail_image_url: json!("https://example.com/avatar-thumb.png"),
        updated_at: json!("2026-01-02T00:00:00Z"),
        version: json!(1),
    }
}

fn insert_avatar_history(
    db: &DatabaseService,
    user_id: &str,
    avatar_id: &str,
    time_spent: i64,
) -> Result<(), Error> {
    let user_prefix = normalize_user_table_prefix(user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    db.execute_non_query(
        &format!("INSERT INTO {user_prefix}_avatar_history (avatar_id, created_at, time) VALUES (@avatar_id, '2026-01-01T00:00:00Z', @time_spent)"),
        &ParamsBuilder::new()
            .set("avatar_id", avatar_id)
            .set("time_spent", time_spent)
            .build(),
    )?;
    Ok(())
}

#[test]
fn clearing_one_accounts_history_preserves_other_accounts_history_and_global_cache(
) -> Result<(), Error> {
    let dir = TestDir::new("history-owner-isolation");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    let avatar_id = "avtr_shared";

    avatar_cache_upsert(&db, avatar_entry(avatar_id))?;
    insert_avatar_history(&db, "usr_a", avatar_id, 0)?;
    insert_avatar_history(&db, "usr_b", avatar_id, 42)?;

    assert_eq!(avatar_history_list(&db, "usr_a".into(), 100)?.len(), 1);
    assert_eq!(avatar_history_list(&db, "usr_b".into(), 100)?.len(), 1);

    avatar_history_clear(&db, "usr_a".into())?;

    assert!(avatar_history_list(&db, "usr_a".into(), 100)?.is_empty());
    assert_eq!(avatar_history_list(&db, "usr_b".into(), 100)?.len(), 1);
    assert_eq!(
        avatar_time_spent_get(&db, "usr_b".into(), avatar_id.into())?.time_spent,
        42
    );
    assert!(avatar_cache_get(&db, avatar_id.into())?.is_some());
    Ok(())
}

#[test]
fn cache_upsert_applies_the_shared_entity_id_invariant_to_avatars() -> Result<(), Error> {
    let dir = TestDir::new("normalized-cache-id");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;

    avatar_cache_upsert(&db, avatar_entry("  avtr_spaced  "))?;

    let cached = avatar_cache_get(&db, "avtr_spaced".into())?
        .expect("normalized avatar cache id should be readable");
    assert_eq!(cached.id, "avtr_spaced");
    Ok(())
}

#[test]
fn cache_lookup_by_file_id_returns_only_the_matching_avatar() -> Result<(), Error> {
    let dir = TestDir::new("cache-file-id-lookup");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    let mut first = avatar_entry("avtr_first");
    first.image_url = json!("https://api.vrchat.cloud/api/1/file/file_first/1/file");
    let mut second = avatar_entry("avtr_second");
    second.thumbnail_image_url = json!("https://api.vrchat.cloud/api/1/image/file_second/2/256");

    avatar_cache_upsert(&db, first)?;
    avatar_cache_upsert(&db, second)?;

    let cached = avatar_cache_find_by_file_id(&db, "file_second")?
        .expect("matching avatar should be returned");

    assert_eq!(cached.id, "avtr_second");
    assert!(avatar_cache_find_by_file_id(&db, "file_missing")?.is_none());
    Ok(())
}

#[test]
fn avatar_cache_preserves_unknown_release_status() -> Result<(), Error> {
    let dir = TestDir::new("unknown-release-status");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    let mut entry = avatar_entry("avtr_future");
    entry.release_status = json!("future");

    avatar_cache_upsert(&db, entry)?;

    let cached =
        avatar_cache_get(&db, "avtr_future".into())?.expect("cached avatar should be readable");
    assert_eq!(
        cached.release_status,
        ReleaseStatus::Unknown("future".into())
    );
    assert_eq!(
        serde_json::to_value(cached)?.get("releaseStatus"),
        Some(&json!("future"))
    );
    Ok(())
}

#[test]
fn cache_upsert_many_writes_the_whole_batch() -> Result<(), Error> {
    let dir = TestDir::new("avatar-upsert-many");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;

    let entries = (0..300)
        .map(|index| avatar_entry(&format!("avtr_{index}")))
        .collect::<Vec<_>>();
    let written = avatar_cache_upsert_many(&db, entries)?;

    assert_eq!(written, 300);
    for index in [0, 150, 299] {
        assert!(avatar_cache_get(&db, format!("avtr_{index}"))?.is_some());
    }
    Ok(())
}

#[test]
fn cache_upsert_many_skips_malformed_entries_without_losing_the_batch() -> Result<(), Error> {
    let dir = TestDir::new("avatar-upsert-many-invalid");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;

    let mut invalid = avatar_entry("avtr_placeholder");
    invalid.id = json!("   ");
    let entries = vec![avatar_entry("avtr_a"), invalid, avatar_entry("avtr_b")];

    let written = avatar_cache_upsert_many(&db, entries)?;

    assert_eq!(written, 2);
    assert!(avatar_cache_get(&db, "avtr_a".into())?.is_some());
    assert!(avatar_cache_get(&db, "avtr_b".into())?.is_some());
    Ok(())
}

#[test]
fn cache_upsert_many_overwrites_an_existing_snapshot() -> Result<(), Error> {
    let dir = TestDir::new("avatar-upsert-many-overwrite");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;

    avatar_cache_upsert(&db, avatar_entry("avtr_a"))?;
    let mut updated = avatar_entry("avtr_a");
    updated.name = json!("Renamed Avatar");
    avatar_cache_upsert_many(&db, vec![updated])?;

    assert_eq!(
        avatar_cache_get(&db, "avtr_a".into())?.unwrap().name,
        "Renamed Avatar"
    );
    Ok(())
}

fn insert_wear_log(
    db: &DatabaseService,
    user_id: &str,
    avatar_id: &str,
    started_at: &str,
    ended_at: &str,
) -> Result<(), Error> {
    let user_prefix = normalize_user_table_prefix(user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    db.execute_non_query(
        &format!("INSERT INTO {user_prefix}_avatar_wear_log (avatar_id, started_at, ended_at, time) VALUES (@avatar_id, @started_at, @ended_at, 0)"),
        &ParamsBuilder::new()
            .set("avatar_id", avatar_id)
            .set("started_at", started_at)
            .set("ended_at", ended_at)
            .build(),
    )?;
    Ok(())
}

fn ms(iso: &str) -> i64 {
    parse_activity_time_ms(iso).unwrap()
}

#[allow(clippy::too_many_arguments)]
fn insert_feed_avatar(
    db: &DatabaseService,
    user_id: &str,
    created_at: &str,
    friend_id: &str,
    display_name: &str,
    owner_id: &str,
    avatar_name: &str,
    thumbnail: &str,
) -> Result<(), Error> {
    let user_prefix = normalize_user_table_prefix(user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_feed_avatar (created_at, user_id, display_name, owner_id, avatar_name, current_avatar_image_url, current_avatar_thumbnail_image_url) VALUES (@created_at, @user_id, @display_name, @owner_id, @avatar_name, @thumbnail, @thumbnail)"
        ),
        &ParamsBuilder::new()
            .set("created_at", created_at)
            .set("user_id", friend_id)
            .set("display_name", display_name)
            .set("owner_id", owner_id)
            .set("avatar_name", avatar_name)
            .set("thumbnail", thumbnail)
            .build(),
    )?;
    Ok(())
}

#[test]
fn friend_avatar_usage_aggregates_by_friend_and_avatar() -> Result<(), Error> {
    let dir = TestDir::new("friend-avatar-usage");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;

    // 同一好友同一模型的多次换装应合并成一行，保留首末时间与次数。
    insert_feed_avatar(
        &db,
        "usr_me",
        "2026-01-01T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_friend",
        "Kemono",
        "https://api.vrchat.cloud/api/1/image/file_aaa/1/256",
    )?;
    insert_feed_avatar(
        &db,
        "usr_me",
        "2026-02-01T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_friend",
        "Kemono",
        "https://api.vrchat.cloud/api/1/image/file_aaa/2/256",
    )?;
    // 另一个模型，另一好友：各行独立。
    insert_feed_avatar(
        &db,
        "usr_me",
        "2026-03-01T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_author",
        "Robot",
        "https://api.vrchat.cloud/api/1/image/file_bbb/1/256",
    )?;
    insert_feed_avatar(
        &db,
        "usr_me",
        "2026-04-01T10:00:00.000Z",
        "usr_other",
        "Other",
        "usr_other",
        "Chibi",
        "https://api.vrchat.cloud/api/1/image/file_ccc/1/256",
    )?;
    // 空模型名（解析失败的换装）不进入聚合。
    insert_feed_avatar(
        &db,
        "usr_me",
        "2026-05-01T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_friend",
        "",
        "",
    )?;
    // 其他账号的表不受影响。
    insert_feed_avatar(
        &db,
        "usr_other_account",
        "2026-06-01T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_friend",
        "Hidden",
        "https://api.vrchat.cloud/api/1/image/file_ddd/1/256",
    )?;

    let rows = friend_avatar_usage_list(&db, "usr_me".into(), String::new())?;
    assert_eq!(rows.len(), 3);
    // 按最近使用时间倒序。
    assert_eq!(rows[0].avatar_name, "Chibi");
    assert_eq!(rows[1].avatar_name, "Robot");
    let kemono = rows
        .iter()
        .find(|row| row.avatar_name == "Kemono")
        .expect("aggregated Kemono row");
    assert_eq!(kemono.user_id, "usr_friend");
    assert_eq!(kemono.owner_id, "usr_friend");
    assert_eq!(kemono.use_count, 2);
    assert_eq!(
        kemono.thumbnail_url,
        "https://api.vrchat.cloud/api/1/image/file_aaa/2/256"
    );
    assert_eq!(kemono.first_seen_at, "2026-01-01T10:00:00.000Z");
    assert_eq!(kemono.last_seen_at, "2026-02-01T10:00:00.000Z");

    // 指定好友时只返回该好友的行。
    let friend_rows = friend_avatar_usage_list(&db, "usr_me".into(), "usr_friend".into())?;
    assert_eq!(friend_rows.len(), 2);
    assert!(friend_rows.iter().all(|row| row.user_id == "usr_friend"));

    let other_account = friend_avatar_usage_list(&db, "usr_other_account".into(), String::new())?;
    assert_eq!(other_account.len(), 1);
    assert_eq!(other_account[0].avatar_name, "Hidden");
    Ok(())
}

#[test]
fn friend_avatar_usage_ignores_legacy_thumbnail_rows_without_image_urls() -> Result<(), Error> {
    let dir = TestDir::new("friend-avatar-usage-empty-thumbnails");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    // 旧版本数据可能没有 thumbnail 列内容（迁移自 VRCX 的行只填了 image 列）。
    let user_prefix = normalize_user_table_prefix("usr_me")?;
    ensure_realtime_tables(&db, &user_prefix)?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_feed_avatar (created_at, user_id, display_name, owner_id, avatar_name, current_avatar_image_url, current_avatar_thumbnail_image_url) VALUES ('2026-01-01T10:00:00.000Z', 'usr_friend', 'Friend', 'usr_author', 'Legacy', 'https://api.vrchat.cloud/api/1/image/file_legacy/1/image', '')"
        ),
        &Default::default(),
    )?;

    let rows = friend_avatar_usage_list(&db, "usr_me".into(), String::new())?;
    assert_eq!(rows.len(), 1);
    assert_eq!(
        rows[0].thumbnail_url,
        "https://api.vrchat.cloud/api/1/image/file_legacy/1/image"
    );
    Ok(())
}

#[test]
fn friend_avatar_deleted_status_roundtrips_through_the_config_table() -> Result<(), Error> {
    let dir = TestDir::new("friend-avatar-deleted-status");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;

    let status = FriendAvatarDeletedStatus {
        probe_key: "avtr_deleted".into(),
        probe_kind: "avatar".into(),
        deleted: true,
        probed_at: "2026-12-01T00:00:00.000Z".into(),
    };
    friend_avatar_deleted_store(&db, status.clone())?;

    let listed = friend_avatar_deleted_list(&db, &["avtr_deleted".to_string()])?;
    assert_eq!(listed, vec![status]);

    // 未判定（deleted = false）时清除条目，下次重新探测。
    let undecided = FriendAvatarDeletedStatus {
        probe_key: "avtr_flaky".into(),
        probe_kind: "avatar".into(),
        deleted: false,
        probed_at: "2026-12-01T00:00:00.000Z".into(),
    };
    friend_avatar_deleted_store(&db, undecided)?;
    assert!(friend_avatar_deleted_list(&db, &["avtr_flaky".to_string()])?.is_empty());

    // 坏数据静默跳过：视为未判定。
    crate::config::ensure_config_table(&db)?;
    db.execute_non_query(
        "INSERT INTO configs (key, value) VALUES (@key, @value)",
        &ParamsBuilder::new()
            .set("key", "friendAvatarDeleted:avtr_broken")
            .set("value", "not json")
            .build(),
    )?;
    assert!(friend_avatar_deleted_list(&db, &["avtr_broken".to_string()])?.is_empty());
    Ok(())
}

#[test]
fn wear_segments_are_clipped_to_the_visit_and_merge_consecutive_repeats_in_order(
) -> Result<(), Error> {
    let dir = TestDir::new("wear-segments");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    avatar_cache_upsert(&db, avatar_entry("avtr_a"))?;

    insert_wear_log(
        &db,
        "usr_a",
        "avtr_before",
        "2026-01-01T09:00:00.000Z",
        "2026-01-01T09:50:00.000Z",
    )?;
    insert_wear_log(
        &db,
        "usr_a",
        "avtr_a",
        "2026-01-01T09:55:00.000Z",
        "2026-01-01T10:10:00.000Z",
    )?;
    insert_wear_log(
        &db,
        "usr_a",
        "avtr_b",
        "2026-01-01T10:10:00.000Z",
        "2026-01-01T10:20:00.000Z",
    )?;
    insert_wear_log(
        &db,
        "usr_a",
        "avtr_b",
        "2026-01-01T10:21:00.000Z",
        "2026-01-01T10:30:00.000Z",
    )?;
    insert_wear_log(
        &db,
        "usr_a",
        "avtr_a",
        "2026-01-01T10:30:00.000Z",
        "2026-01-01T11:30:00.000Z",
    )?;
    insert_wear_log(
        &db,
        "usr_b",
        "avtr_other",
        "2026-01-01T10:00:00.000Z",
        "2026-01-01T11:00:00.000Z",
    )?;

    let segments = avatar_wear_segments(
        &db,
        "usr_a".into(),
        ms("2026-01-01T10:00:00.000Z"),
        ms("2026-01-01T11:00:00.000Z"),
    )?;

    let summary: Vec<(&str, i64, i64)> = segments
        .iter()
        .map(|segment| {
            (
                segment.avatar_id.as_str(),
                segment.started_at_ms,
                segment.ended_at_ms,
            )
        })
        .collect();
    assert_eq!(
        summary,
        vec![
            (
                "avtr_a",
                ms("2026-01-01T10:00:00.000Z"),
                ms("2026-01-01T10:10:00.000Z")
            ),
            (
                "avtr_b",
                ms("2026-01-01T10:10:00.000Z"),
                ms("2026-01-01T10:30:00.000Z")
            ),
            (
                "avtr_a",
                ms("2026-01-01T10:30:00.000Z"),
                ms("2026-01-01T11:00:00.000Z")
            ),
        ]
    );
    assert_eq!(segments[0].name, "Shared Avatar");
    Ok(())
}

#[test]
fn friend_avatar_usage_merges_across_accounts() -> Result<(), Error> {
    let dir = TestDir::new("friend-avatar-usage-multi-owner");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;

    insert_feed_avatar(
        &db,
        "usr_me",
        "2026-01-01T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_friend",
        "Kemono",
        "https://api.vrchat.cloud/api/1/image/file_aaa/1/256",
    )?;
    insert_feed_avatar(
        &db,
        "usr_me",
        "2026-01-05T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_friend",
        "Kemono",
        "https://api.vrchat.cloud/api/1/image/file_aaa/2/256",
    )?;
    insert_feed_avatar(
        &db,
        "usr_me",
        "2026-02-01T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_author",
        "Robot",
        "https://api.vrchat.cloud/api/1/image/file_robot/1/256",
    )?;
    // 另一个账号也观察到同一好友穿同一模型：次数求和、封面取最近一次。
    insert_feed_avatar(
        &db,
        "usr_other_account",
        "2026-01-10T10:00:00.000Z",
        "usr_friend",
        "Friend",
        "usr_friend",
        "Kemono",
        "https://api.vrchat.cloud/api/1/image/file_bbb/1/256",
    )?;

    let rows = friend_avatar_usage_list_for_owners(
        &db,
        &[OwnerId::new("usr_me"), OwnerId::new("usr_other_account")],
        "usr_friend".into(),
    )?;

    // 按最近使用时间倒序：Robot(02-01) 在 Kemono(01-10) 之前。
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].avatar_name, "Robot");
    let kemono = rows
        .iter()
        .find(|row| row.avatar_name == "Kemono")
        .expect("merged Kemono row");
    assert_eq!(kemono.use_count, 3);
    assert_eq!(kemono.first_seen_at, "2026-01-01T10:00:00.000Z");
    assert_eq!(kemono.last_seen_at, "2026-01-10T10:00:00.000Z");
    assert_eq!(
        kemono.thumbnail_url,
        "https://api.vrchat.cloud/api/1/image/file_bbb/1/256"
    );

    // 单账号入口只看自己的分表（旧行为）。
    let single = friend_avatar_usage_list(&db, "usr_me".into(), "usr_friend".into())?;
    let single_kemono = single
        .iter()
        .find(|row| row.avatar_name == "Kemono")
        .expect("single-account Kemono row");
    assert_eq!(single_kemono.use_count, 2);
    assert_eq!(single_kemono.last_seen_at, "2026-01-05T10:00:00.000Z");
    Ok(())
}
