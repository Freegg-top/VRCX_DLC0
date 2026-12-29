use std::collections::HashMap;
use std::time::Duration;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, Submenu};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindowBuilder};
use tauri_plugin_window_state::{AppHandleExt, StateFlags, WindowExt};

use crate::error::AppError;
use crate::state::{AppState, BACKGROUND_MODE_RESUME_ROUTE_STORAGE_KEY};
use vrcx_0_application_core::{
    BackendRuntimeMode, BackendRuntimePhase, BackendRuntimeSnapshot, GuiRuntimeMode,
};
use vrcx_0_runtime_host_desktop::notification::NotificationDoNotDisturbMode;

use super::adapters::start_host_services;
use super::notification::{is_background_mode_active, is_community_theme_enabled, tray_labels};
use super::{
    cancel_background_delay, show_auth_failure_notification_after_backend_start_error,
    show_background_mode_started_notification,
};

const MAIN_WINDOW_REBUILD_DESTROY_TIMEOUT: Duration = Duration::from_secs(2);
const MAIN_WINDOW_REBUILD_DESTROY_POLL_INTERVAL: Duration = Duration::from_millis(50);

pub(crate) const MAIN_WINDOW_STATE_FLAGS: StateFlags = StateFlags::SIZE
    .union(StateFlags::POSITION)
    .union(StateFlags::MAXIMIZED)
    .union(StateFlags::FULLSCREEN);

#[derive(serde::Deserialize)]
struct SavedWindowSize {
    width: u32,
    height: u32,
}

#[cfg(target_os = "windows")]
const WINDOW_CHROME_STATE_EVENT: &str = "windowChromeState";
#[cfg(target_os = "windows")]
const WINDOW_EDGE_TOLERANCE: i32 = 2;
#[cfg(target_os = "windows")]
const WINDOW_DOCKED_EDGE_COUNT: usize = 2;

#[cfg(target_os = "windows")]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowChromeState {
    maximized: bool,
    docked: bool,
    focused: bool,
}

pub fn ensure_main_window(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    if app.get_webview_window("main").is_none() {
        let state = app.state::<AppState>();
        create_main_window(app, state.runtime_host().proxy_url(), true)?;
        configure_windows_webview_settings(app);
    }
    let state = app.state::<AppState>();
    start_host_services(app, &state);
    present_main_window(app);
    let _ = refresh_tray_menu(app, &state);
    Ok(())
}

pub(crate) async fn rebuild_main_window(
    app: &tauri::AppHandle,
    present: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let state = app.state::<AppState>();
    let _rebuild_guard = state.try_begin_main_window_rebuild().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            "main window rebuild is already in progress",
        )
    })?;
    super::capture_background_resume_route(app, &state);

    if let Some(window) = app.get_webview_window("main") {
        super::sidebar_auto_hide::park(app, true);
        window.destroy()?;
        wait_for_main_window_destroyed(app).await?;
        vrcx_0_host_desktop::taskbar_overlay::forget_taskbar_overlay_notification();
    }

    create_main_window(app, state.runtime_host().proxy_url(), present)?;
    configure_windows_webview_settings(app);
    start_host_services(app, &state);
    if present {
        present_main_window(app);
    } else if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
        let _ = window.set_skip_taskbar(true);
    }
    let _ = refresh_tray_menu(app, &state);
    Ok(())
}

async fn wait_for_main_window_destroyed(
    app: &tauri::AppHandle,
) -> Result<(), Box<dyn std::error::Error>> {
    let wait_until_destroyed = async {
        while app.get_webview_window("main").is_some() {
            tokio::time::sleep(MAIN_WINDOW_REBUILD_DESTROY_POLL_INTERVAL).await;
        }
    };

    tokio::time::timeout(MAIN_WINDOW_REBUILD_DESTROY_TIMEOUT, wait_until_destroyed)
        .await
        .map_err(|_| {
            std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "main window label was not released before rebuild timeout",
            )
        })?;
    Ok(())
}

pub fn destroy_main_window_for_background_mode(app: &tauri::AppHandle) {
    super::sidebar_auto_hide::park(app, true);
    if let Some(window) = app.get_webview_window("main") {
        if let Err(error) = destroy_main_window_releasing_web_process(&window) {
            tracing::warn!(error = %error, "failed to destroy main window for background mode");
            let _ = window.hide();
            let _ = window.set_skip_taskbar(true);
        } else {
            vrcx_0_host_desktop::taskbar_overlay::forget_taskbar_overlay_notification();
        }
    }
}

pub(super) fn destroy_main_window_releasing_web_process(
    window: &tauri::WebviewWindow,
) -> tauri::Result<()> {
    #[cfg(target_os = "linux")]
    use webkit2gtk::WebViewExt;

    #[cfg(target_os = "linux")]
    if let Err(error) =
        window.with_webview(|platform_webview| platform_webview.inner().terminate_web_process())
    {
        tracing::warn!(
            ?error,
            "failed to terminate WebKit process for background mode"
        );
    }
    let result = window.destroy();
    #[cfg(target_os = "linux")]
    if result.is_err() {
        let _ = window.with_webview(|platform_webview| platform_webview.inner().reload());
    }
    result
}

pub fn capture_background_resume_route(app: &tauri::AppHandle, state: &AppState) {
    let route = app
        .get_webview_window("main")
        .and_then(|window| window.url().ok())
        .and_then(|url| normalize_background_resume_route(url.fragment().unwrap_or_default()));
    match route {
        Some(route) => {
            state.runtime_host().storage_set(
                BACKGROUND_MODE_RESUME_ROUTE_STORAGE_KEY.to_string(),
                route.clone(),
            );
            state.set_background_resume_route(Some(route));
        }
        None => {
            let _ = state
                .runtime_host()
                .storage_remove(BACKGROUND_MODE_RESUME_ROUTE_STORAGE_KEY);
            state.set_background_resume_route(None);
        }
    }
}

pub async fn start_background_mode_for_current_session(
    app: &tauri::AppHandle,
    state: &AppState,
) -> Result<BackendRuntimeSnapshot, AppError> {
    cancel_background_delay(state);
    super::capture_background_resume_route(app, state);
    let snapshot = match state
        .runtime_host()
        .start_gui_backend_runtime(GuiRuntimeMode::Background)
        .await
    {
        Ok(snapshot) => snapshot,
        Err(error) => {
            show_auth_failure_notification_after_backend_start_error(app, state, &error);
            let _ = refresh_tray_menu(app, state);
            return Err(error.into());
        }
    };
    let current = state.runtime_host().backend_runtime_snapshot();
    if snapshot.mode == BackendRuntimeMode::Background
        && current.mode == BackendRuntimeMode::Background
        && current.phase == BackendRuntimePhase::Running
    {
        show_background_mode_started_notification(app, state);
        state.runtime_host().set_frontend_tray_notification(false);
        super::destroy_main_window_for_background_mode(app);
    }
    let _ = refresh_tray_menu(app, state);
    Ok(snapshot)
}

pub fn restore_foreground_window_from_background_mode(
    app: &tauri::AppHandle,
    state: &AppState,
) -> Result<BackendRuntimeSnapshot, Box<dyn std::error::Error>> {
    let current = state.runtime_host().backend_runtime_snapshot();
    if current.mode != BackendRuntimeMode::Background {
        ensure_main_window(app)?;
        let _ = refresh_tray_menu(app, state);
        return Ok(current);
    }
    let snapshot = state
        .runtime_host()
        .set_gui_backend_runtime_mode(GuiRuntimeMode::Foreground);
    ensure_main_window(app)?;
    let _ = refresh_tray_menu(app, state);
    Ok(snapshot)
}

fn normalize_background_resume_route(raw: &str) -> Option<String> {
    let route = raw.trim().trim_start_matches('#').trim();
    if route.is_empty()
        || route == "/"
        || route.starts_with("/login")
        || !route.starts_with('/')
        || route.starts_with("//")
        || route.len() > 2048
        || route.chars().any(char::is_control)
        || route.contains('\\')
    {
        return None;
    }
    Some(route.to_string())
}

fn present_main_window(app: &tauri::AppHandle) {
    super::sidebar_auto_hide::park(app, false);
    if let Some(state) = app.try_state::<AppState>() {
        cancel_background_delay(&state);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_skip_taskbar(false);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    #[cfg(windows)]
    if let Some(handle) = crate::commands::host::window::main_window_handle(app) {
        vrcx_0_host_desktop::taskbar_overlay::reapply_taskbar_overlay_notification(handle);
    }
}

pub(super) fn create_main_window(
    app: &tauri::AppHandle,
    proxy_url: Option<&str>,
    visible: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    if app.get_webview_window("main").is_some() {
        return Ok(());
    }

    let window_config = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == "main")
        .ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "missing main window config")
        })?;

    let state = app.state::<AppState>();
    let mut builder = WebviewWindowBuilder::from_config(app, window_config)?.visible(visible);
    #[cfg(target_os = "windows")]
    let startup_window_icon = {
        use vrcx_0_host_desktop::app_icon::AppIconMode;

        let app_icon = state.runtime_host().app_icon();
        match app_icon.mode() {
            AppIconMode::Default => None,
            AppIconMode::Transparent => vrcx_0_host_desktop::app_icon::transparent_window_icon(),
            AppIconMode::Light => vrcx_0_host_desktop::app_icon::light_window_icon(),
            AppIconMode::Custom => app_icon.custom_window_icon(),
        }
    };
    #[cfg(target_os = "windows")]
    {
        // 图标必须在创建窗口之前交给 builder：窗口一创建就会上任务栏，创建之后再发
        // WM_SETICON 的话，任务栏可能已经按「窗口没有图标 → 回退到 exe 的缓存图标」取过图，
        // 换了新图标后任务栏仍显示旧图。创建之后 apply_window_icon(_image) 还会按 DPI
        // 补一遍大小图标。
        match startup_window_icon.as_ref() {
            Some(icon) => {
                builder = builder.icon(tauri::image::Image::new_owned(
                    icon.rgba.clone(),
                    icon.width,
                    icon.height,
                ))?;
            }
            None => match tauri::image::Image::from_app_icon_resource(256) {
                Ok(icon) => builder = builder.icon(icon)?,
                Err(error) => {
                    tracing::warn!(
                        ?error,
                        "failed to load the embedded icon for the window builder"
                    )
                }
            },
        }
    }
    super::linux_rendering::resolve(app, &state);
    #[cfg(target_os = "windows")]
    {
        let system_frame = state
            .runtime_host()
            .storage_get("VRCX_SystemWindowFrame")
            .as_deref()
            == Some("true");
        if !system_frame {
            builder = builder.transparent(true).shadow(false);
        }
        builder = builder
            .initialization_script(format!(
                "window.__VRCX_SYSTEM_WINDOW_FRAME__ = {system_frame};"
            ))
            .browser_accelerator_keys(cfg!(feature = "devtools"));
        // GPU 加速（机器级设置，旧版 VRCX_DisableGpuAcceleration）：
        // 只在创建主窗口时读取，因此在设置命令里会返回 restartRequired。
        // 注意：一旦显式设置 additional_browser_args，wry 不再自动追加默认
        // 特性开关、autoplay 与 proxy 参数，必须在这里完整复刻。
        let disable_gpu = state
            .runtime_host()
            .config_bool(crate::state::DISABLE_GPU_ACCELERATION_CONFIG_KEY, false);
        crate::state::APPLIED_DISABLE_GPU_ACCELERATION
            .store(disable_gpu, std::sync::atomic::Ordering::Relaxed);
        if disable_gpu {
            builder =
                builder.additional_browser_args(&webview2_browser_arguments_without_gpu(proxy_url));
        }
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .decorations(true)
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(16.0, 16.0));
    }
    if let Some(route) = state.take_background_resume_route() {
        let route = serde_json::to_string(&route)?;
        builder = builder.initialization_script(format!(
            r#"
(() => {{
  const route = {route};
  if (typeof route === 'string' && route.startsWith('/')) {{
    window.__VRCX_BACKGROUND_ROUTE_RESUME_PENDING__ = true;
    window.location.hash = `#${{route}}`;
  }}
}})();
"#
        ));
    }
    if let Some(proxy_url) = proxy_url {
        let proxy_url = proxy_url
            .parse()
            .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidInput, error))?;
        builder = builder.proxy_url(proxy_url);
    }
    builder = builder.browser_extensions_enabled(false);

    if let Err(error) = app.save_window_state(MAIN_WINDOW_STATE_FLAGS) {
        tracing::warn!(
            ?error,
            "failed to save window state before creating main window"
        );
    }
    let main_window = builder.build()?;
    restore_main_window_state(&main_window);
    super::sidebar_auto_hide::attach(&main_window);
    super::webview_crash::attach(&main_window);
    #[cfg(target_os = "windows")]
    if let Ok(handle) = main_window.hwnd() {
        if let Some(icon) = startup_window_icon.as_ref() {
            if !vrcx_0_host_desktop::window_icon::apply_window_icon_image(
                handle.0 as isize,
                icon.width,
                icon.height,
                &icon.rgba,
            ) {
                tracing::warn!("failed to apply the configured app icon after window creation");
            }
        } else if !vrcx_0_host_desktop::window_icon::apply_window_icon(handle.0 as isize) {
            tracing::warn!("failed to apply the embedded window icon after window creation");
        }
    }
    #[cfg(target_os = "windows")]
    attach_window_chrome_state_events(&main_window);
    #[cfg(target_os = "windows")]
    attach_minimized_state_sync(&main_window);
    #[cfg(target_os = "windows")]
    super::webview_visibility::attach(&main_window);
    #[cfg(not(target_os = "windows"))]
    let _ = main_window;
    Ok(())
}

fn restore_main_window_state(window: &tauri::WebviewWindow) {
    let mut flags = MAIN_WINDOW_STATE_FLAGS;
    if let Some(saved) = saved_main_window_size(window.app_handle()) {
        let monitors = window.available_monitors().unwrap_or_default();
        let fits = size_fits_monitors(
            PhysicalSize::new(saved.width, saved.height),
            monitors
                .iter()
                .map(|monitor| (*monitor.position(), *monitor.size())),
        );
        if !fits {
            tracing::warn!(
                width = saved.width,
                height = saved.height,
                "ignoring saved main window size that exceeds every monitor"
            );
            flags.remove(StateFlags::SIZE);
        }
    }
    if let Err(error) = window.restore_state(flags) {
        tracing::warn!(?error, "failed to restore main window state");
    }
}

fn saved_main_window_size(app: &tauri::AppHandle) -> Option<SavedWindowSize> {
    let path = app.path().app_config_dir().ok()?.join(app.filename());
    let bytes = std::fs::read(path).ok()?;
    let mut states: HashMap<String, SavedWindowSize> = serde_json::from_slice(&bytes).ok()?;
    states.remove("main")
}

fn size_fits_monitors(
    size: PhysicalSize<u32>,
    monitors: impl IntoIterator<Item = (PhysicalPosition<i32>, PhysicalSize<u32>)>,
) -> bool {
    let bounds = monitors
        .into_iter()
        .map(|(position, size)| {
            let left = i64::from(position.x);
            let top = i64::from(position.y);
            (
                left,
                top,
                left + i64::from(size.width),
                top + i64::from(size.height),
            )
        })
        .reduce(|a, b| (a.0.min(b.0), a.1.min(b.1), a.2.max(b.2), a.3.max(b.3)));
    let Some((left, top, right, bottom)) = bounds else {
        return true;
    };
    i64::from(size.width) <= right - left && i64::from(size.height) <= bottom - top
}

#[cfg(target_os = "windows")]
fn attach_window_chrome_state_events(window: &tauri::WebviewWindow) {
    let chrome_window = window.clone();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
            let focused = chrome_window.is_focused().unwrap_or(true);
            emit_window_chrome_state(&chrome_window, focused);
        }
        tauri::WindowEvent::Focused(focused) => {
            emit_window_chrome_state(&chrome_window, *focused);
        }
        _ => {}
    });
}

#[cfg(target_os = "windows")]
fn attach_minimized_state_sync(window: &tauri::WebviewWindow) {
    let sync_window = window.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Resized(_))
            && sync_window.is_minimized().unwrap_or(false)
        {
            // tao only records minimize from WM_SYSCOMMAND; a window minimized by a plain
            // ShowWindow loses WS_MINIMIZE on the next hide() and the window-state plugin
            // then saves the minimized rect as the window size.
            let _ = sync_window.minimize();
        }
    });
}

#[cfg(target_os = "windows")]
fn emit_window_chrome_state(window: &tauri::WebviewWindow, focused: bool) {
    use tauri::Emitter;

    if super::sidebar_auto_hide::is_animating(window.app_handle()) {
        return;
    }

    let maximized = window.is_maximized().unwrap_or(false);
    let state = WindowChromeState {
        maximized,
        docked: maximized || is_window_docked(window),
        focused,
    };
    let _ = window.emit(WINDOW_CHROME_STATE_EVENT, state);
}

#[cfg(target_os = "windows")]
fn is_window_docked(window: &tauri::WebviewWindow) -> bool {
    let Ok(Some(monitor)) = window.current_monitor() else {
        return false;
    };
    let (Ok(position), Ok(size)) = (window.outer_position(), window.outer_size()) else {
        return false;
    };
    let area = monitor.work_area();
    let area_right = area.position.x + area.size.width as i32;
    let area_bottom = area.position.y + area.size.height as i32;
    let edges = [
        (position.x - area.position.x).abs() <= WINDOW_EDGE_TOLERANCE,
        (position.y - area.position.y).abs() <= WINDOW_EDGE_TOLERANCE,
        (position.x + size.width as i32 - area_right).abs() <= WINDOW_EDGE_TOLERANCE,
        (position.y + size.height as i32 - area_bottom).abs() <= WINDOW_EDGE_TOLERANCE,
    ];
    edges.iter().filter(|edge| **edge).count() >= WINDOW_DOCKED_EDGE_COUNT
}

pub(super) fn configure_windows_webview_settings(app: &tauri::AppHandle) {
    #[cfg(target_os = "windows")]
    if let Some(webview) = app.get_webview_window("main") {
        if let Err(error) = webview.with_webview(|platform_webview| {
            let result = unsafe {
                platform_webview
                    .controller()
                    .CoreWebView2()
                    .and_then(|webview| webview.Settings())
                    .and_then(|settings| {
                        settings.SetAreDefaultContextMenusEnabled(false)?;
                        settings.SetAreDefaultScriptDialogsEnabled(false)?;
                        settings.SetAreHostObjectsAllowed(false)
                    })
            };

            if let Err(error) = result {
                tracing::warn!(?error, "failed to configure WebView2 settings");
            }
        }) {
            tracing::warn!(?error, "failed to access WebView2 instance");
        }
    }

    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

pub(super) fn configure_tray(app: &tauri::App, state: &AppState) -> Result<(), tauri::Error> {
    #[cfg(target_os = "linux")]
    {
        let mut tray = tauri::tray::TrayIconBuilder::with_id("main").tooltip("VRCX_DLC0");
        if let Some(icon) =
            crate::commands::host::window::tray_icon_image(state.runtime_host().app_icon(), false)
        {
            tray = tray.icon(icon);
        }
        if let Err(error) = tray.build(app) {
            tracing::warn!(
                ?error,
                "system tray disabled: failed to create the tray icon"
            );
            return Ok(());
        }
    }
    #[cfg(target_os = "windows")]
    if state.runtime_host().app_icon().mode() != vrcx_0_host_desktop::app_icon::AppIconMode::Default
    {
        if let Some(icon) =
            crate::commands::host::window::tray_icon_image(state.runtime_host().app_icon(), false)
        {
            if let Some(tray) = app.tray_by_id("main") {
                if let Err(error) = tray.set_icon(Some(icon)) {
                    tracing::warn!(%error, "failed to set the startup tray icon");
                }
            }
        }
    }
    refresh_tray_menu(app.handle(), state)
}

pub fn refresh_tray_menu(app: &tauri::AppHandle, state: &AppState) -> Result<(), tauri::Error> {
    if let Some(tray) = app.tray_by_id("main") {
        let labels = tray_labels(state);
        let background_mode_active = is_background_mode_active(state);
        let community_theme_enabled = is_community_theme_enabled(state);
        let do_not_disturb = state.runtime_host().notification_do_not_disturb_snapshot();
        let privacy_lock = state.runtime_host().privacy_lock().snapshot();
        let game_isolation = state.runtime_host().game_isolation_snapshot();
        let open_item = MenuItem::with_id(app, "tray-open", labels.open, true, None::<&str>)?;
        let background_item = CheckMenuItem::with_id(
            app,
            "tray-toggle-background-mode",
            labels.background_mode,
            true,
            background_mode_active,
            None::<&str>,
        )?;
        let do_not_disturb_one_hour = CheckMenuItem::with_id(
            app,
            "tray-dnd-one-hour",
            labels.do_not_disturb_one_hour,
            true,
            do_not_disturb.mode == NotificationDoNotDisturbMode::OneHour,
            None::<&str>,
        )?;
        let do_not_disturb_three_hours = CheckMenuItem::with_id(
            app,
            "tray-dnd-three-hours",
            labels.do_not_disturb_three_hours,
            true,
            do_not_disturb.mode == NotificationDoNotDisturbMode::ThreeHours,
            None::<&str>,
        )?;
        let do_not_disturb_until_stopped = CheckMenuItem::with_id(
            app,
            "tray-dnd-until-stopped",
            labels.do_not_disturb_until_stopped,
            true,
            do_not_disturb.mode == NotificationDoNotDisturbMode::UntilStopped,
            None::<&str>,
        )?;
        let do_not_disturb_turn_off = MenuItem::with_id(
            app,
            "tray-dnd-turn-off",
            labels.do_not_disturb_turn_off,
            do_not_disturb.mode != NotificationDoNotDisturbMode::Off,
            None::<&str>,
        )?;
        let do_not_disturb_menu = Submenu::with_id_and_items(
            app,
            "tray-dnd",
            labels.do_not_disturb,
            true,
            &[
                &do_not_disturb_one_hour,
                &do_not_disturb_three_hours,
                &do_not_disturb_until_stopped,
                &do_not_disturb_turn_off,
            ],
        )?;
        let game_isolation_item = CheckMenuItem::with_id(
            app,
            "tray-game-isolation",
            labels.game_isolation,
            true,
            game_isolation.enabled,
            None::<&str>,
        )?;
        #[cfg(target_os = "linux")]
        let rebuild_ui_item = MenuItem::with_id(
            app,
            "tray-rebuild-ui",
            labels.rebuild_ui,
            !background_mode_active,
            None::<&str>,
        )?;
        let sidebar_mode_item = CheckMenuItem::with_id(
            app,
            "tray-toggle-sidebar-mode",
            labels.sidebar_mode,
            !background_mode_active,
            super::sidebar_auto_hide::sidebar_mode(),
            None::<&str>,
        )?;
        let disable_theme_item = MenuItem::with_id(
            app,
            "tray-disable-theme",
            labels.disable_theme,
            true,
            None::<&str>,
        )?;
        let desktop_widget = state.runtime_host().desktop_widget().snapshot();
        let desktop_widget_menu =
            Submenu::with_id(app, "tray-desktop-widget", &labels.desktop_widget, true)?;
        if desktop_widget.enabled {
            desktop_widget_menu.append(&MenuItem::with_id(
                app,
                "tray-desktop-widget-show",
                &labels.desktop_widget_show,
                true,
                None::<&str>,
            )?)?;
            desktop_widget_menu.append(&CheckMenuItem::with_id(
                app,
                "tray-desktop-widget-pin",
                &labels.desktop_widget_pin,
                true,
                desktop_widget.pinned,
                None::<&str>,
            )?)?;
            desktop_widget_menu.append(&CheckMenuItem::with_id(
                app,
                "tray-desktop-widget-click-through",
                &labels.desktop_widget_click_through,
                true,
                desktop_widget.click_through,
                None::<&str>,
            )?)?;
            desktop_widget_menu.append(&MenuItem::with_id(
                app,
                "tray-desktop-widget-close",
                &labels.desktop_widget_close,
                true,
                None::<&str>,
            )?)?;
        } else {
            desktop_widget_menu.append(&MenuItem::with_id(
                app,
                "tray-desktop-widget-on",
                &labels.desktop_widget_turn_on,
                true,
                None::<&str>,
            )?)?;
        }
        let lock_item =
            MenuItem::with_id(app, "tray-privacy-lock", labels.lock, true, None::<&str>)?;
        let exit_item = MenuItem::with_id(app, "tray-exit", labels.exit, true, None::<&str>)?;
        let menu = Menu::new(app)?;
        menu.append(&open_item)?;
        menu.append(&background_item)?;
        if !privacy_lock.locked {
            if !privacy_lock.user_id.is_empty() {
                menu.append(&lock_item)?;
            }
            menu.append(&sidebar_mode_item)?;
            menu.append(&do_not_disturb_menu)?;
            if vrcx_0_host_desktop::host_capabilities::is_host_capability_available(
                vrcx_0_host_desktop::host_capabilities::HostCapability::GameProcessMonitor,
            ) {
                menu.append(&game_isolation_item)?;
            }
            if desktop_widget.supported {
                menu.append(&desktop_widget_menu)?;
            }
            #[cfg(target_os = "linux")]
            menu.append(&rebuild_ui_item)?;
            if community_theme_enabled {
                menu.append(&disable_theme_item)?;
            }
        }
        menu.append(&exit_item)?;
        let _ = tray.set_menu(Some(menu));
        let _ = tray.set_show_menu_on_left_click(false);
        crate::commands::host::window::refresh_tray_tooltip(app);
    }
    Ok(())
}

/// 禁用 WebView2 GPU 时使用的启动参数。
///
/// `WebviewWindowBuilder::additional_browser_args` 会覆盖 wry 的默认参数，因此
/// 这里必须复刻 wry 0.58 默认追加的内容：
/// - `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection`
/// - `--autoplay-policy=no-user-gesture-required`（autoplay 默认开启）
/// - `--proxy-server=...`（仅在有代理时；wry 从 `proxy_url` 生成）
///
/// 然后再追加 `--disable-gpu`（旧版 CefSharp 的等价开关）。
#[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
fn webview2_browser_arguments_without_gpu(proxy_url: Option<&str>) -> String {
    let mut arguments = String::from(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
         --autoplay-policy=no-user-gesture-required",
    );
    if let Some(proxy_url) = proxy_url {
        arguments.push_str(" --proxy-server=");
        arguments.push_str(proxy_url);
    }
    arguments.push_str(" --disable-gpu");
    arguments
}

#[cfg(test)]
mod tests {
    use tauri::{PhysicalPosition, PhysicalSize};

    use super::{size_fits_monitors, webview2_browser_arguments_without_gpu};

    #[test]
    fn gpu_disabled_browser_arguments_keep_wry_defaults_and_proxy() {
        let arguments = webview2_browser_arguments_without_gpu(Some("socks5://127.0.0.1:7890"));
        assert!(
            arguments.contains("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection")
        );
        assert!(arguments.contains("--autoplay-policy=no-user-gesture-required"));
        assert!(arguments.contains("--proxy-server=socks5://127.0.0.1:7890"));
        assert!(arguments.ends_with("--disable-gpu"));
    }

    #[test]
    fn gpu_disabled_browser_arguments_omit_proxy_when_direct() {
        let arguments = webview2_browser_arguments_without_gpu(None);
        assert!(!arguments.contains("--proxy-server"));
        assert!(arguments.ends_with("--disable-gpu"));
    }

    #[test]
    fn saved_size_must_fit_the_combined_monitor_bounds() {
        let monitors = [
            (PhysicalPosition::new(0, 0), PhysicalSize::new(1920, 1080)),
            (
                PhysicalPosition::new(1920, -200),
                PhysicalSize::new(2560, 1440),
            ),
        ];
        assert!(size_fits_monitors(PhysicalSize::new(4480, 1440), monitors));
        assert!(!size_fits_monitors(
            PhysicalSize::new(37232, 20144),
            monitors
        ));
        assert!(!size_fits_monitors(PhysicalSize::new(4481, 1024), monitors));
        assert!(!size_fits_monitors(PhysicalSize::new(1024, 1441), monitors));
    }

    #[test]
    fn saved_size_is_kept_when_no_monitor_is_reported() {
        assert!(size_fits_monitors(PhysicalSize::new(37232, 20144), []));
    }

    #[test]
    fn only_linux_opts_out_of_the_tauri_config_tray() {
        let base: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let linux: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.linux.conf.json")).unwrap();
        assert!(base["app"]["trayIcon"].is_object());
        assert_eq!(linux["app"].get("trayIcon"), Some(&serde_json::Value::Null));
    }

    /// 安卓平台覆盖必须只改「移动端该不一样」的地方：
    /// 前端产物目录、可创建主窗口、无托盘、无桌面更新产物、不打 Windows 运行库。
    #[test]
    fn android_config_flips_only_desktop_only_window_and_bundle_bits() {
        let base: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let android: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.android.conf.json")).unwrap();

        // 移动端前端由另一个代理产出到 dist-mobile。
        assert_eq!(android["build"]["frontendDist"], "../dist-mobile");

        // 安卓没有系统托盘。
        assert!(base["app"]["trayIcon"].is_object());
        assert_eq!(
            android["app"].get("trayIcon"),
            Some(&serde_json::Value::Null)
        );

        // 桌面是 create:false + 自己建窗口；安卓必须由配置直接创建主窗口。
        assert_eq!(base["app"]["windows"][0]["create"], false);
        assert_eq!(android["app"]["windows"][0]["label"], "main");
        assert_eq!(android["app"]["windows"][0]["create"], true);

        // identifier 继承基类，不在平台覆盖里重复声明（避免两处漂移）。
        assert!(android.get("identifier").is_none());

        // 安卓没有桌面更新器，不生成更新产物。
        assert_eq!(android["bundle"]["createUpdaterArtifacts"], false);

        // 不能把 Windows VC++ 运行库打进 APK。
        let resources = android["bundle"]["resources"].as_object().unwrap();
        assert!(!resources.keys().any(|key| key.ends_with(".dll")));

        // deep-link 的移动端声明先就位（第 0 波插件本身未在安卓侧安装）。
        assert_eq!(
            android["plugins"]["deep-link"]["mobile"][0]["scheme"],
            serde_json::json!(["vrcx-dlc0", "vrcx-0"])
        );

        // Tauri 官方最低 API 24。
        assert_eq!(android["bundle"]["android"]["minSdkVersion"], 24);
    }
}
