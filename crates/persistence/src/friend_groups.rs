use crate::common::{normalize_text, now_iso, row_string, ParamsBuilder};
use crate::database::schema::ensure_user_store_tables;
use crate::database::DatabaseService;
use crate::ownership::OwnerId;
use crate::realtime::normalize_user_table_prefix;
use crate::Error;
pub use vrcx_0_contracts::friend_groups::{
    FriendGroupRefOutput, FriendGroupSnapshotOutput, FriendGroupSnapshotSaveInput,
};

#[cfg(test)]
mod tests;

/// 读取当前账号已持久化的全部好友分组快照。
///
/// 表名按 `user_prefix` 分账号隔离，查询天然只命中当前账号；
/// 旧数据里 `group_ids` 不是合法 JSON 数组时该行按「没有分组」处理，
/// 空 `user_id` 行直接跳过。owner 为空时返回空列表（尚未登录）。
pub fn friend_group_snapshot_list(
    db: &DatabaseService,
    owner_user_id: OwnerId,
) -> Result<Vec<FriendGroupSnapshotOutput>, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    Ok(db
        .execute(
            &format!(
                "SELECT user_id, group_ids, updated_at
                 FROM {user_prefix}_friend_group_snapshot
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
            Some(FriendGroupSnapshotOutput {
                user_id,
                groups: parse_groups(&row_string(&row, 1)),
                updated_at: row_string(&row, 2),
            })
        })
        .collect())
}

/// 保存一份好友分组快照（按 (账号, user_id) 覆盖写）。
///
/// `updated_at` 由后端写入当前时间，避免前端时钟不可信；
/// 分组 id 会去空白、按 id 去重后以 JSON 数组落库。
pub fn friend_group_snapshot_save(
    db: &DatabaseService,
    owner_user_id: OwnerId,
    input: FriendGroupSnapshotSaveInput,
) -> Result<(), Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    let user_id = normalize_text(&input.user_id);
    if owner_user_id.is_empty() || user_id.is_empty() {
        return Err(Error::InvalidData(
            "Friend group snapshot save requires an owner user id and a target user id.".into(),
        ));
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_user_store_tables(db, &user_prefix)?;
    let groups = normalize_groups(&input.groups);
    let groups_json = serde_json::to_string(&groups)?;
    db.execute_non_query(
        &format!(
            "INSERT OR REPLACE INTO {user_prefix}_friend_group_snapshot
                (user_id, group_ids, updated_at)
             VALUES (@user_id, @group_ids, @updated_at)"
        ),
        &ParamsBuilder::new()
            .set("user_id", user_id)
            .set("group_ids", groups_json)
            .set("updated_at", now_iso())
            .build(),
    )?;
    Ok(())
}

fn normalize_groups(groups: &[FriendGroupRefOutput]) -> Vec<FriendGroupRefOutput> {
    let mut normalized: Vec<FriendGroupRefOutput> = Vec::with_capacity(groups.len());
    for group in groups {
        let id = normalize_text(&group.id);
        if id.is_empty() || normalized.iter().any(|group| group.id == id) {
            continue;
        }
        normalized.push(FriendGroupRefOutput {
            id,
            name: group.name.clone(),
        });
    }
    normalized
}

fn parse_groups(value: &str) -> Vec<FriendGroupRefOutput> {
    serde_json::from_str::<Vec<FriendGroupRefOutput>>(value)
        .map(|groups| normalize_groups(&groups))
        .unwrap_or_default()
}
