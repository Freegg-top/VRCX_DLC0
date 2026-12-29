//! 好友在场三档判定与快照行（第二通道连接刷新 / WS 事件 / 温备对账共用）。
//!
//! VRChat 的好友在场有三档，落库口径必须能区分它们（副账号名册读侧
//! `AccountFriendEntry.state` 直接消费这里产出的 `state` 字符串）：
//!
//! - `active`：在线但不在游戏里（REST 好友行 `platform === 'web'`）；
//! - `online`：在场 / 在游戏中（`platform` 非空且不是 web，或位置是在场证据）；
//! - `offline`：平台缺失 / `offline`，且没有在场位置证据。
//!
//! 判定照老 VRCX 的 `refreshFriendsStatus`：platform 是权威信号；平台缺失的
//! 异常数据用位置兜底（位置在实例 / private 就是在线），绝不把在场好友写成离线。
//!
//! 2026-12-11 起三档同时写进 `{prefix}_friend_presence_state`：过去
//! `{prefix}_feed_online_offline` 只能表达两档，web 在线的好友在库里记成
//! Online，名册读侧于是显示成 online，且连接期间状态没变过的好友会一直停在
//! 旧快照上。快照表是「最近一次被观察到的真实在场」，按 `updated_at` 单调写入。

use serde_json::Value;
use vrcx_0_core::presence::{
    is_offline_location_proof, is_online_location_proof, Place, PresencePlace, PresenceView,
};

/// 在场快照里的 `online` 档。
pub const FRIEND_STATE_ONLINE: &str = "online";
/// 在场快照里的 `active` 档（在线但不在游戏里 / web）。
pub const FRIEND_STATE_ACTIVE: &str = "active";
/// 在场快照里的 `offline` 档。
pub const FRIEND_STATE_OFFLINE: &str = "offline";

/// API 行没给位置时的在线哨兵：platform 非空但 location 缺失 / 是 `offline`
/// 属于异常数据，至少让快照保持「在线且位置未知」，而不是落成离线。
pub const FRIEND_UNKNOWN_ONLINE_LOCATION: &str = "private";

/// 好友在场的三档（与前端 `SecondaryPresenceKind` 同义）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FriendPresenceKind {
    Online,
    Active,
    Offline,
}

impl FriendPresenceKind {
    /// 从 REST 好友行（`auth/user/friends` 的一个对象）判定真实在场。
    pub fn from_api_row(entry: &Value) -> Self {
        let text = |key: &str| {
            entry
                .get(key)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .trim()
        };
        let platform = text("platform");
        let location = text("location");
        // 明确的 `offline` 平台是权威离线：位置可能是上一次在线会话的遗留。
        if platform.eq_ignore_ascii_case("offline") {
            return Self::Offline;
        }
        if platform.is_empty() {
            // 平台字段缺失（API 偶发）：只有在位置是在场证据时才按在线处理。
            return if is_online_location_proof(location) {
                Self::Online
            } else {
                Self::Offline
            };
        }
        if platform.eq_ignore_ascii_case("web") {
            Self::Active
        } else {
            Self::Online
        }
    }

    /// 从 WS 归约出的在场视图判定档位（第二通道好友投影同源）。
    pub fn from_presence_view(view: &PresenceView) -> Self {
        match view {
            PresenceView::Online { .. } | PresenceView::PendingOffline { .. } => Self::Online,
            PresenceView::Active { .. } => Self::Active,
            PresenceView::Offline { .. } => Self::Offline,
        }
    }

    /// 落库 / 投影用的状态字符串。
    pub fn as_state(self) -> &'static str {
        match self {
            Self::Online => FRIEND_STATE_ONLINE,
            Self::Active => FRIEND_STATE_ACTIVE,
            Self::Offline => FRIEND_STATE_OFFLINE,
        }
    }

    /// 是否算「在场」（含 web 的 active 档）。
    pub fn is_present(self) -> bool {
        !matches!(self, Self::Offline)
    }
}

/// 一次观察产生的一行在场快照（`{prefix}_friend_presence_state` 的写入载荷）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FriendPresenceStateRow {
    pub user_id: String,
    /// `online` / `active` / `offline`。
    pub state: String,
    /// 最后已知位置（离线 / active 档为空串）。
    pub location: String,
    /// VRChat 平台（`web` / `standalonewindows` / ...；离线为空串）。
    pub platform: String,
    /// 观察时间（RFC3339）；写入按它单调，旧观察不会覆盖新行。
    pub updated_at: String,
}

impl FriendPresenceStateRow {
    /// 从一条 REST 好友行生成快照行；空 id / 自己返回 None。
    pub fn from_api_row(entry: &Value, owner_user_id: &str, updated_at: &str) -> Option<Self> {
        let user_id = entry
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default();
        if user_id.is_empty() || user_id == owner_user_id.trim() {
            return None;
        }
        let kind = FriendPresenceKind::from_api_row(entry);
        let platform = entry
            .get("platform")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();
        let raw_location = entry
            .get("location")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim();
        let location = match kind {
            FriendPresenceKind::Online => {
                if raw_location.is_empty() || is_offline_location_proof(raw_location) {
                    FRIEND_UNKNOWN_ONLINE_LOCATION.to_string()
                } else {
                    raw_location.to_string()
                }
            }
            // active 档（web）不在实例里；离线档的旧位置不再可信。
            FriendPresenceKind::Active | FriendPresenceKind::Offline => String::new(),
        };
        Some(Self {
            user_id: user_id.to_string(),
            state: kind.as_state().to_string(),
            location,
            platform: if kind.is_present() {
                platform
            } else {
                String::new()
            },
            updated_at: updated_at.to_string(),
        })
    }

    /// 从 WS 归约出的在场视图生成快照行（好友投影补丁里的 `presence.view`）。
    pub fn from_presence_view(
        user_id: &str,
        view: &PresenceView,
        updated_at: &str,
    ) -> Option<Self> {
        let user_id = user_id.trim();
        if user_id.is_empty() {
            return None;
        }
        let kind = FriendPresenceKind::from_presence_view(view);
        let location = view
            .place()
            .map(|place| place.location.tag.trim())
            .filter(|location| !location.is_empty())
            .unwrap_or_default()
            .to_string();
        Some(Self {
            user_id: user_id.to_string(),
            state: kind.as_state().to_string(),
            location,
            platform: view.platform().trim().to_string(),
            updated_at: updated_at.to_string(),
        })
    }
}

/// 从 REST 好友行构造与主通道同形的在场视图（全量名册刷新投影用）。
///
/// 位置缺失 / 是 `offline` 的在线好友用 `private` 哨兵：投影必须保持「在线
/// 且位置未知」，不能落成离线（否则前端会把好友划进离线桶）。
///
/// REST 行只说明「现在在线」，不带确切起点：没有库内记录的在线好友用本轮
/// 首次看到在线的时刻 `now_ms` 作为下界起点（`online_since_lower_bound = true`）。
/// 连接时全量刷新若能从库里拿到确切起点，用
/// [`api_row_presence_view_with_since`] 一并带上——否则整批刷新会把前端刚
/// 拿到的在线起点覆写成 null。
pub fn api_row_presence_view(kind: FriendPresenceKind, entry: &Value, now_ms: i64) -> PresenceView {
    api_row_presence_view_with_since(kind, entry, None, now_ms)
}

/// 同 [`api_row_presence_view`]，但可带上库里已知的当前会话在线起点
/// （epoch 毫秒，来源见 `account_friend_online_since_ms`）。
///
/// - 有确切记录（`Some`）：使用确切起点，`online_since_lower_bound = false`；
/// - 没有确切记录（`None`）：用首次看到在线的时刻 `now_ms` 作为下界起点并
///   标记 `online_since_lower_bound = true`。
///
/// 只有 `Online` 档有位放起点（`Active` / `Offline` 视图没有该字段）；
/// 调用方给非 `Online` 档传 `Some` 时忽略。
pub fn api_row_presence_view_with_since(
    kind: FriendPresenceKind,
    entry: &Value,
    online_since_ms: Option<i64>,
    now_ms: i64,
) -> PresenceView {
    let text = |key: &str| {
        entry
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
    };
    let platform = text("platform").to_string();
    match kind {
        FriendPresenceKind::Active => PresenceView::Active { platform },
        FriendPresenceKind::Online => {
            let row_location = text("location");
            let location = if row_location.is_empty() || is_offline_location_proof(row_location) {
                FRIEND_UNKNOWN_ONLINE_LOCATION
            } else {
                row_location
            };
            let place = Place::from_location(location, text("travelingToLocation"));
            let (online_since_ms, online_since_lower_bound) = match online_since_ms {
                Some(since_ms) => (Some(since_ms), false),
                None => (Some(now_ms), true),
            };
            PresenceView::Online {
                place: PresencePlace::new(&place),
                platform,
                online_since_ms,
                online_since_lower_bound,
            }
        }
        FriendPresenceKind::Offline => PresenceView::Offline { since_ms: None },
    }
}

#[cfg(test)]
mod tests;
