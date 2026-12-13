//! 前后台切换：退后台暂停、回前台重连 + 补拉（「只在打开时同步」）。
//!
//! 安卓的「暂停 / 恢复」在 Tauri 里没有单独的 `RunEvent`，只能从窗口事件推断：
//! - `WindowEvent::Suspended` / `WindowEvent::Resumed`：Android `onPause` /
//!   `onResume` 的精确对应（iOS 上是 `applicationWillResignActive` /
//!   `applicationWillEnterForeground`）；
//! - `WindowEvent::Focused`：兜底（系统对话框、分屏、桌面目标的事件序列）。
//!
//! 两条路径共用同一组幂等函数，重复事件不会重复动作。
//!
//! 退后台做三件事（全部是「暂停」，不销毁状态）：
//! 1. `SocialMaintenanceRuntime::set_maintenance_suspended(true)`：停掉 12 个周期
//!    刷新（好友 / 群组 / 温和轮询等）；
//! 2. `RealtimeHostRuntime::set_transport_suspended(true)`：断开主 WS，等恢复后
//!    用同一套会话自动重连；
//! 3. `SecondaryRealtimeRuntime::stop_all()`：副账号第二通道（桌面默认本来就有，
//!    安卓默认关闭，但用户显式开过要一起停）。
//!
//! 回前台：复位两个闸门 → 主 WS 自动重连 → 补拉一轮（社交基线 + 温备同步 +
//! 第二通道对账）。后台停留不足 [`CATCH_UP_MIN_BACKGROUND`] 时只恢复 WS、
//! 不做 REST 补拉（避免焦点抖动触发昂贵的全量拉取）。

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::Manager;

use super::sync_status::{self, CATCH_UP_MIN_BACKGROUND};

static READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// 当前是否在后台（暂停态）。初始为前台：应用冷启动时 setup 自己会做基线同步，
/// 不需要再补一次。
static BACKGROUND: AtomicBool = AtomicBool::new(false);

/// setup 结束时调用：标记宿主已就绪（后续前后台事件依赖它判断是否该恢复 realtime）。
pub(crate) fn mark_ready() {
    READY.store(true, Ordering::SeqCst);
    tracing::info!("mobile shell ready");
}

/// 当前是否处于后台暂停态（前端状态命令 / 测试用）。
pub(crate) fn is_background() -> bool {
    BACKGROUND.load(Ordering::Acquire)
}

pub(crate) fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != "main" {
        return;
    }
    match event {
        tauri::WindowEvent::Focused(focused) => {
            if *focused {
                on_app_foreground(window.app_handle());
            } else {
                on_app_background(window.app_handle());
            }
        }
        // Android `onPause` / `onResume`、iOS `applicationWillResignActive` /
        // `applicationWillEnterForeground`。桌面目标没有这两个变体。
        #[cfg(mobile)]
        tauri::WindowEvent::Suspended => on_app_background(window.app_handle()),
        #[cfg(mobile)]
        tauri::WindowEvent::Resumed => on_app_foreground(window.app_handle()),
        tauri::WindowEvent::Destroyed => {
            // TODO(mobile/wave-2): 用户从最近任务划掉时进程可能还活着（前台服务/通知保活），
            // 需要在 Activity 被销毁、窗口重建时把 webview 重新挂回来。
            tracing::info!("mobile main window destroyed");
        }
        _ => {}
    }
}

pub(crate) fn on_run_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    match event {
        tauri::RunEvent::Ready => tracing::info!("mobile event loop ready"),
        tauri::RunEvent::Resumed => {
            // 事件循环恢复只代表 Activity 可见，不一定真的回到前台；真正的
            // 前后台判定在窗口事件里（`Suspended` / `Resumed` / `Focused`）。
            tracing::debug!("mobile event loop resumed");
        }
        tauri::RunEvent::ExitRequested { .. } => {
            // TODO(mobile/wave-2): 如果想要「划掉界面后继续收好友动态」，这里要
            // `api.prevent_exit()` + 前台服务（Android foreground service）。
            // 第 1 波保持系统默认行为：用户离开就退出。
        }
        tauri::RunEvent::Exit => {
            // 退出前把闸门复位：进程若被系统暂时保留（前台服务），下次进入
            // 前台不会带着「暂停」状态起来。
            resume_gates();
            tracing::info!("mobile event loop exiting");
        }
        _ => {}
    }
    let _ = app;
}

/// 复位两个进程级闸门（维护循环 + 主实时 WS）。
fn resume_gates() {
    vrcx_0_application::social::SocialMaintenanceRuntime::set_maintenance_suspended(false);
    vrcx_0_application_realtime::RealtimeHostRuntime::set_transport_suspended(false);
}

fn on_app_background(app: &tauri::AppHandle) {
    if !READY.load(Ordering::SeqCst) {
        // setup 之前的焦点事件：还没有任何可暂停的运行时。
        return;
    }
    if BACKGROUND.swap(true, Ordering::AcqRel) {
        // 已经在后台（焦点丢失 + onPause 会先后到达）。
        return;
    }
    sync_status::record_background();
    tracing::info!("mobile app -> background: pausing schedulers and realtime");

    vrcx_0_application::social::SocialMaintenanceRuntime::set_maintenance_suspended(true);
    vrcx_0_application_realtime::RealtimeHostRuntime::set_transport_suspended(true);
    if let Some(state) = app.try_state::<crate::state::AppState>() {
        if let Some(secondary) = state.runtime_host().secondary_realtime_handle() {
            secondary.stop_all();
        }
    }
}

fn on_app_foreground(app: &tauri::AppHandle) {
    if !READY.load(Ordering::SeqCst) {
        return;
    }
    // 通知点击的 intent 可能在进程重建之后才通过 `onNewIntent` 投递（晚于首次探测），
    // 所以回前台时重读一次；路由已消费时这次重读只会得到「没有」。
    super::launch_intent::reprobe_launch_intent(
        app.clone(),
        super::notification::MOBILE_NOTIFICATION_ID,
    );
    if !BACKGROUND.swap(false, Ordering::AcqRel) {
        // 冷启动后的第一个前台事件：setup 已经做过基线同步，不重复补拉。
        return;
    }
    let dwell = sync_status::record_foreground();
    tracing::info!("mobile app -> foreground: resuming schedulers and realtime");

    // 复位闸门：维护循环下一轮按过期排期补跑；主 WS 由传输任务自己重连。
    resume_gates();
    // 退避等待可能还有几十秒，`retry_now` 让它立刻进入下一次连接尝试。
    if let Some(state) = app.try_state::<crate::state::AppState>() {
        state.runtime_host().retry_realtime_now();
    }

    let skip_catch_up = dwell.is_some_and(|dwell| dwell < CATCH_UP_MIN_BACKGROUND);
    if skip_catch_up {
        tracing::debug!("skipped the foreground catch-up: the app was only briefly backgrounded");
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        run_foreground_catch_up(&app).await;
    });
}

/// 回前台补拉：社交基线（好友 / 收藏 / 通知）+ 温备同步 + 第二通道对账。
///
/// 都是幂等的拉取动作，失败只记日志（下一次周期刷新会补上），不阻塞前台。
async fn run_foreground_catch_up(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<crate::state::AppState>() else {
        return;
    };
    let host = state.runtime_host();
    let active_user_id = host
        .runtime_session_state()
        .ok()
        .and_then(|session| session.active_account_user_id);

    match host.refresh_social_baseline().await {
        Ok(_) => tracing::debug!("foreground catch-up refreshed the social baseline"),
        Err(error) => {
            tracing::debug!(error = %error, "foreground catch-up social baseline skipped")
        }
    }
    if let Some(warm_sync) = host.warm_sync_handle() {
        if let Err(error) = warm_sync.run_round(active_user_id.as_deref()).await {
            tracing::debug!(error = %error, "foreground catch-up warm sync skipped");
        }
    }
    if let Some(secondary) = host.secondary_realtime_handle() {
        secondary.reconcile(active_user_id.as_deref());
    }
    sync_status::record_catch_up();
}
