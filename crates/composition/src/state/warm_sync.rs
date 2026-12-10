use std::sync::Arc;

use vrcx_0_application::accounts::{AccountSyncStatus, WarmSyncAccountStatus, WarmSyncRuntime};

use crate::Result;

use super::RuntimeHostState;

impl RuntimeHostState {
    /// 温备同步 worker 的句柄（触发同步由后台 tick 负责）。
    ///
    /// 温备不再有独立开关（设置页旧「后台同步非活跃账号」已删）：
    /// 它是「所有账号数据都会拉取」的底层保障，只受多账号总开关约束。
    pub fn warm_sync_handle(&self) -> Option<Arc<WarmSyncRuntime>> {
        self.runtime_context.warm_sync_runtime()
    }

    /// 概览命令使用的账号温备状态；没有 worker 的主机降级为 idle。
    pub fn warm_sync_account_statuses(
        &self,
        owner_user_ids: &[String],
    ) -> Result<Vec<WarmSyncAccountStatus>> {
        let Some(runtime) = self.warm_sync_handle() else {
            return Ok(owner_user_ids
                .iter()
                .map(|owner_user_id| WarmSyncAccountStatus {
                    owner_user_id: owner_user_id.clone(),
                    last_synced_at: None,
                    sync_status: AccountSyncStatus::Idle,
                })
                .collect());
        };
        Ok(runtime.account_statuses(owner_user_ids)?)
    }
}
