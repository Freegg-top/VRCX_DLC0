use vrcx_0_application::auth::{
    AddAccountCancelInput, AddAccountDevicePollInput, AddAccountSession, AddAccountStartInput,
    AddAccountState, AddAccountVerifyInput,
};

use super::RuntimeHostState;

impl RuntimeHostState {
    fn add_account_session(&self) -> Option<&AddAccountSession> {
        self.runtime_context.add_account.as_deref()
    }

    /// 添加成功后：立即清 stale 标记并用新凭据跑一轮单账号温备同步
    /// （fire-and-forget；失败静默——下一轮常规同步兜底）。
    /// 背景（2026-12-09 用户实测）：重新添加凭据过期的账号后，stale 状态
    /// 最长要等 15 分钟常规轮次才被覆盖，期间 tooltip 一直「凭据过期」。
    fn kick_immediate_warm_sync(&self, user_id: &str) {
        let Some(warm_sync) = self.runtime_context.warm_sync_runtime() else {
            return;
        };
        let user_id = user_id.to_string();
        tokio::spawn(async move {
            if let Some(outcome) = warm_sync.sync_saved_account_now(&user_id).await {
                tracing::info!(user_id = %user_id, ?outcome, "post-add warm sync finished");
            }
        });
    }

    async fn finalize_add_state(&self, state: AddAccountState) -> AddAccountState {
        if let AddAccountState::Success { account, .. } = &state {
            let user_id = account.user.id.trim().to_string();
            self.kick_immediate_warm_sync(&user_id);
            // 添加成功时还没有内部会话（首次使用 / 全部下线）：把新账号
            // （或按 order 的在线账号）提升为内部会话提供者，主通道立即
            // 有凭据可用；否则主通道会一直停留在空壳状态。
            if !self.auth_scope_snapshot().active {
                self.ensure_internal_session_for_online_accounts(Some(&user_id))
                    .await;
            }
            // 内部会话可能刚刚建立：再对账一次，让其余在线账号的第二通道
            // 立刻启动（新账号成为活跃账号时它自己的通道由对账自动跳过）。
            self.reconcile_after_add();
        }
        state
    }

    /// 新添加账号：`accountRealtime_<userId>` 由添加通道在成功时按平台落库（桌面 =
    /// true；安卓不写键 = 仅温备轮询，见 `accounts::AccountSyncMode`）；这里按当前会话
    /// 立即对账一次，桌面新账号的第二通道无需等下一个 tick。
    /// 已有账号的键不受影响；多账号总开关关闭时对账不会启动任何通道。
    fn reconcile_after_add(&self) {
        let Some(runtime) = self.runtime_context.secondary_realtime_runtime() else {
            return;
        };
        let active_user_id = self
            .authenticated_session_projection()
            .session
            .map(|session| session.user_id);
        runtime.reconcile(active_user_id.as_deref());
    }

    /// 添加账号（密码/2FA/设备批准）。该通道不产生任何登录会话切换事件，
    /// 因此不会触碰主会话的 auth_scope、会话投影或实时传输。
    pub async fn start_add_account(&self, input: AddAccountStartInput) -> AddAccountState {
        match self.add_account_session() {
            Some(session) => self.finalize_add_state(session.start(input).await).await,
            None => AddAccountState::unavailable(),
        }
    }

    pub async fn verify_add_account_two_factor(
        &self,
        input: AddAccountVerifyInput,
    ) -> AddAccountState {
        match self.add_account_session() {
            Some(session) => {
                self.finalize_add_state(session.verify_two_factor(input).await)
                    .await
            }
            None => AddAccountState::unavailable(),
        }
    }

    pub async fn poll_add_account_device_code(
        &self,
        input: AddAccountDevicePollInput,
    ) -> AddAccountState {
        match self.add_account_session() {
            Some(session) => {
                self.finalize_add_state(session.poll_device(input).await)
                    .await
            }
            None => AddAccountState::unavailable(),
        }
    }

    pub async fn cancel_add_account(&self, input: AddAccountCancelInput) -> AddAccountState {
        match self.add_account_session() {
            Some(session) => session.cancel(input).await,
            None => AddAccountState::unavailable(),
        }
    }
}
