use std::collections::HashMap;

use serde_json::Value;
use vrcx_0_contracts::player_list::InstanceActivityRowOutput;

use crate::common::{normalize_text, row_i64, row_string, ParamsBuilder};
use crate::database::schema::ensure_global_store_tables;
use crate::database::DatabaseService;
use crate::game_log::ensure_game_log_tables;
use crate::ownership::{owner_id_filter, owner_id_for_filter, owner_user_ids_by_row_id, OwnerId};
use crate::Error;

use crate::worlds::{world_summary_from_row, WorldSummaryOutput};

/// 单账号的活动日期列表；多账号聚合见 [`instance_activity_dates_get_for_owners`]。
pub fn instance_activity_dates_get(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    user_id: String,
) -> Result<Vec<String>, Error> {
    instance_activity_dates_get_scoped(
        db,
        "owner_id IN (0, @owner_id)",
        ParamsBuilder::new().set("owner_id", owner_id_for_filter(db, owner_user_id)?),
        user_id,
        false,
    )
}

/// 跨账号的活动日期列表：各账号分表的日期取并集（去重后按时间倒序）。
pub fn instance_activity_dates_get_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
    user_id: String,
) -> Result<Vec<String>, Error> {
    let owner_filter = owner_id_filter(db, owner_user_ids)?;
    instance_activity_dates_get_scoped(
        db,
        owner_filter.clause(),
        owner_filter.params(),
        user_id,
        true,
    )
}

fn instance_activity_dates_sql(owner_clause: &str, dedupe: bool) -> String {
    let distinct = if dedupe { "DISTINCT " } else { "" };
    format!(
        "SELECT {distinct}created_at
         FROM gamelog_join_leave
         WHERE {owner_clause}
           AND user_id = @user_id
         ORDER BY created_at DESC"
    )
}

fn instance_activity_dates_get_scoped(
    db: &DatabaseService,
    owner_clause: &str,
    params: ParamsBuilder,
    user_id: String,
    dedupe: bool,
) -> Result<Vec<String>, Error> {
    ensure_game_log_tables(db)?;
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Ok(Vec::new());
    }
    Ok(db
        .execute(
            &instance_activity_dates_sql(owner_clause, dedupe),
            &params.set("user_id", user_id).build(),
        )?
        .into_iter()
        .map(|row| row_string(&row, 0))
        .filter(|created_at| !created_at.is_empty())
        .collect())
}

/// 单账号的好友活动行；多账号聚合见 [`instance_activity_rows_get_for_owners`]。
pub fn instance_activity_rows_get(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    start_date: String,
    end_date: String,
) -> Result<Vec<InstanceActivityRowOutput>, Error> {
    instance_activity_rows_get_scoped(
        db,
        "owner_id IN (0, @owner_id)",
        ParamsBuilder::new().set("owner_id", owner_id_for_filter(db, owner_user_id)?),
        start_date,
        end_date,
        false,
    )
}

/// 跨账号的好友活动行：各账号的 `OnPlayerLeft` 行按
/// (user_id, location, created_at, time, type) 去重后合流——同一好友的同一段
/// 游玩被多个本地账号同时观测到时只算一行（代表行取 MIN(id)），
/// 再按现有 (created_at, id) 升序排序。每行回填来源账号 `owner_user_id`。
pub fn instance_activity_rows_get_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
    start_date: String,
    end_date: String,
) -> Result<Vec<InstanceActivityRowOutput>, Error> {
    let owner_filter = owner_id_filter(db, owner_user_ids)?;
    ensure_game_log_tables(db)?;
    let rows = db.execute(
        &instance_activity_rows_sql(owner_filter.clause(), true),
        &owner_filter
            .params()
            .set("utc_start_date", start_date)
            .set("utc_end_date", end_date)
            .build(),
    )?;
    let owner_row_ids = rows.iter().map(|row| row_i64(row, 7)).collect::<Vec<_>>();
    let owner_user_ids = owner_user_ids_by_row_id(db, &owner_row_ids)?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let mut output = instance_activity_from_row(&row);
            output.owner_user_id = owner_user_ids
                .get(&row_i64(&row, 7))
                .filter(|owner_user_id| !owner_user_id.trim().is_empty())
                .cloned();
            output
        })
        .filter(|row| !is_traveling_location(&row.location))
        .collect())
}

fn instance_activity_rows_sql(owner_clause: &str, dedupe: bool) -> String {
    if !dedupe {
        return format!(
            "SELECT id, created_at, type, display_name, location, user_id, time
             FROM gamelog_join_leave
             WHERE {owner_clause}
               AND type = 'OnPlayerLeft'
               AND julianday(created_at, '-' || (time * 1.0 / 1000) || ' seconds') <= julianday(@utc_end_date)
               AND julianday(created_at) >= julianday(@utc_start_date)
             ORDER BY created_at ASC, id ASC"
        );
    }
    // 多账号：先按事件身份去重（代表行取 MIN(id)），再回原表拿整行
    // （owner_id 用于回填来源账号）。
    format!(
        "SELECT events.id, events.created_at, events.type, events.display_name,
                events.location, events.user_id, events.time, source.owner_id
         FROM (
             SELECT MIN(id) AS id,
                    created_at,
                    type,
                    MAX(display_name) AS display_name,
                    location,
                    user_id,
                    time
             FROM gamelog_join_leave
             WHERE {owner_clause}
               AND type = 'OnPlayerLeft'
               AND julianday(created_at, '-' || (time * 1.0 / 1000) || ' seconds') <= julianday(@utc_end_date)
               AND julianday(created_at) >= julianday(@utc_start_date)
             GROUP BY user_id, location, created_at, time, type
         ) AS events
         INNER JOIN gamelog_join_leave AS source ON source.id = events.id
         ORDER BY events.created_at ASC, events.id ASC"
    )
}

fn instance_activity_rows_get_scoped(
    db: &DatabaseService,
    owner_clause: &str,
    params: ParamsBuilder,
    start_date: String,
    end_date: String,
    dedupe: bool,
) -> Result<Vec<InstanceActivityRowOutput>, Error> {
    ensure_game_log_tables(db)?;
    Ok(db
        .execute(
            &instance_activity_rows_sql(owner_clause, dedupe),
            &params
                .set("utc_start_date", start_date)
                .set("utc_end_date", end_date)
                .build(),
        )?
        .into_iter()
        .map(|row| instance_activity_from_row(&row))
        .filter(|row| !is_traveling_location(&row.location))
        .collect())
}

fn empty_world_summary(id: String, name: String) -> WorldSummaryOutput {
    WorldSummaryOutput {
        id,
        author_id: String::new(),
        author_name: String::new(),
        created_at: Default::default(),
        description: String::new(),
        image_url: String::new(),
        name,
        release_status: Default::default(),
        thumbnail_image_url: String::new(),
        updated_at: Default::default(),
        version: 0,
    }
}

/// 世界摘要（本地缓存 + 世界名的日志回退）；多账号聚合见
/// [`world_summaries_get_for_owners`]。
pub fn world_summaries_get(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    world_ids: Vec<String>,
) -> Result<HashMap<String, WorldSummaryOutput>, Error> {
    world_summaries_get_scoped(
        db,
        "owner_id IN (0, @owner_id)",
        ParamsBuilder::new().set("owner_id", owner_id_for_filter(db, owner_user_id)?),
        world_ids,
    )
}

/// 跨账号的世界摘要：`cache_world` 是全局缓存（无 owner 维度），世界名回退
/// 取各账号 `gamelog_location` 里 id 最新的那行——同一 world_id 只保留一条
/// （先见缓存，再有名字的日志行）。
pub fn world_summaries_get_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
    world_ids: Vec<String>,
) -> Result<HashMap<String, WorldSummaryOutput>, Error> {
    let owner_filter = owner_id_filter(db, owner_user_ids)?;
    world_summaries_get_scoped(db, owner_filter.clause(), owner_filter.params(), world_ids)
}

fn world_summaries_from_game_log_sql(in_clause: &str, owner_clause: &str) -> String {
    format!(
        "SELECT gl.world_id, gl.world_name
         FROM gamelog_location gl
         INNER JOIN (
             SELECT world_id, MAX(id) AS max_id
             FROM gamelog_location
             WHERE world_id IN ({in_clause})
               AND {owner_clause}
               AND world_name IS NOT NULL
               AND world_name != ''
             GROUP BY world_id
         ) latest
             ON latest.world_id = gl.world_id
            AND latest.max_id = gl.id
         WHERE gl.{owner_clause}"
    )
}

fn world_summaries_get_scoped(
    db: &DatabaseService,
    owner_clause: &str,
    owner_params: ParamsBuilder,
    world_ids: Vec<String>,
) -> Result<HashMap<String, WorldSummaryOutput>, Error> {
    ensure_global_store_tables(db)?;
    ensure_game_log_tables(db)?;
    let world_ids = world_ids
        .into_iter()
        .map(normalize_text)
        .filter(|value| !value.is_empty())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    if world_ids.is_empty() {
        return Ok(HashMap::new());
    }

    let mut params = owner_params;
    let mut placeholders = Vec::with_capacity(world_ids.len());
    for (index, world_id) in world_ids.iter().enumerate() {
        let key = format!("world_id_{index}");
        params = params.set(&key, world_id.clone());
        placeholders.push(format!("@{key}"));
    }
    let params = params.build();
    let in_clause = placeholders.join(", ");

    let mut summaries = HashMap::new();
    for row in db.execute(
        &format!(
            "SELECT id, author_id, author_name, created_at, description, image_url, name, release_status, thumbnail_image_url, updated_at, version
             FROM cache_world
             WHERE id IN ({in_clause})"
        ),
        &params,
    )? {
        let world = world_summary_from_row(&row);
        if !world.id.is_empty() {
            summaries.insert(world.id.clone(), world);
        }
    }

    for row in db.execute(
        &world_summaries_from_game_log_sql(&in_clause, owner_clause),
        &params,
    )? {
        let world_id = row_string(&row, 0);
        let world_name = row_string(&row, 1);
        if world_id.is_empty() || world_name.is_empty() {
            continue;
        }
        if summaries
            .get(&world_id)
            .is_some_and(|world| !world.name.is_empty())
        {
            continue;
        }
        summaries.insert(world_id.clone(), empty_world_summary(world_id, world_name));
    }

    Ok(summaries)
}

pub(crate) fn instance_activity_from_row(row: &[Value]) -> InstanceActivityRowOutput {
    InstanceActivityRowOutput {
        id: row_i64(row, 0),
        created_at: row_string(row, 1),
        r#type: row_string(row, 2),
        display_name: row_string(row, 3),
        location: row_string(row, 4),
        user_id: row_string(row, 5),
        time: row_i64(row, 6),
        owner_user_id: None,
    }
}
pub(crate) fn is_traveling_location(location: &str) -> bool {
    matches!(location.trim(), "traveling" | "traveling:traveling")
}

#[cfg(test)]
mod tests;
