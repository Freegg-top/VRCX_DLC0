//! 好友 mutual 同步的持久层：边基线、owner 元数据、事件去重与保留清理。
//!
//! 对齐 VRCX_DLC 原版 mutualSyncCoordinator 的存储语义：
//! - 边集合按「列表所有者 owner_id（我的好友）→ friend_id（其 mutual 列表里
//!   的一员）」存储，表按账号前缀分表（多账号天然隔离）。
//! - `has_baseline` 区分「首抓」与「空基线」：首抓只建基线不产事件，
//!   空基线（真的没有 mutual）要参与后续 diff。
//! - 403/404（对方关闭共同好友展示）只记 meta、不覆盖边基线（保留冻结期前
//!   数据），也**不推进** `last_fetched_at`（失败路径不推进真实最后成功时间）。
//! - 事件直接落 `{prefix}_feed_mutual`（type 列区分四类），既是 UI 数据源也是
//!   当日同键去重的依据：一张表保证「看到的」和「去重比对的」永远一致。
//!
//! 与手动全图抓取（`_mutual_graph_*`）刻意分表：后台同步只推进自己的基线，
//! 不与手动快照的全表覆盖互相踩踏。

use std::collections::HashSet;

use crate::common::{normalize_text, row_i64, row_string, ParamsBuilder};
use crate::database::{DatabaseService, DatabaseWriteTransaction};
use crate::ownership::OwnerId;
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;

#[cfg(test)]
mod tests;

/// 单个列表所有者的同步元数据。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MutualSyncMetaRow {
    pub owner_id: String,
    /// 最近一次**成功**抓取时间（ISO-8601）；opt-out / 失败路径不推进。
    pub last_fetched_at: Option<String>,
    /// mutual 端点返回 403/404：对方关闭了共同好友展示。
    pub opted_out: bool,
    /// 首次检测到 opt-out 的时间（ISO-8601），供低频重试窗口判定。
    pub opt_out_detected_at: Option<String>,
    /// 是否已有边基线（成功抓取过，哪怕列表为空）。
    pub has_baseline: bool,
}

impl MutualSyncMetaRow {
    pub fn has_baseline(&self) -> bool {
        self.has_baseline
    }
}

fn mutual_sync_prefix(db: &DatabaseService, owner_user_id: &OwnerId) -> Result<String, Error> {
    let user_prefix = normalize_user_table_prefix(owner_user_id.as_str())?;
    ensure_realtime_tables(db, &user_prefix)?;
    Ok(user_prefix)
}

fn optional_text(value: String) -> Option<String> {
    (!value.trim().is_empty()).then_some(value)
}

/// 读取该账号全部 owner 的同步元数据（批次选择 / freshness 判定共用）。
pub fn mutual_sync_meta_list(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
) -> Result<Vec<MutualSyncMetaRow>, Error> {
    let user_prefix = mutual_sync_prefix(db, owner_user_id)?;
    let rows = db.execute(
        &format!(
            "SELECT owner_id, last_fetched_at, opted_out, opt_out_detected_at, has_baseline
             FROM {user_prefix}_mutual_sync_meta"
        ),
        &Default::default(),
    )?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let owner_id = row_string(&row, 0).trim().to_string();
            if owner_id.is_empty() {
                return None;
            }
            Some(MutualSyncMetaRow {
                owner_id,
                last_fetched_at: optional_text(row_string(&row, 1)),
                opted_out: row_i64(&row, 2) == 1,
                opt_out_detected_at: optional_text(row_string(&row, 3)),
                has_baseline: row_i64(&row, 4) == 1,
            })
        })
        .collect())
}

/// 读取单个 owner 的旧边集合（不做 has_baseline 判定：由调用方按 meta 决定，
/// 没有基线的 owner 调用方不会把它当成「空基线」）。
pub fn mutual_sync_edges_for(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    owner_id: &str,
) -> Result<Vec<String>, Error> {
    let owner_id = normalize_text(owner_id);
    if owner_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = mutual_sync_prefix(db, owner_user_id)?;
    Ok(db
        .execute(
            &format!(
                "SELECT friend_id FROM {user_prefix}_mutual_sync_edges WHERE owner_id = @owner_id"
            ),
            &ParamsBuilder::new().set("owner_id", owner_id).build(),
        )?
        .into_iter()
        .map(|row| row_string(&row, 0))
        .filter(|friend_id| !friend_id.trim().is_empty())
        .collect())
}

/// 覆写一个 owner 的边集合并推进 `last_fetched_at`（成功抓取路径）。
///
/// 单事务完成「标记基线 + 删旧边 + 写新边 + 推进抓取时间」：中途崩溃不会留下
/// 「基线存在但边为空」的半截状态（空基线会被误判成全部解除好友）。
pub fn mutual_sync_edges_replace(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    owner_id: &str,
    edges: &[String],
    fetched_at: &str,
) -> Result<(), Error> {
    let owner_id = normalize_text(owner_id);
    if owner_id.is_empty() {
        return Ok(());
    }
    let fetched_at = normalize_text(fetched_at);
    let user_prefix = mutual_sync_prefix(db, owner_user_id)?;
    db.write_transaction(|tx| {
        tx.execute_non_query(
            &format!(
                "INSERT INTO {user_prefix}_mutual_sync_meta (owner_id, last_fetched_at, opted_out, opt_out_detected_at, has_baseline)
                 VALUES (@owner_id, @last_fetched_at, 0, NULL, 1)
                 ON CONFLICT(owner_id) DO UPDATE SET
                     last_fetched_at = excluded.last_fetched_at,
                     opted_out = 0,
                     has_baseline = 1"
            ),
            &ParamsBuilder::new()
                .set("owner_id", owner_id.clone())
                .set("last_fetched_at", fetched_at.clone())
                .build(),
        )?;
        tx.execute_non_query(
            &format!("DELETE FROM {user_prefix}_mutual_sync_edges WHERE owner_id = @owner_id"),
            &ParamsBuilder::new()
                .set("owner_id", owner_id.clone())
                .build(),
        )?;
        let mut seen = HashSet::new();
        for friend_id in edges {
            let friend_id = normalize_text(friend_id);
            if friend_id.is_empty() || friend_id == owner_id || !seen.insert(friend_id.clone()) {
                continue;
            }
            tx.execute_non_query(
                &format!(
                    "INSERT OR REPLACE INTO {user_prefix}_mutual_sync_edges (owner_id, friend_id) VALUES (@owner_id, @friend_id)"
                ),
                &ParamsBuilder::new()
                    .set("owner_id", owner_id.clone())
                    .set("friend_id", friend_id)
                    .build(),
            )?;
        }
        Ok(())
    })
}

/// 记录一次 403/404：标记 opted-out 与首次检测时间。
///
/// `last_fetched_at` / `has_baseline` 保持不动（失败路径不推进真实抓取时间，
/// 也不新建基线）。
pub fn mutual_sync_meta_mark_opted_out(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    owner_id: &str,
    detected_at: &str,
) -> Result<(), Error> {
    let owner_id = normalize_text(owner_id);
    if owner_id.is_empty() {
        return Ok(());
    }
    let user_prefix = mutual_sync_prefix(db, owner_user_id)?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_mutual_sync_meta (owner_id, last_fetched_at, opted_out, opt_out_detected_at, has_baseline)
             VALUES (@owner_id, NULL, 1, @detected_at, 0)
             ON CONFLICT(owner_id) DO UPDATE SET
                 opted_out = 1,
                 opt_out_detected_at = excluded.opt_out_detected_at"
        ),
        &ParamsBuilder::new()
            .set("owner_id", owner_id)
            .set("detected_at", normalize_text(detected_at))
            .build(),
    )?;
    Ok(())
}

/// 从 opted-out 恢复：清 opted_out 与检测时间，保留 last_fetched_at 与旧边
/// （本批不覆盖边基线，下一批正常 diff 才能正确判定冻结期间的变化）。
pub fn mutual_sync_meta_clear_opted_out(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    owner_id: &str,
) -> Result<(), Error> {
    let owner_id = normalize_text(owner_id);
    if owner_id.is_empty() {
        return Ok(());
    }
    let user_prefix = mutual_sync_prefix(db, owner_user_id)?;
    db.execute_non_query(
        &format!(
            "UPDATE {user_prefix}_mutual_sync_meta
             SET opted_out = 0, opt_out_detected_at = NULL
             WHERE owner_id = @owner_id"
        ),
        &ParamsBuilder::new().set("owner_id", owner_id).build(),
    )?;
    Ok(())
}

/// 剪除已不在好友名册里的 owner 基线（删好友 = 丢弃其旧边与 meta）。
///
/// 旧项目在好友移除时删除对应图数据；这里在同一轮同步开始前统一剪除，
/// 避免「重新加好友后旧基线被当成有效历史」而误报事件。
pub fn mutual_sync_prune(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    keep_owner_ids: &HashSet<String>,
) -> Result<usize, Error> {
    let user_prefix = mutual_sync_prefix(db, owner_user_id)?;
    let rows = db.execute(
        &format!("SELECT owner_id FROM {user_prefix}_mutual_sync_meta"),
        &Default::default(),
    )?;
    let stale = rows
        .into_iter()
        .map(|row| row_string(&row, 0).trim().to_string())
        .filter(|owner_id| !owner_id.is_empty() && !keep_owner_ids.contains(owner_id))
        .collect::<Vec<_>>();
    if stale.is_empty() {
        return Ok(0);
    }
    let pruned = stale.len();
    db.write_transaction(|tx| {
        for owner_id in &stale {
            delete_owner_rows(tx, &user_prefix, owner_id)?;
        }
        Ok(())
    })?;
    Ok(pruned)
}

fn delete_owner_rows(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    owner_id: &str,
) -> Result<(), Error> {
    tx.execute_non_query(
        &format!("DELETE FROM {user_prefix}_mutual_sync_edges WHERE owner_id = @owner_id"),
        &ParamsBuilder::new()
            .set("owner_id", owner_id.to_string())
            .build(),
    )?;
    tx.execute_non_query(
        &format!("DELETE FROM {user_prefix}_mutual_sync_meta WHERE owner_id = @owner_id"),
        &ParamsBuilder::new()
            .set("owner_id", owner_id.to_string())
            .build(),
    )?;
    Ok(())
}

/// 当日同键去重：`(type, {a,b})` 在 `since` 之后是否已有事件行。
///
/// `(a,b)` 与 `(b,a)` 视为同一对（历史行可能未规范化）；`friend_id` 为空表示
/// 该类别没有 B（MutualOptOut），只按 `user_id` 匹配。
pub fn mutual_sync_event_recorded_since(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    event_type: &str,
    friend_id_a: &str,
    friend_id_b: &str,
    since: &str,
) -> Result<bool, Error> {
    let event_type = normalize_text(event_type);
    let friend_id_a = normalize_text(friend_id_a);
    let friend_id_b = normalize_text(friend_id_b);
    let since = normalize_text(since);
    if event_type.is_empty() || friend_id_a.is_empty() {
        return Ok(false);
    }
    let user_prefix = mutual_sync_prefix(db, owner_user_id)?;
    let pair_sql = if friend_id_b.is_empty() {
        "(user_id = @a AND (friend_id IS NULL OR friend_id = ''))".to_string()
    } else {
        "((user_id = @a AND friend_id = @b) OR (user_id = @b AND friend_id = @a))".to_string()
    };
    let mut params = ParamsBuilder::new()
        .set("event_type", event_type)
        .set("a", friend_id_a)
        .set("since", since);
    if !friend_id_b.is_empty() {
        params = params.set("b", friend_id_b);
    }
    let rows = db.execute(
        &format!(
            "SELECT 1 FROM {user_prefix}_feed_mutual
             WHERE type = @event_type AND julianday(created_at) >= julianday(@since) AND {pair_sql}
             LIMIT 1"
        ),
        &params.build(),
    )?;
    Ok(!rows.is_empty())
}

/// 事件保留清理：删除 `cutoff` 之前（严格早于）的共同好友事件行。
///
/// 该表只存共同好友动态，因此直接按时间清理；调用方保证「每天最多一次」。
pub fn mutual_sync_events_purge_before(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    cutoff: &str,
) -> Result<i64, Error> {
    let cutoff = normalize_text(cutoff);
    if cutoff.is_empty() {
        return Ok(0);
    }
    let user_prefix = mutual_sync_prefix(db, owner_user_id)?;
    db.execute_non_query(
        &format!(
            "DELETE FROM {user_prefix}_feed_mutual
             WHERE julianday(created_at) < julianday(@cutoff)"
        ),
        &ParamsBuilder::new().set("cutoff", cutoff).build(),
    )
}
