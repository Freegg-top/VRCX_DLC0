//! 好友在场快照的持久化（`{prefix}_friend_presence_state`）。
//!
//! 背景：`{prefix}_feed_online_offline` 只存 Online / Offline 两档事件，
//! 副账号名册读侧（[`crate::account_overview::account_friend_roster_rows`]）
//! 过去只能回放「最近一条事件」，于是表达不了 VRChat 的 `active` 档
//! （在线但不在游戏中），而且连接期间状态没变过的好友会一直停在旧快照上。
//!
//! 这张表存每个好友**最近一次被观察到的真实在场**（三档 + 位置 + 平台 +
//! 观察时间），由第二通道连接时的全量名册刷新、第二通道 WS 在场变化与
//! 温备对账共同维护；名册读侧优先用它，回放到的事件只在它更晚时才压过它。
//!
//! 写入是**单调**的：`updated_at` 更旧的快照不会覆盖更新的行。连接刷新、
//! WS 事件、温备轮询可能交错完成，单调保护让「后完成的旧快照」自动失效。
//!
//! 表按账号前缀分表，没有 `owner_id` 列（owner_scoped_queries 守卫只审计
//! 带 owner_id 列的表；这里与其余 `{prefix}_*` 分表同款，按前缀天然隔离）。

use crate::common::{normalize_text, ParamsBuilder};
use crate::database::DatabaseService;
use crate::Error;

use super::schema::{ensure_realtime_tables, normalize_user_table_prefix};

/// 名册里一个好友的最近一次在场快照。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FriendPresenceSnapshotRow {
    pub user_id: String,
    /// `online` / `active` / `offline`（小写；空串行由写入实现过滤）。
    pub state: String,
    /// 最后已知位置（`active` / `offline` 通常为空串）。
    pub location: String,
    /// VRChat 平台（`web` / `standalonewindows` / `android` / ...）。
    pub platform: String,
    /// 观察时间（RFC3339）。既是快照新鲜度，也是「最后已知在场变化时间」。
    pub updated_at: String,
}

/// 批量写入好友在场快照（单调：不覆盖更晚的观察）。
///
/// 一次调用一个事务：连接时的全量名册可能有上千行，逐行事务会把写锁
/// 抢成碎片；这里失败整批回滚，下一轮刷新会重来。
pub fn friend_presence_state_upsert(
    db: &DatabaseService,
    owner_user_id: &str,
    rows: &[FriendPresenceSnapshotRow],
) -> Result<(), Error> {
    if rows.is_empty() {
        return Ok(());
    }
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Err(Error::Database(
            "Friend presence snapshot requires a user id.".into(),
        ));
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let table = format!("{user_prefix}_friend_presence_state");
    // `WHERE excluded.updated_at >= ...` 是单调保护：WS 事件 / 温备轮可能比
    // 一次分页拉取先完成，后落库的旧快照不能把新状态盖回旧值。
    let sql = format!(
        "INSERT INTO {table} (user_id, state, location, platform, updated_at) \
         VALUES (@user_id, @state, @location, @platform, @updated_at) \
         ON CONFLICT(user_id) DO UPDATE SET \
           state = excluded.state, \
           location = excluded.location, \
           platform = excluded.platform, \
           updated_at = excluded.updated_at \
         WHERE excluded.updated_at >= {table}.updated_at"
    );
    db.write_transaction(|tx| {
        for row in rows {
            let user_id = normalize_text(&row.user_id);
            let state = normalize_text(&row.state).to_ascii_lowercase();
            if user_id.is_empty() || state.is_empty() {
                continue;
            }
            tx.execute_non_query(
                &sql,
                &ParamsBuilder::new()
                    .set("user_id", user_id)
                    .set("state", state)
                    .set("location", normalize_text(&row.location))
                    .set("platform", normalize_text(&row.platform))
                    .set("updated_at", normalize_text(&row.updated_at))
                    .build(),
            )?;
        }
        Ok(())
    })
}

/// 读回该账号的全部在场快照行（按 user_id 排序）。
///
/// 主要用于测试与诊断；名册读侧在 SQL 里直接 LEFT JOIN 这张表。
pub fn friend_presence_state_list(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<Vec<FriendPresenceSnapshotRow>, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let rows = db.execute(
        &format!(
            "SELECT user_id, state, location, platform, updated_at \
             FROM {user_prefix}_friend_presence_state WHERE user_id != '' ORDER BY user_id ASC"
        ),
        &ParamsBuilder::new().build(),
    )?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let user_id = row.first()?.as_str().map(str::to_string)?;
            if user_id.is_empty() {
                return None;
            }
            let text_column = |index: usize| {
                row.get(index)
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .to_string()
            };
            Some(FriendPresenceSnapshotRow {
                user_id,
                state: text_column(1),
                location: text_column(2),
                platform: text_column(3),
                updated_at: text_column(4),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests;
