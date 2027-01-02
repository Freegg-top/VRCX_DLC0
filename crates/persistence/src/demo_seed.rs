//! 示例账号的本地数据种子。
//!
//! 数据全部是虚构的，时间以「当前时间」为基准生成（最近一条在几分钟前，
//! 往前分布到 5 天前）。写入是幂等的：最近一条记录仍在 24 小时内且关键表
//! 完整时直接跳过；过期或缺失时先清理示例账号前缀下的旧行，再整体重写。

use serde_json::{json, Value};
use vrcx_0_core::demo_account::{
    demo_friend_group_indices, demo_friend_location, demo_friend_status, DEMO_ACCOUNT_DISPLAY_NAME,
    DEMO_ACCOUNT_USER_ID, DEMO_AUTHOR_USER_ID, DEMO_AVATARS, DEMO_FRIENDS, DEMO_GROUPS,
    DEMO_STRANGER_DISPLAY_NAME, DEMO_STRANGER_USER_ID, DEMO_WATCHED_USERS, DEMO_WORLDS,
};

use crate::activity::activity_iso_from_ms;
use crate::common::{row_string, ParamsBuilder};
use crate::database::schema::{ensure_global_store_tables, ensure_user_store_tables};
use crate::database::{DatabaseService, DatabaseWriteTransaction};
use crate::game_log::ensure_game_log_tables;
use crate::ownership::{owner_id_get, owner_id_get_or_insert, OwnerId, OwnerRowId};
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;

const MINUTE_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * MINUTE_MS;
const DAY_MS: i64 = 24 * HOUR_MS;
const DEMO_SEED_FRESH_WINDOW_MS: i64 = DAY_MS;

const VISIT_DURATION_MINUTES: [i64; 10] = [90, 60, 150, 45, 120, 80, 100, 75, 130, 60];
const VISIT_END_MINUTES_AGO: [i64; 10] = [45, 240, 780, 1400, 2000, 2900, 3800, 4600, 5600, 6500];

/// 确保示例账号的本地演示数据存在且不过期；返回是否发生了重写。
pub fn ensure_demo_seed(db: &DatabaseService) -> Result<bool, Error> {
    ensure_demo_seed_at(db, chrono::Utc::now().timestamp_millis())
}

/// 以指定的「当前时间」确保示例数据存在（供测试与离线工具使用）。
pub fn ensure_demo_seed_at(db: &DatabaseService, now_ms: i64) -> Result<bool, Error> {
    let user_prefix = normalize_user_table_prefix(DEMO_ACCOUNT_USER_ID)?;
    ensure_user_store_tables(db, &user_prefix)?;
    ensure_realtime_tables(db, &user_prefix)?;
    ensure_game_log_tables(db)?;
    ensure_global_store_tables(db)?;

    if !demo_seed_needs_rewrite(db, &user_prefix, now_ms)? {
        return Ok(false);
    }

    let owner_row_id = owner_id_get_or_insert(db, &OwnerId::new(DEMO_ACCOUNT_USER_ID))?;
    db.write_transaction(|tx| {
        clear_demo_rows(tx, &user_prefix, owner_row_id)?;
        seed_demo_rows(tx, &user_prefix, owner_row_id, now_ms)?;
        Ok(())
    })?;
    Ok(true)
}

fn demo_seed_needs_rewrite(
    db: &DatabaseService,
    user_prefix: &str,
    now_ms: i64,
) -> Result<bool, Error> {
    if owner_id_get(db, &OwnerId::new(DEMO_ACCOUNT_USER_ID))?.is_none() {
        return Ok(true);
    }
    let expected_counts = [
        ("friend_log_current", 12i64),
        ("watched_users", 3),
        ("friend_group_snapshot", 12),
        ("notifications_v2", 4),
        ("app_notification_log", 2),
        ("activity_sessions_v2", 10),
    ];
    for (suffix, expected) in expected_counts {
        let actual = scalar_i64(db, &format!("SELECT COUNT(*) FROM {user_prefix}_{suffix}"))?;
        if actual != expected {
            return Ok(true);
        }
    }
    let world_count = scalar_i64(
        db,
        "SELECT COUNT(*) FROM cache_world WHERE id LIKE 'wrld_demo_world_%'",
    )?;
    let avatar_count = scalar_i64(
        db,
        "SELECT COUNT(*) FROM cache_avatar WHERE id LIKE 'avtr_demo_avatar_%'",
    )?;
    if world_count != DEMO_WORLDS.len() as i64 || avatar_count != DEMO_AVATARS.len() as i64 {
        return Ok(true);
    }
    let latest = latest_demo_timestamp(db, user_prefix)?;
    let Some(latest_ms) = latest
        .as_deref()
        .and_then(crate::activity::parse_activity_time_ms)
    else {
        return Ok(true);
    };
    let age = now_ms.saturating_sub(latest_ms);
    Ok(age > DEMO_SEED_FRESH_WINDOW_MS || latest_ms > now_ms + 5 * MINUTE_MS)
}

fn scalar_i64(db: &DatabaseService, sql: &str) -> Result<i64, Error> {
    Ok(db
        .execute(sql, &Default::default())?
        .first()
        .and_then(|row| row.first())
        .and_then(Value::as_i64)
        .unwrap_or(0))
}

fn latest_demo_timestamp(db: &DatabaseService, user_prefix: &str) -> Result<Option<String>, Error> {
    let sql = format!(
        "SELECT MAX(created_at) FROM (
             SELECT MAX(created_at) AS created_at FROM {user_prefix}_feed_gps
             UNION ALL
             SELECT MAX(created_at) AS created_at FROM {user_prefix}_feed_online_offline
             UNION ALL
             SELECT MAX(created_at) AS created_at FROM {user_prefix}_friend_log_history
             UNION ALL
             SELECT MAX(created_at) AS created_at FROM {user_prefix}_notifications_v2
         )"
    );
    Ok(db
        .execute(&sql, &Default::default())?
        .first()
        .map(|row| row_string(row, 0))
        .filter(|value| !value.trim().is_empty()))
}

fn clear_demo_rows(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    owner_row_id: OwnerRowId,
) -> Result<(), Error> {
    for suffix in [
        "friend_log_current",
        "friend_log_history",
        "feed_online_offline",
        "feed_gps",
        "feed_status",
        "feed_bio",
        "feed_avatar",
        "feed_group",
        "feed_mutual",
        "notifications",
        "notifications_v2",
        "app_notification_log",
        "watched_users",
        "friend_group_snapshot",
        "friend_presence_state",
        "activity_sessions_v2",
        "activity_sync_state_v2",
        "activity_bucket_cache_v2",
        "activity_page_cache",
    ] {
        tx.execute_non_query(
            &format!("DELETE FROM {user_prefix}_{suffix}"),
            &Default::default(),
        )?;
    }
    let owner_params = ParamsBuilder::new().set("owner_id", owner_row_id).build();
    for table in ["gamelog_location", "gamelog_join_leave"] {
        tx.execute_non_query(
            &format!("DELETE FROM {table} WHERE owner_id = @owner_id"),
            &owner_params,
        )?;
    }
    for world in DEMO_WORLDS {
        tx.execute_non_query(
            "DELETE FROM cache_world WHERE id = @id",
            &ParamsBuilder::new().set("id", world.id).build(),
        )?;
    }
    for avatar in DEMO_AVATARS {
        tx.execute_non_query(
            "DELETE FROM cache_avatar WHERE id = @id",
            &ParamsBuilder::new().set("id", avatar.id).build(),
        )?;
    }
    Ok(())
}

fn seed_demo_rows(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    owner_row_id: OwnerRowId,
    now_ms: i64,
) -> Result<(), Error> {
    seed_friend_roster(tx, user_prefix, now_ms)?;
    seed_feed(tx, user_prefix, now_ms)?;
    seed_notifications(tx, user_prefix, now_ms)?;
    seed_watched_and_groups(tx, user_prefix, now_ms)?;
    seed_world_and_avatar_cache(tx, now_ms)?;
    seed_activity(tx, user_prefix, owner_row_id, now_ms)?;
    Ok(())
}

fn iso(ms: i64) -> String {
    activity_iso_from_ms(ms)
}

fn seed_friend_roster(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    now_ms: i64,
) -> Result<(), Error> {
    for (index, friend) in DEMO_FRIENDS.iter().enumerate() {
        let profile_json = json!({
            "status": demo_friend_status(friend),
            "statusDescription": friend.status_description
        })
        .to_string();
        tx.execute_non_query(
            &format!(
                "INSERT OR REPLACE INTO {user_prefix}_friend_log_current
                    (user_id, display_name, trust_level, friend_number, avatar_url, profile_json)
                 VALUES (@user_id, @display_name, @trust_level, @friend_number, @avatar_url, @profile_json)"
            ),
            &ParamsBuilder::new()
                .set("user_id", friend.user_id)
                .set("display_name", friend.display_name)
                .set("trust_level", friend.trust_level)
                .set("friend_number", (index + 1) as i64)
                .set("avatar_url", "")
                .set("profile_json", profile_json)
                .build(),
        )?;

        let friend_created_at = now_ms - 4 * DAY_MS + (index as i64) * 6 * HOUR_MS;
        insert_friend_log_history(
            tx,
            user_prefix,
            friend_created_at,
            "Friend",
            friend.user_id,
            friend.display_name,
            "",
            friend.trust_level,
            "",
            (index + 1) as i64,
        )?;

        tx.execute_non_query(
            &format!(
                "INSERT OR REPLACE INTO {user_prefix}_friend_presence_state
                    (user_id, state, location, platform, updated_at)
                 VALUES (@user_id, @state, @location, @platform, @updated_at)"
            ),
            &ParamsBuilder::new()
                .set("user_id", friend.user_id)
                .set("state", if friend.online { "online" } else { "offline" })
                .set(
                    "location",
                    if friend.online {
                        demo_friend_location(friend)
                    } else {
                        String::new()
                    },
                )
                .set(
                    "platform",
                    if friend.online {
                        "standalonewindows"
                    } else {
                        ""
                    },
                )
                .set("updated_at", iso(now_ms - (index as i64) * MINUTE_MS))
                .build(),
        )?;
    }

    for (index, previous_name) in [(4usize, "示例旧昵称 · 结衣"), (9usize, "示例旧昵称 · 真昼")]
    {
        let friend = &DEMO_FRIENDS[index];
        insert_friend_log_history(
            tx,
            user_prefix,
            now_ms - (10 + index as i64 * 2) * HOUR_MS,
            "DisplayName",
            friend.user_id,
            friend.display_name,
            previous_name,
            friend.trust_level,
            "",
            (index + 1) as i64,
        )?;
    }
    for (index, previous_trust) in [(0usize, "Known User"), (6usize, "Known User")] {
        let friend = &DEMO_FRIENDS[index];
        insert_friend_log_history(
            tx,
            user_prefix,
            now_ms - (20 + index as i64) * HOUR_MS,
            "TrustLevel",
            friend.user_id,
            friend.display_name,
            "",
            friend.trust_level,
            previous_trust,
            (index + 1) as i64,
        )?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_friend_log_history(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    created_ms: i64,
    entry_type: &str,
    user_id: &str,
    display_name: &str,
    previous_display_name: &str,
    trust_level: &str,
    previous_trust_level: &str,
    friend_number: i64,
) -> Result<(), Error> {
    tx.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_friend_log_history
                (created_at, type, user_id, display_name, previous_display_name, trust_level, previous_trust_level, friend_number)
             VALUES (@created_at, @type, @user_id, @display_name, @previous_display_name, @trust_level, @previous_trust_level, @friend_number)"
        ),
        &ParamsBuilder::new()
            .set("created_at", iso(created_ms))
            .set("type", entry_type)
            .set("user_id", user_id)
            .set("display_name", display_name)
            .set("previous_display_name", previous_display_name)
            .set("trust_level", trust_level)
            .set("previous_trust_level", previous_trust_level)
            .set("friend_number", friend_number)
            .build(),
    )?;
    Ok(())
}

fn seed_feed(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    now_ms: i64,
) -> Result<(), Error> {
    // 上下线记录（约 41 行：在线好友 5 条事件，离线好友 2 或 4 条事件）。
    for (index, friend) in DEMO_FRIENDS.iter().enumerate() {
        let world_a = &DEMO_WORLDS[index % DEMO_WORLDS.len()];
        let world_b = &DEMO_WORLDS[(index + 2) % DEMO_WORLDS.len()];
        let location_a = format!("{}:{}", world_a.id, 10000 + index as i64 * 10);
        let location_b = format!("{}:{}", world_b.id, 10001 + index as i64 * 10);
        if friend.online {
            let base = now_ms - 4 * DAY_MS + index as i64 * HOUR_MS + 2 * HOUR_MS;
            insert_online_offline(
                tx,
                user_prefix,
                base,
                friend,
                "Online",
                &location_a,
                world_a.name,
            )?;
            insert_online_offline(
                tx,
                user_prefix,
                base + 2 * HOUR_MS,
                friend,
                "Offline",
                "offline",
                "",
            )?;
            insert_online_offline(
                tx,
                user_prefix,
                base + 7 * HOUR_MS,
                friend,
                "Online",
                &location_b,
                world_b.name,
            )?;
            insert_online_offline(
                tx,
                user_prefix,
                base + 10 * HOUR_MS,
                friend,
                "Offline",
                "offline",
                "",
            )?;
            let current_world = &DEMO_WORLDS[friend.world_index];
            insert_online_offline(
                tx,
                user_prefix,
                now_ms - (2 + index as i64) * MINUTE_MS,
                friend,
                "Online",
                &demo_friend_location(friend),
                current_world.name,
            )?;
        } else if index < DEMO_FRIENDS.len() - 1 {
            let base = now_ms - DAY_MS - index as i64 * HOUR_MS;
            insert_online_offline(
                tx,
                user_prefix,
                base,
                friend,
                "Online",
                &location_a,
                world_a.name,
            )?;
            insert_online_offline(
                tx,
                user_prefix,
                base + 4 * HOUR_MS,
                friend,
                "Offline",
                "offline",
                "",
            )?;
        } else {
            let base = now_ms - 3 * DAY_MS;
            insert_online_offline(
                tx,
                user_prefix,
                base,
                friend,
                "Online",
                &location_a,
                world_a.name,
            )?;
            insert_online_offline(
                tx,
                user_prefix,
                base + 2 * HOUR_MS,
                friend,
                "Offline",
                "offline",
                "",
            )?;
            insert_online_offline(
                tx,
                user_prefix,
                base + DAY_MS,
                friend,
                "Online",
                &location_b,
                world_b.name,
            )?;
            insert_online_offline(
                tx,
                user_prefix,
                base + DAY_MS + 2 * HOUR_MS,
                friend,
                "Offline",
                "offline",
                "",
            )?;
        }
    }

    // GPS 记录（12 位好友 × 5 条 = 60 行）。
    for (index, friend) in DEMO_FRIENDS.iter().enumerate() {
        for k in 0..5i64 {
            let (created_ms, world, location) = if friend.online && k == 4 {
                (
                    now_ms - (4 + index as i64 * 2) * MINUTE_MS,
                    &DEMO_WORLDS[friend.world_index],
                    demo_friend_location(friend),
                )
            } else {
                (
                    now_ms - 4 * DAY_MS + index as i64 * 2 * HOUR_MS + k * 14 * HOUR_MS,
                    &DEMO_WORLDS[(index + k as usize) % DEMO_WORLDS.len()],
                    format!(
                        "{}:{}",
                        DEMO_WORLDS[(index + k as usize) % DEMO_WORLDS.len()].id,
                        10000 + index as i64 * 10 + k
                    ),
                )
            };
            let previous_location = if k == 0 {
                "offline".to_string()
            } else {
                format!(
                    "{}:{}",
                    DEMO_WORLDS[(index + k as usize - 1) % DEMO_WORLDS.len()].id,
                    10000 + index as i64 * 10 + k - 1
                )
            };
            tx.execute_non_query(
                &format!(
                    "INSERT INTO {user_prefix}_feed_gps
                        (created_at, user_id, display_name, location, world_name, previous_location, time, group_name)
                     VALUES (@created_at, @user_id, @display_name, @location, @world_name, @previous_location, @time, @group_name)"
                ),
                &ParamsBuilder::new()
                    .set("created_at", iso(created_ms))
                    .set("user_id", friend.user_id)
                    .set("display_name", friend.display_name)
                    .set("location", location)
                    .set("world_name", world.name)
                    .set("previous_location", previous_location)
                    .set("time", 1_500_000 + k * 300_000)
                    .set("group_name", "")
                    .build(),
            )?;
        }
    }

    // 状态变更（10 行）。
    for (index, friend) in DEMO_FRIENDS.iter().enumerate().take(10) {
        let created_ms = if index == 0 {
            now_ms - 7 * MINUTE_MS
        } else {
            now_ms - (index as i64 * 8 + 20) * HOUR_MS
        };
        tx.execute_non_query(
            &format!(
                "INSERT INTO {user_prefix}_feed_status
                    (created_at, user_id, display_name, status, status_description, previous_status, previous_status_description)
                 VALUES (@created_at, @user_id, @display_name, @status, @status_description, @previous_status, @previous_status_description)"
            ),
            &ParamsBuilder::new()
                .set("created_at", iso(created_ms))
                .set("user_id", friend.user_id)
                .set("display_name", friend.display_name)
                .set("status", demo_friend_status(friend))
                .set("status_description", friend.status_description)
                .set("previous_status", if friend.online { "join me" } else { "active" })
                .set("previous_status_description", "之前的示例签名。")
                .build(),
        )?;
    }

    // 个人简介变更（8 行）。
    for (index, friend) in DEMO_FRIENDS.iter().enumerate().take(8) {
        tx.execute_non_query(
            &format!(
                "INSERT INTO {user_prefix}_feed_bio
                    (created_at, user_id, display_name, bio, previous_bio)
                 VALUES (@created_at, @user_id, @display_name, @bio, @previous_bio)"
            ),
            &ParamsBuilder::new()
                .set(
                    "created_at",
                    iso(now_ms - (index as i64 * 10 + 3) * HOUR_MS),
                )
                .set("user_id", friend.user_id)
                .set("display_name", friend.display_name)
                .set("bio", friend.bio)
                .set("previous_bio", "旧的示例简介。")
                .build(),
        )?;
    }

    // 换模动态（12 行）。
    for (index, friend) in DEMO_FRIENDS.iter().enumerate() {
        let avatar = &DEMO_AVATARS[index % DEMO_AVATARS.len()];
        let owner_id = if index % 3 == 0 {
            friend.user_id
        } else {
            DEMO_AUTHOR_USER_ID
        };
        tx.execute_non_query(
            &format!(
                "INSERT INTO {user_prefix}_feed_avatar
                    (created_at, user_id, display_name, owner_id, avatar_name, current_avatar_image_url, current_avatar_thumbnail_image_url, previous_current_avatar_image_url, previous_current_avatar_thumbnail_image_url)
                 VALUES (@created_at, @user_id, @display_name, @owner_id, @avatar_name, '', '', '', '')"
            ),
            &ParamsBuilder::new()
                .set("created_at", iso(now_ms - (index as i64 * 6 + 4) * HOUR_MS))
                .set("user_id", friend.user_id)
                .set("display_name", friend.display_name)
                .set("owner_id", owner_id)
                .set("avatar_name", avatar.name)
                .build(),
        )?;
    }

    // 群组成员变化（3 行）。
    for (offset, (friend_index, group_index)) in
        [(7usize, 0usize), (9, 1), (11, 2)].into_iter().enumerate()
    {
        let friend = &DEMO_FRIENDS[friend_index];
        let group = &DEMO_GROUPS[group_index];
        tx.execute_non_query(
            &format!(
                "INSERT INTO {user_prefix}_feed_group
                    (created_at, user_id, display_name, group_id, group_name, change_type)
                 VALUES (@created_at, @user_id, @display_name, @group_id, @group_name, @change_type)"
            ),
            &ParamsBuilder::new()
                .set("created_at", iso(now_ms - (offset as i64 + 1) * DAY_MS - 3 * HOUR_MS))
                .set("user_id", friend.user_id)
                .set("display_name", friend.display_name)
                .set("group_id", group.id)
                .set("group_name", group.name)
                .set("change_type", "joined")
                .build(),
        )?;
    }

    // 共同好友事件（2 行）。
    let watched = &DEMO_WATCHED_USERS[0];
    let friend_a = &DEMO_FRIENDS[2];
    tx.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_feed_mutual
                (created_at, user_id, display_name, friend_id, friend_display_name, type)
             VALUES (@created_at, @user_id, @display_name, @friend_id, @friend_display_name, 'MutualFriend')"
        ),
        &ParamsBuilder::new()
            .set("created_at", iso(now_ms - 2 * DAY_MS - 5 * HOUR_MS))
            .set("user_id", watched.user_id)
            .set("display_name", watched.display_name)
            .set("friend_id", friend_a.user_id)
            .set("friend_display_name", friend_a.display_name)
            .build(),
    )?;
    let friend_b = &DEMO_FRIENDS[3];
    tx.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_feed_mutual
                (created_at, user_id, display_name, friend_id, friend_display_name, type)
             VALUES (@created_at, @user_id, @display_name, @friend_id, @friend_display_name, 'MutualFriendshipStart')"
        ),
        &ParamsBuilder::new()
            .set("created_at", iso(now_ms - DAY_MS - 7 * HOUR_MS))
            .set("user_id", friend_a.user_id)
            .set("display_name", friend_a.display_name)
            .set("friend_id", friend_b.user_id)
            .set("friend_display_name", friend_b.display_name)
            .build(),
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_online_offline(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    created_ms: i64,
    friend: &vrcx_0_core::demo_account::DemoFriend,
    entry_type: &str,
    location: &str,
    world_name: &str,
) -> Result<(), Error> {
    tx.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_feed_online_offline
                (created_at, user_id, display_name, type, location, world_name, time, group_name)
             VALUES (@created_at, @user_id, @display_name, @type, @location, @world_name, 0, '')"
        ),
        &ParamsBuilder::new()
            .set("created_at", iso(created_ms))
            .set("user_id", friend.user_id)
            .set("display_name", friend.display_name)
            .set("type", entry_type)
            .set("location", location)
            .set("world_name", world_name)
            .build(),
    )?;
    Ok(())
}

fn seed_notifications(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    now_ms: i64,
) -> Result<(), Error> {
    let timestamps = [
        (
            now_ms - 12 * MINUTE_MS,
            "friendRequest",
            "ndemo_friend_request_01",
            "usr_demo_stranger_01",
            "demo_stranger_01",
            0i64,
        ),
        (
            now_ms - 2 * HOUR_MS,
            "invite",
            "ndemo_invite_01",
            DEMO_FRIENDS[1].user_id,
            DEMO_FRIENDS[1].username,
            0,
        ),
        (
            now_ms - 5 * HOUR_MS,
            "requestInvite",
            "ndemo_request_invite_01",
            DEMO_FRIENDS[2].user_id,
            DEMO_FRIENDS[2].username,
            1,
        ),
        (
            now_ms - 30 * HOUR_MS,
            "groupChange",
            "ndemo_group_change_01",
            DEMO_GROUPS[2].id,
            "demo_group_03",
            1,
        ),
    ];
    for (index, (created_ms, notification_type, id, sender_id, sender_username, seen)) in
        timestamps.iter().enumerate()
    {
        let (link, link_text, message, title, data, details) = match index {
            0 => (
                "user:usr_demo_stranger_01",
                "查看资料",
                "示例访客 · 海鸥 请求添加你为好友",
                "好友请求",
                json!({}),
                json!({
                    "senderDisplayName": DEMO_STRANGER_DISPLAY_NAME,
                    "requestMessage": "你好，可以交个朋友吗？",
                    "senderUserId": DEMO_STRANGER_USER_ID
                }),
            ),
            1 => (
                "world:wrld_demo_world_05",
                "查看世界",
                "示例好友 · 时雨 邀请你加入 示例世界 · 图书馆",
                "邀请",
                json!({}),
                json!({
                    "worldId": DEMO_WORLDS[4].id,
                    "worldName": DEMO_WORLDS[4].name,
                    "inviteMessage": "一起来看书吧。",
                    "senderDisplayName": DEMO_FRIENDS[1].display_name,
                    "senderUserId": DEMO_FRIENDS[1].user_id
                }),
            ),
            2 => (
                "world:wrld_demo_world_02",
                "查看世界",
                "示例好友 · 澪 请求加入你的房间",
                "实例邀请",
                json!({}),
                json!({
                    "worldId": DEMO_WORLDS[1].id,
                    "worldName": DEMO_WORLDS[1].name,
                    "requestMessage": "可以一起逛吗？",
                    "senderDisplayName": DEMO_FRIENDS[2].display_name,
                    "senderUserId": DEMO_FRIENDS[2].user_id
                }),
            ),
            _ => (
                "group:grp_demo_group_03",
                "查看群组",
                "示例好友 · 铃 加入了示例群组 · 周末电影会",
                "群组变化",
                json!({
                    "groupId": DEMO_GROUPS[2].id,
                    "groupName": DEMO_GROUPS[2].name,
                    "changeType": "joined"
                }),
                json!({}),
            ),
        };
        tx.execute_non_query(
            &format!(
                "INSERT OR REPLACE INTO {user_prefix}_notifications_v2
                    (id, created_at, updated_at, expires_at, type, link, link_text, message, title, image_url, seen, sender_user_id, sender_username, data, responses, details)
                 VALUES (@id, @created_at, @updated_at, '', @type, @link, @link_text, @message, @title, '', @seen, @sender_user_id, @sender_username, @data, '[]', @details)"
            ),
            &ParamsBuilder::new()
                .set("id", *id)
                .set("created_at", iso(*created_ms))
                .set("updated_at", iso(*created_ms))
                .set("type", *notification_type)
                .set("link", link)
                .set("link_text", link_text)
                .set("message", message)
                .set("title", title)
                .set("seen", *seen)
                .set("sender_user_id", *sender_id)
                .set("sender_username", *sender_username)
                .set("data", data.to_string())
                .set("details", details.to_string())
                .build(),
        )?;
    }

    // 2 条应用内通知日志（群组成员身份变化）。
    for (index, group) in DEMO_GROUPS.iter().take(2).enumerate() {
        let created_ms = now_ms - (index as i64 + 3) * DAY_MS;
        let params = json!({
            "roles": "示例成员",
            "groupName": group.name
        })
        .to_string();
        tx.execute_non_query(
            &format!(
                "INSERT OR REPLACE INTO {user_prefix}_app_notification_log
                    (id, created_at, type, subject_id, subject_name, image_url, message_key, message_params)
                 VALUES (@id, @created_at, 'groupChange', @subject_id, @subject_name, '', 'notifications.group_member_roles', @message_params)"
            ),
            &ParamsBuilder::new()
                .set("id", format!("appdemo_group_change_{}", index + 1))
                .set("created_at", iso(created_ms))
                .set("subject_id", group.id)
                .set("subject_name", group.name)
                .set("message_params", params)
                .build(),
        )?;
    }
    Ok(())
}

fn seed_watched_and_groups(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    now_ms: i64,
) -> Result<(), Error> {
    for (index, watched) in DEMO_WATCHED_USERS.iter().enumerate() {
        tx.execute_non_query(
            &format!(
                "INSERT OR REPLACE INTO {user_prefix}_watched_users
                    (user_id, display_name, added_at)
                 VALUES (@user_id, @display_name, @added_at)"
            ),
            &ParamsBuilder::new()
                .set("user_id", watched.user_id)
                .set("display_name", watched.display_name)
                .set("added_at", iso(now_ms - (3 + index as i64) * DAY_MS))
                .build(),
        )?;
    }

    for (index, _) in DEMO_FRIENDS.iter().enumerate() {
        let friend = &DEMO_FRIENDS[index];
        let groups: Vec<Value> = demo_friend_group_indices(index)
            .iter()
            .filter_map(|group_index| DEMO_GROUPS.get(*group_index))
            .map(|group| json!({ "id": group.id, "name": group.name }))
            .collect();
        let groups_json = serde_json::to_string(&groups)?;
        tx.execute_non_query(
            &format!(
                "INSERT OR REPLACE INTO {user_prefix}_friend_group_snapshot
                    (user_id, group_ids, updated_at)
                 VALUES (@user_id, @group_ids, @updated_at)"
            ),
            &ParamsBuilder::new()
                .set("user_id", friend.user_id)
                .set("group_ids", groups_json)
                .set("updated_at", iso(now_ms - index as i64 * HOUR_MS))
                .build(),
        )?;
    }
    Ok(())
}

fn seed_world_and_avatar_cache(
    tx: &mut DatabaseWriteTransaction<'_>,
    now_ms: i64,
) -> Result<(), Error> {
    for world in DEMO_WORLDS {
        tx.execute_non_query(
            "INSERT OR REPLACE INTO cache_world
                (id, added_at, author_id, author_name, created_at, description, image_url, name, release_status, thumbnail_image_url, updated_at, version)
             VALUES (@id, @added_at, @author_id, @author_name, @created_at, @description, '', @name, 'public', '', @updated_at, 1)",
            &ParamsBuilder::new()
                .set("id", world.id)
                .set("added_at", iso(now_ms - 5 * DAY_MS))
                .set("author_id", world.author_id)
                .set("author_name", world.author_name)
                .set("created_at", "2025-01-01T00:00:00.000Z")
                .set("description", world.description)
                .set("name", world.name)
                .set("updated_at", iso(now_ms - DAY_MS))
                .build(),
        )?;
    }
    for avatar in DEMO_AVATARS {
        tx.execute_non_query(
            "INSERT OR REPLACE INTO cache_avatar
                (id, added_at, author_id, author_name, created_at, description, image_url, name, release_status, thumbnail_image_url, updated_at, version)
             VALUES (@id, @added_at, @author_id, @author_name, @created_at, @description, '', @name, 'public', '', @updated_at, 1)",
            &ParamsBuilder::new()
                .set("id", avatar.id)
                .set("added_at", iso(now_ms - 5 * DAY_MS))
                .set("author_id", avatar.author_id)
                .set("author_name", avatar.author_name)
                .set("created_at", "2025-01-01T00:00:00.000Z")
                .set("description", avatar.description)
                .set("name", avatar.name)
                .set("updated_at", iso(now_ms - DAY_MS))
                .build(),
        )?;
    }
    Ok(())
}

fn seed_activity(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    owner_row_id: OwnerRowId,
    now_ms: i64,
) -> Result<(), Error> {
    for visit in 0..VISIT_DURATION_MINUTES.len() {
        let duration_ms = VISIT_DURATION_MINUTES[visit] * MINUTE_MS;
        let end_ms = now_ms - VISIT_END_MINUTES_AGO[visit] * MINUTE_MS;
        let start_ms = end_ms - duration_ms;
        let world = &DEMO_WORLDS[visit % DEMO_WORLDS.len()];
        let location = format!("{}:{}", world.id, 20000 + visit);
        tx.execute_non_query(
            "INSERT OR IGNORE INTO gamelog_location
                (created_at, location, world_id, world_name, time, group_name, owner_id)
             VALUES (@created_at, @location, @world_id, @world_name, @time, '', @owner_id)",
            &ParamsBuilder::new()
                .set("created_at", iso(start_ms))
                .set("location", location.clone())
                .set("world_id", world.id)
                .set("world_name", world.name)
                .set("time", duration_ms)
                .set("owner_id", owner_row_id)
                .build(),
        )?;
        tx.execute_non_query(
            "INSERT OR IGNORE INTO gamelog_join_leave
                (created_at, type, display_name, location, user_id, time, owner_id)
             VALUES (@created_at, 'OnPlayerLeft', @display_name, @location, @user_id, @time, @owner_id)",
            &ParamsBuilder::new()
                .set("created_at", iso(end_ms))
                .set("display_name", DEMO_ACCOUNT_DISPLAY_NAME)
                .set("location", location.clone())
                .set("user_id", DEMO_ACCOUNT_USER_ID)
                .set("time", duration_ms)
                .set("owner_id", owner_row_id)
                .build(),
        )?;
        for (offset, friend_index) in [
            (0usize, visit % DEMO_FRIENDS.len()),
            (1, (visit + 4) % DEMO_FRIENDS.len()),
        ] {
            let friend = &DEMO_FRIENDS[friend_index];
            let companion_share_ms =
                (duration_ms - (10 + offset as i64 * 10) * MINUTE_MS).max(MINUTE_MS);
            let left_ms = end_ms - offset as i64 * 2 * MINUTE_MS;
            tx.execute_non_query(
                "INSERT OR IGNORE INTO gamelog_join_leave
                    (created_at, type, display_name, location, user_id, time, owner_id)
                 VALUES (@created_at, 'OnPlayerLeft', @display_name, @location, @user_id, @time, @owner_id)",
                &ParamsBuilder::new()
                    .set("created_at", iso(left_ms))
                    .set("display_name", friend.display_name)
                    .set("location", location.clone())
                    .set("user_id", friend.user_id)
                    .set("time", companion_share_ms)
                    .set("owner_id", owner_row_id)
                    .build(),
            )?;
        }
        tx.execute_non_query(
            &format!(
                "INSERT OR REPLACE INTO {user_prefix}_activity_sessions_v2
                    (user_id, start_at, end_at, is_open_tail, source_revision)
                 VALUES (@user_id, @start_at, @end_at, 0, @source_revision)"
            ),
            &ParamsBuilder::new()
                .set("user_id", DEMO_ACCOUNT_USER_ID)
                .set("start_at", start_ms)
                .set("end_at", end_ms)
                .set("source_revision", iso(start_ms))
                .build(),
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity_page;
    use crate::friends::{
        friend_log_current_list, friend_log_history_query, FriendLogHistoryQueryInput,
    };
    use crate::notifications::{notification_list_query, NotificationListQueryInput};
    use crate::watched_users::watched_users_list;
    use vrcx_0_core::demo_account::DEMO_AUTHOR_DISPLAY_NAME;

    struct TestDir {
        path: std::path::PathBuf,
    }

    impl TestDir {
        fn new(name: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "vrcx-0-demo-seed-{name}-{}-{nonce}",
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

    fn test_db(name: &str) -> (TestDir, DatabaseService) {
        let dir = TestDir::new(name);
        let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();
        (dir, db)
    }

    const NOW_MS: i64 = 1_780_000_000_000;

    #[test]
    fn seed_is_idempotent_and_writes_all_demo_tables() -> Result<(), Error> {
        let (_dir, db) = test_db("complete");
        assert!(ensure_demo_seed_at(&db, NOW_MS)?);
        assert!(
            !ensure_demo_seed_at(&db, NOW_MS + HOUR_MS)?,
            "fresh seed must not be rewritten"
        );

        let current = friend_log_current_list(&db, DEMO_ACCOUNT_USER_ID.to_string())?;
        assert_eq!(current.len(), 12);
        assert!(current
            .iter()
            .all(|row| row.user_id.starts_with("usr_demo_friend_")));
        assert_eq!(current[0].friend_number, 1);
        assert_eq!(current[0].display_name, "示例好友 · 青叶");

        let history = friend_log_history_query(
            &db,
            FriendLogHistoryQueryInput {
                user_id: DEMO_ACCOUNT_USER_ID.to_string(),
                target_user_id: String::new(),
                types: Vec::new(),
                excluded_types: Vec::new(),
                date_from: String::new(),
                date_to: String::new(),
                cursor: None,
                limit: None,
            },
        )?;
        assert!(history.len() >= 16);
        assert!(history.iter().any(|row| row.r#type == "DisplayName"));
        assert!(history.iter().any(|row| row.r#type == "TrustLevel"));

        let watched = watched_users_list(&db, OwnerId::new(DEMO_ACCOUNT_USER_ID))?;
        assert_eq!(watched.len(), 3);

        let notifications = notification_list_query(
            &db,
            NotificationListQueryInput {
                user_id: DEMO_ACCOUNT_USER_ID.to_string(),
                owner_user_ids: None,
                search: String::new(),
                filters: Vec::new(),
                per_table_limit: 100,
                limit: 100,
                include_unseen: true,
                cursor: None,
            },
        )?;
        assert_eq!(
            notifications.len(),
            6,
            "4 v2 notifications plus 2 app notification log rows"
        );
        assert!(notifications
            .iter()
            .any(|notification| notification.r#type == "friendRequest"));
        assert!(notifications
            .iter()
            .any(|notification| notification.r#type == "groupChange"));

        for world in DEMO_WORLDS {
            let cached = crate::worlds::world_cache_get(&db, world.id.to_string())?;
            assert_eq!(cached.map(|row| row.name).as_deref(), Some(world.name));
        }
        for avatar in DEMO_AVATARS {
            let cached = crate::avatars::avatar_cache_get(&db, avatar.id.to_string())?;
            assert_eq!(cached.map(|row| row.name).as_deref(), Some(avatar.name));
        }

        let spans = activity_page::read_instance_spans(
            &db,
            &OwnerId::new(DEMO_ACCOUNT_USER_ID),
            None,
            NOW_MS + DAY_MS,
        )?;
        assert_eq!(spans.len(), 10);
        assert!(spans
            .iter()
            .all(|span| span.world_id.starts_with("wrld_demo_world_")));

        let counts = [
            ("feed_online_offline", 41i64),
            ("feed_gps", 60),
            ("feed_status", 10),
            ("feed_bio", 8),
            ("feed_avatar", 12),
            ("feed_group", 3),
            ("feed_mutual", 2),
            ("notifications_v2", 4),
            ("app_notification_log", 2),
            ("friend_group_snapshot", 12),
            ("activity_sessions_v2", 10),
        ];
        let prefix = normalize_user_table_prefix(DEMO_ACCOUNT_USER_ID)?;
        for (table, expected) in counts {
            let actual = scalar_i64(&db, &format!("SELECT COUNT(*) FROM {prefix}_{table}"))?;
            assert_eq!(actual, expected, "{table}");
        }
        Ok(())
    }

    #[test]
    fn stale_seed_is_rewritten_without_duplicating_rows() -> Result<(), Error> {
        let (_dir, db) = test_db("stale");
        assert!(ensure_demo_seed_at(&db, NOW_MS)?);
        assert!(ensure_demo_seed_at(&db, NOW_MS + 2 * DAY_MS)?);
        assert!(!ensure_demo_seed_at(&db, NOW_MS + 2 * DAY_MS + HOUR_MS)?);

        let prefix = normalize_user_table_prefix(DEMO_ACCOUNT_USER_ID)?;
        for (table, expected) in [
            ("friend_log_current", 12i64),
            ("friend_log_history", 16),
            ("feed_gps", 60),
            ("feed_online_offline", 41),
            ("notifications_v2", 4),
            ("watched_users", 3),
            ("friend_group_snapshot", 12),
            ("activity_sessions_v2", 10),
        ] {
            let actual = scalar_i64(&db, &format!("SELECT COUNT(*) FROM {prefix}_{table}"))?;
            assert_eq!(actual, expected, "{table}");
        }
        let spans = activity_page::read_instance_spans(
            &db,
            &OwnerId::new(DEMO_ACCOUNT_USER_ID),
            None,
            NOW_MS + 3 * DAY_MS,
        )?;
        assert_eq!(spans.len(), 10);
        Ok(())
    }

    #[test]
    fn cached_demo_entities_carry_fictional_ids_and_descriptions() -> Result<(), Error> {
        let (_dir, db) = test_db("fictional");
        ensure_demo_seed_at(&db, NOW_MS)?;
        for world in DEMO_WORLDS {
            assert!(world.id.starts_with("wrld_demo_world_"));
            let cached =
                crate::worlds::world_cache_get(&db, world.id.to_string())?.expect("seeded world");
            assert_eq!(cached.id, world.id);
            assert_eq!(cached.author_name, DEMO_AUTHOR_DISPLAY_NAME);
            assert!(!cached.description.trim().is_empty());
        }
        for avatar in DEMO_AVATARS {
            assert!(avatar.id.starts_with("avtr_demo_avatar_"));
            let cached = crate::avatars::avatar_cache_get(&db, avatar.id.to_string())?
                .expect("seeded avatar");
            assert_eq!(cached.id, avatar.id);
            assert_eq!(cached.name, avatar.name);
        }
        Ok(())
    }

    #[test]
    fn seeded_feed_and_activity_aggregates_are_readable() -> Result<(), Error> {
        let (_dir, db) = test_db("read-models");
        ensure_demo_seed_at(&db, NOW_MS)?;

        let rows = crate::feed::feed_rows_query(
            &db,
            crate::feed::FeedRowsQueryInput {
                user_id: DEMO_ACCOUNT_USER_ID.to_string(),
                owner_user_ids: None,
                mode: crate::feed::FeedQueryMode::Lookup,
                search: String::new(),
                filters: Vec::new(),
                vip_list: Vec::new(),
                scoped_user_ids: Vec::new(),
                excluded_user_ids: Vec::new(),
                location_hidden_user_ids: Vec::new(),
                max_entries: 200,
                date_from: String::new(),
                date_to: String::new(),
                cursor: None,
            },
        )?;
        assert!(
            rows.len() >= 136,
            "expected all seeded feed rows, got {}",
            rows.len()
        );
        let types: std::collections::BTreeSet<&str> = rows
            .iter()
            .filter_map(|row| row.r#type.as_deref())
            .collect();
        for expected in [
            "GPS",
            "Online",
            "Offline",
            "Status",
            "Bio",
            "Avatar",
            "GroupChange",
            "MutualFriend",
        ] {
            assert!(types.contains(expected), "missing feed type {expected}");
        }

        let copresence = crate::social_aggregates::get_copresence_summary(
            &db,
            crate::social_aggregates::CopresenceSummaryInput {
                time_window: crate::social_aggregates::TimeWindow {
                    from: Some(iso(NOW_MS - 5 * DAY_MS)),
                    to: Some(iso(NOW_MS + DAY_MS)),
                },
                group_by: crate::social_aggregates::CopresenceGroupBy::Friend,
                order_by: crate::social_aggregates::CopresenceOrderBy::TotalMinutes,
                min_minutes: None,
                limit: Some(24),
                owner_user_id: Some(OwnerId::new(DEMO_ACCOUNT_USER_ID)),
                audience: crate::social_aggregates::CopresenceAudience::Friends,
                utc_offset_minutes: Some(0),
                target_user_id: None,
                world_id: None,
            },
        )?;
        assert!(!copresence.rows.is_empty());
        assert!(copresence
            .rows
            .iter()
            .all(|row| row.user_id.starts_with("usr_demo_friend_")));

        let friend_worlds = crate::social_aggregates::get_friend_worlds(
            &db,
            &OwnerId::new(DEMO_ACCOUNT_USER_ID),
            "usr_demo_friend_01",
            crate::social_aggregates::FriendWorldsSort::Time,
        )?;
        assert!(!friend_worlds.rows.is_empty());
        assert!(friend_worlds.total_time_ms > 0);
        assert!(friend_worlds
            .rows
            .iter()
            .all(|row| row.world_id.starts_with("wrld_demo_world_")));

        let friend_avatars = crate::avatars::friend_avatar_usage_list(
            &db,
            DEMO_ACCOUNT_USER_ID.to_string(),
            "usr_demo_friend_01".into(),
        )?;
        assert!(!friend_avatars.is_empty());
        assert!(friend_avatars
            .iter()
            .all(|row| row.avatar_name.starts_with("示例模型 · ")));
        Ok(())
    }
}
