//! 从老版 VRCX 数据库只读恢复原始好友序号（显式动作）。
//!
//! 老版 VRCX 的好友序号是本地保存的历史序号：首次从好友名册播种，之后新好友
//! 按 `VRCX_friendNumber_<userId>` 计数器递增；删好友会留下空号，重新加回取
//! 新号。VRCX-0 历史上曾把序号压成 `1..N`，这里提供「按老库恢复」的预览与
//! 应用，只在用户显式触发时执行，绝不自动运行，也绝不用 `/auth/user.friends`
//! 或历史表猜测。
//!
//! 边界规则：
//! - 只恢复「目标当前名册已存在且 user_id 精确匹配」的行，且老库序号必须有效
//!   （正整数）；无效源序号保持目标现值，老库独有好友不复活；
//! - 目标独有好友（targetOnly）：当前号不与恢复后的号冲突就保留，冲突则按
//!   当前名册顺序（`friend_number, display_name, user_id`）从
//!   `MAX(恢复后的最大号, 目标当前最大号, 历史最大号, 双方计数器) + 1`
//!   起重新分配；
//! - 提交前校验最终正序号无重复，无法消解（例如老库自身重复号）整体回滚；
//! - 只改 `friend_number` 与只增不减的计数器，展示名 / 信任等级 / 头像 /
//!   档案 JSON / 历史表一律不碰；应用前先在线备份目标库。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::common::{normalize_text, row_i64, row_string, value_to_i64, ParamsBuilder};
use crate::config::{
    self, read_friend_number_counter, read_friend_number_counter_in_transaction,
    write_friend_number_counter_in_transaction,
};
use crate::database::{DatabaseService, DatabaseWriteTransaction};
use crate::legacy_vrcx::{
    discover_legacy_friend_number_source, legacy_friend_number_source_from_path,
    read_legacy_friend_number_roster, LegacyFriendNumberRoster, LegacyFriendNumberSource,
};
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;

const BACKUP_DIRECTORY: &str = "friend-number-restore-backups";

/// 从老版库恢复好友序号的预览结果（与命令返回结构字段一致）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FriendNumberLegacyRestorePreview {
    pub available: bool,
    pub reason: Option<String>,
    pub legacy_db_path: Option<String>,
    pub matched: i64,
    pub to_change: i64,
    pub unchanged: i64,
    pub target_only: i64,
    pub legacy_only: i64,
    pub invalid_source: i64,
    pub conflicts: i64,
    pub current_max: i64,
    pub legacy_max: i64,
    pub history_max: i64,
    pub counter: i64,
}

/// 从老版库恢复好友序号的结果（与命令返回结构字段一致）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FriendNumberLegacyRestoreResult {
    pub total: i64,
    pub changed: i64,
    pub kept_target_only: i64,
    pub reassigned: i64,
    pub backup_path: Option<String>,
}

#[derive(Clone, Debug)]
struct TargetFriendRow {
    user_id: String,
    friend_number: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RowKind {
    Matched,
    TargetOnly,
}

struct ApplyOutcome {
    total: i64,
    changed: i64,
    kept_target_only: i64,
    reassigned: i64,
    counter_changed: bool,
}

/// 预览恢复：只读目标与老库，不写任何数据；老库不可用时返回
/// `available=false` 与给用户看的中文原因。
pub fn legacy_restore_preview(
    db: &DatabaseService,
    user_id: &str,
) -> Result<FriendNumberLegacyRestorePreview, Error> {
    let owner_user_id = normalize_text(user_id);
    if owner_user_id.is_empty() {
        return Err(Error::Database(
            "Friend number restore requires an owner user id.".into(),
        ));
    }
    let source = discover_legacy_friend_number_source();
    legacy_restore_preview_with_source(db, &owner_user_id, source)
}

/// 用显式老库路径预览（单测 / 显式来源；不会读环境变量）。
pub fn legacy_restore_preview_for_path(
    db: &DatabaseService,
    user_id: &str,
    legacy_db_path: &Path,
) -> Result<FriendNumberLegacyRestorePreview, Error> {
    let owner_user_id = normalize_text(user_id);
    if owner_user_id.is_empty() {
        return Err(Error::Database(
            "Friend number restore requires an owner user id.".into(),
        ));
    }
    let source = legacy_friend_number_source_from_path(legacy_db_path);
    legacy_restore_preview_with_source(db, &owner_user_id, source)
}

fn legacy_restore_preview_with_source(
    db: &DatabaseService,
    owner_user_id: &str,
    source: LegacyFriendNumberSource,
) -> Result<FriendNumberLegacyRestorePreview, Error> {
    let legacy_db_path = source
        .source
        .as_ref()
        .map(|source| source.db_path.clone())
        .or_else(|| source.db_path.clone());
    if !source.available {
        return Ok(unavailable_preview(
            source
                .reason
                .or_else(|| Some("老版 VRCX 数据库不可用".to_string())),
            legacy_db_path.map(|path| path.to_string_lossy().into_owned()),
        ));
    }
    let Some(legacy_source) = source.source else {
        return Ok(unavailable_preview(
            Some("老版 VRCX 数据库不可用".to_string()),
            legacy_db_path.map(|path| path.to_string_lossy().into_owned()),
        ));
    };
    let legacy_db_path_string = Some(legacy_source.db_path.to_string_lossy().into_owned());
    let legacy = match read_legacy_friend_number_roster(&legacy_source.db_path, owner_user_id) {
        Ok(Some(roster)) => roster,
        Ok(None) => {
            return Ok(unavailable_preview(
                Some("老版 VRCX 数据库中没有该账号的好友名册表".to_string()),
                legacy_db_path_string,
            ));
        }
        Err(_) => {
            return Ok(unavailable_preview(
                Some("读取老版 VRCX 数据库失败".to_string()),
                legacy_db_path_string,
            ));
        }
    };
    let user_prefix = normalize_user_table_prefix(owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let target_rows = query_target_rows(db, &user_prefix)?;
    let history_max = query_history_max(db, &user_prefix)?;
    let counter = read_friend_number_counter(db, owner_user_id)?;
    Ok(build_preview(
        &target_rows,
        &legacy,
        history_max,
        counter,
        legacy_db_path_string,
    ))
}

fn unavailable_preview(
    reason: Option<String>,
    legacy_db_path: Option<String>,
) -> FriendNumberLegacyRestorePreview {
    FriendNumberLegacyRestorePreview {
        available: false,
        reason,
        legacy_db_path,
        ..Default::default()
    }
}

fn build_preview(
    target_rows: &[TargetFriendRow],
    legacy: &LegacyFriendNumberRoster,
    history_max: i64,
    counter: i64,
    legacy_db_path: Option<String>,
) -> FriendNumberLegacyRestorePreview {
    let target_ids: HashSet<&str> = target_rows.iter().map(|row| row.user_id.as_str()).collect();
    let legacy_by_id: HashMap<&str, Option<i64>> = legacy
        .entries
        .iter()
        .map(|entry| (entry.user_id.as_str(), entry.friend_number))
        .collect();

    let invalid_source = legacy
        .entries
        .iter()
        .filter(|entry| entry.friend_number.is_none())
        .count() as i64;
    let legacy_only = legacy
        .entries
        .iter()
        .filter(|entry| !target_ids.contains(entry.user_id.as_str()))
        .count() as i64;
    let legacy_max = legacy
        .entries
        .iter()
        .filter_map(|entry| entry.friend_number)
        .filter(|number| *number > 0)
        .max()
        .unwrap_or(0);
    let current_max = target_rows
        .iter()
        .map(|row| row.friend_number)
        .filter(|number| *number > 0)
        .max()
        .unwrap_or(0);

    let mut matched = 0i64;
    let mut to_change = 0i64;
    let mut unchanged = 0i64;
    let mut target_only = 0i64;
    let mut proposed_counts: HashMap<i64, usize> = HashMap::new();

    for row in target_rows {
        let proposed_number = match legacy_by_id.get(row.user_id.as_str()) {
            Some(Some(legacy_number)) => {
                matched += 1;
                if *legacy_number == row.friend_number {
                    unchanged += 1;
                } else {
                    to_change += 1;
                }
                *legacy_number
            }
            Some(None) => {
                matched += 1;
                row.friend_number
            }
            None => {
                target_only += 1;
                row.friend_number
            }
        };
        if proposed_number > 0 {
            *proposed_counts.entry(proposed_number).or_default() += 1;
        }
    }
    let conflicts = proposed_counts
        .values()
        .filter(|count| **count > 1)
        .map(|count| *count as i64)
        .sum();

    FriendNumberLegacyRestorePreview {
        available: true,
        reason: None,
        legacy_db_path,
        matched,
        to_change,
        unchanged,
        target_only,
        legacy_only,
        invalid_source,
        conflicts,
        current_max,
        legacy_max,
        history_max,
        counter,
    }
}

/// 应用恢复：先在线备份目标库，再只读老库，最后在单个写事务里更新目标名册
/// 序号并推进计数器。老库不可用时直接报错，绝不用远端好友列表 / 历史表猜。
pub fn legacy_restore_apply(
    db: &DatabaseService,
    user_id: &str,
) -> Result<FriendNumberLegacyRestoreResult, Error> {
    let owner_user_id = normalize_text(user_id);
    if owner_user_id.is_empty() {
        return Err(Error::Database(
            "Friend number restore requires an owner user id.".into(),
        ));
    }
    let source = discover_legacy_friend_number_source();
    legacy_restore_apply_with_source(db, &owner_user_id, source)
}

/// 用显式老库路径应用（单测 / 显式来源）。
pub fn legacy_restore_apply_for_path(
    db: &DatabaseService,
    user_id: &str,
    legacy_db_path: &Path,
) -> Result<FriendNumberLegacyRestoreResult, Error> {
    let owner_user_id = normalize_text(user_id);
    if owner_user_id.is_empty() {
        return Err(Error::Database(
            "Friend number restore requires an owner user id.".into(),
        ));
    }
    let source = legacy_friend_number_source_from_path(legacy_db_path);
    legacy_restore_apply_with_source(db, &owner_user_id, source)
}

fn legacy_restore_apply_with_source(
    db: &DatabaseService,
    owner_user_id: &str,
    source: LegacyFriendNumberSource,
) -> Result<FriendNumberLegacyRestoreResult, Error> {
    if !source.available {
        return Err(Error::Custom(
            source
                .reason
                .unwrap_or_else(|| "老版 VRCX 数据库不可用".to_string()),
        ));
    }
    let Some(legacy_source) = source.source else {
        return Err(Error::Custom("老版 VRCX 数据库不可用".to_string()));
    };
    let user_prefix = normalize_user_table_prefix(owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    config::ensure_config_table(db)?;

    // 1) 先在线备份目标新库；备份失败绝不进入写事务。
    let backup_path = backup_target_database(db)?;
    // 2) 从老库只读取该账号的名册序号。
    let legacy = read_legacy_friend_number_roster(&legacy_source.db_path, owner_user_id)
        .map_err(|error| Error::Custom(format!("读取老版 VRCX 数据库失败：{error}")))?
        .ok_or_else(|| Error::Custom("老版 VRCX 数据库中没有该账号的好友名册表".to_string()))?;
    // 3) 单个写事务：只改 friend_number + 只增不减的计数器。
    let outcome =
        db.write_transaction(|tx| apply_in_transaction(tx, owner_user_id, &user_prefix, &legacy))?;
    if outcome.counter_changed {
        db.bump_config_generation();
    }
    Ok(FriendNumberLegacyRestoreResult {
        total: outcome.total,
        changed: outcome.changed,
        kept_target_only: outcome.kept_target_only,
        reassigned: outcome.reassigned,
        backup_path: Some(backup_path.to_string_lossy().into_owned()),
    })
}

fn backup_target_database(db: &DatabaseService) -> Result<PathBuf, Error> {
    let db_path = db.db_path();
    let parent = db_path.parent().unwrap_or_else(|| Path::new("."));
    let backup_directory = parent.join(BACKUP_DIRECTORY);
    std::fs::create_dir_all(&backup_directory)?;
    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f");
    let base_name = format!("VRCX_DLC0-friend-numbers-{stamp}");
    let mut destination = backup_directory.join(format!("{base_name}.sqlite3"));
    let mut suffix = 1u32;
    while destination.exists() {
        destination = backup_directory.join(format!("{base_name}-{suffix}.sqlite3"));
        suffix += 1;
    }
    crate::profile_import::snapshot_profile_database(db_path, &destination).map_err(|error| {
        Error::Database(format!("Failed to back up the target database: {error}"))
    })?;
    Ok(destination)
}

fn apply_in_transaction(
    tx: &mut DatabaseWriteTransaction<'_>,
    owner_user_id: &str,
    user_prefix: &str,
    legacy: &LegacyFriendNumberRoster,
) -> Result<ApplyOutcome, Error> {
    let target_rows = query_target_rows_in_transaction(tx, user_prefix)?;
    let total = target_rows.len() as i64;
    let history_max = query_history_max_in_transaction(tx, user_prefix)?;
    let target_counter = read_friend_number_counter_in_transaction(tx, owner_user_id)?;
    let legacy_by_id: HashMap<&str, Option<i64>> = legacy
        .entries
        .iter()
        .map(|entry| (entry.user_id.as_str(), entry.friend_number))
        .collect();

    let current_max = target_rows
        .iter()
        .map(|row| row.friend_number)
        .filter(|number| *number > 0)
        .max()
        .unwrap_or(0);

    let mut kinds = Vec::with_capacity(target_rows.len());
    let mut final_numbers = Vec::with_capacity(target_rows.len());
    let mut occupied_positive: HashSet<i64> = HashSet::new();
    let mut changed = 0i64;
    let mut restored_max = 0i64;

    // 第一步：精确匹配的行按老库有效序号恢复；无效源序号保持目标现值。
    for row in &target_rows {
        match legacy_by_id.get(row.user_id.as_str()) {
            Some(Some(legacy_number)) => {
                let final_number = *legacy_number;
                kinds.push(RowKind::Matched);
                final_numbers.push(final_number);
                if final_number != row.friend_number {
                    changed += 1;
                }
                if final_number > 0 {
                    occupied_positive.insert(final_number);
                    restored_max = restored_max.max(final_number);
                }
            }
            Some(None) => {
                kinds.push(RowKind::Matched);
                final_numbers.push(row.friend_number);
                if row.friend_number > 0 {
                    occupied_positive.insert(row.friend_number);
                    restored_max = restored_max.max(row.friend_number);
                }
            }
            None => {
                kinds.push(RowKind::TargetOnly);
                final_numbers.push(row.friend_number);
            }
        }
    }

    // 第二步：目标独有好友保留不冲突的当前号，冲突的按名册顺序重新分配。
    let reassign_base = restored_max
        .max(current_max)
        .max(history_max)
        .max(target_counter)
        .max(legacy.counter);
    let mut next_reassign = reassign_base
        .checked_add(1)
        .ok_or_else(|| Error::Custom("Friend number range is exhausted.".into()))?;
    let mut kept_target_only = 0i64;
    let mut reassigned = 0i64;
    for (index, row) in target_rows.iter().enumerate() {
        if kinds[index] != RowKind::TargetOnly {
            continue;
        }
        let current_number = row.friend_number;
        if current_number > 0 {
            if !occupied_positive.contains(&current_number) {
                occupied_positive.insert(current_number);
                kept_target_only += 1;
            } else {
                while next_reassign <= 0 || occupied_positive.contains(&next_reassign) {
                    next_reassign = next_reassign
                        .checked_add(1)
                        .ok_or_else(|| Error::Custom("Friend number range is exhausted.".into()))?;
                }
                final_numbers[index] = next_reassign;
                occupied_positive.insert(next_reassign);
                next_reassign = next_reassign
                    .checked_add(1)
                    .ok_or_else(|| Error::Custom("Friend number range is exhausted.".into()))?;
                reassigned += 1;
            }
        } else {
            // 0 / 负号不构成正序号冲突：按「不冲突就保留」保持现值。
            kept_target_only += 1;
        }
    }

    // 第三步：提交前校验最终正序号无重复；无法消解则整体回滚。
    let mut seen_positive = HashSet::with_capacity(final_numbers.len());
    for number in &final_numbers {
        if *number > 0 && !seen_positive.insert(*number) {
            return Err(Error::Custom(format!(
                "恢复好友序号失败：最终正序号 {number} 重复，已整体回滚。"
            )));
        }
    }

    // 第四步：只更新序号真正变化的行。
    for (index, row) in target_rows.iter().enumerate() {
        let final_number = final_numbers[index];
        if final_number == row.friend_number {
            continue;
        }
        tx.execute_non_query(
            &format!(
                "UPDATE {user_prefix}_friend_log_current SET friend_number = @friend_number WHERE user_id = @user_id"
            ),
            &ParamsBuilder::new()
                .set("friend_number", final_number)
                .set("user_id", row.user_id.clone())
                .build(),
        )?;
    }

    // 第五步：计数器只增不减（旧库保留的空号不回收）。
    let final_max_positive = final_numbers
        .iter()
        .copied()
        .filter(|number| *number > 0)
        .max()
        .unwrap_or(0);
    let final_counter = target_counter
        .max(legacy.counter)
        .max(history_max)
        .max(final_max_positive);
    let mut counter_changed = false;
    if final_counter > target_counter {
        write_friend_number_counter_in_transaction(tx, owner_user_id, final_counter)?;
        counter_changed = true;
    }

    Ok(ApplyOutcome {
        total,
        changed,
        kept_target_only,
        reassigned,
        counter_changed,
    })
}

fn query_target_rows(
    db: &DatabaseService,
    user_prefix: &str,
) -> Result<Vec<TargetFriendRow>, Error> {
    let rows = db.execute(
        &format!(
            "SELECT user_id, display_name, friend_number FROM {user_prefix}_friend_log_current ORDER BY friend_number ASC, display_name COLLATE NOCASE ASC, user_id ASC"
        ),
        &Default::default(),
    )?;
    Ok(rows
        .iter()
        .filter_map(|row| target_row_from_values(row))
        .collect())
}

fn query_target_rows_in_transaction(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
) -> Result<Vec<TargetFriendRow>, Error> {
    let rows = tx.execute(
        &format!(
            "SELECT user_id, display_name, friend_number FROM {user_prefix}_friend_log_current ORDER BY friend_number ASC, display_name COLLATE NOCASE ASC, user_id ASC"
        ),
        &Default::default(),
    )?;
    Ok(rows
        .iter()
        .filter_map(|row| target_row_from_values(row))
        .collect())
}

fn target_row_from_values(row: &[serde_json::Value]) -> Option<TargetFriendRow> {
    let user_id = normalize_text(row_string(row, 0));
    if user_id.is_empty() {
        return None;
    }
    Some(TargetFriendRow {
        user_id,
        friend_number: row_i64(row, 2),
    })
}

fn query_history_max(db: &DatabaseService, user_prefix: &str) -> Result<i64, Error> {
    let rows = db.execute(
        &format!("SELECT COALESCE(MAX(friend_number), 0) FROM {user_prefix}_friend_log_history"),
        &Default::default(),
    )?;
    Ok(rows
        .first()
        .and_then(|row| row.first())
        .and_then(value_to_i64)
        .unwrap_or(0)
        .max(0))
}

fn query_history_max_in_transaction(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
) -> Result<i64, Error> {
    let rows = tx.execute(
        &format!("SELECT COALESCE(MAX(friend_number), 0) FROM {user_prefix}_friend_log_history"),
        &Default::default(),
    )?;
    Ok(rows
        .first()
        .and_then(|row| row.first())
        .and_then(value_to_i64)
        .unwrap_or(0)
        .max(0))
}

#[cfg(test)]
mod tests;
