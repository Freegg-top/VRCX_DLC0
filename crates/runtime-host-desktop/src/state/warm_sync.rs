use std::sync::Arc;

use vrcx_0_application::accounts::{WarmSyncAccountStatus, WarmSyncRuntime};
use vrcx_0_composition::Result;

use super::DesktopRuntimeHostState;

impl DesktopRuntimeHostState {
    /// 温备同步 worker 句柄（供概览命令在阻塞线程里读取状态）。
    ///
    /// 温备不再有独立开关（设置页旧「后台同步非活跃账号」已删）：
    /// 它是「所有账号数据都会拉取」的底层保障，只受多账号总开关约束。
    pub fn warm_sync_handle(&self) -> Option<Arc<WarmSyncRuntime>> {
        self.runtime.warm_sync_handle()
    }

    pub fn warm_sync_account_statuses(
        &self,
        owner_user_ids: &[String],
    ) -> Result<Vec<WarmSyncAccountStatus>> {
        self.runtime.warm_sync_account_statuses(owner_user_ids)
    }
}
