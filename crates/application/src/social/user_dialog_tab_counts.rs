use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use futures_util::stream::{self, StreamExt};
use moka::future::Cache;
use serde::de::{IgnoredAny, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use vrcx_0_application_core::{RuntimeAuthScope, RuntimeAuthScopeSnapshot};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatScope};
use vrcx_0_contracts::VrchatJsonResponse;
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_protocol::{
    avatars::{avatar_list_by_user_get_input, AvatarListByUserGetInput},
    favorites::{favorite_groups_get_input, favorite_worlds_get_input},
    groups::user_groups_get_input,
    query::{AvatarListSort, QueryOrder, ReleaseStatusFilter, WorldSearchSort},
    users::user_mutual_counts_get_input,
    worlds::world_list_by_user_get_input,
};

use crate::accounts::{
    acting_client_unavailable, acting_target, ActingAccountClient,
    ACTING_ACCOUNT_CREDENTIALS_EXPIRED,
};
use crate::scope_gate::ScopeGate;
use vrcx_0_application_core::{Error, Result};

const GATE: ScopeGate = ScopeGate::new("User dialog tab counts");

const MAX_PROFILE_PAGES: usize = 50;
const TAB_COUNTS_CACHE_CAPACITY: u64 = 32;
const TAB_COUNTS_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const WORLD_PAGE_SIZE: usize = 100;
const WORLD_MAX_OFFSET: i32 = ((MAX_PROFILE_PAGES - 1) * WORLD_PAGE_SIZE) as i32;
const FAVORITE_GROUP_PAGE_SIZE: usize = 50;
const FAVORITE_GROUP_FETCH_CONCURRENCY: usize = 8;
const FAVORITE_WORLD_PAGE_SIZE: usize = 300;
const FAVORITE_WORLD_MAX_OFFSET: i32 = ((MAX_PROFILE_PAGES - 1) * FAVORITE_WORLD_PAGE_SIZE) as i32;
const MY_AVATAR_PAGE_SIZE: usize = 50;
const MY_AVATAR_MAX_OFFSET: i32 = 5_000;

#[derive(Clone)]
pub struct UserDialogTabCountsDeps {
    source: Arc<dyn UserDialogTabCountsSource>,
    pub auth_scope: RuntimeAuthScope,
    /// 动作身份端口（多账号）：`actingUserId` 指定的副账号走隔离客户端取数。
    acting: Option<Arc<dyn ActingAccountClient>>,
}

impl UserDialogTabCountsDeps {
    pub fn new(source: Arc<dyn UserDialogTabCountsSource>, auth_scope: RuntimeAuthScope) -> Self {
        Self {
            source,
            auth_scope,
            acting: None,
        }
    }

    /// 装配动作身份端口；未装配时 `actingUserId` 会得到明确错误。
    pub fn with_acting(mut self, acting: Arc<dyn ActingAccountClient>) -> Self {
        self.acting = Some(acting);
        self
    }

    fn with_source(mut self, source: Arc<dyn UserDialogTabCountsSource>) -> Self {
        self.source = source;
        self
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UserDialogCountPage {
    pub row_count: usize,
    pub selected_count: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UserDialogFavoriteGroupPage {
    pub row_count: usize,
    pub world_group_names: Vec<String>,
}

pub type UserDialogTabCountsFuture<'a, T> = BoxFuture<'a, Result<T>>;

pub trait UserDialogTabCountsSource: Send + Sync {
    fn mutual_friend_count<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
    ) -> UserDialogTabCountsFuture<'a, usize>;
    fn group_count<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
    ) -> UserDialogTabCountsFuture<'a, usize>;
    fn worlds_page<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
        n: i32,
        offset: i32,
        release_status: AvatarReleaseStatus,
    ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage>;
    fn favorite_worlds_page<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
        group_name: &'a str,
        n: i32,
        offset: i32,
    ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage>;
    fn favorite_groups_page<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
        n: i32,
        offset: i32,
    ) -> UserDialogTabCountsFuture<'a, UserDialogFavoriteGroupPage>;
    fn my_avatars_page<'a>(
        &'a self,
        endpoint: &'a str,
        n: i32,
        offset: i32,
        release_status: AvatarReleaseStatus,
    ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage>;
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename = "UserDialogAvatarReleaseStatus")]
pub enum AvatarReleaseStatus {
    #[serde(rename = "all")]
    All,
    #[serde(rename = "hidden")]
    Hidden,
    #[serde(rename = "private")]
    Private,
    #[serde(rename = "public")]
    Public,
}

impl AvatarReleaseStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Hidden => "hidden",
            Self::Private => "private",
            Self::Public => "public",
        }
    }
}

#[derive(Clone, Debug, Hash, PartialEq, Eq)]
struct UserDialogTabCountsCacheKey {
    auth_generation: u64,
    current_user_id: String,
    /// 动作账号（`None` = 主会话）；必须参与缓存键，否则两个账号互相污染。
    acting_user_id: Option<String>,
    endpoint: String,
    target_user_id: String,
    avatar_release_status: String,
    include_mutual_friends: bool,
}

/// 一次计数取数的身份：主会话路径或动作账号路径。
///
/// - `user_id` / `endpoint` 是真正取数的账号与端点（「自己」判断与分页请求以它为准）；
/// - `session_scope` 只在主会话路径存在，用于既有的 scope 校验（动作路径与主会话
///   切换无关，不做该校验）。
#[derive(Clone)]
struct TabCountsIdentity {
    user_id: String,
    endpoint: String,
    session_scope: Option<RuntimeAuthScopeSnapshot>,
}

impl TabCountsIdentity {
    fn from_session_scope(scope: RuntimeAuthScopeSnapshot) -> Self {
        Self {
            user_id: scope.current_user_id.clone(),
            endpoint: scope.endpoint.clone(),
            session_scope: Some(scope),
        }
    }
}

#[derive(Clone)]
pub struct UserDialogTabCountsRuntime {
    cache: Cache<UserDialogTabCountsCacheKey, Arc<UserDialogTabCountsOutput>>,
}

impl UserDialogTabCountsRuntime {
    pub fn new() -> Self {
        Self {
            cache: Cache::builder()
                .max_capacity(TAB_COUNTS_CACHE_CAPACITY)
                .time_to_live(TAB_COUNTS_CACHE_TTL)
                .build(),
        }
    }

    async fn resolve<F, Fut>(
        &self,
        key: UserDialogTabCountsCacheKey,
        force: bool,
        include_mutual_friends: bool,
        include_avatars: bool,
        load: F,
    ) -> Result<UserDialogTabCountsOutput>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<UserDialogTabCountsOutput>>,
    {
        if force {
            self.cache.invalidate(&key).await;
        }
        let counts = self
            .cache
            .try_get_with(key.clone(), async move { load().await.map(Arc::new) })
            .await
            .map_err(|error| Error::Custom(error.to_string()))?;
        if !counts.is_complete(include_mutual_friends, include_avatars) {
            self.cache.invalidate(&key).await;
        }
        Ok((*counts).clone())
    }
}

impl Default for UserDialogTabCountsRuntime {
    fn default() -> Self {
        Self::new()
    }
}

/// 资料卡页签计数。
///
/// `acting_user_id` 为 Some(其他已保存账号) 时以该账号的隔离客户端取数（缓存键
/// 含动作账号，互不污染）；`None` / 空 / 与会话账号相同 → 主会话路径，行为与
/// 引入动作身份之前逐字节一致。
pub async fn get_user_dialog_tab_counts(
    runtime: &UserDialogTabCountsRuntime,
    deps: UserDialogTabCountsDeps,
    input: UserDialogTabCountsInput,
    acting_user_id: Option<&OwnerId>,
) -> Result<UserDialogTabCountsOutput> {
    let session_snapshot = deps.auth_scope.snapshot();
    let acting_owner = acting_target(acting_user_id, &session_snapshot.current_user_id)
        .map(|owner| OwnerId::new(owner.as_str().to_string()));
    let acting_cache_key = acting_owner
        .as_ref()
        .map(|owner| owner.as_str().to_string());
    let (deps, identity, acting_credentials_expired) = match acting_owner {
        Some(owner) => {
            let (deps, identity, credentials_expired) = resolve_acting_deps(deps, owner)?;
            (deps, identity, Some(credentials_expired))
        }
        None => {
            let scope = GATE.require_active(&deps.auth_scope)?;
            (deps, TabCountsIdentity::from_session_scope(scope), None)
        }
    };
    let target_user_id = input.user_id.trim().to_string();
    if target_user_id.is_empty() {
        return Err(Error::Custom(
            "User dialog tab counts require a user id.".into(),
        ));
    }
    let avatar_release_status = input.avatar_release_status;
    let include_mutual_friends = input.include_mutual_friends;
    let include_avatars = target_user_id == identity.user_id;
    let key = UserDialogTabCountsCacheKey {
        auth_generation: session_snapshot.generation,
        current_user_id: session_snapshot.current_user_id,
        acting_user_id: acting_cache_key,
        endpoint: identity.endpoint.clone(),
        target_user_id: target_user_id.clone(),
        avatar_release_status: avatar_release_status.as_str().to_string(),
        include_mutual_friends,
    };
    runtime
        .resolve(
            key,
            input.force,
            include_mutual_friends,
            include_avatars,
            move || async move {
                let counts = load_user_dialog_tab_counts(
                    deps,
                    identity,
                    target_user_id,
                    avatar_release_status,
                    include_mutual_friends,
                    include_avatars,
                )
                .await?;
                // 副账号凭据失效（401/403）由 ActingAccountClient 统一返回
                // ACTING_ACCOUNT_CREDENTIALS_EXPIRED；计数源会吞掉单项失败，
                // 这里在整轮结束后透传该语义。
                if acting_credentials_expired
                    .map(|expired| expired.load(Ordering::SeqCst))
                    .unwrap_or(false)
                {
                    return Err(Error::Custom(ACTING_ACCOUNT_CREDENTIALS_EXPIRED.into()));
                }
                Ok(counts)
            },
        )
        .await
}

/// 装配动作账号的计数依赖：隔离客户端 + 该账号端点 + 凭据失效标记。
fn resolve_acting_deps(
    deps: UserDialogTabCountsDeps,
    owner: OwnerId,
) -> Result<(UserDialogTabCountsDeps, TabCountsIdentity, Arc<AtomicBool>)> {
    let client = deps.acting.clone().ok_or_else(acting_client_unavailable)?;
    let endpoint = client.endpoint(&owner)?;
    let credentials_expired = Arc::new(AtomicBool::new(false));
    let source: Arc<dyn UserDialogTabCountsSource> =
        Arc::new(ActingUserDialogTabCountsSource::new(
            client,
            owner.clone(),
            Arc::clone(&credentials_expired),
        ));
    let identity = TabCountsIdentity {
        user_id: owner.as_str().to_string(),
        endpoint,
        session_scope: None,
    };
    Ok((deps.with_source(source), identity, credentials_expired))
}

async fn load_user_dialog_tab_counts(
    deps: UserDialogTabCountsDeps,
    identity: TabCountsIdentity,
    target_user_id: String,
    avatar_release_status: AvatarReleaseStatus,
    include_mutual_friends: bool,
    include_avatars: bool,
) -> Result<UserDialogTabCountsOutput> {
    let mutual_friends = async {
        if include_mutual_friends {
            Some(count_mutual_friends(&deps, &identity, &target_user_id).await)
        } else {
            None
        }
    };
    let avatars = async {
        if include_avatars {
            Some(count_my_avatars(&deps, &identity, avatar_release_status).await)
        } else {
            None
        }
    };
    let (mutual_friends, groups, worlds, favorite_worlds, avatars) = tokio::join!(
        mutual_friends,
        count_groups(&deps, &identity, &target_user_id),
        count_worlds(&deps, &identity, &target_user_id),
        count_favorite_worlds(&deps, &identity, &target_user_id),
        avatars,
    );
    Ok(counts_from_results(
        mutual_friends,
        groups,
        worlds,
        favorite_worlds,
        avatars,
    ))
}

async fn count_mutual_friends(
    deps: &UserDialogTabCountsDeps,
    identity: &TabCountsIdentity,
    target_user_id: &str,
) -> Result<usize> {
    execute_scoped(
        deps,
        identity,
        deps.source
            .mutual_friend_count(&identity.endpoint, target_user_id),
    )
    .await
}

async fn count_groups(
    deps: &UserDialogTabCountsDeps,
    identity: &TabCountsIdentity,
    target_user_id: &str,
) -> Result<usize> {
    execute_scoped(
        deps,
        identity,
        deps.source.group_count(&identity.endpoint, target_user_id),
    )
    .await
}

async fn count_worlds(
    deps: &UserDialogTabCountsDeps,
    identity: &TabCountsIdentity,
    target_user_id: &str,
) -> Result<usize> {
    let release_status = if target_user_id == identity.user_id {
        AvatarReleaseStatus::All
    } else {
        AvatarReleaseStatus::Public
    };
    count_pages_bounded(WORLD_PAGE_SIZE, WORLD_MAX_OFFSET, |offset| {
        execute_scoped(
            deps,
            identity,
            deps.source.worlds_page(
                &identity.endpoint,
                target_user_id,
                WORLD_PAGE_SIZE as i32,
                offset,
                release_status,
            ),
        )
    })
    .await
}

async fn count_favorite_worlds(
    deps: &UserDialogTabCountsDeps,
    identity: &TabCountsIdentity,
    target_user_id: &str,
) -> Result<usize> {
    let group_names = collect_world_favorite_group_names(deps, identity, target_user_id).await?;
    let results = stream::iter(group_names)
        .map(|group_name| async move {
            count_pages_bounded(
                FAVORITE_WORLD_PAGE_SIZE,
                FAVORITE_WORLD_MAX_OFFSET,
                |offset| {
                    execute_scoped(
                        deps,
                        identity,
                        deps.source.favorite_worlds_page(
                            &identity.endpoint,
                            target_user_id,
                            &group_name,
                            FAVORITE_WORLD_PAGE_SIZE as i32,
                            offset,
                        ),
                    )
                },
            )
            .await
        })
        .buffer_unordered(FAVORITE_GROUP_FETCH_CONCURRENCY)
        .collect::<Vec<_>>()
        .await;
    let mut count = 0;
    for result in results {
        match result {
            Ok(group_count) => count += group_count,
            Err(error) => tracing::debug!(%error, "favorite world count source failed"),
        }
    }
    Ok(count)
}

async fn collect_world_favorite_group_names(
    deps: &UserDialogTabCountsDeps,
    identity: &TabCountsIdentity,
    target_user_id: &str,
) -> Result<Vec<String>> {
    let mut group_names = Vec::new();
    for page_index in 0..MAX_PROFILE_PAGES {
        let page = execute_scoped(
            deps,
            identity,
            deps.source.favorite_groups_page(
                &identity.endpoint,
                target_user_id,
                FAVORITE_GROUP_PAGE_SIZE as i32,
                (page_index * FAVORITE_GROUP_PAGE_SIZE) as i32,
            ),
        )
        .await?;
        group_names.extend(page.world_group_names);
        if page.row_count < FAVORITE_GROUP_PAGE_SIZE || page_index + 1 == MAX_PROFILE_PAGES {
            return Ok(group_names);
        }
    }
    Ok(group_names)
}

async fn count_my_avatars(
    deps: &UserDialogTabCountsDeps,
    identity: &TabCountsIdentity,
    release_status: AvatarReleaseStatus,
) -> Result<usize> {
    count_pages_bounded(MY_AVATAR_PAGE_SIZE, MY_AVATAR_MAX_OFFSET, |offset| {
        execute_scoped(
            deps,
            identity,
            deps.source.my_avatars_page(
                &identity.endpoint,
                MY_AVATAR_PAGE_SIZE as i32,
                offset,
                release_status,
            ),
        )
    })
    .await
}

async fn execute_scoped<T, F>(
    deps: &UserDialogTabCountsDeps,
    identity: &TabCountsIdentity,
    operation: F,
) -> Result<T>
where
    F: Future<Output = Result<T>>,
{
    // 主会话路径保持既有的 auth scope 校验；动作账号与主会话切换无关，不校验。
    if let Some(expected) = identity.session_scope.as_ref() {
        GATE.ensure_matches(&deps.auth_scope, expected)?;
    }
    let result = operation.await?;
    if let Some(expected) = identity.session_scope.as_ref() {
        GATE.ensure_matches(&deps.auth_scope, expected)?;
    }
    Ok(result)
}

/// 动作账号（副账号）计数源：所有请求走该账号的隔离客户端。
///
/// 端点由 [`ActingAccountClient`] 重写为该账号 saved credentials 的 endpoint；
/// 401/403 由它统一返回 [`ACTING_ACCOUNT_CREDENTIALS_EXPIRED`]，这里记录标记以便
/// 整轮计数结束后透传（单项失败仍按既有口径降级为「未知计数」）。
struct ActingUserDialogTabCountsSource {
    client: Arc<dyn ActingAccountClient>,
    owner: OwnerId,
    credentials_expired: Arc<AtomicBool>,
}

impl ActingUserDialogTabCountsSource {
    fn new(
        client: Arc<dyn ActingAccountClient>,
        owner: OwnerId,
        credentials_expired: Arc<AtomicBool>,
    ) -> Self {
        Self {
            client,
            owner,
            credentials_expired,
        }
    }

    async fn payload(&self, request: VrchatRequest, source: &str) -> Result<String> {
        let response = match self
            .client
            .send(&self.owner, request, VrchatScope::Vrchat)
            .await
        {
            Ok(response) => response,
            Err(error) => {
                if error.to_string().trim() == ACTING_ACCOUNT_CREDENTIALS_EXPIRED {
                    self.credentials_expired.store(true, Ordering::SeqCst);
                }
                return Err(error);
            }
        };
        validate_vrchat_payload(response.status, &response.data, source)?;
        Ok(response.data)
    }
}

impl UserDialogTabCountsSource for ActingUserDialogTabCountsSource {
    fn mutual_friend_count<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
    ) -> UserDialogTabCountsFuture<'a, usize> {
        Box::pin(async move {
            let request =
                user_mutual_counts_get_input(endpoint.to_string(), user_id.to_string())?.1;
            let payload = self.payload(request, "mutual friends").await?;
            parse_mutual_friend_count(&payload)
        })
    }

    fn group_count<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
    ) -> UserDialogTabCountsFuture<'a, usize> {
        Box::pin(async move {
            let request = user_groups_get_input(endpoint.to_string(), user_id.to_string())?.1;
            let payload = self.payload(request, "groups").await?;
            Ok(parse_count_page(&payload)?.selected_count)
        })
    }

    fn worlds_page<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
        n: i32,
        offset: i32,
        release_status: AvatarReleaseStatus,
    ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage> {
        Box::pin(async move {
            let request = world_list_by_user_get_input(
                endpoint.to_string(),
                user_id.to_string(),
                n,
                offset,
                WorldSearchSort::Updated,
                QueryOrder::Descending,
                release_status_filter(release_status),
            )?
            .1;
            let payload = self.payload(request, "worlds").await?;
            parse_count_page(&payload)
        })
    }

    fn favorite_worlds_page<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
        group_name: &'a str,
        n: i32,
        offset: i32,
    ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage> {
        Box::pin(async move {
            let request = favorite_worlds_get_input(
                endpoint.to_string(),
                n,
                offset,
                user_id.to_string(),
                user_id.to_string(),
                group_name.to_string(),
            );
            let payload = self.payload(request, "favorite worlds").await?;
            parse_count_page(&payload)
        })
    }

    fn favorite_groups_page<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
        n: i32,
        offset: i32,
    ) -> UserDialogTabCountsFuture<'a, UserDialogFavoriteGroupPage> {
        Box::pin(async move {
            let request =
                favorite_groups_get_input(endpoint.to_string(), n, offset, user_id.to_string());
            let payload = self.payload(request, "favorite groups").await?;
            parse_favorite_group_page(&payload)
        })
    }

    fn my_avatars_page<'a>(
        &'a self,
        endpoint: &'a str,
        n: i32,
        offset: i32,
        release_status: AvatarReleaseStatus,
    ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage> {
        Box::pin(async move {
            let request = avatar_list_by_user_get_input(AvatarListByUserGetInput {
                endpoint: endpoint.to_string(),
                user_id: String::new(),
                user: "me".into(),
                n,
                offset,
                sort: AvatarListSort::Updated,
                order: QueryOrder::Descending,
                release_status: ReleaseStatusFilter::All,
            })?
            .1;
            let payload = self.payload(request, "my avatars").await?;
            parse_my_avatar_page(&payload, release_status)
        })
    }
}

fn validate_vrchat_payload(status: i32, payload: &str, source: &str) -> Result<()> {
    if status >= 400 || payload.trim_start().starts_with('{') {
        let parsed = VrchatJsonResponse::parse(status, payload);
        if parsed.is_failure() {
            return Err(Error::Custom(format!(
                "User dialog {source} count request failed: {}",
                parsed.error_message_or("VRChat API request failed")
            )));
        }
    }
    Ok(())
}

fn parse_mutual_friend_count(payload: &str) -> Result<usize> {
    let value = serde_json::from_str::<Value>(payload)?;
    value
        .get("friends")
        .and_then(Value::as_u64)
        .and_then(|count| usize::try_from(count).ok())
        .ok_or_else(|| Error::Custom("Mutual friend count response is invalid.".into()))
}

fn parse_count_page(payload: &str) -> Result<UserDialogCountPage> {
    let row_count = json_array_len(payload)?;
    Ok(UserDialogCountPage {
        row_count,
        selected_count: row_count,
    })
}

fn json_array_len(payload: &str) -> Result<usize> {
    struct ArrayLenVisitor;

    impl<'de> Visitor<'de> for ArrayLenVisitor {
        type Value = usize;

        fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            formatter.write_str("a JSON array")
        }

        fn visit_seq<A>(self, mut sequence: A) -> std::result::Result<Self::Value, A::Error>
        where
            A: SeqAccess<'de>,
        {
            let mut count = 0;
            while sequence.next_element::<IgnoredAny>()?.is_some() {
                count += 1;
            }
            Ok(count)
        }
    }

    let mut deserializer = serde_json::Deserializer::from_str(payload);
    Ok(deserializer.deserialize_seq(ArrayLenVisitor)?)
}

#[derive(Deserialize)]
struct ActingFavoriteGroupRow {
    #[serde(default)]
    name: Value,
    #[serde(default, rename = "type")]
    kind: Value,
}

fn parse_favorite_group_page(payload: &str) -> Result<UserDialogFavoriteGroupPage> {
    let rows = serde_json::from_str::<Vec<ActingFavoriteGroupRow>>(payload)?;
    let row_count = rows.len();
    let world_group_names = rows
        .into_iter()
        .filter(|row| row.kind.as_str() == Some("world"))
        .filter_map(|row| {
            row.name
                .as_str()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_string)
        })
        .collect();
    Ok(UserDialogFavoriteGroupPage {
        row_count,
        world_group_names,
    })
}

#[derive(Deserialize)]
struct ActingMyAvatarRow {
    #[serde(default, rename = "releaseStatus")]
    release_status: Value,
}

fn parse_my_avatar_page(
    payload: &str,
    release_status: AvatarReleaseStatus,
) -> Result<UserDialogCountPage> {
    let rows = serde_json::from_str::<Vec<ActingMyAvatarRow>>(payload)?;
    let row_count = rows.len();
    let selected_count = if release_status == AvatarReleaseStatus::All {
        row_count
    } else {
        rows.iter()
            .filter(|row| row.release_status.as_str() == Some(release_status.as_str()))
            .count()
    };
    Ok(UserDialogCountPage {
        row_count,
        selected_count,
    })
}

fn release_status_filter(status: AvatarReleaseStatus) -> ReleaseStatusFilter {
    match status {
        AvatarReleaseStatus::All => ReleaseStatusFilter::All,
        AvatarReleaseStatus::Hidden => ReleaseStatusFilter::Hidden,
        AvatarReleaseStatus::Private => ReleaseStatusFilter::Private,
        AvatarReleaseStatus::Public => ReleaseStatusFilter::Public,
    }
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UserDialogTabCountsInput {
    pub user_id: String,
    #[serde(default = "default_avatar_release_status")]
    pub avatar_release_status: AvatarReleaseStatus,
    #[serde(default)]
    pub include_mutual_friends: bool,
    #[serde(default)]
    pub force: bool,
}

fn default_avatar_release_status() -> AvatarReleaseStatus {
    AvatarReleaseStatus::All
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UserDialogTabCountsOutput {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mutual_friends: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub groups: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worlds: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub favorite_worlds: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatars: Option<u32>,
}

impl UserDialogTabCountsOutput {
    fn is_complete(&self, include_mutual_friends: bool, include_avatars: bool) -> bool {
        (!include_mutual_friends || self.mutual_friends.is_some())
            && self.groups.is_some()
            && self.worlds.is_some()
            && self.favorite_worlds.is_some()
            && (!include_avatars || self.avatars.is_some())
    }
}

fn counts_from_results(
    mutual_friends: Option<Result<usize>>,
    groups: Result<usize>,
    worlds: Result<usize>,
    favorite_worlds: Result<usize>,
    avatars: Option<Result<usize>>,
) -> UserDialogTabCountsOutput {
    UserDialogTabCountsOutput {
        mutual_friends: mutual_friends.and_then(|result| resolved_count("mutual friends", result)),
        groups: resolved_count("groups", groups),
        worlds: resolved_count("worlds", worlds),
        favorite_worlds: resolved_count("favorite worlds", favorite_worlds),
        avatars: avatars.and_then(|result| resolved_count("avatars", result)),
    }
}

fn resolved_count(source: &str, result: Result<usize>) -> Option<u32> {
    match result {
        Ok(count) => Some(crate::wire_count(count)),
        Err(error) => {
            tracing::debug!(%error, source, "user dialog tab count source failed");
            None
        }
    }
}

async fn count_pages_bounded<F, Fut>(
    page_size: usize,
    max_offset: i32,
    fetch_page: F,
) -> Result<usize>
where
    F: FnMut(i32) -> Fut,
    Fut: Future<Output = Result<UserDialogCountPage>>,
{
    let mut fetch_page = fetch_page;
    let mut count = 0;
    let mut offset = 0;
    loop {
        let page = fetch_page(offset).await?;
        count += page.selected_count;
        if page.row_count < page_size || offset >= max_offset {
            return Ok(count);
        }
        offset += page_size as i32;
    }
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use super::*;

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct WorldPageCall {
        endpoint: String,
        user_id: String,
        n: i32,
        offset: i32,
        release_status: AvatarReleaseStatus,
    }

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct FavoriteWorldPageCall {
        endpoint: String,
        user_id: String,
        group_name: String,
        n: i32,
        offset: i32,
    }

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct MyAvatarPageCall {
        endpoint: String,
        n: i32,
        offset: i32,
        release_status: AvatarReleaseStatus,
    }

    #[derive(Default)]
    struct RecordingUserDialogTabCountsSource {
        world_calls: Mutex<Vec<WorldPageCall>>,
        favorite_world_calls: Mutex<Vec<FavoriteWorldPageCall>>,
        my_avatar_calls: Mutex<Vec<MyAvatarPageCall>>,
    }

    impl UserDialogTabCountsSource for RecordingUserDialogTabCountsSource {
        fn mutual_friend_count<'a>(
            &'a self,
            _endpoint: &'a str,
            _user_id: &'a str,
        ) -> UserDialogTabCountsFuture<'a, usize> {
            Box::pin(async { Ok(7) })
        }

        fn group_count<'a>(
            &'a self,
            _endpoint: &'a str,
            _user_id: &'a str,
        ) -> UserDialogTabCountsFuture<'a, usize> {
            Box::pin(async { Ok(2) })
        }

        fn worlds_page<'a>(
            &'a self,
            endpoint: &'a str,
            user_id: &'a str,
            n: i32,
            offset: i32,
            release_status: AvatarReleaseStatus,
        ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage> {
            Box::pin(async move {
                self.world_calls.lock().unwrap().push(WorldPageCall {
                    endpoint: endpoint.to_string(),
                    user_id: user_id.to_string(),
                    n,
                    offset,
                    release_status,
                });
                Ok(if offset == 0 {
                    UserDialogCountPage {
                        row_count: WORLD_PAGE_SIZE,
                        selected_count: WORLD_PAGE_SIZE,
                    }
                } else {
                    UserDialogCountPage {
                        row_count: 1,
                        selected_count: 1,
                    }
                })
            })
        }

        fn favorite_worlds_page<'a>(
            &'a self,
            endpoint: &'a str,
            user_id: &'a str,
            group_name: &'a str,
            n: i32,
            offset: i32,
        ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage> {
            Box::pin(async move {
                self.favorite_world_calls
                    .lock()
                    .unwrap()
                    .push(FavoriteWorldPageCall {
                        endpoint: endpoint.to_string(),
                        user_id: user_id.to_string(),
                        group_name: group_name.to_string(),
                        n,
                        offset,
                    });
                let selected_count = if group_name == "worlds-a" { 3 } else { 4 };
                Ok(UserDialogCountPage {
                    row_count: selected_count,
                    selected_count,
                })
            })
        }

        fn favorite_groups_page<'a>(
            &'a self,
            _endpoint: &'a str,
            _user_id: &'a str,
            _n: i32,
            _offset: i32,
        ) -> UserDialogTabCountsFuture<'a, UserDialogFavoriteGroupPage> {
            Box::pin(async {
                Ok(UserDialogFavoriteGroupPage {
                    row_count: 2,
                    world_group_names: vec!["worlds-a".into(), "worlds-b".into()],
                })
            })
        }

        fn my_avatars_page<'a>(
            &'a self,
            endpoint: &'a str,
            n: i32,
            offset: i32,
            release_status: AvatarReleaseStatus,
        ) -> UserDialogTabCountsFuture<'a, UserDialogCountPage> {
            Box::pin(async move {
                self.my_avatar_calls.lock().unwrap().push(MyAvatarPageCall {
                    endpoint: endpoint.to_string(),
                    n,
                    offset,
                    release_status,
                });
                Ok(UserDialogCountPage {
                    row_count: 1,
                    selected_count: 1,
                })
            })
        }
    }

    #[tokio::test]
    async fn other_user_tab_counts_leave_avatars_unknown_and_stay_cached() {
        let source = Arc::new(RecordingUserDialogTabCountsSource::default());
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.example.test/api/1/");
        let runtime = UserDialogTabCountsRuntime::new();
        let load = || {
            get_user_dialog_tab_counts(
                &runtime,
                UserDialogTabCountsDeps::new(source.clone(), auth_scope.clone()),
                UserDialogTabCountsInput {
                    user_id: " usr_target ".into(),
                    avatar_release_status: AvatarReleaseStatus::Private,
                    include_mutual_friends: true,
                    force: false,
                },
                None,
            )
        };

        let counts = load().await.unwrap();
        assert_eq!(load().await.unwrap(), counts);

        assert_eq!(
            counts,
            UserDialogTabCountsOutput {
                mutual_friends: Some(7),
                groups: Some(2),
                worlds: Some(101),
                favorite_worlds: Some(7),
                avatars: None,
            }
        );
        assert_eq!(
            source.world_calls.lock().unwrap().as_slice(),
            [
                WorldPageCall {
                    endpoint: "https://api.example.test/api/1".into(),
                    user_id: "usr_target".into(),
                    n: WORLD_PAGE_SIZE as i32,
                    offset: 0,
                    release_status: AvatarReleaseStatus::Public,
                },
                WorldPageCall {
                    endpoint: "https://api.example.test/api/1".into(),
                    user_id: "usr_target".into(),
                    n: WORLD_PAGE_SIZE as i32,
                    offset: WORLD_PAGE_SIZE as i32,
                    release_status: AvatarReleaseStatus::Public,
                },
            ]
        );
        let favorite_world_calls = source.favorite_world_calls.lock().unwrap();
        assert_eq!(favorite_world_calls.len(), 2);
        assert!(favorite_world_calls
            .iter()
            .any(|call| call.group_name == "worlds-a"));
        assert!(favorite_world_calls
            .iter()
            .any(|call| call.group_name == "worlds-b"));
        assert!(source.my_avatar_calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn current_user_avatar_count_keeps_release_filter() {
        let source = Arc::new(RecordingUserDialogTabCountsSource::default());
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_current", "https://api.example.test/api/1/");

        let counts = get_user_dialog_tab_counts(
            &UserDialogTabCountsRuntime::new(),
            UserDialogTabCountsDeps::new(source.clone(), auth_scope),
            UserDialogTabCountsInput {
                user_id: "usr_current".into(),
                avatar_release_status: AvatarReleaseStatus::Private,
                include_mutual_friends: false,
                force: false,
            },
            None,
        )
        .await
        .unwrap();

        assert_eq!(
            counts,
            UserDialogTabCountsOutput {
                mutual_friends: None,
                groups: Some(2),
                worlds: Some(101),
                favorite_worlds: Some(7),
                avatars: Some(1),
            }
        );
        assert_eq!(
            source.my_avatar_calls.lock().unwrap().as_slice(),
            [MyAvatarPageCall {
                endpoint: "https://api.example.test/api/1".into(),
                n: MY_AVATAR_PAGE_SIZE as i32,
                offset: 0,
                release_status: AvatarReleaseStatus::Private,
            }]
        );
        assert!(source
            .world_calls
            .lock()
            .unwrap()
            .iter()
            .all(|call| call.release_status == AvatarReleaseStatus::All));
    }

    #[test]
    fn keeps_successful_counts_when_one_source_fails() {
        let counts = counts_from_results(
            Some(Ok(7)),
            Ok(12),
            Err(Error::Custom("worlds failed".into())),
            Ok(34),
            Some(Ok(56)),
        );

        assert_eq!(
            counts,
            UserDialogTabCountsOutput {
                mutual_friends: Some(7),
                groups: Some(12),
                worlds: None,
                favorite_worlds: Some(34),
                avatars: Some(56),
            }
        );
    }

    #[test]
    fn tab_counts_input_uses_the_release_status_enum() {
        let default_input = serde_json::from_value::<UserDialogTabCountsInput>(
            serde_json::json!({ "userId": "usr_target" }),
        )
        .unwrap();
        assert_eq!(
            default_input.avatar_release_status,
            AvatarReleaseStatus::All
        );

        let public_input = serde_json::from_value::<UserDialogTabCountsInput>(serde_json::json!({
            "userId": "usr_target",
            "avatarReleaseStatus": "public"
        }))
        .unwrap();
        assert_eq!(
            public_input.avatar_release_status,
            AvatarReleaseStatus::Public
        );

        assert!(
            serde_json::from_value::<UserDialogTabCountsInput>(serde_json::json!({
                "userId": "usr_target",
                "avatarReleaseStatus": "invalid"
            }))
            .is_err()
        );
    }

    #[tokio::test]
    async fn page_counter_stops_on_a_short_page_and_uses_monotonic_offsets() {
        let payloads = Arc::new(Mutex::new(VecDeque::from([
            Ok(UserDialogCountPage {
                row_count: 2,
                selected_count: 2,
            }),
            Ok(UserDialogCountPage {
                row_count: 1,
                selected_count: 1,
            }),
        ])));
        let offsets = Arc::new(Mutex::new(Vec::new()));

        let count = count_pages_bounded(2, 100, {
            let payloads = Arc::clone(&payloads);
            let offsets = Arc::clone(&offsets);
            move |offset| {
                offsets.lock().unwrap().push(offset);
                let payload = payloads.lock().unwrap().pop_front().unwrap();
                std::future::ready(payload)
            }
        })
        .await
        .unwrap();

        assert_eq!(count, 3);
        assert_eq!(*offsets.lock().unwrap(), vec![0, 2]);
    }

    #[tokio::test]
    async fn bounded_page_counter_includes_the_page_at_the_maximum_offset() {
        let offsets = Arc::new(Mutex::new(Vec::new()));

        let count = count_pages_bounded(2, 4, {
            let offsets = Arc::clone(&offsets);
            move |offset| {
                offsets.lock().unwrap().push(offset);
                std::future::ready(Ok(UserDialogCountPage {
                    row_count: 2,
                    selected_count: 2,
                }))
            }
        })
        .await
        .unwrap();

        assert_eq!(count, 6);
        assert_eq!(*offsets.lock().unwrap(), vec![0, 2, 4]);
    }

    #[tokio::test]
    async fn runtime_reuses_complete_counts_until_force_refresh() {
        let runtime = UserDialogTabCountsRuntime::new();
        let key = UserDialogTabCountsCacheKey {
            auth_generation: 7,
            current_user_id: "usr_self".into(),
            acting_user_id: None,
            endpoint: "https://api.example.test".into(),
            target_user_id: "usr_target".into(),
            avatar_release_status: "public".into(),
            include_mutual_friends: true,
        };
        let calls = Arc::new(AtomicUsize::new(0));
        let expected = UserDialogTabCountsOutput {
            mutual_friends: Some(5),
            groups: Some(1),
            worlds: Some(2),
            favorite_worlds: Some(3),
            avatars: Some(4),
        };

        for force in [false, false, true] {
            let calls = Arc::clone(&calls);
            let loaded_counts = expected.clone();
            assert_eq!(
                runtime
                    .resolve(key.clone(), force, true, true, move || async move {
                        calls.fetch_add(1, Ordering::SeqCst);
                        Ok(loaded_counts)
                    })
                    .await
                    .unwrap(),
                expected
            );
        }

        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct ActingRequestCall {
        owner: String,
        path: String,
    }

    /// 记录动作账号请求并按 owner 返回不同计数（验证缓存不与主会话/其他账号串味）。
    #[derive(Default)]
    struct RecordingActingClient {
        requests: Mutex<Vec<ActingRequestCall>>,
        credentials_expired: AtomicBool,
    }

    impl RecordingActingClient {
        fn set_credentials_expired(&self, expired: bool) {
            self.credentials_expired.store(expired, Ordering::SeqCst);
        }
    }

    /// 按 owner + path 生成最小分页载荷（每页都短于一页上限，只拉一页）。
    fn acting_payload(owner: &str, path: &str) -> String {
        if path.contains("mutuals") {
            let friends = if owner == "usr_other" { 5 } else { 9 };
            serde_json::json!({ "friends": friends }).to_string()
        } else if path == "worlds/favorites" {
            serde_json::json!([{ "id": "wrld_fav" }]).to_string()
        } else if path == "worlds" {
            serde_json::json!([{ "id": "wrld_owned" }]).to_string()
        } else if path == "favorite/groups" {
            serde_json::json!([]).to_string()
        } else if path.starts_with("users/") && path.ends_with("/groups") {
            serde_json::json!([{ "id": "grp_1" }, { "id": "grp_2" }]).to_string()
        } else if path == "avatars" {
            serde_json::json!([{ "id": "avtr_owned", "releaseStatus": "public" }]).to_string()
        } else {
            "{}".to_string()
        }
    }

    impl ActingAccountClient for RecordingActingClient {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a OwnerId,
            request: VrchatRequest,
            _scope: VrchatScope,
        ) -> crate::accounts::ActingAccountFuture<'a> {
            self.requests.lock().unwrap().push(ActingRequestCall {
                owner: acting_user_id.as_str().to_string(),
                path: request.path.clone().unwrap_or_default(),
            });
            Box::pin(async move {
                if self.credentials_expired.load(Ordering::SeqCst) {
                    return Err(Error::Custom(ACTING_ACCOUNT_CREDENTIALS_EXPIRED.into()));
                }
                Ok(vrcx_0_contracts::vrchat_api::VrchatResponse {
                    status: 200,
                    data: acting_payload(
                        acting_user_id.as_str(),
                        request.path.as_deref().unwrap_or_default(),
                    ),
                })
            })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> Result<String> {
            Ok("https://api.example.test/api/1".into())
        }
    }

    fn acting_input(user_id: &str) -> UserDialogTabCountsInput {
        UserDialogTabCountsInput {
            user_id: user_id.into(),
            avatar_release_status: AvatarReleaseStatus::All,
            include_mutual_friends: true,
            force: false,
        }
    }

    #[tokio::test]
    async fn acting_counts_use_the_isolated_client_and_cache_per_acting_owner() {
        let main_source = Arc::new(RecordingUserDialogTabCountsSource::default());
        let acting = Arc::new(RecordingActingClient::default());
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.example.test/api/1/");
        let runtime = UserDialogTabCountsRuntime::new();
        let deps = || {
            UserDialogTabCountsDeps::new(main_source.clone(), auth_scope.clone())
                .with_acting(acting.clone())
        };
        let other = OwnerId::new("usr_other");
        let third = OwnerId::new("usr_third");

        let counts_other =
            get_user_dialog_tab_counts(&runtime, deps(), acting_input("usr_other"), Some(&other))
                .await
                .unwrap();
        assert_eq!(
            counts_other,
            UserDialogTabCountsOutput {
                mutual_friends: Some(5),
                groups: Some(2),
                worlds: Some(1),
                favorite_worlds: Some(0),
                avatars: Some(1),
            }
        );

        let counts_third =
            get_user_dialog_tab_counts(&runtime, deps(), acting_input("usr_third"), Some(&third))
                .await
                .unwrap();
        assert_eq!(
            counts_third,
            UserDialogTabCountsOutput {
                mutual_friends: Some(9),
                groups: Some(2),
                worlds: Some(1),
                favorite_worlds: Some(0),
                avatars: Some(1),
            }
        );

        // 同一动作账号重复取数命中自己的缓存（不会取到另一个账号的结果）。
        assert_eq!(
            get_user_dialog_tab_counts(&runtime, deps(), acting_input("usr_other"), Some(&other))
                .await
                .unwrap(),
            counts_other
        );

        // 同一个目标用户、不同动作账号：缓存键必须含动作账号，否则会互相污染。
        let from_other = get_user_dialog_tab_counts(
            &runtime,
            deps(),
            acting_input("usr_stranger"),
            Some(&other),
        )
        .await
        .unwrap();
        assert_eq!(
            from_other,
            UserDialogTabCountsOutput {
                mutual_friends: Some(5),
                groups: Some(2),
                worlds: Some(1),
                favorite_worlds: Some(0),
                avatars: None,
            }
        );
        let from_third = get_user_dialog_tab_counts(
            &runtime,
            deps(),
            acting_input("usr_stranger"),
            Some(&third),
        )
        .await
        .unwrap();
        assert_eq!(
            from_third,
            UserDialogTabCountsOutput {
                mutual_friends: Some(9),
                groups: Some(2),
                worlds: Some(1),
                favorite_worlds: Some(0),
                avatars: None,
            }
        );

        // 主会话数据源一次都没有被调用。
        assert!(main_source.world_calls.lock().unwrap().is_empty());
        assert!(main_source.my_avatar_calls.lock().unwrap().is_empty());
        let requests = acting.requests.lock().unwrap();
        // usr_other：自己资料卡 5 个请求 + 陌生人资料卡 4 个（不计 avatars）；
        // usr_third 同理。
        assert_eq!(
            requests
                .iter()
                .filter(|call| call.owner == "usr_other")
                .count(),
            9
        );
        assert_eq!(
            requests
                .iter()
                .filter(|call| call.owner == "usr_third")
                .count(),
            9
        );
    }

    #[tokio::test]
    async fn blank_or_session_acting_identity_keeps_the_main_session_path() {
        let main_source = Arc::new(RecordingUserDialogTabCountsSource::default());
        let acting = Arc::new(RecordingActingClient::default());
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.example.test/api/1/");
        let runtime = UserDialogTabCountsRuntime::new();

        for acting_user_id in [Some(OwnerId::new("")), Some(OwnerId::new("usr_self"))] {
            let counts = get_user_dialog_tab_counts(
                &runtime,
                UserDialogTabCountsDeps::new(main_source.clone(), auth_scope.clone())
                    .with_acting(acting.clone()),
                acting_input("usr_target"),
                acting_user_id.as_ref(),
            )
            .await
            .unwrap();
            assert_eq!(
                counts,
                UserDialogTabCountsOutput {
                    mutual_friends: Some(7),
                    groups: Some(2),
                    worlds: Some(101),
                    favorite_worlds: Some(7),
                    avatars: None,
                }
            );
        }
        assert!(acting.requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn acting_credentials_expired_surfaces_the_shared_message_without_caching() {
        let main_source = Arc::new(RecordingUserDialogTabCountsSource::default());
        let acting = Arc::new(RecordingActingClient::default());
        acting.set_credentials_expired(true);
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.example.test/api/1/");
        let runtime = UserDialogTabCountsRuntime::new();
        let other = OwnerId::new("usr_other");

        let error = get_user_dialog_tab_counts(
            &runtime,
            UserDialogTabCountsDeps::new(main_source.clone(), auth_scope.clone())
                .with_acting(acting.clone()),
            acting_input("usr_other"),
            Some(&other),
        )
        .await
        .unwrap_err();
        assert_eq!(error.to_string(), ACTING_ACCOUNT_CREDENTIALS_EXPIRED);

        // 凭据恢复后同一个缓存键会重新取数（错误结果不进入缓存）。
        acting.set_credentials_expired(false);
        assert_eq!(
            get_user_dialog_tab_counts(
                &runtime,
                UserDialogTabCountsDeps::new(main_source, auth_scope).with_acting(acting),
                acting_input("usr_other"),
                Some(&other),
            )
            .await
            .unwrap()
            .mutual_friends,
            Some(5)
        );
    }

    #[tokio::test]
    async fn acting_without_a_host_port_reports_a_clear_error() {
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.example.test/api/1/");
        let error = get_user_dialog_tab_counts(
            &UserDialogTabCountsRuntime::new(),
            UserDialogTabCountsDeps::new(
                Arc::new(RecordingUserDialogTabCountsSource::default()),
                auth_scope,
            ),
            acting_input("usr_other"),
            Some(&OwnerId::new("usr_other")),
        )
        .await
        .unwrap_err();
        assert_eq!(
            error.to_string(),
            "acting account client is unavailable on this host."
        );
    }
}
