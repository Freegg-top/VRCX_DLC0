use super::super::{
    background_capability_session_identity, BACKGROUND_ACCOUNT_REALTIME_CADENCE_SECONDS,
    BACKGROUND_ACCOUNT_REALTIME_RECONCILE_JOB,
};
use super::BackgroundTickContext;

/// 第二实时通道生命周期对账：
/// - 已登录时确保「开关开启且不是当前活跃账号」的通道在跑；
/// - 停掉已关闭 / 已变为活跃账号 / 已删除凭据的通道；
/// - 没有活跃会话时停止全部通道（登出路径另有即时 stop_all）。
///
/// 对账本身幂等且不产生网络请求：真正的 WS 连接由每个账号的 supervisor
/// task 负责，断线退避也由它自己维持。
pub(in crate::state) async fn run_background_account_realtime_reconcile(
    context: &BackgroundTickContext<'_>,
) {
    let Some(session) = background_capability_session_identity(context.session_slot) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_ACCOUNT_REALTIME_RECONCILE_JOB,
            "Account realtime channel reconciliation is waiting for an authenticated session.",
            BACKGROUND_ACCOUNT_REALTIME_CADENCE_SECONDS,
        );
        return;
    };
    let Some(runtime) = context.runtime_context.secondary_realtime_runtime() else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_ACCOUNT_REALTIME_RECONCILE_JOB,
            "Account realtime channels are unavailable on this host.",
            BACKGROUND_ACCOUNT_REALTIME_CADENCE_SECONDS,
        );
        return;
    };

    runtime.reconcile(Some(&session.current_user_id));
    context.background_jobs.mark_completed(
        BACKGROUND_ACCOUNT_REALTIME_RECONCILE_JOB,
        "Account realtime channels reconciled with the saved account switches.",
    );
    context.background_jobs.mark_scheduled(
        BACKGROUND_ACCOUNT_REALTIME_RECONCILE_JOB,
        "Next account realtime channel reconciliation is waiting.",
        BACKGROUND_ACCOUNT_REALTIME_CADENCE_SECONDS,
    );
}
