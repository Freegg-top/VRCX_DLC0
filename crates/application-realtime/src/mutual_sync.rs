//! 好友 mutual（共同好友）同步的纯逻辑：批次选择、diff 规则、事件键规范化。
//!
//! 语义逐条对齐 VRCX_DLC 原版 `mutualSyncBatch.js` / `mutualEvents.js`
//! （后台周期同步：按 `last_fetched_at` 最旧优先抓一批我的好友的 mutual 列表，
//! 与库里的旧边做 diff，产出成为/解除/关闭展示三类事件）。
//!
//! 本模块只做纯计算，不碰网络与数据库：
//! - [`select_mutual_sync_batch`]：批选择（常规最旧优先 + opted-out 低频重试，
//!   正常候选满批时仍给重试保留 1 席）。
//! - [`compute_mutual_events`]：边 diff（5 条消失规则、新增规则、opted-out
//!   恢复例外、当日同键去重、(A,B)/(B,A) 规范化）。
//! - [`MutualSyncStore`]：持久层端口（host 侧注入，避免 application-realtime
//!   直接依赖 persistence）。

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, NaiveDateTime, Utc};
use vrcx_0_application_core::Result;
use vrcx_0_contracts::feed_live::FeedLiveEntry;
use vrcx_0_core::OwnerId;

/// 配置键：共同好友同步间隔（分钟），0 = 关闭。
pub const MUTUAL_SYNC_CONFIG_KEY: &str = "mutualSyncIntervalMinutes";
/// 默认同步间隔（分钟）。原版 30 分钟被用户反馈「不实时」，这里取 5 分钟。
pub const DEFAULT_MUTUAL_SYNC_INTERVAL_MINUTES: i64 = 5;
/// 配置上限（分钟），对齐原版设置项 max=1440（24 小时）。
pub const MUTUAL_SYNC_INTERVAL_MINUTES_MAX: i64 = 1440;
/// 每批抓取的好友数。原版 8 在好友较多时轮转周期长达数小时，这里放宽到 25。
pub const MUTUAL_SYNC_BATCH_SIZE: usize = 25;
/// 批内限速：5 req/s（原版 `createRateLimiter({limitPerInterval: 5, intervalMs: 1000})`）。
pub const MUTUAL_SYNC_REQUEST_SPACING: std::time::Duration = std::time::Duration::from_millis(200);
/// opted-out 好友的低频重试窗口：距首次检测 ≥ 24h 才重试一次。
pub const MUTUAL_SYNC_OPT_OUT_RETRY_MS: i64 = 24 * 60 * 60 * 1000;
/// 单轮补抓上限（对齐原版 `refetchIds.slice(0, BATCH_SIZE)`）。
pub const MUTUAL_SYNC_MAX_REFETCH: usize = MUTUAL_SYNC_BATCH_SIZE;
/// 事件保留天数（清理 180 天前的共同好友动态）。
pub const MUTUAL_SYNC_EVENT_RETENTION_DAYS: i64 = 180;

/// 配置原始值 → 同步间隔。`0` = 关闭返回 `None`；缺省/非法值回落到默认 5 分钟；
/// 超过上限按 1440 截断（与原版设置项范围一致）。
pub fn mutual_sync_interval_minutes_from_config(raw: Option<&str>) -> Option<u64> {
    let minutes = raw
        .map(str::trim)
        .filter(|raw| !raw.is_empty())
        .and_then(|raw| raw.parse::<i64>().ok())
        .unwrap_or(DEFAULT_MUTUAL_SYNC_INTERVAL_MINUTES);
    mutual_sync_interval_minutes(minutes)
}

/// 数值 → 同步间隔：`<= 0` 视为关闭，其余按上限截断。
pub fn mutual_sync_interval_minutes(minutes: i64) -> Option<u64> {
    if minutes <= 0 {
        return None;
    }
    Some(minutes.min(MUTUAL_SYNC_INTERVAL_MINUTES_MAX) as u64)
}

/// B 数据视为「新鲜」的窗口 = max(2 × 同步间隔, 轮转周期)。
///
/// 轮转周期 = 同步间隔 × ceil(好友数 / 批大小)：窗口小于轮转周期会把「刚好
/// 轮到」的 B 误判成数据过旧，解除事件永远等不到双方新鲜。
pub fn mutual_sync_freshness_ms(
    interval_minutes: u64,
    friend_count: usize,
    batch_size: usize,
) -> i64 {
    let interval_ms = (interval_minutes.max(1) as i64) * 60_000;
    let batch_size = batch_size.max(1);
    let rotation_rounds = friend_count.div_ceil(batch_size).max(1) as i64;
    (2 * interval_ms).max(interval_ms * rotation_rounds)
}

/// 单个列表所有者的同步元数据（持久层行的业务视图）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MutualSyncMeta {
    /// 列表所有者（我的好友）。
    pub owner_id: String,
    /// 最近一次成功抓取时间（ISO-8601）；opt-out / 失败不推进。
    pub last_fetched_at: Option<String>,
    /// mutual 端点返回 403/404：对方关闭共同好友展示。
    pub opted_out: bool,
    /// 首次检测到 opt-out 的时间，用于低频重试窗口。
    pub opt_out_detected_at: Option<String>,
    /// 是否已有边基线（成功抓取过，哪怕列表为空）。
    pub has_baseline: bool,
}

/// 批次里的一项。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MutualSyncBatchEntry {
    pub owner_id: String,
    pub last_fetched_at: Option<String>,
    /// 该槽位是 opted-out 低频重试（重试成功即恢复，失败继续保持冻结）。
    pub is_opt_out_retry: bool,
}

/// 按 `last_fetched_at` 最旧优先选择一批 owner。
///
/// - 未 opted-out：按最后抓取时间升序（从未抓过的排最前）。
/// - opted-out：仅当距首次检测 ≥ `opt_out_retry_ms` 时纳入低频重试，
///   每批最多 1 个，且**正常候选满批时仍保留 1 个重试席位**——否则对方
///   重新开放展示后永远排不进批次。
/// - 同时间戳按 id 升序，保证结果确定（原版依赖 Map 插入序，这里显式排序）。
pub fn select_mutual_sync_batch(
    owner_ids: &HashSet<String>,
    meta: &HashMap<String, MutualSyncMeta>,
    now_ms: i64,
    batch_size: usize,
    opt_out_retry_ms: i64,
) -> Vec<MutualSyncBatchEntry> {
    let mut candidates = Vec::new();
    let mut opt_out_retries = Vec::new();
    for owner_id in owner_ids {
        let owner_id = owner_id.trim();
        if owner_id.is_empty() {
            continue;
        }
        let owner_meta = meta.get(owner_id);
        if !owner_meta.is_some_and(|meta| meta.opted_out) {
            candidates.push(MutualSyncBatchEntry {
                owner_id: owner_id.to_string(),
                last_fetched_at: owner_meta.and_then(|meta| meta.last_fetched_at.clone()),
                is_opt_out_retry: false,
            });
            continue;
        }
        let since_ms = owner_meta
            .and_then(|meta| {
                meta.opt_out_detected_at
                    .as_deref()
                    .or(meta.last_fetched_at.as_deref())
            })
            .and_then(parse_iso_ms);
        // 检测时间缺失 / 已超出重试窗口 → 纳入低频重试。
        if since_ms.is_none_or(|since_ms| now_ms - since_ms >= opt_out_retry_ms) {
            opt_out_retries.push(MutualSyncBatchEntry {
                owner_id: owner_id.to_string(),
                last_fetched_at: owner_meta.and_then(|meta| meta.last_fetched_at.clone()),
                is_opt_out_retry: true,
            });
        }
    }
    candidates.sort_by(compare_batch_entries);
    opt_out_retries.sort_by(compare_batch_entries);
    if batch_size == 0 {
        return Vec::new();
    }
    let retry = opt_out_retries.into_iter().take(1).collect::<Vec<_>>();
    let regular = candidates
        .into_iter()
        .take(batch_size.saturating_sub(retry.len()))
        .collect::<Vec<_>>();
    let mut batch = regular;
    batch.extend(retry);
    batch
}

fn compare_batch_entries(
    left: &MutualSyncBatchEntry,
    right: &MutualSyncBatchEntry,
) -> std::cmp::Ordering {
    let left_ms = left.last_fetched_at.as_deref().and_then(parse_iso_ms);
    let right_ms = right.last_fetched_at.as_deref().and_then(parse_iso_ms);
    match (left_ms, right_ms) {
        // 从未抓过的排最前。
        (None, None) => left.owner_id.cmp(&right.owner_id),
        (None, Some(_)) => std::cmp::Ordering::Less,
        (Some(_), None) => std::cmp::Ordering::Greater,
        (Some(left_ms), Some(right_ms)) => left_ms
            .cmp(&right_ms)
            .then_with(|| left.owner_id.cmp(&right.owner_id)),
    }
}

/// mutual 事件类别（对应动态行 type 的三类）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MutualEventKind {
    /// 我的两个好友成为好友。
    FriendshipStart,
    /// 我的两个好友解除好友（双方数据确认）。
    FriendshipEnd,
    /// 好友关闭了共同好友展示。
    MutualOptOut,
}

impl MutualEventKind {
    /// 动态行 type（与 [`vrcx_0_contracts::feed::FeedFilter`] 的 serde 名一致）。
    pub fn feed_type(self) -> &'static str {
        match self {
            Self::FriendshipStart => "MutualFriendshipStart",
            Self::FriendshipEnd => "MutualFriendshipEnd",
            Self::MutualOptOut => "MutualOptOut",
        }
    }

    /// 事件是否没有 B 方（只有 A 的状态变化）。
    pub fn is_single_sided(self) -> bool {
        matches!(self, Self::MutualOptOut)
    }
}

/// diff 产出的事件（尚未落库）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MutualEvent {
    pub kind: MutualEventKind,
    /// 字典序规范化后较小的一方。
    pub friend_id_a: String,
    /// 字典序规范化后较大的一方；`MutualOptOut` 为 A 自己。
    pub friend_id_b: String,
}

impl MutualEvent {
    /// MutualOptOut：A 自己关闭展示。
    pub fn opt_out(owner_id: &str) -> Self {
        let owner_id = owner_id.trim().to_string();
        Self {
            kind: MutualEventKind::MutualOptOut,
            friend_id_a: owner_id.clone(),
            friend_id_b: owner_id,
        }
    }

    /// 当日去重键（不含日期）：`(kind, 规范化的一对)`。
    pub fn dedup_key(&self) -> String {
        format!(
            "{}\u{1f}{}",
            self.kind.feed_type(),
            mutual_pair_key(&self.friend_id_a, &self.friend_id_b)
        )
    }
}

/// 本轮批次内已记录的事件（当日去重窗口）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecordedMutualEvent {
    pub kind: MutualEventKind,
    pub friend_id_a: String,
    pub friend_id_b: String,
    pub created_at: String,
}

impl RecordedMutualEvent {
    pub fn from_event(event: &MutualEvent, created_at: &str) -> Self {
        Self {
            kind: event.kind,
            friend_id_a: event.friend_id_a.clone(),
            friend_id_b: event.friend_id_b.clone(),
            created_at: created_at.to_string(),
        }
    }

    pub fn event(&self) -> MutualEvent {
        MutualEvent {
            kind: self.kind,
            friend_id_a: self.friend_id_a.clone(),
            friend_id_b: self.friend_id_b.clone(),
        }
    }

    /// 与 [`MutualEvent::dedup_key`] 同一口径。
    pub fn dedup_key(&self) -> String {
        self.event().dedup_key()
    }
}

/// (A,B) 对的规范化键：字典序，双向事件视为同一对。
pub fn mutual_pair_key(left: &str, right: &str) -> String {
    if left <= right {
        format!("{left}\u{0}{right}")
    } else {
        format!("{right}\u{0}{left}")
    }
}

/// diff 的输入。`links_by_user` 只包含「有本地边数据」的 B（没有基线的 B 不在
/// 表里），缺失即规则 5 的「无数据」。
pub struct MutualDiffContext<'a> {
    pub owner_id: &'a str,
    pub old_links: &'a HashSet<String>,
    pub new_links: &'a HashSet<String>,
    pub is_friend: &'a dyn Fn(&str) -> bool,
    pub meta: &'a HashMap<String, MutualSyncMeta>,
    pub links_by_user: &'a HashMap<String, HashSet<String>>,
    pub recent_events: &'a [RecordedMutualEvent],
    pub now_ms: i64,
    pub freshness_ms: i64,
}

/// diff 的产出。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MutualDiffOutput {
    pub events: Vec<MutualEvent>,
    /// 数据过旧 / 无数据、本批不发事件的 B：调用方补抓后重判。
    pub refetch_ids: Vec<String>,
}

/// 边 diff 本体。
///
/// 消失的边：
/// 1. B 不是我的好友 → 忽略（UI 无处展示）；
/// 2. B 已 opted-out（数据冻结）→ 无法确认对方视角，不发；
/// 3. B 数据新鲜且仍含 A → 双方数据矛盾，保守不发；
/// 4. B 数据新鲜且不含 A → `FriendshipEnd`（双方确认解除）；
/// 5. B 无数据 / 数据过旧 → 本批不发，B 排入补抓队列。
///
/// 新增的边 → `FriendshipStart`；例外：B 曾 opted-out（`opt_out_detected_at`
/// 非空）后恢复，边重现可能只是对方重新开放展示，不发事件。
///
/// 两条路径都要求 B 也是我的好友；事件对按 `(A,B)` 字典序规范化并做当日同键去重。
pub fn compute_mutual_events(ctx: &MutualDiffContext<'_>) -> MutualDiffOutput {
    let owner_id = ctx.owner_id.trim();
    let mut output = MutualDiffOutput::default();
    if owner_id.is_empty() {
        return output;
    }
    let day_key = mutual_day_key(ctx.now_ms);
    let push_event = |output: &mut MutualDiffOutput, kind: MutualEventKind, other: &str| {
        let event = mutual_event_for_pair(kind, owner_id, other);
        if is_recorded_today(ctx.recent_events, &event, &day_key) {
            return;
        }
        output.events.push(event);
    };

    // 消失的边。
    let mut disappearing = ctx
        .old_links
        .iter()
        .filter(|friend_id| !ctx.new_links.contains(*friend_id) && friend_id.as_str() != owner_id)
        .cloned()
        .collect::<Vec<_>>();
    disappearing.sort();
    let mut refetch_ids = Vec::new();
    for friend_id_b in disappearing {
        let is_friend = (ctx.is_friend)(friend_id_b.as_str());
        if !is_friend {
            // 规则 1
            continue;
        }
        let meta = ctx.meta.get(friend_id_b.as_str());
        if meta.is_some_and(|meta| meta.opted_out) {
            // 规则 2
            continue;
        }
        let Some(links_b) = ctx.links_by_user.get(friend_id_b.as_str()) else {
            // 规则 5：B 无本地数据，补抓后重判。
            refetch_ids.push(friend_id_b);
            continue;
        };
        if !is_fresh(meta, ctx.now_ms, ctx.freshness_ms) {
            // 规则 5：B 数据过旧，补抓后重判。
            refetch_ids.push(friend_id_b);
            continue;
        }
        if links_b.contains(owner_id) {
            // 规则 3：双方数据矛盾（A 说没了、B 说还在），保守不发。
            tracing::debug!(
                owner = owner_id,
                friend = %friend_id_b,
                "conflicting mutual data, skipping FriendshipEnd"
            );
            continue;
        }
        // 规则 4：双方数据都新鲜且都不含对方边。
        push_event(&mut output, MutualEventKind::FriendshipEnd, &friend_id_b);
    }

    // 新增的边。
    let mut gained = ctx
        .new_links
        .iter()
        .filter(|friend_id| !ctx.old_links.contains(*friend_id) && friend_id.as_str() != owner_id)
        .cloned()
        .collect::<Vec<_>>();
    gained.sort();
    for friend_id_b in gained {
        if !(ctx.is_friend)(friend_id_b.as_str()) {
            continue;
        }
        // 曾 opted-out 后恢复：边重现可能只是对方重新开放展示。
        if ctx
            .meta
            .get(friend_id_b.as_str())
            .is_some_and(|meta| meta.opted_out || meta.opt_out_detected_at.is_some())
        {
            tracing::debug!(
                owner = owner_id,
                friend = %friend_id_b,
                "friend recovered from mutual opt-out, skipping FriendshipStart"
            );
            continue;
        }
        push_event(&mut output, MutualEventKind::FriendshipStart, &friend_id_b);
    }

    output.refetch_ids = refetch_ids;
    output
}

fn mutual_event_for_pair(kind: MutualEventKind, owner_id: &str, other_id: &str) -> MutualEvent {
    if kind.is_single_sided() {
        return MutualEvent::opt_out(owner_id);
    }
    let (friend_id_a, friend_id_b) = if owner_id <= other_id {
        (owner_id.to_string(), other_id.to_string())
    } else {
        (other_id.to_string(), owner_id.to_string())
    };
    MutualEvent {
        kind,
        friend_id_a,
        friend_id_b,
    }
}

fn is_recorded_today(
    recent_events: &[RecordedMutualEvent],
    event: &MutualEvent,
    day_key: &str,
) -> bool {
    let key = event.dedup_key();
    recent_events.iter().any(|recorded| {
        let recorded_event = MutualEvent {
            kind: recorded.kind,
            friend_id_a: recorded.friend_id_a.clone(),
            friend_id_b: recorded.friend_id_b.clone(),
        };
        recorded_event.dedup_key() == key
            && parse_iso_ms(&recorded.created_at)
                .map(|ms| mutual_day_key(ms) == day_key)
                .unwrap_or(false)
    })
}

fn is_fresh(meta: Option<&MutualSyncMeta>, now_ms: i64, freshness_ms: i64) -> bool {
    meta.and_then(|meta| meta.last_fetched_at.as_deref())
        .and_then(parse_iso_ms)
        .is_some_and(|fetched_ms| now_ms - fetched_ms <= freshness_ms)
}

/// UTC 日期键（当日去重窗口）。
pub fn mutual_day_key(now_ms: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(now_ms)
        .map(|time| time.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

/// 当日零点的 ISO-8601（UTC），用于批量事件共用一个去重窗口。
pub fn mutual_day_start_iso(now_ms: i64) -> String {
    let day = mutual_day_key(now_ms);
    format!("{day}T00:00:00Z")
}

/// 解析 ISO-8601（RFC3339 或 `YYYY-MM-DDTHH:MM:SS[.fff]` 无时区）→ epoch 毫秒。
pub fn parse_iso_ms(value: &str) -> Option<i64> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    if let Ok(parsed) = DateTime::parse_from_rfc3339(value) {
        return Some(parsed.timestamp_millis());
    }
    for format in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%d %H:%M:%S%.f"] {
        if let Ok(parsed) = NaiveDateTime::parse_from_str(value, format) {
            return Some(parsed.and_utc().timestamp_millis());
        }
    }
    None
}

/// 「{A} 与 {B} 成为了好友」动态事件（字典序规范化的一对）。
pub fn mutual_friendship_start_entry(
    friend_id_a: &str,
    display_name_a: &str,
    friend_id_b: &str,
    display_name_b: &str,
    created_at: &str,
) -> FeedLiveEntry {
    FeedLiveEntry::MutualFriendshipStart {
        created_at: created_at.to_string(),
        user_id: friend_id_a.to_string(),
        display_name: display_name_a.to_string(),
        friend_id: friend_id_b.to_string(),
        friend_display_name: display_name_b.to_string(),
        owner_user_id: String::new(),
    }
}

/// 「{A} 与 {B} 解除了好友关系」动态事件。
pub fn mutual_friendship_end_entry(
    friend_id_a: &str,
    display_name_a: &str,
    friend_id_b: &str,
    display_name_b: &str,
    created_at: &str,
) -> FeedLiveEntry {
    FeedLiveEntry::MutualFriendshipEnd {
        created_at: created_at.to_string(),
        user_id: friend_id_a.to_string(),
        display_name: display_name_a.to_string(),
        friend_id: friend_id_b.to_string(),
        friend_display_name: display_name_b.to_string(),
        owner_user_id: String::new(),
    }
}

/// 「{A} 关闭了共同好友展示」动态事件（只有一方）。
pub fn mutual_opt_out_entry(
    friend_id_a: &str,
    display_name_a: &str,
    created_at: &str,
) -> FeedLiveEntry {
    FeedLiveEntry::MutualOptOut {
        created_at: created_at.to_string(),
        user_id: friend_id_a.to_string(),
        display_name: display_name_a.to_string(),
        owner_user_id: String::new(),
    }
}

/// 一轮好友 mutual 同步的汇总（后台任务上报用）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct MutualSyncSummary {
    /// 本批实际抓取成功的人数。
    pub checked: usize,
    /// 本批产出的动态事件数（含补抓 B 产生的）。
    pub published: usize,
    /// 命中 403/404（对方关闭共同好友展示）的人数。
    pub opted_out: usize,
    /// 拉取失败（非限流）的人数。
    pub failed: usize,
    /// 命中 429：本轮中止，下一轮按指数退避延后。
    pub rate_limited: bool,
    /// 整轮跳过（未登录 / 好友未加载 / 自己关闭了共同好友展示 / 退避中）。
    pub skipped: bool,
    /// 本批选中的好友数。
    pub batch_size: usize,
}

impl MutualSyncSummary {
    /// 本轮是否有成功抓取（熔断器清零判定）。
    pub fn has_progress(&self) -> bool {
        self.checked > 0 || self.opted_out > 0
    }
}

/// 持久层端口：边基线 / 元数据 / 事件去重与清理。
///
/// 由 composition 用 `DatabaseService` 适配（application-realtime 不直接依赖
/// persistence，保持端口边界）。
pub trait MutualSyncStore: Send + Sync {
    fn meta_list(&self, owner: &OwnerId) -> Result<Vec<MutualSyncMeta>>;
    fn edges_for(&self, owner: &OwnerId, owner_id: &str) -> Result<Vec<String>>;
    fn replace_edges(
        &self,
        owner: &OwnerId,
        owner_id: &str,
        edges: &[String],
        fetched_at: &str,
    ) -> Result<()>;
    fn mark_opted_out(&self, owner: &OwnerId, owner_id: &str, detected_at: &str) -> Result<()>;
    fn clear_opted_out(&self, owner: &OwnerId, owner_id: &str) -> Result<()>;
    fn prune_owners(&self, owner: &OwnerId, keep: &HashSet<String>) -> Result<usize>;
    fn event_recorded_since(
        &self,
        owner: &OwnerId,
        event_type: &str,
        friend_id_a: &str,
        friend_id_b: &str,
        since: &str,
    ) -> Result<bool>;
    fn purge_events_before(&self, owner: &OwnerId, cutoff: &str) -> Result<i64>;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(values: &[&str]) -> HashSet<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    fn meta_row(
        last_fetched_at: Option<&str>,
        opted_out: bool,
        opt_out_detected_at: Option<&str>,
    ) -> MutualSyncMeta {
        MutualSyncMeta {
            // 测试里不关心行自带的 owner_id（逻辑都以 HashMap 的 key 为准）。
            owner_id: String::new(),
            last_fetched_at: last_fetched_at.map(str::to_string),
            opted_out,
            opt_out_detected_at: opt_out_detected_at.map(str::to_string),
            has_baseline: last_fetched_at.is_some(),
        }
    }

    const NOW_MS: i64 = 1_797_163_200_000; // 2026-12-13T12:00:00Z
    const FRESH_MS: i64 = 60 * 60 * 1000;

    fn fresh_meta() -> MutualSyncMeta {
        // 10 分钟前抓过：在 1 小时新鲜窗口内。
        meta_row(Some("2026-12-13T11:50:00Z"), false, None)
    }

    fn stale_meta() -> MutualSyncMeta {
        meta_row(Some("2026-12-13T08:00:00Z"), false, None)
    }

    fn friend_of(roster: &HashSet<String>) -> impl Fn(&str) -> bool + '_ {
        move |id| roster.contains(id)
    }

    fn diff<'a>(
        owner_id: &'a str,
        old_links: &'a HashSet<String>,
        new_links: &'a HashSet<String>,
        roster: &'a HashSet<String>,
        meta: &'a HashMap<String, MutualSyncMeta>,
        links_by_user: &'a HashMap<String, HashSet<String>>,
        recent_events: &'a [RecordedMutualEvent],
    ) -> MutualDiffOutput {
        compute_mutual_events(&MutualDiffContext {
            owner_id,
            old_links,
            new_links,
            is_friend: &friend_of(roster),
            meta,
            links_by_user,
            recent_events,
            now_ms: NOW_MS,
            freshness_ms: FRESH_MS,
        })
    }

    #[test]
    fn a_new_edge_between_two_friends_is_reported_once_per_day() {
        let roster = ids(&["usr_a", "usr_b"]);
        let old = ids(&["usr_a"]);
        let new = ids(&["usr_a", "usr_b"]);
        let meta = HashMap::new();
        let links = HashMap::new();

        let first = diff("usr_owner", &old, &new, &roster, &meta, &links, &[]);
        assert_eq!(
            first.events,
            vec![MutualEvent {
                kind: MutualEventKind::FriendshipStart,
                friend_id_a: "usr_b".into(),
                friend_id_b: "usr_owner".into(),
            }]
        );
        assert!(first.refetch_ids.is_empty());

        // 当日同键已记录：不再产出。
        let recent = vec![RecordedMutualEvent::from_event(
            &first.events[0],
            "2026-12-13T11:00:00Z",
        )];
        let second = diff("usr_owner", &old, &new, &roster, &meta, &links, &recent);
        assert!(second.events.is_empty());

        // 反向的同一对（(B,A) 事件）也算重复。
        let recent_reversed = vec![RecordedMutualEvent {
            kind: MutualEventKind::FriendshipStart,
            friend_id_a: "usr_owner".into(),
            friend_id_b: "usr_b".into(),
            created_at: "2026-12-13T11:30:00Z".into(),
        }];
        assert!(diff(
            "usr_owner",
            &old,
            &new,
            &roster,
            &meta,
            &links,
            &recent_reversed
        )
        .events
        .is_empty());

        // 前一天的记录不影响今日去重。
        let yesterday = vec![RecordedMutualEvent::from_event(
            &first.events[0],
            "2026-12-12T23:00:00Z",
        )];
        assert_eq!(
            diff("usr_owner", &old, &new, &roster, &meta, &links, &yesterday)
                .events
                .len(),
            1
        );
    }

    #[test]
    fn new_edges_require_both_sides_to_be_my_friends() {
        let roster = ids(&["usr_a"]);
        let old = ids(&["usr_a"]);
        let new = ids(&["usr_a", "usr_stranger"]);
        let output = diff(
            "usr_owner",
            &old,
            &new,
            &roster,
            &HashMap::new(),
            &HashMap::new(),
            &[],
        );
        assert!(output.events.is_empty());
    }

    #[test]
    fn disappearing_edge_rule_1_non_friend_is_ignored() {
        let roster = ids(&["usr_a"]);
        let old = ids(&["usr_b"]);
        let new = ids(&[]);
        let mut links = HashMap::new();
        links.insert("usr_b".to_string(), ids(&[]));
        let mut meta = HashMap::new();
        meta.insert("usr_b".to_string(), fresh_meta());
        let output = diff("usr_owner", &old, &new, &roster, &meta, &links, &[]);
        // 规则 1：B 不是我的好友 → 不产出、也不补抓。
        assert!(output.events.is_empty());
        assert!(output.refetch_ids.is_empty());
    }

    #[test]
    fn disappearing_edge_rule_2_opted_out_b_is_frozen() {
        let roster = ids(&["usr_b"]);
        let old = ids(&["usr_b"]);
        let new = ids(&[]);
        let mut links = HashMap::new();
        links.insert("usr_b".to_string(), ids(&[]));
        let mut meta = HashMap::new();
        meta.insert(
            "usr_b".to_string(),
            meta_row(
                Some("2026-12-13T11:50:00Z"),
                true,
                Some("2026-12-01T00:00:00Z"),
            ),
        );
        let output = diff("usr_owner", &old, &new, &roster, &meta, &links, &[]);
        // 规则 2：B 冻结，无法确认对方视角 → 不发事件。
        assert!(output.events.is_empty());
        assert!(output.refetch_ids.is_empty());
    }

    #[test]
    fn disappearing_edge_rule_3_conflicting_fresh_data_is_skipped() {
        let roster = ids(&["usr_b"]);
        let old = ids(&["usr_b"]);
        let new = ids(&[]);
        let mut links = HashMap::new();
        // B 的新鲜数据里仍然有 A：矛盾。
        links.insert("usr_b".to_string(), ids(&["usr_owner"]));
        let mut meta = HashMap::new();
        meta.insert("usr_b".to_string(), fresh_meta());
        let output = diff("usr_owner", &old, &new, &roster, &meta, &links, &[]);
        assert!(output.events.is_empty());
        assert!(output.refetch_ids.is_empty());
    }

    #[test]
    fn disappearing_edge_rule_4_confirmed_end_needs_both_fresh_and_clear() {
        let roster = ids(&["usr_b"]);
        let old = ids(&["usr_b"]);
        let new = ids(&[]);
        let mut links = HashMap::new();
        links.insert("usr_b".to_string(), ids(&["usr_c"]));
        let mut meta = HashMap::new();
        meta.insert("usr_b".to_string(), fresh_meta());
        let output = diff("usr_owner", &old, &new, &roster, &meta, &links, &[]);
        // 规则 4：双方数据都新鲜且都不含对方边 → 确认解除。
        assert_eq!(
            output.events,
            vec![MutualEvent {
                kind: MutualEventKind::FriendshipEnd,
                friend_id_a: "usr_b".into(),
                friend_id_b: "usr_owner".into(),
            }]
        );
        // A 自己的旧数据就是旧边（新鲜由本轮抓取保证）。
        assert!(output.refetch_ids.is_empty());
    }

    #[test]
    fn disappearing_edge_rule_5_stale_or_missing_b_is_refetched() {
        let roster = ids(&["usr_b", "usr_c"]);
        let old = ids(&["usr_b", "usr_c"]);
        let new = ids(&[]);
        let mut links = HashMap::new();
        links.insert("usr_b".to_string(), ids(&[]));
        let mut meta = HashMap::new();
        meta.insert("usr_b".to_string(), stale_meta());
        // usr_c 完全没有本地边数据（不在 links_by_user 里）。
        let output = diff("usr_owner", &old, &new, &roster, &meta, &links, &[]);
        assert!(output.events.is_empty());
        assert_eq!(
            output.refetch_ids,
            vec!["usr_b".to_string(), "usr_c".to_string()]
        );
    }

    #[test]
    fn recovered_opt_out_does_not_report_a_new_friendship() {
        let roster = ids(&["usr_a", "usr_b"]);
        let old = ids(&["usr_a"]);
        let new = ids(&["usr_a", "usr_b"]);
        let mut meta = HashMap::new();
        meta.insert(
            "usr_b".to_string(),
            meta_row(
                Some("2026-12-13T11:50:00Z"),
                false,
                Some("2026-12-01T00:00:00Z"),
            ),
        );
        let output = diff(
            "usr_owner",
            &old,
            &new,
            &roster,
            &meta,
            &HashMap::new(),
            &[],
        );
        // 边重现可能只是对方重新开放展示：不发 Start。
        assert!(output.events.is_empty());
        // 仍然 opted-out（尚未恢复）时同样不发。
        let mut meta = HashMap::new();
        meta.insert(
            "usr_b".to_string(),
            meta_row(None, true, Some("2026-12-01T00:00:00Z")),
        );
        assert!(diff(
            "usr_owner",
            &old,
            &new,
            &roster,
            &meta,
            &HashMap::new(),
            &[],
        )
        .events
        .is_empty());
    }

    #[test]
    fn self_edges_are_never_events() {
        let roster = ids(&["usr_a"]);
        let old = ids(&[]);
        let new = ids(&["usr_owner", "usr_a"]);
        let output = diff(
            "usr_owner",
            &old,
            &new,
            &roster,
            &HashMap::new(),
            &HashMap::new(),
            &[],
        );
        assert_eq!(output.events.len(), 1);
        assert_eq!(output.events[0].friend_id_b, "usr_owner");
        assert_eq!(output.events[0].friend_id_a, "usr_a");
    }

    #[test]
    fn event_pair_is_normalized_lexicographically() {
        let roster = ids(&["usr_a", "usr_z"]);
        // owner usr_z 的新列表里出现 usr_a（usr_z > usr_a：事件对要反过来存）。
        let old = ids(&[]);
        let new = ids(&["usr_a"]);
        let output = diff(
            "usr_z",
            &old,
            &new,
            &roster,
            &HashMap::new(),
            &HashMap::new(),
            &[],
        );
        assert_eq!(output.events.len(), 1);
        assert_eq!(output.events[0].friend_id_a, "usr_a");
        assert_eq!(output.events[0].friend_id_b, "usr_z");
        assert_eq!(
            mutual_pair_key("usr_z", "usr_a"),
            mutual_pair_key("usr_a", "usr_z")
        );
    }

    #[test]
    fn batch_selection_prefers_the_oldest_and_keeps_a_retry_slot() {
        let mut owner_ids = HashSet::new();
        for index in 0..10 {
            owner_ids.insert(format!("usr_{index}"));
        }
        let mut meta = HashMap::new();
        meta.insert(
            "usr_0".to_string(),
            meta_row(Some("2026-12-13T11:00:00Z"), false, None),
        );
        meta.insert(
            "usr_1".to_string(),
            meta_row(Some("2026-12-13T10:00:00Z"), false, None),
        );
        meta.insert("usr_2".to_string(), meta_row(None, false, None));
        // opted-out 且已过重试窗口。
        meta.insert(
            "usr_9".to_string(),
            meta_row(
                Some("2026-12-10T00:00:00Z"),
                true,
                Some("2026-12-11T00:00:00Z"),
            ),
        );
        let now_ms = NOW_MS;

        let batch =
            select_mutual_sync_batch(&owner_ids, &meta, now_ms, 4, MUTUAL_SYNC_OPT_OUT_RETRY_MS);
        assert_eq!(batch.len(), 4);
        // 从未抓过的 usr_2 排最前，其余按最旧优先。
        assert_eq!(batch[0].owner_id, "usr_2");
        assert!(!batch[0].is_opt_out_retry);
        // 重试席位保留在末尾。
        let retry = batch.last().expect("retry slot");
        assert_eq!(retry.owner_id, "usr_9");
        assert!(retry.is_opt_out_retry);
        let regular = batch.iter().filter(|entry| !entry.is_opt_out_retry).count();
        assert_eq!(regular, 3, "one slot is reserved for the opt-out retry");
    }

    #[test]
    fn opted_out_retry_waits_for_the_retry_window() {
        let owner_ids = ids(&["usr_a"]);
        let mut meta = HashMap::new();
        meta.insert(
            "usr_a".to_string(),
            meta_row(
                Some("2026-12-10T00:00:00Z"),
                true,
                Some("2026-12-13T11:00:00Z"),
            ),
        );
        // 距首次检测 1 小时：未到 24h 窗口，不重试。
        assert!(select_mutual_sync_batch(
            &owner_ids,
            &meta,
            NOW_MS,
            25,
            MUTUAL_SYNC_OPT_OUT_RETRY_MS
        )
        .is_empty());
        // 48 小时后：纳入重试。
        let batch = select_mutual_sync_batch(
            &owner_ids,
            &meta,
            NOW_MS + 48 * 60 * 60 * 1000,
            25,
            MUTUAL_SYNC_OPT_OUT_RETRY_MS,
        );
        assert_eq!(batch.len(), 1);
        assert!(batch[0].is_opt_out_retry);
    }

    #[test]
    fn freshness_window_never_shrinks_below_the_rotation_period() {
        // 200 好友、批 25 → 8 轮；5 分钟间隔 → 轮转 40 分钟。
        assert_eq!(mutual_sync_freshness_ms(5, 200, 25), 40 * 60_000);
        // 小名册按 2 个间隔兜底。
        assert_eq!(mutual_sync_freshness_ms(5, 3, 25), 10 * 60_000);
        // 大批量好友：30 分钟间隔 × 10 轮 = 300 分钟。
        assert_eq!(mutual_sync_freshness_ms(30, 250, 25), 300 * 60_000);
    }

    #[test]
    fn config_parsing_zero_disables_and_invalid_falls_back() {
        assert_eq!(mutual_sync_interval_minutes_from_config(Some("5")), Some(5));
        assert_eq!(mutual_sync_interval_minutes_from_config(Some("0")), None);
        assert_eq!(mutual_sync_interval_minutes_from_config(Some("-3")), None);
        assert_eq!(
            mutual_sync_interval_minutes_from_config(Some("abc")),
            Some(5)
        );
        assert_eq!(mutual_sync_interval_minutes_from_config(Some("")), Some(5));
        assert_eq!(mutual_sync_interval_minutes_from_config(None), Some(5));
        assert_eq!(
            mutual_sync_interval_minutes_from_config(Some("999999")),
            Some(MUTUAL_SYNC_INTERVAL_MINUTES_MAX as u64)
        );
    }

    #[test]
    fn day_key_and_start_of_day_are_utc() {
        assert_eq!(mutual_day_key(NOW_MS), "2026-12-13");
        assert_eq!(mutual_day_start_iso(NOW_MS), "2026-12-13T00:00:00Z");
        assert_eq!(
            parse_iso_ms("2026-12-13T00:00:00Z"),
            Some(1_797_120_000_000)
        );
        assert_eq!(
            parse_iso_ms("2026-12-13T08:00:00+08:00"),
            Some(1_797_120_000_000)
        );
        assert_eq!(parse_iso_ms("2026-12-13T00:00:00"), Some(1_797_120_000_000));
        assert_eq!(parse_iso_ms("not a date"), None);
        assert_eq!(parse_iso_ms(""), None);
    }

    #[test]
    fn feed_entry_builders_carry_the_contract_fields() {
        let start = mutual_friendship_start_entry(
            "usr_a",
            "Name A",
            "usr_b",
            "Name B",
            "2026-12-13T00:00:00Z",
        );
        assert_eq!(start.entry_type(), "MutualFriendshipStart");
        assert_eq!(start.user_id(), "usr_a");
        assert_eq!(start.display_name(), "Name A");
        assert_eq!(start.location(), "usr_b");

        let end = mutual_friendship_end_entry(
            "usr_a",
            "Name A",
            "usr_b",
            "Name B",
            "2026-12-13T00:00:00Z",
        );
        assert_eq!(end.entry_type(), "MutualFriendshipEnd");

        let opt_out = mutual_opt_out_entry("usr_a", "Name A", "2026-12-13T00:00:00Z");
        assert_eq!(opt_out.entry_type(), "MutualOptOut");
        assert_eq!(opt_out.user_id(), "usr_a");
        assert_eq!(opt_out.display_name(), "Name A");
        assert_eq!(opt_out.location(), "");
    }
}
