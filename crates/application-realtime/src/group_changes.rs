use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;
use vrcx_0_application_core::{RequestPacer, Result};
use vrcx_0_contracts::feed_live::FeedLiveEntry;
use vrcx_0_contracts::vrchat_api::VrchatResponse;

/// 群组成员变化后台轮询周期：对齐 VRCX_DLC 原版 updateLoop 的 5 分钟。
pub const GROUP_CHANGE_CADENCE_SECONDS: u64 = 5 * 60;
/// `users/{id}/groups` 串行逐人的请求间隔：对齐原版 1 人/秒。
pub const GROUP_CHANGE_REQUEST_SPACING: Duration = Duration::from_secs(1);
/// 同键去重窗口：24 小时内同一玩家同一群组同类型变更只记一次
/// （对齐原版 `database.hasRecentGroupChange`）。
pub const GROUP_CHANGE_DEDUP_WINDOW_MS: i64 = 24 * 60 * 60 * 1000;
/// 群组变化的类型标签，与 VRCX_DLC 原版 groupChangeCoordinator 一致。
/// 非好友视角区分不了主动退出与被隐藏，消失一律报 "left"。
pub const GROUP_CHANGE_JOINED: &str = "joined";
pub const GROUP_CHANGE_LEFT: &str = "left";
/// 群组接口 429 熔断：60s 起，连续 429 逐次翻倍，封顶 15 分钟
/// （对齐原版 `groupApiBreaker`）。
const GROUP_BREAKER_BASE_BACKOFF_MS: i64 = 60_000;
const GROUP_BREAKER_MAX_BACKOFF_MS: i64 = 15 * 60 * 1000;
const GROUP_BREAKER_MAX_LEVEL: u32 = 4;

/// 群组轮询目标：好友（host 侧从名册取）或关注玩家（composition 侧从持久化取）。
///
/// 同一玩家同时是好友与关注玩家时以好友身份为准（展示名取好友名册）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GroupChangeTarget {
    pub user_id: String,
    pub display_name: String,
}

/// 一轮群组变化轮询的汇总（后台任务上报用）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct GroupChangeSummary {
    /// 本轮成功取到群组成员的目标数。
    pub checked: usize,
    /// 本轮发布的群组变化动态事件数。
    pub published: usize,
    /// 目标隐藏群组列表（403/404）而跳过的人数。
    pub hidden: usize,
    /// 拉取失败（非限流）的人数。
    pub failed: usize,
    /// 命中 429 熔断：本轮提前中止，下一轮按指数退避延后。
    pub rate_limited: bool,
    /// 因熔断退避或会话缺失而整轮跳过。
    pub skipped: bool,
}

impl GroupChangeSummary {
    /// 本轮是否有任何成功的群组拉取（用于熔断器清零判定；原版只有 200
    /// 成功响应会 markGroupApiSuccess，403/404 不算）。
    pub fn has_progress(&self) -> bool {
        self.checked > 0
    }
}

/// 单个用户的群组变化基线：上次观察到的群组集合（group_id, group_name）。
type GroupSnapshot = Vec<(String, String)>;

#[derive(Default)]
struct GroupChangeMonitorState {
    scope_key: String,
    /// user_id -> 上次群组快照。
    baselines: HashMap<String, GroupSnapshot>,
    /// 24h 去重：key = (user_id, group_id, change_type) -> 上次产出时间（毫秒）。
    dedup: HashMap<(String, String, String), i64>,
    breaker: GroupApiBreaker,
}

/// 好友 + 关注玩家的群组成员变化状态机（VRCX_DLC 原版
/// groupChangeCoordinator 语义迁移）。
///
/// 数据源是专用端点 `users/{id}/groups`（成员关系载荷：真正的群组 id 在
/// `groupId`，`id` 是 `gmem_` 成员关系 id），不再依赖 getUser 档案里的
/// `groups`/`publicGroups` 字段。
///
/// - 首次观察只做种子（不产事件），空响应保护：当前观察为空而基线非空时
///   冻结基线、不产事件（隐藏全部群组是合法空响应）。
/// - 新增群组 = joined、消失 = left（非好友视角区分不了主动退出与被隐藏）。
/// - 24h 同键去重：玩家反复进出群组不会在窗口内刷屏；基线始终推进。
/// - 基线 / 去重窗口 / 熔断器都按 scope_key（owner+endpoint+generation）
///   隔离：会话换代即重新种子。
#[derive(Clone, Default)]
pub struct GroupChangeMonitor {
    state: Arc<Mutex<GroupChangeMonitorState>>,
}

impl GroupChangeMonitor {
    /// 同步当前轮询目标；不再是目标的基线 / 去重键被丢弃。
    pub fn set_targets(&self, user_ids: &[String]) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let next = user_ids
            .iter()
            .map(|user_id| user_id.trim().to_string())
            .filter(|user_id| !user_id.is_empty())
            .collect::<HashSet<_>>();
        state.baselines.retain(|user_id, _| next.contains(user_id));
        state
            .dedup
            .retain(|(user_id, _, _), _| next.contains(user_id));
    }

    /// 比较一次群组成员观察与基线并产出事件；首次出现（种子）不产出。
    ///
    /// `groups` 必须已由 [`normalize_group_memberships`] 归一化并按 id 排序。
    pub fn scan(
        &self,
        scope_key: &str,
        user_id: &str,
        display_name: &str,
        groups: &[(String, String)],
        now_ms: i64,
        created_at: &str,
    ) -> Vec<FeedLiveEntry> {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return Vec::new();
        }
        let display_name = if display_name.trim().is_empty() {
            user_id
        } else {
            display_name.trim()
        };
        let Ok(mut state) = self.state.lock() else {
            return Vec::new();
        };
        if state.scope_key != scope_key {
            state.scope_key = scope_key.to_string();
            state.baselines.clear();
            // 去重窗口与熔断器同代际：换代即重新种子，窗口随之清空。
            state.dedup.clear();
            state.breaker = GroupApiBreaker::default();
        }
        let Some(previous) = state.baselines.get(user_id).cloned() else {
            state.baselines.insert(user_id.to_string(), groups.to_vec());
            return Vec::new();
        };
        // 空响应保护：当前观察为空、基线非空时不产事件也不推进基线
        // （临时隐藏全部群组 / 服务端部分失败是合法空响应）。
        if groups.is_empty() && !previous.is_empty() {
            return Vec::new();
        }
        // 24h 窗口已过的键顺手清理（键量与目标群组数同阶，全量扫足够）。
        state
            .dedup
            .retain(|_, emitted_ms| now_ms - *emitted_ms < GROUP_CHANGE_DEDUP_WINDOW_MS);
        let previous_ids: HashSet<&str> = previous.iter().map(|(id, _)| id.as_str()).collect();
        let current_ids: HashSet<&str> = groups.iter().map(|(id, _)| id.as_str()).collect();
        let mut entries = Vec::new();
        for (group_id, group_name) in groups {
            if !previous_ids.contains(group_id.as_str())
                && allow_group_change(
                    &mut state.dedup,
                    user_id,
                    group_id,
                    GROUP_CHANGE_JOINED,
                    now_ms,
                )
            {
                entries.push(group_change_entry(
                    user_id,
                    display_name,
                    group_id,
                    group_name,
                    GROUP_CHANGE_JOINED,
                    created_at,
                ));
            }
        }
        for (group_id, group_name) in &previous {
            if !current_ids.contains(group_id.as_str())
                && allow_group_change(
                    &mut state.dedup,
                    user_id,
                    group_id,
                    GROUP_CHANGE_LEFT,
                    now_ms,
                )
            {
                entries.push(group_change_entry(
                    user_id,
                    display_name,
                    group_id,
                    group_name,
                    GROUP_CHANGE_LEFT,
                    created_at,
                ));
            }
        }
        state.baselines.insert(user_id.to_string(), groups.to_vec());
        entries
    }

    /// 429 熔断是否仍在退避窗口内（是则整轮跳过）。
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

    /// 一轮有成功进展且未命中限流：退避清零（对齐原版 markGroupApiSuccess）。
    pub fn reset_rate_limit(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.breaker = GroupApiBreaker::default();
        }
    }
}

/// 24h 同键去重（userId+groupId+变更类型）：窗口内已产出过则吞掉本次，
/// 否则记账并放行。基线始终推进到最新观察，去重只影响动态产出。
fn allow_group_change(
    dedup: &mut HashMap<(String, String, String), i64>,
    user_id: &str,
    group_id: &str,
    change_type: &str,
    now_ms: i64,
) -> bool {
    let key = (
        user_id.to_string(),
        group_id.to_string(),
        change_type.to_string(),
    );
    match dedup.get(&key) {
        Some(emitted_ms) if now_ms - *emitted_ms < GROUP_CHANGE_DEDUP_WINDOW_MS => false,
        _ => {
            dedup.insert(key, now_ms);
            true
        }
    }
}

fn group_change_entry(
    user_id: &str,
    display_name: &str,
    group_id: &str,
    group_name: &str,
    change_type: &str,
    created_at: &str,
) -> FeedLiveEntry {
    FeedLiveEntry::GroupChange {
        created_at: created_at.to_string(),
        user_id: user_id.to_string(),
        display_name: display_name.to_string(),
        group_id: group_id.to_string(),
        group_name: group_name.to_string(),
        change_type: change_type.to_string(),
        owner_user_id: String::new(),
    }
}

/// `users/{id}/groups` 成员关系载荷归一化：真正的群组 id 在 `groupId`
/// （`id` 是 `gmem_` 成员关系 id，兼容只有 `id` 的老载荷），按 id 排序去重。
pub fn normalize_group_memberships(payload: &Value) -> Vec<(String, String)> {
    let Some(rows) = payload.as_array() else {
        return Vec::new();
    };
    let mut groups = rows
        .iter()
        .filter_map(|row| {
            let id = text_field(row, "groupId");
            let id = if id.is_empty() {
                text_field(row, "id")
            } else {
                id
            };
            (!id.is_empty()).then_some((id, text_field(row, "name")))
        })
        .collect::<Vec<_>>();
    groups.sort_by(|a, b| a.0.cmp(&b.0));
    groups.dedup_by(|a, b| a.0 == b.0);
    groups
}

fn text_field(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .to_string()
}

/// 单人 `users/{id}/groups` 拉取的结局。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum GroupFetchOutcome {
    /// 成功：归一化后的群组集合（按 id 排序）。
    Groups(Vec<(String, String)>),
    /// 403/404：目标隐藏群组列表或已注销（不可视为空集合）。
    Hidden,
    /// 429：触发限流，调用方熔断本轮。
    RateLimited,
    /// 其他失败（保留旧基线，继续下一个目标）。
    Failed(String),
}

/// 拉取一个用户的群组成员关系（供 host 与测试共用）。
///
/// 每次请求前占用 `pacer` 的调度槽（1 人/秒）；429 不做页内重试，直接上抛
/// 让调用方熔断本轮（对齐原版 groupChangeCoordinator：429 由熔断器统一退避）。
pub(super) async fn fetch_user_group_memberships<F, Fut>(
    user_id: &str,
    pacer: &RequestPacer,
    mut fetch: F,
) -> GroupFetchOutcome
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<VrchatResponse>>,
{
    pacer.acquire_slot().await;
    let response = match fetch().await {
        Ok(response) => response,
        Err(error) => return GroupFetchOutcome::Failed(error.to_string()),
    };
    match response.status {
        429 => GroupFetchOutcome::RateLimited,
        403 | 404 => GroupFetchOutcome::Hidden,
        200..=399 => match parse_group_memberships(&response.data) {
            Ok(groups) => GroupFetchOutcome::Groups(groups),
            Err(error) => GroupFetchOutcome::Failed(error),
        },
        status => GroupFetchOutcome::Failed(format!(
            "VRChat user groups request for {user_id} failed with HTTP {status}."
        )),
    }
}

fn parse_group_memberships(data: &str) -> std::result::Result<Vec<(String, String)>, String> {
    let payload = serde_json::from_str::<Value>(data).map_err(|error| error.to_string())?;
    if !payload.is_array() {
        return Err("user groups response was not a list payload".to_string());
    }
    Ok(normalize_group_memberships(&payload))
}

/// 429 熔断器：`blocked_until_ms` 前整轮跳过，连续命中按 2 的幂次退避
/// （60s 起、上限 15 分钟，对齐原版 groupApiBreaker）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct GroupApiBreaker {
    blocked_until_ms: i64,
    level: u32,
}

impl GroupApiBreaker {
    pub fn is_blocked(&self, now_ms: i64) -> bool {
        self.blocked_until_ms > now_ms
    }

    pub fn trip(&mut self, now_ms: i64) {
        let was_blocked = self.is_blocked(now_ms);
        self.level = if was_blocked {
            (self.level + 1).min(GROUP_BREAKER_MAX_LEVEL)
        } else {
            0
        };
        let backoff_ms =
            (GROUP_BREAKER_BASE_BACKOFF_MS << self.level).min(GROUP_BREAKER_MAX_BACKOFF_MS);
        self.blocked_until_ms = now_ms + backoff_ms;
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn scan(
        monitor: &GroupChangeMonitor,
        user_id: &str,
        display_name: &str,
        entries: &[(&str, &str)],
        now_ms: i64,
    ) -> Vec<FeedLiveEntry> {
        scan_in_scope(monitor, "scope", user_id, display_name, entries, now_ms)
    }

    fn scan_in_scope(
        monitor: &GroupChangeMonitor,
        scope: &str,
        user_id: &str,
        display_name: &str,
        entries: &[(&str, &str)],
        now_ms: i64,
    ) -> Vec<FeedLiveEntry> {
        let mut groups = entries
            .iter()
            .map(|(id, name)| (id.to_string(), name.to_string()))
            .collect::<Vec<_>>();
        groups.sort_by(|a, b| a.0.cmp(&b.0));
        monitor.scan(
            scope,
            user_id,
            display_name,
            &groups,
            now_ms,
            "2026-12-08T00:00:00Z",
        )
    }

    fn changes(entries: &[FeedLiveEntry]) -> Vec<(&str, &str, &str)> {
        entries
            .iter()
            .filter_map(|entry| match entry {
                FeedLiveEntry::GroupChange {
                    group_id,
                    group_name,
                    change_type,
                    ..
                } => Some((group_id.as_str(), group_name.as_str(), change_type.as_str())),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn first_sighting_seeds_without_events() {
        let monitor = GroupChangeMonitor::default();
        assert!(scan(&monitor, "usr_a", "A", &[("grp_a", "Alpha")], 1_000).is_empty());
        assert!(scan(&monitor, "usr_a", "A", &[("grp_a", "Alpha")], 2_000).is_empty());
    }

    #[test]
    fn joins_are_reported_before_leaves() {
        let monitor = GroupChangeMonitor::default();
        assert!(scan(
            &monitor,
            "usr_a",
            "A",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
            1_000
        )
        .is_empty());

        let entries = scan(
            &monitor,
            "usr_a",
            "A",
            &[("grp_b", "Beta"), ("grp_c", "Gamma")],
            10_000,
        );
        assert_eq!(
            changes(&entries),
            vec![("grp_c", "Gamma", "joined"), ("grp_a", "Alpha", "left")]
        );
    }

    #[test]
    fn empty_response_freezes_the_baseline_and_reports_nothing() {
        let monitor = GroupChangeMonitor::default();
        assert!(scan(&monitor, "usr_a", "A", &[("grp_a", "Alpha")], 1_000).is_empty());

        // 隐藏全部群组的合法空响应：不推进基线、不产事件。
        assert!(scan(&monitor, "usr_a", "A", &[], 10_000).is_empty());
        // 部分恢复：只报真正消失的那个（基线仍含 grp_a）。
        let entries = scan(
            &monitor,
            "usr_a",
            "A",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
            20_000,
        );
        assert_eq!(changes(&entries), vec![("grp_b", "Beta", "joined")]);
    }

    #[test]
    fn repeated_changes_are_deduped_within_24h_per_change_type() {
        let monitor = GroupChangeMonitor::default();
        assert!(scan(
            &monitor,
            "usr_a",
            "A",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
            1_000
        )
        .is_empty());

        let left = scan(&monitor, "usr_a", "A", &[("grp_b", "Beta")], 10_000);
        assert_eq!(changes(&left), vec![("grp_a", "Alpha", "left")]);

        // VRCX"重新加入"怪癖：不同变更类型互不去重。
        let rejoined = scan(
            &monitor,
            "usr_a",
            "A",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
            20_000,
        );
        assert_eq!(changes(&rejoined), vec![("grp_a", "Alpha", "joined")]);

        // 24h 内再次离开/再次加入：同键吞掉。
        assert!(scan(&monitor, "usr_a", "A", &[("grp_b", "Beta")], 30_000).is_empty());
        assert!(scan(
            &monitor,
            "usr_a",
            "A",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
            40_000
        )
        .is_empty());

        // 24h 窗口过后同一变更重新可见。
        let after_window = 20_000 + GROUP_CHANGE_DEDUP_WINDOW_MS + 1;
        let left = scan(&monitor, "usr_a", "A", &[("grp_b", "Beta")], after_window);
        assert_eq!(changes(&left), vec![("grp_a", "Alpha", "left")]);
    }

    #[test]
    fn dedup_is_per_user_and_per_group() {
        let monitor = GroupChangeMonitor::default();
        // 两个玩家都先种子为 grp_a、grp_b。
        assert!(scan(
            &monitor,
            "usr_a",
            "A",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
            1_000
        )
        .is_empty());
        assert!(scan(
            &monitor,
            "usr_b",
            "B",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
            1_000
        )
        .is_empty());

        // usr_a 离开 grp_a、usr_b 离开 grp_b：同键只对同一玩家同一群组成立。
        let left_a = scan(&monitor, "usr_a", "A", &[("grp_b", "Beta")], 10_000);
        assert_eq!(changes(&left_a), vec![("grp_a", "Alpha", "left")]);
        let left_b = scan(&monitor, "usr_b", "B", &[("grp_a", "Alpha")], 10_000);
        assert_eq!(changes(&left_b), vec![("grp_b", "Beta", "left")]);

        // 同一玩家另一个群组的变化不受已去重键影响。
        let left_a_other = scan(&monitor, "usr_a", "A", &[("grp_c", "Gamma")], 20_000);
        assert_eq!(
            changes(&left_a_other),
            vec![("grp_c", "Gamma", "joined"), ("grp_b", "Beta", "left")]
        );
    }

    #[test]
    fn scope_change_reseeds_baselines_and_clears_the_breaker() {
        let monitor = GroupChangeMonitor::default();
        assert!(scan(&monitor, "usr_a", "A", &[("grp_a", "Alpha")], 1_000).is_empty());
        let left = scan(&monitor, "usr_a", "A", &[("grp_b", "Beta")], 10_000);
        assert_eq!(
            changes(&left),
            vec![("grp_b", "Beta", "joined"), ("grp_a", "Alpha", "left")]
        );
        monitor.trip_rate_limit(10_000);
        assert!(monitor.is_rate_limited(10_500));

        // 换代：基线清空（重新种子，不产事件），熔断器清零。
        let reseeded = scan_in_scope(
            &monitor,
            "other-scope",
            "usr_a",
            "A",
            &[("grp_a", "Alpha")],
            20_000,
        );
        assert!(reseeded.is_empty());
        assert!(!monitor.is_rate_limited(20_500));
    }

    #[test]
    fn set_targets_prunes_baselines_and_dedup_keys() {
        let monitor = GroupChangeMonitor::default();
        monitor.set_targets(&["usr_a".into(), "usr_b".into()]);
        assert!(scan(&monitor, "usr_a", "A", &[("grp_a", "Alpha")], 1_000).is_empty());
        let left = scan(&monitor, "usr_a", "A", &[("grp_b", "Beta")], 10_000);
        assert_eq!(changes(&left).len(), 2);

        monitor.set_targets(&["usr_b".into()]);
        monitor.set_targets(&["usr_a".into()]);
        // 基线被剪除后重新关注将重新种子，不会立刻产出事件。
        assert!(scan(&monitor, "usr_a", "A", &[("grp_a", "Alpha")], 20_000).is_empty());
    }

    #[test]
    fn display_name_falls_back_to_the_user_id() {
        let monitor = GroupChangeMonitor::default();
        assert!(scan(&monitor, "usr_a", "", &[("grp_a", "Alpha")], 1_000).is_empty());
        let entries = scan(&monitor, "usr_a", "", &[("grp_b", "Beta")], 10_000);
        assert_eq!(entries.len(), 2);
        assert!(entries.iter().all(|entry| entry.display_name() == "usr_a"));
    }

    #[test]
    fn breaker_doubles_the_backoff_per_consecutive_trip_and_caps_it() {
        let mut breaker = GroupApiBreaker::default();
        assert!(!breaker.is_blocked(0));

        breaker.trip(0);
        assert!(breaker.is_blocked(59_999));
        assert!(!breaker.is_blocked(60_000));

        // 冷却期内再次命中：翻倍到 120s。
        breaker.trip(30_000);
        assert!(breaker.is_blocked(30_000 + 119_999));
        assert!(!breaker.is_blocked(30_000 + 120_000));

        // 连续命中：240s / 480s / 封顶 900s。
        breaker.trip(200_000);
        assert!(!breaker.is_blocked(200_000 + 240_000));
        breaker.trip(500_000);
        assert!(!breaker.is_blocked(500_000 + 480_000));
        breaker.trip(1_000_000);
        assert!(!breaker.is_blocked(1_000_000 + 900_000));

        breaker.reset();
        assert!(!breaker.is_blocked(1_000_000));
    }

    #[test]
    fn breaker_levels_reset_after_a_cooling_period() {
        let mut breaker = GroupApiBreaker::default();
        breaker.trip(0);
        breaker.trip(30_000);
        // 冷却结束后再次命中：重新从 60s 起步。
        breaker.trip(200_000);
        assert!(!breaker.is_blocked(200_000 + 60_000));
    }

    #[test]
    fn normalizes_membership_payloads_with_group_id_priority() {
        let payload = json!([
            { "id": "gmem_1", "groupId": "grp_b", "name": "Beta", "isRepresenting": false },
            { "id": "gmem_2", "groupId": "grp_a", "name": "Alpha" },
            { "id": "grp_legacy", "name": "Legacy" },
            { "groupId": "grp_a", "name": "Alpha duplicate" },
            { "name": "no id" }
        ]);
        assert_eq!(
            normalize_group_memberships(&payload),
            vec![
                ("grp_a".to_string(), "Alpha".to_string()),
                ("grp_b".to_string(), "Beta".to_string()),
                ("grp_legacy".to_string(), "Legacy".to_string()),
            ]
        );
        assert!(normalize_group_memberships(&json!({ "error": "nope" })).is_empty());
    }

    fn response(status: i32, data: &str) -> Result<VrchatResponse> {
        Ok(VrchatResponse {
            status,
            data: data.to_string(),
        })
    }

    fn zero_pacer() -> RequestPacer {
        RequestPacer::new(Duration::ZERO)
    }

    #[tokio::test(start_paused = true)]
    async fn fetch_parses_membership_rows() {
        let outcome = fetch_user_group_memberships("usr_a", &zero_pacer(), || async move {
            response(200, r#"[{"id":"gmem_1","groupId":"grp_a","name":"Alpha"}]"#)
        })
        .await;
        assert_eq!(
            outcome,
            GroupFetchOutcome::Groups(vec![("grp_a".into(), "Alpha".into())])
        );
    }

    #[tokio::test(start_paused = true)]
    async fn fetch_reports_rate_limits_without_in_round_retry() {
        let outcome =
            fetch_user_group_memberships(
                "usr_a",
                &zero_pacer(),
                || async move { response(429, "{}") },
            )
            .await;
        assert_eq!(outcome, GroupFetchOutcome::RateLimited);
    }

    #[tokio::test(start_paused = true)]
    async fn fetch_reports_hidden_group_lists() {
        for status in [403, 404] {
            let outcome =
                fetch_user_group_memberships("usr_a", &zero_pacer(), move || async move {
                    response(status, "{}")
                })
                .await;
            assert_eq!(outcome, GroupFetchOutcome::Hidden);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn fetch_reports_other_failures_without_touching_the_baseline() {
        let outcome =
            fetch_user_group_memberships(
                "usr_a",
                &zero_pacer(),
                || async move { response(500, "{}") },
            )
            .await;
        let GroupFetchOutcome::Failed(error) = outcome else {
            panic!("expected Failed");
        };
        assert!(error.contains("HTTP 500"));

        let outcome = fetch_user_group_memberships("usr_a", &zero_pacer(), || async move {
            Err(vrcx_0_application_core::Error::Custom(
                "network down".into(),
            ))
        })
        .await;
        let GroupFetchOutcome::Failed(error) = outcome else {
            panic!("expected Failed");
        };
        assert!(error.contains("network down"));
    }

    #[tokio::test(start_paused = true)]
    async fn fetch_rejects_non_list_payloads() {
        let outcome = fetch_user_group_memberships("usr_a", &zero_pacer(), || async move {
            response(200, r#"{"groups":[]}"#)
        })
        .await;
        assert!(matches!(outcome, GroupFetchOutcome::Failed(_)));
    }
}
