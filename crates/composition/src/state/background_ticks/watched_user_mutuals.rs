use std::sync::{atomic::AtomicBool, Arc};

use vrcx_0_application::social::{
    BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS, BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
};
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::watched_users::watched_users_list;

use super::super::{
    background_capability_session_identity, background_capability_session_matches,
    emit_background_warning, SharedAtomicFlagGuard,
};
use super::BackgroundTickContext;

/// 低频比对关注玩家的 mutual 好友（样板：run_background_watched_user_refresh）。
///
/// 与 90s 档案轮询共用关注列表，但走独立的 15 分钟节奏：mutual 端点是
/// 429 重灾区，串行逐人 + 每人 1 秒限速 + 命中即熔断本轮的语义都在
/// RealtimeHostRuntime::refresh_watched_user_mutuals 内部实现，
/// 这里只负责会话守卫、取关注列表与后台任务记账。
pub(in crate::state) async fn run_background_watched_user_mutual_refresh(
    context: &BackgroundTickContext<'_>,
    refresh_running: &Arc<AtomicBool>,
) {
    let Some(_refresh_guard) = SharedAtomicFlagGuard::try_acquire(refresh_running) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
            "Background watched user mutual refresh is already running.",
            BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS,
        );
        return;
    };
    let Some(session) = background_capability_session_identity(context.session_slot) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
            "Background watched user mutual refresh is waiting for an authenticated session.",
            BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS,
        );
        return;
    };
    let watched =
        match watched_users_list(context.db, OwnerId::new(session.current_user_id.clone())) {
            Ok(watched) => watched,
            Err(error) => {
                tracing::warn!(error = %error, "watched user list read failed");
                emit_background_warning(
                    context.runtime_context,
                    context.backend_runtime,
                    format!("watched user list read failed: {error}."),
                );
                context
                    .background_jobs
                    .mark_failed(BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB, error.to_string());
                context.background_jobs.mark_scheduled(
                    BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
                    "Next background watched user mutual refresh is waiting.",
                    BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS,
                );
                return;
            }
        };
    let watched_user_ids = watched
        .into_iter()
        .map(|entry| entry.user_id)
        .filter(|user_id| !user_id.is_empty())
        .collect::<Vec<_>>();
    if watched_user_ids.is_empty() {
        context.background_jobs.mark_scheduled(
            BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
            "No non-friend users are watched.",
            BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS,
        );
        return;
    }
    context.background_jobs.mark_running(
        BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
        "Refreshing watched user mutual friends.",
    );
    let summary = context
        .realtime_runtime
        .refresh_watched_user_mutuals(
            OwnerId::new(session.current_user_id.clone()),
            session.endpoint.clone(),
            watched_user_ids,
        )
        .await;
    if !background_capability_session_matches(context.session_slot, &session) {
        tracing::warn!("ignored stale background watched user mutual refresh");
        context.background_jobs.mark_scheduled(
            BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
            "Stale background watched user mutual refresh ignored.",
            BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS,
        );
        return;
    }
    let detail = if summary.skipped {
        "watched user mutual refresh skipped (session changed or rate-limit backoff).".to_string()
    } else {
        format!(
            "watched user mutual friends refreshed: {} checked, {} published, {} opted out, {} failed{}.",
            summary.checked,
            summary.published,
            summary.opted_out,
            summary.failed,
            if summary.rate_limited {
                ", rate limited (round tripped)"
            } else {
                ""
            }
        )
    };
    if summary.published > 0 {
        // 事件本身已经通过实时事件总线即时下发；这里只留一条后台任务记录。
        tracing::debug!("{detail}");
    }
    context
        .background_jobs
        .mark_completed(BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB, detail);
    context.background_jobs.mark_scheduled(
        BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
        "Next background watched user mutual refresh is waiting.",
        BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS,
    );
}
