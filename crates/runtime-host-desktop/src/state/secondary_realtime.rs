use std::sync::Arc;

use vrcx_0_application::accounts::{
    AccountMultiAccountSettings, AccountPresence, AccountRealtimeSettings, AccountSyncMode,
    SecondaryRealtimeAccountStatus, SecondaryRealtimeRuntime,
};
use vrcx_0_composition::Result;

use super::DesktopRuntimeHostState;

impl DesktopRuntimeHostState {
    /// 第二实时通道句柄（供概览命令在阻塞线程里读取状态）。
    pub fn secondary_realtime_handle(&self) -> Option<Arc<SecondaryRealtimeRuntime>> {
        self.runtime.secondary_realtime_handle()
    }

    /// 好友序号被恢复后刷新当前活跃账号（主通道）与聚焦副账号（第二通道）
    /// 的名册投影；不影响「官方 / 重编」显示开关。
    pub fn refresh_friend_number_projections(&self, owner_user_id: &str) {
        self.runtime
            .realtime_runtime()
            .refresh_persisted_friend_numbers(owner_user_id);
        if let Some(secondary) = self.secondary_realtime_handle() {
            secondary.refresh_friend_numbers(owner_user_id);
        }
    }

    pub fn account_realtime_settings(
        &self,
        owner_user_id: &str,
    ) -> Result<AccountRealtimeSettings> {
        self.runtime.account_realtime_settings(owner_user_id)
    }

    /// 打开 / 关闭账号「在线」开关；关闭正在提供内部会话的账号时会触发
    /// 静默轮换（无候选则置空），命令在轮换完成后返回。
    pub async fn set_account_realtime_enabled(
        &self,
        owner_user_id: &str,
        enabled: bool,
    ) -> Result<AccountRealtimeSettings> {
        self.runtime
            .set_account_realtime_enabled(owner_user_id, enabled)
            .await
    }

    pub fn account_realtime_statuses(
        &self,
        owner_user_ids: &[String],
    ) -> Result<Vec<SecondaryRealtimeAccountStatus>> {
        self.runtime.account_realtime_statuses(owner_user_ids)
    }

    /// 单账号同步档位（实时 / 仅轮询 / 停用）——移动端三档开关用。
    pub fn account_sync_mode(&self, owner_user_id: &str) -> Result<AccountSyncMode> {
        self.runtime.account_sync_mode(owner_user_id)
    }

    /// 写单账号同步档位；停用正在提供内部会话的账号时会触发静默轮换。
    pub async fn set_account_sync_mode(
        &self,
        owner_user_id: &str,
        mode: AccountSyncMode,
    ) -> Result<AccountSyncMode> {
        self.runtime
            .set_account_sync_mode(owner_user_id, mode)
            .await
    }

    /// 每个已保存账号的实时在场快照（多账号聚合卡）。
    pub fn account_presences(&self) -> Result<Vec<AccountPresence>> {
        self.runtime.account_presences()
    }

    /// 多账号总开关（configs `multiAccountEnabled`，默认开）。
    pub fn multi_account_settings(&self) -> Result<AccountMultiAccountSettings> {
        self.runtime.multi_account_settings()
    }

    pub fn set_multi_account_enabled(&self, enabled: bool) -> Result<AccountMultiAccountSettings> {
        self.runtime.set_multi_account_enabled(enabled)
    }
}
