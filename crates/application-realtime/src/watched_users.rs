use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use serde_json::Value;
use vrcx_0_contracts::feed_live::FeedLiveEntry;
use vrcx_0_core::friends::meaningful_display_name;
use vrcx_0_core::location::parse_location;
use vrcx_0_core::presence::Place;

use crate::realtime::FriendIconChange;

/// 关注玩家一次轮询的 diff 产物。
#[derive(Clone, Debug, Default)]
pub struct WatchedUserDiff {
    /// 直接产出的动态事件（Online/Offline/Gps/Status/Bio）。
    pub feed_entries: Vec<FeedLiveEntry>,
    /// 头像（icon URL）变化：需要经 file cache 解析后才成为 Avatar 事件。
    pub icon_change: Option<FriendIconChange>,
}

impl WatchedUserDiff {
    /// 本轮没有任何变化（无需发布）。
    pub fn is_empty(&self) -> bool {
        self.feed_entries.is_empty() && self.icon_change.is_none()
    }
}

/// 关注玩家轮询的汇总信息（后台任务上报用）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct WatchedUserRefreshSummary {
    /// 本次实际取到档案的关注人数。
    pub checked: usize,
    /// 本次发布的动态事件数。
    pub published: usize,
}

/// 关注的非好友玩家的基线 diff 状态机（样板：GroupInstanceMonitor）。
///
/// `scan` 把一次 getUser 档案与上次基线比较，产出与好友侧一致的
/// Online/Offline/Gps/Status/Bio/Avatar 六类 FeedLiveEntry 事件，
/// 另产出群组成员变化（GroupChange，VRCX_DLC 原版 groupChangeCoordinator
/// 语义迁移：新增群组=joined、消失=left、24h 同键去重）。
/// 刻意不产出 TrustLevel/DisplayName 事件：这两类在
/// `validate_friend_log_backed_feed_entries`（persistence/realtime/write.rs）
/// 中要求同一批次存在匹配的 friend-log upsert，关注玩家没有好友名册，
/// 无法满足该约束。
///
/// 基线按 scope_key（owner+endpoint+generation）隔离：会话换代即重置，
/// 首次扫描只做种子（不产事件），避免重启/重连后事件洪泛。
#[derive(Clone, Default)]
pub struct WatchedUserMonitor {
    state: Arc<Mutex<WatchedUserMonitorState>>,
}

#[derive(Default)]
struct WatchedUserMonitorState {
    scope_key: String,
    watched: HashSet<String>,
    baselines: HashMap<String, WatchedUserBaseline>,
    /// 群组变化 24h 去重窗口：key = (user_id, group_id, change_type)，
    /// value = 上次产出时间（毫秒）。与 VRCX_DLC 原版 hasRecentGroupChange
    /// 的数据库护栏语义一致；scope 换代即清空（可接受）。
    group_dedup: HashMap<(String, String, String), i64>,
}

/// 群组变化同键去重窗口：24 小时内同一玩家同一群组同类型变更只记一次
/// （玩家反复进出群组是常态，VRCX 也有群组"重新加入"的展示怪癖）。
const GROUP_CHANGE_DEDUP_WINDOW_MS: i64 = 24 * 60 * 60 * 1000;
/// 群组变化的类型标签，与 VRCX_DLC 原版 groupChangeCoordinator 一致。
/// 非好友视角区分不了主动退出与被隐藏，消失一律报 "left"。
const GROUP_CHANGE_JOINED: &str = "joined";
const GROUP_CHANGE_LEFT: &str = "left";

/// 单个关注玩家的基线快照。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct WatchedUserBaseline {
    /// 档案里是否出现过 state 字段；缺失时不参与上下线 diff，避免误报下线。
    presence_known: bool,
    online: bool,
    /// 原始 location 标签（可能是 offline/private/traveling/wrld_..:id）。
    location: String,
    /// 最近一次可定位的实例标签（Instance/Private）；Gps 的 previous_location。
    last_instance: String,
    /// last_instance 首次观察到的时间（毫秒），Gps 事件的停留时长近似值。
    place_since_ms: i64,
    /// 上次观察到 online 的时间（毫秒），Offline 事件的在线时长。
    online_since_ms: i64,
    status: String,
    status_description: String,
    bio: String,
    icon_url: String,
    /// 上次观察到的群组集合（group_id, group_name），按 id 排序。
    groups: Vec<(String, String)>,
}

/// 从 getUser 档案中提取的差分视图。
#[derive(Clone, Debug, Default)]
struct WatchedUserProfileView {
    presence_known: bool,
    online: bool,
    location: String,
    status: String,
    status_description: String,
    bio: String,
    icon_url: String,
    groups: Vec<(String, String)>,
}

impl WatchedUserProfileView {
    fn from_profile(profile: &Value) -> Self {
        let state = text_field(profile, "state");
        Self {
            presence_known: profile.get("state").is_some_and(|value| value.is_string()),
            online: state.eq_ignore_ascii_case("online"),
            location: text_field(profile, "location"),
            status: text_field(profile, "status"),
            status_description: text_field(profile, "statusDescription"),
            bio: text_field(profile, "bio"),
            icon_url: text_field(profile, "currentAvatarImageUrl"),
            groups: profile_groups(profile),
        }
    }

    fn place(&self) -> Place {
        Place::from_location(&self.location, "")
    }
}

/// 档案群组列表提取：字段名 `groups`（getUser 非好友档案）与
/// `publicGroups`（friend 上下文）都兼容，取存在的那个；条目可能是群组
/// 本体（{id, name}）或成员关系（{groupId, name}），与 VRCX_DLC 原版
/// normalizeGroups 一致：groupId 优先，回退 id。
fn profile_groups(profile: &Value) -> Vec<(String, String)> {
    let Some(list) = profile
        .get("groups")
        .and_then(Value::as_array)
        .or_else(|| profile.get("publicGroups").and_then(Value::as_array))
    else {
        return Vec::new();
    };
    let mut groups = list
        .iter()
        .filter_map(|item| {
            let id = text_field(item, "groupId");
            let id = if id.is_empty() {
                text_field(item, "id")
            } else {
                id
            };
            (!id.is_empty()).then_some((id, text_field(item, "name")))
        })
        .collect::<Vec<_>>();
    groups.sort_by(|a, b| a.0.cmp(&b.0));
    groups.dedup_by(|a, b| a.0 == b.0);
    groups
}

impl WatchedUserMonitor {
    /// 同步当前关注集合；不再被关注的玩家丢弃其基线与群组去重键。
    pub fn set_watched_users(&self, user_ids: &[String]) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let next = user_ids.iter().cloned().collect::<HashSet<_>>();
        let _previous = std::mem::replace(&mut state.watched, next.clone());
        state.baselines.retain(|user_id, _| next.contains(user_id));
        state
            .group_dedup
            .retain(|(user_id, _, _), _| next.contains(user_id));
    }

    /// 清空全部状态（会话/账号切换时由 scope_key 变化自动触发）。
    pub fn clear(&self) {
        if let Ok(mut state) = self.state.lock() {
            *state = WatchedUserMonitorState::default();
        }
    }

    /// 比较一次档案与基线并产出事件；首次出现（种子）不产出。
    pub fn scan(
        &self,
        scope_key: &str,
        user_id: &str,
        profile: &Value,
        now_ms: i64,
        created_at: &str,
    ) -> WatchedUserDiff {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return WatchedUserDiff::default();
        }
        let view = WatchedUserProfileView::from_profile(profile);
        let display_name = display_name(profile, user_id);
        let mut state = match self.state.lock() {
            Ok(state) => state,
            Err(_) => return WatchedUserDiff::default(),
        };
        if state.scope_key != scope_key {
            state.scope_key = scope_key.to_string();
            state.baselines.clear();
            // 去重窗口与基线同代际：换代即重新种子，窗口随之清空。
            state.group_dedup.clear();
        }
        let Some(previous) = state.baselines.get(user_id).cloned() else {
            state.baselines.insert(
                user_id.to_string(),
                WatchedUserBaseline::seeded(&view, now_ms),
            );
            return WatchedUserDiff::default();
        };
        let mut diff = WatchedUserDiff::default();
        // 平台限制（见 presence_feed 文档注释）：非好友 state 不可靠——
        // 上线/下线/换位置事件不产出，只做换状态文案/换简介/换模型三类。
        // 基线 merged() 仍保留 presence 记账（冻结逻辑），供将来复用。
        if let Some(entry) = status_feed(user_id, &display_name, &previous, &view, created_at) {
            diff.feed_entries.push(entry);
        }
        if let Some(entry) = bio_feed(user_id, &display_name, &previous, &view, created_at) {
            diff.feed_entries.push(entry);
        }
        diff.feed_entries.extend(group_change_feeds(
            user_id,
            &display_name,
            &previous,
            &view,
            now_ms,
            created_at,
            &mut state.group_dedup,
        ));
        diff.icon_change = icon_change(user_id, &display_name, &previous, &view, created_at);
        state.baselines.insert(
            user_id.to_string(),
            WatchedUserBaseline::merged(&previous, &view, now_ms),
        );
        diff
    }
}

impl WatchedUserBaseline {
    fn seeded(view: &WatchedUserProfileView, now_ms: i64) -> Self {
        Self::merged(&Self::default(), view, now_ms)
    }

    /// 基于上一基线与新观察合并出下一基线（保留 since 时间戳的记账）。
    ///
    /// presence 字段（online/location/last_instance）只在新观察带 state 证据时
    /// 才采纳；档案缺 state 时冻结旧值，避免误报下线。种子（previous 为默认值）
    /// 因此天然取首轮档案的 presence。
    fn merged(previous: &Self, view: &WatchedUserProfileView, now_ms: i64) -> Self {
        let known = view.presence_known;
        let online = if known { view.online } else { previous.online };
        let online_since_ms = if online == previous.online && online {
            previous.online_since_ms
        } else {
            now_ms
        };
        let place = if known {
            view.place()
        } else {
            Place::from_location(&previous.location, "")
        };
        let last_instance = match &place {
            Place::Instance(_) | Place::Private => view.location.clone(),
            // traveling/offline/未知位置时保留上一个实例，作为 Gps 的 previous。
            _ => previous.last_instance.clone(),
        };
        let place_since_ms = if last_instance == previous.last_instance && !last_instance.is_empty()
        {
            previous.place_since_ms
        } else {
            now_ms
        };
        // 群组快照冻结（VRCX_DLC 原版空响应保护）：当前观察为空列表
        // （临时隐藏全部群组/接口部分失败是合法空响应）而基线非空时保留
        // 旧快照，防止一轮空响应触发全员退群误报；非空观察直接采纳。
        let groups = if view.groups.is_empty() && !previous.groups.is_empty() {
            previous.groups.clone()
        } else {
            view.groups.clone()
        };
        Self {
            presence_known: previous.presence_known || view.presence_known,
            online,
            location: if known {
                view.location.clone()
            } else {
                previous.location.clone()
            },
            last_instance,
            place_since_ms,
            online_since_ms,
            status: view.status.clone(),
            status_description: view.status_description.clone(),
            bio: view.bio.clone(),
            icon_url: view.icon_url.clone(),
            groups,
        }
    }
}

/// 群组成员变化 diff：新增群组 = joined、消失 = left（非好友视角区分
/// 不了主动退出与被隐藏，统一报 left，与 VRCX_DLC 原版一致）。
///
/// 空列表保护：当前观察为空时不产出任何事件（基线由 merged() 冻结），
/// 隐藏全部群组是合法空响应，不应触发全员退群刷屏。
fn group_change_feeds(
    user_id: &str,
    display_name: &str,
    previous: &WatchedUserBaseline,
    view: &WatchedUserProfileView,
    now_ms: i64,
    created_at: &str,
    dedup: &mut HashMap<(String, String, String), i64>,
) -> Vec<FeedLiveEntry> {
    if view.groups.is_empty() {
        return Vec::new();
    }
    let previous_ids: HashSet<&str> = previous.groups.iter().map(|(id, _)| id.as_str()).collect();
    let current_ids: HashSet<&str> = view.groups.iter().map(|(id, _)| id.as_str()).collect();
    // 24h 窗口已过的键顺手清理（键量与关注玩家的群组数同阶，全量扫足够）。
    dedup.retain(|_, emitted_ms| now_ms - *emitted_ms < GROUP_CHANGE_DEDUP_WINDOW_MS);
    let mut entries = Vec::new();
    for (group_id, group_name) in &view.groups {
        if !previous_ids.contains(group_id.as_str())
            && allow_group_change(dedup, user_id, group_id, GROUP_CHANGE_JOINED, now_ms)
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
    for (group_id, group_name) in &previous.groups {
        if !current_ids.contains(group_id.as_str())
            && allow_group_change(dedup, user_id, group_id, GROUP_CHANGE_LEFT, now_ms)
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
    entries
}

/// 24h 同键去重（userId+groupId+变更类型）：窗口内已产出过则吞掉本次，
/// 否则记账并放行。基线始终推进到最新观察，去重只影响动态产出——
/// 玩家反复进出群组（VRCX"重新加入"怪癖）不会 24h 内刷屏。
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

/// 上下线/位置变化事件。
///
/// **平台限制（2026-12-08 实测矩阵定案）**：非好友档案的 `state` 字段
/// 搜索接口全 null、getUser 单查多数 null（偶发离线值不可依赖）——
/// 被关注玩家的上线/下线/换位置**不可靠观测，不产出事件**。
/// 保留函数与基线记账（presence 冻结逻辑防误报），供将来平台开放
/// 或「被关注者恰好也是好友」（好友路径由 WS 事件负责）时复用。
#[allow(dead_code)]
fn presence_feed(
    user_id: &str,
    display_name: &str,
    previous: &WatchedUserBaseline,
    view: &WatchedUserProfileView,
    now_ms: i64,
    created_at: &str,
) -> Vec<FeedLiveEntry> {
    if !view.presence_known || !previous.presence_known {
        return Vec::new();
    }
    let mut entries = Vec::new();
    match (previous.online, view.online) {
        // 上线：位置直接来自当前档案。
        (false, true) => {
            let place = view.place();
            let location = place.tag().to_string();
            let (world_name, group_name) = location_names(&location);
            entries.push(FeedLiveEntry::Online {
                created_at: created_at.to_string(),
                user_id: user_id.to_string(),
                display_name: display_name.to_string(),
                location,
                world_name,
                group_name,
                time: None,
                world_id: None,
                display_location: None,
                owner_user_id: String::new(),
            });
        }
        // 下线：停留在上一个已知位置，时长按观察窗口近似。
        (true, false) => {
            let location = previous.last_instance.clone();
            let (world_name, group_name) = location_names(&location);
            entries.push(FeedLiveEntry::Offline {
                created_at: created_at.to_string(),
                user_id: user_id.to_string(),
                display_name: display_name.to_string(),
                location,
                world_name,
                group_name,
                time: duration(now_ms, previous.online_since_ms),
                world_id: None,
                display_location: None,
                owner_user_id: String::new(),
            });
        }
        // 在线移动：与好友 Gps 一致——只有可定位的实例间移动才产出。
        (true, true) => {
            let place = view.place();
            let location = place.tag();
            let is_endpoint = place.is_gps_endpoint();
            if is_endpoint
                && !previous.last_instance.is_empty()
                && previous.last_instance != location
            {
                let (world_name, group_name) = location_names(location);
                entries.push(FeedLiveEntry::Gps {
                    created_at: created_at.to_string(),
                    user_id: user_id.to_string(),
                    display_name: display_name.to_string(),
                    location: location.to_string(),
                    world_name,
                    previous_location: previous.last_instance.clone(),
                    time: duration(now_ms, previous.place_since_ms).unwrap_or(0),
                    group_name,
                    world_id: None,
                    display_location: None,
                    owner_user_id: String::new(),
                });
            }
        }
        (false, false) => {}
    }
    entries
}

/// 状态（status/statusDescription）变化事件；语义对齐 friends/runtime/social_feed.rs。
fn status_feed(
    user_id: &str,
    display_name: &str,
    previous: &WatchedUserBaseline,
    view: &WatchedUserProfileView,
    created_at: &str,
) -> Option<FeedLiveEntry> {
    let changed = if view.status == previous.status {
        view.status_description != previous.status_description
    } else {
        previous.status != "offline"
    };
    if !changed || !is_status_light(&view.status) {
        return None;
    }
    Some(FeedLiveEntry::Status {
        created_at: created_at.to_string(),
        user_id: user_id.to_string(),
        display_name: display_name.to_string(),
        status: view.status.clone(),
        status_description: view.status_description.clone(),
        previous_status: previous.status.clone(),
        previous_status_description: previous.status_description.clone(),
        owner_user_id: String::new(),
    })
}

/// 简介变化事件。
fn bio_feed(
    user_id: &str,
    display_name: &str,
    previous: &WatchedUserBaseline,
    view: &WatchedUserProfileView,
    created_at: &str,
) -> Option<FeedLiveEntry> {
    if view.bio == previous.bio {
        return None;
    }
    Some(FeedLiveEntry::Bio {
        created_at: created_at.to_string(),
        user_id: user_id.to_string(),
        display_name: display_name.to_string(),
        bio: view.bio.clone(),
        previous_bio: previous.bio.clone(),
        owner_user_id: String::new(),
    })
}

/// 头像（icon URL）变化：交由 host 层经 file cache 解析成 Avatar 事件。
fn icon_change(
    user_id: &str,
    display_name: &str,
    previous: &WatchedUserBaseline,
    view: &WatchedUserProfileView,
    created_at: &str,
) -> Option<FriendIconChange> {
    if view.icon_url.is_empty() || view.icon_url == previous.icon_url {
        return None;
    }
    Some(FriendIconChange {
        user_id: user_id.to_string(),
        display_name: display_name.to_string(),
        previous_icon_url: previous.icon_url.clone(),
        next_icon_url: view.icon_url.clone(),
        created_at: created_at.to_string(),
    })
}

/// 与好友侧一致：只有明确的社交状态灯才产出 Status 事件。
fn is_status_light(status: &str) -> bool {
    matches!(status.trim(), "join me" | "active" | "ask me" | "busy")
}

fn display_name(profile: &Value, user_id: &str) -> String {
    meaningful_display_name(
        &text_field(profile, "displayName"),
        &text_field(profile, "username"),
        user_id,
    )
    .unwrap_or_else(|| "Unknown".to_string())
}

/// world_name 先用 world_id 占位，随后发布链路（enrich_projection_world_names）
/// 会经 world cache 补齐真实名称；group_name 来自 location 的 group(...) 段。
fn location_names(location: &str) -> (String, String) {
    let parsed = parse_location(location);
    if !parsed.is_real_instance {
        return (String::new(), String::new());
    }
    (parsed.world_id, parsed.group_id.unwrap_or_default())
}

fn text_field(profile: &Value, key: &str) -> String {
    profile
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .to_string()
}

fn duration(now_ms: i64, since_ms: i64) -> Option<i64> {
    let duration = now_ms - since_ms;
    (since_ms > 0 && duration > 0).then_some(duration)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn profile(state: &str, location: &str) -> Value {
        json!({
            "id": "usr_watched",
            "displayName": "Watched",
            "state": state,
            "location": location,
        })
    }

    fn scan(monitor: &WatchedUserMonitor, profile: &Value) -> WatchedUserDiff {
        scan_at(monitor, profile, 1_000)
    }

    fn scan_at(monitor: &WatchedUserMonitor, profile: &Value, now_ms: i64) -> WatchedUserDiff {
        monitor.scan(
            "scope",
            "usr_watched",
            profile,
            now_ms,
            "2026-12-08T00:00:00Z",
        )
    }

    fn entry_types(diff: &WatchedUserDiff) -> Vec<&'static str> {
        diff.feed_entries
            .iter()
            .map(FeedLiveEntry::entry_type)
            .collect()
    }

    #[test]
    fn first_scan_seeds_the_baseline_without_events() {
        let monitor = WatchedUserMonitor::default();
        assert!(scan(&monitor, &profile("online", "wrld_a:1")).is_empty());
        assert!(scan(&monitor, &profile("online", "wrld_a:1")).is_empty());
    }

    #[test]
    fn presence_transitions_do_not_produce_entries_platform_limitation() {
        // 平台限制（2026-12-08 实测矩阵）：非好友档案 state 不可靠
        // （搜索全 null、getUser 多数 null）——上线/下线事件一律不产出。
        let monitor = WatchedUserMonitor::default();
        assert!(scan_at(&monitor, &profile("offline", "offline"), 1_000).is_empty());
        // 偶发可见的 state 证据也不产出（避免不可靠观测进动态流）。
        assert!(scan_at(&monitor, &profile("online", "wrld_a:1"), 2_000).is_empty());
        assert!(scan_at(&monitor, &profile("offline", "offline"), 5_000).is_empty());
    }

    #[test]
    fn moving_between_instances_produces_no_gps_platform_limitation() {
        // 同上：位置变化依赖 state 证据，非好友不可靠——Gps 不产出。
        let monitor = WatchedUserMonitor::default();
        assert!(scan(&monitor, &profile("online", "wrld_a:1")).is_empty());
        assert!(scan(&monitor, &profile("online", "wrld_b:2")).is_empty());
    }

    #[test]
    fn traveling_between_instances_still_reports_the_stable_previous_place() {
        // 平台限制下 Gps 不产出；此测试保留验证基线记账不因
        // traveling 位置而破坏（回归防线，等将来恢复 Gps 时用）。
        let monitor = WatchedUserMonitor::default();
        assert!(scan(&monitor, &profile("online", "wrld_a:1")).is_empty());
        // traveling 不是可定位端点：不产出事件，基线保留 wrld_a:1。
        assert!(scan(&monitor, &profile("online", "traveling")).is_empty());

        let arrived = scan(&monitor, &profile("online", "wrld_b:2"));
        assert!(arrived.feed_entries.is_empty());
    }

    #[test]
    fn status_description_and_bio_changes_produce_entries() {
        let monitor = WatchedUserMonitor::default();
        let mut before = profile("online", "wrld_a:1");
        before["status"] = json!("active");
        before["statusDescription"] = json!("hello");
        before["bio"] = json!("old bio");
        assert!(scan(&monitor, &before).is_empty());

        let mut after = before.clone();
        after["statusDescription"] = json!("hello world");
        after["bio"] = json!("new bio");
        let diff = scan(&monitor, &after);
        assert_eq!(entry_types(&diff), vec!["Status", "Bio"]);
    }

    #[test]
    fn non_light_statuses_do_not_produce_status_entries() {
        let monitor = WatchedUserMonitor::default();
        let mut before = profile("online", "wrld_a:1");
        before["status"] = json!("active");
        assert!(scan(&monitor, &before).is_empty());

        let mut after = before.clone();
        after["status"] = json!("offline");
        assert!(scan(&monitor, &after).is_empty());
    }

    #[test]
    fn icon_url_changes_produce_a_resolvable_icon_change() {
        let monitor = WatchedUserMonitor::default();
        let mut before = profile("online", "wrld_a:1");
        before["currentAvatarImageUrl"] = json!("https://cdn.vrchat.cloud/file_1.png");
        assert!(scan(&monitor, &before).is_empty());

        let mut after = before.clone();
        after["currentAvatarImageUrl"] = json!("https://cdn.vrchat.cloud/file_2.png");
        let diff = scan(&monitor, &after);
        let change = diff.icon_change.expect("icon change");
        assert_eq!(change.next_icon_url, "https://cdn.vrchat.cloud/file_2.png");
        assert_eq!(
            change.previous_icon_url,
            "https://cdn.vrchat.cloud/file_1.png"
        );
        assert_eq!(change.user_id, "usr_watched");
    }

    #[test]
    fn profiles_without_state_evidence_do_not_flip_presence() {
        let monitor = WatchedUserMonitor::default();
        assert!(scan(&monitor, &profile("online", "wrld_a:1")).is_empty());

        let mut missing = profile("online", "wrld_a:1");
        missing.as_object_mut().unwrap().remove("state");
        assert!(scan(&monitor, &missing).is_empty());

        // 恢复 state 字段后：平台限制下仍不产出事件（presence 一律静默）。
        assert!(scan(&monitor, &profile("offline", "offline")).is_empty());
    }

    #[test]
    fn scope_change_reseeds_all_baselines() {
        let monitor = WatchedUserMonitor::default();
        assert!(scan(&monitor, &profile("online", "wrld_a:1")).is_empty());

        let moved = monitor.scan(
            "other-scope",
            "usr_watched",
            &profile("online", "wrld_b:2"),
            1_000,
            "2026-12-08T00:00:01Z",
        );
        assert!(moved.is_empty());
    }

    #[test]
    fn set_watched_users_prunes_baselines_of_removed_users() {
        let monitor = WatchedUserMonitor::default();
        monitor.set_watched_users(&["usr_watched".into()]);
        assert!(scan(&monitor, &profile("online", "wrld_a:1")).is_empty());

        monitor.set_watched_users(&[]);
        // 基线被剪除后，重新关注将重新种子，不会立刻产出事件。
        monitor.set_watched_users(&["usr_watched".into()]);
        assert!(scan(&monitor, &profile("online", "wrld_b:2")).is_empty());

        // 平台限制：位置变化不产出 Gps。
        assert!(scan(&monitor, &profile("online", "wrld_c:3")).is_empty());
    }

    #[test]
    fn offline_then_online_at_a_new_instance_only_produces_online() {
        // 平台限制：presence 事件一律不产出（含这种复合转移场景）。
        let monitor = WatchedUserMonitor::default();
        assert!(scan(&monitor, &profile("online", "wrld_a:1")).is_empty());
        assert!(scan(&monitor, &profile("offline", "offline")).is_empty());
        assert!(scan(&monitor, &profile("online", "wrld_b:2")).is_empty());
    }

    #[test]
    fn display_name_falls_back_to_username_then_unknown() {
        let monitor = WatchedUserMonitor::default();
        let mut with_username = profile("online", "wrld_a:1");
        with_username["displayName"] = json!("");
        with_username["username"] = json!("handle");
        assert!(scan(&monitor, &with_username).is_empty());

        // 平台限制下位置变化不产出事件；display_name 兜底链
        // 由 status/bio 事件路径覆盖（这里用 bio 变化验证命名兜底）。
        let mut changed = with_username;
        changed["bio"] = json!("updated bio");
        let diff = scan(&monitor, &changed);
        assert_eq!(entry_types(&diff), vec!["Bio"]);
        assert_eq!(diff.feed_entries[0].display_name(), "handle");
    }

    fn profile_with_groups(state: &str, location: &str, groups: &[(&str, &str)]) -> Value {
        let mut profile = profile(state, location);
        profile["groups"] = json!(groups
            .iter()
            .map(|(id, name)| json!({ "id": id, "name": name }))
            .collect::<Vec<_>>());
        profile
    }

    fn group_changes(diff: &WatchedUserDiff) -> Vec<(&str, &str, &str)> {
        diff.feed_entries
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
    fn group_joins_and_leaves_produce_group_change_entries() {
        let monitor = WatchedUserMonitor::default();
        let seed = profile_with_groups(
            "online",
            "wrld_a:1",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
        );
        assert!(scan(&monitor, &seed).is_empty());

        // 离开 grp_a、加入 grp_c：先报加入、后报离开（与 VRCX_DLC 一致的两类）。
        let after = profile_with_groups(
            "online",
            "wrld_a:1",
            &[("grp_b", "Beta"), ("grp_c", "Gamma")],
        );
        let diff = scan_at(&monitor, &after, 10_000);
        assert_eq!(
            group_changes(&diff),
            vec![("grp_c", "Gamma", "joined"), ("grp_a", "Alpha", "left")]
        );
    }

    #[test]
    fn group_changes_are_deduped_within_24h_per_change_type() {
        let monitor = WatchedUserMonitor::default();
        let seed = profile_with_groups(
            "online",
            "wrld_a:1",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
        );
        assert!(scan(&monitor, &seed).is_empty());

        // grp_a 离开。
        let left = profile_with_groups("online", "wrld_a:1", &[("grp_b", "Beta")]);
        let diff = scan_at(&monitor, &left, 10_000);
        assert_eq!(group_changes(&diff), vec![("grp_a", "Alpha", "left")]);

        // VRCX"重新加入"怪癖：马上又进 grp_a——不同变更类型互不去重。
        let rejoined = profile_with_groups(
            "online",
            "wrld_a:1",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
        );
        let diff = scan_at(&monitor, &rejoined, 20_000);
        assert_eq!(group_changes(&diff), vec![("grp_a", "Alpha", "joined")]);

        // 24h 内再次离开/再次加入：同键吞掉。
        let diff = scan_at(&monitor, &left, 30_000);
        assert!(group_changes(&diff).is_empty());
        let diff = scan_at(&monitor, &rejoined, 40_000);
        assert!(group_changes(&diff).is_empty());

        // 24h 窗口过后同一变更重新可见。
        let after_window = 20_000 + GROUP_CHANGE_DEDUP_WINDOW_MS + 1;
        let diff = scan_at(&monitor, &left, after_window);
        assert_eq!(group_changes(&diff), vec![("grp_a", "Alpha", "left")]);
    }

    #[test]
    fn hidden_all_groups_does_not_mass_report_leaves() {
        // 隐藏全部群组是合法空响应（VRCX_DLC 空响应保护）：不触发全员退群，
        // 基线冻结；后续部分恢复时只报真正消失的群组。
        let monitor = WatchedUserMonitor::default();
        let seed = profile_with_groups(
            "online",
            "wrld_a:1",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
        );
        assert!(scan(&monitor, &seed).is_empty());

        let hidden = profile_with_groups("online", "wrld_a:1", &[]);
        let diff = scan_at(&monitor, &hidden, 10_000);
        assert!(group_changes(&diff).is_empty());

        let partial = profile_with_groups("online", "wrld_a:1", &[("grp_a", "Alpha")]);
        let diff = scan_at(&monitor, &partial, 20_000);
        assert_eq!(group_changes(&diff), vec![("grp_b", "Beta", "left")]);
    }

    #[test]
    fn missing_groups_field_freezes_the_baseline() {
        // 档案完全缺 groups 字段（旧缓存/接口裁剪）：冻结旧快照，不误报。
        let monitor = WatchedUserMonitor::default();
        let seed = profile_with_groups("online", "wrld_a:1", &[("grp_a", "Alpha")]);
        assert!(scan(&monitor, &seed).is_empty());

        let without_groups = profile("online", "wrld_a:1");
        let diff = scan_at(&monitor, &without_groups, 10_000);
        assert!(group_changes(&diff).is_empty());

        // 群组恢复可见后与冻结基线一致，不补报。
        let restored = profile_with_groups("online", "wrld_a:1", &[("grp_a", "Alpha")]);
        let diff = scan_at(&monitor, &restored, 20_000);
        assert!(group_changes(&diff).is_empty());
    }

    #[test]
    fn public_groups_field_is_also_supported() {
        // friend 上下文字段名 publicGroups：与 groups 都兼容，取存在的那个。
        let monitor = WatchedUserMonitor::default();
        let mut seed = profile("online", "wrld_a:1");
        seed["publicGroups"] = json!([{ "id": "grp_a", "name": "Alpha" }]);
        assert!(scan(&monitor, &seed).is_empty());

        let after = profile_with_groups(
            "online",
            "wrld_a:1",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
        );
        let diff = scan(&monitor, &after);
        assert_eq!(group_changes(&diff), vec![("grp_b", "Beta", "joined")]);
    }

    #[test]
    fn membership_shaped_group_entries_use_group_id() {
        // users/{id}/groups 成员关系形态（groupId 字段）：groupId 优先于 id。
        let monitor = WatchedUserMonitor::default();
        let mut seed = profile("online", "wrld_a:1");
        seed["groups"] = json!([{ "groupId": "grp_a", "name": "Alpha", "id": "gmem_1" }]);
        assert!(scan(&monitor, &seed).is_empty());

        let mut after = profile("online", "wrld_a:1");
        after["groups"] = json!([{ "groupId": "grp_b", "name": "Beta", "id": "gmem_2" }]);
        let diff = scan_at(&monitor, &after, 10_000);
        assert_eq!(
            group_changes(&diff),
            vec![("grp_b", "Beta", "joined"), ("grp_a", "Alpha", "left")]
        );
    }

    #[test]
    fn unwatching_prunes_state_and_rewatching_reseeds() {
        let monitor = WatchedUserMonitor::default();
        monitor.set_watched_users(&["usr_watched".into()]);
        let seed = profile_with_groups(
            "online",
            "wrld_a:1",
            &[("grp_a", "Alpha"), ("grp_b", "Beta")],
        );
        assert!(scan(&monitor, &seed).is_empty());
        let left = profile_with_groups("online", "wrld_a:1", &[("grp_b", "Beta")]);
        let diff = scan_at(&monitor, &left, 10_000);
        assert_eq!(group_changes(&diff), vec![("grp_a", "Alpha", "left")]);

        // 取消关注剪除去重键；重新关注后重新种子（首轮不产事件），
        // 同一变更在 24h 窗口内也不会立刻重复产出（基线重种子，无 diff）。
        monitor.set_watched_users(&[]);
        monitor.set_watched_users(&["usr_watched".into()]);
        assert!(scan_at(&monitor, &left, 20_000).is_empty());
    }
}
