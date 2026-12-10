use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::common::{add_list_params, normalize_text, value_as_string};
use crate::database::DatabaseService;
use crate::ownership::OwnerId;
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;

use super::types::*;

/// 一次查询命中的账号表前缀。
///
/// 单账号模式只有一个 scope，且 `owner_column` 为 `NULL`（保持既有输出不带
/// owner 的语义）；多账号合流模式每个账号一个 scope，`owner_column` 是绑定到
/// 该账号 user id 的 SQL 参数，用于把账号归属一路带到 `FeedRowOutput`。
struct FeedOwnerScope {
    prefix: String,
    owner_column: String,
}

fn feed_owner_scopes(
    db: &DatabaseService,
    owner_user_ids: Option<&[OwnerId]>,
    current_user_id: &str,
    params: &mut HashMap<String, Value>,
) -> Result<Vec<FeedOwnerScope>, Error> {
    let mut owners = Vec::new();
    let mut seen = HashSet::new();
    for owner_user_id in owner_user_ids.into_iter().flatten() {
        let owner_user_id = normalize_text(owner_user_id.as_str());
        if owner_user_id.is_empty() || !seen.insert(owner_user_id.clone()) {
            continue;
        }
        owners.push(owner_user_id);
    }
    // 显式跨 owner 聚合：这里按 saved account 列表逐个生成各自的 `{prefix}_feed_*`
    // 表访问，而不是在同一张带 owner_id 的表上合并；每张表本身只属于一个账号，
    // 因此不存在需要 owner_id 过滤的行（与 owner_scoped_queries ratchet 的表清单
    // 不相关，仍在此注明这是设计内的跨账号读取）。
    if owners.is_empty() {
        let prefix = normalize_user_table_prefix(current_user_id)?;
        ensure_realtime_tables(db, &prefix)?;
        return Ok(vec![FeedOwnerScope {
            prefix,
            owner_column: "NULL".into(),
        }]);
    }

    let mut scopes = Vec::with_capacity(owners.len());
    for (index, owner_user_id) in owners.iter().enumerate() {
        let prefix = normalize_user_table_prefix(owner_user_id)?;
        ensure_realtime_tables(db, &prefix)?;
        let owner_column = format!("@feed_owner_{index}");
        params.insert(owner_column.clone(), Value::String(owner_user_id.clone()));
        scopes.push(FeedOwnerScope {
            prefix,
            owner_column,
        });
    }
    Ok(scopes)
}

fn query_feed_rows(
    db: &DatabaseService,
    query: &FeedRowsQueryInput,
    should_interrupt: Option<Box<dyn Fn() -> bool + Send + Sync>>,
) -> Result<Vec<FeedRowOutput>, Error> {
    let user_id = normalize_text(&query.user_id);
    let user_prefix = normalize_user_table_prefix(&user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;

    let mut params = HashMap::new();
    let max_entries = if query.max_entries > 0 {
        query.max_entries
    } else {
        500
    };
    params.insert("@limit".into(), Value::from(max_entries));
    params.insert("@per_table".into(), Value::from(max_entries));
    let owner_scopes =
        feed_owner_scopes(db, query.owner_user_ids.as_deref(), &user_id, &mut params)?;
    let cursor = query
        .cursor
        .as_ref()
        .filter(|cursor| !cursor.created_at.trim().is_empty() && cursor.row_id > 0);
    let cursor_source_rank = cursor.map(|cursor| cursor.source_rank);
    if let Some(cursor) = cursor {
        params.insert(
            "@cursor_created_at".into(),
            Value::String(cursor.created_at.clone()),
        );
        params.insert("@cursor_row_id".into(), Value::from(cursor.row_id));
    }

    let vip_placeholders = add_list_params(&mut params, &query.vip_list, "vip");
    let vip_query = if vip_placeholders.is_empty() {
        String::new()
    } else {
        format!("AND user_id IN ({})", vip_placeholders.join(", "))
    };
    let scoped_placeholders = add_list_params(&mut params, &query.scoped_user_ids, "scoped");
    let scoped_query = if scoped_placeholders.is_empty() {
        String::new()
    } else {
        format!("AND user_id IN ({})", scoped_placeholders.join(", "))
    };
    let excluded_placeholders = add_list_params(&mut params, &query.excluded_user_ids, "excluded");
    let excluded_query = if excluded_placeholders.is_empty() {
        String::new()
    } else {
        format!("AND user_id NOT IN ({})", excluded_placeholders.join(", "))
    };
    let user_scope_query = format!("{vip_query} {scoped_query} {excluded_query}");
    let location_hidden_placeholders = add_list_params(
        &mut params,
        &query.location_hidden_user_ids,
        "location_hidden",
    );
    let gps_user_scope_query = if location_hidden_placeholders.is_empty() {
        user_scope_query.clone()
    } else {
        format!(
            "{user_scope_query} AND user_id NOT IN ({})",
            location_hidden_placeholders.join(", ")
        )
    };

    let normalize_created_at = should_interrupt.is_some();
    let created_at_expression = if normalize_created_at {
        "julianday(created_at)"
    } else {
        "created_at"
    };
    let cursor_created_at_expression = if normalize_created_at {
        "julianday(@cursor_created_at)"
    } else {
        "@cursor_created_at"
    };
    let search = normalize_text(&query.search);
    let mut date_query = String::new();
    if !query.date_from.trim().is_empty() {
        date_query.push_str(&format!(
            "AND {created_at_expression} >= {date_from_expression} ",
            date_from_expression = if normalize_created_at {
                "julianday(@date_from)"
            } else {
                "@date_from"
            }
        ));
        params.insert("@date_from".into(), Value::String(query.date_from.clone()));
    }
    if !query.date_to.trim().is_empty() {
        date_query.push_str(&format!(
            "AND {created_at_expression} <= {date_to_expression} ",
            date_to_expression = if normalize_created_at {
                "julianday(@date_to)"
            } else {
                "@date_to"
            }
        ));
        params.insert("@date_to".into(), Value::String(query.date_to.clone()));
    }
    let instance_mode = query.mode == FeedQueryMode::Instance
        || (query.mode == FeedQueryMode::Search
            && (search.starts_with("wrld_") || search.starts_with("grp_")));
    let recent_order_sql = format!("{created_at_expression} DESC, id DESC");
    let flags = feed_filter_flags(&query.filters, !instance_mode);
    let mut selects = Vec::new();

    // 每个账号一个 scope：单账号模式仅一个分支且 owner_column 为 NULL；
    // 合流模式逐账号生成同构的 SELECT 分支，由外层 UNION ALL + 统一排序合并。
    // 注意：合流模式的 cursor 会同时约束所有账号分支，只适合"早于某时刻"的
    // 全局截止；跨账号翻页由前端过渡方案按账号各自持游标、分别走单账号查询，
    // 不在本查询里模拟。
    for scope in &owner_scopes {
        if instance_mode {
            params.insert(
                "@instance_like".into(),
                Value::String(literal_like_pattern(&search)),
            );
            if flags.gps {
                push_feed_select(
                &mut selects,
                scope,
                "feed_gps",
                FEED_GPS_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_GPS_SOURCE_RANK,
                    where_sql: &format!(
                        "(location LIKE @instance_like ESCAPE '\\' OR previous_location LIKE @instance_like ESCAPE '\\') {date_query} {gps_user_scope_query}"
                    ),
                    cursor_source_rank,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
            if flags.online || flags.offline {
                let type_filter = match (flags.online, flags.offline) {
                    (true, false) => "AND type = 'Online'",
                    (false, true) => "AND type = 'Offline'",
                    _ => "",
                };
                push_feed_select(
                &mut selects,
                scope,
                "feed_online_offline",
                FEED_ONLINE_OFFLINE_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_ONLINE_OFFLINE_SOURCE_RANK,
                    where_sql: &format!(
                        "location LIKE @instance_like ESCAPE '\\' {type_filter} {date_query} {user_scope_query}"
                    ),
                    cursor_source_rank,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
            if flags.group {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_group",
                    FEED_GROUP_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_GROUP_SOURCE_RANK,
                        where_sql: &format!(
                        "group_id LIKE @instance_like ESCAPE '\\' {date_query} {user_scope_query}"
                    ),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.mutual {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_mutual",
                    FEED_MUTUAL_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_MUTUAL_SOURCE_RANK,
                        where_sql: &format!(
                        "friend_id LIKE @instance_like ESCAPE '\\' {date_query} {user_scope_query}"
                    ),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
        } else if query.mode == FeedQueryMode::Lookup {
            if flags.gps {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_gps",
                    FEED_GPS_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_GPS_SOURCE_RANK,
                        where_sql: &format!("1=1 {date_query} {gps_user_scope_query}"),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.status {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_status",
                    FEED_STATUS_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_STATUS_SOURCE_RANK,
                        where_sql: &format!("1=1 {date_query} {user_scope_query}"),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.bio {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_bio",
                    FEED_BIO_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_BIO_SOURCE_RANK,
                        where_sql: &format!("1=1 {date_query} {user_scope_query}"),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.avatar {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_avatar",
                    FEED_AVATAR_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_AVATAR_SOURCE_RANK,
                        where_sql: &format!("1=1 {date_query} {user_scope_query}"),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.online || flags.offline {
                let type_filter = match (flags.online, flags.offline) {
                    (true, false) => "AND type = 'Online'",
                    (false, true) => "AND type = 'Offline'",
                    _ => "",
                };
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_online_offline",
                    FEED_ONLINE_OFFLINE_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_ONLINE_OFFLINE_SOURCE_RANK,
                        where_sql: &format!("1=1 {type_filter} {date_query} {user_scope_query}"),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.group {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_group",
                    FEED_GROUP_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_GROUP_SOURCE_RANK,
                        where_sql: &format!("1=1 {date_query} {user_scope_query}"),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.mutual {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_mutual",
                    FEED_MUTUAL_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_MUTUAL_SOURCE_RANK,
                        where_sql: &format!("1=1 {date_query} {user_scope_query}"),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
        } else {
            params.insert(
                "@search_like".into(),
                Value::String(literal_like_pattern(&search)),
            );
            if flags.gps {
                push_feed_select(
                &mut selects,
                scope,
                "feed_gps",
                FEED_GPS_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_GPS_SOURCE_RANK,
                    where_sql: &format!(
                        "(display_name LIKE @search_like ESCAPE '\\' OR location LIKE @search_like ESCAPE '\\' OR world_name LIKE @search_like ESCAPE '\\' OR previous_location LIKE @search_like ESCAPE '\\' OR group_name LIKE @search_like ESCAPE '\\') {date_query} {gps_user_scope_query}"
                    ),
                    cursor_source_rank,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
            if flags.status {
                push_feed_select(
                &mut selects,
                scope,
                "feed_status",
                FEED_STATUS_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_STATUS_SOURCE_RANK,
                    where_sql: &format!(
                        "(display_name LIKE @search_like ESCAPE '\\' OR status LIKE @search_like ESCAPE '\\' OR status_description LIKE @search_like ESCAPE '\\' OR previous_status LIKE @search_like ESCAPE '\\' OR previous_status_description LIKE @search_like ESCAPE '\\') {date_query} {user_scope_query}"
                    ),
                    cursor_source_rank,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
            if flags.bio {
                push_feed_select(
                &mut selects,
                scope,
                "feed_bio",
                FEED_BIO_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_BIO_SOURCE_RANK,
                    where_sql: &format!(
                        "(display_name LIKE @search_like ESCAPE '\\' OR bio LIKE @search_like ESCAPE '\\' OR previous_bio LIKE @search_like ESCAPE '\\') {date_query} {user_scope_query}"
                    ),
                    cursor_source_rank,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
            if flags.avatar {
                let avatar_query = match search.as_str() {
                    "private" => "OR user_id = owner_id",
                    "public" => "OR user_id != owner_id",
                    _ => "",
                };
                push_feed_select(
                &mut selects,
                scope,
                "feed_avatar",
                FEED_AVATAR_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_AVATAR_SOURCE_RANK,
                    where_sql: &format!(
                        "((display_name LIKE @search_like ESCAPE '\\' OR avatar_name LIKE @search_like ESCAPE '\\') {avatar_query}) {date_query} {user_scope_query}"
                    ),
                    cursor_source_rank,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
            if flags.online || flags.offline {
                let type_filter = match (flags.online, flags.offline) {
                    (true, false) => "AND type = 'Online'",
                    (false, true) => "AND type = 'Offline'",
                    _ => "",
                };
                let where_sql = "(display_name LIKE @search_like ESCAPE '\\' OR location LIKE @search_like ESCAPE '\\' OR world_name LIKE @search_like ESCAPE '\\' OR group_name LIKE @search_like ESCAPE '\\')";
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_online_offline",
                    FEED_ONLINE_OFFLINE_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_ONLINE_OFFLINE_SOURCE_RANK,
                        where_sql: &format!(
                            "{where_sql} {type_filter} {date_query} {user_scope_query}"
                        ),
                        cursor_source_rank,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.group {
                push_feed_select(
                &mut selects,
                scope,
                "feed_group",
                FEED_GROUP_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_GROUP_SOURCE_RANK,
                    where_sql: &format!(
                        "(display_name LIKE @search_like ESCAPE '\\' OR group_name LIKE @search_like ESCAPE '\\') {date_query} {user_scope_query}"
                    ),
                    cursor_source_rank,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
            if flags.mutual {
                push_feed_select(
                &mut selects,
                scope,
                "feed_mutual",
                FEED_MUTUAL_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_MUTUAL_SOURCE_RANK,
                    where_sql: &format!(
                        "(display_name LIKE @search_like ESCAPE '\\' OR friend_display_name LIKE @search_like ESCAPE '\\' OR friend_id LIKE @search_like ESCAPE '\\') {date_query} {user_scope_query}"
                    ),
                    cursor_source_rank,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
        }
    }

    if selects.is_empty() {
        return Ok(Vec::new());
    }

    // owner_user_id 作为最终排序的稳定兜底：合流时不同账号的行 id 会重复，
    // 单账号模式下该列为 NULL，排序结果与之前完全一致。
    let sql = format!(
        "SELECT {} FROM ({}) ORDER BY created_at_sort DESC, source_rank DESC, owner_user_id DESC, id DESC LIMIT @limit",
        feed_base_columns(),
        selects.join(" UNION ALL ")
    );
    match should_interrupt {
        Some(callback) => db.execute_interruptible(&sql, &params, callback),
        None => db.execute(&sql, &params),
    }
    .map(|rows| {
        rows.iter()
            .map(|row| feed_row_from_unified_row(row))
            .collect()
    })
}

pub fn feed_rows_query(
    db: &DatabaseService,
    query: FeedRowsQueryInput,
) -> Result<Vec<FeedRowOutput>, Error> {
    query_feed_rows(db, &query, None)
}

pub fn feed_rows_query_interruptible<F>(
    db: &DatabaseService,
    query: FeedRowsQueryInput,
    should_interrupt: F,
) -> Result<Vec<FeedRowOutput>, Error>
where
    F: Fn() -> bool + Send + Sync + 'static,
{
    query_feed_rows(db, &query, Some(Box::new(should_interrupt)))
}

pub fn feed_latest_query(
    db: &DatabaseService,
    query: FeedLatestQueryInput,
    live_entries: Vec<FeedLiveEntryInput>,
    watermark: i64,
    include_persisted_rows: bool,
) -> Result<FeedReadModelOutput, Error> {
    if query.favorites_only && query.favorite_user_ids.is_empty() {
        return Ok(FeedReadModelOutput {
            rows: Vec::new(),
            max_sequence: watermark,
            persisted_cursor: None,
            persisted_has_more: false,
        });
    }
    let has_owner_scope = query.owner_user_ids.as_ref().is_some_and(|owner_user_ids| {
        owner_user_ids
            .iter()
            .any(|owner_user_id| !owner_user_id.as_str().trim().is_empty())
    });
    let rows = if include_persisted_rows {
        query_feed_rows(
            db,
            &FeedRowsQueryInput {
                user_id: query.user_id.clone(),
                owner_user_ids: query.owner_user_ids.clone(),
                mode: FeedQueryMode::Lookup,
                search: String::new(),
                filters: query.filters.clone(),
                vip_list: if query.favorites_only {
                    query.favorite_user_ids.clone()
                } else {
                    Vec::new()
                },
                scoped_user_ids: query.scoped_user_ids.clone(),
                excluded_user_ids: query.excluded_user_ids.clone(),
                location_hidden_user_ids: query.location_hidden_user_ids.clone(),
                max_entries: query.max_rows,
                date_from: String::new(),
                date_to: String::new(),
                cursor: None,
            },
            None,
        )?
    } else {
        Vec::new()
    };
    // 合流行的 row id 来自各自账号的表，无法组成跨账号游标；前端过渡方案按
    // 每个账号独立持游标，因此这里不返回合并游标（由单账号查询负责翻页）。
    let persisted_cursor = if has_owner_scope {
        None
    } else {
        rows.last().and_then(feed_cursor_from_row)
    };
    let persisted_has_more = !has_owner_scope
        && include_persisted_rows
        && query.max_rows > 0
        && rows.len() >= query.max_rows as usize;
    let context = FeedLiveQueryParts {
        current_user_id: &query.user_id,
        owner_user_ids: query.owner_user_ids.as_deref(),
        filters: &query.filters,
        search: "",
        date_from: "",
        date_to: "",
        favorites_only: query.favorites_only,
        favorite_user_ids: &query.favorite_user_ids,
        scoped_user_ids: &query.scoped_user_ids,
        excluded_user_ids: &query.excluded_user_ids,
        location_hidden_user_ids: &query.location_hidden_user_ids,
        max_rows: query.max_rows,
    };
    let mut output = merge_feed_rows_with_live(rows, &live_entries, 0, context);
    output.max_sequence = watermark.max(output.max_sequence);
    output.persisted_cursor = persisted_cursor;
    output.persisted_has_more = persisted_has_more;
    Ok(output)
}

pub fn feed_search_query(
    db: &DatabaseService,
    query: FeedSearchQueryInput,
    live_entries: Vec<FeedLiveEntryInput>,
    watermark: i64,
    include_persisted_rows: bool,
) -> Result<FeedReadModelOutput, Error> {
    if query.favorites_only && query.favorite_user_ids.is_empty() {
        return Ok(FeedReadModelOutput {
            rows: Vec::new(),
            max_sequence: watermark,
            persisted_cursor: None,
            persisted_has_more: false,
        });
    }
    let rows = if include_persisted_rows {
        query_feed_rows(
            db,
            &FeedRowsQueryInput {
                user_id: query.user_id.clone(),
                owner_user_ids: query.owner_user_ids.clone(),
                mode: FeedQueryMode::Search,
                search: query.search.clone(),
                filters: query.filters.clone(),
                vip_list: if query.favorites_only {
                    query.favorite_user_ids.clone()
                } else {
                    Vec::new()
                },
                scoped_user_ids: query.scoped_user_ids.clone(),
                excluded_user_ids: query.excluded_user_ids.clone(),
                location_hidden_user_ids: query.location_hidden_user_ids.clone(),
                max_entries: query.max_rows,
                date_from: query.date_from.clone(),
                date_to: query.date_to.clone(),
                cursor: None,
            },
            None,
        )?
    } else {
        Vec::new()
    };
    let context = FeedLiveQueryParts {
        current_user_id: &query.user_id,
        owner_user_ids: query.owner_user_ids.as_deref(),
        filters: &query.filters,
        search: &query.search,
        date_from: &query.date_from,
        date_to: &query.date_to,
        favorites_only: query.favorites_only,
        favorite_user_ids: &query.favorite_user_ids,
        scoped_user_ids: &query.scoped_user_ids,
        excluded_user_ids: &query.excluded_user_ids,
        location_hidden_user_ids: &query.location_hidden_user_ids,
        max_rows: query.max_rows,
    };
    let mut output = merge_feed_rows_with_live(rows, &live_entries, 0, context);
    output.max_sequence = watermark.max(output.max_sequence);
    Ok(output)
}

const FEED_GPS_SOURCE_RANK: i64 = 60;
const FEED_ONLINE_OFFLINE_SOURCE_RANK: i64 = 50;
const FEED_GROUP_SOURCE_RANK: i64 = 45;
const FEED_MUTUAL_SOURCE_RANK: i64 = 44;
const FEED_STATUS_SOURCE_RANK: i64 = 40;
const FEED_AVATAR_SOURCE_RANK: i64 = 30;
const FEED_BIO_SOURCE_RANK: i64 = 20;

const FEED_GPS_PROJECTION: &str = "id, 60 AS source_rank, created_at, user_id, display_name, 'GPS' AS type, location, world_name, previous_location, time, group_name, NULL AS status, NULL AS status_description, NULL AS previous_status, NULL AS previous_status_description, NULL AS bio, NULL AS previous_bio, NULL AS owner_id, NULL AS avatar_name, NULL AS current_avatar_image_url, NULL AS current_avatar_thumbnail_image_url, NULL AS previous_current_avatar_image_url, NULL AS previous_current_avatar_thumbnail_image_url, NULL AS change_type, NULL AS friend_id, NULL AS friend_display_name";
const FEED_STATUS_PROJECTION: &str = "id, 40 AS source_rank, created_at, user_id, display_name, 'Status' AS type, NULL AS location, NULL AS world_name, NULL AS previous_location, NULL AS time, NULL AS group_name, status, status_description, previous_status, previous_status_description, NULL AS bio, NULL AS previous_bio, NULL AS owner_id, NULL AS avatar_name, NULL AS current_avatar_image_url, NULL AS current_avatar_thumbnail_image_url, NULL AS previous_current_avatar_image_url, NULL AS previous_current_avatar_thumbnail_image_url, NULL AS change_type, NULL AS friend_id, NULL AS friend_display_name";
const FEED_BIO_PROJECTION: &str = "id, 20 AS source_rank, created_at, user_id, display_name, 'Bio' AS type, NULL AS location, NULL AS world_name, NULL AS previous_location, NULL AS time, NULL AS group_name, NULL AS status, NULL AS status_description, NULL AS previous_status, NULL AS previous_status_description, bio, previous_bio, NULL AS owner_id, NULL AS avatar_name, NULL AS current_avatar_image_url, NULL AS current_avatar_thumbnail_image_url, NULL AS previous_current_avatar_image_url, NULL AS previous_current_avatar_thumbnail_image_url, NULL AS change_type, NULL AS friend_id, NULL AS friend_display_name";
const FEED_AVATAR_PROJECTION: &str = "id, 30 AS source_rank, created_at, user_id, display_name, 'Avatar' AS type, NULL AS location, NULL AS world_name, NULL AS previous_location, NULL AS time, NULL AS group_name, NULL AS status, NULL AS status_description, NULL AS previous_status, NULL AS previous_status_description, NULL AS bio, NULL AS previous_bio, owner_id, avatar_name, current_avatar_image_url, current_avatar_thumbnail_image_url, previous_current_avatar_image_url, previous_current_avatar_thumbnail_image_url, NULL AS change_type, NULL AS friend_id, NULL AS friend_display_name";
const FEED_ONLINE_OFFLINE_PROJECTION: &str = "id, 50 AS source_rank, created_at, user_id, display_name, type, location, world_name, NULL AS previous_location, time, group_name, NULL AS status, NULL AS status_description, NULL AS previous_status, NULL AS previous_status_description, NULL AS bio, NULL AS previous_bio, NULL AS owner_id, NULL AS avatar_name, NULL AS current_avatar_image_url, NULL AS current_avatar_thumbnail_image_url, NULL AS previous_current_avatar_image_url, NULL AS previous_current_avatar_thumbnail_image_url, NULL AS change_type, NULL AS friend_id, NULL AS friend_display_name";
const FEED_GROUP_PROJECTION: &str = "id, 45 AS source_rank, created_at, user_id, display_name, 'GroupChange' AS type, group_id AS location, NULL AS world_name, NULL AS previous_location, NULL AS time, group_name, NULL AS status, NULL AS status_description, NULL AS previous_status, NULL AS previous_status_description, NULL AS bio, NULL AS previous_bio, NULL AS owner_id, NULL AS avatar_name, NULL AS current_avatar_image_url, NULL AS current_avatar_thumbnail_image_url, NULL AS previous_current_avatar_image_url, NULL AS previous_current_avatar_thumbnail_image_url, change_type, NULL AS friend_id, NULL AS friend_display_name";
const FEED_MUTUAL_PROJECTION: &str = "id, 44 AS source_rank, created_at, user_id, display_name, 'MutualFriend' AS type, friend_id AS location, NULL AS world_name, NULL AS previous_location, NULL AS time, NULL AS group_name, NULL AS status, NULL AS status_description, NULL AS previous_status, NULL AS previous_status_description, NULL AS bio, NULL AS previous_bio, NULL AS owner_id, NULL AS avatar_name, NULL AS current_avatar_image_url, NULL AS current_avatar_thumbnail_image_url, NULL AS previous_current_avatar_image_url, NULL AS previous_current_avatar_thumbnail_image_url, NULL AS change_type, friend_id, friend_display_name";

struct FeedSelectOptions<'a> {
    source_rank: i64,
    where_sql: &'a str,
    cursor_source_rank: Option<i64>,
    order_sql: &'a str,
    created_at_expression: &'a str,
    cursor_created_at_expression: &'a str,
}

fn push_feed_select(
    selects: &mut Vec<String>,
    scope: &FeedOwnerScope,
    table_suffix: &str,
    projection: &str,
    options: FeedSelectOptions<'_>,
) {
    let cursor_sql = feed_cursor_condition(
        options.source_rank,
        options.cursor_source_rank,
        options.created_at_expression,
        options.cursor_created_at_expression,
    );
    let where_sql = options.where_sql;
    let order_sql = options.order_sql;
    let created_at_expression = options.created_at_expression;
    let user_prefix = &scope.prefix;
    let owner_column = &scope.owner_column;
    // owner_user_id 列：单账号模式为 NULL（与旧输出一致），合流模式为账号参数。
    selects.push(format!(
        "SELECT * FROM (SELECT {projection}, {owner_column} AS owner_user_id, {created_at_expression} AS created_at_sort FROM {user_prefix}_{table_suffix} WHERE {where_sql} {cursor_sql} ORDER BY {order_sql} LIMIT @per_table)"
    ));
}

fn feed_cursor_condition(
    source_rank: i64,
    cursor_source_rank: Option<i64>,
    created_at_expression: &str,
    cursor_created_at_expression: &str,
) -> String {
    let Some(cursor_source_rank) = cursor_source_rank else {
        return String::new();
    };
    match source_rank.cmp(&cursor_source_rank) {
        Ordering::Less => {
            format!("AND {created_at_expression} <= {cursor_created_at_expression}")
        }
        Ordering::Equal => format!(
            "AND ({created_at_expression}, id) < ({cursor_created_at_expression}, @cursor_row_id)"
        ),
        Ordering::Greater => {
            format!("AND {created_at_expression} < {cursor_created_at_expression}")
        }
    }
}

fn value_opt_string(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::Null => None,
        other => {
            let text = value_as_string(other);
            (!text.is_empty()).then_some(text)
        }
    }
}

fn value_opt_i64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(number) => number.as_i64(),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

fn row_opt_string(row: &[Value], index: usize) -> Option<String> {
    value_opt_string(row.get(index))
}

fn row_opt_i64(row: &[Value], index: usize) -> Option<i64> {
    value_opt_i64(row.get(index))
}

fn feed_row_from_unified_row(row: &[Value]) -> FeedRowOutput {
    FeedRowOutput {
        row_id: row_opt_i64(row, 0),
        source_rank: row_opt_i64(row, 1),
        created_at: row_opt_string(row, 2),
        user_id: row_opt_string(row, 3),
        display_name: row_opt_string(row, 4),
        r#type: row_opt_string(row, 5),
        location: row_opt_string(row, 6),
        world_name: row_opt_string(row, 7),
        previous_location: row_opt_string(row, 8),
        time: row_opt_i64(row, 9),
        group_name: row_opt_string(row, 10),
        status: row_opt_string(row, 11),
        status_description: row_opt_string(row, 12),
        previous_status: row_opt_string(row, 13),
        previous_status_description: row_opt_string(row, 14),
        bio: row_opt_string(row, 15),
        previous_bio: row_opt_string(row, 16),
        owner_id: row_opt_string(row, 17),
        avatar_name: row_opt_string(row, 18),
        current_avatar_image_url: row_opt_string(row, 19),
        current_avatar_thumbnail_image_url: row_opt_string(row, 20),
        current_avatar_tags: None,
        previous_owner_id: None,
        previous_avatar_name: None,
        previous_current_avatar_image_url: row_opt_string(row, 21),
        previous_current_avatar_thumbnail_image_url: row_opt_string(row, 22),
        previous_current_avatar_tags: None,
        // 单账号模式恒为 NULL；合流模式来自各账号分支的 owner 参数。
        owner_user_id: row_opt_string(row, 26),
        change_type: row_opt_string(row, 23),
        friend_id: row_opt_string(row, 24),
        friend_display_name: row_opt_string(row, 25),
    }
}

#[derive(Default)]
struct FeedFilterFlags {
    pub(crate) gps: bool,
    pub(crate) status: bool,
    pub(crate) bio: bool,
    pub(crate) avatar: bool,
    pub(crate) online: bool,
    pub(crate) offline: bool,
    pub(crate) group: bool,
    pub(crate) mutual: bool,
}

fn feed_filter_flags(filters: &[FeedFilter], include_profile: bool) -> FeedFilterFlags {
    // 空过滤（默认视图）打开除共同好友外的全部类别：
    // MutualFriend 只在被显式请求时才返回，避免 feed_mutual 行漏进默认视图
    // （前端 Feed UI 不认这一类：没有 key、图标与详情分支）。
    let mut flags = FeedFilterFlags {
        gps: true,
        status: include_profile,
        bio: include_profile,
        avatar: include_profile,
        online: true,
        offline: true,
        group: true,
        mutual: false,
    };
    if filters.is_empty() {
        return flags;
    }

    flags = FeedFilterFlags::default();
    for filter in filters {
        match filter {
            FeedFilter::Gps => flags.gps = true,
            FeedFilter::Status if include_profile => flags.status = true,
            FeedFilter::Bio if include_profile => flags.bio = true,
            FeedFilter::Avatar if include_profile => flags.avatar = true,
            FeedFilter::Online => flags.online = true,
            FeedFilter::Offline => flags.offline = true,
            FeedFilter::GroupChange => flags.group = true,
            FeedFilter::MutualFriend => flags.mutual = true,
            FeedFilter::Status | FeedFilter::Bio | FeedFilter::Avatar => {}
        }
    }
    flags
}

fn feed_base_columns() -> &'static str {
    "id, source_rank, created_at, user_id, display_name, type, location, world_name, previous_location, time, group_name, status, status_description, previous_status, previous_status_description, bio, previous_bio, owner_id, avatar_name, current_avatar_image_url, current_avatar_thumbnail_image_url, previous_current_avatar_image_url, previous_current_avatar_thumbnail_image_url, change_type, friend_id, friend_display_name, owner_user_id"
}

fn literal_like_pattern(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        if matches!(character, '\\' | '%' | '_') {
            escaped.push('\\');
        }
        escaped.push(character);
    }
    format!("%{escaped}%")
}

/// 合流去重键的 owner 前缀：仅合流模式启用。
///
/// 单账号模式（`include_owner = false`）保持旧键格式完全不变，避免实时条目
/// 与持久化行因一边带 owner、一边不带而无法互相替换；合流模式加入 owner，
/// 防止不同账号的同一事件（时间/用户/地点相同）被误去重。旧数据没有 owner
/// 标记时退化为不带前缀，读取侧保持宽容。
fn feed_row_owner_key(row: &FeedRowOutput, include_owner: bool) -> String {
    if !include_owner {
        return String::new();
    }
    match row.owner_user_id.as_deref().map(str::trim) {
        Some(owner_user_id) if !owner_user_id.is_empty() => format!("{owner_user_id}|"),
        _ => String::new(),
    }
}

fn feed_row_key(row: &FeedRowOutput, include_owner: bool) -> String {
    let entry_type = row.r#type.as_deref().unwrap_or_default();
    if let Some(row_id) = row.row_id {
        return format!(
            "row:{}{entry_type}:{row_id}",
            feed_row_owner_key(row, include_owner)
        );
    }

    feed_row_content_key(row, include_owner)
}

fn feed_cursor_from_row(row: &FeedRowOutput) -> Option<FeedCursorInput> {
    Some(FeedCursorInput {
        created_at: row.created_at.clone()?,
        source_rank: row.source_rank?,
        row_id: row.row_id?,
    })
}

fn feed_row_content_key(row: &FeedRowOutput, include_owner: bool) -> String {
    let entry_type = row.r#type.as_deref().unwrap_or_default();
    format!(
        "{}{entry_type}:{}:{}:{}",
        feed_row_owner_key(row, include_owner),
        row.created_at.as_deref().unwrap_or_default(),
        row.user_id.as_deref().unwrap_or_default(),
        row.location.as_deref().unwrap_or_default()
    )
}

fn merge_feed_rows_with_live(
    rows: Vec<FeedRowOutput>,
    live_entries: &[FeedLiveEntryInput],
    min_live_sequence: i64,
    context: FeedLiveQueryParts<'_>,
) -> FeedReadModelOutput {
    // 合流模式才把 owner 纳入去重键；单账号模式保持旧键格式（零回归）。
    let owner_keyed = context.owner_user_ids.is_some_and(|owner_user_ids| {
        owner_user_ids
            .iter()
            .any(|owner_user_id| !owner_user_id.as_str().trim().is_empty())
    });
    let matcher = FeedLiveQueryMatcher::from_parts(context);
    let mut max_sequence = min_live_sequence;
    let mut matching_entries = Vec::new();

    for live_entry in live_entries
        .iter()
        .filter(|entry| entry.sequence > min_live_sequence)
    {
        max_sequence = max_sequence.max(live_entry.sequence);
        if matcher.matches(&live_entry.entry) {
            matching_entries.push(FeedRowOutput::from(&live_entry.entry));
        }
    }

    let max_rows = if context.max_rows > 0 {
        context.max_rows as usize
    } else {
        rows.len().saturating_add(matching_entries.len())
    };
    let mut live_content_keys = HashSet::new();
    let mut persisted_row_keys = HashSet::new();
    let mut output_rows = Vec::new();

    for entry in matching_entries.into_iter().rev() {
        if live_content_keys.insert(feed_row_content_key(&entry, owner_keyed)) {
            output_rows.push(entry);
        }
    }
    for row in rows {
        if let Some(user_id) = row.user_id.as_ref() {
            if !matcher.matches_user_scope(user_id) {
                continue;
            }
        }
        if live_content_keys.contains(&feed_row_content_key(&row, owner_keyed)) {
            continue;
        }
        if persisted_row_keys.insert(feed_row_key(&row, owner_keyed)) {
            output_rows.push(row);
        }
    }
    output_rows.truncate(max_rows);

    FeedReadModelOutput {
        rows: output_rows,
        max_sequence,
        persisted_cursor: None,
        persisted_has_more: false,
    }
}

#[cfg(test)]
mod tests;
