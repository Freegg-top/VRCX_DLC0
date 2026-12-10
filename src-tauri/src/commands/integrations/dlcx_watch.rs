use tauri::State;

use crate::state::AppState;

/// 启动 DLCX 云端观测流 (SSE)。
///
/// 参数顺序固定为 `base_url`, `license_key`; JS 侧按 Tauri 默认规则传
/// `{ baseUrl, licenseKey }`。同一时刻只允许一条流: 重复调用会先停掉旧流
/// (旧任务 abort 且不再发事件)。`base_url` 非 https 或非法时直接返回错误,
/// 不发射任何事件。
///
/// 状态与数据经两条全局事件下发: `dlcx-watch-state` / `dlcx-watch-chunk`。
#[tauri::command]
#[specta::specta]
pub async fn app_dlcx_watch_start(
    state: State<'_, AppState>,
    base_url: String,
    license_key: String,
) -> Result<(), String> {
    state
        .runtime_host()
        .dlcx_watch()
        .start(&base_url, &license_key)
        .map_err(|error| error.to_string())
}

/// 停止 DLCX 云端观测流 (幂等)。不发射事件, 由前端自行维护展示状态。
#[tauri::command]
#[specta::specta]
pub async fn app_dlcx_watch_stop(state: State<'_, AppState>) -> Result<(), String> {
    state
        .runtime_host()
        .dlcx_watch()
        .stop()
        .map_err(|error| error.to_string())
}
