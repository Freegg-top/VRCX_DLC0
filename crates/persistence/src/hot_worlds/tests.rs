use std::path::PathBuf;

use chrono::{Duration, SecondsFormat, Utc};

use super::*;
use crate::database::DatabaseService;
use crate::realtime::ensure_realtime_tables;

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
            "vrcx-0-hot-worlds-{name}-{}-{nonce}",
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

/// 与旧版 feed_gps 落库一致的 ISO-8601 时间戳（相对现在偏移 N 天）。
fn days_ago(days: i64) -> String {
    (Utc::now() - Duration::days(days)).to_rfc3339_opts(SecondsFormat::Millis, true)
}

const OWNER: &str = "usr_owner";
const USER_PREFIX: &str = "usrowner";

fn insert_gps(
    db: &DatabaseService,
    created_at: &str,
    user_id: &str,
    display_name: &str,
    location: &str,
    world_name: &str,
) {
    insert_gps_for_prefix(
        db,
        USER_PREFIX,
        created_at,
        user_id,
        display_name,
        location,
        world_name,
    );
}

fn insert_gps_for_prefix(
    db: &DatabaseService,
    user_prefix: &str,
    created_at: &str,
    user_id: &str,
    display_name: &str,
    location: &str,
    world_name: &str,
) {
    db.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_feed_gps
                (created_at, user_id, display_name, location, world_name, previous_location, time, group_name)
             VALUES (@created_at, @user_id, @display_name, @location, @world_name, '', 0, '')"
        ),
        &ParamsBuilder::new()
            .set("created_at", created_at.to_string())
            .set("user_id", user_id.to_string())
            .set("display_name", display_name.to_string())
            .set("location", location.to_string())
            .set("world_name", world_name.to_string())
            .build(),
    )
    .unwrap();
}

fn trend_of<'a>(rows: &'a [HotWorldOutput], world_id: &str) -> &'a str {
    rows.iter()
        .find(|row| row.world_id == world_id)
        .map(|row| row.trend.as_str())
        .unwrap_or("missing")
}

#[test]
fn hot_worlds_aggregates_visits_and_filters_rows() {
    let db = test_db("aggregate");
    let owner = OwnerId::new(OWNER);
    ensure_realtime_tables(&db, USER_PREFIX).unwrap();
    let at_1d = days_ago(1);
    let at_2d = days_ago(2);
    let at_3d = days_ago(3);
    let at_4d = days_ago(4);

    // wrld_hot：两位好友共访问 3 次（visit_count=3, unique_friends=2）。
    insert_gps(&db, &at_1d, "usr_a", "Alice", "wrld_hot:111", "Hot World");
    insert_gps(&db, &at_2d, "usr_a", "Alice", "wrld_hot:222", "Hot World");
    insert_gps(&db, &at_3d, "usr_b", "Bob", "wrld_hot:111", "Hot World");
    // wrld_cold：一位好友一次访问。
    insert_gps(&db, &at_4d, "usr_a", "Alice", "wrld_cold:1", "Cold World");
    // 窗口外的旧行不参与聚合。
    insert_gps(
        &db,
        &days_ago(100),
        "usr_a",
        "Alice",
        "wrld_old:1",
        "Old World",
    );
    // 没有世界名的行不参与聚合。
    insert_gps(&db, &at_1d, "usr_a", "Alice", "wrld_unnamed:1", "");
    // 非 wrld_ 位置 / 缺少实例分隔符的行不参与聚合。
    insert_gps(&db, &at_1d, "usr_a", "Alice", "private", "Private");
    insert_gps(
        &db,
        &at_1d,
        "usr_a",
        "Alice",
        "wrld_noinstance",
        "No Instance",
    );

    let rows = hot_worlds(&db, owner, 30).unwrap();
    assert_eq!(rows.len(), 2);
    // 排序：唯一好友数多的在前。
    assert_eq!(rows[0].world_id, "wrld_hot");
    assert_eq!(rows[0].world_name, "Hot World");
    assert_eq!(rows[0].visit_count, 3);
    assert_eq!(rows[0].unique_friends, 2);
    assert_eq!(rows[0].last_visited, at_1d);
    assert_eq!(rows[1].world_id, "wrld_cold");
    assert_eq!(rows[1].visit_count, 1);
    assert_eq!(rows[1].unique_friends, 1);
    assert_eq!(rows[1].last_visited, at_4d);
    // 所有访问都落在周期后半段（15 天内）：0 → N，趋势为 rising。
    assert_eq!(rows[0].trend, "rising");
    assert_eq!(rows[1].trend, "rising");
}

#[test]
fn hot_worlds_trend_rising_cooling_and_stable() {
    let db = test_db("trend");
    let owner = OwnerId::new(OWNER);
    ensure_realtime_tables(&db, USER_PREFIX).unwrap();

    // 30 天周期：前半段 0-15 天前，后半段 15 天内（half = 15）。
    // rising：前半段 1 位好友，后半段 2 位。
    insert_gps(
        &db,
        &days_ago(20),
        "usr_a",
        "Alice",
        "wrld_rise:1",
        "Rising",
    );
    insert_gps(&db, &days_ago(2), "usr_a", "Alice", "wrld_rise:2", "Rising");
    insert_gps(&db, &days_ago(3), "usr_b", "Bob", "wrld_rise:3", "Rising");
    // cooling：前半段 2 位好友，后半段 1 位。
    insert_gps(
        &db,
        &days_ago(21),
        "usr_a",
        "Alice",
        "wrld_cool:1",
        "Cooling",
    );
    insert_gps(&db, &days_ago(22), "usr_b", "Bob", "wrld_cool:2", "Cooling");
    insert_gps(
        &db,
        &days_ago(4),
        "usr_a",
        "Alice",
        "wrld_cool:3",
        "Cooling",
    );
    // stable：前半段 1 位，后半段 1 位。
    insert_gps(&db, &days_ago(23), "usr_a", "Alice", "wrld_flat:1", "Flat");
    insert_gps(&db, &days_ago(5), "usr_b", "Bob", "wrld_flat:2", "Flat");
    // 只在后半段出现的世界也是 rising（0 → 1）。
    insert_gps(&db, &days_ago(1), "usr_c", "Carol", "wrld_new:1", "New");
    // 只在前半段出现的世界是 cooling（1 → 0）。
    insert_gps(&db, &days_ago(25), "usr_c", "Carol", "wrld_gone:1", "Gone");

    let rows = hot_worlds(&db, owner, 30).unwrap();
    assert_eq!(trend_of(&rows, "wrld_rise"), "rising");
    assert_eq!(trend_of(&rows, "wrld_cool"), "cooling");
    assert_eq!(trend_of(&rows, "wrld_flat"), "stable");
    assert_eq!(trend_of(&rows, "wrld_new"), "rising");
    assert_eq!(trend_of(&rows, "wrld_gone"), "cooling");
}

#[test]
fn hot_worlds_limits_to_top_20_by_unique_friends() {
    let db = test_db("top20");
    let owner = OwnerId::new(OWNER);
    ensure_realtime_tables(&db, USER_PREFIX).unwrap();
    let at_1d = days_ago(1);

    // 21 个世界：unique_friends 递增，wrld_w1 应该被挤掉。
    for index in 1..=21 {
        let world_id = format!("wrld_w{index}");
        for friend in 0..index {
            insert_gps(
                &db,
                &at_1d,
                &format!("usr_{index}_{friend}"),
                "Friend",
                &format!("{world_id}:{index}"),
                "World {index}",
            );
        }
    }

    let rows = hot_worlds(&db, owner, 30).unwrap();
    assert_eq!(rows.len(), 20);
    // 第一名是唯一好友数最多的世界，被挤掉的是好友数最少的 wrld_w1。
    assert_eq!(rows[0].world_id, "wrld_w21");
    assert_eq!(rows[0].unique_friends, 21);
    assert_eq!(rows[19].world_id, "wrld_w2");
    assert!(!rows.iter().any(|row| row.world_id == "wrld_w1"));
}

#[test]
fn hot_worlds_is_isolated_per_owner() {
    let db = test_db("owner-scope");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");
    ensure_realtime_tables(&db, "usrownera").unwrap();
    ensure_realtime_tables(&db, "usrownerb").unwrap();

    db.execute_non_query(
        "INSERT INTO usrownera_feed_gps
            (created_at, user_id, display_name, location, world_name, previous_location, time, group_name)
         VALUES (@created_at, @user_id, 'Alice', 'wrld_a:1', 'World A', '', 0, '')",
        &ParamsBuilder::new()
            .set("created_at", days_ago(1))
            .set("user_id", "usr_a")
            .build(),
    )
    .unwrap();
    db.execute_non_query(
        "INSERT INTO usrownerb_feed_gps
            (created_at, user_id, display_name, location, world_name, previous_location, time, group_name)
         VALUES (@created_at, @user_id, 'Bob', 'wrld_b:1', 'World B', '', 0, '')",
        &ParamsBuilder::new()
            .set("created_at", days_ago(1))
            .set("user_id", "usr_b")
            .build(),
    )
    .unwrap();

    let rows_a = hot_worlds(&db, owner_a, 30).unwrap();
    assert_eq!(rows_a.len(), 1);
    assert_eq!(rows_a[0].world_id, "wrld_a");

    let rows_b = hot_worlds(&db, owner_b, 30).unwrap();
    assert_eq!(rows_b.len(), 1);
    assert_eq!(rows_b[0].world_id, "wrld_b");
}

#[test]
fn hot_worlds_returns_empty_for_missing_owner() {
    let db = test_db("missing-owner");
    ensure_realtime_tables(&db, USER_PREFIX).unwrap();
    insert_gps(&db, &days_ago(1), "usr_a", "Alice", "wrld_a:1", "World A");

    assert!(hot_worlds(&db, OwnerId::default(), 30).unwrap().is_empty());
    assert!(
        hot_world_friend_detail(&db, OwnerId::default(), "wrld_a", 30)
            .unwrap()
            .is_empty()
    );
    // 未登录时不读表；登录后才能查到。
    assert!(!hot_worlds(&db, OwnerId::new(OWNER), 30).unwrap().is_empty());
}

#[test]
fn hot_world_friend_detail_filters_by_world_and_orders_by_visits() {
    let db = test_db("friend-detail");
    let owner = OwnerId::new(OWNER);
    ensure_realtime_tables(&db, USER_PREFIX).unwrap();
    let at_1d = days_ago(1);
    let at_2d = days_ago(2);
    let at_3d = days_ago(3);
    let at_4d = days_ago(4);

    // Bob 访问 wrld_hot 3 次，Alice 2 次，Carol 1 次。
    insert_gps(&db, &at_1d, "usr_bob", "Bob", "wrld_hot:1", "Hot World");
    insert_gps(&db, &at_2d, "usr_bob", "Bob", "wrld_hot:2", "Hot World");
    insert_gps(&db, &at_3d, "usr_bob", "Bob", "wrld_hot:3", "Hot World");
    insert_gps(&db, &at_1d, "usr_alice", "Alice", "wrld_hot:1", "Hot World");
    insert_gps(&db, &at_2d, "usr_alice", "Alice", "wrld_hot:2", "Hot World");
    insert_gps(&db, &at_4d, "usr_carol", "Carol", "wrld_hot:1", "Hot World");
    // 另一世界的行不串进来。
    insert_gps(&db, &at_1d, "usr_dan", "Dan", "wrld_other:1", "Other World");
    // 窗口外的旧访问不参与。
    insert_gps(
        &db,
        &days_ago(100),
        "usr_eve",
        "Eve",
        "wrld_hot:1",
        "Hot World",
    );

    let rows = hot_world_friend_detail(&db, owner.clone(), "wrld_hot", 30).unwrap();
    assert_eq!(
        rows.iter()
            .map(|row| {
                (
                    row.user_id.as_str(),
                    row.display_name.as_str(),
                    row.visit_count,
                    row.last_visit.as_str(),
                )
            })
            .collect::<Vec<_>>(),
        vec![
            ("usr_bob", "Bob", 3, at_1d.as_str()),
            ("usr_alice", "Alice", 2, at_1d.as_str()),
            ("usr_carol", "Carol", 1, at_4d.as_str()),
        ]
    );

    // 换 7 天周期：三位好友仍在窗口里，100 天前的旧访问依旧排除。
    let rows_7 = hot_world_friend_detail(&db, owner.clone(), "wrld_hot", 7).unwrap();
    assert_eq!(rows_7.len(), 3);
    // 没有数据的世界返回空列表。
    assert!(
        hot_world_friend_detail(&db, owner.clone(), "wrld_missing", 30)
            .unwrap()
            .is_empty()
    );
    // 空的 world_id 直接返回空列表。
    assert!(hot_world_friend_detail(&db, owner, "   ", 30)
        .unwrap()
        .is_empty());
}

#[test]
fn hot_worlds_for_owners_unions_two_accounts() {
    let db = test_db("owners-union");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");
    ensure_realtime_tables(&db, "usrownera").unwrap();
    ensure_realtime_tables(&db, "usrownerb").unwrap();
    let at_1d = days_ago(1);
    let at_2d = days_ago(2);

    // A 账号：Alice 去 wrld_shared，Bob 也去 wrld_shared。
    insert_gps_for_prefix(
        &db,
        "usrownera",
        &at_1d,
        "usr_friend_a",
        "Alice",
        "wrld_shared:1",
        "Shared",
    );
    insert_gps_for_prefix(
        &db,
        "usrownera",
        &at_2d,
        "usr_friend_b",
        "Bob",
        "wrld_shared:2",
        "Shared",
    );
    // B 账号：同一位 Alice 同一实例再出现一次（unique_friends 不能重复计）。
    insert_gps_for_prefix(
        &db,
        "usrownerb",
        &at_1d,
        "usr_friend_a",
        "Alice",
        "wrld_shared:1",
        "Shared",
    );
    // B 账号独有的世界。
    insert_gps_for_prefix(
        &db,
        "usrownerb",
        &at_2d,
        "usr_friend_c",
        "Carol",
        "wrld_only_b:1",
        "Only B",
    );

    let merged = hot_worlds_for_owners(&db, &[owner_a.clone(), owner_b], 30).unwrap();
    assert_eq!(merged.len(), 2);
    assert_eq!(merged[0].world_id, "wrld_shared");
    assert_eq!(merged[0].visit_count, 3);
    assert_eq!(merged[0].unique_friends, 2);
    assert_eq!(merged[0].last_visited, at_1d);
    assert_eq!(merged[1].world_id, "wrld_only_b");
    assert_eq!(merged[1].visit_count, 1);
    assert_eq!(merged[1].unique_friends, 1);

    // 单账号旧路径只看自己的表。
    let single = hot_worlds(&db, owner_a, 30).unwrap();
    assert_eq!(single.len(), 1);
    assert_eq!(single[0].world_id, "wrld_shared");
    assert_eq!(single[0].visit_count, 2);
}

#[test]
fn hot_world_friend_detail_for_owners_marks_source_account() {
    let db = test_db("owners-detail");
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");
    ensure_realtime_tables(&db, "usrownera").unwrap();
    ensure_realtime_tables(&db, "usrownerb").unwrap();
    let at_1d = days_ago(1);
    let at_2d = days_ago(2);

    insert_gps_for_prefix(
        &db,
        "usrownera",
        &at_1d,
        "usr_bob",
        "Bob",
        "wrld_hot:1",
        "Hot World",
    );
    insert_gps_for_prefix(
        &db,
        "usrownera",
        &at_2d,
        "usr_bob",
        "Bob",
        "wrld_hot:2",
        "Hot World",
    );
    insert_gps_for_prefix(
        &db,
        "usrownera",
        &at_1d,
        "usr_alice",
        "Alice",
        "wrld_hot:1",
        "Hot World",
    );
    insert_gps_for_prefix(
        &db,
        "usrownerb",
        &at_1d,
        "usr_bob",
        "Bob",
        "wrld_hot:1",
        "Hot World",
    );

    let merged =
        hot_world_friend_detail_for_owners(&db, &[owner_a.clone(), owner_b], "wrld_hot", 30)
            .unwrap();
    assert_eq!(
        merged
            .iter()
            .map(|row| (
                row.owner_user_id.as_str(),
                row.user_id.as_str(),
                row.visit_count
            ))
            .collect::<Vec<_>>(),
        vec![
            ("usr_owner_a", "usr_bob", 2),
            ("usr_owner_a", "usr_alice", 1),
            ("usr_owner_b", "usr_bob", 1),
        ]
    );

    // 单账号旧路径返回行也带来源账号。
    let single = hot_world_friend_detail(&db, owner_a, "wrld_hot", 30).unwrap();
    assert_eq!(single.len(), 2);
    assert!(single.iter().all(|row| row.owner_user_id == "usr_owner_a"));
}
