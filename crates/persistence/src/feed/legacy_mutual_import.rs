//! 旧库共同好友事件导入：`{prefix}_mutual_event_history` → `{prefix}_feed_mutual`。
//!
//! 老项目（VRCX_DLC 原版）把共同好友变化写进独立事件表
//! `{prefix}_mutual_event_history`（id / created_at / event_type / friend_id_a /
//! friend_id_b）；新实现改写进 `{prefix}_feed_mutual` 的 `type` 列，老库里已有
//! 的历史事件在新界面里因此不可见。这里在
//! [`crate::realtime::ensure_realtime_tables`] 的首次建表钩子里做一次性搬移：
//!
//! - 旧表不存在：返回 0（新库 / 已迁移过的库）。
//! - `FriendshipStart` / `FriendshipEnd` / `MutualOptOut` 分别映射成
//!   `MutualFriendshipStart` / `MutualFriendshipEnd` / `MutualOptOut`；未知类型
//!   一律跳过（绝不擅自按 `MutualFriend` 导入）。
//! - 旧 `MutualOptOut` 行 A=B（只记一方），迁入时 `friend_id` /
//!   `friend_display_name` 写 NULL，与实时写入路径一致。
//! - 幂等：按 `(type, user_id, COALESCE(friend_id, ''), created_at)` 查重，
//!   不依赖唯一索引（新表没有）。
//! - 展示名从 `{prefix}_friend_log_current` 尽力补齐，查不到写空字符串，
//!   不因此丢弃行（前端还有名册 / 已知用户缓存兜底）。

use std::collections::HashMap;

use crate::common::{normalize_text, row_string, ParamsBuilder};
use crate::database::{DatabaseService, DatabaseWriteTransaction};
use crate::Error;

#[cfg(test)]
mod tests;

const LEGACY_TABLE_SUFFIX: &str = "mutual_event_history";
const FEED_TABLE_SUFFIX: &str = "feed_mutual";

/// 把旧事件表里的共同好友历史事件导入 `{prefix}_feed_mutual`。
///
/// 幂等：重复调用只插入新键行，返回本次实际导入（插入）的行数。旧表不存在时
/// 返回 0 且不报错。
pub fn import_legacy_mutual_events(
    db: &DatabaseService,
    user_prefix: &str,
) -> Result<usize, Error> {
    // 表名前缀直接拼进 SQL（与 realtime::schema 的校验保持一致）。
    validate_user_prefix(user_prefix)?;
    let legacy_table = format!("{user_prefix}_{LEGACY_TABLE_SUFFIX}");
    if !table_exists(db, &legacy_table)? {
        return Ok(0);
    }
    let rows = db.execute(
        &format!(
            "SELECT id, created_at, event_type, friend_id_a, friend_id_b
             FROM {legacy_table}
             ORDER BY id ASC"
        ),
        &Default::default(),
    )?;
    if rows.is_empty() {
        return Ok(0);
    }
    let display_names = friend_display_names(db, user_prefix)?;
    let feed_table = format!("{user_prefix}_{FEED_TABLE_SUFFIX}");
    db.write_transaction(|tx| {
        let mut imported = 0;
        for row in &rows {
            let Some(event) = legacy_row_to_event(row, &display_names) else {
                continue;
            };
            // 新表没有唯一索引，只能按同一组键显式查重；键相同的旧行之间也据此
            // 自然去重（第一行插入后，后面的重复行命中已存在分支）。
            if event_already_imported(tx, &feed_table, &event)? {
                continue;
            }
            insert_event(tx, &feed_table, &event)?;
            imported += 1;
        }
        Ok(imported)
    })
}

/// 一条待导入事件（已按新表语义映射好）。
struct ImportedEvent {
    created_at: String,
    event_type: &'static str,
    user_id: String,
    display_name: String,
    friend_id: Option<String>,
    friend_display_name: Option<String>,
}

/// 旧事件类型 → 新表 `type` 值。未知类型返回 `None`（跳过）。
fn map_legacy_event_type(event_type: &str) -> Option<&'static str> {
    match event_type {
        "FriendshipStart" => Some("MutualFriendshipStart"),
        "FriendshipEnd" => Some("MutualFriendshipEnd"),
        "MutualOptOut" => Some("MutualOptOut"),
        _ => None,
    }
}

/// 旧表行 → 新表事件；未知类型 / 缺少 A 方的行返回 `None`。
fn legacy_row_to_event(
    row: &[serde_json::Value],
    display_names: &HashMap<String, String>,
) -> Option<ImportedEvent> {
    let created_at = row_string(row, 1);
    let event_type = map_legacy_event_type(&normalize_text(row_string(row, 2)))?;
    let user_id = normalize_text(row_string(row, 3));
    if user_id.is_empty() {
        return None;
    }
    // MutualOptOut 旧行 A=B（只记关闭展示的一方），迁入后没有 B 方；其余类型
    // 的 B 方来自 friend_id_b。
    let friend_id_b = normalize_text(row_string(row, 4));
    let friend_id = if event_type == "MutualOptOut" || friend_id_b.is_empty() {
        None
    } else {
        Some(friend_id_b)
    };
    let friend_display_name = friend_id
        .as_ref()
        .map(|friend_id| display_names.get(friend_id).cloned().unwrap_or_default());
    Some(ImportedEvent {
        created_at,
        event_type,
        display_name: display_names.get(&user_id).cloned().unwrap_or_default(),
        user_id,
        friend_id,
        friend_display_name,
    })
}

/// 与实时写入一致：OptOut 的 `friend_id` / `friend_display_name` 写 NULL。
fn insert_event(
    tx: &mut DatabaseWriteTransaction<'_>,
    feed_table: &str,
    event: &ImportedEvent,
) -> Result<(), Error> {
    tx.execute_non_query(
        &format!(
            "INSERT INTO {feed_table} (created_at, user_id, display_name, friend_id, friend_display_name, type)
             VALUES (@created_at, @user_id, @display_name, @friend_id, @friend_display_name, @type)"
        ),
        &ParamsBuilder::new()
            .set("created_at", event.created_at.clone())
            .set("user_id", event.user_id.clone())
            .set("display_name", event.display_name.clone())
            .set("friend_id", event.friend_id.clone())
            .set("friend_display_name", event.friend_display_name.clone())
            .set("type", event.event_type)
            .build(),
    )?;
    Ok(())
}

/// 幂等判据：`(type, user_id, COALESCE(friend_id, ''), created_at)` 已存在。
fn event_already_imported(
    tx: &mut DatabaseWriteTransaction<'_>,
    feed_table: &str,
    event: &ImportedEvent,
) -> Result<bool, Error> {
    let rows = tx.execute(
        &format!(
            "SELECT 1 FROM {feed_table}
             WHERE type = @type
               AND user_id = @user_id
               AND COALESCE(friend_id, '') = @friend_id
               AND COALESCE(created_at, '') = @created_at
             LIMIT 1"
        ),
        &ParamsBuilder::new()
            .set("type", event.event_type)
            .set("user_id", event.user_id.clone())
            .set("friend_id", event.friend_id.clone().unwrap_or_default())
            .set("created_at", event.created_at.clone())
            .build(),
    )?;
    Ok(!rows.is_empty())
}

/// 好友名册里的 `user_id → display_name`（表不存在时返回空映射）。
fn friend_display_names(
    db: &DatabaseService,
    user_prefix: &str,
) -> Result<HashMap<String, String>, Error> {
    let roster_table = format!("{user_prefix}_friend_log_current");
    if !table_exists(db, &roster_table)? {
        return Ok(HashMap::new());
    }
    let rows = db.execute(
        &format!("SELECT user_id, display_name FROM {roster_table}"),
        &Default::default(),
    )?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let user_id = row_string(&row, 0).trim().to_string();
            let display_name = row_string(&row, 1);
            (!user_id.is_empty() && !display_name.trim().is_empty())
                .then_some((user_id, display_name))
        })
        .collect())
}

fn table_exists(db: &DatabaseService, table: &str) -> Result<bool, Error> {
    Ok(!db
        .execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = @name LIMIT 1",
            &ParamsBuilder::new().set("name", table.to_string()).build(),
        )?
        .is_empty())
}

/// 与 `realtime::schema` 的前缀校验保持一致：表名会被拼进 SQL。
fn validate_user_prefix(user_prefix: &str) -> Result<(), Error> {
    let mut chars = user_prefix.chars();
    let Some(first) = chars.next() else {
        return Err(Error::Database("User table prefix is required.".into()));
    };
    if !(first.is_ascii_alphabetic() || first == '_') || !chars.all(|ch| ch.is_ascii_alphanumeric())
    {
        return Err(Error::Database(
            "User table prefix contains invalid characters.".into(),
        ));
    }
    Ok(())
}
