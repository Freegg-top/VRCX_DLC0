use std::sync::Arc;

use vrcx_0_application_core::{
    FavoriteChangeScope, FavoritesChangedPayload, RemoteMutationGate, RuntimeAuthScope,
    RuntimeAuthScopeSnapshot, RuntimeDiagnostics, RuntimeEventBus, RuntimeOperationStatus,
    RuntimeSyncEngine, WorldCache,
};
use vrcx_0_contracts::social_aggregates::{FavoriteLocalInput, FavoriteOutput};
use vrcx_0_core::FavoriteEntityKind;

use super::acting::{resolve_favorite_acting, FavoriteActing};
use super::bulk_remove::{remove_favorites_selection, FavoriteBulkRemoveDeps};
use super::favorite_transfer::{transfer_favorite_selection, FavoriteTransferDeps};
use super::local_favorites::{
    add_local_favorite_scoped, create_local_favorite_group_scoped,
    delete_local_favorite_group_scoped, remove_local_favorite_scoped,
    rename_local_favorite_group_scoped, reorder_local_favorite_groups_scoped,
    reorder_local_favorites_scoped, LocalFavoriteMutationDeps,
};
use super::remote_favorites::{
    add_remote_favorite_as, clear_remote_favorite_group_as, delete_remote_favorite_as,
    save_remote_favorite_group_as, FavoriteRemoteMutationDeps,
};
use super::remote_move::{
    list_remote_favorites, move_remote_favorites, FavoriteRemoteListInput, FavoriteRemoteListing,
    FavoriteRemoteMoveInput, FavoriteRemoteMoveOutput,
};
use super::{
    FavoriteBulkRemoveInput, FavoriteBulkRemoveResult, FavoriteImportLocation,
    FavoriteImportOperation, FavoriteImportStatus, FavoriteRemoteAddInput,
    FavoriteRemoteDeleteInput, FavoriteRemoteGroupClearInput, FavoriteRemoteGroupSaveInput,
    FavoriteTransferSelectionInput, FavoriteTransferSelectionResult, LocalFavoriteGroup,
};
use crate::accounts::ActingAccountClient;
use vrcx_0_application_core::{AuthenticatedMutationContext, Result};
use vrcx_0_core::OwnerId;

#[derive(Clone)]
pub struct FavoriteMutationCoordinator {
    store: Arc<dyn super::FavoriteStore>,
    remote: Arc<dyn super::FavoriteRemote>,
    diagnostics: RuntimeDiagnostics,
    sync: RuntimeSyncEngine,
    event_bus: RuntimeEventBus,
    auth_scope: RuntimeAuthScope,
    remote_mutations: Arc<RemoteMutationGate>,
    world_cache: Arc<WorldCache>,
    /// 动作身份端口（`actingUserId` 指定的副账号远程写用）。宿主未装配时
    /// 传 None：actingUserId 会得到明确的「不可用」错误而不是静默写错账号。
    acting: Option<Arc<dyn ActingAccountClient>>,
}

#[derive(Clone)]
pub struct FavoriteMutationRuntimeDeps {
    diagnostics: RuntimeDiagnostics,
    sync: RuntimeSyncEngine,
    event_bus: RuntimeEventBus,
    auth_scope: RuntimeAuthScope,
    remote_mutations: Arc<RemoteMutationGate>,
    world_cache: Arc<WorldCache>,
    acting: Option<Arc<dyn ActingAccountClient>>,
}

impl FavoriteMutationRuntimeDeps {
    pub fn new(
        diagnostics: RuntimeDiagnostics,
        sync: RuntimeSyncEngine,
        event_bus: RuntimeEventBus,
        auth_scope: RuntimeAuthScope,
        remote_mutations: Arc<RemoteMutationGate>,
        world_cache: Arc<WorldCache>,
    ) -> Self {
        Self {
            diagnostics,
            sync,
            event_bus,
            auth_scope,
            remote_mutations,
            world_cache,
            acting: None,
        }
    }

    /// 注入动作身份端口（多账号：以已保存账号身份写远程收藏）。
    pub fn with_acting(mut self, acting: Arc<dyn ActingAccountClient>) -> Self {
        self.acting = Some(acting);
        self
    }
}

impl FavoriteMutationCoordinator {
    pub fn new(
        store: Arc<dyn super::FavoriteStore>,
        remote: Arc<dyn super::FavoriteRemote>,
        runtime: FavoriteMutationRuntimeDeps,
    ) -> Self {
        Self {
            store,
            remote,
            diagnostics: runtime.diagnostics,
            sync: runtime.sync,
            event_bus: runtime.event_bus,
            auth_scope: runtime.auth_scope,
            remote_mutations: runtime.remote_mutations,
            world_cache: runtime.world_cache,
            acting: runtime.acting,
        }
    }

    fn capture(&self, label: &'static str) -> Result<AuthenticatedMutationContext<'_>> {
        AuthenticatedMutationContext::capture(&self.auth_scope, &self.remote_mutations, label)
    }

    fn local_deps(&self, label: &'static str) -> Result<LocalFavoriteMutationDeps<'_>> {
        self.local_deps_for_owner(label, None)
    }

    fn local_deps_for_owner(
        &self,
        label: &'static str,
        owner: Option<OwnerId>,
    ) -> Result<LocalFavoriteMutationDeps<'_>> {
        Ok(LocalFavoriteMutationDeps {
            store: self.store.as_ref(),
            event_bus: &self.event_bus,
            mutation: self.capture(label)?,
            owner,
        })
    }

    fn remote_deps(&self, label: &'static str) -> Result<FavoriteRemoteMutationDeps<'_>> {
        Ok(FavoriteRemoteMutationDeps {
            remote: self.remote.as_ref(),
            event_bus: &self.event_bus,
            mutation: self.capture(label)?,
            acting: self.acting.as_deref(),
        })
    }

    fn notify_invalidated(
        &self,
        scope: &RuntimeAuthScopeSnapshot,
        kind: FavoriteChangeScope,
        local_changed: bool,
        remote_changed: bool,
    ) {
        self.notify_invalidated_as(scope, None, kind, local_changed, remote_changed);
    }

    /// 变更投影：动作账号归到该账号名下，主会话保持原 payload。
    fn notify_invalidated_as(
        &self,
        scope: &RuntimeAuthScopeSnapshot,
        acting: Option<&FavoriteActing<'_>>,
        kind: FavoriteChangeScope,
        local_changed: bool,
        remote_changed: bool,
    ) {
        if !local_changed && !remote_changed {
            return;
        }
        let payload = match acting {
            Some(acting) => FavoritesChangedPayload::from_changes_for_owner(
                acting.owner().as_str(),
                acting.endpoint(),
                kind,
                local_changed,
                remote_changed,
                Vec::new(),
            ),
            None => {
                FavoritesChangedPayload::invalidated(scope, kind, local_changed, remote_changed)
            }
        };
        self.event_bus.emit(payload);
    }

    /// 解析动作身份：None / 空 / 与会话账号相同 → 主会话（零回归）。
    fn resolve_acting(
        &self,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<Option<FavoriteActing<'_>>> {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        resolve_favorite_acting(self.acting.as_deref(), acting_user_id, &active_user_id)
    }

    /// 后台状态机（收藏导入）用的动作身份端口。
    pub(crate) fn acting_port(&self) -> Option<Arc<dyn ActingAccountClient>> {
        self.acting.clone()
    }

    pub fn add_local(
        &self,
        kind: FavoriteEntityKind,
        entity_id: String,
        group_id: i64,
    ) -> Result<i64> {
        add_local_favorite_scoped(
            &self.local_deps("Local favorite mutation")?,
            kind,
            entity_id,
            group_id,
        )
    }

    /// 本地收藏添加；`owner_user_id` 为 Some(其他账号) 时写到该账号的 owner 范围。
    pub fn add_local_for_owner(
        &self,
        kind: FavoriteEntityKind,
        entity_id: String,
        group_id: i64,
        owner_user_id: Option<&OwnerId>,
    ) -> Result<i64> {
        let Some(owner_user_id) = owner_user_id else {
            return self.add_local(kind, entity_id, group_id);
        };
        add_local_favorite_scoped(
            &self.local_deps_for_owner("Local favorite mutation", Some(owner_user_id.clone()))?,
            kind,
            entity_id,
            group_id,
        )
    }

    pub fn remove_local(
        &self,
        kind: FavoriteEntityKind,
        entity_id: String,
        group_id: i64,
    ) -> Result<i64> {
        remove_local_favorite_scoped(
            &self.local_deps("Local favorite mutation")?,
            kind,
            entity_id,
            group_id,
        )
    }

    /// 本地收藏移除；`owner_user_id` 为 Some(其他账号) 时操作该账号的 owner 范围。
    pub fn remove_local_for_owner(
        &self,
        kind: FavoriteEntityKind,
        entity_id: String,
        group_id: i64,
        owner_user_id: Option<&OwnerId>,
    ) -> Result<i64> {
        let Some(owner_user_id) = owner_user_id else {
            return self.remove_local(kind, entity_id, group_id);
        };
        remove_local_favorite_scoped(
            &self.local_deps_for_owner("Local favorite mutation", Some(owner_user_id.clone()))?,
            kind,
            entity_id,
            group_id,
        )
    }

    pub fn create_local_group(
        &self,
        kind: FavoriteEntityKind,
        name: String,
    ) -> Result<LocalFavoriteGroup> {
        create_local_favorite_group_scoped(&self.local_deps("Local favorite mutation")?, kind, name)
    }

    pub fn rename_local_group(
        &self,
        kind: FavoriteEntityKind,
        group_id: i64,
        name: String,
    ) -> Result<i64> {
        rename_local_favorite_group_scoped(
            &self.local_deps("Local favorite mutation")?,
            kind,
            group_id,
            name,
        )
    }

    pub fn delete_local_group(&self, kind: FavoriteEntityKind, group_id: i64) -> Result<i64> {
        delete_local_favorite_group_scoped(
            &self.local_deps("Local favorite mutation")?,
            kind,
            group_id,
        )
    }

    pub fn reorder_local_groups(
        &self,
        kind: FavoriteEntityKind,
        group_ids: Vec<i64>,
    ) -> Result<Vec<LocalFavoriteGroup>> {
        reorder_local_favorite_groups_scoped(
            &self.local_deps("Local favorite mutation")?,
            kind,
            group_ids,
        )
    }

    pub fn reorder_local(
        &self,
        kind: FavoriteEntityKind,
        group_id: i64,
        entity_ids: Vec<String>,
    ) -> Result<i64> {
        reorder_local_favorites_scoped(
            &self.local_deps("Local favorite mutation")?,
            kind,
            group_id,
            entity_ids,
        )
    }

    pub fn mutate_local(
        &self,
        label: &'static str,
        input: FavoriteLocalInput,
    ) -> Result<FavoriteOutput> {
        let dry_run = input.dry_run;
        let mutation = self.capture(label)?;
        let output = self.store.mutate_local(
            &OwnerId::new(mutation.scope().current_user_id.clone()),
            input,
        )?;
        if !dry_run {
            mutation.ensure_current()?;
            self.notify_invalidated(mutation.scope(), output.kind.into(), true, false);
        }
        Ok(output)
    }

    pub async fn add_remote(
        &self,
        label: &'static str,
        input: FavoriteRemoteAddInput,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        self.add_remote_as(label, input, None).await
    }

    /// 远程收藏添加；`acting_user_id` 为 Some(其他账号) 时用该账号隔离客户端执行。
    pub async fn add_remote_as(
        &self,
        label: &'static str,
        input: FavoriteRemoteAddInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        let deps = self.remote_deps(label)?;
        add_remote_favorite_as(&deps, input, acting_user_id).await
    }

    pub async fn delete_remote(
        &self,
        label: &'static str,
        input: FavoriteRemoteDeleteInput,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        self.delete_remote_as(label, input, None).await
    }

    /// 远程收藏删除；`acting_user_id` 语义同 [`Self::add_remote_as`]。
    pub async fn delete_remote_as(
        &self,
        label: &'static str,
        input: FavoriteRemoteDeleteInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        let deps = self.remote_deps(label)?;
        delete_remote_favorite_as(&deps, input, acting_user_id).await
    }

    pub async fn save_remote_group(
        &self,
        label: &'static str,
        input: FavoriteRemoteGroupSaveInput,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        self.save_remote_group_as(label, input, None).await
    }

    /// 远程收藏分组保存；`acting_user_id` 语义同 [`Self::add_remote_as`]。
    pub async fn save_remote_group_as(
        &self,
        label: &'static str,
        input: FavoriteRemoteGroupSaveInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        let deps = self.remote_deps(label)?;
        save_remote_favorite_group_as(&deps, input, acting_user_id).await
    }

    pub async fn clear_remote_group(
        &self,
        label: &'static str,
        input: FavoriteRemoteGroupClearInput,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        self.clear_remote_group_as(label, input, None).await
    }

    /// 远程收藏分组清空；`acting_user_id` 语义同 [`Self::add_remote_as`]。
    pub async fn clear_remote_group_as(
        &self,
        label: &'static str,
        input: FavoriteRemoteGroupClearInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        let deps = self.remote_deps(label)?;
        clear_remote_favorite_group_as(&deps, input, acting_user_id).await
    }

    pub async fn move_remote(
        &self,
        input: FavoriteRemoteMoveInput,
    ) -> Result<FavoriteRemoteMoveOutput> {
        let kind = input.kind;
        let mutation = self.capture("Favorite move")?;
        let event_scope = mutation.scope().clone();
        let outcome = move_remote_favorites(&self.transfer_deps(mutation), input).await?;
        self.notify_invalidated(
            &event_scope,
            kind.into(),
            outcome.local_changed,
            outcome.remote_changed,
        );
        Ok(outcome.output)
    }

    pub async fn list_remote(
        &self,
        input: FavoriteRemoteListInput,
    ) -> Result<FavoriteRemoteListing> {
        let mutation = self.capture("Favorite listing")?;
        list_remote_favorites(&self.transfer_deps(mutation), input).await
    }

    fn transfer_deps<'a>(
        &'a self,
        mutation: AuthenticatedMutationContext<'a>,
    ) -> FavoriteTransferDeps<'a> {
        FavoriteTransferDeps {
            store: self.store.as_ref(),
            remote: self.remote.as_ref(),
            world_cache: self.world_cache.as_ref(),
            mutation,
            acting: None,
        }
    }

    pub async fn transfer_selection(
        &self,
        input: FavoriteTransferSelectionInput,
    ) -> Result<FavoriteTransferSelectionResult> {
        self.transfer_selection_with(input, None).await
    }

    /// 批量移动/复制：`acting_user_id` 为 Some(其他已保存账号) 时，
    /// 本地写入落该账号的 owner 分表、远端请求走该账号的隔离客户端。
    pub async fn transfer_selection_as(
        &self,
        input: FavoriteTransferSelectionInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<FavoriteTransferSelectionResult> {
        let acting = self.resolve_acting(acting_user_id)?;
        self.transfer_selection_with(input, acting).await
    }

    async fn transfer_selection_with(
        &self,
        input: FavoriteTransferSelectionInput,
        acting: Option<FavoriteActing<'_>>,
    ) -> Result<FavoriteTransferSelectionResult> {
        let command = "app__favorites_transfer_selection";
        let item_count = input
            .batches
            .iter()
            .map(|batch| batch.items.len())
            .sum::<usize>();
        let kind = input
            .batches
            .first()
            .map(|first| {
                if input.batches.iter().all(|batch| batch.kind == first.kind) {
                    first.kind.into()
                } else {
                    FavoriteChangeScope::All
                }
            })
            .unwrap_or(FavoriteChangeScope::All);
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            format!("Transferring {item_count} favorite item(s)."),
        );
        let mutation = self.capture("Favorite transfer")?;
        let event_scope = mutation.scope().clone();
        let deps = FavoriteTransferDeps {
            store: self.store.as_ref(),
            remote: self.remote.as_ref(),
            world_cache: self.world_cache.as_ref(),
            mutation,
            acting,
        };
        let result = transfer_favorite_selection(&deps, input).await;
        match &result {
            Ok(output) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Ok,
                    format!("succeeded={}, failed={}", output.succeeded, output.failed),
                );
                self.sync.record(
                    "favorite",
                    RuntimeOperationStatus::Ready,
                    format!(
                        "Transferred {} favorite item(s); {} failed.",
                        output.succeeded, output.failed
                    ),
                    0,
                );
                self.notify_invalidated_as(
                    &event_scope,
                    deps.acting.as_ref(),
                    kind,
                    output.local_changed,
                    output.remote_changed,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync.record_failure("favorite", error.to_string());
            }
        }
        result
    }

    pub async fn remove_selection(
        &self,
        input: FavoriteBulkRemoveInput,
    ) -> Result<FavoriteBulkRemoveResult> {
        self.remove_selection_with(input, None).await
    }

    /// 批量删除：`acting_user_id` 语义同 [`Self::transfer_selection_as`]。
    pub async fn remove_selection_as(
        &self,
        input: FavoriteBulkRemoveInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<FavoriteBulkRemoveResult> {
        let acting = self.resolve_acting(acting_user_id)?;
        self.remove_selection_with(input, acting).await
    }

    async fn remove_selection_with(
        &self,
        input: FavoriteBulkRemoveInput,
        acting: Option<FavoriteActing<'_>>,
    ) -> Result<FavoriteBulkRemoveResult> {
        let command = "app__favorites_remove_selection";
        let target_count = input.items.len();
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            format!("Removing {target_count} favorite item(s)."),
        );
        let mutation = self.capture("Favorite bulk remove")?;
        let expected_scope = mutation.scope().clone();
        let deps = FavoriteBulkRemoveDeps {
            store: self.store.as_ref(),
            remote: self.remote.as_ref(),
            mutation,
            acting,
            acting_aborted: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        };
        let result = remove_favorites_selection(&deps, input).await;
        match &result {
            Ok(output) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Ok,
                    format!("succeeded={}, failed={}", output.succeeded, output.failed),
                );
                self.sync.record(
                    "favorite",
                    RuntimeOperationStatus::Ready,
                    format!(
                        "Removed {} favorite item(s); {} failed.",
                        output.succeeded, output.failed
                    ),
                    0,
                );
                self.notify_invalidated_as(
                    &expected_scope,
                    deps.acting.as_ref(),
                    output.kind.into(),
                    output.local_changed,
                    output.remote_changed,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync.record_failure("favorite", error.to_string());
            }
        }
        result
    }

    /// 后台导入完成后的变更投影。
    ///
    /// `owner_user_id` / `endpoint` 是整轮导入锁定的身份（动作账号或会话账号），
    /// 前端据此刷新对应账号的收藏视图。
    pub(crate) fn complete_import(
        &self,
        owner_user_id: &str,
        endpoint: &str,
        status: &FavoriteImportStatus,
        location: Option<FavoriteImportLocation>,
    ) {
        if status.operation != FavoriteImportOperation::Import || status.succeeded == 0 {
            return;
        }
        let local_changed = location == Some(FavoriteImportLocation::Local);
        let remote_changed = location == Some(FavoriteImportLocation::Remote);
        if !local_changed && !remote_changed {
            return;
        }
        self.event_bus
            .emit(FavoritesChangedPayload::from_changes_for_owner(
                owner_user_id,
                endpoint,
                status.kind.into(),
                local_changed,
                remote_changed,
                Vec::new(),
            ));
    }

    pub fn complete_shared_collection_import(
        &self,
        scope: &RuntimeAuthScopeSnapshot,
        imported: usize,
    ) {
        if imported > 0 {
            self.notify_invalidated(scope, FavoriteChangeScope::World, true, false);
        }
    }
}

#[cfg(test)]
mod tests;
