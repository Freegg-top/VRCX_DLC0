use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::Value;
use tokio::time::sleep;
use vrcx_0_application_realtime::RealtimeHostRuntime;
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_core::json::RawJson;

use super::types::{
    MutualGraphFriendRefreshInput, MutualGraphFriendRefreshOutput, MutualGraphFriendRefreshStatus,
    MutualGraphMetaInput, MutualGraphRequestDeps, MutualGraphSnapshotEntryInput,
    MutualGraphSnapshotOutput, UserMutualFriendsListInput, UserMutualFriendsListOutput,
};
use crate::accounts::{acting_client_unavailable, ActingAccountClient};
use crate::remote::VrchatRequestPort;
use crate::scope_gate::ScopeGate;
use vrcx_0_application_core::{
    Error, RateLimitBackoff, RequestPacer, Result, RuntimeAuthScope, RuntimeAuthScopeSnapshot,
};
use vrcx_0_core::OwnerId;

const MUTUAL_GRAPH_GATE: ScopeGate = ScopeGate::new("Mutual graph");
const FRIEND_REFRESH_GATE: ScopeGate = ScopeGate::new("Mutual graph friend refresh");
const MUTUAL_FRIENDS_LIST_GATE: ScopeGate = ScopeGate::new("User mutual friends list");

#[cfg(test)]
mod tests;

const MUTUAL_GRAPH_PAGE_SIZE: i32 = 100;
pub(super) const MUTUAL_GRAPH_REQUEST_INTERVAL: Duration = Duration::from_millis(200);
const MUTUAL_GRAPH_BACKOFF: RateLimitBackoff = RateLimitBackoff::new(Duration::from_millis(500), 4);
const MUTUAL_GRAPH_MAX_PAGES: usize = 50;
const MUTUAL_GRAPH_EMPTY_USER_ID: &str = "usr_00000000-0000-0000-0000-000000000000";

pub(super) struct MutualGraphFetchContext<'a> {
    pub(super) target: MutualGraphRequestTarget<'a>,
    pub(super) endpoint: &'a str,
    pub(super) cancel_flag: &'a AtomicBool,
    pub(super) auth_scope: &'a RuntimeAuthScope,
    /// 主会话路径：监控 auth scope 代际；动作身份路径为 None（与主会话切换无关）。
    pub(super) expected_scope: Option<&'a RuntimeAuthScopeSnapshot>,
    pub(super) pacer: RequestPacer,
}

/// 抓取请求的执行目标：缺省走主会话端口；`actingUserId` 指向副号时走该账号
/// 的隔离客户端（独立 cookie jar，绝不触碰共享 cookie 存储）。
pub(super) enum MutualGraphRequestTarget<'a> {
    Main(&'a dyn VrchatRequestPort),
    Acting {
        client: &'a dyn ActingAccountClient,
        owner: &'a OwnerId,
    },
}

impl<'a> MutualGraphRequestTarget<'a> {
    pub(super) async fn send(
        &self,
        request: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<VrchatResponse> {
        match self {
            Self::Main(remote) => remote.send(request, scope).await,
            Self::Acting { client, owner } => client.send(owner, request, scope).await,
        }
    }
}

/// 抓取执行模式：主会话（活跃账号）或指定已保存账号（隔离客户端）。
#[derive(Clone)]
pub(super) enum MutualFetchMode {
    Main {
        expected_scope: RuntimeAuthScopeSnapshot,
    },
    Acting {
        owner_user_id: OwnerId,
    },
}

pub(super) fn context_should_cancel(context: &MutualGraphFetchContext<'_>) -> bool {
    if context.cancel_flag.load(Ordering::Acquire) {
        return true;
    }
    match context.expected_scope {
        // 隔离客户端与主会话无关：只看用户取消。
        None => false,
        Some(expected) => !context.auth_scope.snapshot().generation_matches(expected),
    }
}

pub(super) enum FriendFetchResult {
    MutualIds {
        mutual_ids: Vec<String>,
        total_count: usize,
    },
    OptedOut,
    Cancelled,
    Failed(String),
}

pub async fn refresh_mutual_graph_friend(
    deps: MutualGraphRequestDeps<'_>,
    input: MutualGraphFriendRefreshInput,
) -> Result<MutualGraphFriendRefreshOutput> {
    // 动作身份：ownerUserId 不是活跃账号时用该账号的隔离客户端抓取。
    let (owner_user_id, endpoint, mode) =
        resolve_fetch_plan(&input.owner_user_id, deps.auth_scope, deps.acting)?;
    let friend_id = normalize_id(&input.friend_id);
    if friend_id.is_empty() {
        return Err(Error::Custom(
            "Mutual graph friend refresh requires a friend id.".into(),
        ));
    }
    let cancel_flag = AtomicBool::new(false);
    let owner = OwnerId::new(owner_user_id.clone());
    let target = match (&mode, deps.acting) {
        (MutualFetchMode::Main { .. }, _) => MutualGraphRequestTarget::Main(deps.remote),
        (MutualFetchMode::Acting { .. }, Some(client)) => MutualGraphRequestTarget::Acting {
            client,
            owner: &owner,
        },
        (MutualFetchMode::Acting { .. }, None) => return Err(acting_client_unavailable()),
    };
    let expected_scope = match &mode {
        MutualFetchMode::Main { expected_scope } => Some(expected_scope),
        MutualFetchMode::Acting { .. } => None,
    };
    let mut context = MutualGraphFetchContext {
        target,
        endpoint: &endpoint,
        cancel_flag: &cancel_flag,
        auth_scope: deps.auth_scope,
        expected_scope,
        pacer: RequestPacer::new(MUTUAL_GRAPH_REQUEST_INTERVAL),
    };
    let (status, mutual_ids, total_count, opted_out) =
        match fetch_friend_mutuals(&mut context, &friend_id).await {
            FriendFetchResult::MutualIds {
                mutual_ids,
                total_count,
            } => (
                MutualGraphFriendRefreshStatus::Refreshed,
                Some(mutual_ids),
                Some(total_count),
                false,
            ),
            FriendFetchResult::OptedOut => {
                (MutualGraphFriendRefreshStatus::OptedOut, None, None, true)
            }
            FriendFetchResult::Cancelled => {
                return Err(FRIEND_REFRESH_GATE.scope_changed_error());
            }
            FriendFetchResult::Failed(error) => return Err(Error::Custom(error)),
        };
    // 主会话路径保持原有的 auth scope 校验；动作身份与主会话无关。
    if let MutualFetchMode::Main { expected_scope } = &mode {
        MUTUAL_GRAPH_GATE.ensure_matches(deps.auth_scope, expected_scope)?;
    }
    deps.store.friend_refresh_commit(
        owner_user_id,
        friend_id,
        mutual_ids,
        total_count,
        opted_out,
    )?;
    Ok(MutualGraphFriendRefreshOutput { status })
}

pub async fn get_user_mutual_friends_list(
    deps: MutualGraphRequestDeps<'_>,
    realtime: &RealtimeHostRuntime,
    input: UserMutualFriendsListInput,
    acting_user_id: Option<&OwnerId>,
) -> Result<UserMutualFriendsListOutput> {
    let user_id = normalize_id(&input.user_id);
    if user_id.is_empty() {
        return Err(Error::Custom(
            "User mutual friends list requires a user id.".into(),
        ));
    }
    // 动作身份：actingUserId 指向其他已保存账号时用该账号的隔离客户端
    // （允许非活跃账号），否则保持「必须活跃会话」的原语义。
    let active_scope = deps.auth_scope.snapshot();
    let acting = crate::accounts::resolve_acting(
        deps.acting,
        acting_user_id,
        &active_scope.current_user_id,
    )?;
    let (owner_user_id, endpoint, target, expected_scope) = match acting {
        Some(acting) => (
            OwnerId::new(acting.owner.as_str()),
            acting.endpoint()?,
            MutualGraphRequestTarget::Acting {
                client: acting.client,
                owner: acting.owner,
            },
            None,
        ),
        None => {
            let scope = MUTUAL_FRIENDS_LIST_GATE.require_active(deps.auth_scope)?;
            (
                OwnerId::new(scope.current_user_id.clone()),
                scope.endpoint.clone(),
                MutualGraphRequestTarget::Main(deps.remote),
                Some(scope),
            )
        }
    };
    let cancel_flag = AtomicBool::new(false);
    let mut context = MutualGraphFetchContext {
        target,
        endpoint: &endpoint,
        cancel_flag: &cancel_flag,
        auth_scope: deps.auth_scope,
        expected_scope: expected_scope.as_ref(),
        pacer: RequestPacer::new(MUTUAL_GRAPH_REQUEST_INTERVAL),
    };
    let result = fetch_mutual_friend_rows(&mut context, &user_id).await?;
    if let Some(scope) = &expected_scope {
        MUTUAL_GRAPH_GATE.ensure_matches(deps.auth_scope, scope)?;
    }

    // 回填只对主会话名册有意义；acting 账号的名册不在实时运行时里，
    // 无法确认目标是否为其好友，因此不写回该账号的 mutual graph。
    let backfills_graph = expected_scope.as_ref().is_some_and(|scope| {
        user_id != scope.current_user_id && realtime.is_current_friend(&user_id)
    });

    match result {
        MutualFriendRowsResult::OptedOut => {
            if backfills_graph {
                deps.store.friend_refresh_commit(
                    owner_user_id.to_string(),
                    user_id,
                    None,
                    None,
                    true,
                )?;
            }
            Err(Error::Custom(
                "VRChat mutual friends request is unavailable (403 or 404).".into(),
            ))
        }
        MutualFriendRowsResult::Rows { rows, complete } => {
            let persisted = complete && backfills_graph;
            if persisted {
                let total_count = rows.len();
                let mutual_ids =
                    normalize_friend_ids(rows.iter().filter_map(mutual_id_from_value).collect());
                deps.store.friend_refresh_commit(
                    owner_user_id.to_string(),
                    user_id,
                    Some(mutual_ids),
                    Some(total_count),
                    false,
                )?;
            }
            Ok(UserMutualFriendsListOutput {
                rows: rows.into_iter().map(RawJson::from).collect(),
                persisted,
            })
        }
    }
}

pub(super) async fn fetch_friend_mutuals(
    context: &mut MutualGraphFetchContext<'_>,
    friend_id: &str,
) -> FriendFetchResult {
    let mut collected = Vec::new();
    let mut seen = HashSet::new();
    let mut total_count = 0usize;
    let mut offset = 0;

    loop {
        if context_should_cancel(context) {
            return FriendFetchResult::Cancelled;
        }

        match fetch_mutual_page(context, friend_id, offset).await {
            PageFetchResult::Rows(rows) => {
                let page_len = rows.len();
                total_count += page_len;
                for row in rows {
                    if let Some(id) = mutual_id_from_value(&row) {
                        if seen.insert(id.clone()) {
                            collected.push(id);
                        }
                    }
                }
                if page_len < MUTUAL_GRAPH_PAGE_SIZE as usize {
                    return FriendFetchResult::MutualIds {
                        mutual_ids: collected,
                        total_count,
                    };
                }
                offset += page_len as i32;
                if offset / MUTUAL_GRAPH_PAGE_SIZE >= MUTUAL_GRAPH_MAX_PAGES as i32 {
                    return FriendFetchResult::MutualIds {
                        mutual_ids: collected,
                        total_count,
                    };
                }
            }
            PageFetchResult::OptedOut => return FriendFetchResult::OptedOut,
            PageFetchResult::Cancelled => return FriendFetchResult::Cancelled,
            PageFetchResult::Failed(error) => return FriendFetchResult::Failed(error),
        }
    }
}

enum PageFetchResult {
    Rows(Vec<Value>),
    OptedOut,
    Cancelled,
    Failed(String),
}

async fn fetch_mutual_page(
    context: &mut MutualGraphFetchContext<'_>,
    friend_id: &str,
    offset: i32,
) -> PageFetchResult {
    let mut attempt = 0u32;
    loop {
        if context_should_cancel(context) {
            return PageFetchResult::Cancelled;
        }

        context.pacer.acquire_slot().await;
        if context_should_cancel(context) {
            return PageFetchResult::Cancelled;
        }

        let request = match vrcx_0_vrchat_protocol::users::user_mutual_friends_get_input(
            context.endpoint.to_string(),
            friend_id.to_string(),
            MUTUAL_GRAPH_PAGE_SIZE,
            offset,
        ) {
            Ok((_, request)) => request,
            Err(error) => return PageFetchResult::Failed(error.to_string()),
        };
        let response = match context.target.send(request, VrchatScope::Vrchat).await {
            Ok(response) => response,
            Err(error) => {
                if attempt < MUTUAL_GRAPH_BACKOFF.max_retries() {
                    sleep(MUTUAL_GRAPH_BACKOFF.delay(attempt)).await;
                    attempt += 1;
                    continue;
                }
                return PageFetchResult::Failed(error.to_string());
            }
        };

        if response.status == 403 || response.status == 404 {
            return PageFetchResult::OptedOut;
        }

        if (200..=399).contains(&response.status) {
            let json = match serde_json::from_str::<Value>(&response.data) {
                Ok(value) => value,
                Err(error) => return PageFetchResult::Failed(error.to_string()),
            };
            if json.get("error").is_some() {
                return PageFetchResult::Failed(response.data);
            }
            let rows = json.as_array().cloned().unwrap_or_default();
            return PageFetchResult::Rows(rows);
        }

        if is_retryable_status(response.status) && attempt < MUTUAL_GRAPH_BACKOFF.max_retries() {
            sleep(MUTUAL_GRAPH_BACKOFF.delay(attempt)).await;
            attempt += 1;
            continue;
        }

        return PageFetchResult::Failed(format!(
            "VRChat mutual friends request for {friend_id} failed with HTTP {}.",
            response.status
        ));
    }
}

enum MutualFriendRowsResult {
    Rows { rows: Vec<Value>, complete: bool },
    OptedOut,
}

async fn fetch_mutual_friend_rows(
    context: &mut MutualGraphFetchContext<'_>,
    user_id: &str,
) -> Result<MutualFriendRowsResult> {
    let mut rows = Vec::new();
    for page in 0..MUTUAL_GRAPH_MAX_PAGES {
        let offset = (page as i32) * MUTUAL_GRAPH_PAGE_SIZE;
        match fetch_mutual_page(context, user_id, offset).await {
            PageFetchResult::Rows(next_rows) => {
                let page_len = next_rows.len();
                rows.extend(next_rows);
                if page_len < MUTUAL_GRAPH_PAGE_SIZE as usize {
                    return Ok(MutualFriendRowsResult::Rows {
                        rows,
                        complete: true,
                    });
                }
            }
            PageFetchResult::OptedOut => {
                return Ok(MutualFriendRowsResult::OptedOut);
            }
            PageFetchResult::Cancelled => {
                return Err(MUTUAL_FRIENDS_LIST_GATE.scope_changed_error());
            }
            PageFetchResult::Failed(error) => return Err(Error::Custom(error)),
        }
    }
    Ok(MutualFriendRowsResult::Rows {
        rows,
        complete: false,
    })
}

fn is_retryable_status(status: i32) -> bool {
    matches!(status, 408 | 409 | 425 | 429 | 500..=599)
}

fn mutual_id_from_value(value: &Value) -> Option<String> {
    let id = value
        .get("id")
        .and_then(Value::as_str)
        .map(normalize_id)
        .unwrap_or_default();
    if id.is_empty() || id == MUTUAL_GRAPH_EMPTY_USER_ID {
        None
    } else {
        Some(id)
    }
}

pub(super) fn normalize_friend_ids(values: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    values
        .into_iter()
        .map(|value| normalize_id(&value))
        .filter(|value| !value.is_empty() && value != MUTUAL_GRAPH_EMPTY_USER_ID)
        .filter(|value| seen.insert(value.clone()))
        .collect()
}

pub(super) fn normalize_id(value: &str) -> String {
    value.trim().to_string()
}

/// 解析抓取的执行目标。
///
/// - `ownerUserId` == 活跃会话账号 → 主会话（零回归）；
/// - 其他已保存账号 → 该账号的隔离客户端（`ActingAccountClient`）；
/// - 其他账号但宿主没有装配动作身份端口 → 保持原有错误文案。
pub(super) fn resolve_fetch_plan(
    owner_user_id: &OwnerId,
    auth_scope: &RuntimeAuthScope,
    acting: Option<&dyn ActingAccountClient>,
) -> Result<(String, String, MutualFetchMode)> {
    let owner_user_id = normalize_id(owner_user_id.as_str());
    if owner_user_id.is_empty() {
        return Err(Error::Custom(
            "MutualGraphFetchStart requires ownerUserId.".into(),
        ));
    }
    let expected_scope = auth_scope.snapshot();
    if expected_scope.active && expected_scope.current_user_id == owner_user_id {
        return Ok((
            expected_scope.current_user_id.clone(),
            expected_scope.endpoint.clone(),
            MutualFetchMode::Main { expected_scope },
        ));
    }
    let Some(client) = acting else {
        return Err(Error::Custom(
            "Mutual graph fetch requires the active authenticated user.".into(),
        ));
    };
    let owner = OwnerId::new(owner_user_id.clone());
    let endpoint = client.endpoint(&owner)?;
    Ok((
        owner_user_id,
        endpoint,
        MutualFetchMode::Acting {
            owner_user_id: owner,
        },
    ))
}

pub(super) fn fetch_should_cancel(
    cancel_flag: &AtomicBool,
    auth_scope: &RuntimeAuthScope,
    expected_scope: &RuntimeAuthScopeSnapshot,
) -> bool {
    cancel_flag.load(Ordering::Acquire) || !auth_scope.snapshot().generation_matches(expected_scope)
}

pub(super) fn preserve_failed_friend_cache(
    entries: &mut Vec<MutualGraphSnapshotEntryInput>,
    meta_entries: &mut Vec<MutualGraphMetaInput>,
    failed_friend_ids: &HashSet<String>,
    cached: MutualGraphSnapshotOutput,
) {
    let mut mutual_ids_by_friend: HashMap<String, Vec<String>> = HashMap::new();
    for link in cached.links {
        if failed_friend_ids.contains(&link.friend_id) {
            mutual_ids_by_friend
                .entry(link.friend_id)
                .or_default()
                .push(link.mutual_id);
        }
    }
    for friend_id in cached.friend_ids {
        if failed_friend_ids.contains(&friend_id) {
            entries.push(MutualGraphSnapshotEntryInput {
                mutual_ids: mutual_ids_by_friend.remove(&friend_id).unwrap_or_default(),
                friend_id,
            });
        }
    }
    for meta in cached.meta {
        if failed_friend_ids.contains(&meta.friend_id) {
            meta_entries.push(MutualGraphMetaInput {
                friend_id: meta.friend_id,
                last_fetched_at: meta.last_fetched_at,
                opted_out: meta.opted_out,
                total_count: meta.total_count.map(|count| count as usize),
            });
        }
    }
}
