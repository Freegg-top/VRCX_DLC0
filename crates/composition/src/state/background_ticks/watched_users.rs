use std::sync::{atomic::AtomicBool, Arc};

use vrcx_0_application::social::{
    BACKGROUND_WATCHED_USER_CADENCE_SECONDS, BACKGROUND_WATCHED_USER_REFRESH_JOB,
};
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::watched_users::watched_users_list;

use super::super::{
    background_capability_session_identity, background_capability_session_matches,
    emit_background_warning, SharedAtomicFlagGuard,
};
use super::BackgroundTickContext;

/// 轮询关注的非好友玩家（样板：run_background_group_instance_refresh）。
///
/// 每轮从持久化读取当前账号的关注列表，交给实时运行时取档案并做基线
/// diff，事件随后进入既有动态流链路（落库 + live cache + 前端推送）。
/// 会话失配/账号切换的结果会被丢弃，避免跨账号串数据。
pub(in crate::state) async fn run_background_watched_user_refresh(
    context: &BackgroundTickContext<'_>,
    refresh_running: &Arc<AtomicBool>,
) {
    let Some(_refresh_guard) = SharedAtomicFlagGuard::try_acquire(refresh_running) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_WATCHED_USER_REFRESH_JOB,
            "Background watched user refresh is already running.",
            BACKGROUND_WATCHED_USER_CADENCE_SECONDS,
        );
        return;
    };
    let Some(session) = background_capability_session_identity(context.session_slot) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_WATCHED_USER_REFRESH_JOB,
            "Background watched user refresh is waiting for an authenticated session.",
            BACKGROUND_WATCHED_USER_CADENCE_SECONDS,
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
                    .mark_failed(BACKGROUND_WATCHED_USER_REFRESH_JOB, error.to_string());
                context.background_jobs.mark_scheduled(
                    BACKGROUND_WATCHED_USER_REFRESH_JOB,
                    "Next background watched user refresh is waiting.",
                    BACKGROUND_WATCHED_USER_CADENCE_SECONDS,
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
            BACKGROUND_WATCHED_USER_REFRESH_JOB,
            "No non-friend users are watched.",
            BACKGROUND_WATCHED_USER_CADENCE_SECONDS,
        );
        return;
    }
    context.background_jobs.mark_running(
        BACKGROUND_WATCHED_USER_REFRESH_JOB,
        "Refreshing watched user profiles.",
    );
    let summary = context
        .realtime_runtime
        .refresh_watched_users(
            OwnerId::new(session.current_user_id.clone()),
            session.endpoint.clone(),
            watched_user_ids,
        )
        .await;
    if !background_capability_session_matches(context.session_slot, &session) {
        tracing::warn!("ignored stale background watched user refresh");
        context.background_jobs.mark_scheduled(
            BACKGROUND_WATCHED_USER_REFRESH_JOB,
            "Stale background watched user refresh ignored.",
            BACKGROUND_WATCHED_USER_CADENCE_SECONDS,
        );
        return;
    }
    let detail = format!(
        "watched user profiles refreshed: {} checked, {} feed entries.",
        summary.checked, summary.published
    );
    if summary.published > 0 {
        // 事件本身已经通过实时事件总线即时下发；这里只留一条后台任务记录。
        tracing::debug!("{detail}");
    }
    context
        .background_jobs
        .mark_completed(BACKGROUND_WATCHED_USER_REFRESH_JOB, detail);
    context.background_jobs.mark_scheduled(
        BACKGROUND_WATCHED_USER_REFRESH_JOB,
        "Next background watched user refresh is waiting.",
        BACKGROUND_WATCHED_USER_CADENCE_SECONDS,
    );
}
