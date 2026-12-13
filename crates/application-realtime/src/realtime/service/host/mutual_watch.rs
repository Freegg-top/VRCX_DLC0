use std::collections::{BTreeSet, HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application_core::{RequestPacer, Result};
use vrcx_0_contracts::mutual_graph::WatchedUserMutualFriendsOutput;
use vrcx_0_contracts::vrchat_api::{VrchatResponse, VrchatScope};
use vrcx_0_core::friends::meaningful_display_name;
use vrcx_0_core::OwnerId;

use super::state::ActiveRealtimeContext;
use super::RealtimeHostRuntime;
use crate::mutual_sync::{
    compute_mutual_events, mutual_day_start_iso, mutual_friendship_end_entry,
    mutual_friendship_start_entry, mutual_opt_out_entry, mutual_sync_freshness_ms,
    select_mutual_sync_batch, MutualDiffContext, MutualEvent, MutualEventKind, MutualSyncMeta,
    MutualSyncStore, MutualSyncSummary, RecordedMutualEvent, MUTUAL_SYNC_BATCH_SIZE,
    MUTUAL_SYNC_EVENT_RETENTION_DAYS, MUTUAL_SYNC_MAX_REFETCH, MUTUAL_SYNC_OPT_OUT_RETRY_MS,
    MUTUAL_SYNC_REQUEST_SPACING,
};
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

/// 好友 mutual 同步的抓取端口。生产实现走分页 HTTP + 批内限速；测试注入
/// 脚本化结果，避免依赖真实网络。
type MutualFetchFuture<'a> = Pin<Box<dyn Future<Output = MutualFetchOutcome> + Send + 'a>>;

trait MutualFetchPort: Send + Sync {
    fn fetch_mutual_ids<'a>(&'a self, user_id: &'a str) -> MutualFetchFuture<'a>;
}

/// 生产实现：串行分页拉取单个好友的 mutual 列表（5 req/s）。
struct PagedMutualFetch {
    remote_requests: Arc<dyn crate::RealtimeRemoteRequests>,
    web: Arc<vrcx_0_application_core::WebClient>,
    endpoint: String,
    pacer: RequestPacer,
}

impl MutualFetchPort for PagedMutualFetch {
    fn fetch_mutual_ids<'a>(&'a self, user_id: &'a str) -> MutualFetchFuture<'a> {
        Box::pin(async move {
            collect_mutual_friend_ids(user_id, &self.pacer, |offset| {
                let request = self
                    .remote_requests
                    .user_mutual_friends(
                        self.endpoint.clone(),
                        user_id.to_string(),
                        MUTUAL_FETCH_PAGE_SIZE,
                        offset,
                    )
                    .map(|(_, request)| request);
                let web = Arc::clone(&self.web);
                async move {
                    let request = request?;
                    web.execute_api(request, VrchatScope::Vrchat).await
                }
            })
            .await
        })
    }
}

impl RealtimeHostRuntime {
    /// 好友 mutual 周期同步（VRCX_DLC 原版 mutualSyncCoordinator 语义迁移）。
    ///
    /// 按 `last_fetched_at` 最旧优先取一批我的好友，重抓其 mutual 列表并与库
    /// 里的旧边做 diff：
    /// - 双方数据确认的解除 → `MutualFriendshipEnd`；
    /// - 双方都是我的好友的新边 → `MutualFriendshipStart`；
    /// - 403/404（对方关闭共同好友展示）→ `MutualOptOut`（首抓即 403 只记 meta）；
    /// - 数据过旧 / 无数据的 B → 本批立即补抓一次后重判。
    ///
    /// 限流红线：批内 5 req/s 串行；命中 429 整轮中止，下一轮按同步间隔
    /// 指数退避（熔断状态跨 tick 保存在 `MutualWatchMonitor`）。
    pub async fn refresh_friend_mutuals(
        self: &Arc<Self>,
        owner_user_id: &OwnerId,
        endpoint: &str,
        interval_minutes: u64,
        store: &dyn MutualSyncStore,
    ) -> MutualSyncSummary {
        let fetcher = PagedMutualFetch {
            remote_requests: Arc::clone(&self.deps.remote_requests),
            web: Arc::clone(&self.web),
            endpoint: endpoint.to_string(),
            pacer: RequestPacer::new(MUTUAL_SYNC_REQUEST_SPACING),
        };
        self.refresh_friend_mutuals_with_fetcher(owner_user_id, interval_minutes, store, &fetcher)
            .await
    }

    async fn refresh_friend_mutuals_with_fetcher(
        self: &Arc<Self>,
        owner_user_id: &OwnerId,
        interval_minutes: u64,
        store: &dyn MutualSyncStore,
        fetcher: &dyn MutualFetchPort,
    ) -> MutualSyncSummary {
        let mut summary = MutualSyncSummary::default();
        let owner_user_id = OwnerId::new(owner_user_id.as_str().trim());
        if owner_user_id.as_str().is_empty() {
            summary.skipped = true;
            return summary;
        }
        let Some(active) = self
            .active_current_user_context()
            .filter(|active| active.session.user_id == owner_user_id.as_str())
        else {
            summary.skipped = true;
            return summary;
        };
        // 自己关闭了共同好友展示：整轮跳过（对自己的端点也会 403，没有意义）。
        if current_user_shared_connections_opted_out(self.current_user_snapshot()) {
            summary.skipped = true;
            return summary;
        }
        let roster = self.friends.friend_user_ids_snapshot();
        if roster.is_empty() {
            // 好友名册未加载（或本账号没有好友）：空名册下比对会把基线种子成
            // 「零共同好友」，名册到位后会误产出事件洪泛。
            summary.skipped = true;
            return summary;
        }
        let now_ms = chrono::Utc::now().timestamp_millis();
        if self.mutual_watch.friend_sync_is_rate_limited(now_ms) {
            summary.skipped = true;
            return summary;
        }
        let meta_rows = match store.meta_list(&owner_user_id) {
            Ok(rows) => rows,
            Err(error) => {
                tracing::warn!(error = %error, "friend mutual sync meta read failed");
                summary.skipped = true;
                return summary;
            }
        };
        let mut meta_map = meta_rows
            .into_iter()
            .map(|row| (row.owner_id.clone(), row))
            .collect::<HashMap<String, MutualSyncMeta>>();
        // 已不在名册里的 owner 丢弃旧基线：重新加好友后按首抓重新种子，
        // 避免陈旧历史被当成有效基线误报事件。
        if let Err(error) = store.prune_owners(&owner_user_id, &roster) {
            tracing::warn!(error = %error, "friend mutual sync baseline prune failed");
        }

        let interval_minutes = interval_minutes.max(1);
        let interval_ms = (interval_minutes as i64) * 60_000;
        let freshness_ms =
            mutual_sync_freshness_ms(interval_minutes, roster.len(), MUTUAL_SYNC_BATCH_SIZE);
        let day_start = mutual_day_start_iso(now_ms);
        let mut recent: Vec<RecordedMutualEvent> = Vec::new();
        let batch = select_mutual_sync_batch(
            &roster,
            &meta_map,
            now_ms,
            MUTUAL_SYNC_BATCH_SIZE,
            MUTUAL_SYNC_OPT_OUT_RETRY_MS,
        );
        summary.batch_size = batch.len();

        for entry in &batch {
            // 每人取数前重新校验会话代际：串行分页可能跨越数分钟的网络往返。
            if self
                .current_mutual_context_for_generation(&active)
                .is_none()
            {
                summary.skipped = true;
                break;
            }
            // 批次选中后好友可能已被删除：删除竞态下跳过，否则会以已清空的
            // 图数据误判出一批解除事件。
            if !roster.contains(&entry.owner_id) {
                continue;
            }
            let previous = meta_map.get(&entry.owner_id).cloned().unwrap_or_default();
            let old_links = if previous.has_baseline {
                match store.edges_for(&owner_user_id, &entry.owner_id) {
                    Ok(edges) => Some(edges.into_iter().collect::<HashSet<String>>()),
                    Err(error) => {
                        tracing::warn!(owner = %entry.owner_id, error = %error, "mutual edges read failed");
                        summary.failed += 1;
                        continue;
                    }
                }
            } else {
                None
            };
            let created_at = chrono::Utc::now().to_rfc3339();
            match fetcher.fetch_mutual_ids(&entry.owner_id).await {
                MutualFetchOutcome::RateLimited => {
                    self.mutual_watch.friend_sync_trip_rate_limit(
                        chrono::Utc::now().timestamp_millis(),
                        interval_ms,
                    );
                    summary.rate_limited = true;
                    break;
                }
                MutualFetchOutcome::Failed(error) => {
                    summary.failed += 1;
                    tracing::debug!(owner = %entry.owner_id, error = %error, "friend mutual fetch failed");
                }
                MutualFetchOutcome::OptedOut => {
                    summary.opted_out += 1;
                    self.record_friend_mutual_opt_out(
                        &active,
                        store,
                        &owner_user_id,
                        &entry.owner_id,
                        &previous,
                        old_links.is_some(),
                        &created_at,
                        &day_start,
                        &mut recent,
                        &mut summary,
                    );
                }
                MutualFetchOutcome::MutualIds(mutual_ids) => {
                    summary.checked += 1;
                    let new_links = mutual_ids.into_iter().collect::<HashSet<String>>();
                    // 首抓：只建基线，不 diff 不产事件（否则全部 mutual 都会被
                    // 误判成新增好友）。
                    if old_links.is_none() {
                        if let Err(error) = store.replace_edges(
                            &owner_user_id,
                            &entry.owner_id,
                            &sorted_ids(&new_links),
                            &created_at,
                        ) {
                            tracing::warn!(owner = %entry.owner_id, error = %error, "mutual edges write failed");
                            summary.failed += 1;
                            continue;
                        }
                        meta_map.insert(
                            entry.owner_id.clone(),
                            MutualSyncMeta {
                                owner_id: entry.owner_id.clone(),
                                last_fetched_at: Some(created_at),
                                opted_out: false,
                                opt_out_detected_at: previous.opt_out_detected_at.clone(),
                                has_baseline: true,
                            },
                        );
                        continue;
                    }
                    // 从 opted-out 恢复：只清状态。边不覆盖（保留冻结期前数据）、
                    // last_fetched_at 不推进，下一批正常 diff 才能正确判定冻结
                    // 期间的变化。
                    if previous.opted_out {
                        if let Err(error) = store.clear_opted_out(&owner_user_id, &entry.owner_id) {
                            tracing::warn!(owner = %entry.owner_id, error = %error, "mutual opt-out clear failed");
                            summary.failed += 1;
                            continue;
                        }
                        meta_map.insert(
                            entry.owner_id.clone(),
                            MutualSyncMeta {
                                owner_id: entry.owner_id.clone(),
                                last_fetched_at: previous.last_fetched_at.clone(),
                                opted_out: false,
                                opt_out_detected_at: None,
                                has_baseline: previous.has_baseline,
                            },
                        );
                        tracing::debug!(owner = %entry.owner_id, "friend recovered from mutual opt-out");
                        continue;
                    }
                    let old_links = old_links.unwrap_or_default();
                    // 消失边涉及的 B：读其本地边快照（只读有基线、未冻结的）。
                    let mut links_by_user = HashMap::new();
                    for friend_id_b in sorted_ids(&old_links) {
                        if new_links.contains(&friend_id_b) || friend_id_b == entry.owner_id {
                            continue;
                        }
                        if !roster.contains(&friend_id_b) {
                            continue;
                        }
                        if !meta_map
                            .get(&friend_id_b)
                            .is_some_and(|meta| meta.has_baseline && !meta.opted_out)
                        {
                            continue;
                        }
                        match store.edges_for(&owner_user_id, &friend_id_b) {
                            Ok(edges) => {
                                links_by_user
                                    .insert(friend_id_b.clone(), edges.into_iter().collect());
                            }
                            Err(error) => {
                                // 读失败按「无数据」处理：本批补抓 B。
                                tracing::debug!(friend = %friend_id_b, error = %error, "mutual edges read failed");
                            }
                        }
                    }
                    let initial = compute_mutual_events(&MutualDiffContext {
                        owner_id: &entry.owner_id,
                        old_links: &old_links,
                        new_links: &new_links,
                        is_friend: &|user_id: &str| roster.contains(user_id),
                        meta: &meta_map,
                        links_by_user: &links_by_user,
                        recent_events: &recent,
                        now_ms: chrono::Utc::now().timestamp_millis(),
                        freshness_ms,
                    });

                    // 数据过旧 / 无数据的 B：本批立即补抓一次再重判（上限
                    // MUTUAL_SYNC_MAX_REFETCH，超出的留给下批最旧优先自然覆盖）。
                    let mut aborted = false;
                    for friend_id_b in initial.refetch_ids.iter().take(MUTUAL_SYNC_MAX_REFETCH) {
                        if self
                            .current_mutual_context_for_generation(&active)
                            .is_none()
                        {
                            aborted = true;
                            break;
                        }
                        let b_previous = meta_map.get(friend_id_b).cloned().unwrap_or_default();
                        // B 的旧边必须在补抓前读定（B 自身 diff 的依据）。
                        let b_old = match links_by_user.get(friend_id_b) {
                            Some(links) => Some(links.clone()),
                            None if b_previous.has_baseline => {
                                match store.edges_for(&owner_user_id, friend_id_b) {
                                    Ok(edges) => Some(edges.into_iter().collect()),
                                    Err(_) => None,
                                }
                            }
                            None => None,
                        };
                        match fetcher.fetch_mutual_ids(friend_id_b).await {
                            MutualFetchOutcome::MutualIds(b_ids) => {
                                let b_new = b_ids.into_iter().collect::<HashSet<String>>();
                                let b_events = match b_old.as_ref() {
                                    Some(b_old) => {
                                        let mut c_links = HashMap::new();
                                        for friend_id_c in sorted_ids(b_old) {
                                            if b_new.contains(&friend_id_c)
                                                || friend_id_c == *friend_id_b
                                                || !roster.contains(&friend_id_c)
                                            {
                                                continue;
                                            }
                                            if meta_map
                                                .get(&friend_id_c)
                                                .is_some_and(|meta| meta.opted_out)
                                            {
                                                continue;
                                            }
                                            // C 为 A 时用 A 本批的新边（库里仍是旧值）。
                                            if friend_id_c == entry.owner_id {
                                                c_links.insert(friend_id_c, new_links.clone());
                                                continue;
                                            }
                                            if !meta_map
                                                .get(&friend_id_c)
                                                .is_some_and(|meta| meta.has_baseline)
                                            {
                                                continue;
                                            }
                                            if let Ok(edges) =
                                                store.edges_for(&owner_user_id, &friend_id_c)
                                            {
                                                c_links.insert(
                                                    friend_id_c,
                                                    edges.into_iter().collect(),
                                                );
                                            }
                                        }
                                        compute_mutual_events(&MutualDiffContext {
                                            owner_id: friend_id_b,
                                            old_links: b_old,
                                            new_links: &b_new,
                                            is_friend: &|user_id: &str| roster.contains(user_id),
                                            meta: &meta_map,
                                            links_by_user: &c_links,
                                            recent_events: &recent,
                                            now_ms: chrono::Utc::now().timestamp_millis(),
                                            freshness_ms,
                                        })
                                        .events
                                    }
                                    // 首抓只建基线。
                                    None => Vec::new(),
                                };
                                let b_now = chrono::Utc::now().to_rfc3339();
                                if let Err(error) = store.replace_edges(
                                    &owner_user_id,
                                    friend_id_b,
                                    &sorted_ids(&b_new),
                                    &b_now,
                                ) {
                                    tracing::warn!(friend = %friend_id_b, error = %error, "mutual edges write failed");
                                }
                                meta_map.insert(
                                    friend_id_b.clone(),
                                    MutualSyncMeta {
                                        owner_id: friend_id_b.clone(),
                                        last_fetched_at: Some(b_now.clone()),
                                        opted_out: false,
                                        opt_out_detected_at: b_previous.opt_out_detected_at.clone(),
                                        has_baseline: true,
                                    },
                                );
                                links_by_user.insert(friend_id_b.clone(), b_new);
                                for event in &b_events {
                                    if self.publish_mutual_event(
                                        &active,
                                        store,
                                        &owner_user_id,
                                        event,
                                        &b_now,
                                        &day_start,
                                        &mut recent,
                                    ) {
                                        summary.published += 1;
                                    }
                                }
                            }
                            MutualFetchOutcome::OptedOut => {
                                summary.opted_out += 1;
                                let b_created_at = chrono::Utc::now().to_rfc3339();
                                self.record_friend_mutual_opt_out(
                                    &active,
                                    store,
                                    &owner_user_id,
                                    friend_id_b,
                                    &b_previous,
                                    b_old.is_some(),
                                    &b_created_at,
                                    &day_start,
                                    &mut recent,
                                    &mut summary,
                                );
                                // 冻结数据：A 的 diff 里按 optedOut 规则忽略。
                                links_by_user.insert(friend_id_b.clone(), HashSet::new());
                            }
                            MutualFetchOutcome::RateLimited => {
                                self.mutual_watch.friend_sync_trip_rate_limit(
                                    chrono::Utc::now().timestamp_millis(),
                                    interval_ms,
                                );
                                summary.rate_limited = true;
                                aborted = true;
                                break;
                            }
                            MutualFetchOutcome::Failed(error) => {
                                tracing::debug!(friend = %friend_id_b, error = %error, "mutual refetch failed");
                                // 失败不落库，留给下一批（按 freshness 最旧优先覆盖）。
                                links_by_user.remove(friend_id_b);
                            }
                        }
                    }
                    if aborted {
                        // 中途取消 / 限流：A 的基线不推进，下批仍按旧基线重判。
                        summary.skipped = true;
                        break;
                    }

                    // A 落库（diff 先于落库）：补抓完成后才推进基线。
                    if let Err(error) = store.replace_edges(
                        &owner_user_id,
                        &entry.owner_id,
                        &sorted_ids(&new_links),
                        &created_at,
                    ) {
                        tracing::warn!(owner = %entry.owner_id, error = %error, "mutual edges write failed");
                        summary.failed += 1;
                        continue;
                    }
                    meta_map.insert(
                        entry.owner_id.clone(),
                        MutualSyncMeta {
                            owner_id: entry.owner_id.clone(),
                            last_fetched_at: Some(created_at.clone()),
                            opted_out: false,
                            opt_out_detected_at: previous.opt_out_detected_at.clone(),
                            has_baseline: true,
                        },
                    );
                    // 重判：用补抓后的 B 新边与本批最新已录事件。
                    let final_output = compute_mutual_events(&MutualDiffContext {
                        owner_id: &entry.owner_id,
                        old_links: &old_links,
                        new_links: &new_links,
                        is_friend: &|user_id: &str| roster.contains(user_id),
                        meta: &meta_map,
                        links_by_user: &links_by_user,
                        recent_events: &recent,
                        now_ms: chrono::Utc::now().timestamp_millis(),
                        freshness_ms,
                    });
                    for event in &final_output.events {
                        if self.publish_mutual_event(
                            &active,
                            store,
                            &owner_user_id,
                            event,
                            &created_at,
                            &day_start,
                            &mut recent,
                        ) {
                            summary.published += 1;
                        }
                    }
                }
            }
        }
        if !summary.rate_limited && summary.has_progress() {
            self.mutual_watch.friend_sync_reset_rate_limit();
        }
        // 事件保留清理（180 天，每天最多一次）。失败不记时间，下一轮重试。
        let cleanup_now_ms = chrono::Utc::now().timestamp_millis();
        if self.mutual_watch.friend_sync_cleanup_due(cleanup_now_ms) {
            let cutoff = (chrono::Utc::now()
                - chrono::Duration::days(MUTUAL_SYNC_EVENT_RETENTION_DAYS))
            .to_rfc3339();
            match store.purge_events_before(&owner_user_id, &cutoff) {
                Ok(deleted) => {
                    self.mutual_watch.friend_sync_mark_cleanup(cleanup_now_ms);
                    tracing::debug!(deleted, "purged old mutual feed events");
                }
                Err(error) => {
                    tracing::warn!(error = %error, "mutual feed event cleanup failed");
                }
            }
        }
        summary
    }

    /// 403/404 处理：首次检测才发 `MutualOptOut`，失败路径不推进抓取时间。
    #[allow(clippy::too_many_arguments)]
    fn record_friend_mutual_opt_out(
        self: &Arc<Self>,
        active: &ActiveRealtimeContext,
        store: &dyn MutualSyncStore,
        owner_user_id: &OwnerId,
        friend_id: &str,
        previous: &MutualSyncMeta,
        has_baseline: bool,
        created_at: &str,
        day_start: &str,
        recent: &mut Vec<RecordedMutualEvent>,
        summary: &mut MutualSyncSummary,
    ) {
        // 首抓即 403 不发事件：从未见过非 opt-out 状态，不构成状态变化。
        if has_baseline && !previous.opted_out {
            let event = MutualEvent::opt_out(friend_id);
            if self.publish_mutual_event(
                active,
                store,
                owner_user_id,
                &event,
                created_at,
                day_start,
                recent,
            ) {
                summary.published += 1;
            }
        }
        if let Err(error) = store.mark_opted_out(owner_user_id, friend_id, created_at) {
            tracing::warn!(friend = %friend_id, error = %error, "mutual opt-out write failed");
            summary.failed += 1;
        }
    }

    /// 事件入库 + 即时推送（当日同键去重；发布失败时本轮重试）。
    #[allow(clippy::too_many_arguments)]
    fn publish_mutual_event(
        self: &Arc<Self>,
        active: &ActiveRealtimeContext,
        store: &dyn MutualSyncStore,
        owner_user_id: &OwnerId,
        event: &MutualEvent,
        created_at: &str,
        day_start: &str,
        recent: &mut Vec<RecordedMutualEvent>,
    ) -> bool {
        let dedup_key = event.dedup_key();
        if recent
            .iter()
            .any(|recorded| recorded.dedup_key() == dedup_key)
        {
            return false;
        }
        let friend_id_b = if event.kind.is_single_sided() {
            ""
        } else {
            event.friend_id_b.as_str()
        };
        match store.event_recorded_since(
            owner_user_id,
            event.kind.feed_type(),
            &event.friend_id_a,
            friend_id_b,
            day_start,
        ) {
            Ok(true) => {
                recent.push(RecordedMutualEvent::from_event(event, created_at));
                return false;
            }
            Ok(false) => {}
            Err(error) => {
                // 去重查询失败不阻断事件：宁可重复也不丢。
                tracing::warn!(error = %error, "mutual event dedup query failed");
            }
        }
        let display_name_a = self.friend_display_name(&event.friend_id_a);
        let entry = match event.kind {
            MutualEventKind::FriendshipStart => mutual_friendship_start_entry(
                &event.friend_id_a,
                &display_name_a,
                &event.friend_id_b,
                &self.friend_display_name(&event.friend_id_b),
                created_at,
            ),
            MutualEventKind::FriendshipEnd => mutual_friendship_end_entry(
                &event.friend_id_a,
                &display_name_a,
                &event.friend_id_b,
                &self.friend_display_name(&event.friend_id_b),
                created_at,
            ),
            MutualEventKind::MutualOptOut => {
                mutual_opt_out_entry(&event.friend_id_a, &display_name_a, created_at)
            }
        };
        if !self.publish_friend_feed_entry_for(active, entry) {
            // 会话换代 / 名册未就绪：不记为已发，下一轮重试。
            return false;
        }
        recent.push(RecordedMutualEvent::from_event(event, created_at));
        true
    }

    /// 好友展示名（名册快照，缺省回落到 id）。
    fn friend_display_name(&self, user_id: &str) -> String {
        self.friends
            .current_friend_record(user_id)
            .map(|snapshot| snapshot.record.display_name.to_string())
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| user_id.to_string())
    }
}

fn sorted_ids(ids: &HashSet<String>) -> Vec<String> {
    let mut sorted = ids.iter().cloned().collect::<Vec<_>>();
    sorted.sort();
    sorted
}

/// 当前用户是否关闭了「共同好友展示」（此时 mutual 端点对自己也 403）。
fn current_user_shared_connections_opted_out(snapshot: Option<Value>) -> bool {
    snapshot
        .as_ref()
        .and_then(|snapshot| snapshot.get("hasSharedConnectionsOptOut"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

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

    // ---- 好友 mutual 周期同步（MutualFriendshipStart/End/MutualOptOut） ----

    /// 脚本化的抓取端口：按 user_id 返回预置结果，记录调用顺序。
    #[derive(Default)]
    struct ScriptedMutualFetch {
        outcomes: Mutex<HashMap<String, MutualFetchOutcome>>,
        calls: Mutex<Vec<String>>,
    }

    impl ScriptedMutualFetch {
        fn new(outcomes: &[(&str, MutualFetchOutcome)]) -> Self {
            Self {
                outcomes: Mutex::new(
                    outcomes
                        .iter()
                        .map(|(user_id, outcome)| (user_id.to_string(), outcome.clone()))
                        .collect(),
                ),
                calls: Mutex::new(Vec::new()),
            }
        }

        fn calls(&self) -> Vec<String> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl MutualFetchPort for ScriptedMutualFetch {
        fn fetch_mutual_ids<'a>(&'a self, user_id: &'a str) -> MutualFetchFuture<'a> {
            Box::pin(async move {
                self.calls.lock().unwrap().push(user_id.to_string());
                self.outcomes
                    .lock()
                    .unwrap()
                    .get(user_id)
                    .cloned()
                    .unwrap_or_else(|| MutualFetchOutcome::Failed("no scripted outcome".into()))
            })
        }
    }

    #[derive(Default)]
    struct FakeMutualSyncState {
        meta: HashMap<String, MutualSyncMeta>,
        edges: HashMap<String, Vec<String>>,
        replaced: Vec<(String, Vec<String>)>,
        marked_opted_out: Vec<String>,
        cleared_opted_out: Vec<String>,
        pruned: Vec<Vec<String>>,
        purged: Vec<String>,
        /// (event_type, a, b) 已落库事件（模拟 `_feed_mutual` 行）。
        events: Vec<(String, String, String)>,
    }

    #[derive(Default)]
    struct FakeMutualStore {
        state: Mutex<FakeMutualSyncState>,
    }

    impl FakeMutualStore {
        fn with_baseline(entries: &[(&str, &[&str], Option<&str>)]) -> Self {
            let store = Self::default();
            {
                let mut state = store.state.lock().unwrap();
                for (owner_id, edges, fetched_at) in entries {
                    state.meta.insert(
                        owner_id.to_string(),
                        MutualSyncMeta {
                            owner_id: owner_id.to_string(),
                            last_fetched_at: fetched_at.map(str::to_string),
                            opted_out: false,
                            opt_out_detected_at: None,
                            has_baseline: true,
                        },
                    );
                    state.edges.insert(
                        owner_id.to_string(),
                        edges.iter().map(|edge| edge.to_string()).collect(),
                    );
                }
            }
            store
        }

        fn insert_meta(&self, meta: MutualSyncMeta) {
            self.state
                .lock()
                .unwrap()
                .meta
                .insert(meta.owner_id.clone(), meta);
        }

        fn insert_edges(&self, owner_id: &str, edges: &[&str]) {
            self.state.lock().unwrap().edges.insert(
                owner_id.to_string(),
                edges.iter().map(|edge| edge.to_string()).collect(),
            );
        }

        fn record_event(&self, event_type: &str, a: &str, b: &str) {
            self.state.lock().unwrap().events.push((
                event_type.to_string(),
                a.to_string(),
                b.to_string(),
            ));
        }

        fn snapshot(&self) -> FakeMutualSyncState {
            let state = self.state.lock().unwrap();
            FakeMutualSyncState {
                meta: state.meta.clone(),
                edges: state.edges.clone(),
                replaced: state.replaced.clone(),
                marked_opted_out: state.marked_opted_out.clone(),
                cleared_opted_out: state.cleared_opted_out.clone(),
                pruned: state.pruned.clone(),
                purged: state.purged.clone(),
                events: state.events.clone(),
            }
        }
    }

    impl MutualSyncStore for FakeMutualStore {
        fn meta_list(
            &self,
            _owner: &OwnerId,
        ) -> vrcx_0_application_core::Result<Vec<MutualSyncMeta>> {
            Ok(self.state.lock().unwrap().meta.values().cloned().collect())
        }

        fn edges_for(
            &self,
            _owner: &OwnerId,
            owner_id: &str,
        ) -> vrcx_0_application_core::Result<Vec<String>> {
            Ok(self
                .state
                .lock()
                .unwrap()
                .edges
                .get(owner_id)
                .cloned()
                .unwrap_or_default())
        }

        fn replace_edges(
            &self,
            _owner: &OwnerId,
            owner_id: &str,
            edges: &[String],
            fetched_at: &str,
        ) -> vrcx_0_application_core::Result<()> {
            let mut state = self.state.lock().unwrap();
            state.edges.insert(owner_id.to_string(), edges.to_vec());
            state.replaced.push((owner_id.to_string(), edges.to_vec()));
            let opt_out_detected_at = state
                .meta
                .get(owner_id)
                .and_then(|meta| meta.opt_out_detected_at.clone());
            state.meta.insert(
                owner_id.to_string(),
                MutualSyncMeta {
                    owner_id: owner_id.to_string(),
                    last_fetched_at: Some(fetched_at.to_string()),
                    opted_out: false,
                    opt_out_detected_at,
                    has_baseline: true,
                },
            );
            Ok(())
        }

        fn mark_opted_out(
            &self,
            _owner: &OwnerId,
            owner_id: &str,
            detected_at: &str,
        ) -> vrcx_0_application_core::Result<()> {
            let mut state = self.state.lock().unwrap();
            state.marked_opted_out.push(owner_id.to_string());
            let previous = state.meta.get(owner_id).cloned().unwrap_or_default();
            state.meta.insert(
                owner_id.to_string(),
                MutualSyncMeta {
                    owner_id: owner_id.to_string(),
                    last_fetched_at: previous.last_fetched_at,
                    opted_out: true,
                    opt_out_detected_at: Some(detected_at.to_string()),
                    has_baseline: previous.has_baseline,
                },
            );
            Ok(())
        }

        fn clear_opted_out(
            &self,
            _owner: &OwnerId,
            owner_id: &str,
        ) -> vrcx_0_application_core::Result<()> {
            let mut state = self.state.lock().unwrap();
            state.cleared_opted_out.push(owner_id.to_string());
            if let Some(meta) = state.meta.get_mut(owner_id) {
                meta.opted_out = false;
                meta.opt_out_detected_at = None;
            }
            Ok(())
        }

        fn prune_owners(
            &self,
            _owner: &OwnerId,
            keep: &HashSet<String>,
        ) -> vrcx_0_application_core::Result<usize> {
            let mut state = self.state.lock().unwrap();
            state.pruned.push(keep.iter().cloned().collect());
            let stale = state
                .meta
                .keys()
                .filter(|owner_id| !keep.contains(*owner_id))
                .cloned()
                .collect::<Vec<_>>();
            for owner_id in &stale {
                state.meta.remove(owner_id);
                state.edges.remove(owner_id);
            }
            Ok(stale.len())
        }

        fn event_recorded_since(
            &self,
            _owner: &OwnerId,
            event_type: &str,
            friend_id_a: &str,
            friend_id_b: &str,
            _since: &str,
        ) -> vrcx_0_application_core::Result<bool> {
            let state = self.state.lock().unwrap();
            Ok(state.events.iter().any(|(recorded_type, a, b)| {
                recorded_type == event_type
                    && (friend_id_b.is_empty()
                        || (a == friend_id_a && b == friend_id_b)
                        || (a == friend_id_b && b == friend_id_a))
            }))
        }

        fn purge_events_before(
            &self,
            _owner: &OwnerId,
            cutoff: &str,
        ) -> vrcx_0_application_core::Result<i64> {
            self.state.lock().unwrap().purged.push(cutoff.to_string());
            Ok(0)
        }
    }

    fn seed_mutual_roster(runtime: &TestRealtimeHostRuntime, friends: &[(&str, &str)]) {
        runtime.runtime().friends.set_baseline(
            vrcx_0_core::friends::FriendRosterBaseline {
                current_user_id: "usr_self".into(),
                endpoint: "https://api.vrchat.cloud/api/1".into(),
                websocket: "wss://pipeline.vrchat.cloud".into(),
                friends_by_id: friends
                    .iter()
                    .map(|(user_id, display_name)| {
                        (user_id.to_string(), friend_entry(user_id, display_name))
                    })
                    .collect(),
            },
            7,
            0,
        );
    }

    async fn run_friend_mutual_sync(
        runtime: &TestRealtimeHostRuntime,
        store: &FakeMutualStore,
        fetcher: &ScriptedMutualFetch,
    ) -> MutualSyncSummary {
        runtime
            .runtime()
            .refresh_friend_mutuals_with_fetcher(&OwnerId::new("usr_self"), 5, store, fetcher)
            .await
    }

    fn friend_mutual_rows(
        runtime: &TestRealtimeHostRuntime,
        filter: FeedFilter,
    ) -> Vec<vrcx_0_contracts::feed::FeedRowOutput> {
        feed_rows_query(
            runtime.database(),
            FeedRowsQueryInput {
                filters: vec![filter],
                ..feed_lookup_input("usr_self".to_string())
            },
        )
        .expect("feed rows query")
    }

    #[tokio::test]
    async fn friend_mutual_first_fetch_only_seeds_the_baseline() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("friend-mutual-seed")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B")]);
        runtime.runtime().deps.event_bus.take_events_for_test();

        let store = FakeMutualStore::default();
        let fetcher = ScriptedMutualFetch::new(&[(
            "usr_a",
            MutualFetchOutcome::MutualIds(vec!["usr_b".into()]),
        )]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;

        assert_eq!(summary.batch_size, 2);
        assert_eq!(summary.published, 0);
        // 首抓只落边 + 基线，不产事件。
        let snapshot = store.snapshot();
        assert_eq!(
            snapshot.edges.get("usr_a"),
            Some(&vec!["usr_b".to_string()])
        );
        assert!(snapshot
            .meta
            .get("usr_a")
            .is_some_and(|meta| meta.has_baseline && !meta.opted_out));
        assert!(friend_mutual_rows(&runtime, FeedFilter::MutualFriendshipStart).is_empty());
        assert!(friend_mutual_rows(&runtime, FeedFilter::MutualFriendshipEnd).is_empty());
        let _ = active_session;
        Ok(())
    }

    #[tokio::test]
    async fn friend_mutual_start_is_published_once_per_day() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("friend-mutual-start")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B"), ("usr_c", "C")]);
        runtime.runtime().deps.event_bus.take_events_for_test();
        let store =
            FakeMutualStore::with_baseline(&[("usr_a", &["usr_b"], Some("2026-12-12T00:00:00Z"))]);
        let fetcher = ScriptedMutualFetch::new(&[(
            "usr_a",
            MutualFetchOutcome::MutualIds(vec!["usr_b".into(), "usr_c".into()]),
        )]);
        // 只抓 usr_a：批选择最旧优先会同时选中 usr_b/usr_c（无基线），
        // 这里给它们空脚本（Failed），不影响 usr_a 的事件。
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;
        assert_eq!(summary.checked, 1);
        assert_eq!(summary.published, 1);

        let rows = friend_mutual_rows(&runtime, FeedFilter::MutualFriendshipStart);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].user_id.as_deref(), Some("usr_a"));
        assert_eq!(rows[0].display_name.as_deref(), Some("A"));
        assert_eq!(rows[0].friend_id.as_deref(), Some("usr_c"));
        assert_eq!(rows[0].friend_display_name.as_deref(), Some("C"));

        // live 推送也走通。
        let events = runtime.runtime().deps.event_bus.take_events_for_test();
        let feed_projection = events
            .iter()
            .find(|event| event.name == "realtimeFeedProjection")
            .expect("mutual start should emit a live feed projection");
        assert_eq!(
            feed_projection.payload["upserts"][0]["entry"]["type"],
            "MutualFriendshipStart"
        );

        // 当日同键已落库：再跑一轮不重复发布。
        store.record_event("MutualFriendshipStart", "usr_a", "usr_c");
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;
        assert_eq!(summary.published, 0);
        assert_eq!(
            friend_mutual_rows(&runtime, FeedFilter::MutualFriendshipStart).len(),
            1
        );
        let _ = active_session;
        Ok(())
    }

    #[tokio::test]
    async fn friend_mutual_end_needs_both_sides_fresh_and_clear() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("friend-mutual-end")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B")]);
        runtime.runtime().deps.event_bus.take_events_for_test();
        let store = FakeMutualStore::with_baseline(&[
            ("usr_a", &["usr_b"], Some("2026-12-12T00:00:00Z")),
            ("usr_b", &[], Some(&chrono::Utc::now().to_rfc3339())),
        ]);
        let fetcher = ScriptedMutualFetch::new(&[
            ("usr_a", MutualFetchOutcome::MutualIds(Vec::new())),
            ("usr_b", MutualFetchOutcome::MutualIds(Vec::new())),
        ]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;

        assert_eq!(summary.published, 1);
        let rows = friend_mutual_rows(&runtime, FeedFilter::MutualFriendshipEnd);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].user_id.as_deref(), Some("usr_a"));
        assert_eq!(rows[0].friend_id.as_deref(), Some("usr_b"));
        assert_eq!(rows[0].friend_display_name.as_deref(), Some("B"));
        let _ = active_session;
        Ok(())
    }

    #[tokio::test]
    async fn friend_mutual_end_is_deferred_when_the_b_refetch_fails() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("friend-mutual-stale")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B")]);
        let store = FakeMutualStore::with_baseline(&[
            ("usr_a", &["usr_b"], Some("2026-12-12T00:00:00Z")),
            // B 的数据明显过旧（新鲜窗口 = max(2×5min, 十人轮转)）。
            ("usr_b", &[], Some("2026-12-12T00:00:00Z")),
        ]);
        let fetcher = ScriptedMutualFetch::new(&[
            ("usr_a", MutualFetchOutcome::MutualIds(Vec::new())),
            // 补抓 B 失败：本批不发 End，留给下一批。
            ("usr_b", MutualFetchOutcome::Failed("network down".into())),
        ]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;

        assert_eq!(summary.published, 0);
        assert!(friend_mutual_rows(&runtime, FeedFilter::MutualFriendshipEnd).is_empty());
        // B 被当作「数据过旧」补抓过（调用里出现 usr_b）。
        assert!(fetcher.calls().iter().any(|call| call == "usr_b"));
        let _ = active_session;
        Ok(())
    }

    #[tokio::test]
    async fn friend_mutual_stale_b_is_refetched_then_the_end_is_confirmed() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("friend-mutual-stale-confirm")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B")]);
        runtime.runtime().deps.event_bus.take_events_for_test();
        let store = FakeMutualStore::with_baseline(&[
            ("usr_a", &["usr_b"], Some("2026-12-12T00:00:00Z")),
            ("usr_b", &[], Some("2026-12-12T00:00:00Z")),
        ]);
        let fetcher = ScriptedMutualFetch::new(&[
            ("usr_a", MutualFetchOutcome::MutualIds(Vec::new())),
            // 补抓 B 拿到最新数据（仍不含 A）→ 双方确认解除。
            ("usr_b", MutualFetchOutcome::MutualIds(Vec::new())),
        ]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;

        assert_eq!(summary.published, 1);
        assert_eq!(
            friend_mutual_rows(&runtime, FeedFilter::MutualFriendshipEnd).len(),
            1
        );
        let _ = active_session;
        Ok(())
    }

    #[tokio::test]
    async fn mutual_end_is_reported_once_for_the_pair_across_both_owners() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("friend-mutual-pair")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B")]);
        runtime.runtime().deps.event_bus.take_events_for_test();
        let now = chrono::Utc::now().to_rfc3339();
        // 双方旧数据都含对方边、都新鲜：先处理 usr_a（最旧），再处理 usr_b。
        let store = FakeMutualStore::with_baseline(&[
            ("usr_a", &["usr_b"], Some("2026-12-12T00:00:00Z")),
            ("usr_b", &["usr_a"], Some(&now)),
        ]);
        let fetcher = ScriptedMutualFetch::new(&[
            ("usr_a", MutualFetchOutcome::MutualIds(Vec::new())),
            ("usr_b", MutualFetchOutcome::MutualIds(Vec::new())),
        ]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;
        // A 的 diff 看到 B 仍含 A（矛盾，不发）；B 的 diff 看到 A 本批新边为空
        // （确认解除）→ 同一对只发一条，且按字典序规范化。
        assert_eq!(summary.published, 1);
        let rows = friend_mutual_rows(&runtime, FeedFilter::MutualFriendshipEnd);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].user_id.as_deref(), Some("usr_a"));
        assert_eq!(rows[0].friend_id.as_deref(), Some("usr_b"));

        // 第二轮：双方边都已清空 → 不再重复。
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;
        assert_eq!(summary.published, 0);
        let _ = active_session;
        Ok(())
    }

    #[tokio::test]
    async fn friend_mutual_opt_out_events_follow_the_first_fetch_rule() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("friend-mutual-optout")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B")]);
        runtime.runtime().deps.event_bus.take_events_for_test();
        // usr_a 有基线（403 构成状态变化 → 发 OptOut）；usr_b 首抓即 403（只记 meta）。
        let store =
            FakeMutualStore::with_baseline(&[("usr_a", &["usr_b"], Some("2026-12-12T00:00:00Z"))]);
        let fetcher = ScriptedMutualFetch::new(&[
            ("usr_a", MutualFetchOutcome::OptedOut),
            ("usr_b", MutualFetchOutcome::OptedOut),
        ]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;

        assert_eq!(summary.opted_out, 2);
        assert_eq!(summary.published, 1);
        let rows = friend_mutual_rows(&runtime, FeedFilter::MutualOptOut);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].user_id.as_deref(), Some("usr_a"));
        assert_eq!(rows[0].friend_id, None);
        let snapshot = store.snapshot();
        // 失败路径不推进抓取时间，也不覆盖旧边。
        assert_eq!(
            snapshot.meta["usr_a"].last_fetched_at.as_deref(),
            Some("2026-12-12T00:00:00Z")
        );
        assert!(snapshot.meta["usr_a"].opted_out);
        assert!(snapshot.meta["usr_b"].opted_out);
        assert!(!snapshot.meta["usr_b"].has_baseline);
        assert_eq!(snapshot.edges["usr_a"], vec!["usr_b".to_string()]);
        assert_eq!(snapshot.marked_opted_out.len(), 2);
        let _ = active_session;
        Ok(())
    }

    #[tokio::test]
    async fn friend_mutual_recovery_only_clears_the_opt_out_state() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("friend-mutual-recover")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B")]);
        let store = FakeMutualStore::default();
        store.insert_meta(MutualSyncMeta {
            owner_id: "usr_a".into(),
            last_fetched_at: Some("2026-12-10T00:00:00Z".into()),
            opted_out: true,
            opt_out_detected_at: Some("2026-12-10T00:00:00Z".into()),
            has_baseline: true,
        });
        store.insert_edges("usr_a", &["usr_b"]);
        let fetcher = ScriptedMutualFetch::new(&[
            ("usr_a", MutualFetchOutcome::MutualIds(vec!["usr_b".into()])),
            ("usr_b", MutualFetchOutcome::MutualIds(Vec::new())),
        ]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;

        // 恢复批次：只清状态，不覆盖冻结期前的边、不推进抓取时间、不产事件。
        assert_eq!(summary.published, 0);
        let snapshot = store.snapshot();
        assert_eq!(snapshot.cleared_opted_out, vec!["usr_a".to_string()]);
        assert!(!snapshot.meta["usr_a"].opted_out);
        assert_eq!(snapshot.meta["usr_a"].opt_out_detected_at, None);
        assert_eq!(
            snapshot.meta["usr_a"].last_fetched_at.as_deref(),
            Some("2026-12-10T00:00:00Z")
        );
        assert!(snapshot
            .replaced
            .iter()
            .all(|(owner_id, _)| owner_id != "usr_a"));
        let _ = active_session;
        Ok(())
    }

    #[tokio::test]
    async fn friend_mutual_sync_skips_when_the_roster_is_empty() -> Result<()> {
        let (_dir, runtime, _active_session) = runtime_with_active_session("friend-mutual-empty")?;
        let store = FakeMutualStore::default();
        let fetcher = ScriptedMutualFetch::new(&[]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;
        assert!(summary.skipped);
        assert!(fetcher.calls().is_empty());
        Ok(())
    }

    #[tokio::test]
    async fn friend_mutual_rate_limit_aborts_the_round_and_trips_the_breaker() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("friend-mutual-ratelimit")?;
        seed_mutual_roster(&runtime, &[("usr_a", "A"), ("usr_b", "B")]);
        let store = FakeMutualStore::default();
        let fetcher = ScriptedMutualFetch::new(&[("usr_a", MutualFetchOutcome::RateLimited)]);
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;

        assert!(summary.rate_limited);
        assert_eq!(fetcher.calls(), vec!["usr_a".to_string()]);
        // 熔断退避窗口内：下一轮整轮跳过。
        let summary = run_friend_mutual_sync(&runtime, &store, &fetcher).await;
        assert!(summary.skipped);
        assert_eq!(fetcher.calls().len(), 1);
        let _ = active_session;
        Ok(())
    }
}
