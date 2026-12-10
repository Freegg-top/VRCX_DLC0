use std::sync::{atomic::AtomicBool, Arc};

use vrcx_0_application::accounts::WarmSyncRoundOutcome;

use super::super::{
    background_capability_session_identity, emit_background_info, emit_background_warning,
    SharedAtomicFlagGuard, BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS,
    BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
};
use super::BackgroundTickContext;

/// 温备同步：非活跃账号（除当前活跃会话外的已保存账号）的好友名册 + 通知。
///
/// 会话门控 + 防重入样板同 `run_background_watched_user_refresh`：
/// - 没有活跃会话（投影缺失/切换中）时跳过；
/// - 上一轮还没跑完时不叠加新的一轮；
/// - 开关关闭时 `run_round` 直接返回 Disabled，不产生任何网络/落库动作。
pub(in crate::state) async fn run_background_warm_account_sync(
    context: &BackgroundTickContext<'_>,
    sync_running: &Arc<AtomicBool>,
) {
    let Some(_guard) = SharedAtomicFlagGuard::try_acquire(sync_running) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
            "Background warm account sync is already running.",
            BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS,
        );
        return;
    };
    let Some(session) = background_capability_session_identity(context.session_slot) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
            "Background warm account sync is waiting for an authenticated session.",
            BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS,
        );
        return;
    };
    let Some(warm_sync) = context.runtime_context.warm_sync_runtime() else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
            "Background warm account sync is unavailable on this host.",
            BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS,
        );
        return;
    };

    context.background_jobs.mark_running(
        BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
        "Syncing inactive saved accounts in the background.",
    );
    match warm_sync.run_round(Some(&session.current_user_id)).await {
        Ok(outcome) => {
            let detail = outcome.summary();
            // 每轮温备都落一条 INFO 日志：合流账号的「名册 / 通知」数据不
            // 前进时，可直接从日志判断 worker 是否真的在跑、跑了什么结果
            // （旧版成功轮次只发 telemetry，日志文件里一条都查不到）。
            tracing::info!(
                active_user_id = %session.current_user_id,
                outcome = %detail,
                "background warm account sync round finished"
            );
            match &outcome {
                // 开关关闭 / 全局退避：本轮什么都没做。
                WarmSyncRoundOutcome::Disabled | WarmSyncRoundOutcome::BackingOff { .. } => {
                    context.background_jobs.mark_scheduled(
                        BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
                        detail,
                        BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS,
                    );
                }
                WarmSyncRoundOutcome::Completed { failed, .. } if *failed > 0 => {
                    emit_background_warning(
                        context.runtime_context,
                        context.backend_runtime,
                        detail.clone(),
                    );
                    context
                        .background_jobs
                        .mark_completed(BACKGROUND_WARM_ACCOUNT_SYNC_JOB, detail);
                }
                WarmSyncRoundOutcome::Completed { synced, .. } if *synced > 0 => {
                    emit_background_info(
                        context.runtime_context,
                        context.backend_runtime,
                        detail.clone(),
                    );
                    context
                        .background_jobs
                        .mark_completed(BACKGROUND_WARM_ACCOUNT_SYNC_JOB, detail);
                }
                WarmSyncRoundOutcome::Completed { .. } => {
                    context
                        .background_jobs
                        .mark_completed(BACKGROUND_WARM_ACCOUNT_SYNC_JOB, detail);
                }
            }
            context.background_jobs.mark_scheduled(
                BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
                "Next background warm account sync is waiting.",
                BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS,
            );
        }
        Err(error) => {
            tracing::warn!(error = %error, "background warm account sync failed");
            emit_background_warning(
                context.runtime_context,
                context.backend_runtime,
                format!("background warm account sync failed: {error}."),
            );
            context
                .background_jobs
                .mark_failed(BACKGROUND_WARM_ACCOUNT_SYNC_JOB, error.to_string());
            context.background_jobs.mark_scheduled(
                BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
                "Next background warm account sync is waiting.",
                BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS,
            );
        }
    }
}
