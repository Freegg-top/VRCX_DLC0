use std::collections::HashMap;

use crate::common::{normalize_text, row_i64, row_string, ParamsBuilder};
use crate::database::DatabaseService;
use crate::ownership::OwnerId;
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
/// 数据来自当前账号的 `{prefix}_feed_gps` 实时分表（表名已含账号前缀，
/// 不需要 owner_id 过滤）；trend 比较所选周期的前半段与后半段的
/// 唯一好友人数。owner 为空时返回空列表（尚未登录）。
pub fn hot_worlds(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    days: i64,
) -> Result<Vec<HotWorldOutput>, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let days = if days > 0 {
        days
    } else {
        HOT_WORLD_DEFAULT_DAYS
    };
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;

    let days_offset = format!("-{days} days");
    let half_days = days / 2;
    let half_offset = format!("-{half_days} days");

    // 主查询：按 world_id 聚合访问行数与唯一好友数（SQL 与旧版钉死一致）。
    let rows = db.execute(
        &format!(
            "SELECT
                SUBSTR(location, 1, INSTR(location, ':') - 1) AS world_id,
                world_name,
                COUNT(*) AS visit_count,
                COUNT(DISTINCT user_id) AS unique_friends,
                MAX(created_at) AS last_visited
            FROM {user_prefix}_feed_gps
            WHERE created_at >= datetime('now', @days_offset)
                AND location LIKE 'wrld_%'
                AND INSTR(location, ':') > 0
                AND world_name IS NOT NULL AND world_name != ''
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
    let old_map = world_friend_counts(db, &user_prefix, &days_offset, &half_offset)?;
    // 后半期现状：周期后半段每个世界的唯一好友数。
    let recent_map = world_friend_counts(db, &user_prefix, &half_offset, "")?;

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

/// 周期两半的唯一好友数：`until` 为空表示只看 `since` 之后（后半期）。
fn world_friend_counts(
    db: &DatabaseService,
    user_prefix: &str,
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
    let rows = db.execute(
        &format!(
            "SELECT
                SUBSTR(location, 1, INSTR(location, ':') - 1) AS world_id,
                COUNT(DISTINCT user_id) AS unique_friends
            FROM {user_prefix}_feed_gps
            WHERE created_at >= datetime('now', @since)
                {upper_bound}
                AND location LIKE 'wrld_%'
                AND INSTR(location, ':') > 0
                AND world_name IS NOT NULL AND world_name != ''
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
pub fn hot_world_friend_detail(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    world_id: &str,
    days: i64,
) -> Result<Vec<HotWorldFriendDetailOutput>, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    let world_id = normalize_text(world_id);
    if owner_user_id.is_empty() || world_id.is_empty() {
        return Ok(Vec::new());
    }
    let days = if days > 0 {
        days
    } else {
        HOT_WORLD_DEFAULT_DAYS
    };
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;

    let rows = db.execute(
        &format!(
            "SELECT
                user_id,
                display_name,
                COUNT(*) AS visit_count,
                MAX(created_at) AS last_visit
            FROM {user_prefix}_feed_gps
            WHERE SUBSTR(location, 1, INSTR(location, ':') - 1) = @world_id
                AND created_at >= datetime('now', @days_offset)
            GROUP BY user_id
            ORDER BY visit_count DESC"
        ),
        &ParamsBuilder::new()
            .set("world_id", world_id)
            .set("days_offset", format!("-{days} days"))
            .build(),
    )?;
    Ok(rows
        .iter()
        .map(|row| HotWorldFriendDetailOutput {
            user_id: row_string(row, 0),
            display_name: row_string(row, 1),
            visit_count: row_i64(row, 2),
            last_visit: row_string(row, 3),
        })
        .collect())
}
