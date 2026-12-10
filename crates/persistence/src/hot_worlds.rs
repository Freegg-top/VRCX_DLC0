use std::collections::HashMap;

use crate::common::{normalize_text, row_i64, row_string, ParamsBuilder};
use crate::database::DatabaseService;
use crate::ownership::{normalized_owner_user_ids, OwnerId};
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;
pub use vrcx_0_contracts::hot_worlds::{HotWorldFriendDetailOutput, HotWorldOutput};

#[cfg(test)]
mod tests;

/// 「热门世界」榜单默认保留的行数（双列 Top 20）。
const HOT_WORLD_ROW_LIMIT: i64 = 20;
/// 天数缺省值：与旧版 getHotWorlds 的默认周期一致。
const HOT_WORLD_DEFAULT_DAYS: i64 = 30;

/// 「热门世界」：好友们最近扎堆访问的世界（按唯一好友数排序）。
///
/// 单账号入口；多账号聚合见 [`hot_worlds_for_owners`]。
pub fn hot_worlds(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    days: i64,
) -> Result<Vec<HotWorldOutput>, Error> {
    hot_worlds_for_owners(db, std::slice::from_ref(&owner_user_id), days)
}

/// 跨账号的「热门世界」：把每个账号的 `{prefix}_feed_gps` 用 UNION ALL
/// 合成一个逻辑源后再聚合，因此 `COUNT(DISTINCT user_id)` 与趋势计数不会
/// 把同一位好友在两个账号下的记录重复计算。
pub fn hot_worlds_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
    days: i64,
) -> Result<Vec<HotWorldOutput>, Error> {
    let owners = normalized_owner_user_ids(owner_user_ids);
    if owners.is_empty() {
        return Ok(Vec::new());
    }
    let days = if days > 0 {
        days
    } else {
        HOT_WORLD_DEFAULT_DAYS
    };
    let mut prefixes = Vec::with_capacity(owners.len());
    for owner_user_id in &owners {
        let user_prefix = normalize_user_table_prefix(owner_user_id)?;
        ensure_realtime_tables(db, &user_prefix)?;
        prefixes.push(user_prefix);
    }

    let days_offset = format!("-{days} days");
    let half_days = days / 2;
    let half_offset = format!("-{half_days} days");

    // 主查询：把各账号分表 UNION ALL 成一个源，再按 world_id 聚合
    // （聚合口径与单账号旧实现完全一致）。
    let source = feed_gps_union_sql(
        &prefixes,
        "SUBSTR(location, 1, INSTR(location, ':') - 1) AS world_id, world_name, user_id, created_at",
        "created_at >= datetime('now', @days_offset)
                AND location LIKE 'wrld_%'
                AND INSTR(location, ':') > 0
                AND world_name IS NOT NULL AND world_name != ''",
    );
    let rows = db.execute(
        &format!(
            "SELECT
                world_id,
                world_name,
                COUNT(*) AS visit_count,
                COUNT(DISTINCT user_id) AS unique_friends,
                MAX(created_at) AS last_visited
            FROM ({source})
            GROUP BY world_id
            ORDER BY unique_friends DESC, visit_count DESC
            LIMIT @limit"
        ),
        &ParamsBuilder::new()
            .set("days_offset", days_offset.clone())
            .set("limit", HOT_WORLD_ROW_LIMIT)
            .build(),
    )?;
    let mut worlds: Vec<HotWorldOutput> = rows
        .iter()
        .map(|row| HotWorldOutput {
            world_id: row_string(row, 0),
            world_name: row_string(row, 1),
            visit_count: row_i64(row, 2),
            unique_friends: row_i64(row, 3),
            last_visited: row_string(row, 4),
            trend: String::new(),
        })
        .collect();
    if worlds.is_empty() {
        return Ok(worlds);
    }

    // 前半期基线：周期前半段每个世界的唯一好友数。
    let old_map = world_friend_counts(db, &prefixes, &days_offset, &half_offset)?;
    // 后半期现状：周期后半段每个世界的唯一好友数。
    let recent_map = world_friend_counts(db, &prefixes, &half_offset, "")?;

    for world in &mut worlds {
        let old_friends = old_map.get(world.world_id.as_str()).copied().unwrap_or(0);
        let new_friends = recent_map
            .get(world.world_id.as_str())
            .copied()
            .unwrap_or(0);
        world.trend = if new_friends > old_friends {
            "rising"
        } else if new_friends < old_friends {
            "cooling"
        } else {
            "stable"
        }
        .into();
    }
    Ok(worlds)
}

/// 把多个账号的 `{prefix}_feed_gps` 合成一个 `UNION ALL` 源。
fn feed_gps_union_sql(prefixes: &[String], projection: &str, where_sql: &str) -> String {
    prefixes
        .iter()
        .map(|user_prefix| {
            format!("SELECT {projection} FROM {user_prefix}_feed_gps WHERE {where_sql}")
        })
        .collect::<Vec<_>>()
        .join(" UNION ALL ")
}

/// 周期两半的唯一好友数：`until` 为空表示只看 `since` 之后（后半期）。
fn world_friend_counts(
    db: &DatabaseService,
    prefixes: &[String],
    since: &str,
    until: &str,
) -> Result<HashMap<String, i64>, Error> {
    let mut params = ParamsBuilder::new().set("since", since);
    let upper_bound = if until.is_empty() {
        String::new()
    } else {
        params = params.set("until", until);
        "AND created_at < datetime('now', @until)".into()
    };
    let source = feed_gps_union_sql(
        prefixes,
        "SUBSTR(location, 1, INSTR(location, ':') - 1) AS world_id, user_id, created_at",
        &format!(
            "created_at >= datetime('now', @since)
                {upper_bound}
                AND location LIKE 'wrld_%'
                AND INSTR(location, ':') > 0
                AND world_name IS NOT NULL AND world_name != ''"
        ),
    );
    let rows = db.execute(
        &format!(
            "SELECT world_id, COUNT(DISTINCT user_id) AS unique_friends
             FROM ({source})
             GROUP BY world_id"
        ),
        &params.build(),
    )?;
    Ok(rows
        .iter()
        .map(|row| (row_string(row, 0), row_i64(row, 1)))
        .collect())
}

/// 「热门世界」好友详情：某个世界里访问过的好友名单（按访问次数排序）。
///
/// 单账号入口；多账号聚合见 [`hot_world_friend_detail_for_owners`]。
pub fn hot_world_friend_detail(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    world_id: &str,
    days: i64,
) -> Result<Vec<HotWorldFriendDetailOutput>, Error> {
    hot_world_friend_detail_for_owners(db, std::slice::from_ref(&owner_user_id), world_id, days)
}

/// 跨账号的「好友详情」：每个账号的分表各带一个常量 owner_user_id 再
/// UNION ALL，按 (账号, 好友) 分组，因此同一好友在两个账号下的访问记录
/// 会分别成行，前端能区分来源账号。
pub fn hot_world_friend_detail_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
    world_id: &str,
    days: i64,
) -> Result<Vec<HotWorldFriendDetailOutput>, Error> {
    let owners = normalized_owner_user_ids(owner_user_ids);
    let world_id = normalize_text(world_id);
    if owners.is_empty() || world_id.is_empty() {
        return Ok(Vec::new());
    }
    let days = if days > 0 {
        days
    } else {
        HOT_WORLD_DEFAULT_DAYS
    };
    let mut prefixes = Vec::with_capacity(owners.len());
    for owner_user_id in &owners {
        let user_prefix = normalize_user_table_prefix(owner_user_id)?;
        ensure_realtime_tables(db, &user_prefix)?;
        prefixes.push(user_prefix);
    }

    let mut params = ParamsBuilder::new()
        .set("world_id", world_id)
        .set("days_offset", format!("-{days} days"));
    let mut sources = Vec::with_capacity(prefixes.len());
    for (index, user_prefix) in prefixes.iter().enumerate() {
        let owner_param = format!("owner_user_id_{index}");
        params = params.set(&owner_param, owners[index].clone());
        sources.push(format!(
            "SELECT
                @{owner_param} AS owner_user_id,
                user_id,
                display_name,
                created_at
            FROM {user_prefix}_feed_gps
            WHERE SUBSTR(location, 1, INSTR(location, ':') - 1) = @world_id
                AND created_at >= datetime('now', @days_offset)"
        ));
    }

    let rows = db.execute(
        &format!(
            "SELECT
                owner_user_id,
                user_id,
                display_name,
                COUNT(*) AS visit_count,
                MAX(created_at) AS last_visit
            FROM ({})
            GROUP BY owner_user_id, user_id
            ORDER BY visit_count DESC, owner_user_id ASC, user_id ASC",
            sources.join(" UNION ALL ")
        ),
        &params.build(),
    )?;
    Ok(rows
        .iter()
        .map(|row| HotWorldFriendDetailOutput {
            owner_user_id: row_string(row, 0),
            user_id: row_string(row, 1),
            display_name: row_string(row, 2),
            visit_count: row_i64(row, 3),
            last_visit: row_string(row, 4),
        })
        .collect())
}
