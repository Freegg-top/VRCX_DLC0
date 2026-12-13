//! 移动端更新命令（`bindings_export.rs` 的 `mobile_only` 段注册）。
//!
//! 逻辑都在 [`super::updater`]，这里只做命令面：参数、错误包装、平台守卫。
//!
//! | 命令 | 参数 | 返回 |
//! | --- | --- | --- |
//! | `app__mobile_update_check` | `manifest_url?: string` | [`MobileUpdateCheckResult`] |
//! | `app__mobile_update_download` | `manifest_url?: string` | [`MobileUpdateDownloadResult`] |
//! | `app__mobile_update_cancel` | — | `bool`（是否真的取消了一个下载） |
//! | `app__mobile_update_install` | — | [`MobileUpdateInstallResult`] |
//!
//! 进度走 `mobileUpdateProgress` 事件（见 [`updater::PROGRESS_EVENT`]）。

#![allow(non_snake_case)]

use tauri::AppHandle;

use crate::error::AppError;

use super::updater::{
    self, MobileUpdateCheckResult, MobileUpdateDownloadResult, MobileUpdateInstallResult,
};

/// 拉清单、认版本。`recognized: false` 是正常返回（不是命令错误）：前端要显示
/// 「认不出发布清单」，而不是「已是最新」。
#[tauri::command]
#[specta::specta]
pub async fn app__mobile_update_check(
    app: AppHandle,
    manifest_url: Option<String>,
) -> Result<MobileUpdateCheckResult, AppError> {
    updater::check(&app, manifest_url).await
}

/// 下载并校验新 APK（重新拉清单，不信任渲染层传来的 URL / 摘要）。
#[tauri::command]
#[specta::specta]
pub async fn app__mobile_update_download(
    app: AppHandle,
    manifest_url: Option<String>,
) -> Result<MobileUpdateDownloadResult, AppError> {
    updater::download(&app, manifest_url).await
}

/// 取消正在进行的下载。半截文件由下载任务自己删除。
#[tauri::command]
#[specta::specta]
pub fn app__mobile_update_cancel() -> bool {
    updater::cancel_active_download()
}

/// 拉起系统安装器安装已下载并校验过的 APK。
///
/// JNI 调用要等 UI 线程回包（最多 15 秒），放到阻塞线程池执行。
#[tauri::command]
#[specta::specta]
pub async fn app__mobile_update_install(
    app: AppHandle,
) -> Result<MobileUpdateInstallResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || updater::install(&app))
        .await
        .map_err(|error| AppError::Custom(format!("install task failed: {error}")))?
}
