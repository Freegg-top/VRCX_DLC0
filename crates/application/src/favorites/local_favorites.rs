use vrcx_0_contracts::{
    social_aggregates::{FavoriteLocalInput, FavoriteOutput},
    FavoriteRow, LocalFavoriteGroup,
};

use vrcx_0_application_core::{AuthenticatedMutationContext, Result};
use vrcx_0_application_core::{
    FavoriteChange, FavoriteChangeScope, FavoriteEntityKind, FavoritesChangedPayload,
    RuntimeEventBus,
};
use vrcx_0_core::OwnerId;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FavoriteMoveResult {
    pub removed: i64,
    pub added: i64,
}

pub trait FavoriteStore: Send + Sync {
    fn list_groups(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
    ) -> Result<Vec<LocalFavoriteGroup>>;
    fn create_group(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
        name: &str,
    ) -> Result<LocalFavoriteGroup>;
    fn rename_group(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
        group_id: i64,
        name: &str,
    ) -> Result<i64>;
    fn delete_group(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
        group_id: i64,
    ) -> Result<i64>;
    fn reorder_groups(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
        group_ids: &[i64],
    ) -> Result<Vec<LocalFavoriteGroup>>;
    fn list(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
    ) -> Result<Vec<FavoriteRow>>;
    fn list_custom_order(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
    ) -> Result<Vec<FavoriteRow>>;
    fn add(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
        entity_id: String,
        group_id: i64,
    ) -> Result<i64>;
    fn remove(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
        entity_id: String,
        group_id: i64,
    ) -> Result<i64>;
    fn move_between_groups(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
        entity_id: String,
        source_group_id: i64,
        target_group_id: i64,
    ) -> Result<FavoriteMoveResult>;
    fn reorder(
        &self,
        owner_user_id: Option<&OwnerId>,
        kind: FavoriteEntityKind,
        group_id: i64,
        entity_ids: Vec<String>,
    ) -> Result<i64>;
    fn mutate_local(
        &self,
        owner_user_id: &OwnerId,
        input: FavoriteLocalInput,
    ) -> Result<FavoriteOutput>;
}

#[derive(Clone, Debug, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LocalFavoriteSnapshot {
    pub favorites: Vec<FavoriteRow>,
    pub groups: Vec<LocalFavoriteGroup>,
}

pub(super) struct LocalFavoriteMutationDeps<'a> {
    pub store: &'a dyn FavoriteStore,
    pub event_bus: &'a RuntimeEventBus,
    pub mutation: AuthenticatedMutationContext<'a>,
    /// 显式动作账号（None = 当前活跃会话）。副账号本地收藏写用它指定 owner。
    pub owner: Option<OwnerId>,
}

impl LocalFavoriteMutationDeps<'_> {
    fn owner(&self) -> OwnerId {
        self.owner
            .clone()
            .unwrap_or_else(|| OwnerId::new(self.mutation.scope().current_user_id.clone()))
    }
}

fn notify_local_favorite_change(
    deps: &LocalFavoriteMutationDeps<'_>,
    kind: FavoriteEntityKind,
    change: FavoriteChange,
) {
    // 变更投影的 owner = 真正被写的账号（可能是 actingUserId 指定的副账号），
    // 前端按 ownerUserId 刷新对应账号的收藏视图。
    let owner = deps.owner();
    let endpoint = deps.mutation.scope().endpoint.clone();
    let payload = if kind == FavoriteEntityKind::World {
        FavoritesChangedPayload::from_changes_for_owner(
            owner.as_str(),
            &endpoint,
            FavoriteChangeScope::World,
            true,
            false,
            Vec::new(),
        )
    } else {
        FavoritesChangedPayload::from_changes_for_owner(
            owner.as_str(),
            &endpoint,
            kind.into(),
            true,
            false,
            vec![change],
        )
    };
    deps.event_bus.emit(payload);
}

pub(super) fn add_local_favorite_scoped(
    deps: &LocalFavoriteMutationDeps<'_>,
    kind: FavoriteEntityKind,
    entity_id: String,
    group_id: i64,
) -> Result<i64> {
    deps.mutation.ensure_current()?;
    let affected = deps
        .store
        .add(Some(&deps.owner()), kind, entity_id.clone(), group_id)?;
    deps.mutation.ensure_current()?;
    notify_local_favorite_change(
        deps,
        kind,
        FavoriteChange::LocalAdded {
            kind,
            entity_id,
            group_id,
        },
    );
    Ok(affected)
}

pub(super) fn remove_local_favorite_scoped(
    deps: &LocalFavoriteMutationDeps<'_>,
    kind: FavoriteEntityKind,
    entity_id: String,
    group_id: i64,
) -> Result<i64> {
    deps.mutation.ensure_current()?;
    let affected = deps
        .store
        .remove(Some(&deps.owner()), kind, entity_id.clone(), group_id)?;
    deps.mutation.ensure_current()?;
    notify_local_favorite_change(
        deps,
        kind,
        FavoriteChange::LocalRemoved {
            kind,
            entity_id,
            group_id,
        },
    );
    Ok(affected)
}

pub fn list_local_favorites(
    store: &dyn FavoriteStore,
    owner_user_id: &OwnerId,
    kind: FavoriteEntityKind,
) -> Result<Vec<FavoriteRow>> {
    store.list(Some(owner_user_id), kind)
}

pub fn list_local_favorite_custom_order(
    store: &dyn FavoriteStore,
    owner_user_id: &OwnerId,
    kind: FavoriteEntityKind,
) -> Result<Vec<FavoriteRow>> {
    store.list_custom_order(Some(owner_user_id), kind)
}

pub fn get_local_favorite_snapshot(
    store: &dyn FavoriteStore,
    owner_user_id: &OwnerId,
    kind: FavoriteEntityKind,
) -> Result<LocalFavoriteSnapshot> {
    Ok(LocalFavoriteSnapshot {
        favorites: list_local_favorites(store, owner_user_id, kind)?,
        groups: store.list_groups(Some(owner_user_id), kind)?,
    })
}

/// 收藏行的实体 id（`user_id` / `avatar_id` / `world_id` 只有一个非空）。
///
/// 跨账号合并按它去重；极端情况下三者都为空时退回「分组 + 创建时间」，
/// 保证空 id 行也不会被错误地合并成一条。
fn favorite_row_entity_id(row: &FavoriteRow) -> Option<&str> {
    row.user_id
        .as_deref()
        .or(row.avatar_id.as_deref())
        .or(row.world_id.as_deref())
        .map(str::trim)
        .filter(|id| !id.is_empty())
}

/// 跨账号合并收藏行：同一实体只保留先见条目（owner 列表顺序优先），
/// 其他账号的同实体条目丢弃（分组信息属于各账号自己的视图，不混入）。
fn merge_favorite_rows(owner_rows: Vec<Vec<FavoriteRow>>) -> Vec<FavoriteRow> {
    let mut seen = std::collections::HashSet::<(String, i64, String)>::new();
    let mut merged = Vec::new();
    for rows in owner_rows {
        for row in rows {
            let key = match favorite_row_entity_id(&row) {
                Some(entity_id) => (String::new(), 0, entity_id.to_string()),
                None => (row.group_name.clone(), row.group_id, row.created_at.clone()),
            };
            if seen.insert(key) {
                merged.push(row);
            }
        }
    }
    merged
}

/// 跨账号合并收藏分组：分组 id 是全局自增主键（`vrcx0_favorite_group.id`），
/// 不同账号不会撞 id；共享分组（`shared = true`）只出现一次。
fn merge_favorite_groups(owner_groups: Vec<Vec<LocalFavoriteGroup>>) -> Vec<LocalFavoriteGroup> {
    let mut seen = std::collections::HashSet::<i64>::new();
    let mut merged = Vec::new();
    for groups in owner_groups {
        for group in groups {
            if seen.insert(group.id) {
                merged.push(group);
            }
        }
    }
    merged
}

/// 跨账号收藏列表（ownerUserIds 聚合视图）。
///
/// `owners` 为空时返回空列表；调用方（LocalDataRuntime）保证 None / 空
/// 仍走原来的单账号路径，这里只负责真正的多账号合并。
pub fn list_local_favorites_for_owners(
    store: &dyn FavoriteStore,
    owner_user_ids: &[OwnerId],
    kind: FavoriteEntityKind,
) -> Result<Vec<FavoriteRow>> {
    let owners = normalized_owners(owner_user_ids);
    let mut rows = Vec::with_capacity(owners.len());
    for owner_user_id in &owners {
        rows.push(list_local_favorites(store, owner_user_id, kind)?);
    }
    Ok(merge_favorite_rows(rows))
}

pub fn list_local_favorite_custom_order_for_owners(
    store: &dyn FavoriteStore,
    owner_user_ids: &[OwnerId],
    kind: FavoriteEntityKind,
) -> Result<Vec<FavoriteRow>> {
    let owners = normalized_owners(owner_user_ids);
    let mut rows = Vec::with_capacity(owners.len());
    for owner_user_id in &owners {
        rows.push(list_local_favorite_custom_order(
            store,
            owner_user_id,
            kind,
        )?);
    }
    Ok(merge_favorite_rows(rows))
}

pub fn get_local_favorite_snapshot_for_owners(
    store: &dyn FavoriteStore,
    owner_user_ids: &[OwnerId],
    kind: FavoriteEntityKind,
) -> Result<LocalFavoriteSnapshot> {
    let owners = normalized_owners(owner_user_ids);
    let mut favorite_rows = Vec::with_capacity(owners.len());
    let mut group_rows = Vec::with_capacity(owners.len());
    for owner_user_id in &owners {
        favorite_rows.push(list_local_favorites(store, owner_user_id, kind)?);
        group_rows.push(store.list_groups(Some(owner_user_id), kind)?);
    }
    Ok(LocalFavoriteSnapshot {
        favorites: merge_favorite_rows(favorite_rows),
        groups: merge_favorite_groups(group_rows),
    })
}

/// 去空白 + 去重 + 保序（与 persistence 层 `normalized_owner_user_ids` 同语义）。
fn normalized_owners(owner_user_ids: &[OwnerId]) -> Vec<OwnerId> {
    let mut seen = std::collections::HashSet::new();
    owner_user_ids
        .iter()
        .filter_map(|owner| {
            let user_id = owner.as_str().trim();
            (!user_id.is_empty() && seen.insert(user_id.to_string())).then(|| OwnerId::new(user_id))
        })
        .collect()
}

pub(super) fn reorder_local_favorite_groups_scoped(
    deps: &LocalFavoriteMutationDeps<'_>,
    kind: FavoriteEntityKind,
    group_ids: Vec<i64>,
) -> Result<Vec<LocalFavoriteGroup>> {
    deps.mutation.ensure_current()?;
    let groups = deps
        .store
        .reorder_groups(Some(&deps.owner()), kind, &group_ids)?;
    deps.mutation.ensure_current()?;
    deps.event_bus.emit(FavoritesChangedPayload::invalidated(
        deps.mutation.scope(),
        kind.into(),
        true,
        false,
    ));
    Ok(groups)
}

pub(super) fn reorder_local_favorites_scoped(
    deps: &LocalFavoriteMutationDeps<'_>,
    kind: FavoriteEntityKind,
    group_id: i64,
    entity_ids: Vec<String>,
) -> Result<i64> {
    deps.mutation.ensure_current()?;
    let affected = deps
        .store
        .reorder(Some(&deps.owner()), kind, group_id, entity_ids)?;
    deps.mutation.ensure_current()?;
    Ok(affected)
}

pub(super) fn create_local_favorite_group_scoped(
    deps: &LocalFavoriteMutationDeps<'_>,
    kind: FavoriteEntityKind,
    name: String,
) -> Result<LocalFavoriteGroup> {
    deps.mutation.ensure_current()?;
    let group = deps.store.create_group(Some(&deps.owner()), kind, &name)?;
    deps.mutation.ensure_current()?;
    notify_local_favorite_change(
        deps,
        kind,
        FavoriteChange::LocalGroupCreated {
            group: group.clone(),
        },
    );
    Ok(group)
}

pub(super) fn rename_local_favorite_group_scoped(
    deps: &LocalFavoriteMutationDeps<'_>,
    kind: FavoriteEntityKind,
    group_id: i64,
    name: String,
) -> Result<i64> {
    deps.mutation.ensure_current()?;
    let affected = deps
        .store
        .rename_group(Some(&deps.owner()), kind, group_id, &name)?;
    deps.mutation.ensure_current()?;
    if affected > 0 {
        notify_local_favorite_change(
            deps,
            kind,
            FavoriteChange::LocalGroupRenamed {
                kind,
                group_id,
                name: name.trim().to_string(),
            },
        );
    }
    Ok(affected)
}

pub(super) fn delete_local_favorite_group_scoped(
    deps: &LocalFavoriteMutationDeps<'_>,
    kind: FavoriteEntityKind,
    group_id: i64,
) -> Result<i64> {
    deps.mutation.ensure_current()?;
    let affected = deps
        .store
        .delete_group(Some(&deps.owner()), kind, group_id)?;
    deps.mutation.ensure_current()?;
    notify_local_favorite_change(
        deps,
        kind,
        FavoriteChange::LocalGroupDeleted { kind, group_id },
    );
    Ok(affected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::favorites::test_support::TestFavoriteStore;

    #[test]
    fn for_owners_merges_entities_and_keeps_the_first_owner_group() {
        let store = TestFavoriteStore::default();
        let owner_a = OwnerId::new("usr_a");
        let owner_b = OwnerId::new("usr_b");
        let group_a = store
            .create_group(Some(&owner_a), FavoriteEntityKind::Friend, "Group A")
            .unwrap()
            .id;
        let group_b = store
            .create_group(Some(&owner_b), FavoriteEntityKind::Friend, "Group B")
            .unwrap()
            .id;
        // 两个账号都收藏 usr_shared；只有 B 收藏 usr_only_b。
        store
            .add(
                Some(&owner_a),
                FavoriteEntityKind::Friend,
                "usr_shared".into(),
                group_a,
            )
            .unwrap();
        store
            .add(
                Some(&owner_b),
                FavoriteEntityKind::Friend,
                "usr_shared".into(),
                group_b,
            )
            .unwrap();
        store
            .add(
                Some(&owner_b),
                FavoriteEntityKind::Friend,
                "usr_only_b".into(),
                group_b,
            )
            .unwrap();

        let owners = vec![owner_a, owner_b];
        let rows =
            list_local_favorites_for_owners(&store, &owners, FavoriteEntityKind::Friend).unwrap();
        assert_eq!(rows.len(), 2, "同一实体跨账号只保留一条");
        let shared = rows
            .iter()
            .find(|row| row.user_id.as_deref() == Some("usr_shared"))
            .expect("shared row");
        assert_eq!(shared.group_id, group_a, "保留先见账号的分组归属");
        assert_eq!(shared.group_name, "Group A");

        // 自定义排序视图使用同一合并语义。
        let ordered = list_local_favorite_custom_order_for_owners(
            &store,
            &owners,
            FavoriteEntityKind::Friend,
        )
        .unwrap();
        assert_eq!(ordered.len(), 2);

        // 快照 = 合并收藏行 + 分组并集。
        let snapshot =
            get_local_favorite_snapshot_for_owners(&store, &owners, FavoriteEntityKind::Friend)
                .unwrap();
        assert_eq!(snapshot.favorites.len(), 2);
        assert_eq!(snapshot.groups.len(), 2);
        assert!(snapshot.groups.iter().any(|group| group.name == "Group A"));
        assert!(snapshot.groups.iter().any(|group| group.name == "Group B"));

        // 空 owner 列表不落回任何账号。
        assert!(list_local_favorites_for_owners(
            &store,
            &[OwnerId::new("  ")],
            FavoriteEntityKind::Friend
        )
        .unwrap()
        .is_empty());
    }
}
