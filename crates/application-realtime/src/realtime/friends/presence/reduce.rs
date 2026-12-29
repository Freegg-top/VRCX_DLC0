use vrcx_0_core::presence::{LeaveTarget, Place};

use crate::realtime::runtime_types::PENDING_OFFLINE_DELAY_MS;

use super::evidence::{Claim, Evidence, Source};
use super::model::{OnlineState, Phase, Stay};

pub(crate) const BASELINE_CONFLICT_WINDOW_MS: i64 = 300_000;

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Step {
    pub(crate) next: Phase,
    pub(crate) wake_at_ms: Option<i64>,
    pub(crate) refetch: bool,
}

pub(crate) fn reduce(prev: &Phase, evidence: &Evidence, now_ms: i64) -> Step {
    let next = observe(prev, evidence, now_ms);
    let refetch = evidence.refetch_hint || needs_refetch(evidence, &next);
    step(prev, next, refetch)
}

pub(crate) fn wake(prev: &Phase, now_ms: i64) -> Step {
    step(prev, fire_due(prev, now_ms), false)
}

fn step(prev: &Phase, next: Phase, refetch: bool) -> Step {
    let wake_at_ms = next.wake_at().filter(|at| prev.wake_at() != Some(*at));
    Step {
        next,
        wake_at_ms,
        refetch,
    }
}

fn observe(prev: &Phase, evidence: &Evidence, now_ms: i64) -> Phase {
    let baseline = evidence.source == Source::Baseline;
    let left_ms = (evidence.source == Source::Ws).then_some(now_ms);
    match (prev, &evidence.claim) {
        (_, Claim::Nothing) => prev.clone(),
        (Phase::Offline { .. } | Phase::Active { .. }, Claim::Online { place, platform }) => {
            if baseline && changed_recently(prev, now_ms) {
                return prev.clone();
            }
            let (online_since_ms, online_since_lower_bound) =
                arrival_online_since(evidence, baseline, now_ms);
            Phase::Online(OnlineState::arrive(
                place.clone(),
                platform.clone(),
                now_ms,
                !baseline,
                online_since_ms,
                online_since_lower_bound,
            ))
        }
        (Phase::Active { changed_ms, .. }, Claim::Active { platform }) => Phase::Active {
            changed_ms: *changed_ms,
            platform: platform.clone(),
        },
        (Phase::Offline { .. }, Claim::Active { platform }) => {
            Phase::left(LeaveTarget::Active, platform.clone(), now_ms, None)
        }
        (Phase::Active { .. }, Claim::Offline) => {
            Phase::left(LeaveTarget::Offline, String::new(), now_ms, left_ms)
        }
        (Phase::Offline { changed_ms, .. }, Claim::Offline) if baseline => Phase::Offline {
            changed_ms: *changed_ms,
            left_ms: None,
        },
        (Phase::Offline { .. }, Claim::Offline)
        | (Phase::Offline { .. } | Phase::Active { .. }, Claim::NotInGame | Claim::Place { .. }) => {
            prev.clone()
        }
        (Phase::Online(state), Claim::Online { place, platform }) => {
            let arrived = place.instance_tag().is_some()
                && place.instance_tag() == state.place.traveling_to();
            let live_recently = state
                .live_ms
                .is_some_and(|live_ms| now_ms - live_ms < BASELINE_CONFLICT_WINDOW_MS);
            if baseline && *place != state.place && !arrived && live_recently {
                return prev.clone();
            }
            let mut next = observe_place(state, place, evidence.source, now_ms);
            next.platform = platform.clone();
            backfill_online_since(&mut next, evidence);
            Phase::Online(next)
        }
        (Phase::Online(state), Claim::Place { place }) => {
            let mut next = observe_place(state, place, evidence.source, now_ms);
            backfill_online_since(&mut next, evidence);
            Phase::Online(next)
        }
        (Phase::Online(state), Claim::Active { platform }) => {
            let mut held = state.clone();
            backfill_online_since(&mut held, evidence);
            leave(
                &held,
                LeaveTarget::Active,
                platform.clone(),
                evidence.source,
                now_ms,
            )
        }
        (Phase::Online(state), Claim::Offline | Claim::NotInGame) => {
            let mut held = state.clone();
            backfill_online_since(&mut held, evidence);
            leave(
                &held,
                LeaveTarget::Offline,
                String::new(),
                evidence.source,
                now_ms,
            )
        }
        (Phase::PendingOffline { held, .. }, Claim::Online { place, platform }) => {
            if baseline {
                return prev.clone();
            }
            let mut next = observe_place(held, place, evidence.source, now_ms);
            next.platform = platform.clone();
            backfill_online_since(&mut next, evidence);
            Phase::Online(next)
        }
        (
            Phase::PendingOffline {
                held,
                target,
                deadline_ms,
                left_ms,
            },
            Claim::Place { place },
        ) => {
            let mut held = observe_place(held, place, evidence.source, now_ms);
            backfill_online_since(&mut held, evidence);
            Phase::PendingOffline {
                held,
                target: *target,
                deadline_ms: *deadline_ms,
                left_ms: *left_ms,
            }
        }
        (
            Phase::PendingOffline { .. },
            Claim::NotInGame | Claim::Active { .. } | Claim::Offline,
        ) => prev.clone(),
    }
}

fn leave(
    state: &OnlineState,
    target: LeaveTarget,
    platform: String,
    source: Source,
    now_ms: i64,
) -> Phase {
    if source == Source::TrustedAdd {
        return Phase::left(target, platform, now_ms, None);
    }
    Phase::PendingOffline {
        held: state.clone(),
        target,
        deadline_ms: now_ms + PENDING_OFFLINE_DELAY_MS,
        left_ms: (source == Source::Ws).then_some(now_ms),
    }
}

/// 从「离线 / Active」进入在线时写什么起点。
///
/// - 基线证据带库内回填（最近一条仍是 `Online` 的事件）：确切起点；
/// - 实时证据（WS / 可信新增 / 资料重取）用本次事件时间，确切；
/// - 基线（启动 / 重连全量名册）没有回填时只知道现在在线：基线构建时刻
///   `now_ms` 作为下界起点，并用标记与确切起点区分。
fn arrival_online_since(evidence: &Evidence, baseline: bool, now_ms: i64) -> (Option<i64>, bool) {
    if baseline {
        match evidence.baseline_online_since_ms {
            Some(since_ms) => (Some(since_ms), false),
            None => (Some(now_ms), true),
        }
    } else {
        (Some(now_ms), false)
    }
}

/// 起点回填：库内确切起点优先。
///
/// 已有实时确切起点时绝不被库里的旧值覆盖；已有下界起点（第一次看到在线
/// 的时刻）时用库内确切记录升级它；没有回填证据时保持原样。
fn backfill_online_since(state: &mut OnlineState, evidence: &Evidence) {
    let Some(since_ms) = evidence.baseline_online_since_ms else {
        return;
    };
    if state.online_since_ms.is_none() || state.online_since_lower_bound {
        state.online_since_ms = Some(since_ms);
        state.online_since_lower_bound = false;
    }
}

fn fire_due(prev: &Phase, now_ms: i64) -> Phase {
    match prev {
        Phase::PendingOffline {
            held,
            target,
            deadline_ms,
            left_ms,
        } if now_ms >= *deadline_ms => {
            Phase::left(*target, held.platform.clone(), now_ms, *left_ms)
        }
        _ => prev.clone(),
    }
}

fn changed_recently(phase: &Phase, now_ms: i64) -> bool {
    match phase {
        Phase::Offline { changed_ms, .. } | Phase::Active { changed_ms, .. } => {
            changed_ms.is_some_and(|changed_ms| now_ms - changed_ms < BASELINE_CONFLICT_WINDOW_MS)
        }
        _ => false,
    }
}

fn needs_refetch(evidence: &Evidence, next: &Phase) -> bool {
    let claimed_place = match &evidence.claim {
        Claim::Online { place, .. } | Claim::Place { place } => Some(place),
        _ => None,
    };
    let online = next.is_online_section();
    match next {
        Phase::Online(state) if evidence.source == Source::Ws && state.place == Place::Unknown => {
            return true;
        }
        _ => {}
    }
    if !online && claimed_place.is_some_and(|place| place.instance_tag().is_some()) {
        return true;
    }
    evidence.source == Source::Baseline
        && matches!(evidence.claim, Claim::Online { .. })
        && !matches!(next, Phase::Online(_))
}

fn observe_place(state: &OnlineState, place: &Place, source: Source, now_ms: i64) -> OnlineState {
    let mut next = advance(state, place, now_ms);
    next.live_ms = if source != Source::Baseline {
        Some(now_ms)
    } else if next.place != state.place {
        None
    } else {
        state.live_ms
    };
    next
}

fn advance(state: &OnlineState, place: &Place, now_ms: i64) -> OnlineState {
    let mut next = state.clone();
    if *place == Place::Unknown || *place == state.place {
        return next;
    }
    match (&state.place, place) {
        (Place::Traveling { .. }, Place::Traveling { .. }) => {
            next.place = place.clone();
            return next;
        }
        (_, Place::Traveling { .. }) => {
            next.travel_from = state.place.is_gps_endpoint().then(|| Stay {
                place: state.place.clone(),
                since_ms: state.since_ms,
            });
            next.place = place.clone();
            next.since_ms = now_ms;
            return next;
        }
        _ => {}
    }
    let restored = next
        .travel_from
        .take()
        .filter(|stay| *place == stay.place)
        .map(|stay| stay.since_ms);
    next.place = place.clone();
    next.since_ms = restored.unwrap_or(now_ms);
    next
}
