use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use vrcx_0_application_core::{FavoriteEntityKind, TaskStopToken};
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_contracts::VrchatFavoriteType;
use vrcx_0_core::json::RawJson;
use vrcx_0_core::vrchat_ids::{is_avatar_id, is_user_id, is_world_id};
use vrcx_0_core::vrchat_json::response_error_message;

use super::acting::{resolve_owned_favorite_acting, OwnedFavoriteActing};
use super::favorite_transfer::local_group_id;

use vrcx_0_application_core::{
    AvatarCache, Error, RemoteMutationGate, Result, RuntimeAuthScope, RuntimeAuthScopeSnapshot,
    RuntimeEventBus, TaskSupervisor, WorldCache,
};

use super::FavoriteMutationCoordinator;
use crate::scope_gate::ScopeGate;
use vrcx_0_core::OwnerId;

const GATE: ScopeGate = ScopeGate::new("Favorite import");

pub const FAVORITE_IMPORT_MAX_ITEMS: usize = 1_000;
const FAVORITE_IMPORT_INTERVAL: Duration = Duration::from_millis(500);
const FAVORITE_IMPORT_CANCEL_POLL: Duration = Duration::from_millis(50);
const FAVORITE_IMPORT_PAGE_SIZE: i32 = 300;
const FAVORITE_IMPORT_MAX_PAGES: usize = 50;

pub type FavoriteImportKind = FavoriteEntityKind;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FavoriteImportOperation {
    Hydrate,
    Import,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FavoriteImportLocation {
    Remote,
    Local,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteImportTarget {
    pub location: FavoriteImportLocation,
    #[serde(default)]
    pub group: String,
    pub favorite_type: Option<VrchatFavoriteType>,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteImportStartInput {
    pub kind: FavoriteImportKind,
    pub operation: FavoriteImportOperation,
    #[serde(default)]
    pub ids: Vec<String>,
    pub target: Option<FavoriteImportTarget>,
}

#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FavoriteImportState {
    #[default]
    Idle,
    Running,
    Cancelling,
    Completed,
    Cancelled,
    Error,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FavoriteImportItemState {
    Succeeded,
    Failed,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteImportItemResult {
    pub id: String,
    pub state: FavoriteImportItemState,
    pub message: String,
    pub entity: Option<RawJson>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteImportStatus {
    pub run_id: String,
    pub status: FavoriteImportState,
    pub operation: FavoriteImportOperation,
    pub kind: FavoriteImportKind,
    pub auth_scope_generation: u64,
    /// 动作账号（整轮导入锁定的身份）；None = 主会话。
    pub acting_user_id: Option<OwnerId>,
    pub total: u32,
    pub processed: u32,
    pub succeeded: u32,
    pub failed: u32,
    pub cancel_requested: bool,
    pub items: Vec<FavoriteImportItemResult>,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub last_error: Option<String>,
}

impl Default for FavoriteImportStatus {
    fn default() -> Self {
        Self {
            run_id: String::new(),
            status: FavoriteImportState::Idle,
            operation: FavoriteImportOperation::Hydrate,
            kind: FavoriteImportKind::Avatar,
            auth_scope_generation: 0,
            acting_user_id: None,
            total: 0,
            processed: 0,
            succeeded: 0,
            failed: 0,
            cancel_requested: false,
            items: Vec::new(),
            started_at: None,
            finished_at: None,
            last_error: None,
        }
    }
}

#[derive(Clone)]
pub struct FavoriteImportRuntime {
    shared: Arc<FavoriteImportRuntimeShared>,
    store: Arc<dyn super::FavoriteStore>,
    remote: Arc<dyn super::FavoriteRemote>,
    world_cache: Arc<WorldCache>,
    avatar_cache: Arc<AvatarCache>,
    event_bus: RuntimeEventBus,
    tasks: TaskSupervisor,
    auth_scope: RuntimeAuthScope,
    remote_mutations: Arc<RemoteMutationGate>,
    favorite_mutations: FavoriteMutationCoordinator,
}

pub struct FavoriteImportRuntimeDeps {
    pub store: Arc<dyn super::FavoriteStore>,
    pub remote: Arc<dyn super::FavoriteRemote>,
    pub world_cache: Arc<WorldCache>,
    pub avatar_cache: Arc<AvatarCache>,
    pub event_bus: RuntimeEventBus,
    pub tasks: TaskSupervisor,
    pub auth_scope: RuntimeAuthScope,
    pub remote_mutations: Arc<RemoteMutationGate>,
    pub favorite_mutations: FavoriteMutationCoordinator,
}

struct FavoriteImportRuntimeShared {
    state: Mutex<FavoriteImportRuntimeInner>,
    generation: AtomicU64,
}

#[derive(Default)]
struct FavoriteImportRuntimeInner {
    status: FavoriteImportStatus,
    cancel: Option<Arc<AtomicBool>>,
    identity: Option<FavoriteImportIdentity>,
}

/// 整轮导入锁定的账号身份（开始时解析一次，之后不再看会话）。
///
/// - `acting: Some` → 动作账号：本地写该账号 owner 分表、远端走隔离客户端，
///   会话轮换 / 退出都不影响本轮运行；
/// - `acting: None` → 主会话：沿用 auth scope 代际门限（零回归）。
#[derive(Clone)]
struct FavoriteImportIdentity {
    /// 真正被写的账号（主会话 = 会话账号；动作 = 动作账号）。
    owner_user_id: OwnerId,
    /// 本轮所有请求使用的端点（动作账号 = 该账号 saved endpoint）。
    endpoint: String,
    /// 主会话路径的起始 scope（仅主会话用于代际校验）。
    session_scope: Option<RuntimeAuthScopeSnapshot>,
    acting: Option<OwnedFavoriteActing>,
}

impl FavoriteImportIdentity {
    fn resolve(
        acting: Option<Arc<dyn crate::accounts::ActingAccountClient>>,
        acting_user_id: Option<&OwnerId>,
        scope: &RuntimeAuthScopeSnapshot,
    ) -> Result<Self> {
        match resolve_owned_favorite_acting(acting, acting_user_id, &scope.current_user_id)? {
            Some(acting) => Ok(Self {
                owner_user_id: acting.owner().clone(),
                endpoint: acting.endpoint().to_string(),
                session_scope: None,
                acting: Some(acting),
            }),
            None => Ok(Self {
                owner_user_id: OwnerId::new(scope.current_user_id.clone()),
                endpoint: scope.endpoint.clone(),
                session_scope: Some(scope.clone()),
                acting: None,
            }),
        }
    }

    /// 主会话路径的起始 scope（仅用于主会话的限速 / 代际门限）。
    fn session_scope(&self) -> &RuntimeAuthScopeSnapshot {
        self.session_scope
            .as_ref()
            .expect("main session import identity carries its starting scope")
    }

    /// 会话代际是否已经不再匹配（动作账号恒为 false，与会话无关）。
    fn is_scope_stale(&self, auth_scope: &RuntimeAuthScope) -> bool {
        match &self.session_scope {
            Some(scope) => GATE.ensure_matches(auth_scope, scope).is_err(),
            None => false,
        }
    }
}

struct PreparedFavoriteImport {
    kind: FavoriteImportKind,
    operation: FavoriteImportOperation,
    ids: Vec<String>,
    target: Option<FavoriteImportTarget>,
}

impl FavoriteImportRuntime {
    pub fn new(deps: FavoriteImportRuntimeDeps) -> Self {
        Self {
            shared: Arc::new(FavoriteImportRuntimeShared {
                state: Mutex::new(FavoriteImportRuntimeInner::default()),
                generation: AtomicU64::new(0),
            }),
            store: deps.store,
            remote: deps.remote,
            world_cache: deps.world_cache,
            avatar_cache: deps.avatar_cache,
            event_bus: deps.event_bus,
            tasks: deps.tasks,
            auth_scope: deps.auth_scope,
            remote_mutations: deps.remote_mutations,
            favorite_mutations: deps.favorite_mutations,
        }
    }

    pub fn status(&self) -> FavoriteImportStatus {
        self.lock_inner().status.clone()
    }

    /// 启动一轮导入。
    ///
    /// `acting_user_id` 为 Some(其他已保存账号) 时，整轮运行锁定该账号身份：
    /// 开始前解析一次隔离客户端 / owner / endpoint，途中会话轮换或退出都不会
    /// 把身份切走或中断（取消只来自本命令的 cancel / 运行期 stop）。
    pub fn start(
        &self,
        input: FavoriteImportStartInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<FavoriteImportStatus> {
        let prepared = prepare_favorite_import(input)?;
        let scope = GATE.require_active(&self.auth_scope)?;
        let identity = FavoriteImportIdentity::resolve(
            self.favorite_mutations.acting_port(),
            acting_user_id,
            &scope,
        )?;
        let acting_user_id = identity
            .acting
            .as_ref()
            .map(|acting| acting.owner().clone());
        let cancel = Arc::new(AtomicBool::new(false));
        let status = {
            let mut inner = self.lock_inner();
            if is_active_state(inner.status.status) {
                return Err(Error::Custom(
                    "Another favorite import is already active.".into(),
                ));
            }
            let generation = self.shared.generation.fetch_add(1, Ordering::AcqRel) + 1;
            let status = FavoriteImportStatus {
                run_id: format!("favorite-{}-{generation}", Utc::now().timestamp_millis()),
                status: FavoriteImportState::Running,
                operation: prepared.operation,
                kind: prepared.kind,
                auth_scope_generation: scope.generation,
                acting_user_id,
                total: crate::wire_count(prepared.ids.len()),
                started_at: Some(Utc::now().to_rfc3339()),
                ..Default::default()
            };
            inner.status = status.clone();
            inner.cancel = Some(Arc::clone(&cancel));
            inner.identity = Some(identity.clone());
            status
        };
        self.emit_status(status.clone());

        let runtime = self.clone();
        let run_id = status.run_id.clone();
        self.tasks.spawn_cancellable(move |stop_token| async move {
            runtime
                .run_job(run_id, prepared, identity, cancel, stop_token)
                .await;
        });
        Ok(status)
    }

    pub fn cancel(&self) -> FavoriteImportStatus {
        let status = {
            let mut inner = self.lock_inner();
            if !is_active_state(inner.status.status) {
                return inner.status.clone();
            }
            if let Some(cancel) = &inner.cancel {
                cancel.store(true, Ordering::Release);
            }
            inner.status.status = FavoriteImportState::Cancelling;
            inner.status.cancel_requested = true;
            inner.status.clone()
        };
        self.emit_status(status.clone());
        status
    }

    pub fn dismiss(&self, run_id: &str) -> bool {
        let mut inner = self.lock_inner();
        if !dismiss_terminal_status(&mut inner.status, run_id) {
            return false;
        }
        inner.cancel = None;
        inner.identity = None;
        true
    }

    async fn run_job(
        &self,
        run_id: String,
        prepared: PreparedFavoriteImport,
        identity: FavoriteImportIdentity,
        cancel: Arc<AtomicBool>,
        stop_token: TaskStopToken,
    ) {
        let import_location = prepared.target.as_ref().map(|target| target.location);
        if let Some(target) = prepared
            .target
            .as_ref()
            .filter(|target| target.location == FavoriteImportLocation::Local)
        {
            if let Err(error) = self.validate_local_target(&identity, prepared.kind, target) {
                self.finish_error(&run_id, error);
                return;
            }
        }
        let mut remote_ids = if prepared.operation == FavoriteImportOperation::Import
            && prepared
                .target
                .as_ref()
                .is_some_and(|target| target.location == FavoriteImportLocation::Remote)
        {
            match self
                .fetch_remote_favorite_ids(&identity, cancel.as_ref(), &stop_token)
                .await
            {
                Ok(ids) => Some(ids),
                Err(error) => {
                    if self.is_cancelled(&identity, cancel.as_ref(), &stop_token) {
                        self.finish_cancelled(&run_id, import_location);
                    } else {
                        self.finish_error(&run_id, error);
                    }
                    return;
                }
            }
        } else {
            None
        };

        for (index, id) in prepared.ids.iter().enumerate() {
            if self.is_cancelled(&identity, cancel.as_ref(), &stop_token) {
                self.finish_cancelled(&run_id, import_location);
                return;
            }
            if (index > 0 || remote_ids.is_some())
                && wait_for_interval(|| self.is_cancelled(&identity, cancel.as_ref(), &stop_token))
                    .await
            {
                self.finish_cancelled(&run_id, import_location);
                return;
            }

            let result = match prepared.operation {
                FavoriteImportOperation::Hydrate => {
                    self.hydrate_one(&identity, prepared.kind, id).await
                }
                FavoriteImportOperation::Import => self
                    .import_one(
                        &identity,
                        prepared.kind,
                        id,
                        prepared.target.as_ref().expect("validated import target"),
                        remote_ids.as_mut(),
                    )
                    .await
                    .map(|()| None),
            };
            let item = match result {
                Ok(entity) => FavoriteImportItemResult {
                    id: id.clone(),
                    state: FavoriteImportItemState::Succeeded,
                    message: String::new(),
                    entity,
                },
                Err(error) => FavoriteImportItemResult {
                    id: id.clone(),
                    state: FavoriteImportItemState::Failed,
                    message: error.to_string(),
                    entity: None,
                },
            };
            self.apply_item(&run_id, item);
            if self.is_cancelled(&identity, cancel.as_ref(), &stop_token) {
                self.finish_cancelled(&run_id, import_location);
                return;
            }
        }
        self.finish_completed(&run_id, import_location);
    }

    async fn hydrate_one(
        &self,
        identity: &FavoriteImportIdentity,
        kind: FavoriteImportKind,
        id: &str,
    ) -> Result<Option<RawJson>> {
        self.ensure_identity_current(identity)?;
        let response = match (identity.acting.as_ref(), kind) {
            (Some(acting), FavoriteImportKind::Avatar) => {
                let (_, request) = vrcx_0_vrchat_protocol::avatars::avatar_get_input(
                    identity.endpoint.clone(),
                    id.to_string(),
                )?;
                acting.send(request).await?
            }
            (Some(acting), FavoriteImportKind::World) => {
                let (_, request) = vrcx_0_vrchat_protocol::worlds::world_get_input(
                    identity.endpoint.clone(),
                    id.to_string(),
                )?;
                acting.send(request).await?
            }
            (Some(acting), FavoriteImportKind::Friend) => {
                let (_, request) = vrcx_0_vrchat_protocol::users::user_get_input(
                    identity.endpoint.clone(),
                    id.to_string(),
                )?;
                acting.send(request).await?
            }
            (None, FavoriteImportKind::Avatar) => {
                self.remote
                    .avatar(identity.endpoint.clone(), id.to_string())
                    .await?
            }
            (None, FavoriteImportKind::World) => {
                self.remote
                    .world(identity.endpoint.clone(), id.to_string())
                    .await?
            }
            (None, FavoriteImportKind::Friend) => {
                self.remote
                    .user(identity.endpoint.clone(), id.to_string())
                    .await?
            }
        };
        let payload = self.parse_response(identity, response, "favorite import profile lookup")?;
        let response_id = payload
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if response_id != id {
            return Err(Error::Custom(
                "Favorite import profile id did not match request.".into(),
            ));
        }
        match hydration_cache(kind) {
            FavoriteImportHydrationCache::Avatar => {
                if self
                    .avatar_cache
                    .hydrate_from_payload(
                        identity.owner_user_id.as_str(),
                        &identity.endpoint,
                        payload.clone(),
                    )
                    .is_none()
                {
                    tracing::warn!(avatar_id = %id, "favorite import avatar payload was not cached");
                }
            }
            FavoriteImportHydrationCache::World => {
                self.world_cache
                    .hydrate_from_payload(&payload)
                    .ok_or_else(|| Error::Custom("World payload could not be cached.".into()))?;
            }
            FavoriteImportHydrationCache::None => {}
        }
        Ok(Some(RawJson::from(payload)))
    }

    async fn import_one(
        &self,
        identity: &FavoriteImportIdentity,
        kind: FavoriteImportKind,
        id: &str,
        target: &FavoriteImportTarget,
        remote_ids: Option<&mut HashSet<String>>,
    ) -> Result<()> {
        self.ensure_identity_current(identity)?;
        match target.location {
            FavoriteImportLocation::Local => {
                let affected = self.store.add(
                    Some(&identity.owner_user_id),
                    kind,
                    id.to_string(),
                    local_group_id(&target.group)?,
                )?;
                if affected == 0 {
                    return Err(Error::Custom(format!(
                        "{} is already in local favorites.",
                        kind_label(kind)
                    )));
                }
            }
            FavoriteImportLocation::Remote => {
                let remote_ids = remote_ids.ok_or_else(|| {
                    Error::Custom("Remote favorite validation state is unavailable.".into())
                })?;
                if remote_ids.contains(id) {
                    return Err(Error::Custom(format!(
                        "{} is already in favorites.",
                        kind_label(kind)
                    )));
                }
                let favorite_type = target.favorite_type.ok_or_else(|| {
                    Error::Custom("Remote favorite import requires a favorite type.".into())
                })?;
                let response = match identity.acting.as_ref() {
                    Some(acting) => {
                        let (_, _, request) =
                            vrcx_0_vrchat_protocol::favorites::favorite_add_input(
                                identity.endpoint.clone(),
                                favorite_type,
                                id.to_string(),
                                target.group.clone(),
                            )?;
                        acting.send(request).await?
                    }
                    None => {
                        self.remote_mutations
                            .wait(identity.session_scope(), FAVORITE_IMPORT_INTERVAL)
                            .await;
                        self.ensure_identity_current(identity)?;
                        let (_, _, response) = self
                            .remote
                            .add(
                                identity.endpoint.clone(),
                                super::FavoriteRemoteAddInput {
                                    kind: favorite_type,
                                    entity_id: id.to_string(),
                                    tags: target.group.clone(),
                                },
                                None,
                            )
                            .await?;
                        response
                    }
                };
                self.parse_response(identity, response, "favorite import remote add")?;
                remote_ids.insert(id.to_string());
            }
        }
        Ok(())
    }

    async fn fetch_remote_favorite_ids(
        &self,
        identity: &FavoriteImportIdentity,
        cancel: &AtomicBool,
        stop_token: &TaskStopToken,
    ) -> Result<HashSet<String>> {
        let mut ids = HashSet::new();
        let mut offset = 0;
        for page in 0..FAVORITE_IMPORT_MAX_PAGES {
            if self.is_cancelled(identity, cancel, stop_token) {
                return Err(Error::Custom("Favorite import was cancelled.".into()));
            }
            if page > 0
                && wait_for_interval(|| self.is_cancelled(identity, cancel, stop_token)).await
            {
                return Err(Error::Custom("Favorite import was cancelled.".into()));
            }
            self.ensure_identity_current(identity)?;
            let response = match identity.acting.as_ref() {
                Some(acting) => {
                    let request = vrcx_0_vrchat_protocol::favorites::favorites_get_input(
                        identity.endpoint.clone(),
                        FAVORITE_IMPORT_PAGE_SIZE,
                        offset,
                    );
                    acting.send(request).await?
                }
                None => {
                    self.remote
                        .list(
                            identity.endpoint.clone(),
                            FAVORITE_IMPORT_PAGE_SIZE,
                            offset,
                            None,
                        )
                        .await?
                }
            };
            let payload =
                self.parse_response(identity, response, "favorite import remote validation")?;
            let rows = payload.as_array().cloned().unwrap_or_default();
            let page_len = rows.len();
            for row in rows {
                if let Some(id) = row.get("favoriteId").and_then(Value::as_str) {
                    let id = id.trim();
                    if !id.is_empty() {
                        ids.insert(id.to_string());
                    }
                }
            }
            if page_len < FAVORITE_IMPORT_PAGE_SIZE as usize {
                break;
            }
            offset += FAVORITE_IMPORT_PAGE_SIZE;
        }
        Ok(ids)
    }

    fn validate_local_target(
        &self,
        identity: &FavoriteImportIdentity,
        kind: FavoriteImportKind,
        target: &FavoriteImportTarget,
    ) -> Result<()> {
        let group_id = local_group_id(&target.group)?;
        let groups = self
            .store
            .list_groups(Some(&identity.owner_user_id), kind)?;
        if groups.iter().any(|group| group.id == group_id) {
            Ok(())
        } else {
            Err(Error::Custom(format!(
                "Local favorite group {} does not exist.",
                target.group
            )))
        }
    }

    fn parse_response(
        &self,
        identity: &FavoriteImportIdentity,
        response: VrchatResponse,
        action: &str,
    ) -> Result<Value> {
        self.ensure_identity_current(identity)?;
        let payload = serde_json::from_str::<Value>(&response.data)
            .unwrap_or_else(|_| Value::String(response.data.clone()));
        if response.status >= 400 || payload.get("error").is_some() {
            return Err(Error::Custom(response_error_message(
                &payload,
                response.status,
                action,
            )));
        }
        Ok(payload)
    }

    fn is_cancelled(
        &self,
        identity: &FavoriteImportIdentity,
        cancel: &AtomicBool,
        stop_token: &TaskStopToken,
    ) -> bool {
        cancel.load(Ordering::Acquire)
            || stop_token.is_stop_requested()
            || identity.is_scope_stale(&self.auth_scope)
    }

    /// 主会话：会话代际必须仍然匹配；动作账号：与会话无关，恒通过。
    fn ensure_identity_current(&self, identity: &FavoriteImportIdentity) -> Result<()> {
        if identity.is_scope_stale(&self.auth_scope) {
            return Err(GATE.scope_changed_error());
        }
        Ok(())
    }

    fn apply_item(&self, run_id: &str, item: FavoriteImportItemResult) {
        let status = {
            let mut inner = self.lock_inner();
            if inner.status.run_id != run_id || !is_active_state(inner.status.status) {
                return;
            }
            inner.status.processed += 1;
            match item.state {
                FavoriteImportItemState::Succeeded => inner.status.succeeded += 1,
                FavoriteImportItemState::Failed => {
                    inner.status.failed += 1;
                    inner.status.last_error = Some(item.message.clone());
                }
            }
            inner.status.items.push(item);
            inner.status.clone()
        };
        self.emit_status(status);
    }

    fn finish_completed(&self, run_id: &str, location: Option<FavoriteImportLocation>) {
        self.finish(run_id, FavoriteImportState::Completed, None, location);
    }

    fn finish_cancelled(&self, run_id: &str, location: Option<FavoriteImportLocation>) {
        self.finish(run_id, FavoriteImportState::Cancelled, None, location);
    }

    fn finish_error(&self, run_id: &str, error: Error) {
        self.finish(
            run_id,
            FavoriteImportState::Error,
            Some(error.to_string()),
            None,
        );
    }

    fn finish(
        &self,
        run_id: &str,
        state: FavoriteImportState,
        error: Option<String>,
        location: Option<FavoriteImportLocation>,
    ) {
        let (status, identity) = {
            let mut inner = self.lock_inner();
            if inner.status.run_id != run_id || !is_active_state(inner.status.status) {
                return;
            }
            inner.status.status = state;
            inner.status.cancel_requested = false;
            inner.status.finished_at = Some(Utc::now().to_rfc3339());
            if error.is_some() {
                inner.status.last_error = error;
            }
            inner.cancel = None;
            let identity = inner.identity.take();
            (inner.status.clone(), identity)
        };
        if let Some(identity) = identity {
            self.favorite_mutations.complete_import(
                identity.owner_user_id.as_str(),
                &identity.endpoint,
                &status,
                location,
            );
        }
        self.emit_status(status);
    }

    fn emit_status(&self, status: FavoriteImportStatus) {
        self.event_bus.emit(status);
    }

    fn lock_inner(&self) -> std::sync::MutexGuard<'_, FavoriteImportRuntimeInner> {
        self.shared
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn prepare_favorite_import(input: FavoriteImportStartInput) -> Result<PreparedFavoriteImport> {
    let mut seen = HashSet::new();
    let ids = input
        .ids
        .into_iter()
        .map(|id| id.trim().to_string())
        .filter(|id| is_entity_id(input.kind, id))
        .filter(|id| seen.insert(id.clone()))
        .collect::<Vec<_>>();
    if ids.is_empty() {
        return Err(Error::Custom(
            "Favorite import requires at least one valid entity id.".into(),
        ));
    }
    if ids.len() > FAVORITE_IMPORT_MAX_ITEMS {
        return Err(Error::Custom(format!(
            "Favorite import cannot exceed {FAVORITE_IMPORT_MAX_ITEMS} items."
        )));
    }
    let target = match input.operation {
        FavoriteImportOperation::Hydrate => None,
        FavoriteImportOperation::Import => {
            let mut target = input
                .target
                .ok_or_else(|| Error::Custom("Favorite import requires a target group.".into()))?;
            target.group = target.group.trim().to_string();
            if target.group.is_empty() {
                return Err(Error::Custom(
                    "Favorite import requires a target group.".into(),
                ));
            }
            if target.location == FavoriteImportLocation::Remote && target.favorite_type.is_none() {
                return Err(Error::Custom(
                    "Remote favorite import requires a favorite type.".into(),
                ));
            }
            if target.location == FavoriteImportLocation::Remote
                && !target.favorite_type.is_some_and(|favorite_type| {
                    favorite_type_matches_kind(input.kind, favorite_type)
                })
            {
                return Err(Error::Custom(
                    "Remote favorite type does not match the imported entity kind.".into(),
                ));
            }
            Some(target)
        }
    };
    Ok(PreparedFavoriteImport {
        kind: input.kind,
        operation: input.operation,
        ids,
        target,
    })
}

fn is_active_state(state: FavoriteImportState) -> bool {
    matches!(
        state,
        FavoriteImportState::Running | FavoriteImportState::Cancelling
    )
}

fn dismiss_terminal_status(status: &mut FavoriteImportStatus, run_id: &str) -> bool {
    if run_id.is_empty() || status.run_id != run_id || is_active_state(status.status) {
        return false;
    }
    *status = FavoriteImportStatus::default();
    true
}

async fn wait_for_interval(should_cancel: impl Fn() -> bool) -> bool {
    let started_at = tokio::time::Instant::now();
    loop {
        if should_cancel() {
            return true;
        }
        let elapsed = started_at.elapsed();
        if elapsed >= FAVORITE_IMPORT_INTERVAL {
            return false;
        }
        tokio::time::sleep((FAVORITE_IMPORT_INTERVAL - elapsed).min(FAVORITE_IMPORT_CANCEL_POLL))
            .await;
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FavoriteImportHydrationCache {
    Avatar,
    World,
    None,
}

fn hydration_cache(kind: FavoriteImportKind) -> FavoriteImportHydrationCache {
    match kind {
        FavoriteImportKind::Avatar => FavoriteImportHydrationCache::Avatar,
        FavoriteImportKind::World => FavoriteImportHydrationCache::World,
        FavoriteImportKind::Friend => FavoriteImportHydrationCache::None,
    }
}

fn kind_label(kind: FavoriteImportKind) -> &'static str {
    match kind {
        FavoriteImportKind::Avatar => "Avatar",
        FavoriteImportKind::World => "World",
        FavoriteImportKind::Friend => "Friend",
    }
}

fn favorite_type_matches_kind(kind: FavoriteImportKind, favorite_type: VrchatFavoriteType) -> bool {
    FavoriteEntityKind::from(favorite_type) == kind
}

fn is_entity_id(kind: FavoriteImportKind, value: &str) -> bool {
    match kind {
        FavoriteImportKind::Avatar => is_avatar_id(value),
        FavoriteImportKind::World => is_world_id(value),
        FavoriteImportKind::Friend => is_user_id(value),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AVATAR_ID: &str = "avtr_00000000-0000-0000-0000-000000000001";
    const WORLD_ID: &str = "wrld_00000000-0000-0000-0000-000000000002";
    const FRIEND_ID: &str = "usr_00000000-0000-0000-0000-000000000003";

    #[test]
    fn prepare_deduplicates_and_rejects_ids_from_other_entity_types() {
        let prepared = prepare_favorite_import(FavoriteImportStartInput {
            kind: FavoriteImportKind::Avatar,
            operation: FavoriteImportOperation::Hydrate,
            ids: vec![AVATAR_ID.into(), AVATAR_ID.into(), WORLD_ID.into()],
            target: None,
        })
        .unwrap();

        assert_eq!(prepared.ids, vec![AVATAR_ID]);
        assert!(prepared.target.is_none());
    }

    #[test]
    fn remote_import_requires_favorite_type_but_local_import_does_not() {
        let input = |location| FavoriteImportStartInput {
            kind: FavoriteImportKind::Friend,
            operation: FavoriteImportOperation::Import,
            ids: vec![FRIEND_ID.into()],
            target: Some(FavoriteImportTarget {
                location,
                group: "target".into(),
                favorite_type: None,
            }),
        };

        assert!(prepare_favorite_import(input(FavoriteImportLocation::Remote)).is_err());
        assert!(prepare_favorite_import(input(FavoriteImportLocation::Local)).is_ok());
    }

    #[test]
    fn remote_import_rejects_a_favorite_type_from_another_entity_kind() {
        assert!(prepare_favorite_import(FavoriteImportStartInput {
            kind: FavoriteImportKind::Avatar,
            operation: FavoriteImportOperation::Import,
            ids: vec![AVATAR_ID.into()],
            target: Some(FavoriteImportTarget {
                location: FavoriteImportLocation::Remote,
                group: "avatars1".into(),
                favorite_type: Some(VrchatFavoriteType::Friend),
            }),
        })
        .is_err());
    }

    #[test]
    fn dismiss_clears_only_the_matching_terminal_import() {
        let mut status = FavoriteImportStatus {
            run_id: "favorite-test-1".into(),
            status: FavoriteImportState::Completed,
            total: 1,
            processed: 1,
            succeeded: 1,
            items: vec![FavoriteImportItemResult {
                id: AVATAR_ID.into(),
                state: FavoriteImportItemState::Succeeded,
                message: String::new(),
                entity: None,
            }],
            ..Default::default()
        };

        assert!(!dismiss_terminal_status(&mut status, "favorite-test-2"));
        assert_eq!(status.items.len(), 1);

        status.status = FavoriteImportState::Running;
        assert!(!dismiss_terminal_status(&mut status, "favorite-test-1"));
        assert_eq!(status.items.len(), 1);

        status.status = FavoriteImportState::Completed;
        assert!(dismiss_terminal_status(&mut status, "favorite-test-1"));
        assert_eq!(status.status, FavoriteImportState::Idle);
        assert!(status.run_id.is_empty());
        assert!(status.items.is_empty());
    }

    struct TestActing {
        endpoint: String,
    }

    impl crate::accounts::ActingAccountClient for TestActing {
        fn send<'a>(
            &'a self,
            _acting_user_id: &'a OwnerId,
            _request: vrcx_0_contracts::vrchat_api::VrchatRequest,
            _scope: vrcx_0_contracts::vrchat_api::VrchatScope,
        ) -> crate::accounts::ActingAccountFuture<'a> {
            Box::pin(async {
                Ok(VrchatResponse {
                    status: 200,
                    data: "[]".into(),
                })
            })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> Result<String> {
            Ok(self.endpoint.clone())
        }
    }

    fn import_scope() -> RuntimeAuthScopeSnapshot {
        RuntimeAuthScopeSnapshot {
            current_user_id: "usr_self".into(),
            endpoint: "https://api.vrchat.cloud/api/1".into(),
            generation: 3,
            active: true,
        }
    }

    #[test]
    fn main_session_import_identity_uses_the_session_owner_and_scope() {
        let scope = import_scope();
        let identity = FavoriteImportIdentity::resolve(None, None, &scope).unwrap();
        assert_eq!(identity.owner_user_id.as_str(), "usr_self");
        assert_eq!(identity.endpoint, "https://api.vrchat.cloud/api/1");
        assert!(identity.acting.is_none());
        assert!(identity.session_scope.is_some());
        assert!(
            identity.is_scope_stale(&RuntimeAuthScope::new()),
            "未登录的主会话代际不匹配，导入应视为过期"
        );
    }

    #[test]
    fn acting_import_identity_locks_the_account_and_ignores_session_rotation() {
        let scope = import_scope();
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.vrchat.cloud/api/1");
        let port: Arc<dyn crate::accounts::ActingAccountClient> = Arc::new(TestActing {
            endpoint: "https://example.test/api/1".into(),
        });
        let owner = OwnerId::new("usr_other");
        let identity = FavoriteImportIdentity::resolve(Some(port), Some(&owner), &scope).unwrap();

        assert_eq!(identity.owner_user_id.as_str(), "usr_other");
        assert_eq!(identity.endpoint, "https://example.test/api/1");
        assert!(identity.session_scope.is_none());

        // 会话轮换 / 退出：动作账号的整轮导入不能被切走或中断。
        auth_scope.set("usr_rotated", "https://api.vrchat.cloud/api/1");
        auth_scope.set("", "");
        assert!(!identity.is_scope_stale(&auth_scope));

        // 主会话身份则会因为会话代际变化而终止。
        let main_scope = RuntimeAuthScope::new();
        let main_start = main_scope.set("usr_self", "https://api.vrchat.cloud/api/1");
        let main_identity = FavoriteImportIdentity::resolve(None, None, &main_start).unwrap();
        assert!(!main_identity.is_scope_stale(&main_scope));
        main_scope.set("usr_rotated", "https://api.vrchat.cloud/api/1");
        assert!(main_identity.is_scope_stale(&main_scope));
    }

    #[test]
    fn import_identity_rejects_acting_without_the_port_and_blank_identity() {
        let scope = import_scope();
        let owner = OwnerId::new("usr_other");
        assert!(FavoriteImportIdentity::resolve(None, Some(&owner), &scope).is_err());

        let port: Arc<dyn crate::accounts::ActingAccountClient> = Arc::new(TestActing {
            endpoint: "https://example.test/api/1".into(),
        });
        for blank in [
            None,
            Some(OwnerId::default()),
            Some(OwnerId::new("usr_self")),
        ] {
            let identity =
                FavoriteImportIdentity::resolve(Some(Arc::clone(&port)), blank.as_ref(), &scope)
                    .unwrap();
            assert_eq!(identity.owner_user_id.as_str(), "usr_self");
            assert!(identity.acting.is_none());
        }
    }
}
