use vrcx_0_core::presence::{LeaveTarget, Place};

use super::evidence::{Claim, Evidence};

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Phase {
    Offline {
        changed_ms: Option<i64>,
        left_ms: Option<i64>,
    },
    Active {
        changed_ms: Option<i64>,
        platform: String,
    },
    Online(OnlineState),
    PendingOffline {
        held: OnlineState,
        target: LeaveTarget,
        deadline_ms: i64,
        left_ms: Option<i64>,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct OnlineState {
    pub(crate) place: Place,
    pub(crate) since_ms: i64,
    pub(crate) travel_from: Option<Stay>,
    pub(crate) platform: String,
    pub(crate) online_since_ms: Option<i64>,
    /// `true` 表示 `online_since_ms` 只是下界（第一次看到在线的时刻），
    /// 不是确切的本次会话起点。
    pub(crate) online_since_lower_bound: bool,
    pub(crate) live_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Stay {
    pub(crate) place: Place,
    pub(crate) since_ms: i64,
}

impl Phase {
    pub(crate) fn offline() -> Self {
        Self::Offline {
            changed_ms: None,
            left_ms: None,
        }
    }

    /// 用一条证据从零构造阶段。
    ///
    /// 在线起点：基线证据带来的库内回填（[`Evidence::baseline_online_since_ms`]）
    /// 是确切起点（`lower_bound = false`）；没有回填时，实时证据（`live = true`）
    /// 用事件时间作确切起点；基线（`live = false`）只知道「现在在线」，把基线
    /// 构建时刻 `now_ms` 当作下界起点并标记 `lower_bound = true`。
    pub(crate) fn initial(evidence: &Evidence, now_ms: i64, live: bool) -> Self {
        match &evidence.claim {
            Claim::Online { place, platform } => {
                let (online_since_ms, online_since_lower_bound) =
                    match evidence.baseline_online_since_ms {
                        Some(since_ms) => (Some(since_ms), false),
                        None if live => (Some(now_ms), false),
                        None => (Some(now_ms), true),
                    };
                Self::Online(OnlineState::arrive(
                    place.clone(),
                    platform.clone(),
                    now_ms,
                    live,
                    online_since_ms,
                    online_since_lower_bound,
                ))
            }
            Claim::Active { platform } => Self::Active {
                changed_ms: None,
                platform: platform.clone(),
            },
            _ => Self::offline(),
        }
    }

    pub(crate) fn wake_at(&self) -> Option<i64> {
        match self {
            Self::PendingOffline { deadline_ms, .. } => Some(*deadline_ms),
            _ => None,
        }
    }

    pub(crate) fn is_online_section(&self) -> bool {
        matches!(self, Self::Online(_) | Self::PendingOffline { .. })
    }

    pub(crate) fn online_state(&self) -> Option<&OnlineState> {
        match self {
            Self::Online(state) | Self::PendingOffline { held: state, .. } => Some(state),
            _ => None,
        }
    }

    pub(crate) fn left(
        target: LeaveTarget,
        platform: String,
        now_ms: i64,
        left_ms: Option<i64>,
    ) -> Self {
        match target {
            LeaveTarget::Offline => Self::Offline {
                changed_ms: Some(now_ms),
                left_ms,
            },
            LeaveTarget::Active => Self::Active {
                changed_ms: Some(now_ms),
                platform,
            },
        }
    }
}

impl OnlineState {
    pub(crate) fn arrive(
        place: Place,
        platform: String,
        now_ms: i64,
        live: bool,
        online_since_ms: Option<i64>,
        online_since_lower_bound: bool,
    ) -> Self {
        Self {
            place,
            since_ms: now_ms,
            travel_from: None,
            platform,
            online_since_ms,
            online_since_lower_bound,
            live_ms: live.then_some(now_ms),
        }
    }
}
