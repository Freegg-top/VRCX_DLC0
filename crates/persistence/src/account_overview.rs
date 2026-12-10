//! 每个已保存账号的本地数据量摘要（多账号阶段①读侧）。
//!
//! 这是设计内的显式跨 owner 聚合：`account_overview_list` 只接受调用方给出的
//! 账号列表，并逐个查询该账号自己的 `{prefix}_*` 表；这些表按账号分表、本身
//! 没有 `owner_id` 列，因此不存在"少加 owner_id 过滤"的问题（owner_scoped_queries
//! ratchet 只审计带 `owner_id` 列的表）。除计数外不读取其他账号的业务行。

use vrcx_0_contracts::account::{AccountFriendEntry, AccountOverview, AccountSyncStatus};
use vrcx_0_core::OwnerId;

use crate::common::{normalize_text, now_iso, row_i64, ParamsBuilder};
use crate::database::DatabaseService;
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;

pub fn account_overview_list(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
) -> Result<Vec<AccountOverview>, Error> {
    let mut overviews = Vec::new();
    for owner_user_id in owner_user_ids {
        let user_id = normalize_text(owner_user_id.as_str());
        if user_id.is_empty() {
            continue;
        }
        overviews.push(account_overview_get(db, &user_id)?);
    }
    Ok(overviews)
}

pub fn account_overview_get(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<AccountOverview, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    // 轻量 COUNT：好友名册行数、七张 feed 表的总条数、v1/v2 未读通知数。
    // v1 未读 = seen 0 且未过期；v2 未读 = seen 0 且未过期（空 expires_at 视为长期有效）。
    let sql = format!(
        "SELECT \
         (SELECT COUNT(*) FROM {user_prefix}_friend_log_current), \
         (SELECT COUNT(*) FROM {user_prefix}_feed_gps) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_status) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_bio) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_avatar) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_online_offline) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_group) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_mutual), \
         (SELECT COUNT(*) FROM {user_prefix}_notifications \
          WHERE COALESCE(seen, 0) = 0 AND COALESCE(expired, 0) = 0) \
         + (SELECT COUNT(*) FROM {user_prefix}_notifications_v2 \
          WHERE COALESCE(seen, 0) = 0 \
            AND (expires_at IS NULL OR expires_at = '' OR expires_at > @now))"
    );
    let row = db
        .execute(&sql, &ParamsBuilder::new().set("now", now_iso()).build())?
        .into_iter()
        .next()
        .ok_or_else(|| Error::Database("Account overview count query returned no row.".into()))?;
    Ok(AccountOverview {
        owner_user_id: OwnerId::new(owner_user_id),
        friend_count: row_i64(&row, 0),
        feed_count: row_i64(&row, 1),
        unread_notification_count: row_i64(&row, 2),
        // 温备同步状态由 worker 侧富化（本层只做本地数据量统计）。
        last_synced_at: None,
        sync_status: AccountSyncStatus::Idle,
    })
}

#[cfg(test)]
mod tests;

/// 非活跃账号的好友名册行（user_id + display_name + 头像 URL，多账号好友归属与
/// 合流显示用）。
/// 与 `account_overview_list` 同款显式跨 owner 聚合：只按调用方给出的
/// 账号读取其自己的 `{prefix}_friend_log_current`。
pub fn account_friend_roster_rows(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<Vec<AccountFriendEntry>, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    // 头像列由 ALTER 补列，旧库可能为 NULL，统一兜底成空串。
    let sql = format!(
        "SELECT user_id, COALESCE(display_name, ''), COALESCE(avatar_url, '') FROM {user_prefix}_friend_log_current WHERE user_id != ''"
    );
    Ok(db
        .execute(&sql, &ParamsBuilder::new().build())?
        .into_iter()
        .filter_map(|row| {
            let user_id = row.first()?.as_str().map(str::to_string)?;
            if user_id.is_empty() {
                return None;
            }
            let display_name = row
                .get(1)
                .and_then(|value| value.as_str().map(str::to_string))
                .unwrap_or_default();
            let avatar_url = row
                .get(2)
                .and_then(|value| value.as_str().map(str::to_string))
                .unwrap_or_default();
            Some(AccountFriendEntry {
                user_id,
                display_name,
                avatar_url,
            })
        })
        .collect())
}
