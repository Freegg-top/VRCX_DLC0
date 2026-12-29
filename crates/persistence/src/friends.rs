use std::collections::HashMap;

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
    plan_friend_log_upsert, FriendLogCurrent, FriendLogEntryType, FriendLogUpsertInput,
    FriendLogUpsertPlan,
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
    crate::config::ensure_config_table(db)?;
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
        // `next_friend_number()`（MAX(counter, current, history) + 1，单调递增，
        // 并在同一写事务里推进 `VRCX_friendNumber_<userId>` 计数器）。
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
                        next_friend_number(tx, &owner_user_id, &user_prefix)?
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
    crate::config::ensure_config_table(db)?;
    let result = db.write_transaction(|tx| {
        let Some(written) = write_friend_log_current(
            tx,
            &owner_user_id,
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
    entry_type: FriendLogEntryType,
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
    owner_user_id: &str,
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
        || next_friend_number(tx, owner_user_id, user_prefix),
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
    owner_user_id: &str,
    user_prefix: &str,
    entry: &FriendLogUpsert,
) -> Result<FriendLogWriteCounts, Error> {
    let Some(WrittenFriendLogCurrent {
        plan, mut affected, ..
    }) = write_friend_log_current(
        tx,
        owner_user_id,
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
                entry_type: FriendLogEntryType::Unfriend,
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
            .set("type", entry.entry_type.as_str())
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
    owner_user_id: &str,
    user_prefix: &str,
) -> Result<i64, Error> {
    let counter = crate::config::read_friend_number_counter_in_transaction(tx, owner_user_id)?;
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
        .unwrap_or(0)
        .max(0);
    let count = rows
        .first()
        .and_then(|row| row.get(1))
        .and_then(value_to_i64)
        .unwrap_or(0);
    // 配置计数器是老版 VRCX 的历史序号（删好友也留空号），优先作为第三个下限：
    // MAX(counter, current, history) + 1；三者都没有正号时退回「名册行数 + 1」。
    let floor = max_number.max(counter);
    let allocated = if floor > 0 {
        floor.saturating_add(1)
    } else {
        count.saturating_add(1)
    };
    // 与分配同一个写事务：计数器推进到实际分配的值（只增不减）。
    if allocated > counter {
        crate::config::write_friend_number_counter_in_transaction(tx, owner_user_id, allocated)?;
    }
    Ok(allocated)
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
