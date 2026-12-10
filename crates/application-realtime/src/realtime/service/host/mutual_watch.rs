use std::collections::{BTreeSet, HashSet};
use std::future::Future;
use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application_core::{RequestPacer, Result};
use vrcx_0_contracts::mutual_graph::WatchedUserMutualFriendsOutput;
use vrcx_0_contracts::vrchat_api::{VrchatResponse, VrchatScope};
use vrcx_0_core::friends::meaningful_display_name;
use vrcx_0_core::OwnerId;

use super::state::ActiveRealtimeContext;
use super::RealtimeHostRuntime;
use crate::mutual_watch::{
    mutual_friend_feed_entry, mutual_row_friend_id, mutual_watch_scope_key, MutualWatchSummary,
    MUTUAL_FETCH_MAX_PAGES, MUTUAL_FETCH_PAGE_SIZE, MUTUAL_FETCH_REQUEST_SPACING,
    MUTUAL_FETCH_RETRY,
};

impl RealtimeHostRuntime {
    /// 后台比对关注玩家与我的好友名册，产出「成为共同好友」动态事件
    /// （由 composition 的低频 tick 调用，VRCX_DLC 原版 mutualSyncCoordinator 语义）。
    ///
    /// 限流红线：mutual 端点是 429 重灾区——串行逐人（不并发）、每人间隔
    /// 1 秒（`RequestPacer`），命中 429 立即熔断本轮并对下一轮指数退避。
    /// 会话失配/账号切换时安静跳过，轮询中途换代则中止并丢弃未发布部分。
    pub async fn refresh_watched_user_mutuals(
        self: &Arc<Self>,
        owner_user_id: OwnerId,
        endpoint: String,
        watched_user_ids: Vec<String>,
    ) -> MutualWatchSummary {
        let mut summary = MutualWatchSummary::default();
        let watched_user_ids = normalize_watched_user_ids(watched_user_ids);
        if watched_user_ids.is_empty() {
            return summary;
        }
        let Some(active) = self
            .active_current_user_context()
            .filter(|active| active.session.user_id == owner_user_id.as_str().trim())
        else {
            summary.skipped = true;
            return summary;
        };
        if self
            .mutual_watch
            .is_rate_limited(chrono::Utc::now().timestamp_millis())
        {
            // 上一轮 429 的退避窗口未过：本轮整体静默跳过。
            summary.skipped = true;
            return summary;
        }
        self.mutual_watch.set_watched_users(&watched_user_ids);
        // 关注玩家的展示名来自实时档案缓存（与关注档案轮询共用 120s TTL 缓存，
        // 命中时不产生额外出网请求）。
        let profiles = self
            .get_users_via_cache(endpoint.clone(), watched_user_ids.clone())
            .await;
        let scope_key =
            mutual_watch_scope_key(&owner_user_id, &active.session.endpoint, active.generation);
        let friend_ids = self.friends.friend_user_ids_snapshot();
        if friend_ids.is_empty() {
            // 好友名册尚未同步（或本账号没有好友）：无法比对。空名册下
            // 比对会把基线种子成「零共同好友」，名册到位后会误产出事件洪泛。
            summary.skipped = true;
            return summary;
        }
        let pacer = RequestPacer::new(MUTUAL_FETCH_REQUEST_SPACING);
        for user_id in watched_user_ids {
            // 每人取数前重新校验会话代际：轮询可能跨越数分钟的网络往返。
            let Some(active) = self.current_mutual_context_for_generation(&active) else {
                summary.skipped = true;
                break;
            };
            // 已成为好友的玩家由实时 WS 事件负责，避免动态流双份。
            if self.friends.has_friend(active.generation, user_id.as_str()) {
                continue;
            }
            match self
                .fetch_watched_user_mutual_ids(&endpoint, &user_id, &pacer)
                .await
            {
                MutualFetchOutcome::RateLimited => {
                    // 熔断时刻重新取时间：长轮询（串行逐人+限速）下避免退避起点偏早。
                    self.mutual_watch
                        .trip_rate_limit(chrono::Utc::now().timestamp_millis());
                    summary.rate_limited = true;
                    // 熔断本轮：剩余关注玩家留给下一轮（指数退避后）。
                    break;
                }
                MutualFetchOutcome::OptedOut => {
                    summary.opted_out += 1;
                    // 403/404：目标隐藏 mutual 列表，基线保持不动。
                }
                MutualFetchOutcome::Failed(error) => {
                    summary.failed += 1;
                    tracing::debug!(user_id = %user_id, error, "watched user mutual fetch failed");
                }
                MutualFetchOutcome::MutualIds(mutual_ids) => {
                    summary.checked += 1;
                    let mutual_set = intersect_with_roster(&mutual_ids, &friend_ids);
                    summary.published += self
                        .apply_watched_user_mutuals(
                            &active,
                            &scope_key,
                            &user_id,
                            &mutual_set,
                            &profiles,
                        )
                        .await;
                }
            }
        }
        if !summary.rate_limited && summary.has_progress() {
            // 本轮有成功拉取且未触发限流：熔断退避清零。
            self.mutual_watch.reset_rate_limit();
        }
        summary
    }

    /// 把一次成功的 mutual 比对落成动态事件并提交基线。
    ///
    /// 事件经 `publish_friend_feed_entry_for` 发布：名册代际校验、落库
    /// （write_realtime_batch → _feed_mutual 表）、live cache 与前端推送
    /// 全部复用既有链路。发布失败（会话换代）时不提交基线，下一轮重比。
    async fn apply_watched_user_mutuals(
        self: &Arc<Self>,
        active: &ActiveRealtimeContext,
        scope_key: &str,
        user_id: &str,
        mutual_set: &BTreeSet<String>,
        profiles: &std::collections::HashMap<String, vrcx_0_core::json::RawJson>,
    ) -> usize {
        // 已成为好友的玩家由实时 WS 事件负责，避免动态流双份
        //（refresh 循环在取数前已挡一道，这里再防直接调用路径）。
        if self.friends.has_friend(active.generation, user_id) {
            return 0;
        }
        let created_at = chrono::Utc::now().to_rfc3339();
        let gained = self
            .mutual_watch
            .gained_mutuals(scope_key, user_id, mutual_set);
        if gained.is_empty() {
            self.mutual_watch
                .commit_mutuals(scope_key, user_id, mutual_set, &created_at);
            return 0;
        }
        let watched_display_name = watched_display_name(profiles, user_id);
        let mut published = 0usize;
        for friend_id in gained {
            let friend_display_name = self
                .friends
                .current_friend_record(friend_id.as_str())
                .map(|record| record.record.display_name)
                .filter(|name| !name.trim().is_empty())
                .unwrap_or_else(|| friend_id.as_str().into());
            let entry = mutual_friend_feed_entry(
                user_id,
                &watched_display_name,
                friend_id.as_str(),
                &friend_display_name,
                &created_at,
            );
            if !self.publish_friend_feed_entry_for(active, entry) {
                // 会话换代：已发布的事件有效，本轮到此为止且不提交基线。
                return published;
            }
            published += 1;
        }
        self.mutual_watch
            .commit_mutuals(scope_key, user_id, mutual_set, &created_at);
        published
    }

    /// 串行拉取单个关注玩家的 mutual 好友 id（分页翻页共用同一节流器）。
    async fn fetch_watched_user_mutual_ids(
        self: &Arc<Self>,
        endpoint: &str,
        user_id: &str,
        pacer: &RequestPacer,
    ) -> MutualFetchOutcome {
        let remote_requests = Arc::clone(&self.deps.remote_requests);
        let web = Arc::clone(&self.web);
        let endpoint = endpoint.to_string();
        let user_id = user_id.to_string();
        let log_user_id = user_id.clone();
        collect_mutual_friend_ids(log_user_id.as_str(), pacer, move |offset| {
            let request = remote_requests
                .user_mutual_friends(
                    endpoint.clone(),
                    user_id.clone(),
                    MUTUAL_FETCH_PAGE_SIZE,
                    offset,
                )
                .map(|(_, request)| request);
            let web = Arc::clone(&web);
            async move {
                let request = request?;
                web.execute_api(request, VrchatScope::Vrchat).await
            }
        })
        .await
    }

    /// 档案对话框「共同好友」页签的数据通路：无活跃会话时返回空集合。
    pub fn watched_user_mutual_friends_snapshot(
        &self,
        user_id: &str,
    ) -> WatchedUserMutualFriendsOutput {
        let user_id = user_id.trim();
        let mut output = WatchedUserMutualFriendsOutput {
            user_id: user_id.to_string(),
            ..WatchedUserMutualFriendsOutput::default()
        };
        let Some(active) = self.active_current_user_context() else {
            return output;
        };
        let owner_user_id = OwnerId::new(active.session.user_id.trim().to_string());
        let scope_key =
            mutual_watch_scope_key(&owner_user_id, &active.session.endpoint, active.generation);
        if let Some((mutual_friend_ids, refreshed_at)) = self
            .mutual_watch
            .mutual_friend_snapshot(&scope_key, user_id)
        {
            output.mutual_friend_ids = mutual_friend_ids;
            output.last_refreshed_at = refreshed_at;
        }
        output.watched_mutual_user_ids = self
            .mutual_watch
            .watched_mutual_users_of(&scope_key, user_id);
        output
    }

    /// 网络往返后重新取活跃上下文，并要求代际与轮询前一致。
    fn current_mutual_context_for_generation(
        &self,
        previous: &ActiveRealtimeContext,
    ) -> Option<ActiveRealtimeContext> {
        self.active_current_user_context()
            .filter(|active| active.generation == previous.generation)
    }
}

/// 单人 mutual 拉取的结局。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum MutualFetchOutcome {
    /// 成功：完整的 mutual 好友 id 列表（已按出现顺序去重）。
    MutualIds(Vec<String>),
    /// 403/404：目标隐藏 mutual 列表（不可视为空集合）。
    OptedOut,
    /// 429：触发限流，调用方熔断本轮。
    RateLimited,
    /// 其他失败。
    Failed(String),
}

/// 分页拉取并汇聚一个玩家的 mutual 好友 id（供 host 与测试共用）。
///
/// - 短页即完成；最多 `MUTUAL_FETCH_MAX_PAGES` 页后视为完成（有界）。
/// - 429 不做页内重试：直接上抛让调用方熔断本轮。
/// - 其余可重试状态（408/409/425/5xx）按 `MUTUAL_FETCH_RETRY` 节流重试。
pub(super) async fn collect_mutual_friend_ids<F, Fut>(
    user_id: &str,
    pacer: &RequestPacer,
    mut fetch_page: F,
) -> MutualFetchOutcome
where
    F: FnMut(i32) -> Fut,
    Fut: Future<Output = Result<VrchatResponse>>,
{
    let mut seen = HashSet::new();
    let mut collected = Vec::new();
    for page in 0..MUTUAL_FETCH_MAX_PAGES {
        let offset = (page as i32) * MUTUAL_FETCH_PAGE_SIZE;
        let response = MUTUAL_FETCH_RETRY
            .retry_paced(pacer, || fetch_page(offset), should_retry_response)
            .await;
        let response = match response {
            Ok(response) => response,
            Err(error) => return MutualFetchOutcome::Failed(error.to_string()),
        };
        if response.status == 429 {
            return MutualFetchOutcome::RateLimited;
        }
        if response.status == 403 || response.status == 404 {
            return MutualFetchOutcome::OptedOut;
        }
        if !(200..=399).contains(&response.status) {
            return MutualFetchOutcome::Failed(format!(
                "VRChat mutual friends request for {user_id} failed with HTTP {}.",
                response.status
            ));
        }
        let payload = match serde_json::from_str::<Value>(&response.data) {
            Ok(payload) => payload,
            Err(error) => return MutualFetchOutcome::Failed(error.to_string()),
        };
        if payload.get("error").is_some() {
            return MutualFetchOutcome::Failed(response.data);
        }
        let Some(rows) = payload.as_array() else {
            return MutualFetchOutcome::Failed(format!(
                "VRChat mutual friends request for {user_id} returned a non-list payload."
            ));
        };
        let page_len = rows.len();
        for row in rows {
            if let Some(friend_id) = mutual_row_friend_id(row) {
                if seen.insert(friend_id.clone()) {
                    collected.push(friend_id);
                }
            }
        }
        if page_len < MUTUAL_FETCH_PAGE_SIZE as usize {
            return MutualFetchOutcome::MutualIds(collected);
        }
    }
    MutualFetchOutcome::MutualIds(collected)
}

fn should_retry_response(outcome: &Result<VrchatResponse>) -> bool {
    match outcome {
        Err(_) => true,
        Ok(response) => matches!(response.status, 408 | 409 | 425 | 500..=599),
    }
}

/// mutual 端点结果 ∩ 我的好友名册 = 共同好友集合（按字典序）。
fn intersect_with_roster(mutual_ids: &[String], roster: &HashSet<String>) -> BTreeSet<String> {
    mutual_ids
        .iter()
        .filter(|friend_id| roster.contains(*friend_id))
        .cloned()
        .collect()
}

fn watched_display_name(
    profiles: &std::collections::HashMap<String, vrcx_0_core::json::RawJson>,
    user_id: &str,
) -> String {
    profiles
        .get(user_id)
        .and_then(|profile| {
            let value = profile.as_value();
            meaningful_display_name(
                value
                    .get("displayName")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
                value
                    .get("username")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
                user_id,
            )
        })
        .unwrap_or_else(|| user_id.to_string())
}

fn normalize_watched_user_ids(user_ids: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut normalized = user_ids
        .into_iter()
        .map(|user_id| user_id.trim().to_string())
        .filter(|user_id| !user_id.is_empty() && seen.insert(user_id.clone()))
        .collect::<Vec<_>>();
    normalized.sort();
    normalized
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use vrcx_0_application_core::{Error, RequestPacer};
    use vrcx_0_contracts::feed::{FeedFilter, FeedRowsQueryInput};
    use vrcx_0_contracts::vrchat_api::VrchatResponse;
    use vrcx_0_core::json::RawJson;
    use vrcx_0_core::OwnerId;

    use super::super::test_support::{
        feed_lookup_input, feed_rows_query, runtime_with_active_session, seed_friend_baseline,
        TestRealtimeHostRuntime,
    };
    use super::*;

    fn response(status: i32, data: &str) -> Result<VrchatResponse> {
        Ok(VrchatResponse {
            status,
            data: data.to_string(),
        })
    }

    fn mutual_page_json(ids: &[&str]) -> String {
        let rows: Vec<String> = ids
            .iter()
            .map(|id| {
                serde_json::json!({
                    "id": id,
                    "displayName": format!("Name of {id}"),
                })
                .to_string()
            })
            .collect();
        format!("[{}]", rows.join(","))
    }

    fn zero_pacer() -> RequestPacer {
        RequestPacer::new(std::time::Duration::ZERO)
    }

    #[tokio::test(start_paused = true)]
    async fn collects_ids_from_a_single_short_page() {
        let outcome =
            collect_mutual_friend_ids("usr_watched", &zero_pacer(), |offset| async move {
                assert_eq!(offset, 0);
                response(200, &mutual_page_json(&["usr_a", "usr_b", "usr_a"]))
            })
            .await;
        assert_eq!(
            outcome,
            MutualFetchOutcome::MutualIds(vec!["usr_a".into(), "usr_b".into()])
        );
    }

    #[tokio::test(start_paused = true)]
    async fn pages_until_a_short_page_and_dedupes_across_pages() {
        let calls = AtomicUsize::new(0);
        let outcome = collect_mutual_friend_ids("usr_watched", &zero_pacer(), |offset| {
            let calls = &calls;
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                match offset {
                    0 => response(
                        200,
                        &mutual_page_json(
                            &(0..MUTUAL_FETCH_PAGE_SIZE)
                                .map(|index| format!("usr_p{index}"))
                                .collect::<Vec<_>>()
                                .iter()
                                .map(String::as_str)
                                .chain(["usr_a"])
                                .collect::<Vec<_>>(),
                        ),
                    ),
                    _ => response(200, &mutual_page_json(&["usr_a", "usr_z"])),
                }
            }
        })
        .await;
        let MutualFetchOutcome::MutualIds(mutual_ids) = outcome else {
            panic!("expected MutualIds, got {outcome:?}");
        };
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        assert_eq!(mutual_ids.len(), MUTUAL_FETCH_PAGE_SIZE as usize + 2);
        assert_eq!(mutual_ids.last().unwrap(), "usr_z");
        // 重复的 usr_a 只保留一次。
        assert_eq!(
            mutual_ids.iter().filter(|id| *id == "usr_a").count(),
            1,
            "duplicate ids across pages should be deduped"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn rate_limit_responses_trip_without_any_in_round_retry() {
        let calls = AtomicUsize::new(0);
        let outcome = collect_mutual_friend_ids("usr_watched", &zero_pacer(), |_offset| {
            let calls = &calls;
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                response(429, "{\"error\":{\"message\":\"too many requests\"}}")
            }
        })
        .await;
        assert_eq!(outcome, MutualFetchOutcome::RateLimited);
        assert_eq!(
            calls.load(Ordering::SeqCst),
            1,
            "429 must not be retried in-round"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn opted_out_targets_report_403_and_404() {
        for status in [403, 404] {
            let outcome = collect_mutual_friend_ids(
                "usr_watched",
                &zero_pacer(),
                move |_offset| async move { response(status, "{}") },
            )
            .await;
            assert_eq!(outcome, MutualFetchOutcome::OptedOut);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn transient_server_errors_are_retried_with_pacing() {
        let attempts = AtomicUsize::new(0);
        let outcome = collect_mutual_friend_ids("usr_watched", &zero_pacer(), |_offset| {
            let attempts = &attempts;
            async move {
                if attempts.fetch_add(1, Ordering::SeqCst) < 2 {
                    response(500, "{}")
                } else {
                    response(200, &mutual_page_json(&["usr_a"]))
                }
            }
        })
        .await;
        assert_eq!(outcome, MutualFetchOutcome::MutualIds(vec!["usr_a".into()]));
        assert_eq!(attempts.load(Ordering::SeqCst), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn transport_errors_exhaust_retries_and_report_failure() {
        let attempts = AtomicUsize::new(0);
        let outcome = collect_mutual_friend_ids("usr_watched", &zero_pacer(), |_offset| {
            let attempts = &attempts;
            async move {
                attempts.fetch_add(1, Ordering::SeqCst);
                Err(Error::Custom("network down".into()))
            }
        })
        .await;
        let MutualFetchOutcome::Failed(error) = outcome else {
            panic!("expected Failed");
        };
        assert!(error.contains("network down"));
        assert_eq!(
            attempts.load(Ordering::SeqCst),
            MUTUAL_FETCH_RETRY.max_retries() as usize + 1
        );
    }

    #[tokio::test(start_paused = true)]
    async fn non_retryable_statuses_fail_without_retry() {
        let calls = AtomicUsize::new(0);
        let outcome = collect_mutual_friend_ids("usr_watched", &zero_pacer(), |_offset| {
            let calls = &calls;
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                response(401, "{}")
            }
        })
        .await;
        let MutualFetchOutcome::Failed(error) = outcome else {
            panic!("expected Failed");
        };
        assert!(error.contains("HTTP 401"));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn full_pages_stop_at_the_page_cap() {
        let calls = AtomicUsize::new(0);
        let outcome = collect_mutual_friend_ids("usr_watched", &zero_pacer(), |offset| {
            let calls = &calls;
            async move {
                assert_eq!(offset as usize % MUTUAL_FETCH_PAGE_SIZE as usize, 0);
                calls.fetch_add(1, Ordering::SeqCst);
                let ids: Vec<String> = (0..MUTUAL_FETCH_PAGE_SIZE)
                    .map(|index| format!("usr_{}_{}", offset, index))
                    .collect();
                let id_refs: Vec<&str> = ids.iter().map(String::as_str).collect();
                response(200, &mutual_page_json(&id_refs))
            }
        })
        .await;
        let MutualFetchOutcome::MutualIds(mutual_ids) = outcome else {
            panic!("expected MutualIds");
        };
        assert_eq!(calls.load(Ordering::SeqCst), MUTUAL_FETCH_MAX_PAGES);
        assert_eq!(
            mutual_ids.len(),
            MUTUAL_FETCH_MAX_PAGES * MUTUAL_FETCH_PAGE_SIZE as usize
        );
    }

    fn watched_profiles() -> HashMap<String, RawJson> {
        [(
            "usr_watched".to_string(),
            RawJson::from(serde_json::json!({
                "id": "usr_watched",
                "displayName": "Watched",
                "username": "watched_handle",
            })),
        )]
        .into_iter()
        .collect()
    }

    fn scope_for(runtime: &TestRealtimeHostRuntime) -> (ActiveRealtimeContext, String) {
        let active = runtime
            .runtime()
            .active_current_user_context()
            .expect("test runtime has an active session");
        let scope_key = mutual_watch_scope_key(
            &OwnerId::new("usr_self"),
            &active.session.endpoint,
            active.generation,
        );
        (active, scope_key)
    }

    async fn apply(runtime: &TestRealtimeHostRuntime, mutual_ids: &[&str]) -> usize {
        let (active, scope_key) = scope_for(runtime);
        let roster: HashSet<String> = ["usr_friend".to_string()].into_iter().collect();
        let mutual_set = intersect_with_roster(
            &mutual_ids
                .iter()
                .map(|id| id.to_string())
                .collect::<Vec<_>>(),
            &roster,
        );
        runtime
            .runtime()
            .apply_watched_user_mutuals(
                &active,
                &scope_key,
                "usr_watched",
                &mutual_set,
                &watched_profiles(),
            )
            .await
    }

    #[tokio::test]
    async fn publishes_new_mutuals_into_the_feed_pipeline() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("mutual-watch")?;
        seed_friend_baseline(&runtime, &active_session);
        runtime.runtime().deps.event_bus.take_events_for_test();

        // 首轮种子：不产出。mutual 结果里的非好友（usr_stranger）被名册交集过滤。
        assert_eq!(apply(&runtime, &["usr_friend", "usr_stranger"]).await, 0);
        assert!(persisted_mutual_rows(&runtime, &active_session.user_id).is_empty());

        // 第二轮同样集合：仍然不产出（去重）。
        assert_eq!(apply(&runtime, &["usr_friend", "usr_stranger"]).await, 0);

        // 名册交集保证基线只含我的好友。
        let (active, scope_key) = scope_for(&runtime);
        let snapshot = runtime
            .runtime()
            .watched_user_mutual_friends_snapshot("usr_watched");
        assert_eq!(snapshot.user_id, "usr_watched");
        assert_eq!(snapshot.mutual_friend_ids, vec!["usr_friend".to_string()]);
        assert!(!snapshot.last_refreshed_at.is_empty());
        // 反向可见：好友档案的共同好友页签能查到该关注玩家。
        let friend_snapshot = runtime
            .runtime()
            .watched_user_mutual_friends_snapshot("usr_friend");
        assert_eq!(
            friend_snapshot.watched_mutual_user_ids,
            vec!["usr_watched".to_string()]
        );
        let _ = (active, scope_key);

        Ok(())
    }

    #[tokio::test]
    async fn newly_gained_mutuals_persist_with_both_names() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("mutual-watch-feed")?;
        seed_friend_baseline(&runtime, &active_session);
        runtime.runtime().deps.event_bus.take_events_for_test();

        // 种子一轮（usr_friend 已是共同好友），随后另一个好友出现。
        assert_eq!(apply(&runtime, &["usr_friend"]).await, 0);
        let runtime_handle = Arc::clone(runtime.runtime());
        let (active, scope_key) = scope_for(&runtime);
        // 扩充名册：直接给 friends runtime 种一个新好友。
        runtime_handle.friends.set_baseline(
            vrcx_0_core::friends::FriendRosterBaseline {
                current_user_id: active.session.user_id.clone(),
                endpoint: active.session.endpoint.clone(),
                websocket: active.session.websocket.clone(),
                friends_by_id: [
                    (
                        "usr_friend".to_string(),
                        friend_entry("usr_friend", "Friend"),
                    ),
                    (
                        "usr_other".to_string(),
                        friend_entry("usr_other", "Other Friend"),
                    ),
                ]
                .into_iter()
                .collect(),
            },
            7,
            0,
        );

        let roster: HashSet<String> = ["usr_friend".to_string(), "usr_other".to_string()]
            .into_iter()
            .collect();
        let mutual_set = intersect_with_roster(
            &["usr_friend".to_string(), "usr_other".to_string()]
                .iter()
                .map(|id| id.to_string())
                .collect::<Vec<_>>(),
            &roster,
        );
        let published = runtime_handle
            .apply_watched_user_mutuals(
                &active,
                &scope_key,
                "usr_watched",
                &mutual_set,
                &watched_profiles(),
            )
            .await;
        assert_eq!(published, 1, "only the newly gained mutual should publish");

        let rows = persisted_mutual_rows(&runtime, &active_session.user_id);
        assert_eq!(rows.len(), 1);
        let row = &rows[0];
        assert_eq!(row.user_id.as_deref(), Some("usr_watched"));
        assert_eq!(row.display_name.as_deref(), Some("Watched"));
        assert_eq!(row.r#type.as_deref(), Some("MutualFriend"));
        assert_eq!(row.friend_id.as_deref(), Some("usr_other"));
        assert_eq!(row.friend_display_name.as_deref(), Some("Other Friend"));
        assert_eq!(row.location.as_deref(), Some("usr_other"));

        // live 推送也走通：feed projection 里能看到这条 MutualFriend。
        let events = runtime.runtime().deps.event_bus.take_events_for_test();
        let feed_projection = events
            .iter()
            .find(|event| event.name == "realtimeFeedProjection")
            .expect("mutual change should emit a live feed projection");
        assert_eq!(
            feed_projection.payload["upserts"][0]["entry"]["friendId"],
            "usr_other"
        );
        Ok(())
    }

    #[tokio::test]
    async fn friends_skip_the_mutual_path_to_avoid_duplicate_feed_entries() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("mutual-watch-friend")?;
        seed_friend_baseline(&runtime, &active_session);
        // usr_friend 在名册里：即便 apply 被直接调用也应跳过。
        let (active, scope_key) = scope_for(&runtime);
        let roster: HashSet<String> = ["usr_friend".to_string()].into_iter().collect();
        let mutual_set = intersect_with_roster(&["usr_friend".to_string()], &roster);
        let published = runtime
            .runtime()
            .apply_watched_user_mutuals(
                &active,
                &scope_key,
                "usr_friend",
                &mutual_set,
                &watched_profiles(),
            )
            .await;
        assert_eq!(published, 0);
        assert!(persisted_mutual_rows(&runtime, &active_session.user_id).is_empty());
        Ok(())
    }

    fn friend_entry(
        user_id: &str,
        display_name: &str,
    ) -> vrcx_0_core::friends::FriendBaselineEntry {
        vrcx_0_core::friends::FriendBaselineEntry {
            record: vrcx_0_core::friends::FriendRecord {
                id: user_id.into(),
                display_name: display_name.into(),
                ..vrcx_0_core::friends::FriendRecord::default()
            },
            presence: vrcx_0_core::friends::FriendBaselinePresence::default(),
        }
    }

    fn persisted_mutual_rows(
        runtime: &TestRealtimeHostRuntime,
        user_id: &str,
    ) -> Vec<vrcx_0_contracts::feed::FeedRowOutput> {
        feed_rows_query(
            runtime.database(),
            FeedRowsQueryInput {
                filters: vec![FeedFilter::MutualFriend],
                ..feed_lookup_input(user_id.to_string())
            },
        )
        .expect("feed rows query")
    }
}
