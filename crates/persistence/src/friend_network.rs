use std::collections::HashMap;

use crate::common::{normalize_text, now_iso, row_i64, row_string, ParamsBuilder};
use crate::database::schema::ensure_user_store_tables;
use crate::database::DatabaseService;
use crate::game_log::{ensure_game_log_tables, TABLE_JOIN_LEAVE};
use crate::ownership::{normalized_owner_user_ids, owner_id_filter, OwnerId};
use crate::realtime::normalize_user_table_prefix;
use crate::Error;
pub use vrcx_0_contracts::friend_network::{
    FriendNetworkAnalysisOutput, FriendNetworkAnalysisSaveInput, FriendNetworkMetUserOutput,
};

#[cfg(test)]
mod tests;

/// 日志池：账号同房遇到过的玩家，按 (user_id, display_name) 聚合。
///
/// 单账号入口；多账号聚合见 [`friend_network_met_users_for_owners`]。
pub fn friend_network_met_users(
    db: &DatabaseService,
    owner_user_id: OwnerId,
) -> Result<Vec<FriendNetworkMetUserOutput>, Error> {
    friend_network_met_users_for_owners(db, std::slice::from_ref(&owner_user_id))
}

/// 跨账号日志池：全局 `gamelog_join_leave` 表用 `owner_id IN (0, ...)`
/// 一次命中多个账号，`GROUP BY user_id, display_name` 合并同房次数
/// （`COUNT(DISTINCT location)` 不会把同一实例的两个账号记录重复计数），
/// 并把所有本地账号自身从结果里排除。owner 为空时返回空列表。
pub fn friend_network_met_users_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
) -> Result<Vec<FriendNetworkMetUserOutput>, Error> {
    let owners = normalized_owner_user_ids(owner_user_ids);
    if owners.is_empty() {
        return Ok(Vec::new());
    }
    ensure_game_log_tables(db)?;
    let owner_filter = owner_id_filter(db, owner_user_ids)?;
    let mut params = owner_filter.params();
    let mut exclude_placeholders = Vec::with_capacity(owners.len());
    for (index, owner_user_id) in owners.iter().enumerate() {
        let key = format!("owner_user_id_{index}");
        params = params.set(&key, owner_user_id.clone());
        exclude_placeholders.push(format!("@{key}"));
    }
    let rows = db.execute(
        &format!(
            "SELECT user_id, display_name, COUNT(DISTINCT location) AS join_count, MAX(created_at) AS last_seen
             FROM {TABLE_JOIN_LEAVE}
             WHERE {owner_clause}
               AND type = 'OnPlayerJoined'
               AND trim(COALESCE(user_id, '')) <> ''
               AND user_id NOT IN ({exclude_clause})
             GROUP BY user_id, display_name
             ORDER BY last_seen DESC, user_id ASC, display_name ASC",
            owner_clause = owner_filter.clause(),
            exclude_clause = exclude_placeholders.join(", ")
        ),
        &params.build(),
    )?;
    Ok(rows
        .iter()
        .map(|row| FriendNetworkMetUserOutput {
            user_id: row_string(row, 0),
            display_name: row_string(row, 1),
            join_count: row_i64(row, 2),
            last_seen: row_string(row, 3),
        })
        .collect())
}

/// 读取账号已持久化的全部反查结果。
///
/// 单账号入口；多账号聚合见 [`friend_network_analysis_list_for_owners`]。
pub fn friend_network_analysis_list(
    db: &DatabaseService,
    owner_user_id: OwnerId,
) -> Result<Vec<FriendNetworkAnalysisOutput>, Error> {
    friend_network_analysis_list_for_owners(db, std::slice::from_ref(&owner_user_id))
}

/// 跨账号反查结果：各账号分表逐表读取后按 user_id 合并，
/// 同一 user 命中多个账号时保留 `last_fetched_at` 最新的一行
/// （两个账号看到的是同一个远端玩家，最新一次结果最可信）。
pub fn friend_network_analysis_list_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
) -> Result<Vec<FriendNetworkAnalysisOutput>, Error> {
    let owners = normalized_owner_user_ids(owner_user_ids);
    let mut merged = HashMap::<String, FriendNetworkAnalysisOutput>::new();
    for owner_user_id in &owners {
        for row in friend_network_analysis_list_one(db, owner_user_id)? {
            match merged.get(row.user_id.as_str()) {
                Some(existing) if existing.last_fetched_at >= row.last_fetched_at => continue,
                _ => {
                    merged.insert(row.user_id.clone(), row);
                }
            }
        }
    }
    let mut rows = merged.into_values().collect::<Vec<_>>();
    rows.sort_by(|left, right| left.user_id.cmp(&right.user_id));
    Ok(rows)
}

fn friend_network_analysis_list_one(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<Vec<FriendNetworkAnalysisOutput>, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    Ok(db
        .execute(
            &format!(
                "SELECT user_id, mutual_ids, last_fetched_at, opted_out
                 FROM {user_prefix}_friend_network_user
                 ORDER BY user_id ASC"
            ),
            &Default::default(),
        )?
        .into_iter()
        .filter_map(|row| {
            let user_id = row_string(&row, 0);
            if user_id.is_empty() {
                return None;
            }
            Some(FriendNetworkAnalysisOutput {
                user_id,
                friend_ids: parse_friend_ids(&row_string(&row, 1)),
                last_fetched_at: row_string(&row, 2),
                opted_out: row_i64(&row, 3) == 1,
            })
        })
        .collect())
}

/// 保存一次反查结果（按 (账号, user_id) 覆盖写）。
///
/// `last_fetched_at` 由后端写入当前时间，避免前端时钟不可信；
/// `friend_ids` 会去空白、去重后以 JSON 数组落库。
pub fn friend_network_analysis_save(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    input: FriendNetworkAnalysisSaveInput,
) -> Result<(), Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    let user_id = normalize_text(&input.user_id);
    if owner_user_id.is_empty() || user_id.is_empty() {
        return Err(Error::InvalidData(
            "Friend network analysis save requires an owner user id and a target user id.".into(),
        ));
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    let mutual_ids = normalize_friend_ids(&input.friend_ids);
    let mutual_ids_json = serde_json::to_string(&mutual_ids)?;
    db.execute_non_query(
        &format!(
            "INSERT OR REPLACE INTO {user_prefix}_friend_network_user
                (user_id, mutual_ids, last_fetched_at, opted_out)
             VALUES (@user_id, @mutual_ids, @last_fetched_at, @opted_out)"
        ),
        &ParamsBuilder::new()
            .set("user_id", user_id)
            .set("mutual_ids", mutual_ids_json)
            .set("last_fetched_at", now_iso())
            .set("opted_out", if input.opted_out { 1 } else { 0 })
            .build(),
    )?;
    Ok(())
}

fn normalize_friend_ids(friend_ids: &[String]) -> Vec<String> {
    let mut normalized = Vec::with_capacity(friend_ids.len());
    for friend_id in friend_ids {
        let friend_id = normalize_text(friend_id);
        if !friend_id.is_empty() && !normalized.contains(&friend_id) {
            normalized.push(friend_id);
        }
    }
    normalized
}

fn parse_friend_ids(value: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(value)
        .map(|friend_ids| normalize_friend_ids(&friend_ids))
        .unwrap_or_default()
}
