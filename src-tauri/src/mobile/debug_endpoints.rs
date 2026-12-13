//! 仅调试构建：把 VRChat 接口指向本地模拟服务。
//!
//! 桌面调试版用环境变量（`VRCX_DLC0_VRCHAT_API_ENDPOINT` / `..._WEBSOCKET_ENDPOINT`），
//! 但安卓应用无法从外部注入环境变量，所以移动宿主在启动时读应用数据目录里的一个 JSON：
//!
//! ```json
//! {"api":"http://10.0.2.2:8090/api/1","ws":"ws://10.0.2.2:8090"}
//! ```
//!
//! 读到的值交给 `vrcx-0-core` 的进程级覆盖入口；接口校验 / cookie 域 / 图片主机 /
//! WebSocket 域这四处放行都走 core 的同一套「调试覆盖 host」，所以这里设一次就够。
//!
//! release 构建里这段代码不编译，文件存在也不会被读取。

use std::path::Path;

#[cfg(debug_assertions)]
const OVERRIDE_FILE_NAME: &str = "debug-vrchat-endpoints.json";

#[cfg(debug_assertions)]
pub(crate) fn install_debug_endpoint_overrides(app_data_dir: &Path) {
    let path = app_data_dir.join(OVERRIDE_FILE_NAME);
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return,
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "failed to read debug endpoint override");
            return;
        }
    };

    let value: serde_json::Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "debug endpoint override is not valid JSON");
            return;
        }
    };

    let read = |key: &str| {
        value
            .get(key)
            .and_then(|entry| entry.as_str())
            .map(str::trim)
            .filter(|entry| !entry.is_empty())
            .map(str::to_string)
    };
    let api = read("api");
    let websocket = read("ws");

    if api.is_none() && websocket.is_none() {
        tracing::warn!(path = %path.display(), "debug endpoint override has neither api nor ws");
        return;
    }

    vrcx_0_core::vrchat_endpoints::set_demo_endpoint_overrides(api.clone(), websocket.clone());
    tracing::warn!(
        path = %path.display(),
        api = ?api,
        ws = ?websocket,
        "debug build: VRChat endpoints are overridden by a local mock service"
    );
}

#[cfg(not(debug_assertions))]
pub(crate) fn install_debug_endpoint_overrides(_app_data_dir: &Path) {}
