#![allow(non_snake_case)]

//! 移动端专属命令（`bindings_export.rs` 的 `mobile_only` 段注册）。
//!
//! 这些命令只由移动壳注册；桌面 builder 虽然也会收录 `mobile_only` 段（宏的历史
//! 形态），但桌面运行时根本走不到这些实现——`app__open_link_mobile` 在桌面返回
//! 「仅安卓可用」错误，另外两条是纯状态读取，桌面不会调用。

use tauri::State;
use vrcx_0_application::accounts::AccountSyncMode;

use crate::error::AppError;
use crate::mobile::notification::{self, MobileNotificationActivation};
use crate::mobile::open_link;
use crate::mobile::sync_status::{self, MobileSyncStatus};
use crate::state::AppState;

/// 用系统浏览器打开 http(s) 外链（安卓 `Intent.ACTION_VIEW`）。
///
/// 取代桌面专属的 `app__open_link`（那条走 `open` crate，安卓不存在）。
/// 只接受 http / https：`tel:` / `mailto:` / `vrcx-dlc0:` 这类 scheme 交给专门的
/// 深链 / 分享路径，避免被当成外链乱开。
#[tauri::command]
#[specta::specta]
pub fn app__open_link_mobile(url: String) -> Result<(), AppError> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(AppError::Custom(
            "app__open_link_mobile requires an http(s) URL.".into(),
        ));
    }
    open_link::open_url_in_system_browser(url).map_err(AppError::Custom)
}

/// 取走「用户点了系统通知」留下的路由目标（没有则 `None`）。
///
/// 与桌面的 `app__take_pending_desktop_notification_activation` 同一语义：前端
/// 启动 / 收到 `mobileNotificationActivation` 事件后拉取，按 `ownerUserId` +
/// `target.kind` 跳到对应用户、群组或实例。
#[tauri::command]
#[specta::specta]
pub fn app__mobile_notification_activation_take() -> Option<MobileNotificationActivation> {
    notification::take_pending_activation()
}

/// 移动端同步状态（前后台暂停态 + 最近一次前后台切换 / 补拉时间）。
///
/// 前端「上次同步时间」可以直接用这里的 `lastCatchUpAt`；单个账号的数据新鲜度
/// 仍看 `app__account_overview_list` 的 `lastSyncedAt`。
#[tauri::command]
#[specta::specta]
pub fn app__mobile_sync_status_get() -> MobileSyncStatus {
    sync_status::snapshot(crate::mobile::lifecycle::is_background())
}

/// 单账号同步档位：`realtime`（轮询 + 常驻实时连接）/ `polling`（仅定时轮询，
/// 安卓省电默认）/ `off`（完全停用，历史数据仍可读）。
///
/// 桌面只有「在线 / 停用」两档（`app__account_realtime_settings_*`），安卓多一档
/// 「仅轮询」（configs 键缺失），所以单独开一条命令面，不改桌面契约。
#[tauri::command]
#[specta::specta]
pub fn app__mobile_account_sync_mode_get(
    state: State<'_, AppState>,
    owner_user_id: String,
) -> Result<String, AppError> {
    let mode = state.runtime_host().account_sync_mode(&owner_user_id)?;
    Ok(mode.as_str().to_string())
}

/// 写单账号同步档位并即时生效；返回落库后的档位。
///
/// 未知档位直接报错（不静默兜底成某个档位——用户看到的档位必须和落库一致）。
#[tauri::command]
#[specta::specta]
pub async fn app__mobile_account_sync_mode_set(
    state: State<'_, AppState>,
    owner_user_id: String,
    mode: String,
) -> Result<String, AppError> {
    let mode = AccountSyncMode::parse(&mode).ok_or_else(|| {
        AppError::Custom(format!(
            "unknown account sync mode '{mode}' (expected realtime / polling / off)"
        ))
    })?;
    let mode = state
        .runtime_host()
        .set_account_sync_mode(&owner_user_id, mode)
        .await?;
    Ok(mode.as_str().to_string())
}
