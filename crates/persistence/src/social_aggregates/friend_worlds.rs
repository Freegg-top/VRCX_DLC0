//! 「好友的世界」聚合：按好友 × 世界统计游玩时长与次数。
//!
//! 数据源是本机积累的 `{user_prefix}_feed_gps`（好友位置变化）与
//! `{user_prefix}_feed_online_offline`（上下线记录），按账号隔离（per-account 表前缀）。
//! 时长口径与原版 VRCX_DLC 的 FriendWorlds 页一致：
//! - 逐条 diff：每条记录的时长 = 下一条记录时间 - 本条时间，单段封顶 8 小时
//!   （VRCX 未运行期间观测不到，不封顶会把离线空洞算进上一段游玩时长）；
//! - Offline 记录结束当前游玩（离线时间不计入任何世界）；
//! - traveling / private / 非真实实例的记录不计时长（traveling 算旅行不算游玩）；
//! - 同世界连续记录合并为一次游玩，次数 = 世界切换次数。

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use vrcx_0_contracts::social_aggregates::{FriendWorldRow, FriendWorldsOutput, FriendWorldsSort};
use vrcx_0_core::location::parse_location;

use crate::common::{row_string, ParamsBuilder};
use crate::database::DatabaseService;
use crate::ownership::{normalized_owner_user_ids, OwnerId};
use crate::realtime::normalize_user_table_prefix;
use crate::Error;

use super::helpers::table_exists;

/// 单段时长封顶 8 小时，与原版 FriendWorlds 的 MAX_SEGMENT_MS 一致。
const MAX_SEGMENT_MS: i64 = 8 * 60 * 60 * 1000;
/// 返回的世界行数上限，防止异常数据撑爆 UI。
const WORLD_ROW_LIMIT: usize = 1000;
const TIMESTAMP_FORMAT: &str = "%Y-%m-%dT%H:%M:%S%.3fZ";

/// 单账号的「好友的世界」；多账号聚合见 [`get_friend_worlds_for_owners`]。
pub fn get_friend_worlds(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    user_id: &str,
    sort: FriendWorldsSort,
) -> Result<FriendWorldsOutput, Error> {
    get_friend_worlds_for_owners(db, std::slice::from_ref(owner_user_id), user_id, sort)
}

/// 跨账号的「好友的世界」。
///
/// 时长 diff / 游玩次数必须逐账号独立计算（「下一条记录」只在同一账号的
/// 轨迹里有意义，跨账号交错会把别的账号的空档算进时长），因此先按账号跑
/// 一遍原版聚合，再按 world_id 把各账号的统计合并：时长与游玩次数求和，
/// 首次/最近时间取最早/最晚，世界名取最近一次观察到的非空值。
pub fn get_friend_worlds_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
    user_id: &str,
    sort: FriendWorldsSort,
) -> Result<FriendWorldsOutput, Error> {
    let user_id = user_id.trim();
    if user_id.is_empty() {
        return Ok(FriendWorldsOutput::default());
    }

    let mut merged = BTreeMap::<String, FriendWorldRow>::new();
    let mut first_seen_candidates = Vec::<String>::new();
    let mut total_time_ms: i64 = 0;
    for owner in normalized_owner_user_ids(owner_user_ids) {
        let user_prefix = normalize_user_table_prefix(&owner)?;
        let gps_table = format!("{user_prefix}_feed_gps");
        if !table_exists(db, &gps_table)? {
            continue;
        }
        let output = aggregate_friend_worlds(
            load_trajectory_rows(db, &user_prefix, user_id)?,
            user_id,
            sort,
        );
        total_time_ms = total_time_ms.saturating_add(output.total_time_ms);
        first_seen_candidates.push(output.first_seen_at);
        for row in output.rows {
            match merged.get_mut(&row.world_id) {
                Some(existing) => {
                    existing.visit_count = existing.visit_count.saturating_add(row.visit_count);
                    existing.total_time_ms =
                        existing.total_time_ms.saturating_add(row.total_time_ms);
                    if is_earlier_timestamp(&row.first_seen_at, &existing.first_seen_at) {
                        existing.first_seen_at = row.first_seen_at;
                    }
                    if is_later_timestamp(&row.last_seen_at, &existing.last_seen_at) {
                        existing.last_seen_at = row.last_seen_at;
                        if !row.world_name.trim().is_empty() {
                            existing.world_name = row.world_name;
                        }
                    } else if existing.world_name.trim().is_empty() {
                        existing.world_name = row.world_name;
                    }
                }
                None => {
                    merged.insert(row.world_id.clone(), row);
                }
            }
        }
    }

    let mut rows = merged.into_values().collect::<Vec<_>>();
    sort_friend_world_rows(&mut rows, sort);
    rows.truncate(WORLD_ROW_LIMIT);

    let first_seen_at = first_seen_candidates
        .into_iter()
        .filter(|value| !value.trim().is_empty())
        .min_by_key(|value| parse_timestamp_ms(value).unwrap_or(i64::MAX))
        .unwrap_or_default();
    Ok(FriendWorldsOutput {
        user_id: user_id.to_string(),
        rows,
        total_time_ms,
        first_seen_at,
    })
}

fn is_earlier_timestamp(candidate: &str, current: &str) -> bool {
    if candidate.trim().is_empty() {
        return false;
    }
    match (parse_timestamp_ms(candidate), parse_timestamp_ms(current)) {
        (Some(candidate_ms), Some(current_ms)) => candidate_ms < current_ms,
        (Some(_), None) => true,
        (None, Some(_)) => false,
        (None, None) => candidate.trim() < current.trim(),
    }
}

fn is_later_timestamp(candidate: &str, current: &str) -> bool {
    if candidate.trim().is_empty() {
        return false;
    }
    match (parse_timestamp_ms(candidate), parse_timestamp_ms(current)) {
        (Some(candidate_ms), Some(current_ms)) => candidate_ms > current_ms,
        (Some(_), None) => true,
        (None, Some(_)) => false,
        (None, None) => candidate.trim() > current.trim(),
    }
}

fn sort_friend_world_rows(rows: &mut [FriendWorldRow], sort: FriendWorldsSort) {
    match sort {
        FriendWorldsSort::Time => rows.sort_by(|a, b| {
            b.total_time_ms
                .cmp(&a.total_time_ms)
                .then_with(|| b.visit_count.cmp(&a.visit_count))
                .then_with(|| a.world_id.cmp(&b.world_id))
        }),
        FriendWorldsSort::Count => rows.sort_by(|a, b| {
            b.visit_count
                .cmp(&a.visit_count)
                .then_with(|| b.total_time_ms.cmp(&a.total_time_ms))
                .then_with(|| a.world_id.cmp(&b.world_id))
        }),
    }
}

/// 逐条轨迹：GPS 记录 + Online/Offline 记录，按时间升序。
///
/// owner 隔离由 per-account 表前缀保证（`{user_prefix}_feed_*` 只属于该账号）。
fn load_trajectory_rows(
    db: &DatabaseService,
    user_prefix: &str,
    user_id: &str,
) -> Result<Vec<TrajectoryRow>, Error> {
    let gps_table = format!("{user_prefix}_feed_gps");
    let online_offline_table = format!("{user_prefix}_feed_online_offline");
    let sql = format!(
        "SELECT created_at, COALESCE(location, ''), COALESCE(world_name, ''), type FROM (
             SELECT created_at, location, world_name, 'GPS' AS type
             FROM {gps_table}
             WHERE user_id = @user_id
             UNION ALL
             SELECT created_at, location, world_name, type
             FROM {online_offline_table}
             WHERE user_id = @user_id AND type IN ('Online', 'Offline')
         )
         ORDER BY created_at ASC, type ASC"
    );
    let rows = db.execute(&sql, &ParamsBuilder::new().set("user_id", user_id).build())?;
    Ok(rows
        .iter()
        .map(|row| TrajectoryRow {
            created_at: row_string(row, 0),
            location: row_string(row, 1),
            world_name: row_string(row, 2),
            kind: row_string(row, 3),
        })
        .collect())
}

struct TrajectoryRow {
    created_at: String,
    location: String,
    world_name: String,
    kind: String,
}

/// created_at 为空或无法解析时返回 None，跳过该条（与原版 Date.parse 失败行为对齐）。
fn parse_timestamp_ms(value: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(value.trim())
        .ok()
        .map(|dt| dt.with_timezone(&Utc).timestamp_millis())
}

fn format_timestamp(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|dt| dt.format(TIMESTAMP_FORMAT).to_string())
        .unwrap_or_default()
}

/// 原版口径的聚合算法（见模块注释）。行已按时间升序排列。
fn aggregate_friend_worlds(
    rows: Vec<TrajectoryRow>,
    user_id: &str,
    sort: FriendWorldsSort,
) -> FriendWorldsOutput {
    struct WorldEntry {
        world_name: String,
        visit_count: i64,
        total_time_ms: i64,
        first_seen_at: String,
        last_seen_at_ms: i64,
    }

    let mut by_world = BTreeMap::<String, WorldEntry>::new();
    // 当前游玩中的世界（同世界连续记录合并为一次游玩）。
    let mut current_world_id: Option<String> = None;
    let mut total_time_ms: i64 = 0;
    let mut first_seen_at = String::new();

    for index in 0..rows.len() {
        let row = &rows[index];
        if row.kind == "Offline" {
            // 离线结束当前游玩，离线时间不计入任何世界。
            current_world_id = None;
            continue;
        }

        let parsed = parse_location(&row.location);
        if parsed.is_offline || parsed.is_traveling || !parsed.is_real_instance {
            // traveling 算旅行不算游玩；private 等非真实实例同样不计。
            continue;
        }
        let world_id = parsed.world_id;
        if world_id.is_empty() {
            continue;
        }
        let Some(created_at_ms) = parse_timestamp_ms(&row.created_at) else {
            continue;
        };
        let next_at_ms = rows
            .get(index + 1)
            .and_then(|next| parse_timestamp_ms(&next.created_at));

        // 每条记录的时长 = 下一条记录时间 - 本条时间，封顶 8 小时。
        let duration_ms = match next_at_ms {
            Some(next_at_ms) if next_at_ms > created_at_ms => {
                (next_at_ms - created_at_ms).min(MAX_SEGMENT_MS)
            }
            _ => 0,
        };

        let entry = by_world
            .entry(world_id.clone())
            .or_insert_with(|| WorldEntry {
                world_name: row.world_name.trim().to_string(),
                visit_count: 0,
                total_time_ms: 0,
                first_seen_at: row.created_at.trim().to_string(),
                last_seen_at_ms: created_at_ms,
            });
        if current_world_id.as_deref() != Some(world_id.as_str()) {
            // 世界切换：新的一次游玩。
            entry.visit_count += 1;
        }
        if !row.world_name.trim().is_empty() {
            entry.world_name = row.world_name.trim().to_string();
        }
        entry.total_time_ms += duration_ms;
        if created_at_ms > entry.last_seen_at_ms {
            entry.last_seen_at_ms = created_at_ms;
        }
        total_time_ms += duration_ms;
        current_world_id = Some(world_id);

        if first_seen_at.is_empty() {
            first_seen_at = row.created_at.trim().to_string();
        }
    }

    let mut rows: Vec<FriendWorldRow> = by_world
        .into_iter()
        .map(|(world_id, entry)| FriendWorldRow {
            world_id,
            world_name: entry.world_name,
            visit_count: entry.visit_count,
            total_time_ms: entry.total_time_ms,
            first_seen_at: entry.first_seen_at,
            last_seen_at: format_timestamp(entry.last_seen_at_ms),
        })
        .collect();
    sort_friend_world_rows(&mut rows, sort);
    rows.truncate(WORLD_ROW_LIMIT);

    FriendWorldsOutput {
        user_id: user_id.to_string(),
        rows,
        total_time_ms,
        first_seen_at,
    }
}
