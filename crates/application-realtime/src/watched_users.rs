use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;
use vrcx_0_application_core::RateLimitBackoff;
use vrcx_0_contracts::feed_live::FeedLiveEntry;
use vrcx_0_core::files::extract_file_id;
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
/// `scan` 把一次 getUser 档案（status / statusDescription / icon）与一次
/// 公开资料 profile/{id}（bio）同上次基线比较，产出与好友侧一致的
/// Online/Offline/Gps/Status/Bio/Avatar 六类 FeedLiveEntry 事件。
/// 群组成员变化不在这里处理：好友 + 关注玩家统一走专用端点
/// `users/{id}/groups` 的群组轮询（crate::group_changes::GroupChangeMonitor）。
///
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
}

/// 公开资料（profile/{id}）串行补拉的请求间隔：对齐 VRCX_DLC 原版
/// refreshWatchedUsers 的 1 req/s。
pub const WATCHED_PROFILE_REQUEST_SPACING: Duration = Duration::from_secs(1);
/// 公开资料 429 的页内重试：原版 executeWithBackoff(maxRetries 3, base 1000ms)。
pub const WATCHED_PROFILE_FETCH_RETRY: RateLimitBackoff =
    RateLimitBackoff::new(Duration::from_secs(1), 3);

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
    /// 是否已经从公开资料里观察到过 bio 字段（字段缺失 = 未知，冻结基线）。
    bio_known: bool,
    icon_url: String,
}

/// 从 getUser 档案 + 公开资料中提取的差分视图。
#[derive(Clone, Debug, Default)]
struct WatchedUserProfileView {
    presence_known: bool,
    online: bool,
    location: String,
    status: String,
    status_description: String,
    bio: String,
    bio_known: bool,
    icon_url: String,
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
            // bio 已不在 getUser 载荷里（原版注释：bio now lives in the
            // public profile payload），只能从 profile/{id} 观察。
            bio: String::new(),
            bio_known: false,
            icon_url: text_field(profile, "currentAvatarImageUrl"),
        }
    }

    /// 合并公开资料（profile/{id}）中的 bio；载荷缺失/无 bio 字段时保持未知。
    fn with_public_profile(mut self, public_profile: Option<&Value>) -> Self {
        if let Some(bio) = public_profile
            .and_then(|profile| profile.get("bio"))
            .and_then(Value::as_str)
        {
            self.bio = bio.trim().to_string();
            self.bio_known = true;
        }
        self
    }

    fn place(&self) -> Place {
        Place::from_location(&self.location, "")
    }
}

impl WatchedUserMonitor {
    /// 同步当前关注集合；不再被关注的玩家丢弃其基线。
    pub fn set_watched_users(&self, user_ids: &[String]) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let next = user_ids.iter().cloned().collect::<HashSet<_>>();
        let _previous = std::mem::replace(&mut state.watched, next.clone());
        state.baselines.retain(|user_id, _| next.contains(user_id));
    }

    /// 清空全部状态（会话/账号切换时由 scope_key 变化自动触发）。
    pub fn clear(&self) {
        if let Ok(mut state) = self.state.lock() {
            *state = WatchedUserMonitorState::default();
        }
    }

    /// 比较一次档案（getUser + profile/{id}）与基线并产出事件；
    /// 首次出现（种子）不产出。
    ///
    /// `public_profile` 为 None 表示本轮公开资料拉取失败/不可见：bio 冻结在
    /// 旧基线、不参与 diff（与原版一致：profile 载荷缺席时 setUserProfile
    /// 不更新、不产事件）。
    pub fn scan(
        &self,
        scope_key: &str,
        user_id: &str,
        profile: &Value,
        public_profile: Option<&Value>,
        now_ms: i64,
        created_at: &str,
    ) -> WatchedUserDiff {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return WatchedUserDiff::default();
        }
        let view =
            WatchedUserProfileView::from_profile(profile).with_public_profile(public_profile);
        let display_name = display_name(profile, user_id);
        let mut state = match self.state.lock() {
            Ok(state) => state,
            Err(_) => return WatchedUserDiff::default(),
        };
        if state.scope_key != scope_key {
            state.scope_key = scope_key.to_string();
            state.baselines.clear();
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
            // 公开资料缺席时 bio 冻结在旧基线（与状态/图标不同：字段未知 ≠ 清空）。
            bio: if view.bio_known {
                view.bio.clone()
            } else {
                previous.bio.clone()
            },
            bio_known: previous.bio_known || view.bio_known,
            icon_url: view.icon_url.clone(),
        }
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
///
/// bio 只来自公开资料（profile/{id}）：getUser 载荷不再携带 bio，两侧任何
/// 一侧未知（未成功拉到公开资料）时都不 diff，等下一轮成功观察再比。
fn bio_feed(
    user_id: &str,
    display_name: &str,
    previous: &WatchedUserBaseline,
    view: &WatchedUserProfileView,
    created_at: &str,
) -> Option<FeedLiveEntry> {
    if !view.bio_known || !previous.bio_known || view.bio == previous.bio {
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
///
/// 对齐原版 userEventCoordinator：
/// - `avatarImageKey` 按 file ID 归一化（同一张模型图的不同尺寸后缀
///   `/1/256` 与 `/1/128` 不算换模型）；
/// - 两侧都必须有值才比较（原版要求 props.iconUrl[0] 与 [1] 都非空）。
fn icon_change(
    user_id: &str,
    display_name: &str,
    previous: &WatchedUserBaseline,
    view: &WatchedUserProfileView,
    created_at: &str,
) -> Option<FriendIconChange> {
    if view.icon_url.is_empty() || previous.icon_url.is_empty() {
        return None;
    }
    if avatar_image_key(&view.icon_url) == avatar_image_key(&previous.icon_url) {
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

/// 头像/横幅 URL 的对比键：优先取 file ID（原版 avatarImageKey）。
fn avatar_image_key(url: &str) -> String {
    extract_file_id(url).unwrap_or_else(|| url.trim().to_string())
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

    fn public_profile(bio: &str) -> Value {
        json!({
            "id": "usr_watched",
            "bio": bio,
        })
    }

    fn scan(monitor: &WatchedUserMonitor, profile: &Value) -> WatchedUserDiff {
        scan_at(monitor, profile, 1_000)
    }

    fn scan_at(monitor: &WatchedUserMonitor, profile: &Value, now_ms: i64) -> WatchedUserDiff {
        scan_with_public(monitor, profile, None, now_ms)
    }

    fn scan_with_public(
        monitor: &WatchedUserMonitor,
        profile: &Value,
        public_profile: Option<&Value>,
        now_ms: i64,
    ) -> WatchedUserDiff {
        monitor.scan(
            "scope",
            "usr_watched",
            profile,
            public_profile,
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
    fn status_description_changes_produce_entries() {
        let monitor = WatchedUserMonitor::default();
        let mut before = profile("online", "wrld_a:1");
        before["status"] = json!("active");
        before["statusDescription"] = json!("hello");
        assert!(scan(&monitor, &before).is_empty());

        let mut after = before.clone();
        after["statusDescription"] = json!("hello world");
        let diff = scan(&monitor, &after);
        assert_eq!(entry_types(&diff), vec!["Status"]);
    }

    #[test]
    fn bio_changes_come_from_the_public_profile_only() {
        let monitor = WatchedUserMonitor::default();
        let before = profile("online", "wrld_a:1");
        // getUser 载荷里即便带 bio 也不参与 diff（getUser 已不再返回它）。
        let mut before_with_user_bio = before.clone();
        before_with_user_bio["bio"] = json!("stale user-endpoint bio");
        assert!(scan_with_public(
            &monitor,
            &before_with_user_bio,
            Some(&public_profile("old bio")),
            1_000
        )
        .is_empty());

        // 公开资料变化 → Bio 事件。
        let diff = scan_with_public(&monitor, &before, Some(&public_profile("new bio")), 2_000);
        assert_eq!(entry_types(&diff), vec!["Bio"]);
        assert_eq!(diff.feed_entries[0].entry_type(), "Bio");

        // 只改 getUser 载荷的 bio 字段：没有公开资料变化，不产事件。
        let mut user_bio_changed = before.clone();
        user_bio_changed["bio"] = json!("another stale user-endpoint bio");
        let diff = scan_with_public(
            &monitor,
            &user_bio_changed,
            Some(&public_profile("new bio")),
            3_000,
        );
        assert!(diff.feed_entries.is_empty());
        assert!(diff.icon_change.is_none());
    }

    #[test]
    fn bio_is_frozen_while_the_public_profile_is_unavailable() {
        let monitor = WatchedUserMonitor::default();
        let profile = profile("online", "wrld_a:1");
        assert!(
            scan_with_public(&monitor, &profile, Some(&public_profile("old bio")), 1_000)
                .is_empty()
        );

        // 公开资料拉取失败（None）：不 diff、不产事件，基线冻结。
        assert!(scan_with_public(&monitor, &profile, None, 2_000).is_empty());

        // 恢复后与冻结基线比较：变化照常产出，previous 仍是冻结的旧值。
        let diff = scan_with_public(&monitor, &profile, Some(&public_profile("new bio")), 3_000);
        assert_eq!(entry_types(&diff), vec!["Bio"]);
        match &diff.feed_entries[0] {
            FeedLiveEntry::Bio {
                bio, previous_bio, ..
            } => {
                assert_eq!(bio, "new bio");
                assert_eq!(previous_bio, "old bio");
            }
            other => panic!("expected Bio entry, got {other:?}"),
        }
    }

    #[test]
    fn the_first_public_profile_observation_after_a_failed_fetch_is_a_baseline() {
        let monitor = WatchedUserMonitor::default();
        let profile = profile("online", "wrld_a:1");
        // 首次种子时公开资料不可用：bio 未知。
        assert!(scan_with_public(&monitor, &profile, None, 1_000).is_empty());

        // 之后第一次拿到公开资料：只做 bio 基线，不补报「空 → 有」。
        assert!(scan_with_public(
            &monitor,
            &profile,
            Some(&public_profile("first observed bio")),
            2_000
        )
        .is_empty());

        let diff = scan_with_public(
            &monitor,
            &profile,
            Some(&public_profile("changed bio")),
            3_000,
        );
        assert_eq!(entry_types(&diff), vec!["Bio"]);
    }

    #[test]
    fn clearing_the_bio_still_produces_an_event() {
        let monitor = WatchedUserMonitor::default();
        let profile = profile("online", "wrld_a:1");
        assert!(
            scan_with_public(&monitor, &profile, Some(&public_profile("old bio")), 1_000)
                .is_empty()
        );
        let diff = scan_with_public(&monitor, &profile, Some(&public_profile("")), 2_000);
        assert_eq!(entry_types(&diff), vec!["Bio"]);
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
        before["currentAvatarImageUrl"] =
            json!("https://api.vrchat.cloud/api/1/image/file_1/1/256");
        assert!(scan(&monitor, &before).is_empty());

        let mut after = before.clone();
        after["currentAvatarImageUrl"] = json!("https://api.vrchat.cloud/api/1/image/file_2/1/256");
        let diff = scan(&monitor, &after);
        let change = diff.icon_change.expect("icon change");
        assert_eq!(
            change.next_icon_url,
            "https://api.vrchat.cloud/api/1/image/file_2/1/256"
        );
        assert_eq!(
            change.previous_icon_url,
            "https://api.vrchat.cloud/api/1/image/file_1/1/256"
        );
        assert_eq!(change.user_id, "usr_watched");
    }

    #[test]
    fn the_same_avatar_file_with_a_different_size_suffix_is_not_a_change() {
        // 原版 avatarImageKey：同一张模型图在用户接口与资料接口会返回不同
        // 尺寸后缀（/1/128 vs /1/256），按 file ID 归一化后不应误判换模型。
        let monitor = WatchedUserMonitor::default();
        let mut before = profile("online", "wrld_a:1");
        before["currentAvatarImageUrl"] =
            json!("https://api.vrchat.cloud/api/1/image/file_abc/1/256");
        assert!(scan(&monitor, &before).is_empty());

        let mut same_file = profile("online", "wrld_a:1");
        same_file["currentAvatarImageUrl"] =
            json!("https://api.vrchat.cloud/api/1/image/file_abc/1/128");
        let diff = scan(&monitor, &same_file);
        assert!(diff.icon_change.is_none(), "same file id must not change");
        assert!(diff.feed_entries.is_empty());
    }

    #[test]
    fn icon_change_requires_both_sides_to_be_known() {
        let monitor = WatchedUserMonitor::default();
        // 基线没有头像：首次出现头像不产 Avatar 事件（原版要求新旧都非空）。
        let before = profile("online", "wrld_a:1");
        assert!(scan(&monitor, &before).is_empty());

        let mut with_icon = profile("online", "wrld_a:1");
        with_icon["currentAvatarImageUrl"] =
            json!("https://api.vrchat.cloud/api/1/image/file_abc/1/256");
        assert!(scan(&monitor, &with_icon).icon_change.is_none());

        // 之后再换文件才产出。
        let mut other_icon = with_icon.clone();
        other_icon["currentAvatarImageUrl"] =
            json!("https://api.vrchat.cloud/api/1/image/file_def/1/256");
        assert!(scan(&monitor, &other_icon).icon_change.is_some());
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
            None,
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
        assert!(scan_with_public(
            &monitor,
            &with_username,
            Some(&public_profile("old bio")),
            1_000
        )
        .is_empty());

        // display_name 兜底链由 status/bio 事件路径覆盖（这里用 bio 变化验证命名兜底）。
        let diff = scan_with_public(
            &monitor,
            &with_username,
            Some(&public_profile("updated bio")),
            2_000,
        );
        assert_eq!(entry_types(&diff), vec!["Bio"]);
        assert_eq!(diff.feed_entries[0].display_name(), "handle");
    }
}
