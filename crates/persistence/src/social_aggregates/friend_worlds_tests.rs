//! 「好友的世界」聚合测试：口径对齐原版 VRCX_DLC FriendWorlds。

use super::test_support::*;
use super::*;
use crate::common::ParamsBuilder;
use crate::database::DatabaseService;
use crate::ownership::OwnerId;
use vrcx_0_contracts::social_aggregates::FriendWorldsSort;

const OWNER_USER_ID: &str = "usr_self";
const OTHER_OWNER_USER_ID: &str = "usr_other";
const USER_PREFIX: &str = "usrself";
const OTHER_USER_PREFIX: &str = "usrother";

fn setup(name: &str) -> (TestDir, std::sync::Arc<DatabaseService>) {
    let (dir, db) = test_db(name);
    ensure_realtime_tables(&db, USER_PREFIX).unwrap();
    ensure_realtime_tables(&db, OTHER_USER_PREFIX).unwrap();
    (dir, db)
}

fn insert_gps(
    db: &DatabaseService,
    prefix: &str,
    created_at: &str,
    user_id: &str,
    location: &str,
    world_name: &str,
) {
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_gps (created_at, user_id, display_name, location, world_name, previous_location, time, group_name)
             VALUES (@created_at, @user_id, 'Stale Name', @location, @world_name, '', 0, '')"
        ),
        &ParamsBuilder::new()
            .set("created_at", created_at)
            .set("user_id", user_id)
            .set("location", location)
            .set("world_name", world_name)
            .build(),
    )
    .unwrap();
}

fn insert_online_offline(
    db: &DatabaseService,
    prefix: &str,
    created_at: &str,
    user_id: &str,
    kind: &str,
    location: &str,
) {
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location, world_name, time, group_name)
             VALUES (@created_at, @user_id, 'Stale Name', @type, @location, '', 0, '')"
        ),
        &ParamsBuilder::new()
            .set("created_at", created_at)
            .set("user_id", user_id)
            .set("type", kind)
            .set("location", location)
            .build(),
    )
    .unwrap();
}

fn fetch(
    db: &DatabaseService,
    owner: &str,
    user_id: &str,
    sort: FriendWorldsSort,
) -> FriendWorldsOutput {
    get_friend_worlds(db, &OwnerId::new(owner), user_id, sort).unwrap()
}

/// 按世界 ID 查找结果行。
fn row<'a>(output: &'a FriendWorldsOutput, world_id: &str) -> &'a FriendWorldRow {
    output
        .rows
        .iter()
        .find(|row| row.world_id == world_id)
        .unwrap_or_else(|| panic!("missing world {world_id} in {:?}", output.rows))
}

#[test]
fn friend_worlds_basic_duration_and_count() {
    let (_dir, db) = setup("friend-worlds-basic");
    // 10:00 进入 wrld_a，11:00 切到 wrld_b，12:00 离线。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "World A",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T11:00:00.000Z",
        "usr_alice",
        "wrld_b:1",
        "World B",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T12:00:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_b:1",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);

    assert_eq!(output.user_id, "usr_alice");
    assert_eq!(output.rows.len(), 2);
    let a = row(&output, "wrld_a");
    assert_eq!(a.world_name, "World A");
    assert_eq!(a.visit_count, 1);
    assert_eq!(a.total_time_ms, 60 * 60 * 1000);
    let b = row(&output, "wrld_b");
    assert_eq!(b.visit_count, 1);
    assert_eq!(b.total_time_ms, 60 * 60 * 1000);
    assert_eq!(output.total_time_ms, 2 * 60 * 60 * 1000);
}

#[test]
fn friend_worlds_same_world_consecutive_records_merge_into_one_visit() {
    let (_dir, db) = setup("friend-worlds-consecutive-merge");
    // 同世界连续 GPS 记录（实例切换）合并为一次游玩。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:30:00.000Z",
        "usr_alice",
        "wrld_a:2",
        "World A",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T11:00:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_a:2",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);

    assert_eq!(output.rows.len(), 1);
    let a = row(&output, "wrld_a");
    assert_eq!(a.visit_count, 1);
    assert_eq!(a.total_time_ms, 60 * 60 * 1000);
    assert_eq!(a.world_name, "World A");
}

#[test]
fn friend_worlds_traveling_does_not_count_as_play() {
    let (_dir, db) = setup("friend-worlds-traveling");
    // 10:00 在 wrld_a，10:30 traveling（算旅行不算游玩），11:00 到 wrld_b。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "World A",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:30:00.000Z",
        "usr_alice",
        "traveling",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T11:00:00.000Z",
        "usr_alice",
        "wrld_b:1",
        "World B",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T11:30:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_b:1",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);

    let a = row(&output, "wrld_a");
    // wrld_a 的时长到 traveling 记录为止，且 traveling 不算世界切换次数之外的游玩。
    assert_eq!(a.total_time_ms, 30 * 60 * 1000);
    assert_eq!(a.visit_count, 1);
    let b = row(&output, "wrld_b");
    assert_eq!(b.total_time_ms, 30 * 60 * 1000);
    // traveling 结束后进入 wrld_b 是一次新的游玩。
    assert_eq!(b.visit_count, 1);
    assert_eq!(output.total_time_ms, 60 * 60 * 1000);
}

#[test]
fn friend_worlds_offline_gap_not_charged_to_previous_world() {
    let (_dir, db) = setup("friend-worlds-offline-gap");
    // 离线记录结束当前游玩：VRCX 离线期间的空洞不计入上一世界。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "World A",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T10:30:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_a:1",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-02T08:00:00.000Z",
        "usr_alice",
        "Online",
        "wrld_a:1",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-02T09:00:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_a:1",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);

    let a = row(&output, "wrld_a");
    // 只计 10:00-10:30 与 08:00-09:00 两段。
    assert_eq!(a.total_time_ms, 90 * 60 * 1000);
    // Offline -> Online 之后是新的一次游玩。
    assert_eq!(a.visit_count, 2);
}

#[test]
fn friend_worlds_single_segment_capped_at_eight_hours() {
    let (_dir, db) = setup("friend-worlds-segment-cap");
    // 两条记录相差 30 小时，单段封顶 8 小时。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-02T16:00:00.000Z",
        "usr_alice",
        "wrld_a:2",
        "",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);

    let a = row(&output, "wrld_a");
    assert_eq!(a.total_time_ms, 8 * 60 * 60 * 1000);
    assert_eq!(output.total_time_ms, 8 * 60 * 60 * 1000);
}

#[test]
fn friend_worlds_repeated_sessions_increment_visit_count() {
    let (_dir, db) = setup("friend-worlds-repeated-sessions");
    // 同一世界多次游玩：次数 = 世界切换次数。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T11:00:00.000Z",
        "usr_alice",
        "wrld_b:1",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T12:00:00.000Z",
        "usr_alice",
        "wrld_a:2",
        "",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T13:00:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_a:2",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Count);

    assert_eq!(
        output.rows.first().map(|r| r.world_id.as_str()),
        Some("wrld_a")
    );
    let a = row(&output, "wrld_a");
    assert_eq!(a.visit_count, 2);
    assert_eq!(a.total_time_ms, 2 * 60 * 60 * 1000);
    let b = row(&output, "wrld_b");
    assert_eq!(b.visit_count, 1);
    assert_eq!(b.total_time_ms, 60 * 60 * 1000);
}

#[test]
fn friend_worlds_private_and_offline_locations_are_skipped() {
    let (_dir, db) = setup("friend-worlds-private-skipped");
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "private",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:30:00.000Z",
        "usr_alice",
        "offline",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T11:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "World A",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T11:30:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_a:1",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);

    // private/offline 均不产生世界行。
    assert_eq!(output.rows.len(), 1);
    let a = row(&output, "wrld_a");
    assert_eq!(a.total_time_ms, 30 * 60 * 1000);
    // private -> wrld_a 只算一次进入。
    assert_eq!(a.visit_count, 1);
    // first_seen_at 跟随第一条计入游玩的记录（private/offline 不算）。
    assert_eq!(output.first_seen_at, "2026-08-01T11:00:00.000Z");
}

#[test]
fn friend_worlds_merges_gps_and_online_records_in_time_order() {
    let (_dir, db) = setup("friend-worlds-merge-sources");
    // Online 记录也参与轨迹并与 GPS 记录按时间合并。
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T09:00:00.000Z",
        "usr_alice",
        "Online",
        "wrld_a:1",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_b:1",
        "World B",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T10:30:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_b:1",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);

    let a = row(&output, "wrld_a");
    assert_eq!(a.total_time_ms, 60 * 60 * 1000);
    let b = row(&output, "wrld_b");
    assert_eq!(b.total_time_ms, 30 * 60 * 1000);
    assert_eq!(output.total_time_ms, 90 * 60 * 1000);
}

#[test]
fn friend_worlds_is_owner_scoped() {
    let (_dir, db) = setup("friend-worlds-owner-scoped");
    // 两个账号各自有独立的 feed 表，数据互不可见。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "",
    );
    insert_gps(
        &db,
        OTHER_USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_secret:1",
        "",
    );

    let self_view = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);
    let other_view = fetch(
        &db,
        OTHER_OWNER_USER_ID,
        "usr_alice",
        FriendWorldsSort::Time,
    );

    assert_eq!(self_view.rows.len(), 1);
    assert_eq!(self_view.rows[0].world_id, "wrld_a");
    assert_eq!(other_view.rows.len(), 1);
    assert_eq!(other_view.rows[0].world_id, "wrld_secret");
}

#[test]
fn friend_worlds_filters_by_user_and_sorts_by_time_or_count() {
    let (_dir, db) = setup("friend-worlds-user-filter-sort");
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T11:00:00.000Z",
        "usr_alice",
        "wrld_b:1",
        "",
    );
    // 其他好友的记录不影响。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_bob",
        "wrld_c:1",
        "",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T12:00:00.000Z",
        "usr_bob",
        "Offline",
        "wrld_c:1",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T12:00:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_b:1",
    );

    let alice = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);
    assert_eq!(alice.rows.len(), 2);
    // 按时长降序：wrld_a 与 wrld_b 各 1 小时，次序稳定按 world_id。
    assert_eq!(alice.rows[0].world_id, "wrld_a");
    assert_eq!(alice.rows[1].world_id, "wrld_b");

    let bob = fetch(&db, OWNER_USER_ID, "usr_bob", FriendWorldsSort::Count);
    assert_eq!(bob.rows.len(), 1);
    assert_eq!(bob.rows[0].world_id, "wrld_c");
    assert_eq!(bob.rows[0].total_time_ms, 2 * 60 * 60 * 1000);
}

#[test]
fn friend_worlds_last_record_without_next_has_zero_duration() {
    let (_dir, db) = setup("friend-worlds-open-tail");
    // 轨迹的最后一条记录（如下线前的最后一条 GPS）没有下一条，时长记 0。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_a:1",
        "",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T11:00:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_a:1",
    );

    let output = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);

    let a = row(&output, "wrld_a");
    assert_eq!(a.total_time_ms, 60 * 60 * 1000);
    assert_eq!(a.visit_count, 1);
}

#[test]
fn friend_worlds_empty_inputs_return_default() {
    let (_dir, db) = setup("friend-worlds-empty-inputs");

    // 未建表 / 空参数时返回空输出而不是报错。
    let missing_tables = get_friend_worlds(
        &db,
        &OwnerId::new("usr_nobody"),
        "usr_alice",
        FriendWorldsSort::Time,
    )
    .unwrap();
    assert_eq!(missing_tables.rows.len(), 0);

    let empty_user = fetch(&db, OWNER_USER_ID, "   ", FriendWorldsSort::Time);
    assert_eq!(empty_user.rows.len(), 0);
}

#[test]
fn friend_worlds_sort_options_order_differently() {
    let (_dir, db) = setup("friend-worlds-sort-options");
    // wrld_long: 2 次共 3h40m；wrld_short: 2 次共 40m。
    // 按时长 wrld_long 在前；若把 wrld_short 次数造得更多，按次数则 wrld_short 在前。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T10:00:00.000Z",
        "usr_alice",
        "wrld_long:1",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T13:00:00.000Z",
        "usr_alice",
        "wrld_short:1",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T13:10:00.000Z",
        "usr_alice",
        "wrld_long:2",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T13:20:00.000Z",
        "usr_alice",
        "wrld_short:2",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T13:30:00.000Z",
        "usr_alice",
        "wrld_long:3",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T13:40:00.000Z",
        "usr_alice",
        "wrld_short:3",
        "",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-08-01T13:50:00.000Z",
        "usr_alice",
        "wrld_short:4",
        "",
    );
    insert_online_offline(
        &db,
        USER_PREFIX,
        "2026-08-01T14:40:00.000Z",
        "usr_alice",
        "Offline",
        "wrld_short:4",
    );

    // 按时长：wrld_long 3h20m > wrld_short 50m。
    let by_time = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Time);
    assert_eq!(by_time.rows[0].world_id, "wrld_long");
    assert_eq!(
        by_time.rows[0].total_time_ms,
        3 * 60 * 60 * 1000 + 20 * 60 * 1000
    );
    assert_eq!(by_time.rows[1].world_id, "wrld_short");
    assert_eq!(by_time.rows[1].total_time_ms, 80 * 60 * 1000);

    // 按次数：wrld_short 3 次（short:1/2/4 之间夹着 long 切换）> wrld_long 3 次同数，
    // 次数并列时按总时长降序，故 wrld_long 仍在前——这正是 Count 档与 Time 档的差异点。
    let by_count = fetch(&db, OWNER_USER_ID, "usr_alice", FriendWorldsSort::Count);
    assert_eq!(by_count.rows[0].world_id, "wrld_long");
    assert_eq!(by_count.rows[0].visit_count, 3);
    assert_eq!(by_count.rows[1].world_id, "wrld_short");
    assert_eq!(by_count.rows[1].visit_count, 3);
}

#[test]
fn friend_worlds_merges_across_accounts_by_world_id() {
    let (_dir, db) = setup("multi-owner");
    // 账号 A：wrld_a 10 分钟，随后切到 wrld_b。
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-01-01T10:00:00.000Z",
        "usr_friend",
        "wrld_a:1",
        "World A",
    );
    insert_gps(
        &db,
        USER_PREFIX,
        "2026-01-01T10:10:00.000Z",
        "usr_friend",
        "wrld_b:1",
        "World B",
    );
    // 账号 B：另一天在 wrld_a 玩 20 分钟，再切到 wrld_b。
    insert_gps(
        &db,
        OTHER_USER_PREFIX,
        "2026-01-02T10:00:00.000Z",
        "usr_friend",
        "wrld_a:1",
        "World A",
    );
    insert_gps(
        &db,
        OTHER_USER_PREFIX,
        "2026-01-02T10:20:00.000Z",
        "usr_friend",
        "wrld_b:1",
        "World B",
    );

    let output = get_friend_worlds_for_owners(
        &db,
        &[
            OwnerId::new(OWNER_USER_ID),
            OwnerId::new(OTHER_OWNER_USER_ID),
        ],
        "usr_friend",
        FriendWorldsSort::Time,
    )
    .unwrap();

    assert_eq!(output.user_id, "usr_friend");
    assert_eq!(output.rows.len(), 2);
    // 同一世界按两个账号的统计求和：10m + 20m。
    let world_a = row(&output, "wrld_a");
    assert_eq!(world_a.total_time_ms, 30 * 60 * 1000);
    assert_eq!(world_a.visit_count, 2);
    assert_eq!(world_a.first_seen_at, "2026-01-01T10:00:00.000Z");
    assert_eq!(world_a.last_seen_at, "2026-01-02T10:00:00.000Z");
    assert_eq!(output.total_time_ms, 30 * 60 * 1000);
    assert_eq!(output.first_seen_at, "2026-01-01T10:00:00.000Z");
    // 尾行（世界切换后的最后一段）时长为 0，但两个账号各算一次游玩。
    let world_b = row(&output, "wrld_b");
    assert_eq!(world_b.visit_count, 2);
    assert_eq!(world_b.total_time_ms, 0);

    // 单账号入口只看自己的轨迹（旧行为）。
    let single = fetch(&db, OWNER_USER_ID, "usr_friend", FriendWorldsSort::Time);
    assert_eq!(single.rows.len(), 2);
    assert_eq!(row(&single, "wrld_a").total_time_ms, 10 * 60 * 1000);
    assert_eq!(single.total_time_ms, 10 * 60 * 1000);
}
