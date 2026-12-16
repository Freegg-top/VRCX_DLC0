//! 多账号阶段③+：非活跃账号第二条实时 WS 通道的轻量事件处理器。
//!
//! 设计边界（架构定案）：
//! - 这里只复用好友事件的解析 / presence reducer / feed entry 生成
//!   （[`RealtimeFriendsRuntime`]）与通知事件的归一化
//!   （[`apply_notification_ws_event`]），**不**接入主
//!   `RealtimeHostRuntime`；每个账号持有一个完全独立的运行时实例。
//! - 主会话的 auth_scope / 主投影 / 主 transport / 主 feed live cache 零接触。
//! - 落库与全局投影由应用层（`vrcx-0-application`）负责：本模块只返回
//!   `{prefix}_friend_log_current` / `{prefix}_notifications` / `feed` 写入
//!   所需的 [`RealtimeFriendOutput`] / [`RealtimeNotificationOutput`]。
//! - 通知只做「面板可见」这一步：不做重富化、不发桌面通知、不跑自动化
//!   （第二通道要保持轻量，世界名 / 图片补全留给主通道或温备）。
//!
//! 基线来自该账号自己的 `{prefix}_friend_log_current` 本地快照（离线态），
//! 不额外发 REST 请求；温备同步继续负责全量名册对账。

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::{json, Map, Value};
use vrcx_0_application_core::FileCache;
use vrcx_0_contracts::feed_live::FeedLiveEntry;
use vrcx_0_contracts::realtime::{SelfProfileField, SelfProfileObservation};
use vrcx_0_core::derived_keys;
use vrcx_0_core::friends::{
    normalize_user_id, FriendBaselineEntry, FriendBaselinePresence, FriendRecord,
    FriendRosterBaseline,
};
use vrcx_0_core::json::{text_of, JsonExt, RawJson};
use vrcx_0_core::location::{is_real_instance, parse_location};
use vrcx_0_core::presence::is_offline_location_proof;
use vrcx_0_core::realtime::RealtimeWsMessagePayload;
use vrcx_0_core::text::first_owned;
use vrcx_0_core::trust::compute_trust_level;
use vrcx_0_core::OwnerId;

use crate::realtime::event_kind::RealtimeWsEventKind;
use crate::realtime::friends::RealtimeFriendsRuntime;
use crate::realtime::notifications::apply_notification_ws_event;
use crate::realtime::resolve_avatar_feed_entry;
use crate::realtime::{
    FriendIconChange, FriendWake, RealtimeFriendApplyResult, RealtimeFriendOutput,
    RealtimeNotificationOutput,
};
use crate::InstanceDwellRegistry;

/// 构造第二通道基线时使用的一行本地好友名册。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SecondaryRosterEntry {
    pub user_id: String,
    pub display_name: String,
    pub trust_level: String,
    /// 本地名册落库的好友序号（正数；0 表示无序号）。
    pub friend_number: i64,
    /// 本地名册里落库的档案子集 JSON（`friend_log_current.profile_json`）。
    ///
    /// 基线记录带上它，WS 局部补丁（常常只带变化字段）合并后仍能拿到
    /// 完整档案，不会把「最后已知」的横幅 / 特效冲成只剩签名。
    pub profile_json: Option<String>,
}

/// 单个非活跃账号的实时在场快照（第二通道自身用户事件归约结果）。
///
/// 字段语义与主通道 currentUser 投影保持一致：
/// - `state`：pipeline 的 `user.state` 原值（online / active / idle / offline）；
/// - `status`：自定义状态（active / join me / ask me / busy）；
/// - `status_description`：签名；
/// - `location` / `world_id` / `world_name`：当前位置。
///
/// 通道停止或被认证拒绝时由应用层清空（见 `clear_presence`）。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct SecondaryPresenceSnapshot {
    pub state: String,
    pub status: String,
    pub status_description: String,
    pub location: String,
    pub world_id: String,
    pub world_name: String,
    // ---- 自卡装扮 ----------------------------------------------------------
    // 来源是该账号自己的完整用户档案（第二通道 `GET /users/{self}`，活跃账号
    // 则是主通道 currentUser 快照）。键集与好友侧 `friend_profile_json` 的
    // 装扮子集一致；None = 还没拉到，前端按缺失处理。
    /// 头像框（inventory template id）。
    pub icon_frame: Option<String>,
    /// 铭牌特效（inventory template id）。
    pub nameplate_effect: Option<String>,
    /// 资料页特效（inventory template id）。
    pub profile_effect: Option<String>,
    /// 资料横幅图片 URL。
    pub banner_url: Option<String>,
    /// 横幅类型（`color` / `image` / `avatarBanner` 等）。
    pub banner_type: Option<String>,
    /// 横幅纯色（六位十六进制，无 `#`）。
    pub banner_color: Option<String>,
    /// 资料图 URL（`iconUrl`）。
    pub icon_url: Option<String>,
    /// 勋章数组（原样保存载荷里的徽章对象，结构未知；
    /// 架构边界：公开 JSON 载荷在类型上用 RawJson 显式标注）。
    pub badges: Option<Vec<RawJson>>,
    // ---- 自卡信任档 --------------------------------------------------------
    // 与装扮同源（该账号自己的完整用户档案）。None = 还没拉到 / 载荷没带。
    /// 该账号自己的信任等级（`Trusted User` / `Known User` / `User` /
    /// `New User` / `Visitor`）。
    pub trust_level: Option<String>,
    /// 该账号自己的用户标签（`tags`，信任等级的原始依据）。
    pub tags: Option<Vec<String>>,
}

impl SecondaryPresenceSnapshot {
    fn is_empty(&self) -> bool {
        self.state.trim().is_empty()
            && self.status.trim().is_empty()
            && self.status_description.trim().is_empty()
            && self.location.trim().is_empty()
            && self.world_id.trim().is_empty()
            && self.world_name.trim().is_empty()
            && !self.has_self_profile()
    }

    /// 是否持有任何自卡档案字段（装扮 + 信任等级 / 标签，都来自档案补拉）。
    fn has_self_profile(&self) -> bool {
        self.has_decoration() || self.trust_level.is_some() || self.tags.is_some()
    }

    /// 是否持有任何装扮字段（自卡装扮来自档案补拉，与在场字段互不覆盖）。
    fn has_decoration(&self) -> bool {
        self.icon_frame.is_some()
            || self.nameplate_effect.is_some()
            || self.profile_effect.is_some()
            || self.banner_url.is_some()
            || self.banner_type.is_some()
            || self.banner_color.is_some()
            || self.icon_url.is_some()
            || self.badges.is_some()
    }

    /// 用一份完整用户对象刷新自卡档案子集，返回快照是否因此变化。
    ///
    /// 数据来源有两条，共用这一份提取规则，保证活跃账号与副账号的自卡表现
    /// 一致：副账号是第二通道的 `GET /users/{self}`，活跃账号是主通道
    /// currentUser 快照（登录 / 定时刷新时的完整用户对象）。
    ///
    /// 装扮键集与好友侧 [`vrcx_0_core::friends::friend_profile_json`] 的装扮
    /// 子集一致（iconFrame / nameplateEffect / profileEffect / bannerUrl /
    /// bannerType / bannerColor / iconUrl / badges）。整组替换而不是合并：
    /// 完整档案里没有的键说明该装扮已被卸下，旧值必须清掉。
    /// 信任档（trustLevel / tags）来自同一份档案，按
    /// [`replace_profile_trust`] 的规则提取：`tags` 优先重算等级，缺失时
    /// 保留现值（信任等级不是可卸下的装扮，裁剪载荷不得把它清空）。
    /// 不碰 state / status / location 等在场字段——REST 往返可能比 WS 正在
    /// 维护的实时在场更旧，回填会把自卡冲回过去。
    pub fn apply_self_profile_value(&mut self, value: &Value) -> bool {
        let Some(object) = value.as_object() else {
            return false;
        };
        let mut changed = false;
        changed |= replace_profile_string(&mut self.icon_frame, object, "iconFrame");
        changed |= replace_profile_string(&mut self.nameplate_effect, object, "nameplateEffect");
        changed |= replace_profile_string(&mut self.profile_effect, object, "profileEffect");
        changed |= replace_profile_string(&mut self.banner_url, object, "bannerUrl");
        changed |= replace_profile_string(&mut self.banner_type, object, "bannerType");
        changed |= replace_profile_string(&mut self.banner_color, object, "bannerColor");
        changed |= replace_profile_string(&mut self.icon_url, object, "iconUrl");
        let badges = object
            .get("badges")
            .and_then(Value::as_array)
            .filter(|badges| !badges.is_empty())
            .map(|badges| {
                badges
                    .iter()
                    .map(|badge| RawJson::from(badge.clone()))
                    .collect::<Vec<_>>()
            });
        if self.badges != badges {
            self.badges = badges;
            changed = true;
        }
        changed |= replace_profile_trust(&mut self.trust_level, &mut self.tags, object);
        changed
    }

    /// 应用一条**自身用户**事件（user-update / user-location）；非自身事件返回 false。
    fn apply_own_event(
        &mut self,
        owner_user_id: &str,
        kind: &RealtimeWsEventKind,
        content: &Value,
    ) -> bool {
        match kind {
            RealtimeWsEventKind::UserUpdate => {
                let Some(user) = content.get("user").and_then(Value::as_object) else {
                    return false;
                };
                let event_user_id = normalize_user_id(&first_owned([
                    user.text_field("id"),
                    content.text_field("userId"),
                ]));
                if event_user_id.is_empty() || event_user_id != owner_user_id {
                    return false;
                }
                if user.field("status").is_some() {
                    self.status = user.text_field("status").trim().to_string();
                }
                if user.field("statusDescription").is_some() {
                    self.status_description =
                        user.text_field("statusDescription").trim().to_string();
                }
                if user.field("state").is_some() {
                    self.state = user.text_field("state").trim().to_string();
                }
                if user.field("location").is_some() {
                    self.location = user.text_field("location").trim().to_string();
                }
                if user.field("worldId").is_some() {
                    self.world_id = user.text_field("worldId").trim().to_string();
                }
                if user.field("worldName").is_some() {
                    self.world_name = user.text_field("worldName").trim().to_string();
                }
                true
            }
            RealtimeWsEventKind::UserLocation => {
                let event_user_id = normalize_user_id(&content.text_field("userId"));
                if event_user_id.is_empty() || event_user_id != owner_user_id {
                    return false;
                }
                self.location = content.text_field("location").trim().to_string();
                let parsed = parse_location(&self.location);
                let world_id = first_owned([
                    content.text_field("worldId").trim().to_string(),
                    parsed.world_id.clone(),
                ]);
                if !world_id.is_empty() && world_id != self.world_id {
                    // worldId 变化时旧世界名不再可信；事件带 worldName 时优先使用。
                    self.world_name = content.text_field("worldName").trim().to_string();
                } else if let Some(value) = content.field("worldName") {
                    let value = text_of(Some(value)).trim().to_string();
                    if !value.is_empty() {
                        self.world_name = value;
                    }
                }
                if !world_id.is_empty() {
                    self.world_id = world_id;
                }
                if is_offline_location_proof(&self.location) {
                    self.state = "offline".into();
                } else if is_real_instance(&self.location)
                    || self.state.trim().is_empty()
                    || self.state.eq_ignore_ascii_case("offline")
                {
                    self.state = "online".into();
                }
                true
            }
            _ => false,
        }
    }
}

/// 用用户对象里的字符串字段整份替换目标值；缺键 / 空串 / 类型不符都当「没有」。
fn replace_profile_string(
    target: &mut Option<String>,
    object: &Map<String, Value>,
    key: &str,
) -> bool {
    let next = object
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    if *target == next {
        return false;
    }
    *target = next;
    true
}

/// 从完整用户档案提取信任等级 / 标签（与好友侧 `normalize_patch_trust`
/// 同一套规则，保证自卡与好友行的信任档词表一致）。
///
/// - 档案带 `tags` 时按标签重算等级：`tags` 是权威来源，`trustLevel` 只是
///   同一份信息的冗余字段（标签升级后它可能滞后）；空数组 = 没有信任标签，
///   折算成 `Visitor`；`developerType` 只参与 moderator 标记，不单独决定等级
///   （避免只有 `developerType` 的裁剪载荷把等级误算成 Visitor）。
/// - 档案没带 `tags` 时退回显式 `trustLevel`（大写的规范化标签词表）。
/// - 两者都没有时保留现值：信任等级不是用户可以卸下的装扮，缺失更可能是
///   补拉载荷不全，不能把已有的 `Trusted User` 清成「未知」。
fn replace_profile_trust(
    trust_level: &mut Option<String>,
    tags: &mut Option<Vec<String>>,
    object: &Map<String, Value>,
) -> bool {
    let next_tags = object.get("tags").and_then(Value::as_array).map(|values| {
        values
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .collect::<Vec<String>>()
    });
    let next_trust_level = match next_tags.as_deref() {
        Some(tags) => {
            let developer_type = object
                .get("developerType")
                .and_then(Value::as_str)
                .unwrap_or_default();
            Some(
                compute_trust_level(tags, developer_type)
                    .trust_level()
                    .to_string(),
            )
        }
        None => object
            .get("trustLevel")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string),
    };
    let mut changed = false;
    if let Some(next_tags) = next_tags {
        if tags.as_deref() != Some(next_tags.as_slice()) {
            *tags = Some(next_tags);
            changed = true;
        }
    }
    if let Some(next_trust_level) = next_trust_level {
        if trust_level.as_deref() != Some(next_trust_level.as_str()) {
            *trust_level = Some(next_trust_level);
            changed = true;
        }
    }
    changed
}

/// 单个非活跃账号的实时事件处理器（好友事件 + 自身在场事件）。
///
/// 生命周期跟随该账号的第二通道 WS supervisor：连接建立前用
/// [`Self::set_roster`] 注入本地名册基线，收到 WS 消息时调用
/// [`Self::apply_message`]，`pendingOffline` 到期时调用 [`Self::wake`]。
pub struct SecondaryRealtimeChannel {
    friends: RealtimeFriendsRuntime,
    owner_user_id: OwnerId,
    endpoint: String,
    websocket: String,
    generation: u64,
    presence: Mutex<SecondaryPresenceSnapshot>,
}

impl SecondaryRealtimeChannel {
    pub fn new(generation: u64, instance_dwell: Arc<InstanceDwellRegistry>) -> Self {
        Self {
            friends: RealtimeFriendsRuntime::new(instance_dwell),
            owner_user_id: OwnerId::default(),
            endpoint: String::new(),
            websocket: String::new(),
            generation,
            presence: Mutex::new(SecondaryPresenceSnapshot::default()),
        }
    }

    /// 用本地 `{prefix}_friend_log_current` 快照建立离线基线。
    ///
    /// 返回需要调度的 `pendingOffline` 唤醒（基线全离线时通常为空）。
    pub fn set_roster(
        &mut self,
        owner_user_id: &str,
        endpoint: &str,
        websocket: &str,
        entries: Vec<SecondaryRosterEntry>,
    ) -> Vec<FriendWake> {
        self.owner_user_id = OwnerId::new(owner_user_id.trim());
        self.endpoint = endpoint.trim().to_string();
        self.websocket = websocket.trim().to_string();
        // 新的通道代从空在场快照开始（重连不继承上一代的陈旧位置）。
        *self.lock_presence() = SecondaryPresenceSnapshot::default();
        let mut friends_by_id = HashMap::with_capacity(entries.len());
        for entry in entries {
            let user_id = entry.user_id.trim();
            if user_id.is_empty() || user_id == self.owner_user_id.as_str() {
                continue;
            }
            let mut extra = serde_json::Map::new();
            let trust_level = entry.trust_level.trim();
            if !trust_level.is_empty() {
                extra.insert(
                    derived_keys::TRUST_LEVEL.to_string(),
                    json!(trust_level.to_string()),
                );
            }
            let mut record = FriendRecord {
                id: user_id.to_string(),
                display_name: entry.display_name.trim().into(),
                extra,
                ..Default::default()
            };
            // 名册落库的档案子集回填基线：WS 补丁常常只带变化字段，
            // 没有这份底档，第一次局部事件就会把整份档案快照冲成只剩一个键。
            if let Some(profile_json) = entry.profile_json.as_deref() {
                if let Ok(profile) = serde_json::from_str::<FriendRecord>(profile_json.trim()) {
                    if !profile.status.is_empty() {
                        record.status = profile.status;
                    }
                    if !profile.status_description.is_empty() {
                        record.status_description = profile.status_description;
                    }
                    if !profile.icon_url.is_empty() {
                        record.icon_url = profile.icon_url;
                    }
                    record.extra.extend(profile.extra);
                }
            }
            if entry.friend_number > 0 {
                record.extra.insert(
                    derived_keys::FRIEND_NUMBER.to_string(),
                    json!(entry.friend_number),
                );
            }
            friends_by_id.insert(
                user_id.to_string(),
                FriendBaselineEntry {
                    record,
                    // 本地名册没有在线状态：按离线处理，在线事件会正常产生 feed。
                    presence: FriendBaselinePresence::default(),
                },
            );
        }
        let effects = self.friends.set_baseline_with_effects(
            FriendRosterBaseline {
                current_user_id: self.owner_user_id.to_string(),
                endpoint: self.endpoint.clone(),
                websocket: self.websocket.clone(),
                friends_by_id,
            },
            self.generation,
            0,
            None,
            chrono::Utc::now().timestamp_millis(),
        );
        effects.schedules
    }

    /// 好友序号被外部改写（老库恢复）后，把最新序号回灌第二通道内存名册。
    pub fn apply_friend_numbers(
        &mut self,
        numbers: &HashMap<String, i64>,
    ) -> Vec<crate::realtime::FriendProjectionPatch> {
        self.friends.apply_friend_numbers(numbers)
    }

    /// 应用一条 WS 消息。
    ///
    /// - 自身用户事件（user-update / user-location）更新本账号的在场快照并返回 `None`；
    /// - 好友事件走 `RealtimeFriendsRuntime` 并返回需要落库 / 投影的输出；
    /// - 其他事件忽略。
    pub fn apply_message(
        &self,
        payload: &RealtimeWsMessagePayload,
    ) -> Option<RealtimeFriendOutput> {
        self.apply_message_tracking_presence(payload).0
    }

    /// 与 [`Self::apply_message`] 相同，但额外返回「自身在场快照变化后的新值」。
    ///
    /// 应用层据此发 `secondarySelfUpdate` 投影，让该账号的自卡不必等
    /// 30 秒轮询。只有快照真正变化时才返回 `Some`：重复的 user-update
    /// （字段没变）不产生事件，避免前端被无意义的投影刷屏。
    pub fn apply_message_tracking_presence(
        &self,
        payload: &RealtimeWsMessagePayload,
    ) -> (
        Option<RealtimeFriendOutput>,
        Option<SecondaryPresenceSnapshot>,
    ) {
        let Some(event_kind) = RealtimeWsEventKind::from_payload(payload) else {
            return (None, None);
        };
        if matches!(
            event_kind,
            RealtimeWsEventKind::UserUpdate | RealtimeWsEventKind::UserLocation
        ) {
            let content = payload.json.get("content").unwrap_or(&Value::Null);
            let owner_user_id = self.owner_user_id.as_str().to_string();
            let mut presence = self.lock_presence();
            let before = presence.clone();
            if !presence.apply_own_event(&owner_user_id, &event_kind, content) {
                // 不是本账号的自身事件：快照不变。
                return (None, None);
            }
            let snapshot = (*presence != before).then(|| presence.clone());
            return (None, snapshot);
        }
        match self.friends.apply_ws_event(&event_kind, payload) {
            RealtimeFriendApplyResult::Output(output) => (Some(*output), None),
            RealtimeFriendApplyResult::MissingBaseline | RealtimeFriendApplyResult::Ignored => {
                (None, None)
            }
        }
    }

    /// 应用一条通知类 WS 消息（notification / notification-v2 / 更新 / 删除 / 已读）。
    ///
    /// 复用主通道的解析与归一化（WS 载荷自带 senderName / senderUsername 等
    /// 基础字段），但**不**做需要额外 API 请求的富化（世界名 / 图片 / 发送者
    /// 名补全），也不触发桌面通知、webhook、邀请自动化——第二通道要保持
    /// 轻量，软件内通知面板能显示即可。非通知事件返回 `None`。
    pub fn apply_notification_message(
        &self,
        payload: &RealtimeWsMessagePayload,
    ) -> Option<RealtimeNotificationOutput> {
        let event_kind = RealtimeWsEventKind::from_payload(payload)?;
        apply_notification_ws_event(
            &self.owner_user_id,
            &self.endpoint,
            self.generation,
            &event_kind,
            payload,
        )
    }

    /// 当前账号的在场快照（通道停止 / 未连接时由应用层过滤，不直接暴露）。
    pub fn presence_snapshot(&self) -> SecondaryPresenceSnapshot {
        self.lock_presence().clone()
    }

    /// 应用一次自身完整档案（`GET /users/{self}`），只刷新自卡装扮字段。
    ///
    /// 返回装扮变化后的新快照（无变化 = None）：应用层据此发一次
    /// `secondarySelfUpdate`，前端自卡立刻换上头像框 / 横幅 / 徽章。
    /// 在场字段（state / location）不动——档案里的位置可能比 WS 正在维护的
    /// 实时位置旧。
    pub fn apply_self_profile(&self, profile: &Value) -> Option<SecondaryPresenceSnapshot> {
        let mut presence = self.lock_presence();
        presence
            .apply_self_profile_value(profile)
            .then(|| presence.clone())
    }

    /// 这条消息是否可能是自卡装扮变化的信号（本账号的 user-update）。
    ///
    /// VRChat 的 user-update 常常只带增量字段，装扮未必齐全；应用层据此按
    /// 60 秒节流补拉自己的完整档案。user-location 只动位置，好友事件不带
    /// 本人档案，一律返回 false。
    pub fn own_profile_update(&self, payload: &RealtimeWsMessagePayload) -> bool {
        let Some(event_kind) = RealtimeWsEventKind::from_payload(payload) else {
            return false;
        };
        if !matches!(event_kind, RealtimeWsEventKind::UserUpdate) {
            return false;
        }
        let content = payload.json.get("content").unwrap_or(&Value::Null);
        let Some(user) = content.get("user").and_then(Value::as_object) else {
            return false;
        };
        let event_user_id = normalize_user_id(&first_owned([
            user.text_field("id"),
            content.text_field("userId"),
        ]));
        !event_user_id.is_empty() && event_user_id == self.owner_user_id.as_str()
    }

    /// WS 连接建立：没有明确 state 时按在线兜底（通道本身即是在线证据）。
    pub fn mark_connected(&self) {
        let mut presence = self.lock_presence();
        if presence.state.trim().is_empty() || presence.state.eq_ignore_ascii_case("offline") {
            presence.state = "online".into();
        }
    }

    /// 补拉档案前捕获该好友当前的 rev（好友不在本代名册里时返回 None）。
    ///
    /// 与主通道一致：补拉是 HTTP 往返，返回时若该好友已被更新的 WS 事件改过
    /// （rev 前进），说明补拉结果基于更旧的状态，应用时应当丢弃。
    pub fn friend_rev_of(&self, user_id: &str) -> Option<u64> {
        self.friends.friend_rev_of(self.generation, user_id)
    }

    /// 应用 REST 补拉回来的完整用户档案（`GET /users/{id}`）。
    ///
    /// 走与主通道相同的 `Source::Api` 合并路径：完整档案覆盖变化的字段，
    /// 产出名册 upsert（`profile_json` 整份重写）与好友投影补丁。`expected_rev`
    /// 不匹配（期间有更新的 WS 事件）时返回 `None`，避免旧档案盖新状态。
    pub fn apply_refetched_user_profile(
        &self,
        user_id: &str,
        expected_rev: u64,
        profile: Value,
        received_at: &str,
    ) -> Option<RealtimeFriendOutput> {
        match self.friends.apply_refetched_user_profile_if_rev(
            self.generation,
            user_id,
            expected_rev,
            profile,
            received_at,
        ) {
            RealtimeFriendApplyResult::Output(output) => Some(*output),
            RealtimeFriendApplyResult::MissingBaseline | RealtimeFriendApplyResult::Ignored => None,
        }
    }

    /// 通道停止 / 认证失效时清空在场快照。
    pub fn clear_presence(&self) {
        let mut presence = self.lock_presence();
        if !presence.is_empty() {
            *presence = SecondaryPresenceSnapshot::default();
        }
    }

    fn lock_presence(&self) -> std::sync::MutexGuard<'_, SecondaryPresenceSnapshot> {
        self.presence
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    /// `pendingOffline` 到期回调（由应用层按 [`Self::set_roster`] /
    /// [`RealtimeFriendOutput::wake`] 返回的 `at_ms` 调度）。
    pub fn wake(&self, user_id: &str, now_iso: &str) -> Option<RealtimeFriendOutput> {
        self.friends.wake(user_id, now_iso)
    }

    pub fn owner_user_id(&self) -> &OwnerId {
        &self.owner_user_id
    }

    pub fn endpoint(&self) -> &str {
        &self.endpoint
    }
}

/// 从自身完整档案载荷提取 bio 观察（仅字符串 bio；与主通道自卡观察同口径）。
///
/// 第二通道的档案补拉拿到的是该账号自己的完整档案，应用层据此把 bio 记入
/// 该账号自己的 `{prefix}_self_profile_log`（owner = 本通道账号）。
pub fn self_profile_bio_observation(
    profile: &Value,
    observed_at: &str,
) -> Option<SelfProfileObservation> {
    let value = profile.get("bio").and_then(Value::as_str)?;
    Some(SelfProfileObservation {
        observed_at: observed_at.to_string(),
        field: SelfProfileField::Bio,
        value: value.to_string(),
    })
}

/// 解析换模 / 头像变更对应的 feed entry（主通道 `resolve_avatar_feed_entry`
/// 的公开包装；文件缓存解析逻辑完全复用）。
pub async fn resolve_secondary_avatar_feed_entry(
    file_cache: &FileCache,
    endpoint: &str,
    change: &FriendIconChange,
) -> Option<FeedLiveEntry> {
    resolve_avatar_feed_entry(file_cache, endpoint, change).await
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};
    use vrcx_0_core::realtime::RealtimeWsMessagePayload;

    use super::{SecondaryPresenceSnapshot, SecondaryRealtimeChannel, SecondaryRosterEntry};
    use crate::InstanceDwellRegistry;

    fn channel() -> SecondaryRealtimeChannel {
        SecondaryRealtimeChannel::new(1, std::sync::Arc::new(InstanceDwellRegistry::new()))
    }

    fn payload(value: Value) -> RealtimeWsMessagePayload {
        RealtimeWsMessagePayload {
            raw: value.to_string(),
            json: value,
            received_at: "2026-12-09T01:02:03.000Z".to_string(),
        }
    }

    fn roster() -> Vec<SecondaryRosterEntry> {
        vec![SecondaryRosterEntry {
            user_id: "usr_friend".into(),
            display_name: "Old Name".into(),
            trust_level: "Known User".into(),
            friend_number: 0,
            profile_json: None,
        }]
    }

    #[test]
    fn baseline_then_friend_online_produces_feed_entries() {
        let mut channel = channel();
        channel.set_roster(
            "usr_owner",
            "https://api.vrchat.cloud/api/1",
            "wss://pipeline.vrchat.cloud",
            roster(),
        );

        let output = channel
            .apply_message(&payload(json!({
                "type": "friend-online",
                "content": {
                    "userId": "usr_friend",
                    "user": {
                        "id": "usr_friend",
                        "displayName": "Old Name",
                        "state": "online",
                        "location": "wrld_1:1"
                    }
                }
            })))
            .expect("friend online should apply");

        assert_eq!(output.owner_user_id.as_str(), "usr_owner");
        assert_eq!(
            output.projection.owner_user_id, "usr_owner",
            "好友投影必须自带 owner（多账号前端按 owner 分流名册补丁）"
        );
        assert_eq!(
            output.projection.generation, 1,
            "投影代 = 本通道代，供前端做 stale 过滤"
        );
        assert!(
            output
                .persistence
                .feed_entries
                .iter()
                .any(|entry| entry.owner_user_id().is_empty()),
            "channel output leaves owner stamping to the application layer"
        );
    }

    #[test]
    fn hydrated_roster_profile_survives_partial_websocket_updates() {
        let mut channel = channel();
        channel.set_roster(
            "usr_owner",
            "https://api.vrchat.cloud/api/1",
            "wss://pipeline.vrchat.cloud",
            vec![SecondaryRosterEntry {
                user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Known User".into(),
                friend_number: 0,
                // 温备 / 上一通道留下的档案快照。
                profile_json: Some(
                    serde_json::json!({
                        "statusDescription": "old signature",
                        "bannerUrl": "https://images.example/banner.png",
                        "iconFrame": "invt_frame"
                    })
                    .to_string(),
                ),
            }],
        );

        // 局部补丁只带签名：合并基线后仍要保留横幅 / 头像框。
        let output = channel
            .apply_message(&payload(json!({
                "type": "friend-update",
                "content": {
                    "userId": "usr_friend",
                    "user": {
                        "id": "usr_friend",
                        "statusDescription": "new signature"
                    }
                }
            })))
            .expect("partial profile update should apply");

        let upsert = output
            .persistence
            .friend_log_upserts
            .iter()
            .find(|upsert| upsert.target_user_id == "usr_friend")
            .expect("profile change should upsert the roster row");
        let profile: serde_json::Value =
            serde_json::from_str(upsert.profile_json.as_deref().expect("profile json")).unwrap();
        assert_eq!(profile["statusDescription"], json!("new signature"));
        assert_eq!(
            profile["bannerUrl"],
            json!("https://images.example/banner.png")
        );
        assert_eq!(profile["iconFrame"], json!("invt_frame"));
    }

    #[test]
    fn refetched_profile_replaces_the_profile_subset_and_rejects_stale_revs() {
        let mut channel = channel();
        channel.set_roster(
            "usr_owner",
            "https://api.vrchat.cloud/api/1",
            "wss://pipeline.vrchat.cloud",
            vec![SecondaryRosterEntry {
                user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Known User".into(),
                friend_number: 0,
                profile_json: Some(
                    json!({
                        "statusDescription": "old signature",
                        "bannerUrl": "https://images.example/old-banner.png",
                        "iconFrame": "old-frame"
                    })
                    .to_string(),
                ),
            }],
        );

        let rev = channel.friend_rev_of("usr_friend").expect("friend rev");
        let output = channel
            .apply_refetched_user_profile(
                "usr_friend",
                rev,
                json!({
                    "id": "usr_friend",
                    "displayName": "Friend",
                    "statusDescription": "fresh signature",
                    "bannerUrl": "https://images.example/new-banner.png",
                    "iconFrame": "new-frame",
                    "nameplateEffect": "new-nameplate"
                }),
                "2026-12-09T01:02:04.000Z",
            )
            .expect("refetched profile should apply");

        let upsert = output
            .persistence
            .friend_log_upserts
            .iter()
            .find(|upsert| upsert.target_user_id == "usr_friend")
            .expect("refetched profile upserts the roster row");
        let profile: serde_json::Value =
            serde_json::from_str(upsert.profile_json.as_deref().expect("profile json")).unwrap();
        assert_eq!(profile["statusDescription"], json!("fresh signature"));
        assert_eq!(
            profile["bannerUrl"],
            json!("https://images.example/new-banner.png")
        );
        assert_eq!(profile["iconFrame"], json!("new-frame"));
        assert_eq!(profile["nameplateEffect"], json!("new-nameplate"));
        assert_eq!(
            output.projection.patches[0].user_id, "usr_friend",
            "the refetched profile must reach the projection"
        );

        // 补拉期间若有更新的 WS 事件（rev 前进），旧补拉结果必须被丢弃。
        channel
            .apply_message(&payload(json!({
                "type": "friend-update",
                "content": {
                    "userId": "usr_friend",
                    "user": {
                        "id": "usr_friend",
                        "statusDescription": "newer over websocket"
                    }
                }
            })))
            .expect("ws update should apply");
        assert!(channel
            .apply_refetched_user_profile(
                "usr_friend",
                rev,
                json!({ "id": "usr_friend", "statusDescription": "stale" }),
                "2026-12-09T01:02:05.000Z",
            )
            .is_none());
    }

    #[test]
    fn display_name_update_writes_upsert_and_feed_entry() {
        let mut channel = channel();
        channel.set_roster(
            "usr_owner",
            "https://api.vrchat.cloud/api/1",
            "wss://pipeline.vrchat.cloud",
            roster(),
        );

        let output = channel
            .apply_message(&payload(json!({
                "type": "friend-update",
                "content": {
                    "userId": "usr_friend",
                    "user": {
                        "id": "usr_friend",
                        "displayName": "New Name"
                    }
                }
            })))
            .expect("friend update should apply");

        let upsert = output
            .persistence
            .friend_log_upserts
            .iter()
            .find(|upsert| upsert.target_user_id == "usr_friend")
            .expect("rename should upsert the current roster row");
        assert_eq!(upsert.display_name, "New Name");
        assert_eq!(upsert.trust_level, "Known User");
        assert!(output
            .persistence
            .feed_entries
            .iter()
            .any(|entry| entry.entry_type() == "DisplayName"));
    }

    #[test]
    fn friend_add_for_unknown_user_creates_roster_row() {
        let mut channel = channel();
        channel.set_roster(
            "usr_owner",
            "https://api.vrchat.cloud/api/1",
            "wss://pipeline.vrchat.cloud",
            Vec::new(),
        );

        let output = channel
            .apply_message(&payload(json!({
                "type": "friend-add",
                "content": {
                    "userId": "usr_new",
                    "user": {
                        "id": "usr_new",
                        "displayName": "New Friend"
                    }
                }
            })))
            .expect("friend add should apply even without a local baseline row");

        assert!(output
            .persistence
            .friend_log_upserts
            .iter()
            .any(|upsert| upsert.target_user_id == "usr_new"));
        // 新好友没有历史编号，由持久化层分配。
        assert!(output
            .persistence
            .friend_log_upserts
            .iter()
            .any(|upsert| upsert.target_user_id == "usr_new" && upsert.friend_number == 0));
    }

    #[test]
    fn non_friend_events_are_ignored() {
        let mut channel = channel();
        channel.set_roster(
            "usr_owner",
            "https://api.vrchat.cloud/api/1",
            "wss://pipeline.vrchat.cloud",
            roster(),
        );

        assert!(channel
            .apply_message(&payload(json!({
                "type": "notification-v2",
                "content": { "id": "notif_1" }
            })))
            .is_none());
    }

    fn create_channel(owner: &str) -> SecondaryRealtimeChannel {
        let mut channel = channel();
        channel.set_roster(
            owner,
            "https://api.vrchat.cloud/api/1",
            "wss://pipeline.vrchat.cloud",
            roster(),
        );
        channel
    }

    #[test]
    fn notification_v2_event_produces_owner_stamped_output() {
        let channel = create_channel("usr_owner");

        let output = channel
            .apply_notification_message(&payload(json!({
                "type": "notification-v2",
                "content": {
                    "id": "notif_2",
                    "createdAt": "2026-12-09T01:02:03.000Z",
                    "type": "friendRequest",
                    "message": "Please add me",
                    "senderUserId": "usr_sender",
                    "senderUsername": "Sender"
                }
            })))
            .expect("notification-v2 should apply");

        assert_eq!(output.owner_user_id.as_str(), "usr_owner");
        assert_eq!(
            output.projection.owner_user_id, "usr_owner",
            "第二通道通知投影必须自述 owner"
        );
        assert_eq!(output.projection.generation, 1);
        assert_eq!(output.persistence.notification_v2_upserts.len(), 1);
        let notification = &output.persistence.notification_v2_upserts[0];
        assert_eq!(notification["id"], "notif_2");
        assert_eq!(notification["senderUsername"], "Sender");
        assert_eq!(output.projection.upserts.len(), 1);
        // 轻量通道：只进面板（notify_menu 取决于 seen），不发桌面通知 / 自动化。
        assert!(output.projection.upserts[0].notify_menu);
    }

    #[test]
    fn notification_v1_event_is_persisted_for_the_channel_owner() {
        let channel = create_channel("usr_owner");

        let output = channel
            .apply_notification_message(&payload(json!({
                "type": "notification",
                "content": {
                    "id": "notif_v1",
                    "type": "invite",
                    "senderUserId": "usr_sender",
                    "senderUsername": "Sender",
                    "message": "Join me"
                }
            })))
            .expect("notification should apply");

        assert_eq!(output.owner_user_id.as_str(), "usr_owner");
        assert_eq!(output.persistence.notification_v1_upserts.len(), 1);
        assert!(output.projection.seen_ids.is_empty());
    }

    #[test]
    fn notification_helpers_skip_non_notification_events() {
        let channel = create_channel("usr_owner");

        assert!(channel
            .apply_notification_message(&payload(json!({
                "type": "friend-online",
                "content": { "userId": "usr_friend" }
            })))
            .is_none());
        assert!(channel
            .apply_notification_message(&payload(json!({
                "type": "notification-v2-delete",
                "content": { "ids": ["notif_2"] }
            })))
            .is_some());
    }

    fn presence_channel() -> SecondaryRealtimeChannel {
        let mut channel = channel();
        channel.set_roster(
            "usr_owner",
            "https://api.vrchat.cloud/api/1",
            "wss://pipeline.vrchat.cloud",
            roster(),
        );
        channel
    }

    #[test]
    fn own_user_events_update_the_presence_snapshot() {
        let channel = presence_channel();

        assert!(channel
            .apply_message(&payload(json!({
                "type": "user-update",
                "content": {
                    "userId": "usr_owner",
                    "user": {
                        "id": "usr_owner",
                        "status": "join me",
                        "statusDescription": " hello ",
                        "state": "online"
                    }
                }
            })))
            .is_none());
        assert!(channel
            .apply_message(&payload(json!({
                "type": "user-location",
                "content": {
                    "userId": "usr_owner",
                    "location": "wrld_1:1",
                    "worldId": "wrld_1"
                }
            })))
            .is_none());

        let presence = channel.presence_snapshot();
        assert_eq!(presence.state, "online");
        assert_eq!(presence.status, "join me");
        assert_eq!(presence.status_description, "hello");
        assert_eq!(presence.location, "wrld_1:1");
        assert_eq!(presence.world_id, "wrld_1");
    }

    #[test]
    fn friend_events_do_not_touch_the_presence_snapshot() {
        let channel = presence_channel();

        channel.apply_message(&payload(json!({
            "type": "friend-online",
            "content": {
                "userId": "usr_friend",
                "user": {
                    "id": "usr_friend",
                    "displayName": "Friend",
                    "state": "online",
                    "location": "wrld_1:1"
                }
            }
        })));

        let presence = channel.presence_snapshot();
        assert!(presence.state.is_empty());
        assert!(presence.location.is_empty());
    }

    #[test]
    fn offline_location_and_clear_reset_the_presence_snapshot() {
        let channel = presence_channel();
        channel.apply_message(&payload(json!({
            "type": "user-location",
            "content": {
                "userId": "usr_owner",
                "location": "wrld_1:1",
                "worldId": "wrld_1"
            }
        })));
        channel.mark_connected();
        assert_eq!(channel.presence_snapshot().state, "online");

        channel.apply_message(&payload(json!({
            "type": "user-location",
            "content": {
                "userId": "usr_owner",
                "location": "offline:offline"
            }
        })));
        assert_eq!(channel.presence_snapshot().state, "offline");

        channel.clear_presence();
        assert_eq!(
            channel.presence_snapshot(),
            super::SecondaryPresenceSnapshot::default()
        );
    }

    #[test]
    fn events_for_another_user_do_not_change_presence() {
        let channel = presence_channel();

        channel.apply_message(&payload(json!({
            "type": "user-location",
            "content": {
                "userId": "usr_friend",
                "location": "wrld_9:9",
                "worldId": "wrld_9"
            }
        })));

        assert!(channel.presence_snapshot().location.is_empty());
    }

    fn own_profile() -> Value {
        json!({
            "id": "usr_owner",
            "state": "offline",
            "location": "wrld_9:9",
            "status": "busy",
            "statusDescription": "rest",
            "iconFrame": "frame_1",
            "nameplateEffect": " nameplate_1 ",
            "profileEffect": "effect_1",
            "bannerUrl": "https://images.example/banner.png",
            "bannerType": "userBanner",
            "bannerColor": "112233",
            "iconUrl": "",
            "badges": [{ "badgeId": "bdg_1" }],
            "tags": ["system_trust_basic", "system_trust_trusted"],
            "developerType": "none"
        })
    }

    #[test]
    fn self_profile_fills_the_profile_subset_only() {
        let channel = presence_channel();

        let snapshot = channel
            .apply_self_profile(&own_profile())
            .expect("decoration changes the snapshot");

        assert_eq!(snapshot.icon_frame.as_deref(), Some("frame_1"));
        assert_eq!(snapshot.nameplate_effect.as_deref(), Some("nameplate_1"));
        assert_eq!(snapshot.profile_effect.as_deref(), Some("effect_1"));
        assert_eq!(
            snapshot.banner_url.as_deref(),
            Some("https://images.example/banner.png")
        );
        assert_eq!(snapshot.banner_type.as_deref(), Some("userBanner"));
        assert_eq!(snapshot.banner_color.as_deref(), Some("112233"));
        assert_eq!(snapshot.icon_url, None, "空串按「没有这个装扮」处理");
        // badges 是 RawJson（架构边界），按解包后的 Value 比较。
        assert_eq!(
            snapshot
                .badges
                .as_ref()
                .and_then(|badges| badges.first())
                .map(|badge| badge.0.clone()),
            Some(json!({ "badgeId": "bdg_1" }))
        );
        // 信任档与装扮同源：tags 折算出最高等级，原样保留 tags。
        assert_eq!(snapshot.trust_level.as_deref(), Some("Known User"));
        assert_eq!(
            snapshot.tags,
            Some(vec![
                "system_trust_basic".to_string(),
                "system_trust_trusted".to_string()
            ])
        );
        // 档案里的旧在在场字段不能覆盖 WS 正在维护的实时状态。
        assert!(snapshot.state.is_empty());
        assert!(snapshot.location.is_empty());
        assert!(snapshot.status.is_empty());

        // 同一份档案再应用一次：快照没变 → 不产生投影。
        assert!(channel.apply_self_profile(&own_profile()).is_none());
    }

    #[test]
    fn self_profile_trust_prefers_tags_and_falls_back_to_the_explicit_level() {
        let channel = presence_channel();

        // 没有 tags：退回显式 trustLevel。
        let snapshot = channel
            .apply_self_profile(&json!({
                "id": "usr_owner",
                "trustLevel": " Trusted User "
            }))
            .expect("explicit trust level changes the snapshot");
        assert_eq!(snapshot.trust_level.as_deref(), Some("Trusted User"));
        assert_eq!(snapshot.tags, None);

        // 有 tags：按标签重算（"trusted" = Known User），显式字段可能滞后。
        let snapshot = channel
            .apply_self_profile(&json!({
                "id": "usr_owner",
                "trustLevel": "Trusted User",
                "tags": ["system_trust_known"],
                "developerType": "none"
            }))
            .expect("tags recompute the trust level");
        assert_eq!(snapshot.trust_level.as_deref(), Some("User"));
        assert_eq!(snapshot.tags, Some(vec!["system_trust_known".to_string()]));
    }

    #[test]
    fn self_profile_without_trust_metadata_keeps_the_known_level() {
        let channel = presence_channel();
        channel
            .apply_self_profile(&json!({
                "id": "usr_owner",
                "tags": ["system_trust_veteran"],
                "developerType": "none"
            }))
            .expect("trust level");

        // 裁剪载荷（只有装扮、没有 tags / trustLevel）不得把已知等级清成未知，
        // 反之外部工具只给 developerType 也不能单独把等级算成 Visitor。
        let snapshot = channel
            .apply_self_profile(&json!({
                "id": "usr_owner",
                "iconFrame": "frame_2",
                "developerType": "internal"
            }))
            .expect("decoration change");
        assert_eq!(snapshot.icon_frame.as_deref(), Some("frame_2"));
        assert_eq!(snapshot.trust_level.as_deref(), Some("Trusted User"));
        assert_eq!(
            snapshot.tags,
            Some(vec!["system_trust_veteran".to_string()])
        );
    }

    #[test]
    fn self_profile_replaces_removed_decoration_fields() {
        let channel = presence_channel();
        channel
            .apply_self_profile(&json!({
                "id": "usr_owner",
                "iconFrame": "frame_1",
                "bannerUrl": "https://images.example/banner-1.png"
            }))
            .expect("first decoration");

        // 用户卸下头像框、换横幅：完整档案里没有 iconFrame，旧值必须清掉。
        let snapshot = channel
            .apply_self_profile(&json!({
                "id": "usr_owner",
                "bannerUrl": "https://images.example/banner-2.png"
            }))
            .expect("changed decoration");
        assert_eq!(snapshot.icon_frame, None);
        assert_eq!(
            snapshot.banner_url.as_deref(),
            Some("https://images.example/banner-2.png")
        );
    }

    #[test]
    fn own_events_keep_the_fetched_decoration() {
        let channel = presence_channel();
        channel
            .apply_self_profile(&json!({ "id": "usr_owner", "iconFrame": "frame_1" }))
            .expect("decoration");

        channel.apply_message(&payload(json!({
            "type": "user-update",
            "content": {
                "userId": "usr_owner",
                "user": { "id": "usr_owner", "state": "online", "location": "wrld_1:1" }
            }
        })));

        let presence = channel.presence_snapshot();
        assert_eq!(presence.state, "online");
        assert_eq!(presence.icon_frame.as_deref(), Some("frame_1"));
    }

    #[test]
    fn clear_presence_drops_the_decoration_too() {
        let channel = presence_channel();
        channel
            .apply_self_profile(&json!({ "id": "usr_owner", "iconFrame": "frame_1" }))
            .expect("decoration");

        channel.clear_presence();

        assert_eq!(
            channel.presence_snapshot(),
            SecondaryPresenceSnapshot::default()
        );
    }

    #[test]
    fn clear_presence_drops_a_trust_only_snapshot() {
        let channel = presence_channel();
        // 只有信任档没有装扮：通道停止时也不能留下来（自卡不能停在旧账号）。
        channel
            .apply_self_profile(&json!({ "id": "usr_owner", "tags": ["system_trust_basic"] }))
            .expect("trust level");

        channel.clear_presence();

        assert_eq!(
            channel.presence_snapshot(),
            SecondaryPresenceSnapshot::default()
        );
    }

    #[test]
    fn own_profile_update_flags_only_the_own_user_update() {
        let channel = presence_channel();

        assert!(channel.own_profile_update(&payload(json!({
            "type": "user-update",
            "content": {
                "userId": "usr_owner",
                "user": { "id": "usr_owner", "iconFrame": "frame_1" }
            }
        }))));
        // 好友 / 别的账号的 user-update 不是本人档案信号。
        assert!(!channel.own_profile_update(&payload(json!({
            "type": "user-update",
            "content": { "userId": "usr_friend", "user": { "id": "usr_friend" } }
        }))));
        // 位置事件只动位置，不带档案。
        assert!(!channel.own_profile_update(&payload(json!({
            "type": "user-location",
            "content": { "userId": "usr_owner", "location": "wrld_1:1" }
        }))));
        assert!(!channel.own_profile_update(&payload(json!({
            "type": "friend-online",
            "content": { "userId": "usr_owner", "user": { "id": "usr_owner" } }
        }))));
    }
}
