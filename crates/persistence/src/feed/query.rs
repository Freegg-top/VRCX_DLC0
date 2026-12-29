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
///
/// 合流模式还带 `owner_rank` / `owner_count`：账号按 user id **降序**排位次
/// （与最终排序的 `owner_user_id DESC` 同向），把「位次 + 真实 row id」编码成
/// 全局 row id，游标因此跨账号唯一。
struct FeedOwnerScope {
    prefix: String,
    owner_column: String,
    /// 合流位次（0 = user id 最大的账号）；单账号模式为 `None`。
    owner_rank: Option<usize>,
    /// 本次查询的账号总数；单账号模式为 1。
    owner_count: usize,
    /// 合流模式编码全局 id 用的高位基址参数；单账号模式为空串。
    owner_base_column: String,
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
            owner_rank: None,
            owner_count: 1,
            owner_base_column: String::new(),
        }]);
    }

    // 位次必须与输入顺序无关：按 user id 降序排列，和最终排序里的
    // `owner_user_id DESC` 同向，编码后的全局 id 才能直接用 `id DESC` 比较。
    owners.sort_unstable_by(|left, right| right.cmp(left));
    let owner_count = owners.len();
    let mut scopes = Vec::with_capacity(owner_count);
    for (rank, owner_user_id) in owners.iter().enumerate() {
        let prefix = normalize_user_table_prefix(owner_user_id)?;
        ensure_realtime_tables(db, &prefix)?;
        let owner_column = format!("@feed_owner_{rank}");
        params.insert(owner_column.clone(), Value::String(owner_user_id.clone()));
        let owner_base_column = format!("@feed_owner_base_{rank}");
        params.insert(
            owner_base_column.clone(),
            Value::from(feed_owner_id_base(rank, owner_count)),
        );
        scopes.push(FeedOwnerScope {
            prefix,
            owner_column,
            owner_rank: Some(rank),
            owner_count,
            owner_base_column,
        });
    }
    Ok(scopes)
}

/// 合流模式的全局 id 步长（与好友日志聚合一致）：每个账号占一个 2^32 区间。
///
/// Feed 单表 row id 是 SQLite 自增 id，2^32 区间足够；账号数 × 2^32 仍远小于
/// JS 安全整数上限（2^53），前端可以直接把编码 id 当 number 用。
const FEED_OWNER_ID_STRIDE: i64 = 1 << 32;

/// 合流模式的全局 row id：高位 = 账号位次（user id 降序），低位 = 真实 row id。
///
/// 降序全局 id ≡ `owner_user_id DESC, id DESC`，与 SQL 的最终排序完全一致，
/// 因此「游标 row_id 降序比较」就等于「全局逻辑序比较」。
fn feed_global_row_id(owner_rank: usize, owner_count: usize, source_row_id: i64) -> i64 {
    (owner_count as i64 - 1 - owner_rank as i64) * FEED_OWNER_ID_STRIDE + source_row_id
}

/// 编码全局 id 的高位基址（即 owner_rank 对应的那一段区间起点）。
fn feed_owner_id_base(owner_rank: usize, owner_count: usize) -> i64 {
    feed_global_row_id(owner_rank, owner_count, 0)
}

/// 反解游标的全局 row id → (账号位次, 真实 row id)。
fn feed_global_row_id_decode(global_row_id: i64, owner_count: usize) -> (usize, i64) {
    let owner_count = owner_count.max(1) as i64;
    let reversed_rank = global_row_id.div_euclid(FEED_OWNER_ID_STRIDE);
    let rank = (owner_count - 1 - reversed_rank).clamp(0, owner_count - 1) as usize;
    (rank, global_row_id.rem_euclid(FEED_OWNER_ID_STRIDE))
}

/// 合流游标解出来的两项：类别位次 + 所属账号位次。
///
/// 时间和真实 row id 分别由 SQL 参数 `@cursor_created_at` /
/// `@cursor_source_row_id` 承载（分支条件里直接引用参数）。
#[derive(Clone, Debug)]
struct FeedMergedCursor {
    source_rank: i64,
    owner_rank: usize,
}

/// 单个 SELECT 分支使用的游标形态。
#[derive(Clone, Copy)]
enum FeedCursorSpec<'a> {
    /// 单账号：`row_id` 是真实 row id，已绑定 `@cursor_row_id`。
    Single { source_rank: i64 },
    /// 合流：`row_id` 是全局编码 id，按本分支的账号位次换算成自己的条件。
    Merged(&'a FeedMergedCursor),
}

fn query_feed_rows_page(
    db: &DatabaseService,
    query: &FeedRowsQueryInput,
    should_interrupt: Option<Box<dyn Fn() -> bool + Send + Sync>>,
) -> Result<FeedRowsPageOutput, Error> {
    let user_id = normalize_text(&query.user_id);
    let user_prefix = normalize_user_table_prefix(&user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;

    let mut params = HashMap::new();
    let max_entries = if query.max_entries > 0 {
        query.max_entries
    } else {
        500
    };
    // 多取一行探测 `has_more`：不靠「本页是否装满」猜。单账号模式只是多取，
    // 返回给调用方的行仍截断到 max_entries，行内容与历史实现逐字节一致。
    let page_limit = max_entries.saturating_add(1);
    params.insert("@limit".into(), Value::from(page_limit));
    params.insert("@per_table".into(), Value::from(page_limit));
    let owner_scopes =
        feed_owner_scopes(db, query.owner_user_ids.as_deref(), &user_id, &mut params)?;
    let merged = owner_scopes
        .first()
        .is_some_and(|scope| scope.owner_rank.is_some());
    let owner_count = owner_scopes
        .first()
        .map(|scope| scope.owner_count)
        .unwrap_or(1);
    let cursor = query
        .cursor
        .as_ref()
        .filter(|cursor| !cursor.created_at.trim().is_empty() && cursor.row_id > 0);
    let merged_cursor = if let Some(cursor) = cursor {
        params.insert(
            "@cursor_created_at".into(),
            Value::String(cursor.created_at.clone()),
        );
        if merged {
            let (owner_rank, source_row_id) = feed_global_row_id_decode(cursor.row_id, owner_count);
            params.insert("@cursor_source_row_id".into(), Value::from(source_row_id));
            Some(FeedMergedCursor {
                source_rank: cursor.source_rank,
                owner_rank,
            })
        } else {
            params.insert("@cursor_row_id".into(), Value::from(cursor.row_id));
            None
        }
    } else {
        None
    };
    // 单账号游标带真实 row id（已绑定 `@cursor_row_id`）；合流游标带解码后的
    // 位次与真实 row id，由每个分支各自换算成自己的条件。
    let cursor_spec = match (cursor, merged_cursor.as_ref()) {
        (Some(_), Some(merged_cursor)) => Some(FeedCursorSpec::Merged(merged_cursor)),
        (Some(cursor), None) => Some(FeedCursorSpec::Single {
            source_rank: cursor.source_rank,
        }),
        (None, _) => None,
    };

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
    let mutual_type_filter = flags.mutual_type_filter();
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
                    cursor: cursor_spec,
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
                    cursor: cursor_spec,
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
                        cursor: cursor_spec,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.any_mutual() {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_mutual",
                    FEED_MUTUAL_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_MUTUAL_SOURCE_RANK,
                        where_sql: &format!(
                        "friend_id LIKE @instance_like ESCAPE '\\' {mutual_type_filter} {date_query} {user_scope_query}"
                    ),
                        cursor: cursor_spec,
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
                        cursor: cursor_spec,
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
                        cursor: cursor_spec,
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
                        cursor: cursor_spec,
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
                        cursor: cursor_spec,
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
                        cursor: cursor_spec,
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
                        cursor: cursor_spec,
                        order_sql: &recent_order_sql,
                        created_at_expression,
                        cursor_created_at_expression,
                    },
                );
            }
            if flags.any_mutual() {
                push_feed_select(
                    &mut selects,
                    scope,
                    "feed_mutual",
                    FEED_MUTUAL_PROJECTION,
                    FeedSelectOptions {
                        source_rank: FEED_MUTUAL_SOURCE_RANK,
                        where_sql: &format!(
                            "1=1 {mutual_type_filter} {date_query} {user_scope_query}"
                        ),
                        cursor: cursor_spec,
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
                    cursor: cursor_spec,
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
                    cursor: cursor_spec,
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
                    cursor: cursor_spec,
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
                    cursor: cursor_spec,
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
                        cursor: cursor_spec,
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
                    cursor: cursor_spec,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
            if flags.any_mutual() {
                push_feed_select(
                &mut selects,
                scope,
                "feed_mutual",
                FEED_MUTUAL_PROJECTION,
                FeedSelectOptions {
                    source_rank: FEED_MUTUAL_SOURCE_RANK,
                    where_sql: &format!(
                        "(display_name LIKE @search_like ESCAPE '\\' OR friend_display_name LIKE @search_like ESCAPE '\\' OR friend_id LIKE @search_like ESCAPE '\\') {mutual_type_filter} {date_query} {user_scope_query}"
                    ),
                    cursor: cursor_spec,
                    order_sql: &recent_order_sql,
                    created_at_expression,
                    cursor_created_at_expression,
                },
            );
            }
        }
    }

    if selects.is_empty() {
        return Ok(FeedRowsPageOutput {
            rows: Vec::new(),
            cursor: None,
            has_more: false,
        });
    }

    // owner_user_id 作为最终排序的稳定兜底：合流时不同账号的行 id 会重复，
    // 单账号模式下该列为 NULL，排序结果与之前完全一致。
    //
    // 合流模式把每个分支的 id 加上高位基址（账号位次），输出成全局编码 id；
    // 真实 row id 以 `source_row_id` 列带回。排序键仍是
    // `created_at DESC, source_rank DESC, owner_user_id DESC, 真实 id DESC`，
    // 与单账号模式同构，也和编码 id 的降序完全一致。
    let (columns, order_sql) = if merged {
        (
            feed_merged_columns(),
            "created_at_sort DESC, source_rank DESC, owner_user_id DESC, source_row_id DESC",
        )
    } else {
        (
            feed_base_columns().to_string(),
            "created_at_sort DESC, source_rank DESC, owner_user_id DESC, id DESC",
        )
    };
    let sql = format!(
        "SELECT {columns} FROM ({}) ORDER BY {order_sql} LIMIT @limit",
        selects.join(" UNION ALL ")
    );
    let mut rows = match should_interrupt {
        Some(callback) => db.execute_interruptible(&sql, &params, callback),
        None => db.execute(&sql, &params),
    }?
    .iter()
    .map(|row| feed_row_from_unified_row(row))
    .collect::<Vec<_>>();

    // `page_limit` 多取的那一行只用于判断 has_more，不返回给调用方。
    let has_more = rows.len() > max_entries as usize;
    rows.truncate(max_entries as usize);
    let cursor = rows.last().and_then(feed_cursor_from_row);
    Ok(FeedRowsPageOutput {
        rows,
        cursor,
        has_more,
    })
}

/// `app__feed_rows_query`：一页结果（行 + 全局游标 + 真实 has_more）。
pub fn feed_rows_page_query(
    db: &DatabaseService,
    query: FeedRowsQueryInput,
) -> Result<FeedRowsPageOutput, Error> {
    query_feed_rows_page(db, &query, None)
}

/// 兼容旧调用方（MCP 工具等）：只取行，语义与历史实现一致。
pub fn feed_rows_query(
    db: &DatabaseService,
    query: FeedRowsQueryInput,
) -> Result<Vec<FeedRowOutput>, Error> {
    query_feed_rows_page(db, &query, None).map(|page| page.rows)
}

pub fn feed_rows_query_interruptible<F>(
    db: &DatabaseService,
    query: FeedRowsQueryInput,
    should_interrupt: F,
) -> Result<Vec<FeedRowOutput>, Error>
where
    F: Fn() -> bool + Send + Sync + 'static,
{
    query_feed_rows_page(db, &query, Some(Box::new(should_interrupt))).map(|page| page.rows)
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
    let page = if include_persisted_rows {
        query_feed_rows_page(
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
        FeedRowsPageOutput {
            rows: Vec::new(),
            cursor: None,
            has_more: false,
        }
    };
    let rows = page.rows;
    // 合流行的游标是跨账号的全局编码 id（见 `FeedCursorInput`），首页与
    // `app__feed_rows_query` 共用同一套游标：前端拿到就能往后翻。
    // 单账号模式沿用历史语义（`row_id` = 真实 id、has_more = 本页是否装满），
    // 逐字节零回归。
    let persisted_cursor = page.cursor;
    let persisted_has_more = if has_owner_scope {
        include_persisted_rows && page.has_more
    } else {
        include_persisted_rows && query.max_rows > 0 && rows.len() >= query.max_rows as usize
    };
    let live_entries = live_entries_within_page(&rows, live_entries, persisted_has_more);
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
        max_rows: 0,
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
        query_feed_rows_page(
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
        .rows
    } else {
        Vec::new()
    };
    let persisted_cursor = rows.last().and_then(feed_cursor_from_row);
    let persisted_has_more =
        include_persisted_rows && query.max_rows > 0 && rows.len() >= query.max_rows as usize;
    let live_entries = live_entries_within_page(&rows, live_entries, persisted_has_more);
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
        max_rows: 0,
    };
    let mut output = merge_feed_rows_with_live(rows, &live_entries, 0, context);
    output.max_sequence = watermark.max(output.max_sequence);
    output.persisted_cursor = persisted_cursor;
    output.persisted_has_more = persisted_has_more;
    Ok(output)
}

fn parse_feed_created_at(value: &str) -> Option<chrono::DateTime<chrono::FixedOffset>> {
    chrono::DateTime::parse_from_rfc3339(value).ok()
}

fn live_entries_within_page(
    rows: &[FeedRowOutput],
    live_entries: Vec<FeedLiveEntryInput>,
    persisted_has_more: bool,
) -> Vec<FeedLiveEntryInput> {
    let Some(boundary) = rows
        .last()
        .and_then(|row| row.created_at.as_deref())
        .and_then(parse_feed_created_at)
        .filter(|_| persisted_has_more)
    else {
        return live_entries;
    };
    live_entries
        .into_iter()
        .filter(|live| {
            parse_feed_created_at(live.entry.created_at())
                .is_none_or(|created_at| created_at >= boundary)
        })
        .collect()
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
const FEED_MUTUAL_PROJECTION: &str = "id, 44 AS source_rank, created_at, user_id, display_name, COALESCE(NULLIF(type, ''), 'MutualFriend') AS type, friend_id AS location, NULL AS world_name, NULL AS previous_location, NULL AS time, NULL AS group_name, NULL AS status, NULL AS status_description, NULL AS previous_status, NULL AS previous_status_description, NULL AS bio, NULL AS previous_bio, NULL AS owner_id, NULL AS avatar_name, NULL AS current_avatar_image_url, NULL AS current_avatar_thumbnail_image_url, NULL AS previous_current_avatar_image_url, NULL AS previous_current_avatar_thumbnail_image_url, NULL AS change_type, friend_id, friend_display_name";

struct FeedSelectOptions<'a> {
    source_rank: i64,
    where_sql: &'a str,
    cursor: Option<FeedCursorSpec<'a>>,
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
        scope.owner_rank,
        options.cursor,
        options.created_at_expression,
        options.cursor_created_at_expression,
    );
    let where_sql = options.where_sql;
    let order_sql = options.order_sql;
    let created_at_expression = options.created_at_expression;
    let user_prefix = &scope.prefix;
    let owner_column = &scope.owner_column;
    // owner_user_id 列：单账号模式为 NULL（与旧输出一致），合流模式为账号参数。
    //
    // 合流模式额外带两列：
    // - `owner_id_base`：该账号的全局 id 高位基址（账号位次编码）；
    // - `source_row_id`：真实 row id（全局 id 由外层 `id + owner_id_base` 拼出）。
    // 单账号模式不追加这两列，SQL 与历史实现逐字节一致。
    let merged_columns = match scope.owner_rank {
        Some(_) => format!(
            ", {owner_base_column} AS owner_id_base, id AS source_row_id",
            owner_base_column = scope.owner_base_column
        ),
        None => String::new(),
    };
    selects.push(format!(
        "SELECT * FROM (SELECT {projection}, {owner_column} AS owner_user_id, {created_at_expression} AS created_at_sort{merged_columns} FROM {user_prefix}_{table_suffix} WHERE {where_sql} {cursor_sql} ORDER BY {order_sql} LIMIT @per_table)"
    ));
}

/// 单个分支的游标条件（游标键：`created_at DESC, source_rank DESC, 账号位次 ASC, 真实 id DESC`）。
fn feed_cursor_condition(
    source_rank: i64,
    owner_rank: Option<usize>,
    cursor: Option<FeedCursorSpec<'_>>,
    created_at_expression: &str,
    cursor_created_at_expression: &str,
) -> String {
    let Some(cursor) = cursor else {
        return String::new();
    };
    match cursor {
        FeedCursorSpec::Merged(cursor) => feed_merged_cursor_condition(
            source_rank,
            owner_rank.unwrap_or_default(),
            cursor,
            created_at_expression,
            cursor_created_at_expression,
        ),
        FeedCursorSpec::Single {
            source_rank: cursor_source_rank,
        } => match source_rank.cmp(&cursor_source_rank) {
            Ordering::Less => {
                format!("AND {created_at_expression} <= {cursor_created_at_expression}")
            }
            Ordering::Equal => format!(
                "AND ({created_at_expression}, id) < ({cursor_created_at_expression}, @cursor_row_id)"
            ),
            Ordering::Greater => {
                format!("AND {created_at_expression} < {cursor_created_at_expression}")
            }
        },
    }
}

/// 合流分支的游标条件：把全局游标换算成「本分支还有哪些行排在游标之后」。
///
/// 全局序是 `created_at DESC, source_rank DESC, 账号位次 ASC, 真实 id DESC`：
/// - 类别位次比游标高（`source_rank > cursor.source_rank`）→ 该时间戳的行已排
///   在游标之前，只能取更早的时间戳；
/// - 类别位次比游标低 → 同一时间戳的行都还在后面，可以取 `<=`；
/// - 类别位次相同 → 再按账号位次细分：位次在游标之前（更早被返回）只取更早
///   时间戳，位次在游标之后取 `<=`，位次相同才用真实 id 做元组比较。
fn feed_merged_cursor_condition(
    source_rank: i64,
    owner_rank: usize,
    cursor: &FeedMergedCursor,
    created_at_expression: &str,
    cursor_created_at_expression: &str,
) -> String {
    let strict = format!("AND {created_at_expression} < {cursor_created_at_expression}");
    let inclusive = format!("AND {created_at_expression} <= {cursor_created_at_expression}");
    match source_rank.cmp(&cursor.source_rank) {
        Ordering::Greater => strict,
        Ordering::Less => inclusive,
        Ordering::Equal => match owner_rank.cmp(&cursor.owner_rank) {
            // 本账号在该时间戳的行已排进上一页。
            Ordering::Less => strict,
            // 本账号在该时间戳的行整批都还在下一页。
            Ordering::Greater => inclusive,
            // 同一账号同一时间戳：用真实 id 元组比较（游标走的是解码后的
            // 真实 row id，不是全局编码 id）。
            Ordering::Equal => format!(
                "AND ({created_at_expression}, id) < ({cursor_created_at_expression}, @cursor_source_row_id)"
            ),
        },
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
        // 合流模式额外带回真实 row id（第 28 列）；单账号模式没有这一列。
        source_row_id: row_opt_i64(row, 27),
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
    /// 关注玩家与我的好友建立关系（MutualFriend）。
    pub(crate) mutual_friend: bool,
    /// 我的两个好友成为好友（MutualFriendshipStart）。
    pub(crate) mutual_start: bool,
    /// 我的两个好友解除好友（MutualFriendshipEnd）。
    pub(crate) mutual_end: bool,
    /// 好友关闭共同好友展示（MutualOptOut）。
    pub(crate) mutual_opt_out: bool,
}

impl FeedFilterFlags {
    /// 四类共同好友事件任一被请求：只有此时才 union `feed_mutual` 分支。
    fn any_mutual(&self) -> bool {
        self.mutual_friend || self.mutual_start || self.mutual_end || self.mutual_opt_out
    }

    /// `feed_mutual` 的类别裁剪：`type` 列区分四类，旧行没有 type 时按
    /// MutualFriend 兜底（与 schema 迁移的回填语义一致）。四类全开时返回
    /// 空串（默认视图的 SQL 保持最简）。
    fn mutual_type_filter(&self) -> String {
        if self.mutual_friend && self.mutual_start && self.mutual_end && self.mutual_opt_out {
            return String::new();
        }
        let mut types = Vec::with_capacity(4);
        if self.mutual_friend {
            types.push("'MutualFriend'");
        }
        if self.mutual_start {
            types.push("'MutualFriendshipStart'");
        }
        if self.mutual_end {
            types.push("'MutualFriendshipEnd'");
        }
        if self.mutual_opt_out {
            types.push("'MutualOptOut'");
        }
        format!(
            "AND COALESCE(NULLIF(type, ''), 'MutualFriend') IN ({})",
            types.join(", ")
        )
    }
}

/// 空过滤（默认视图）放行全部类别——共同好友四类（关注玩家建立 /
/// 好友之间成为 / 好友之间解除 / 关闭共同好友展示）与其余类别一致，
/// 只有显式过滤时才按类别裁剪（2026-12-13，前端已支持这四类）。
fn feed_filter_flags(filters: &[FeedFilter], include_profile: bool) -> FeedFilterFlags {
    if filters.is_empty() {
        return FeedFilterFlags {
            gps: true,
            status: include_profile,
            bio: include_profile,
            avatar: include_profile,
            online: true,
            offline: true,
            group: true,
            mutual_friend: true,
            mutual_start: true,
            mutual_end: true,
            mutual_opt_out: true,
        };
    }

    let mut flags = FeedFilterFlags::default();
    for filter in filters {
        match filter {
            FeedFilter::Gps => flags.gps = true,
            FeedFilter::Status if include_profile => flags.status = true,
            FeedFilter::Bio if include_profile => flags.bio = true,
            FeedFilter::Avatar if include_profile => flags.avatar = true,
            FeedFilter::Online => flags.online = true,
            FeedFilter::Offline => flags.offline = true,
            FeedFilter::GroupChange => flags.group = true,
            FeedFilter::MutualFriend => flags.mutual_friend = true,
            FeedFilter::MutualFriendshipStart => flags.mutual_start = true,
            FeedFilter::MutualFriendshipEnd => flags.mutual_end = true,
            FeedFilter::MutualOptOut => flags.mutual_opt_out = true,
            FeedFilter::Status | FeedFilter::Bio | FeedFilter::Avatar => {}
        }
    }
    flags
}

fn feed_base_columns() -> &'static str {
    "id, source_rank, created_at, user_id, display_name, type, location, world_name, previous_location, time, group_name, status, status_description, previous_status, previous_status_description, bio, previous_bio, owner_id, avatar_name, current_avatar_image_url, current_avatar_thumbnail_image_url, previous_current_avatar_image_url, previous_current_avatar_thumbnail_image_url, change_type, friend_id, friend_display_name, owner_user_id"
}

/// 合流模式的输出列：第 0 列 `id` 换成全局编码 id，末尾追加真实 `source_row_id`。
///
/// 其余列顺序与 [`feed_base_columns`] 完全一致，因此行映射器可以按同一套位置
/// 索引读值（`source_row_id` 固定是最后一列）。
fn feed_merged_columns() -> String {
    let base = feed_base_columns();
    let rest = base
        .strip_prefix("id, ")
        .expect("feed base columns start with the row id");
    format!("id + owner_id_base AS id, {rest}, id AS source_row_id")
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

/// 内容去重键：`{owner?}{type}:{created_at}:{user_id}:{pair}`。
///
/// `pair` 对普通类别取 `location`（历史格式逐字节不变）；共同好友四类取
/// `friend_id`：同一玩家 A 在同一时刻可能有多条成对事件（A↔B、A↔C 同时
/// 建立），`location` 在实时行里可能为空，只有 B 能区分它们。前端
/// `feedLiveMergeService` 的 `feedRowContentKey` 必须对四类共同好友取
/// `friendId`（OptOut 无 B → 空串），格式与这里完全一致。
fn feed_row_content_key(row: &FeedRowOutput, include_owner: bool) -> String {
    let entry_type = row.r#type.as_deref().unwrap_or_default();
    let pair = if is_mutual_feed_type(entry_type) {
        row.friend_id.as_deref().unwrap_or_default()
    } else {
        row.location.as_deref().unwrap_or_default()
    };
    format!(
        "{}{entry_type}:{}:{}:{}",
        feed_row_owner_key(row, include_owner),
        row.created_at.as_deref().unwrap_or_default(),
        row.user_id.as_deref().unwrap_or_default(),
        pair
    )
}

/// 共同好友动态的四个类别（成对事件以 B 区分）。
pub(crate) fn is_mutual_feed_type(entry_type: &str) -> bool {
    matches!(
        entry_type,
        "MutualFriend" | "MutualFriendshipStart" | "MutualFriendshipEnd" | "MutualOptOut"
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
