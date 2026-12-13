use std::sync::{atomic::AtomicBool, Arc};

use vrcx_0_application::social::{
    BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS, BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
};
use vrcx_0_application_core::TaskSpawnOutcome;
use vrcx_0_application_realtime::GroupChangeTarget;
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::watched_users::watched_users_list;

use super::super::{
    background_capability_session_identity, background_capability_session_matches,
    SharedAtomicFlagGuard,
};
use super::BackgroundTickContext;

/// 好友 + 关注玩家的群组变更轮询（VRCX_DLC 原版 groupChangeCoordinator 语义）。
///
/// 目标由 host 侧合并（好友名册 ∪ 关注列表），逐人走专用端点
/// `users/{id}/groups`，1 人/秒、429 熔断、24h 同键去重；事件经既有动态流
/// 链路落库并推送。
///
/// **必须 spawn 而不是在这里 await**：一轮 = (好友数 + 关注数) 秒，好友多的
/// 账号会阻塞同一个 1 秒维护循环里的其它刷新（profile bio 扫描等）。防重入靠
/// `SharedAtomicFlagGuard`（随任务存活，任务结束或被拒绝都会释放）。
pub(in crate::state) async fn run_background_group_change_refresh(
    context: &BackgroundTickContext<'_>,
    refresh_running: &Arc<AtomicBool>,
) {
    let Some(guard) = SharedAtomicFlagGuard::try_acquire(refresh_running) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
            "Background group change refresh is already running.",
            BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS,
        );
        return;
    };
    let Some(session) = background_capability_session_identity(context.session_slot) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
            "Background group change refresh is waiting for an authenticated session.",
            BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS,
        );
        return;
    };
    let db = Arc::clone(context.db);
    let session_slot = Arc::clone(context.session_slot);
    let realtime = Arc::clone(context.realtime_runtime);
    let jobs = context.background_jobs.clone();
    context.background_jobs.mark_running(
        BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
        "Refreshing group memberships.",
    );
    let spawned = context.runtime_context.tasks.spawn(async move {
        // 防重入守卫随任务存活：任务结束（或 spawn 被拒绝导致 future 被丢弃）
        // 都会把标志位放回去。
        let _guard = guard;
        let watched = match watched_users_list(&db, OwnerId::new(session.current_user_id.clone())) {
            Ok(rows) => rows
                .into_iter()
                .filter(|row| !row.user_id.trim().is_empty())
                .map(|row| GroupChangeTarget {
                    user_id: row.user_id,
                    display_name: row.display_name,
                })
                .collect(),
            Err(error) => {
                tracing::warn!(error = %error, "watched user list read failed");
                Vec::new()
            }
        };
        let summary = realtime
            .refresh_group_changes(
                OwnerId::new(session.current_user_id.clone()),
                session.endpoint.clone(),
                watched,
            )
            .await;
        if !background_capability_session_matches(&session_slot, &session) {
            tracing::warn!("ignored stale background group change refresh");
            jobs.mark_scheduled(
                BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
                "Stale background group change refresh ignored.",
                BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS,
            );
            return;
        }
        jobs.mark_completed(
            BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
            format!(
                "group changes refreshed: {} checked, {} published, {} hidden, {} failed{}.",
                summary.checked,
                summary.published,
                summary.hidden,
                summary.failed,
                if summary.rate_limited {
                    ", rate limited (round tripped)"
                } else {
                    ""
                }
            ),
        );
        jobs.mark_scheduled(
            BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
            "Next background group change refresh is waiting.",
            BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS,
        );
    });
    if spawned != TaskSpawnOutcome::Scheduled {
        context.background_jobs.mark_failed(
            BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
            "Background group change refresh could not be scheduled.",
        );
    }
}
