#![allow(non_snake_case)]

use serde::Serialize;
use tauri::{AppHandle, Manager};
use vrcx_0_contracts::ConfigWriteEntry;
use vrcx_0_runtime_host_desktop::vr_overlay::VrOverlayRuntimeSnapshot;

use crate::error::AppError;
use crate::state::AppState;

/// 机器级设置（不区分账号）：手腕 overlay 是否绘制背景面板。
///
/// 对应旧版 `VRCX_vrBackgroundEnabled`（“Use Gray Background”）：关闭后
/// 面板背景透明，直接透出 VR 画面。默认 `true`，与新版当前外观一致。
pub const VR_OVERLAY_BACKGROUND_ENABLED_CONFIG_KEY: &str = "wristOverlayBackgroundEnabled";

#[derive(Clone, Copy, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VrOverlayWristBackgroundSnapshot {
    pub enabled: bool,
}

#[tauri::command]
#[specta::specta]
pub async fn app__vr_overlay_enabled_set(
    app: AppHandle,
    enabled: bool,
) -> Result<VrOverlayRuntimeSnapshot, AppError> {
    run_vr_overlay_task(app, "VR overlay enabled task", move |state| {
        Ok(state.runtime_host().set_vr_overlay_enabled(enabled)?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn app__vr_overlay_test_mode_set(
    app: AppHandle,
    testMode: bool,
) -> Result<VrOverlayRuntimeSnapshot, AppError> {
    run_vr_overlay_task(app, "VR overlay test mode task", move |state| {
        Ok(state.runtime_host().set_vr_overlay_test_mode(testMode)?)
    })
    .await
}

/// 读取手腕 overlay 背景开关（机器级，不支持 acting）。
#[tauri::command(async)]
#[specta::specta]
pub fn app__vr_overlay_background_get(
    state: tauri::State<'_, AppState>,
) -> VrOverlayWristBackgroundSnapshot {
    VrOverlayWristBackgroundSnapshot {
        enabled: state
            .runtime_host()
            .config_bool(VR_OVERLAY_BACKGROUND_ENABLED_CONFIG_KEY, true),
    }
}

/// 写入手腕 overlay 背景开关（机器级，不支持 acting）。
///
/// 写入后 `config_set_values` 会标记 overlay 配置脏，运行中的 overlay 在下一
/// 帧生效，无需重启。
#[tauri::command]
#[specta::specta]
pub async fn app__vr_overlay_background_set(
    app: AppHandle,
    enabled: bool,
) -> Result<VrOverlayWristBackgroundSnapshot, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        state
            .runtime_host()
            .config_set_values(vec![ConfigWriteEntry {
                key: VR_OVERLAY_BACKGROUND_ENABLED_CONFIG_KEY.to_string(),
                value: if enabled { "true" } else { "false" }.to_string(),
            }])?;
        Ok(VrOverlayWristBackgroundSnapshot {
            enabled: state
                .runtime_host()
                .config_bool(VR_OVERLAY_BACKGROUND_ENABLED_CONFIG_KEY, true),
        })
    })
    .await
    .map_err(|error| AppError::Custom(format!("VR overlay background task failed: {error}")))?
}

async fn run_vr_overlay_task<Run>(
    app: AppHandle,
    task_name: &'static str,
    run: Run,
) -> Result<VrOverlayRuntimeSnapshot, AppError>
where
    Run: FnOnce(&AppState) -> Result<VrOverlayRuntimeSnapshot, AppError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        run(&state)
    })
    .await
    .map_err(|error| AppError::Custom(format!("{task_name} failed: {error}")))?
}
