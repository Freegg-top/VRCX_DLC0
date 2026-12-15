use std::collections::{HashMap, HashSet};

use serde_json::Value;
pub use vrcx_0_contracts::friend_log::{
    FriendLogCurrentEntryInput, FriendLogCurrentOutput, FriendLogDeleteOptionsInput,
    FriendLogHistoryEntryInput, FriendLogHistoryOutput, FriendLogHistoryQueryInput,
    FriendLogMutationResult, FriendLogReplaceOptionsInput, FriendLogUpsertOptionsInput,
};

use crate::common::{
    add_list_params, affected_count, normalize_text, row_i64, row_string, value_as_i64,
    value_to_i64, ParamsBuilder,
};
use crate::database::{DatabaseService, DatabaseWriteTransaction};
use crate::ownership::OwnerId;
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;
use vrcx_0_contracts::realtime::{FriendLogDelete, FriendLogUpsert};
use vrcx_0_core::friend_log::{
    plan_friend_log_upsert, FriendLogCurrent, FriendLogUpsertInput, FriendLogUpsertPlan,
};

pub fn friend_log_current_list(
    db: &DatabaseService,
    user_id: String,
) -> Result<Vec<FriendLogCurrentOutput>, Error> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    Ok(db
        .execute(
            &format!("SELECT user_id, display_name, trust_level, friend_number, COALESCE(avatar_url, ''), profile_json FROM {user_prefix}_friend_log_current ORDER BY friend_number ASC, display_name COLLATE NOCASE ASC, user_id ASC"),
            &Default::default(),
        )?
        .into_iter()
        .map(|row| FriendLogCurrentOutput {
            user_id: row_string(&row, 0),
            display_name: row_string(&row, 1),
            trust_level: row_string(&row, 2),
            friend_number: row_i64(&row, 3),
            avatar_url: row_string(&row, 4),
            profile_json: row
                .get(5)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string),
        })
        .filter(|row| !row.user_id.trim().is_empty())
        .collect())
}

/// 按官方好友序重编好友序号的结果。
///
/// - `total`：该账号名册表里的总行数；
/// - `renumbered`：命中官方好友序、拿到 `1..=N` 的行数（=N）。这是「落在
///   官方序号段里的行数」，**不是**改动行数；
/// - `appended`：没有出现在官方好友序里、被保留并接在 N 之后的旧行数；
/// - `changed`：序号真正被 UPDATE 的行数（含 `appended` 段里被重排的行）。
///   「序号已经正确」的行不计入——前端「调整了 N 位」应该显示这个值。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RenumberResult {
    pub total: i64,
    pub renumbered: i64,
    pub appended: i64,
    pub changed: i64,
}

/// 按官方好友序（`currentUser.friends` 的数组顺序）重编一个账号的好友序号。
///
/// 只动该账号自己的 `{prefix}_friend_log_current` 表，一个写事务内完成：
///
/// 1. `ordered_ids` 里**存在于表中**的 id：按出现顺序赋 `friend_number = 1..=N`
///    （重复 id 只取第一次出现的位置）；
/// 2. 表里**不在** `ordered_ids` 的行：保留，编号接在 N 之后，按它们当前的
///    `friend_number`（再按 `display_name`、`user_id`）保持相对顺序；
/// 3. 只更新序号真正变化的行，展示名 / 头像 / 档案一律不碰。
///
/// 空 `ordered_ids` 不报错：整表按现有顺序追加为 `1..=total`（结果与现状一致）。
/// 空的账号 id 直接拒绝——宁可不写也不能动到别的账号的表。
pub fn friend_log_current_renumber(
    db: &DatabaseService,
    user_id: String,
    ordered_ids: &[String],
) -> Result<RenumberResult, Error> {
    let owner_user_id = normalize_text(user_id);
    if owner_user_id.is_empty() {
        return Err(Error::Database(
            "Friend number repair requires an owner user id.".into(),
        ));
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    db.write_transaction(|tx| {
        let rows = tx.execute(
            &format!(
                "SELECT user_id, display_name, friend_number FROM {user_prefix}_friend_log_current"
            ),
            &Default::default(),
        )?;
        let mut existing: HashMap<String, (String, i64)> = HashMap::with_capacity(rows.len());
        for row in &rows {
            let friend_id = normalize_text(row_string(row, 0));
            if friend_id.is_empty() {
                continue;
            }
            existing.insert(friend_id, (row_string(row, 1), row_i64(row, 2)));
        }
        let total = existing.len() as i64;

        // 官方好友序里「确实在表中」的 id，按出现顺序去重。
        let mut ordered: Vec<&str> = Vec::with_capacity(ordered_ids.len());
        let mut ordered_seen: HashSet<&str> = HashSet::with_capacity(ordered_ids.len());
        for friend_id in ordered_ids {
            let friend_id = friend_id.trim();
            if friend_id.is_empty() || !existing.contains_key(friend_id) {
                continue;
            }
            if ordered_seen.insert(friend_id) {
                ordered.push(friend_id);
            }
        }
        let renumbered = ordered.len() as i64;

        // 表里有、官方序里没有的行：保号但排到队尾，相对顺序按库内
        // friend_number → display_name（忽略大小写）→ user_id。
        let mut appended: Vec<&str> = existing
            .keys()
            .filter(|friend_id| !ordered_seen.contains(friend_id.as_str()))
            .map(String::as_str)
            .collect();
        appended.sort_by(|left, right| {
            let (left_name, left_number) = &existing[*left];
            let (right_name, right_number) = &existing[*right];
            left_number
                .cmp(right_number)
                .then_with(|| left_name.to_lowercase().cmp(&right_name.to_lowercase()))
                .then_with(|| left.cmp(right))
        });

        let mut changed = 0i64;
        for (index, friend_id) in ordered.iter().enumerate() {
            let target = index as i64 + 1;
            if existing[*friend_id].1 != target {
                update_friend_number(tx, &user_prefix, friend_id, target)?;
                changed += 1;
            }
        }
        for (offset, friend_id) in appended.iter().enumerate() {
            let target = renumbered + offset as i64 + 1;
            if existing[*friend_id].1 != target {
                update_friend_number(tx, &user_prefix, friend_id, target)?;
                changed += 1;
            }
        }
        tracing::info!(
            user_id = %owner_user_id,
            total,
            renumbered,
            appended = appended.len(),
            changed,
            "friend numbers renumbered to the official friend order"
        );
        Ok(RenumberResult {
            total,
            renumbered,
            appended: appended.len() as i64,
            changed,
        })
    })
}

fn update_friend_number(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    friend_id: &str,
    friend_number: i64,
) -> Result<(), Error> {
    tx.execute_non_query(
        &format!("UPDATE {user_prefix}_friend_log_current SET friend_number = @friend_number WHERE user_id = @user_id"),
        &ParamsBuilder::new()
            .set("friend_number", friend_number)
            .set("user_id", friend_id)
            .build(),
    )?;
    Ok(())
}

/// Current display names for a specific set of friend user ids. Scoped to the
/// requested ids so callers that only need to relabel a handful of rows do not
/// load and materialize the entire friend roster.
pub fn friend_display_names(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    user_ids: &[String],
) -> Result<HashMap<String, String>, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    if owner_user_id.is_empty() || user_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let mut placeholders = Vec::with_capacity(user_ids.len());
    let mut params = ParamsBuilder::new();
    for (index, user_id) in user_ids.iter().enumerate() {
        let key = format!("u{index}");
        placeholders.push(format!("@{key}"));
        params = params.set(&key, user_id.clone());
    }
    let sql = format!(
        "SELECT user_id, display_name FROM {user_prefix}_friend_log_current WHERE user_id IN ({})",
        placeholders.join(", ")
    );
    let mut names = HashMap::new();
    for row in db.execute(&sql, &params.build())? {
        let user_id = row_string(&row, 0);
        if !user_id.is_empty() {
            names.insert(user_id, row_string(&row, 1));
        }
    }
    Ok(names)
}

/// 每个好友最近一次 `Friend` 事件的时间（`user_id → created_at`）。
///
/// 只包含历史表里出现过 `Friend` 事件的好友；同一好友被删过又重新加回时
/// `MAX(created_at)` 取最近一次事件时间（当前这段好友关系的建立时间）。
/// 没有 `Friend` 事件的好友不在结果里，由调用方按好友数组顺序兜底。
pub fn friend_log_latest_friend_event_times(
    db: &DatabaseService,
    user_id: String,
) -> Result<HashMap<String, String>, Error> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Ok(HashMap::new());
    }
    let user_prefix = normalize_user_table_prefix(&user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    Ok(db
        .execute(
            &format!(
                "SELECT user_id, MAX(created_at) FROM {user_prefix}_friend_log_history WHERE type = 'Friend' AND TRIM(user_id) <> '' GROUP BY user_id"
            ),
            &Default::default(),
        )?
        .into_iter()
        .filter_map(|row| {
            let friend_id = normalize_text(row_string(&row, 0));
            let created_at = normalize_text(row_string(&row, 1));
            (!friend_id.is_empty() && !created_at.is_empty())
                .then_some((friend_id, created_at))
        })
        .collect())
}

pub fn friend_log_history_query(
    db: &DatabaseService,
    query: FriendLogHistoryQueryInput,
) -> Result<Vec<FriendLogHistoryOutput>, Error> {
    let user_id = normalize_text(query.user_id);
    if user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let mut clauses = vec!["TRIM(user_id) <> ''".to_string()];
    let mut db_params = HashMap::new();
    let target_user_id = normalize_text(query.target_user_id);
    if !target_user_id.is_empty() {
        clauses.push("user_id = @user_id".to_string());
        db_params.insert("@user_id".into(), Value::String(target_user_id));
    }
    let types = query
        .types
        .into_iter()
        .map(normalize_text)
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    let type_placeholders = add_list_params(&mut db_params, &types, "friend_log_type");
    if !type_placeholders.is_empty() {
        clauses.push(format!("type IN ({})", type_placeholders.join(", ")));
    }
    let excluded_placeholders = add_list_params(
        &mut db_params,
        &query.excluded_types,
        "excluded_friend_log_type",
    );
    if !excluded_placeholders.is_empty() {
        clauses.push(format!(
            "type NOT IN ({})",
            excluded_placeholders.join(", ")
        ));
    }
    if !query.date_from.is_empty() {
        clauses.push("julianday(created_at) >= julianday(@date_from)".into());
        db_params.insert("@date_from".into(), Value::String(query.date_from));
    }
    if !query.date_to.is_empty() {
        clauses.push("julianday(created_at) <= julianday(@date_to)".into());
        db_params.insert("@date_to".into(), Value::String(query.date_to));
    }
    let paged = query.limit.is_some() || query.cursor.is_some();
    if let Some(cursor) = query.cursor {
        clauses.push("(COALESCE(julianday(created_at), 0), id) < (COALESCE(julianday(@cursor_date), 0), @cursor_id)".into());
        db_params.insert("@cursor_date".into(), Value::String(cursor.created_at));
        db_params.insert("@cursor_id".into(), Value::from(cursor.row_id));
    }
    let limit_sql = if let Some(limit) = query.limit {
        db_params.insert("@limit".into(), Value::from(limit.max(1)));
        " LIMIT @limit"
    } else {
        ""
    };
    let order_sql = if paged {
        "COALESCE(julianday(created_at), 0) DESC, id DESC"
    } else {
        "created_at DESC, id DESC"
    };
    let where_sql = format!(" WHERE {}", clauses.join(" AND "));
    Ok(db
        .execute(
            &format!("SELECT id, created_at, type, user_id, display_name, previous_display_name, trust_level, previous_trust_level, friend_number FROM {user_prefix}_friend_log_history{where_sql} ORDER BY {order_sql}{limit_sql}"),
            &db_params,
        )?
        .into_iter()
        .map(|row| FriendLogHistoryOutput {
            row_id: row_i64(&row, 0),
            created_at: row_string(&row, 1),
            r#type: row_string(&row, 2),
            user_id: row_string(&row, 3),
            display_name: row_string(&row, 4),
            previous_display_name: row_string(&row, 5),
            trust_level: row_string(&row, 6),
            previous_trust_level: row_string(&row, 7),
            friend_number: row_i64(&row, 8),
        })
        .filter(|row| !row.user_id.trim().is_empty())
        .collect())
}

pub fn friend_log_replace_current(
    db: &DatabaseService,
    user_id: String,
    entries: Vec<FriendLogCurrentEntryInput>,
    options: FriendLogReplaceOptionsInput,
) -> Result<FriendLogMutationResult, Error> {
    let owner_user_id = normalize_text(&user_id);
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let history_count = db.write_transaction(|tx| {
        let existing_numbers = existing_friend_numbers(tx, &user_prefix)?;
        let mut written_history_count = 0;
        for entry in &options.history_entries {
            let target_user_id = normalize_text(&entry.user_id);
            if target_user_id.is_empty() {
                continue;
            }
            let affected = tx.execute_non_query(
                &format!("DELETE FROM {user_prefix}_friend_log_current WHERE user_id = @user_id"),
                &ParamsBuilder::new().set("user_id", target_user_id).build(),
            )?;
            if affected > 0 {
                add_friend_log_history_entry(tx, &user_prefix, entry)?;
                written_history_count += 1;
            }
        }
        for entry in &options.added_history_entries {
            let target_user_id = normalize_text(&entry.user_id);
            if target_user_id.is_empty() {
                continue;
            }
            let existing_rows = tx.execute(
                &format!("SELECT user_id FROM {user_prefix}_friend_log_current WHERE user_id = @user_id LIMIT 1"),
                &ParamsBuilder::new().set("user_id", target_user_id).build(),
            )?;
            if existing_rows.is_empty() {
                add_friend_log_history_entry(tx, &user_prefix, entry)?;
                written_history_count += 1;
            }
        }
        // 号段保护：整表 replace 是「重建名册」，不是「重排序号」。
        // 老库迁来的行必须保留库内 friend_number（用户看到的好友序号就是
        // 按它排的），只有新行才分配新号——与实时写入路径同一个
        // `next_friend_number()`（MAX(current, history) + 1，单调递增）。
        let mut next_number = next_friend_number(tx, &user_prefix)?;
        tx.execute_non_query(
            &format!("DELETE FROM {user_prefix}_friend_log_current"),
            &Default::default(),
        )?;
        for entry in &entries {
            let target_user_id = normalize_text(&entry.user_id);
            if target_user_id.is_empty() {
                continue;
            }
            let friend_number = match existing_numbers
                .get(&target_user_id)
                .copied()
                .filter(|friend_number| *friend_number > 0)
            {
                Some(friend_number) => friend_number,
                None => {
                    let incoming = value_as_i64(&entry.friend_number);
                    // 显式传入的序号只对「库里没有这一行」的新行生效；
                    // 已有行即使库内序号是 0（旧导入）也重新分配，避免
                    // 外部临时序号把 0 行钉死在错误的号上。
                    if incoming > 0 && !existing_numbers.contains_key(&target_user_id) {
                        incoming
                    } else {
                        let allocated = next_number;
                        next_number = next_number.saturating_add(1);
                        allocated
                    }
                }
            };
            tx.execute_non_query(
                &format!("INSERT OR REPLACE INTO {user_prefix}_friend_log_current (user_id, display_name, trust_level, friend_number, avatar_url, profile_json) VALUES (@user_id, @display_name, @trust_level, @friend_number, @avatar_url, @profile_json)"),
                &ParamsBuilder::new()
                    .set("user_id", target_user_id)
                    .set("display_name", entry.display_name.clone())
                    .set("trust_level", current_friend_trust_level(entry))
                    .set("friend_number", friend_number)
                    .set("avatar_url", entry.avatar_url.clone())
                    // 基线 replace 是全量重建名册：没有档案信息就写 NULL（该行原本也不存在）。
                    .set(
                        "profile_json",
                        entry
                            .profile_json
                            .clone()
                            .map(|value| value.trim().to_string())
                            .filter(|value| !value.is_empty()),
                    )
                    .build(),
            )?;
        }
        Ok::<i64, crate::Error>(written_history_count)
    })?;
    Ok(FriendLogMutationResult {
        user_id: owner_user_id,
        target_user_id: String::new(),
        count: entries.len() as i64,
        inserted: None,
        history_count,
    })
}

pub fn friend_log_delete_current_array(
    db: &DatabaseService,
    user_id: String,
    target_user_ids: Vec<String>,
    options: FriendLogDeleteOptionsInput,
) -> Result<FriendLogMutationResult, Error> {
    let owner_user_id = normalize_text(&user_id);
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let normalized_ids: Vec<String> = target_user_ids
        .into_iter()
        .map(normalize_text)
        .filter(|value| !value.is_empty())
        .collect();
    if normalized_ids.is_empty() {
        return Ok(FriendLogMutationResult {
            user_id: owner_user_id,
            target_user_id: String::new(),
            count: 0,
            inserted: None,
            history_count: 0,
        });
    }
    let result = db.write_transaction(|tx| {
        let mut deleted_count = 0;
        let mut written_history_count = 0;
        for target_user_id in &normalized_ids {
            let affected = tx.execute_non_query(
                &format!("DELETE FROM {user_prefix}_friend_log_current WHERE user_id = @user_id"),
                &ParamsBuilder::new()
                    .set("user_id", target_user_id.clone())
                    .build(),
            )?;
            if affected > 0 {
                deleted_count += affected;
                if let Some(entry) = options
                    .history_entries
                    .iter()
                    .find(|entry| normalize_text(&entry.user_id) == *target_user_id)
                {
                    add_friend_log_history_entry(tx, &user_prefix, entry)?;
                    written_history_count += 1;
                }
            }
        }
        Ok::<(i64, i64), crate::Error>((deleted_count, written_history_count))
    })?;
    Ok(FriendLogMutationResult {
        user_id: owner_user_id,
        target_user_id: String::new(),
        count: result.0,
        inserted: None,
        history_count: result.1,
    })
}

pub fn friend_log_upsert_current(
    db: &DatabaseService,
    user_id: String,
    entry: FriendLogCurrentEntryInput,
    options: FriendLogUpsertOptionsInput,
) -> Result<FriendLogMutationResult, Error> {
    let owner_user_id = normalize_text(&user_id);
    let target_user_id = normalize_text(&entry.user_id);
    if target_user_id.is_empty() {
        return Ok(FriendLogMutationResult {
            user_id: owner_user_id,
            target_user_id: String::new(),
            count: 0,
            inserted: Some(false),
            history_count: 0,
        });
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let result = db.write_transaction(|tx| {
        let Some(written) = write_friend_log_current(
            tx,
            &user_prefix,
            FriendLogUpsertInput {
                target_user_id: &target_user_id,
                display_name: &entry.display_name,
                trust_level: entry.trust_level.as_deref().unwrap_or_default(),
                friend_number: value_as_i64(&entry.friend_number),
                avatar_url: &entry.avatar_url,
                profile_json: entry.profile_json.as_deref(),
                force_history: options.force_history,
            },
        )?
        else {
            return Ok::<(bool, i64), crate::Error>((false, 0));
        };
        let mut history_count = 0;
        if let Some(history_entry) = options
            .history_entry
            .as_ref()
            .filter(|_| written.inserted || options.force_history)
        {
            let mut history_entry = history_entry.clone();
            history_entry.user_id = target_user_id.clone();
            if history_entry.trust_level.trim().is_empty() {
                history_entry.trust_level = written.plan.trust_level.clone();
            }
            if value_as_i64(&history_entry.friend_number) <= 0 {
                history_entry.friend_number = Value::from(written.plan.friend_number);
            }
            add_friend_log_history_entry(tx, &user_prefix, &history_entry)?;
            history_count = 1;
        }
        Ok((written.inserted, history_count))
    })?;
    Ok(FriendLogMutationResult {
        user_id: owner_user_id,
        target_user_id,
        count: 1,
        inserted: Some(result.0),
        history_count: result.1,
    })
}

pub fn friend_log_history_add(
    db: &DatabaseService,
    user_id: String,
    entries: Vec<FriendLogHistoryEntryInput>,
) -> Result<i64, Error> {
    let user_prefix = normalize_user_table_prefix(&user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let count = db.write_transaction(|tx| {
        let mut written_count = 0;
        for entry in &entries {
            if entry.r#type.trim().is_empty() || entry.user_id.trim().is_empty() {
                continue;
            }
            let affected = tx.execute_non_query(
                &format!("INSERT OR IGNORE INTO {user_prefix}_friend_log_history (created_at, type, user_id, display_name, previous_display_name, trust_level, previous_trust_level, friend_number) VALUES (@created_at, @type, @user_id, @display_name, @previous_display_name, @trust_level, @previous_trust_level, @friend_number)"),
                &ParamsBuilder::new()
                    .set("created_at", entry.created_at.clone())
                    .set("type", entry.r#type.clone())
                    .set("user_id", normalize_text(&entry.user_id))
                    .set("display_name", entry.display_name.clone())
                    .set("previous_display_name", entry.previous_display_name.clone())
                    .set("trust_level", entry.trust_level.clone())
                    .set("previous_trust_level", entry.previous_trust_level.clone())
                    .set("friend_number", value_as_i64(&entry.friend_number))
                    .build(),
            )?;
            written_count += affected;
        }
        Ok::<i64, crate::Error>(written_count)
    })?;
    Ok(count)
}

pub fn friend_log_history_delete(
    db: &DatabaseService,
    user_id: String,
    entry: FriendLogHistoryEntryInput,
) -> Result<i64, Error> {
    let user_prefix = normalize_user_table_prefix(&user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let row_id = value_as_i64(&entry.row_id);
    if row_id > 0 {
        return db.execute_non_query(
            &format!("DELETE FROM {user_prefix}_friend_log_history WHERE id = @row_id"),
            &ParamsBuilder::new().set("row_id", row_id).build(),
        );
    }
    db.execute_non_query(
        &format!("DELETE FROM {user_prefix}_friend_log_history WHERE created_at = @created_at AND type = @type AND user_id = @user_id"),
        &ParamsBuilder::new()
            .set("created_at", entry.created_at)
            .set("type", entry.r#type)
            .set("user_id", normalize_text(entry.user_id))
        .build(),
    )
}

pub(crate) fn add_friend_log_history_entry(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    entry: &FriendLogHistoryEntryInput,
) -> Result<(), crate::Error> {
    if entry.r#type.trim().is_empty() || entry.user_id.trim().is_empty() {
        return Ok(());
    }
    tx.execute_non_query(
        &format!("INSERT INTO {user_prefix}_friend_log_history (created_at, type, user_id, display_name, previous_display_name, trust_level, previous_trust_level, friend_number) VALUES (@created_at, @type, @user_id, @display_name, @previous_display_name, @trust_level, @previous_trust_level, @friend_number)"),
        &ParamsBuilder::new()
            .set("created_at", entry.created_at.clone())
            .set("type", entry.r#type.clone())
            .set("user_id", normalize_text(&entry.user_id))
            .set("display_name", entry.display_name.clone())
            .set("previous_display_name", entry.previous_display_name.clone())
            .set("trust_level", entry.trust_level.clone())
            .set("previous_trust_level", entry.previous_trust_level.clone())
            .set("friend_number", value_as_i64(&entry.friend_number))
            .build(),
    )?;
    Ok(())
}

pub(crate) fn current_friend_trust_level(entry: &FriendLogCurrentEntryInput) -> String {
    entry
        .trust_level
        .clone()
        .unwrap_or_else(|| "Visitor".to_string())
}

struct FriendLogHistoryEntry<'a> {
    created_at: &'a str,
    entry_type: &'a str,
    user_id: &'a str,
    display_name: &'a str,
    previous_display_name: &'a str,
    trust_level: &'a str,
    previous_trust_level: &'a str,
    friend_number: i64,
}

pub(crate) struct WrittenFriendLogCurrent {
    pub(crate) plan: FriendLogUpsertPlan,
    pub(crate) inserted: bool,
    pub(crate) affected: u64,
}

/// 一次实时好友日志写库的行数口径。
///
/// `affected` 沿用历史行为（名册行 upsert/update + 历史行的总影响行数），
/// `history` 只统计真正插入 `{prefix}_friend_log_history` 的行数。
pub(crate) struct FriendLogWriteCounts {
    pub(crate) affected: u64,
    pub(crate) history: u64,
}

pub(crate) fn write_friend_log_current(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    entry: FriendLogUpsertInput<'_>,
) -> Result<Option<WrittenFriendLogCurrent>, Error> {
    let target_user_id = normalize_text(entry.target_user_id);
    if target_user_id.is_empty() {
        return Ok(None);
    }
    let existing_rows = tx.execute(
        &format!(
            "SELECT user_id, display_name, trust_level, friend_number, COALESCE(avatar_url, ''), profile_json FROM {user_prefix}_friend_log_current WHERE user_id = @user_id LIMIT 1"
        ),
        &ParamsBuilder::new().set("user_id", target_user_id).build(),
    )?;
    let existing = existing_rows
        .first()
        .map(|row| existing_friend_log_row(row));
    let Some(plan) = plan_friend_log_upsert(
        entry,
        existing.as_ref().map(|existing| FriendLogCurrent {
            display_name: &existing.display_name,
            trust_level: &existing.trust_level,
            friend_number: existing.friend_number,
            avatar_url: &existing.avatar_url,
            profile_json: existing.profile_json.as_deref(),
        }),
        || next_friend_number(tx, user_prefix),
    )?
    else {
        return Ok(None);
    };
    let params = ParamsBuilder::new()
        .set("user_id", plan.user_id.clone())
        .set("display_name", plan.display_name.clone())
        .set("trust_level", plan.trust_level.clone())
        .set("friend_number", plan.friend_number)
        .set("avatar_url", plan.avatar_url.clone())
        .set("profile_json", plan.profile_json.clone())
        .build();
    let insert_count = tx.execute_non_query(
        &format!(
            "INSERT OR IGNORE INTO {user_prefix}_friend_log_current (user_id, display_name, trust_level, friend_number, avatar_url, profile_json) VALUES (@user_id, @display_name, @trust_level, @friend_number, @avatar_url, @profile_json)"
        ),
        &params,
    )?;
    let inserted = insert_count > 0;
    let mut affected = affected_count(insert_count);
    if !inserted {
        // 头像空串不覆盖：plan 已在合并阶段沿用旧值，这里再用 CASE 防御
        // 直接调用方传入的空串，避免把已有头像清掉。
        // 档案 JSON 同款语义：NULL / 空串不覆盖，保留最后一次已知档案。
        affected = affected.saturating_add(affected_count(tx.execute_non_query(
            &format!(
                "UPDATE {user_prefix}_friend_log_current SET display_name = @display_name, trust_level = @trust_level, friend_number = CASE WHEN @friend_number > 0 THEN @friend_number ELSE friend_number END, avatar_url = CASE WHEN @avatar_url <> '' THEN @avatar_url ELSE avatar_url END, profile_json = CASE WHEN @profile_json IS NOT NULL AND @profile_json <> '' THEN @profile_json ELSE profile_json END WHERE user_id = @user_id"
            ),
            &params,
        )?));
    }
    Ok(Some(WrittenFriendLogCurrent {
        plan,
        inserted,
        affected,
    }))
}

pub(crate) fn upsert_friend_log_current(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    entry: &FriendLogUpsert,
) -> Result<FriendLogWriteCounts, Error> {
    let Some(WrittenFriendLogCurrent {
        plan, mut affected, ..
    }) = write_friend_log_current(
        tx,
        user_prefix,
        FriendLogUpsertInput {
            target_user_id: &entry.target_user_id,
            display_name: &entry.display_name,
            trust_level: &entry.trust_level,
            friend_number: entry.friend_number,
            avatar_url: &entry.avatar_url,
            profile_json: entry.profile_json.as_deref(),
            force_history: entry.force_history,
        },
    )?
    else {
        return Ok(FriendLogWriteCounts {
            affected: 0,
            history: 0,
        });
    };
    let mut history: u64 = 0;
    for planned in &plan.history {
        let written = add_friend_log_history(
            tx,
            user_prefix,
            &FriendLogHistoryEntry {
                created_at: &entry.created_at,
                entry_type: planned.entry_type,
                user_id: &plan.user_id,
                display_name: &plan.display_name,
                previous_display_name: &planned.previous_display_name,
                trust_level: &plan.trust_level,
                previous_trust_level: &planned.previous_trust_level,
                friend_number: plan.friend_number,
            },
        )?;
        affected = affected.saturating_add(written);
        history = history.saturating_add(written);
    }
    Ok(FriendLogWriteCounts { affected, history })
}

pub(crate) fn delete_friend_log_current(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    entry: &FriendLogDelete,
) -> Result<FriendLogWriteCounts, Error> {
    let target_user_id = normalize_text(&entry.target_user_id);
    if target_user_id.is_empty() {
        return Ok(FriendLogWriteCounts {
            affected: 0,
            history: 0,
        });
    }
    let existing_rows = tx.execute(
        &format!(
            "SELECT user_id, display_name, trust_level, friend_number, COALESCE(avatar_url, ''), profile_json FROM {user_prefix}_friend_log_current WHERE user_id = @user_id LIMIT 1"
        ),
        &ParamsBuilder::new().set("user_id", target_user_id.clone()).build(),
    )?;
    let Some(existing) = existing_rows
        .first()
        .map(|row| existing_friend_log_row(row))
    else {
        return Ok(FriendLogWriteCounts {
            affected: 0,
            history: 0,
        });
    };
    let deleted = tx.execute_non_query(
        &format!("DELETE FROM {user_prefix}_friend_log_current WHERE user_id = @user_id"),
        &ParamsBuilder::new().set("user_id", target_user_id).build(),
    )?;
    let mut affected = affected_count(deleted);
    let mut history: u64 = 0;
    if deleted > 0 {
        let written = add_friend_log_history(
            tx,
            user_prefix,
            &FriendLogHistoryEntry {
                created_at: &entry.created_at,
                entry_type: "Unfriend",
                user_id: &existing.user_id,
                display_name: &existing.display_name,
                previous_display_name: "",
                trust_level: &existing.trust_level,
                previous_trust_level: "",
                friend_number: existing.friend_number,
            },
        )?;
        affected = affected.saturating_add(written);
        history = history.saturating_add(written);
    }
    Ok(FriendLogWriteCounts { affected, history })
}

fn add_friend_log_history(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    entry: &FriendLogHistoryEntry<'_>,
) -> Result<u64, Error> {
    tx.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_friend_log_history (created_at, type, user_id, display_name, previous_display_name, trust_level, previous_trust_level, friend_number) VALUES (@created_at, @type, @user_id, @display_name, @previous_display_name, @trust_level, @previous_trust_level, @friend_number)"
        ),
        &ParamsBuilder::new()
            .set("created_at", entry.created_at)
            .set("type", entry.entry_type)
            .set("user_id", entry.user_id)
            .set("display_name", entry.display_name)
            .set("previous_display_name", entry.previous_display_name)
            .set("trust_level", entry.trust_level)
            .set("previous_trust_level", entry.previous_trust_level)
            .set("friend_number", entry.friend_number)
            .build(),
    )
    .map(affected_count)
}

/// 名册现有行 → 库内序号（`user_id → friend_number`）。
///
/// 全量 replace 前的号段保护用：已有行保号，新行才分配。
fn existing_friend_numbers(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
) -> Result<HashMap<String, i64>, Error> {
    Ok(tx
        .execute(
            &format!("SELECT user_id, friend_number FROM {user_prefix}_friend_log_current"),
            &Default::default(),
        )?
        .into_iter()
        .filter_map(|row| {
            let user_id = normalize_text(row_string(&row, 0));
            if user_id.is_empty() {
                return None;
            }
            Some((user_id, row_i64(&row, 1)))
        })
        .collect())
}

fn next_friend_number(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
) -> Result<i64, Error> {
    let rows = tx.execute(
        &format!(
            "SELECT MAX(COALESCE((SELECT MAX(friend_number) FROM {user_prefix}_friend_log_current), 0), COALESCE((SELECT MAX(friend_number) FROM {user_prefix}_friend_log_history), 0)), (SELECT COUNT(*) FROM {user_prefix}_friend_log_current)"
        ),
        &Default::default(),
    )?;
    let max_number = rows
        .first()
        .and_then(|row| row.first())
        .and_then(value_to_i64)
        .unwrap_or(0);
    let count = rows
        .first()
        .and_then(|row| row.get(1))
        .and_then(value_to_i64)
        .unwrap_or(0);
    Ok(if max_number > 0 {
        max_number + 1
    } else {
        count + 1
    })
}

fn existing_friend_log_row(row: &[Value]) -> FriendLogCurrentOutput {
    FriendLogCurrentOutput {
        user_id: row
            .first()
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        display_name: row.get(1).and_then(Value::as_str).unwrap_or("").to_string(),
        trust_level: row
            .get(2)
            .and_then(Value::as_str)
            .unwrap_or("Visitor")
            .to_string(),
        friend_number: row.get(3).and_then(value_to_i64).unwrap_or(0),
        avatar_url: row
            .get(4)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        profile_json: row
            .get(5)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string),
    }
}

#[cfg(test)]
mod friends_tests;
