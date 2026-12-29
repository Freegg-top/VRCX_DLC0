use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;

use vrcx_0_core::text::normalize_text;

use serde_json::{json, Map, Number, Value};
use std::sync::Arc;
use vrcx_0_contracts::vrchat_api::{
    VrchatJsonResponse, VrchatRequest, VrchatResponse, VrchatScope,
};
use vrcx_0_core::friends::FriendRecord;
use vrcx_0_core::json::{text_of, RawJson};
use vrcx_0_core::vrchat_endpoints::normalize_vrchat_api_endpoint;

use crate::realtime::{FriendBaselineSyncOutcome, RealtimeHostRuntime, RealtimeSessionContext};
use vrcx_0_application_core::RuntimeAuthScope;
use vrcx_0_application_core::WebClient;
use vrcx_0_application_core::{ConfigStore, Result};

use crate::social_baseline::types::{
    SocialFavoritesBaselineInput, SocialFavoritesBaselineOutput, SocialFavoritesBaselineRequest,
    SocialFriendRosterBaselineInput, SocialFriendRosterBaselineOutput,
};

const FAVORITES_PAGE_SIZE: i32 = 300;
const FAVORITE_GROUPS_PAGE_SIZE: i32 = 50;
const FRIEND_PAGE_SIZE: i32 = 50;

/// 以指定已保存账号执行 baseline 远端取数的发送器（多账号聚焦）。
///
/// 宿主用 `ActingAccountClient` 适配出这个闭包（独立 cookie jar，401/403
/// 由适配器统一返回「该账号凭据已过期，请重新登录」）。
pub type BaselineActingSend = Arc<
    dyn Fn(
            VrchatRequest,
            VrchatScope,
        ) -> Pin<Box<dyn Future<Output = Result<VrchatResponse>> + Send>>
        + Send
        + Sync,
>;

/// 一次「以副账号取数」的执行上下文（只保留发送器；目标账号写进请求的
/// `user_id`，端点写进 `endpoint`）。
pub(crate) struct ActingBaselineContext {
    pub(crate) send: BaselineActingSend,
}

#[derive(Clone)]
pub struct SocialBaselineDeps {
    pub(crate) store: Arc<dyn crate::RealtimeStore>,
    pub(crate) config: Arc<dyn ConfigStore>,
    pub(crate) remote_requests: Arc<dyn crate::RealtimeRemoteRequests>,
    pub(crate) web: Arc<WebClient>,
    pub auth_scope: RuntimeAuthScope,
}

impl SocialBaselineDeps {
    pub fn new(
        store: Arc<dyn crate::RealtimeStore>,
        config: Arc<dyn ConfigStore>,
        remote_requests: Arc<dyn crate::RealtimeRemoteRequests>,
        web: Arc<WebClient>,
        auth_scope: RuntimeAuthScope,
    ) -> Self {
        Self {
            store,
            config,
            remote_requests,
            web,
            auth_scope,
        }
    }
}

fn normalize_endpoint(endpoint: &str) -> String {
    normalize_vrchat_api_endpoint(Some(endpoint))
}

fn value_as_string(value: &Value) -> String {
    text_of(Some(value))
}

fn value_as_i64(value: Option<&Value>) -> i64 {
    value
        .and_then(Value::as_i64)
        .or_else(|| {
            value
                .map(value_as_string)
                .and_then(|value| value.parse::<i64>().ok())
        })
        .unwrap_or(0)
}

fn object_field<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value.as_object().and_then(|object| object.get(key))
}

fn object_field_string(value: &Value, keys: &[&str]) -> String {
    for key in keys {
        if let Some(value) = object_field(value, key) {
            return value_as_string(value);
        }
    }
    String::new()
}

fn object_field_normalized(value: &Value, keys: &[&str]) -> String {
    object_field_string(value, keys).trim().to_string()
}

fn string_array_field(value: &Value, key: &str) -> Vec<String> {
    object_field(value, key)
        .and_then(Value::as_array)
        .map(|values| {
            values
                .iter()
                .map(value_as_string)
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn unique_push(values: &mut Vec<String>, seen: &mut HashSet<String>, value: String) {
    if value.is_empty() || seen.contains(&value) {
        return;
    }
    seen.insert(value.clone());
    values.push(value);
}

fn extend_unique(values: &mut Vec<String>, seen: &mut HashSet<String>, next_values: Vec<String>) {
    for value in next_values {
        unique_push(values, seen, value);
    }
}

fn unique_values(values: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut output = Vec::new();
    extend_unique(&mut output, &mut seen, values);
    output
}

fn auth_scope_matches(deps: &SocialBaselineDeps, user_id: &str, endpoint: &str) -> bool {
    deps.auth_scope.matches(user_id, endpoint)
}

fn stale_favorites_output(user_id: String) -> SocialFavoritesBaselineOutput {
    SocialFavoritesBaselineOutput {
        user_id,
        stale: true,
        count: 0,
        snapshot: None,
    }
}

fn stale_friend_output(user_id: String, detail: String) -> SocialFriendRosterBaselineOutput {
    SocialFriendRosterBaselineOutput {
        user_id,
        stale: true,
        count: 0,
        detail,
        snapshot: None,
        friend_log_changed: false,
    }
}

mod favorites;
mod friends;
mod remote;

pub use favorites::{
    build_favorites_baseline, build_favorites_baseline_from_friend_ids,
    build_favorites_baseline_from_friend_records,
};
pub(crate) use friends::friend_baseline_from_raw;
#[cfg(test)]
pub(crate) use friends::friend_log_relationship_candidates;
pub use friends::FriendStatusVerdicts;
use friends::{apply_friend_roster_baseline_sync_outcome, build_friend_roster_baseline};
pub(crate) use friends::{
    persisted_friend_numbers, reconcile_friend_roster_records,
    verify_friend_log_relationship_changes, FriendRosterReconcileOutcome,
};
pub use friends::{
    preview_legacy_friend_number_restore, resolve_repair_owner, restore_legacy_friend_numbers,
    FriendNumberLegacyRestorePreview, FriendNumberLegacyRestoreResult,
};
pub(crate) use remote::{execute_vrchat_json_request, refetch_users_concurrent};
use remote::{fetch_friend_statuses_concurrent, fetch_paged_array};

pub struct SyncedFriendRosterBaseline {
    pub output: SocialFriendRosterBaselineOutput,
    pub friends_by_id: Option<HashMap<String, FriendRecord>>,
}

/// 给基线的每个好友附上库里已知的「当前这次在线会话起点」。
///
/// REST 好友行只说明「现在在线」，不带起点；不带上它，基线写进 realtime 后
/// `onlineSinceMs` 永远是 `null`。起点来自
/// [`crate::RealtimeStore::friend_online_since_ms`]：只有该好友最近一条
/// `{prefix}_feed_online_offline` 事件仍是 `Online` 时才出现，取那条事件的
/// `created_at`（确切起点，归约里 `online_since_lower_bound = false`）。
/// 查询失败 / 好友不在结果里（没有事件、最近一条是 Offline、时间戳解析不了）
/// 时保持 `None`：表示没有确切记录，基线归约 / 视图会把基线构建时刻作为
/// 下界起点并标记 `online_since_lower_bound = true`（不是冒充确切起点）。
fn attach_friend_online_since(
    store: &dyn crate::RealtimeStore,
    owner_user_id: &str,
    friends_by_id: &mut HashMap<String, vrcx_0_core::friends::FriendBaselineEntry>,
) {
    let owner = vrcx_0_core::OwnerId::new(owner_user_id.trim());
    let online_since = match store.friend_online_since_ms(&owner) {
        Ok(map) => map,
        Err(error) => {
            // 读失败按「起点未知」继续基线：名册本身仍然可用。
            tracing::warn!(
                user_id = owner.as_str(),
                error = %error,
                "realtime friend online-since baseline read failed"
            );
            return;
        }
    };
    for (user_id, entry) in friends_by_id.iter_mut() {
        entry.presence.online_since_ms = online_since.get(user_id).copied();
    }
}

pub async fn build_synced_friend_roster_baseline(
    deps: SocialBaselineDeps,
    runtime: &Arc<RealtimeHostRuntime>,
    input: SocialFriendRosterBaselineInput,
) -> Result<SyncedFriendRosterBaseline> {
    let endpoint = input.endpoint.clone();
    let websocket = input.websocket.clone();
    let watermark = runtime.capture_friend_baseline_watermark()?;
    let baseline = build_friend_roster_baseline(deps.clone(), input).await?;
    let mut output = baseline.output;
    let Some(mut friends_by_id) = baseline.friends_by_id else {
        return Ok(SyncedFriendRosterBaseline {
            output,
            friends_by_id: None,
        });
    };
    attach_friend_online_since(deps.store.as_ref(), &output.user_id, &mut friends_by_id);
    let verdicts =
        verify_friend_log_relationship_changes(&deps, &endpoint, &output.user_id, &friends_by_id)
            .await;

    let outcome = runtime.sync_friend_snapshot_with_watermark(
        RealtimeSessionContext::new(output.user_id.clone(), endpoint, websocket),
        watermark,
        friends_by_id,
        verdicts,
    )?;
    let Some(friends_by_id) = apply_friend_roster_baseline_sync_outcome(&mut output, outcome)
    else {
        return Ok(SyncedFriendRosterBaseline {
            output,
            friends_by_id: None,
        });
    };
    Ok(SyncedFriendRosterBaseline {
        output,
        friends_by_id: Some(friends_by_id),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use vrcx_0_core::friends::{FriendBaselineEntry, FriendBaselinePresence, FriendRecord};

    fn baseline_entry(state: &str) -> FriendBaselineEntry {
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".into(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: state.into(),
                location: "wrld_a:1".into(),
                ..FriendBaselinePresence::default()
            },
        }
    }

    #[test]
    fn attach_friend_online_since_fills_only_known_online_sessions() {
        const DB_SINCE: i64 = 1_700_000_000_000;
        let store = crate::test_store::TestRealtimeStore::default();
        store.set_friend_online_since_ms("usr_self", "usr_friend", DB_SINCE);

        let mut friends_by_id = HashMap::from([
            ("usr_friend".to_string(), baseline_entry("online")),
            // 库里没有仍为 Online 的最近事件：没有确切起点，保持 None
            // （后续基线归约会把基线时刻作为下界起点）。
            ("usr_quiet".to_string(), baseline_entry("online")),
            ("usr_active".to_string(), baseline_entry("active")),
        ]);
        attach_friend_online_since(&store, " usr_self ", &mut friends_by_id);

        assert_eq!(
            friends_by_id["usr_friend"].presence.online_since_ms,
            Some(DB_SINCE)
        );
        assert_eq!(friends_by_id["usr_quiet"].presence.online_since_ms, None);
        assert_eq!(friends_by_id["usr_active"].presence.online_since_ms, None);
    }
}
