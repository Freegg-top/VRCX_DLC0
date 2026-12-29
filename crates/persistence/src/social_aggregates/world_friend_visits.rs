use std::collections::{BTreeMap, BTreeSet};

use vrcx_0_contracts::feed::{
    WorldFriendVisitRow, WorldFriendVisitsOutput, WorldRecentFriendCountRow,
};

use crate::common::{row_i64, row_string, DbParams, ParamsBuilder};
use crate::database::DatabaseService;
use crate::ownership::{normalized_owner_user_ids, OwnerId};
use crate::realtime::normalize_user_table_prefix;
use crate::Error;

use super::helpers::table_exists;

const WORLD_FRIEND_VISIT_ROW_LIMIT: i64 = 100;
const WORLD_RECENT_FRIEND_COUNT_WORLD_LIMIT: usize = 100;

pub fn get_world_friend_visits(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    world_id: &str,
) -> Result<WorldFriendVisitsOutput, Error> {
    let world_id = world_id.trim();
    let owner = owner_user_id.as_str().trim();
    if !world_id.starts_with("wrld_") || owner.is_empty() {
        return Ok(WorldFriendVisitsOutput::default());
    }

    let user_prefix = normalize_user_table_prefix(owner)?;
    let gps_table = format!("{user_prefix}_feed_gps");
    if !table_exists(db, &gps_table)? {
        return Ok(WorldFriendVisitsOutput::default());
    }
    let rows = db.execute(
        &world_friend_visits_sql(&user_prefix),
        &world_friend_visits_params(world_id),
    )?;
    let friend_count = rows.first().map(|row| row_i64(row, 4)).unwrap_or_default();
    let friends = rows
        .into_iter()
        .map(|row| WorldFriendVisitRow {
            user_id: row_string(&row, 0),
            display_name: row_string(&row, 1),
            visit_count: row_i64(&row, 2),
            last_visited_at: row_string(&row, 3),
        })
        .collect::<Vec<_>>();
    let last_visited_at = friends
        .first()
        .map(|row| row.last_visited_at.clone())
        .unwrap_or_default();

    Ok(WorldFriendVisitsOutput {
        friend_count,
        last_visited_at,
        friends,
    })
}

pub(super) fn world_friend_visits_sql(user_prefix: &str) -> String {
    format!(
        "SELECT
             visits.user_id,
             COALESCE(
                 NULLIF(trim(friends.display_name), ''),
                 (SELECT NULLIF(trim(display_name), '') FROM {user_prefix}_feed_gps
                  WHERE user_id = visits.user_id
                  ORDER BY created_at DESC LIMIT 1),
                 (SELECT display_name FROM {user_prefix}_feed_online_offline
                  WHERE user_id = visits.user_id
                  ORDER BY created_at DESC LIMIT 1)
             ),
             COUNT(*),
             MAX(visits.created_at),
             COUNT(*) OVER ()
         FROM (
             SELECT user_id, created_at
             FROM {user_prefix}_feed_gps
             WHERE location = @world_id
                OR (location >= @location_start AND location < @location_end)
             UNION ALL
             SELECT user_id, created_at
             FROM {user_prefix}_feed_online_offline
             WHERE (type = 'Online' AND location = @world_id)
                OR (type = 'Online' AND location >= @location_start AND location < @location_end)
         ) AS visits
         JOIN {user_prefix}_friend_log_current AS friends ON friends.user_id = visits.user_id
         GROUP BY visits.user_id
         ORDER BY MAX(visits.created_at) DESC, visits.user_id ASC
         LIMIT @limit"
    )
}

pub(super) fn world_friend_visits_params(world_id: &str) -> DbParams {
    ParamsBuilder::new()
        .set("world_id", world_id)
        .set("location_start", format!("{world_id}:"))
        .set("location_end", format!("{world_id};"))
        .set("limit", WORLD_FRIEND_VISIT_ROW_LIMIT)
        .build()
}

pub fn get_world_recent_friend_counts(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    world_ids: &[String],
    since: &str,
) -> Result<Vec<WorldRecentFriendCountRow>, Error> {
    get_world_recent_friend_counts_for_owners(
        db,
        std::slice::from_ref(owner_user_id),
        world_ids,
        since,
    )
}

/// 跨账号的「最近 7 天好友数」：各账号分表的好友取并集——同一位好友在多个
/// 账号下都访问过同一个世界时只算一次，聚合视图不会把好友数翻倍。
pub fn get_world_recent_friend_counts_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
    world_ids: &[String],
    since: &str,
) -> Result<Vec<WorldRecentFriendCountRow>, Error> {
    let wanted = world_ids
        .iter()
        .map(|world_id| world_id.trim())
        .filter(|world_id| world_id.starts_with("wrld_"))
        .take(WORLD_RECENT_FRIEND_COUNT_WORLD_LIMIT)
        .collect::<BTreeSet<_>>();
    if wanted.is_empty() {
        return Ok(Vec::new());
    }

    let mut friends_by_world = BTreeMap::<String, BTreeSet<String>>::new();
    for owner in normalized_owner_user_ids(owner_user_ids) {
        let user_prefix = normalize_user_table_prefix(&owner)?;
        let gps_table = format!("{user_prefix}_feed_gps");
        if !table_exists(db, &gps_table)? {
            continue;
        }
        for (world_id, friends) in recent_friend_ids_by_world(db, &user_prefix, &wanted, since)? {
            friends_by_world
                .entry(world_id)
                .or_default()
                .extend(friends);
        }
    }

    Ok(friends_by_world
        .into_iter()
        .map(|(world_id, friends)| WorldRecentFriendCountRow {
            world_id,
            friend_count: friends.len() as i64,
        })
        .collect())
}

/// 单个账号分表里「世界 → 访问过的好友集合」。
fn recent_friend_ids_by_world(
    db: &DatabaseService,
    user_prefix: &str,
    wanted: &BTreeSet<&str>,
    since: &str,
) -> Result<BTreeMap<String, BTreeSet<String>>, Error> {
    let gps_table = format!("{user_prefix}_feed_gps");
    let online_offline_table = format!("{user_prefix}_feed_online_offline");
    let friends_table = format!("{user_prefix}_friend_log_current");

    let sql = format!(
        "SELECT DISTINCT visits.user_id, visits.location
         FROM (
             SELECT user_id, location
             FROM {gps_table}
             WHERE location LIKE 'wrld_%' AND created_at >= @since
             UNION ALL
             SELECT user_id, location
             FROM {online_offline_table}
             WHERE type = 'Online' AND location LIKE 'wrld_%' AND created_at >= @since
         ) AS visits
         JOIN {friends_table} AS friends ON friends.user_id = visits.user_id"
    );
    let params = ParamsBuilder::new().set("since", since).build();
    let rows = db.execute(&sql, &params)?;

    let mut friends_by_world = BTreeMap::<String, BTreeSet<String>>::new();
    for row in &rows {
        let location = row_string(row, 1);
        let world_id = location.split(':').next().unwrap_or_default();
        if wanted.contains(world_id) {
            friends_by_world
                .entry(world_id.to_string())
                .or_default()
                .insert(row_string(row, 0));
        }
    }

    Ok(friends_by_world)
}
