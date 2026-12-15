use vrcx_0_composition::Result;

use super::DesktopRuntimeHostState;

impl DesktopRuntimeHostState {
    pub async fn check_for_app_update(
        &self,
    ) -> vrcx_0_application::profile::AppUpdateStatusSnapshot {
        self.desktop.app_update.check_now().await
    }

    pub async fn latest_app_update_release_for_channel(
        &self,
        channel: vrcx_0_application::profile::AppUpdateChannel,
    ) -> Result<Option<vrcx_0_application::profile::AppUpdateReleaseSnapshot>> {
        Ok(self
            .desktop
            .app_update
            .latest_release_for_channel(channel)
            .await?)
    }

    pub fn app_update_download_status(
        &self,
    ) -> vrcx_0_application::profile::AppUpdateDownloadStatusSnapshot {
        self.desktop.app_update.download_status()
    }

    /// 只下载、不安装（用户的「下载」按钮）。
    pub async fn download_app_update(
        &self,
        version: &str,
    ) -> Result<vrcx_0_application::profile::AppUpdateDownloadStatusSnapshot> {
        Ok(self.desktop.app_update.start_download(version).await?)
    }

    /// 取消正在进行的下载：后端真的中止请求，状态复位成 idle（不是错误）。
    pub fn cancel_app_update_download(
        &self,
    ) -> vrcx_0_application::profile::AppUpdateDownloadStatusSnapshot {
        self.desktop.app_update.cancel_download()
    }

    pub(crate) fn app_update_hydration_snapshot(
        &self,
    ) -> vrcx_0_application::profile::AppUpdateStatusSnapshot {
        self.desktop.app_update.hydration_snapshot()
    }

    pub async fn install_app_update(
        &self,
        version: &str,
    ) -> Result<vrcx_0_application_core::UpdaterMetadata> {
        Ok(self.desktop.app_update.install(version).await?)
    }
}
