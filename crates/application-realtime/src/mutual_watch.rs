use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use vrcx_0_application_core::RateLimitBackoff;
use vrcx_0_contracts::feed_live::FeedLiveEntry;

/// 一次关注玩家 mutual 比对轮询的汇总（后台任务上报用）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct MutualWatchSummary {
    /// 本次成功拉到 mutual 列表的关注人数。
    pub checked: usize,
    /// 本次发布的「成为共同好友」动态事件数。
    pub published: usize,
    /// 目标隐藏 mutual 列表（403/404）而跳过的人数。
    pub opted_out: usize,
    /// 拉取失败（非限流）的人数。
    pub failed: usize,
    /// 命中 429 熔断：本轮提前中止，下一轮按指数退避延后。
    pub rate_limited: bool,
    /// 因熔断退避或会话缺失而整轮跳过。
    pub skipped: bool,
}

impl MutualWatchSummary {
    /// 本轮是否有任何成功的拉取（用于熔断器的清零判定）。
    pub fn has_progress(&self) -> bool {
        self.checked > 0 || self.opted_out > 0
    }
}

/// mutual 端点单次分页拉取的退避参数（对齐 mutual_graph_fetch：500ms 起、2 次重试）。
pub const MUTUAL_FETCH_RETRY: RateLimitBackoff =
    RateLimitBackoff::new(Duration::from_millis(500), 2);
/// mutual 端点分页大小（对齐 mutual_graph_fetch）。
pub const MUTUAL_FETCH_PAGE_SIZE: i32 = 100;
/// mutual 端点最大分页数（对齐 mutual_graph_fetch 的 50 页上限）。
pub const MUTUAL_FETCH_MAX_PAGES: usize = 50;
/// 关注玩家 mutual 比对轮询周期：低频访问限流重灾区端点（原版 30min 最旧优先）。
pub const MUTUAL_WATCH_CADENCE_SECONDS: u64 = 15 * 60;
/// 串行逐人拉取的请求间隔（原版限速 1 人/秒；分页翻页同样受此节流）。
pub const MUTUAL_FETCH_REQUEST_SPACING: Duration = Duration::from_secs(1);
/// 429 熔断的基础退避：一个轮询周期起步，指数翻倍，封顶 8 个周期。
const MUTUAL_BREAKER_BASE_BACKOFF_MS: i64 = (MUTUAL_WATCH_CADENCE_SECONDS as i64) * 1000;
const MUTUAL_BREAKER_MAX_BACKOFF_MS: i64 = MUTUAL_BREAKER_BASE_BACKOFF_MS * 8;
/// VRChat 对 mutual 好友行的占位空 id（对齐 mutual_graph_fetch 的过滤规则）。
const MUTUAL_EMPTY_USER_ID: &str = "usr_00000000-0000-0000-0000-000000000000";
/// 一天的毫秒数（事件清理节流）。
const MILLIS_PER_DAY: i64 = 24 * 60 * 60 * 1000;

/// 单个关注玩家的 mutual 基线快照。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct WatchedMutualBaseline {
    /// 已知共同好友（关注玩家 mutual ∩ 我的好友）的 id 集合。
    mutual_friend_ids: HashSet<String>,
    /// 最近一次成功比对的时间（ISO-8601），供档案查询展示。
    refreshed_at: String,
}

#[derive(Default)]
struct MutualWatchStateInner {
    scope_key: String,
    watched: HashSet<String>,
    baselines: HashMap<String, WatchedMutualBaseline>,
    breaker: MutualWatchBreaker,
}

/// 好友 mutual 周期同步的跨 tick 状态（429 熔断 + 事件清理节流）。
///
/// 与关注玩家比对的状态完全隔离：两条特征命中同一个 429 限流端点，但节奏与
/// 退避基数不同（好友同步的退避基数是配置的同步间隔），互相不应牵连。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct FriendMutualSyncState {
    blocked_until_ms: i64,
    consecutive_trips: u32,
    last_event_cleanup_ms: i64,
}

/// 关注玩家共同好友比对的状态机（样板：WatchedUserMonitor）。
///
/// 基线与熔断器都按 scope_key（owner+endpoint+generation）隔离：会话换代即
/// 重置，首次比对只做种子（不产事件），避免重启/重连后事件洪泛。
/// 429 熔断状态跨 tick 存在于本结构：命中即整轮中止，下一轮按指数退避延后。
#[derive(Clone, Default)]
pub struct MutualWatchMonitor {
    state: Arc<Mutex<MutualWatchStateInner>>,
    friend_sync: Arc<Mutex<FriendMutualSyncState>>,
}

impl MutualWatchMonitor {
    /// 同步当前关注集合；不再被关注的玩家丢弃其基线。
    pub fn set_watched_users(&self, user_ids: &[String]) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let next = user_ids.iter().cloned().collect::<HashSet<_>>();
        state.watched = next.clone();
        state.baselines.retain(|user_id, _| next.contains(user_id));
    }

    /// 计算一次成功拉取中「新出现」的共同好友（不改动基线）。
    ///
    /// 首次出现（种子）不产出；之后与基线做差集，新成为的 id 按字典序返回。
    /// 共同好友消失不产出事件（与原版一致，只报成为），但基线在
    /// `commit_mutuals` 时跟随最新观测，unfriend 后再次成为好友会再次产出。
    pub fn gained_mutuals(
        &self,
        scope_key: &str,
        user_id: &str,
        mutual_friend_ids: &BTreeSet<String>,
    ) -> Vec<String> {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return Vec::new();
        }
        let Ok(state) = self.state.lock() else {
            return Vec::new();
        };
        if state.scope_key != scope_key || !state.baselines.contains_key(user_id) {
            return Vec::new();
        }
        let Some(previous) = state.baselines.get(user_id) else {
            return Vec::new();
        };
        mutual_friend_ids
            .iter()
            .filter(|friend_id| !previous.mutual_friend_ids.contains(*friend_id))
            .cloned()
            .collect()
    }

    /// 提交一次成功拉取后的完整共同好友集合（种子或更新基线）。
    pub fn commit_mutuals(
        &self,
        scope_key: &str,
        user_id: &str,
        mutual_friend_ids: &BTreeSet<String>,
        refreshed_at: &str,
    ) {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return;
        }
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        if state.scope_key != scope_key {
            state.scope_key = scope_key.to_string();
            state.baselines.clear();
            state.breaker = MutualWatchBreaker::default();
        }
        state.baselines.insert(
            user_id.to_string(),
            WatchedMutualBaseline {
                mutual_friend_ids: mutual_friend_ids.iter().cloned().collect(),
                refreshed_at: refreshed_at.to_string(),
            },
        );
    }

    /// 429 熔断是否仍在退避窗口内（是则本轮整体跳过）。
    pub fn is_rate_limited(&self, now_ms: i64) -> bool {
        self.state
            .lock()
            .map(|state| state.breaker.is_blocked(now_ms))
            .unwrap_or(false)
    }

    /// 命中 429：本轮中止，下一轮按指数退避延后（连续命中逐次翻倍）。
    pub fn trip_rate_limit(&self, now_ms: i64) {
        if let Ok(mut state) = self.state.lock() {
            state.breaker.trip(now_ms);
        }
    }

    /// 一轮有成功进展且未命中限流：退避清零。
    pub fn reset_rate_limit(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.breaker = MutualWatchBreaker::default();
        }
    }

    /// 档案查询（数据通路）：目标为关注玩家时的共同好友快照。
    pub fn mutual_friend_snapshot(
        &self,
        scope_key: &str,
        user_id: &str,
    ) -> Option<(Vec<String>, String)> {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return None;
        }
        let state = self.state.lock().ok()?;
        if state.scope_key != scope_key {
            return None;
        }
        let baseline = state.baselines.get(user_id)?;
        let mut mutual_friend_ids = baseline
            .mutual_friend_ids
            .iter()
            .cloned()
            .collect::<Vec<_>>();
        mutual_friend_ids.sort();
        Some((mutual_friend_ids, baseline.refreshed_at.clone()))
    }

    /// 档案查询（数据通路）：目标为我的好友时，把该好友记为共同好友的
    /// 关注玩家列表（双向可见的反向索引）。
    pub fn watched_mutual_users_of(&self, scope_key: &str, friend_id: &str) -> Vec<String> {
        let friend_id = friend_id.trim();
        if friend_id.is_empty() {
            return Vec::new();
        }
        let Ok(state) = self.state.lock() else {
            return Vec::new();
        };
        if state.scope_key != scope_key {
            return Vec::new();
        }
        let mut watchers = state
            .baselines
            .iter()
            .filter(|(_, baseline)| baseline.mutual_friend_ids.contains(friend_id))
            .map(|(user_id, _)| user_id.clone())
            .collect::<Vec<_>>();
        watchers.sort();
        watchers
    }

    /// 好友 mutual 同步的 429 熔断是否仍在退避窗口内。
    pub fn friend_sync_is_rate_limited(&self, now_ms: i64) -> bool {
        self.friend_sync
            .lock()
            .map(|state| state.blocked_until_ms > now_ms)
            .unwrap_or(false)
    }

    /// 好友 mutual 同步命中 429：整轮中止，下一轮按指数退避延后。
    ///
    /// `base_backoff_ms` 取一个同步间隔（配置可调），连续命中逐次翻倍，
    /// 封顶 8 个间隔。
    pub fn friend_sync_trip_rate_limit(&self, now_ms: i64, base_backoff_ms: i64) {
        let Ok(mut state) = self.friend_sync.lock() else {
            return;
        };
        let base_backoff_ms = base_backoff_ms.max(1);
        let shift = state.consecutive_trips.min(3);
        let backoff_ms = (base_backoff_ms << shift).min(base_backoff_ms.saturating_mul(8));
        state.blocked_until_ms = now_ms + backoff_ms;
        state.consecutive_trips = state.consecutive_trips.saturating_add(1);
    }

    /// 好友 mutual 同步一轮有成功进展且未命中限流：退避清零。
    pub fn friend_sync_reset_rate_limit(&self) {
        if let Ok(mut state) = self.friend_sync.lock() {
            state.blocked_until_ms = 0;
            state.consecutive_trips = 0;
        }
    }

    /// 事件保留清理是否到期（每天最多一次）。
    pub fn friend_sync_cleanup_due(&self, now_ms: i64) -> bool {
        self.friend_sync
            .lock()
            .map(|state| {
                state.last_event_cleanup_ms <= 0
                    || now_ms - state.last_event_cleanup_ms >= MILLIS_PER_DAY
            })
            .unwrap_or(false)
    }

    /// 记录一次事件清理的时刻（失败时不要调用，下一轮重试）。
    pub fn friend_sync_mark_cleanup(&self, now_ms: i64) {
        if let Ok(mut state) = self.friend_sync.lock() {
            state.last_event_cleanup_ms = now_ms;
        }
    }
}

/// 429 熔断器：`blocked_until_ms` 前整轮跳过，连续命中按 2 的幂次退避。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct MutualWatchBreaker {
    blocked_until_ms: i64,
    consecutive_trips: u32,
}

impl MutualWatchBreaker {
    pub fn is_blocked(&self, now_ms: i64) -> bool {
        self.blocked_until_ms > now_ms
    }

    pub fn trip(&mut self, now_ms: i64) {
        let shift = self.consecutive_trips.min(3);
        let backoff_ms =
            (MUTUAL_BREAKER_BASE_BACKOFF_MS << shift).min(MUTUAL_BREAKER_MAX_BACKOFF_MS);
        self.blocked_until_ms = now_ms + backoff_ms;
        self.consecutive_trips += 1;
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

/// 「{关注玩家} 与 {我的好友} 成为了好友」动态事件。
pub fn mutual_friend_feed_entry(
    watched_user_id: &str,
    watched_display_name: &str,
    friend_user_id: &str,
    friend_display_name: &str,
    created_at: &str,
) -> FeedLiveEntry {
    FeedLiveEntry::MutualFriend {
        created_at: created_at.to_string(),
        user_id: watched_user_id.to_string(),
        display_name: watched_display_name.to_string(),
        friend_id: friend_user_id.to_string(),
        friend_display_name: friend_display_name.to_string(),
        owner_user_id: String::new(),
    }
}

/// mutual 端点响应行 → 好友 id（跳过占位空 id，对齐 mutual_graph_fetch）。
pub fn mutual_row_friend_id(row: &serde_json::Value) -> Option<String> {
    let id = row
        .get("id")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    (!id.is_empty() && id != MUTUAL_EMPTY_USER_ID).then(|| id.to_string())
}

/// 基线隔离键：owner+endpoint+generation（与 watched_users 的 scope_key 语义一致，
/// 换账号/换端点/换会话代际都会重置基线与熔断状态）。
pub fn mutual_watch_scope_key(
    owner_user_id: &vrcx_0_core::OwnerId,
    endpoint: &str,
    generation: u64,
) -> String {
    format!(
        "{}\u{1f}{}\u{1f}{}",
        owner_user_id.as_str().trim(),
        endpoint,
        generation
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn ids(values: &[&str]) -> BTreeSet<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    fn monitor_with_seed() -> MutualWatchMonitor {
        let monitor = MutualWatchMonitor::default();
        monitor.commit_mutuals(
            "scope",
            "usr_watched",
            &ids(&["usr_a"]),
            "2026-12-08T00:00:00Z",
        );
        monitor
    }

    #[test]
    fn first_commit_seeds_the_baseline_without_events() {
        let monitor = MutualWatchMonitor::default();
        assert!(monitor
            .gained_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"]))
            .is_empty());
        monitor.commit_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"]), "t0");
        // 种子后同样的集合不再产出。
        assert!(monitor
            .gained_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"]))
            .is_empty());
    }

    #[test]
    fn newly_gained_mutuals_are_reported_once() {
        let monitor = monitor_with_seed();
        assert_eq!(
            monitor.gained_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"])),
            vec!["usr_b".to_string()]
        );
        // 发布成功后才提交：提交后同样的集合不再产出。
        monitor.commit_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"]), "t1");
        assert!(monitor
            .gained_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"]))
            .is_empty());
    }

    #[test]
    fn gained_ids_keep_a_stable_lexicographic_order() {
        let monitor = monitor_with_seed();
        assert_eq!(
            monitor.gained_mutuals("scope", "usr_watched", &ids(&["usr_c", "usr_b", "usr_a"])),
            vec!["usr_b".to_string(), "usr_c".to_string()]
        );
    }

    #[test]
    fn disappearing_mutuals_do_not_report_but_reappearing_ones_do() {
        let monitor = monitor_with_seed();
        // usr_a 消失：不产出，也不报错。
        assert!(monitor
            .gained_mutuals("scope", "usr_watched", &ids(&[]))
            .is_empty());
        monitor.commit_mutuals("scope", "usr_watched", &ids(&[]), "t1");
        // usr_a 再次成为共同好友：重新产出（基线跟随最新观测）。
        assert_eq!(
            monitor.gained_mutuals("scope", "usr_watched", &ids(&["usr_a"])),
            vec!["usr_a".to_string()]
        );
    }

    #[test]
    fn failed_fetches_keep_the_previous_baseline_intact() {
        // 拉取失败（未 commit）时基线不动：下一轮成功比对仍以旧基线为准，
        // 不会把失败期间攒下的变化误报成新事件。
        let monitor = monitor_with_seed();
        assert_eq!(
            monitor.gained_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"])),
            vec!["usr_b".to_string()]
        );
        // 未 commit（模拟失败/隐藏），再比一次结果一致。
        assert_eq!(
            monitor.gained_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"])),
            vec!["usr_b".to_string()]
        );
    }

    #[test]
    fn scope_change_reseeds_baselines_and_resets_the_breaker() {
        let monitor = MutualWatchMonitor::default();
        monitor.commit_mutuals(
            "scope",
            "usr_watched",
            &ids(&["usr_a", "usr_b"]),
            "2026-12-08T00:00:00Z",
        );
        monitor.trip_rate_limit(1_000);
        assert!(monitor.is_rate_limited(1_500));

        // 换代后新 scope 全部重新种子：新提交只有 usr_a。
        monitor.commit_mutuals("other-scope", "usr_watched", &ids(&["usr_a"]), "t0");
        // 旧 scope 的基线（a+b）已丢弃——usr_b 在新 scope 里重新算「新成为」。
        assert_eq!(
            monitor.gained_mutuals("other-scope", "usr_watched", &ids(&["usr_a", "usr_b"])),
            vec!["usr_b".to_string()]
        );
        // 熔断器随 scope 切换清零。
        assert!(!monitor.is_rate_limited(1_500));
        // 旧 scope 的基线已被丢弃：回去比对按重新种子处理（不产出）。
        assert!(monitor
            .gained_mutuals("scope", "usr_watched", &ids(&["usr_b"]))
            .is_empty());
    }

    #[test]
    fn set_watched_users_prunes_baselines() {
        let monitor = monitor_with_seed();
        monitor.set_watched_users(&["usr_watched".into()]);
        monitor.set_watched_users(&["usr_other".into()]);
        // usr_watched 基线被剪除后重新种子，不立刻产出。
        assert!(monitor
            .gained_mutuals("scope", "usr_watched", &ids(&["usr_a", "usr_b"]))
            .is_empty());
    }

    #[test]
    fn breaker_doubles_the_backoff_per_consecutive_trip_and_caps_it() {
        let mut breaker = MutualWatchBreaker::default();
        assert!(!breaker.is_blocked(0));

        breaker.trip(0);
        assert!(breaker.is_blocked(MUTUAL_BREAKER_BASE_BACKOFF_MS - 1));
        assert!(!breaker.is_blocked(MUTUAL_BREAKER_BASE_BACKOFF_MS));

        breaker.trip(0);
        assert!(breaker.is_blocked(2 * MUTUAL_BREAKER_BASE_BACKOFF_MS - 1));
        assert!(!breaker.is_blocked(2 * MUTUAL_BREAKER_BASE_BACKOFF_MS));

        breaker.trip(0);
        breaker.trip(0);
        breaker.trip(0);
        // 连续第 5 次命中：退避封顶在 8 个周期。
        assert!(breaker.is_blocked(MUTUAL_BREAKER_MAX_BACKOFF_MS - 1));
        assert!(!breaker.is_blocked(MUTUAL_BREAKER_MAX_BACKOFF_MS));
        breaker.trip(0);
        breaker.trip(0);
        assert!(!breaker.is_blocked(MUTUAL_BREAKER_MAX_BACKOFF_MS + 1));

        breaker.reset();
        assert!(!breaker.is_blocked(1));
    }

    #[test]
    fn snapshot_and_reverse_lookup_power_the_user_dialog() {
        let monitor = MutualWatchMonitor::default();
        monitor.commit_mutuals("scope", "usr_w1", &ids(&["usr_a", "usr_b"]), "t0");
        monitor.commit_mutuals("scope", "usr_w2", &ids(&["usr_b"]), "t1");

        let (mutuals, refreshed_at) = monitor
            .mutual_friend_snapshot("scope", "usr_w1")
            .expect("watched user snapshot");
        assert_eq!(mutuals, vec!["usr_a".to_string(), "usr_b".to_string()]);
        assert_eq!(refreshed_at, "t0");

        assert_eq!(
            monitor.watched_mutual_users_of("scope", "usr_b"),
            vec!["usr_w1".to_string(), "usr_w2".to_string()]
        );
        assert_eq!(
            monitor.watched_mutual_users_of("scope", "usr_a"),
            vec!["usr_w1".to_string()]
        );
        assert!(monitor
            .watched_mutual_users_of("scope", "usr_missing")
            .is_empty());
        assert!(monitor
            .mutual_friend_snapshot("scope", "usr_missing")
            .is_none());
        // scope 不匹配时不返回任何数据。
        assert!(monitor
            .mutual_friend_snapshot("other-scope", "usr_w1")
            .is_none());
        assert!(monitor
            .watched_mutual_users_of("other-scope", "usr_b")
            .is_empty());
    }

    #[test]
    fn feed_entry_carries_both_sides_of_the_new_friendship() {
        let entry = mutual_friend_feed_entry(
            "usr_watched",
            "Watched",
            "usr_friend",
            "Friend",
            "2026-12-08T00:00:00Z",
        );
        assert_eq!(entry.entry_type(), "MutualFriend");
        assert_eq!(entry.user_id(), "usr_watched");
        assert_eq!(entry.display_name(), "Watched");
        assert_eq!(entry.location(), "usr_friend");
        assert_eq!(entry.search_fields(), vec!["Watched", "Friend"]);
        let row = vrcx_0_contracts::feed::FeedRowOutput::from(&entry);
        assert_eq!(row.friend_id.as_deref(), Some("usr_friend"));
        assert_eq!(row.friend_display_name.as_deref(), Some("Friend"));
        assert_eq!(row.location.as_deref(), Some("usr_friend"));
    }

    #[test]
    fn mutual_row_ids_skip_the_placeholder_user() {
        use serde_json::json;
        assert_eq!(
            mutual_row_friend_id(&json!({ "id": " usr_a " })),
            Some("usr_a".to_string())
        );
        assert_eq!(
            mutual_row_friend_id(&json!({ "id": MUTUAL_EMPTY_USER_ID })),
            None
        );
        assert_eq!(mutual_row_friend_id(&json!({ "id": " " })), None);
        assert_eq!(mutual_row_friend_id(&json!({})), None);
    }

    #[test]
    fn request_spacing_matches_the_original_one_per_second_budget() {
        assert_eq!(MUTUAL_FETCH_REQUEST_SPACING, Duration::from_secs(1));
        assert_eq!(MUTUAL_WATCH_CADENCE_SECONDS, 900);
    }
}
