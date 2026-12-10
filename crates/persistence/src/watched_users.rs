use std::collections::HashMap;

use crate::common::{normalize_text, now_iso, row_string, ParamsBuilder};
use crate::config;
use crate::database::schema::{ensure_user_store_tables, table_column_names};
use crate::database::DatabaseService;
use crate::ownership::{normalized_owner_user_ids, OwnerId};
use crate::realtime::normalize_user_table_prefix;
use crate::Error;
pub use vrcx_0_contracts::watched_users::WatchedUser;

#[cfg(test)]
mod tests;

/// 旧版 VRCX / VRCX_DLC 的全局关注表：双主键 (user_id, owner_user_id)，
/// 多个账号的关注记录混在同一张表里；更早的版本还没有 owner_user_id 列。
const LEGACY_WATCHED_USERS_TABLE: &str = "watched_user";
/// 记录「空 owner 历史行」已归属的账号，保证这类孤儿行只搬进迁移目标账号一次。
const LEGACY_ORPHAN_OWNER_KEY: &str = "VRCX_0_watchedUsersLegacyOrphanOwner";
/// 每个账号搬运完成一次后落一个标记，之后登录不再重放旧数据
/// （否则用户在应用里取消关注后，下次登录又会被旧表重新灌回来）。
const LEGACY_BACKFILL_DONE_KEY_PREFIX: &str = "VRCX_0_watchedUsersLegacyBackfillDone";

fn legacy_backfill_done_key(owner_user_id: &str) -> String {
    format!("{LEGACY_BACKFILL_DONE_KEY_PREFIX}_{owner_user_id}")
}

/// 读取一个账号关注的全部非好友玩家，按加入时间升序（先加入的在前）。
///
/// 表名为 `{user_prefix}_watched_users`，由 owner 的 user_id 派生，
/// 因此查询天然按账号隔离；owner 为空时返回空列表（尚未登录）。
pub fn watched_users_list(
    db: &DatabaseService,
    owner_user_id: OwnerId,
) -> Result<Vec<WatchedUser>, Error> {
    watched_users_list_for_owners(db, std::slice::from_ref(&owner_user_id))
}

/// 跨账号关注列表：各账号分表逐表读取后按 user_id 合并，
/// 同一玩家被多个账号关注时保留最早加入的那条（`added_at` 取最小，
/// 相同时间保留列表中靠前账号的展示名），输出仍按加入时间升序。
pub fn watched_users_list_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
) -> Result<Vec<WatchedUser>, Error> {
    let owners = normalized_owner_user_ids(owner_user_ids);
    let mut merged = HashMap::<String, WatchedUser>::new();
    for owner_user_id in &owners {
        for row in watched_users_list_one(db, owner_user_id)? {
            match merged.get(row.user_id.as_str()) {
                Some(existing) if existing.added_at <= row.added_at => continue,
                _ => {
                    merged.insert(row.user_id.clone(), row);
                }
            }
        }
    }
    let mut rows = merged.into_values().collect::<Vec<_>>();
    rows.sort_by(|left, right| {
        left.added_at
            .cmp(&right.added_at)
            .then_with(|| left.user_id.cmp(&right.user_id))
    });
    Ok(rows)
}

fn watched_users_list_one(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<Vec<WatchedUser>, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    Ok(db
        .execute(
            &format!(
                "SELECT user_id, display_name, added_at FROM {user_prefix}_watched_users
                 ORDER BY added_at ASC, user_id ASC"
            ),
            &Default::default(),
        )?
        .into_iter()
        .map(|row| watched_user_from_row(&row))
        .collect())
}

/// 把一个非好友玩家加入关注。
///
/// 若已存在则仅刷新 display_name，保留最初的 added_at（关注时间不因重复添加而重置）；
/// 返回落库后的条目。
pub fn watched_users_add(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    user_id: String,
    display_name: String,
) -> Result<WatchedUser, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    let user_id = normalize_text(&user_id);
    let display_name = normalize_text(&display_name);
    if owner_user_id.is_empty() || user_id.is_empty() {
        return Err(Error::InvalidData(
            "Watched users add requires an owner user id and a target user id.".into(),
        ));
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    let now = now_iso();
    db.write_transaction(|tx| {
        tx.execute_non_query(
            &format!(
                "INSERT INTO {user_prefix}_watched_users (user_id, display_name, added_at)
                 VALUES (@user_id, @display_name, @added_at)
                 ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name"
            ),
            &ParamsBuilder::new()
                .set("user_id", user_id.clone())
                .set("display_name", display_name)
                .set("added_at", now)
                .build(),
        )?;
        Ok(())
    })?;
    watched_users_get(db, OwnerId::new(owner_user_id), user_id)?.ok_or_else(|| {
        Error::Database("Watched users add succeeded but the row could not be read back.".into())
    })
}

/// 取消关注；返回该玩家此前是否在关注列表中。
pub fn watched_users_remove(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    user_id: String,
) -> Result<bool, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    let user_id = normalize_text(&user_id);
    if owner_user_id.is_empty() || user_id.is_empty() {
        return Ok(false);
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    let removed = db.execute_non_query(
        &format!("DELETE FROM {user_prefix}_watched_users WHERE user_id = @user_id"),
        &ParamsBuilder::new().set("user_id", user_id).build(),
    )?;
    Ok(removed > 0)
}

/// 切换关注状态：已关注则取消并返回 false，未关注则加入并返回 true。
pub fn watched_users_toggle(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    user_id: String,
    display_name: String,
) -> Result<bool, Error> {
    let watched = watched_users_get(db, owner_user_id.clone(), user_id.clone())?;
    if watched.is_some() {
        watched_users_remove(db, owner_user_id, user_id)?;
        return Ok(false);
    }
    watched_users_add(db, owner_user_id, user_id, display_name)?;
    Ok(true)
}

/// 把旧版 VRCX 全局 `watched_user` 表里的关注记录一次性搬运到当前账号分表。
///
/// 旧表可能不存在（全新库、从未导入过旧 VRCX 数据），此时静默跳过；
/// 更早的旧库没有 `owner_user_id` 列，整表都视为历史行归当前账号。
///
/// 分发规则：
/// - `owner_user_id` 非空的行只搬给对应账号，各账号登录时各搬各的；
/// - `owner_user_id` 为空的历史行归「迁移目标账号」，即首个执行搬运的登录账号，
///   并通过 configs 标记固定归属，避免后续登录的其他账号重复继承。
///
/// 整段搬运使用 `INSERT OR IGNORE`，并且每个账号成功后写入完成标记，
/// 因此重复调用零副作用，也不会把用户后来手动取消的关注重新灌回来；
/// 返回本次真正新插入的行数。
pub fn backfill_from_legacy(
    db: &DatabaseService,
    user_prefix: &str,
    owner_user_id: OwnerId,
) -> Result<usize, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    if owner_user_id.is_empty() {
        // 拿不到当前账号时无法判断历史行归属，跳过并留下日志。
        tracing::warn!("legacy watched_user backfill skipped: no current account");
        return Ok(0);
    }
    let legacy_columns = table_column_names(db, LEGACY_WATCHED_USERS_TABLE)?;
    if legacy_columns.is_empty() {
        // 没有旧表：全新库或未做过旧库导入，静默跳过。
        return Ok(0);
    }
    let done_key = legacy_backfill_done_key(&owner_user_id);
    if config::get_string(db, &done_key, "0")? == "1" {
        return Ok(0);
    }
    ensure_user_store_tables(db, user_prefix)?;

    let copied = if legacy_columns.contains("owner_user_id") {
        let own_rows = legacy_rows(
            db,
            "TRIM(owner_user_id) = @owner_user_id",
            Some(&owner_user_id),
        )?;
        let mut copied = insert_legacy_rows(db, user_prefix, &own_rows)?;
        copied += backfill_orphan_rows(db, user_prefix, &owner_user_id)?;
        copied
    } else {
        // 旧库连 owner_user_id 列都没有：所有行都是历史行，归当前账号。
        let rows = legacy_rows(db, "", None)?;
        insert_legacy_rows(db, user_prefix, &rows)?
    };
    // 完成标记只在旧表存在时写入；没有旧表就不标记，方便用户之后再做旧库导入。
    config::set_string(db, &done_key, "1")?;
    if copied > 0 {
        tracing::info!(
            copied,
            user_prefix,
            "backfilled legacy watched users into the per-account table"
        );
    }
    Ok(copied)
}

/// 读出旧表中符合 `where_clause` 的行，显式列清单兼容旧表的多余列。
fn legacy_rows(
    db: &DatabaseService,
    where_clause: &str,
    owner_user_id: Option<&str>,
) -> Result<Vec<Vec<serde_json::Value>>, Error> {
    let sql = if where_clause.is_empty() {
        format!("SELECT user_id, display_name, created_at FROM {LEGACY_WATCHED_USERS_TABLE}")
    } else {
        format!(
            "SELECT user_id, display_name, created_at FROM {LEGACY_WATCHED_USERS_TABLE} WHERE {where_clause}"
        )
    };
    let params = match owner_user_id {
        Some(owner_user_id) => ParamsBuilder::new()
            .set("owner_user_id", owner_user_id.to_string())
            .build(),
        None => Default::default(),
    };
    db.execute(&sql, &params)
}

/// 空 owner 的历史行只归迁移目标账号：首个认领的账号写入标记，后续账号不再继承。
fn backfill_orphan_rows(
    db: &DatabaseService,
    user_prefix: &str,
    owner_user_id: &str,
) -> Result<usize, Error> {
    let claimed_by = normalize_text(&config::get_string(db, LEGACY_ORPHAN_OWNER_KEY, "")?);
    if !claimed_by.is_empty() && claimed_by != owner_user_id {
        return Ok(0);
    }
    let rows = legacy_rows(
        db,
        "owner_user_id IS NULL OR TRIM(owner_user_id) = ''",
        None,
    )?;
    if rows.is_empty() {
        return Ok(0);
    }
    if claimed_by.is_empty() {
        // 先固定归属再搬运：即使插入中途失败，重试时仍是同一账号认领这些行。
        config::set_string(db, LEGACY_ORPHAN_OWNER_KEY, owner_user_id)?;
    }
    insert_legacy_rows(db, user_prefix, &rows)
}

fn insert_legacy_rows(
    db: &DatabaseService,
    user_prefix: &str,
    rows: &[Vec<serde_json::Value>],
) -> Result<usize, Error> {
    if rows.is_empty() {
        return Ok(0);
    }
    db.write_transaction(|tx| {
        let mut inserted = 0usize;
        for row in rows {
            let user_id = normalize_text(row_string(row, 0));
            if user_id.is_empty() {
                continue;
            }
            inserted += tx.execute_non_query(
                &format!(
                    "INSERT OR IGNORE INTO {user_prefix}_watched_users (user_id, display_name, added_at)
                     VALUES (@user_id, @display_name, @added_at)"
                ),
                &ParamsBuilder::new()
                    .set("user_id", user_id)
                    .set("display_name", normalize_text(row_string(row, 1)))
                    .set("added_at", normalize_text(row_string(row, 2)))
                    .build(),
            )? as usize;
        }
        Ok(inserted)
    })
}

fn watched_users_get(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    user_id: String,
) -> Result<Option<WatchedUser>, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    let user_id = normalize_text(&user_id);
    if owner_user_id.is_empty() || user_id.is_empty() {
        return Ok(None);
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    Ok(db
        .execute(
            &format!(
                "SELECT user_id, display_name, added_at FROM {user_prefix}_watched_users
                 WHERE user_id = @user_id LIMIT 1"
            ),
            &ParamsBuilder::new().set("user_id", user_id).build(),
        )?
        .first()
        .map(|row| watched_user_from_row(row)))
}

fn watched_user_from_row(row: &[serde_json::Value]) -> WatchedUser {
    WatchedUser {
        user_id: row_string(row, 0),
        display_name: row_string(row, 1),
        added_at: row_string(row, 2),
    }
}
