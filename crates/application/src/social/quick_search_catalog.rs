use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use vrcx_0_application_core::{
    RuntimeAuthScope, RuntimeAuthScopeSnapshot, RuntimeDiagnostics, RuntimeOperationStatus,
    RuntimeSyncEngine, WorldCache,
};
use vrcx_0_application_realtime::RealtimeFriendSnapshot;
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatScope};
use vrcx_0_contracts::{VrchatJsonResponse, WorldSummaryOutput};
use vrcx_0_core::friends::FriendRecord;
use vrcx_0_core::json::RawJson;

use crate::avatars::{get_my_avatars, AvatarRemote, MyAvatarsDeps, MyAvatarsInput, MyAvatarsStore};
use crate::remote::VrchatRequestPort;
use crate::scope_gate::ScopeGate;
use vrcx_0_application_core::{Error, Result};
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_protocol::query::{QueryOrder, ReleaseStatusFilter, WorldSearchSort};

const GATE: ScopeGate = ScopeGate::new("Quick search");

const WORLD_PAGE_SIZE: i32 = 50;
const FAVORITE_PAGE_SIZE: i32 = 300;
const MAX_PAGES_PER_SOURCE: usize = 50;
const RESULT_LIMIT: usize = 8;
const DETAIL_QUERY_MIN_LENGTH: usize = 2;
const REMOTE_WORKING_SET_TTL: Duration = Duration::from_secs(60);
const PARTIAL_REMOTE_WORKING_SET_TTL: Duration = Duration::from_secs(2);

#[derive(Clone)]
pub struct QuickSearchRuntime {
    inner: Arc<QuickSearchRuntimeInner>,
}

struct QuickSearchRuntimeInner {
    detail_store: Arc<dyn QuickSearchDetailStore>,
    avatar_store: Arc<dyn MyAvatarsStore>,
    avatar_remote: Arc<dyn AvatarRemote>,
    remote: Arc<dyn VrchatRequestPort>,
    auth_scope: RuntimeAuthScope,
    diagnostics: RuntimeDiagnostics,
    sync: RuntimeSyncEngine,
    world_cache: Arc<WorldCache>,
    remote_working_set: Mutex<Option<CachedRemoteWorkingSet>>,
    remote_load_gate: tokio::sync::Mutex<()>,
    remote_revision: AtomicU64,
}

struct CachedRemoteWorkingSet {
    scope_generation: u64,
    current_user_id: String,
    endpoint: String,
    expires_at: Instant,
    catalog: Arc<QuickSearchRemoteCatalog>,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QuickSearchQueryInput {
    pub query: String,
    pub include_remote: bool,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum QuickSearchQueryStatus {
    Ready,
    Partial,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum QuickSearchEntityType {
    Friend,
    Avatar,
    World,
    Group,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum QuickSearchMatchedField {
    Name,
    Memo,
    Note,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QuickSearchResult {
    pub id: String,
    #[serde(rename = "type")]
    pub entity_type: QuickSearchEntityType,
    pub source: String,
    pub name: String,
    pub subtitle: String,
    pub image_url: String,
    pub seed_data: Option<RawJson>,
    pub memo: String,
    pub note: String,
    pub matched_field: QuickSearchMatchedField,
    pub user_colour: String,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QuickSearchQueryOutput {
    pub status: QuickSearchQueryStatus,
    pub detail: String,
    pub friends: Vec<QuickSearchResult>,
    pub noted_users: Vec<QuickSearchResult>,
    pub own_avatars: Vec<QuickSearchResult>,
    pub favorite_avatars: Vec<QuickSearchResult>,
    pub own_worlds: Vec<QuickSearchResult>,
    pub favorite_worlds: Vec<QuickSearchResult>,
    pub own_groups: Vec<QuickSearchResult>,
    pub joined_groups: Vec<QuickSearchResult>,
}

impl QuickSearchQueryOutput {
    fn empty() -> Self {
        Self {
            status: QuickSearchQueryStatus::Ready,
            detail: String::new(),
            friends: Vec::new(),
            noted_users: Vec::new(),
            own_avatars: Vec::new(),
            favorite_avatars: Vec::new(),
            own_worlds: Vec::new(),
            favorite_worlds: Vec::new(),
            own_groups: Vec::new(),
            joined_groups: Vec::new(),
        }
    }
}

#[derive(Clone, Debug)]
struct QuickSearchCandidate {
    id: String,
    entity_type: QuickSearchEntityType,
    source: &'static str,
    name: String,
    normalized_name: String,
    subtitle: String,
    image_url: String,
    owner_id: String,
    seed_data: Value,
}

#[derive(Debug, Default)]
struct QuickSearchRemoteCatalog {
    own_avatars: Vec<QuickSearchCandidate>,
    favorite_avatars: Vec<QuickSearchCandidate>,
    own_worlds: Vec<QuickSearchCandidate>,
    favorite_worlds: Vec<QuickSearchCandidate>,
    groups: Vec<QuickSearchCandidate>,
    failures: usize,
}

#[derive(Clone, Copy)]
pub enum QuickSearchRemoteSource {
    OwnWorlds,
    FavoriteAvatars,
    FavoriteWorlds,
}

pub trait QuickSearchDetailStore: Send + Sync {
    fn user_memos(&self) -> Result<Vec<(String, String)>>;
    fn user_notes(&self, owner: OwnerId) -> Result<Vec<(String, String)>>;
    /// 该账号的本地好友名册（`{prefix}_friend_log_current`）。
    ///
    /// 多账号快速搜索按 owner 逐个读取各自分表再合并；未显式指定 owner
    /// 范围的单账号路径不会调用。
    fn friend_roster(&self, owner: OwnerId) -> Result<Vec<FriendRecord>>;
    fn noted_user_names(&self, owner: &OwnerId) -> Result<HashMap<String, String>>;
}

pub struct QuickSearchSources {
    detail_store: Arc<dyn QuickSearchDetailStore>,
    avatar_store: Arc<dyn MyAvatarsStore>,
    avatar_remote: Arc<dyn AvatarRemote>,
    world_cache: Arc<WorldCache>,
}

impl QuickSearchSources {
    pub fn new(
        detail_store: Arc<dyn QuickSearchDetailStore>,
        avatar_store: Arc<dyn MyAvatarsStore>,
        avatar_remote: Arc<dyn AvatarRemote>,
        world_cache: Arc<WorldCache>,
    ) -> Self {
        Self {
            detail_store,
            avatar_store,
            avatar_remote,
            world_cache,
        }
    }
}

impl QuickSearchRuntime {
    pub fn new(
        sources: QuickSearchSources,
        remote: Arc<dyn VrchatRequestPort>,
        auth_scope: RuntimeAuthScope,
        diagnostics: RuntimeDiagnostics,
        sync: RuntimeSyncEngine,
    ) -> Self {
        Self {
            inner: Arc::new(QuickSearchRuntimeInner {
                detail_store: sources.detail_store,
                avatar_store: sources.avatar_store,
                avatar_remote: sources.avatar_remote,
                remote,
                auth_scope,
                diagnostics,
                sync,
                world_cache: sources.world_cache,
                remote_working_set: Mutex::new(None),
                remote_load_gate: tokio::sync::Mutex::new(()),
                remote_revision: AtomicU64::new(0),
            }),
        }
    }

    pub async fn query(
        &self,
        input: QuickSearchQueryInput,
        friend_snapshot: Option<RealtimeFriendSnapshot>,
    ) -> Result<QuickSearchQueryOutput> {
        self.query_for_owners(input, friend_snapshot, None).await
    }

    /// 快速搜索（按 owner 范围）。
    ///
    /// `owner_user_ids` 为 None / 空列表时保持现状（单账号，取当前会话）；
    /// Some(非空) 时跨账号聚合：好友名册与备忘录按 owner 逐个读取各自分表
    /// 后合并，结果沿用既有的稳定排序（前缀 → 归一化名称 → id）。
    ///
    /// 远端来源（自己的头像 / 世界 / 收藏 / 群组）只能取活跃会话：
    /// owner 范围包含活跃账号时才加载，否则只返回本地结果并标记 Partial。
    pub async fn query_for_owners(
        &self,
        input: QuickSearchQueryInput,
        friend_snapshot: Option<RealtimeFriendSnapshot>,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<QuickSearchQueryOutput> {
        let command = "app__quick_search_query";
        let scope = self.inner.auth_scope.snapshot();
        let active = scope.active && !scope.current_user_id.trim().is_empty();
        let explicit_owners = normalize_owner_scope(&owner_user_ids);
        let multi_owner = !explicit_owners.is_empty();
        let owners = if multi_owner {
            explicit_owners
        } else if active {
            vec![OwnerId::new(scope.current_user_id.clone())]
        } else {
            Vec::new()
        };
        let query = normalize_search_text(&input.query);
        if query.is_empty() {
            return Ok(QuickSearchQueryOutput::empty());
        }

        if input.include_remote {
            self.inner.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Running,
                "Searching the quick search sources.",
            );
        }

        let mut failures = 0;
        let can_search_details = query.chars().count() >= DETAIL_QUERY_MIN_LENGTH;
        let (memo_by_user_id, note_by_user_id) = if can_search_details {
            let memos = match self.inner.detail_store.user_memos() {
                Ok(rows) => rows.into_iter().collect::<HashMap<_, _>>(),
                Err(error) => {
                    failures += 1;
                    tracing::debug!(error = %error, "quick search user memos failed");
                    HashMap::new()
                }
            };
            let mut notes = HashMap::new();
            for owner in &owners {
                match self.inner.detail_store.user_notes(owner.clone()) {
                    Ok(rows) => {
                        // 稳定合并：owner 已排序去重，同一好友取第一个非空备注。
                        for (user_id, note) in rows {
                            notes.entry(user_id).or_insert(note);
                        }
                    }
                    Err(error) => {
                        failures += 1;
                        tracing::debug!(
                            error = %error,
                            owner = owner.as_str(),
                            "quick search user notes failed"
                        );
                    }
                }
            }
            (memos, notes)
        } else {
            (HashMap::new(), HashMap::new())
        };

        let mut output = QuickSearchQueryOutput::empty();
        let friends_by_id: HashMap<String, FriendRecord>;
        if multi_owner {
            let records = collect_friend_records(
                self.inner.detail_store.as_ref(),
                friend_snapshot,
                &scope,
                &owners,
                active,
                &mut failures,
            );
            friends_by_id = records
                .iter()
                .map(|record| (record.id.clone(), record.clone()))
                .collect();
            output.friends = search_friends(records, &memo_by_user_id, &note_by_user_id, &query);
        } else if let Some(snapshot) =
            friend_snapshot.filter(|snapshot| friend_snapshot_matches_scope(snapshot, &scope))
        {
            friends_by_id = snapshot.friends_by_id;
            output.friends = search_friends(
                friends_by_id.values().cloned(),
                &memo_by_user_id,
                &note_by_user_id,
                &query,
            );
        } else {
            friends_by_id = HashMap::new();
        }

        if !memo_by_user_id.is_empty() || !note_by_user_id.is_empty() {
            let mut names = HashMap::new();
            for owner in &owners {
                match self.inner.detail_store.noted_user_names(owner) {
                    Ok(rows) => {
                        // 稳定合并：owner 已排序去重，同一好友取第一个非空名字。
                        for (user_id, name) in rows {
                            names.entry(user_id).or_insert(name);
                        }
                    }
                    Err(error) => {
                        failures += 1;
                        tracing::debug!(
                            error = %error,
                            owner = owner.as_str(),
                            "quick search noted user names failed"
                        );
                    }
                }
            }
            output.noted_users = search_noted_users(
                &friends_by_id,
                &names,
                &memo_by_user_id,
                &note_by_user_id,
                &query,
            );
        }

        // 远端来源只属于活跃会话：owner 范围必须覆盖活跃账号。
        let remote_allowed = active
            && (!multi_owner
                || owners
                    .iter()
                    .any(|owner| owner.as_str() == scope.current_user_id.trim()));
        if input.include_remote && !remote_allowed {
            failures += 1;
            tracing::debug!(
                "quick search remote sources skipped: the active account is outside the owner scope"
            );
        }

        if can_search_details {
            let local_worlds = match self.inner.world_cache.search_summaries(&query, 16) {
                Ok(rows) => rows
                    .into_iter()
                    .take(RESULT_LIMIT)
                    .map(local_world_result)
                    .collect(),
                Err(error) => {
                    failures += 1;
                    tracing::debug!(error = %error, "quick search local worlds failed");
                    Vec::new()
                }
            };

            if !input.include_remote || !remote_allowed {
                output.favorite_worlds = local_worlds;
            } else {
                let remote = self.remote_catalog(&scope).await?;
                failures += remote.failures;
                output.own_avatars =
                    search_candidates(&remote.own_avatars, &query, &HashSet::new());
                let own_avatar_ids = remote
                    .own_avatars
                    .iter()
                    .map(|row| row.id.clone())
                    .collect::<HashSet<_>>();
                output.favorite_avatars =
                    search_candidates(&remote.favorite_avatars, &query, &own_avatar_ids);
                output.own_worlds = search_candidates(&remote.own_worlds, &query, &HashSet::new());
                let own_world_ids = remote
                    .own_worlds
                    .iter()
                    .map(|row| row.id.clone())
                    .collect::<HashSet<_>>();
                output.favorite_worlds =
                    search_candidates(&remote.favorite_worlds, &query, &own_world_ids);
                merge_results(&mut output.favorite_worlds, local_worlds);

                let own_groups = remote
                    .groups
                    .iter()
                    .filter(|row| row.owner_id == scope.current_user_id)
                    .cloned()
                    .collect::<Vec<_>>();
                let own_group_ids = own_groups
                    .iter()
                    .map(|row| row.id.clone())
                    .collect::<HashSet<_>>();
                output.own_groups = search_candidates(&own_groups, &query, &HashSet::new());
                output.joined_groups = search_candidates(&remote.groups, &query, &own_group_ids);
            }
        }

        // 只有真正读取过活跃会话远端来源时才校验会话代次；纯本地搜索
        // （例如聚焦非活跃账号）不再被 require_active 硬门拦住。
        if active {
            GATE.ensure_matches(&self.inner.auth_scope, &scope)?;
        }
        let partial = failures > 0;
        output.status = if partial {
            QuickSearchQueryStatus::Partial
        } else {
            QuickSearchQueryStatus::Ready
        };
        output.detail = if partial {
            format!("{failures} search source(s) failed to load.")
        } else {
            String::new()
        };
        if !input.include_remote {
            return Ok(output);
        }
        self.inner.diagnostics.record_command(
            command,
            if partial {
                RuntimeOperationStatus::Partial
            } else {
                RuntimeOperationStatus::Ok
            },
            if partial {
                output.detail.clone()
            } else {
                "Quick search completed.".into()
            },
        );
        self.inner.sync.record(
            "quickSearch",
            if partial {
                RuntimeOperationStatus::Partial
            } else {
                RuntimeOperationStatus::Ready
            },
            if partial {
                output.detail.clone()
            } else {
                "Quick search completed.".into()
            },
            0,
        );
        Ok(output)
    }

    pub fn invalidate_remote_working_set(&self) {
        self.inner.remote_revision.fetch_add(1, Ordering::SeqCst);
        *self
            .inner
            .remote_working_set
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = None;
    }

    async fn remote_catalog(
        &self,
        scope: &RuntimeAuthScopeSnapshot,
    ) -> Result<Arc<QuickSearchRemoteCatalog>> {
        if let Some(catalog) = self.cached_remote_catalog(scope) {
            return Ok(catalog);
        }

        let _guard = self.inner.remote_load_gate.lock().await;
        if let Some(catalog) = self.cached_remote_catalog(scope) {
            return Ok(catalog);
        }

        let load_revision = self.inner.remote_revision.load(Ordering::SeqCst);
        let catalog = Arc::new(load_quick_search_remote_catalog(&self.inner, scope).await);
        GATE.ensure_matches(&self.inner.auth_scope, scope)?;
        let ttl = if catalog.failures == 0 {
            REMOTE_WORKING_SET_TTL
        } else {
            PARTIAL_REMOTE_WORKING_SET_TTL
        };
        let cached = CachedRemoteWorkingSet {
            scope_generation: scope.generation,
            current_user_id: scope.current_user_id.clone(),
            endpoint: scope.endpoint.clone(),
            expires_at: Instant::now() + ttl,
            catalog: catalog.clone(),
        };
        if self.inner.remote_revision.load(Ordering::SeqCst) == load_revision {
            *self
                .inner
                .remote_working_set
                .lock()
                .unwrap_or_else(|error| error.into_inner()) = Some(cached);
        }
        Ok(catalog)
    }

    fn cached_remote_catalog(
        &self,
        scope: &RuntimeAuthScopeSnapshot,
    ) -> Option<Arc<QuickSearchRemoteCatalog>> {
        let cache = self
            .inner
            .remote_working_set
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let cached = cache.as_ref()?;
        (cached.scope_generation == scope.generation
            && cached.current_user_id == scope.current_user_id
            && cached.endpoint == scope.endpoint
            && cached.expires_at > Instant::now())
        .then(|| cached.catalog.clone())
    }
}

async fn load_quick_search_remote_catalog(
    runtime: &QuickSearchRuntimeInner,
    scope: &RuntimeAuthScopeSnapshot,
) -> QuickSearchRemoteCatalog {
    let my_avatars_deps = MyAvatarsDeps {
        store: runtime.avatar_store.as_ref(),
        remote: runtime.avatar_remote.as_ref(),
        auth_scope: &runtime.auth_scope,
        expected_scope: scope.clone(),
        acting: None,
    };
    let own_avatars = get_my_avatars(&my_avatars_deps, MyAvatarsInput::default());
    let own_worlds = collect_pages(
        runtime,
        scope,
        QuickSearchRemoteSource::OwnWorlds,
        WORLD_PAGE_SIZE,
    );
    let favorite_avatars = collect_pages(
        runtime,
        scope,
        QuickSearchRemoteSource::FavoriteAvatars,
        FAVORITE_PAGE_SIZE,
    );
    let favorite_worlds = collect_pages(
        runtime,
        scope,
        QuickSearchRemoteSource::FavoriteWorlds,
        FAVORITE_PAGE_SIZE,
    );
    let groups = fetch_user_groups(runtime, scope);
    let (own_avatars, own_worlds, favorite_avatars, favorite_worlds, groups) = tokio::join!(
        own_avatars,
        own_worlds,
        favorite_avatars,
        favorite_worlds,
        groups
    );

    let mut failures = 0;
    QuickSearchRemoteCatalog {
        own_avatars: project_rows(
            rows_or_empty(own_avatars, &mut failures),
            QuickSearchEntityType::Avatar,
            "own",
        ),
        favorite_avatars: project_rows(
            rows_or_empty(favorite_avatars, &mut failures),
            QuickSearchEntityType::Avatar,
            "favorite",
        ),
        own_worlds: project_rows(
            rows_or_empty(own_worlds, &mut failures),
            QuickSearchEntityType::World,
            "own",
        ),
        favorite_worlds: project_rows(
            rows_or_empty(favorite_worlds, &mut failures),
            QuickSearchEntityType::World,
            "favorite",
        ),
        groups: project_rows(
            rows_or_empty(groups, &mut failures),
            QuickSearchEntityType::Group,
            "joined",
        ),
        failures,
    }
}

async fn collect_pages(
    runtime: &QuickSearchRuntimeInner,
    scope: &RuntimeAuthScopeSnapshot,
    source: QuickSearchRemoteSource,
    page_size: i32,
) -> Result<Vec<Value>> {
    let mut rows = Vec::new();
    for page in 0..=MAX_PAGES_PER_SOURCE {
        GATE.ensure_matches(&runtime.auth_scope, scope)?;
        let offset = (page as i32) * page_size;
        let endpoint = scope.endpoint.clone();
        let request = match source {
            QuickSearchRemoteSource::OwnWorlds => {
                vrcx_0_vrchat_protocol::worlds::world_list_by_user_get_input(
                    endpoint,
                    scope.current_user_id.clone(),
                    page_size,
                    offset,
                    WorldSearchSort::Updated,
                    QueryOrder::Descending,
                    ReleaseStatusFilter::All,
                )?
                .1
            }
            QuickSearchRemoteSource::FavoriteAvatars => {
                vrcx_0_vrchat_protocol::favorites::favorite_avatars_get_input(
                    endpoint,
                    page_size,
                    offset,
                    String::new(),
                )
            }
            QuickSearchRemoteSource::FavoriteWorlds => {
                vrcx_0_vrchat_protocol::favorites::favorite_worlds_get_input(
                    endpoint,
                    page_size,
                    offset,
                    String::new(),
                    String::new(),
                    String::new(),
                )
            }
        };
        let page_rows = execute_rows(runtime, scope, request).await?;
        let count = page_rows.len();
        if page == MAX_PAGES_PER_SOURCE {
            if count == 0 {
                return Ok(rows);
            }
            return Err(Error::Custom(
                "Quick search source pagination exceeded the safety limit.".into(),
            ));
        }
        rows.extend(page_rows);
        if count < page_size as usize {
            return Ok(rows);
        }
    }
    Ok(rows)
}

async fn fetch_user_groups(
    runtime: &QuickSearchRuntimeInner,
    scope: &RuntimeAuthScopeSnapshot,
) -> Result<Vec<Value>> {
    let request = vrcx_0_vrchat_protocol::groups::user_groups_get_input(
        scope.endpoint.clone(),
        scope.current_user_id.clone(),
    )?
    .1;
    let mut rows = execute_rows(runtime, scope, request).await?;
    remap_group_membership_row_ids(&mut rows);
    Ok(rows)
}

fn remap_group_membership_row_ids(rows: &mut [Value]) {
    for row in rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let Some(group_id) = object
            .get("groupId")
            .and_then(Value::as_str)
            .filter(|group_id| !group_id.is_empty())
            .map(str::to_owned)
        else {
            continue;
        };
        object.insert("id".into(), Value::String(group_id));
    }
}

async fn execute_rows(
    runtime: &QuickSearchRuntimeInner,
    scope: &RuntimeAuthScopeSnapshot,
    request: VrchatRequest,
) -> Result<Vec<Value>> {
    let response = runtime.remote.send(request, VrchatScope::Vrchat).await?;
    GATE.ensure_matches(&runtime.auth_scope, scope)?;
    let response = VrchatJsonResponse {
        status: response.status,
        json: serde_json::from_str::<Value>(&response.data)?,
    };
    if !(200..300).contains(&response.status) || response.has_error_field() {
        return Err(Error::Custom(format!(
            "Quick search source request failed: {}",
            response.error_message_or("VRChat API request failed")
        )));
    }
    Ok(response.json.as_array().cloned().unwrap_or_default())
}

fn search_friends(
    friends: impl IntoIterator<Item = FriendRecord>,
    memo_by_user_id: &HashMap<String, String>,
    note_by_user_id: &HashMap<String, String>,
    query: &str,
) -> Vec<QuickSearchResult> {
    let can_search_details = query.chars().count() >= DETAIL_QUERY_MIN_LENGTH;
    let mut matches = friends
        .into_iter()
        .filter_map(|friend| {
            let name = friend.display_name_or_id();
            let memo = memo_by_user_id
                .get(&friend.id)
                .map(String::as_str)
                .unwrap_or_default();
            let note = note_by_user_id
                .get(&friend.id)
                .map(String::as_str)
                .unwrap_or_default();
            let normalized_name = normalize_search_text(&name);
            let matched_field = if name != friend.id && normalized_name.contains(query) {
                QuickSearchMatchedField::Name
            } else if can_search_details && normalize_search_text(memo).contains(query) {
                QuickSearchMatchedField::Memo
            } else if can_search_details && normalize_search_text(note).contains(query) {
                QuickSearchMatchedField::Note
            } else {
                return None;
            };
            Some((
                !normalized_name.starts_with(query),
                normalized_name,
                friend,
                name,
                memo,
                note,
                matched_field,
            ))
        })
        .collect::<Vec<_>>();
    matches.sort_by(|left, right| {
        (&left.0, &left.1, &left.2.id).cmp(&(&right.0, &right.1, &right.2.id))
    });
    matches
        .into_iter()
        .take(RESULT_LIMIT)
        .map(|(_, _, friend, name, memo, note, matched_field)| {
            friend_result(friend, name, memo, note, matched_field)
        })
        .collect()
}

fn search_noted_users(
    friends_by_id: &HashMap<String, FriendRecord>,
    names: &HashMap<String, String>,
    memo_by_user_id: &HashMap<String, String>,
    note_by_user_id: &HashMap<String, String>,
    query: &str,
) -> Vec<QuickSearchResult> {
    let user_ids = memo_by_user_id
        .keys()
        .chain(note_by_user_id.keys())
        .filter(|user_id| !friends_by_id.contains_key(*user_id))
        .collect::<HashSet<_>>();
    let users = user_ids.into_iter().map(|user_id| FriendRecord {
        id: user_id.clone(),
        display_name: names.get(user_id).cloned().unwrap_or_default().into(),
        ..FriendRecord::default()
    });
    search_friends(users, memo_by_user_id, note_by_user_id, query)
        .into_iter()
        .map(|result| QuickSearchResult {
            source: "notes".into(),
            seed_data: None,
            ..result
        })
        .collect()
}

fn friend_result(
    friend: FriendRecord,
    name: String,
    memo: &str,
    note: &str,
    matched_field: QuickSearchMatchedField,
) -> QuickSearchResult {
    let user_colour = friend
        .extra
        .get("$userColour")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let subtitle = friend.status_description.to_string();
    let seed_data = serde_json::to_value(&friend).ok().map(RawJson::from);
    QuickSearchResult {
        id: friend.id,
        entity_type: QuickSearchEntityType::Friend,
        source: "friends".into(),
        name,
        subtitle,
        image_url: friend.icon_url,
        seed_data,
        memo: memo.trim().to_string(),
        note: note.trim().to_string(),
        matched_field,
        user_colour,
    }
}

fn local_world_result(row: WorldSummaryOutput) -> QuickSearchResult {
    let image_url = if row.thumbnail_image_url.trim().is_empty() {
        row.image_url.clone()
    } else {
        row.thumbnail_image_url.clone()
    };
    let subtitle = row.author_name.clone();
    QuickSearchResult {
        id: row.id.clone(),
        entity_type: QuickSearchEntityType::World,
        source: "local".into(),
        name: row.name.clone(),
        subtitle,
        image_url,
        seed_data: serde_json::to_value(row).ok().map(RawJson::from),
        memo: String::new(),
        note: String::new(),
        matched_field: QuickSearchMatchedField::Name,
        user_colour: String::new(),
    }
}

fn project_rows(
    rows: Vec<Value>,
    entity_type: QuickSearchEntityType,
    source: &'static str,
) -> Vec<QuickSearchCandidate> {
    let mut seen = HashSet::new();
    rows.into_iter()
        .filter_map(|row| project_row(row, entity_type, source))
        .filter(|row| seen.insert(row.id.clone()))
        .collect()
}

fn project_row(
    row: Value,
    entity_type: QuickSearchEntityType,
    source: &'static str,
) -> Option<QuickSearchCandidate> {
    let object = row.as_object()?;
    let id = first_text_field(object, &["id"]);
    if id.is_empty() {
        return None;
    }
    let default_name = match entity_type {
        QuickSearchEntityType::Friend => "User",
        QuickSearchEntityType::Avatar => "Avatar",
        QuickSearchEntityType::World => "World",
        QuickSearchEntityType::Group => "Group",
    };
    let name = {
        let value = first_text_field(object, &["name", "displayName"]);
        if value.is_empty() {
            default_name.to_string()
        } else {
            value
        }
    };
    let subtitle = first_text_field(
        object,
        &["authorName", "author_name", "ownerDisplayName", "groupName"],
    );
    let normalized_name = normalize_search_text(&name);
    let image_url = first_text_field(
        object,
        &[
            "thumbnailImageUrl",
            "thumbnail_image_url",
            "imageUrl",
            "image_url",
            "iconUrl",
            "bannerUrl",
        ],
    );
    let owner_id = first_text_field(object, &["ownerId"]);
    let seed_data = project_seed_data(object, &id);
    Some(QuickSearchCandidate {
        id,
        entity_type,
        source,
        name,
        normalized_name,
        subtitle,
        image_url,
        owner_id,
        seed_data,
    })
}

fn project_seed_data(object: &Map<String, Value>, id: &str) -> Value {
    const SEED_FIELDS: &[&str] = &[
        "groupId",
        "name",
        "displayName",
        "authorId",
        "authorName",
        "ownerId",
        "ownerDisplayName",
        "description",
        "imageUrl",
        "thumbnailImageUrl",
        "iconUrl",
        "bannerUrl",
        "releaseStatus",
        "memberCount",
        "shortCode",
    ];
    let mut seed = Map::new();
    seed.insert("id".into(), Value::String(id.to_string()));
    for field in SEED_FIELDS {
        if let Some(value) = object.get(*field) {
            seed.insert((*field).to_string(), value.clone());
        }
    }
    Value::Object(seed)
}

fn search_candidates(
    candidates: &[QuickSearchCandidate],
    query: &str,
    exclude_ids: &HashSet<String>,
) -> Vec<QuickSearchResult> {
    let mut matches = candidates
        .iter()
        .filter(|row| !exclude_ids.contains(&row.id))
        .filter(|&row| row.normalized_name.contains(query))
        .map(|row| {
            (
                !row.normalized_name.starts_with(query),
                row.normalized_name.as_str(),
                row,
            )
        })
        .collect::<Vec<_>>();
    matches.sort_by(|left, right| {
        (&left.0, left.1, &left.2.id).cmp(&(&right.0, right.1, &right.2.id))
    });
    matches
        .into_iter()
        .take(RESULT_LIMIT)
        .map(|(_, _, row)| candidate_result(row))
        .collect()
}

fn candidate_result(row: &QuickSearchCandidate) -> QuickSearchResult {
    QuickSearchResult {
        id: row.id.clone(),
        entity_type: row.entity_type,
        source: row.source.into(),
        name: row.name.clone(),
        subtitle: row.subtitle.clone(),
        image_url: row.image_url.clone(),
        seed_data: Some(RawJson::from(row.seed_data.clone())),
        memo: String::new(),
        note: String::new(),
        matched_field: QuickSearchMatchedField::Name,
        user_colour: String::new(),
    }
}

fn merge_results(target: &mut Vec<QuickSearchResult>, rows: Vec<QuickSearchResult>) {
    let mut seen = target
        .iter()
        .map(|row| row.id.clone())
        .collect::<HashSet<_>>();
    for row in rows {
        if target.len() >= RESULT_LIMIT {
            break;
        }
        if seen.insert(row.id.clone()) {
            target.push(row);
        }
    }
}

fn normalize_search_text(value: &str) -> String {
    value
        .trim()
        .chars()
        .filter(|character| !character.is_whitespace())
        .map(fold_search_character)
        .flat_map(char::to_lowercase)
        .collect()
}

fn fold_search_character(character: char) -> char {
    match character {
        '\u{24b6}'..='\u{24cf}' => {
            char::from_u32('A' as u32 + character as u32 - 0x24b6).unwrap_or(character)
        }
        '\u{24d0}'..='\u{24e9}' => {
            char::from_u32('a' as u32 + character as u32 - 0x24d0).unwrap_or(character)
        }
        '\u{ff10}'..='\u{ff19}' => {
            char::from_u32('0' as u32 + character as u32 - 0xff10).unwrap_or(character)
        }
        '\u{ff21}'..='\u{ff3a}' => {
            char::from_u32('A' as u32 + character as u32 - 0xff21).unwrap_or(character)
        }
        '\u{ff41}'..='\u{ff5a}' => {
            char::from_u32('a' as u32 + character as u32 - 0xff41).unwrap_or(character)
        }
        _ => character,
    }
}

fn first_text_field(object: &Map<String, Value>, fields: &[&str]) -> String {
    fields
        .iter()
        .find_map(|field| {
            object
                .get(*field)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
        })
        .unwrap_or_default()
        .to_string()
}

fn rows_or_empty(result: Result<Vec<Value>>, failures: &mut usize) -> Vec<Value> {
    match result {
        Ok(rows) => rows,
        Err(error) => {
            *failures += 1;
            tracing::debug!(error = %error, "quick search source failed");
            Vec::new()
        }
    }
}

fn friend_snapshot_matches_scope(
    snapshot: &RealtimeFriendSnapshot,
    scope: &RuntimeAuthScopeSnapshot,
) -> bool {
    snapshot.current_user_id == scope.current_user_id && snapshot.endpoint == scope.endpoint
}

/// 归一化 owner 范围：去空白、去重、按字典序排序（稳定合并的前提）。
fn normalize_owner_scope(owner_user_ids: &Option<Vec<OwnerId>>) -> Vec<OwnerId> {
    let Some(owner_user_ids) = owner_user_ids else {
        return Vec::new();
    };
    let mut owners: Vec<OwnerId> = owner_user_ids
        .iter()
        .map(|owner| OwnerId::new(owner.as_str().trim().to_string()))
        .filter(|owner| !owner.is_empty())
        .collect();
    owners.sort();
    owners.dedup();
    owners
}

/// 多账号好友来源：活跃账号的实时名册优先，其后按 owner 字典序合并各分表
/// `{prefix}_friend_log_current`，按好友 id 去重（先到先得，保证稳定）。
fn collect_friend_records(
    detail_store: &dyn QuickSearchDetailStore,
    friend_snapshot: Option<RealtimeFriendSnapshot>,
    scope: &RuntimeAuthScopeSnapshot,
    owners: &[OwnerId],
    active: bool,
    failures: &mut usize,
) -> Vec<FriendRecord> {
    let mut friends = Vec::new();
    let mut seen = HashSet::new();
    let active_in_scope = active
        && owners
            .iter()
            .any(|owner| owner.as_str() == scope.current_user_id.trim());
    if active_in_scope {
        if let Some(snapshot) =
            friend_snapshot.filter(|snapshot| friend_snapshot_matches_scope(snapshot, scope))
        {
            for friend in snapshot.friends_by_id.into_values() {
                if seen.insert(friend.id.clone()) {
                    friends.push(friend);
                }
            }
        }
    }
    for owner in owners {
        match detail_store.friend_roster(owner.clone()) {
            Ok(rows) => {
                for row in rows {
                    if seen.insert(row.id.clone()) {
                        friends.push(row);
                    }
                }
            }
            Err(error) => {
                *failures += 1;
                tracing::debug!(
                    error = %error,
                    owner = owner.as_str(),
                    "quick search friend roster failed"
                );
            }
        }
    }
    friends
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn candidate(id: &str, name: &str) -> QuickSearchCandidate {
        QuickSearchCandidate {
            id: id.into(),
            entity_type: QuickSearchEntityType::Avatar,
            source: "test",
            name: name.into(),
            normalized_name: normalize_search_text(name),
            subtitle: String::new(),
            image_url: String::new(),
            owner_id: String::new(),
            seed_data: json!({ "id": id, "name": name }),
        }
    }

    #[test]
    fn friend_result_uses_icon_url_as_the_user_image() {
        let friend = FriendRecord {
            id: "usr_friend".into(),
            icon_url: "https://api.vrchat.cloud/api/1/image/file_icon/1/256".into(),
            ..FriendRecord::default()
        };

        let result = friend_result(
            friend,
            "Friend".into(),
            "",
            "",
            QuickSearchMatchedField::Name,
        );

        assert_eq!(
            result.image_url,
            "https://api.vrchat.cloud/api/1/image/file_icon/1/256"
        );
    }

    #[test]
    fn remap_group_membership_row_ids_prefers_group_id_over_membership_record_id() {
        let mut rows = vec![
            json!({ "id": "gmem_membership_1", "groupId": "grp_real_1", "name": "Real Group" }),
            json!({ "id": "gmem_membership_2", "groupId": "", "name": "Missing Group Id" }),
            json!({ "id": "gmem_membership_3", "name": "No Group Id Field" }),
        ];

        remap_group_membership_row_ids(&mut rows);

        assert_eq!(rows[0]["id"], json!("grp_real_1"));
        assert_eq!(rows[1]["id"], json!("gmem_membership_2"));
        assert_eq!(rows[2]["id"], json!("gmem_membership_3"));
    }

    #[test]
    fn normalization_folds_whitespace_and_common_compatibility_characters() {
        assert_eq!(normalize_search_text("  ⓐlpha  ＢＥＴＡ "), "alphabeta");
    }

    #[test]
    fn candidate_and_friend_search_prioritize_prefixes_and_limit_results() {
        let candidates = [
            candidate("9", "Zed alpha"),
            candidate("1", "Alpha 9"),
            candidate("2", "Alpha 8"),
            candidate("3", "Alpha 7"),
            candidate("4", "Alpha 6"),
            candidate("5", "Alpha 5"),
            candidate("6", "Alpha 4"),
            candidate("7", "Alpha 3"),
            candidate("8", "Alpha 2"),
            candidate("10", "Beta alpha"),
        ];

        let results = search_candidates(&candidates, "alpha", &HashSet::new());

        assert_eq!(results.len(), RESULT_LIMIT);
        assert_eq!(
            results
                .iter()
                .map(|result| result.name.as_str())
                .collect::<Vec<_>>(),
            [
                "Alpha 2", "Alpha 3", "Alpha 4", "Alpha 5", "Alpha 6", "Alpha 7", "Alpha 8",
                "Alpha 9"
            ]
        );

        let friends = candidates.iter().map(|candidate| FriendRecord {
            id: candidate.id.clone(),
            display_name: candidate.name.as_str().into(),
            ..FriendRecord::default()
        });
        let friend_results = search_friends(friends, &HashMap::new(), &HashMap::new(), "alpha");
        assert_eq!(
            friend_results
                .iter()
                .map(|row| (&row.id, &row.name))
                .collect::<Vec<_>>(),
            results
                .iter()
                .map(|row| (&row.id, &row.name))
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn friend_details_require_two_characters() {
        let friend = FriendRecord {
            id: "usr_1".into(),
            display_name: "Alpha".into(),
            ..FriendRecord::default()
        };
        let memos = HashMap::from([("usr_1".into(), "x-ray".into())]);
        let notes = HashMap::from([("usr_1".into(), "yellow".into())]);

        assert!(search_friends([friend.clone()], &memos, &notes, "x").is_empty());
        assert_eq!(
            search_friends([friend], &memos, &notes, "x-")[0].matched_field,
            QuickSearchMatchedField::Memo
        );
    }

    #[test]
    fn noted_users_exclude_friends_and_match_text_or_a_known_name() {
        let text = |rows: &[(&str, &str)]| {
            rows.iter()
                .map(|(id, value)| (id.to_string(), value.to_string()))
                .collect::<HashMap<_, _>>()
        };
        let friends = HashMap::from([("usr_friend".to_string(), FriendRecord::default())]);
        let names = text(&[("usr_memo", "Zed"), ("usr_note", "Alpha")]);
        let memos = text(&[
            ("usr_friend", "mic from a friend"),
            ("usr_memo", "Fixed my mic"),
            ("usr_nameless", "mic stand"),
        ]);
        let notes = text(&[("usr_note", "sells a mic")]);
        let search = |query: &str| {
            search_noted_users(&friends, &names, &memos, &notes, query)
                .into_iter()
                .map(|row| (row.name, row.matched_field))
                .collect::<Vec<_>>()
        };

        assert_eq!(
            search("mic"),
            [
                ("Alpha".into(), QuickSearchMatchedField::Note),
                ("usr_nameless".into(), QuickSearchMatchedField::Memo),
                ("Zed".into(), QuickSearchMatchedField::Memo),
            ]
        );
        assert_eq!(
            search("zed"),
            [("Zed".into(), QuickSearchMatchedField::Name)]
        );
        assert!(search("usr").is_empty());
    }

    #[test]
    fn remote_projection_retains_only_dialog_seed_fields() {
        let row = json!({
            "id": "avtr_1",
            "name": "Avatar",
            "authorName": "Author",
            "thumbnailImageUrl": "https://example.test/image",
            "largeUnusedPayload": [1, 2, 3]
        });

        let projected = project_row(row, QuickSearchEntityType::Avatar, "favorite").unwrap();

        assert_eq!(projected.id, "avtr_1");
        assert_eq!(projected.name, "Avatar");
        assert!(projected.seed_data.get("largeUnusedPayload").is_none());
    }

    #[test]
    fn favorite_world_projection_uses_world_id_instead_of_favorite_record_id() {
        let row = json!({
            "favoriteId": "fvrt_1",
            "id": "wrld_1",
            "name": "Favorite World",
        });

        let projected = project_row(row, QuickSearchEntityType::World, "favorite").unwrap();

        assert_eq!(projected.id, "wrld_1");
        assert_eq!(projected.seed_data["id"], json!("wrld_1"));
    }

    struct FakeDetailStore {
        rosters: HashMap<String, Vec<FriendRecord>>,
        roster_failures: Vec<String>,
    }

    impl QuickSearchDetailStore for FakeDetailStore {
        fn user_memos(&self) -> Result<Vec<(String, String)>> {
            Ok(Vec::new())
        }

        fn user_notes(&self, _owner: OwnerId) -> Result<Vec<(String, String)>> {
            Ok(Vec::new())
        }

        fn noted_user_names(&self, _owner: &OwnerId) -> Result<HashMap<String, String>> {
            Ok(HashMap::new())
        }

        fn friend_roster(&self, owner: OwnerId) -> Result<Vec<FriendRecord>> {
            if self
                .roster_failures
                .iter()
                .any(|failed| failed == owner.as_str())
            {
                return Err(Error::Custom(format!(
                    "roster failed for {}",
                    owner.as_str()
                )));
            }
            Ok(self
                .rosters
                .get(owner.as_str())
                .cloned()
                .unwrap_or_default())
        }
    }

    fn friend(id: &str, name: &str) -> FriendRecord {
        FriendRecord {
            id: id.into(),
            display_name: name.into(),
            ..FriendRecord::default()
        }
    }

    fn scope_for(user_id: &str) -> RuntimeAuthScopeSnapshot {
        RuntimeAuthScopeSnapshot {
            current_user_id: user_id.into(),
            endpoint: "https://api.vrchat.cloud/api/1".into(),
            generation: 1,
            active: true,
        }
    }

    #[test]
    fn owner_scope_is_trimmed_sorted_and_deduplicated() {
        assert!(normalize_owner_scope(&None).is_empty());
        assert!(normalize_owner_scope(&Some(Vec::new())).is_empty());

        let owners = normalize_owner_scope(&Some(vec![
            OwnerId::new(" usr_b "),
            OwnerId::new("usr_a"),
            OwnerId::new("usr_b"),
            OwnerId::new("   "),
        ]));

        assert_eq!(
            owners.iter().map(OwnerId::as_str).collect::<Vec<_>>(),
            ["usr_a", "usr_b"]
        );
    }

    #[test]
    fn friend_records_prefer_the_live_snapshot_then_sorted_owner_rosters() {
        let store = FakeDetailStore {
            rosters: HashMap::from([
                (
                    "usr_a".into(),
                    vec![
                        friend("usr_shared", "Roster A"),
                        friend("usr_a_only", "A Only"),
                    ],
                ),
                (
                    "usr_b".into(),
                    vec![
                        friend("usr_shared", "Roster B"),
                        friend("usr_b_only", "B Only"),
                    ],
                ),
            ]),
            roster_failures: Vec::new(),
        };
        let scope = scope_for("usr_a");
        let snapshot = RealtimeFriendSnapshot {
            current_user_id: "usr_a".into(),
            endpoint: scope.endpoint.clone(),
            friends_by_id: HashMap::from([("usr_shared".into(), friend("usr_shared", "Live"))]),
            ..RealtimeFriendSnapshot::default()
        };
        let owners = vec![OwnerId::new("usr_a"), OwnerId::new("usr_b")];
        let mut failures = 0;

        let records =
            collect_friend_records(&store, Some(snapshot), &scope, &owners, true, &mut failures);

        assert_eq!(failures, 0);
        assert_eq!(
            records
                .iter()
                .map(|record| record.id.as_str())
                .collect::<Vec<_>>(),
            ["usr_shared", "usr_a_only", "usr_b_only"]
        );
        assert_eq!(records[0].display_name.as_str(), "Live");
    }

    #[test]
    fn friend_records_skip_the_live_snapshot_when_the_active_account_is_out_of_scope() {
        let store = FakeDetailStore {
            rosters: HashMap::from([("usr_b".into(), vec![friend("usr_b_only", "B Only")])]),
            roster_failures: Vec::new(),
        };
        let scope = scope_for("usr_a");
        let snapshot = RealtimeFriendSnapshot {
            current_user_id: "usr_a".into(),
            endpoint: scope.endpoint.clone(),
            friends_by_id: HashMap::from([("usr_live".into(), friend("usr_live", "Live"))]),
            ..RealtimeFriendSnapshot::default()
        };
        let owners = vec![OwnerId::new("usr_b")];
        let mut failures = 0;

        let records =
            collect_friend_records(&store, Some(snapshot), &scope, &owners, true, &mut failures);

        assert_eq!(failures, 0);
        assert_eq!(
            records
                .iter()
                .map(|record| record.id.as_str())
                .collect::<Vec<_>>(),
            ["usr_b_only"]
        );
    }

    #[test]
    fn friend_roster_failures_are_counted_and_do_not_drop_other_owners() {
        let store = FakeDetailStore {
            rosters: HashMap::from([("usr_b".into(), vec![friend("usr_b_only", "B Only")])]),
            roster_failures: vec!["usr_a".into()],
        };
        let scope = scope_for("usr_a");
        let owners = vec![OwnerId::new("usr_a"), OwnerId::new("usr_b")];
        let mut failures = 0;

        let records = collect_friend_records(&store, None, &scope, &owners, true, &mut failures);

        assert_eq!(failures, 1);
        assert_eq!(
            records
                .iter()
                .map(|record| record.id.as_str())
                .collect::<Vec<_>>(),
            ["usr_b_only"]
        );
    }
}
