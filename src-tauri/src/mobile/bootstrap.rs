//! 移动端启动装配：数据目录、密钥、`AppState`、主窗口、宿主服务接线。
//!
//! 这里的每一步都在 `.setup()` 里跑（此时 Tauri 已经按 `tauri.android.conf.json`
//! 建好了 `main` 窗口与 WebView）。

use std::sync::{Arc, Once};

use tauri::{Emitter, Manager};
use vrcx_0_application_core::{RuntimeEventSink, RuntimeOperationStatus, UpdaterPort};
use vrcx_0_runtime_host_desktop::notification::DesktopNotificationAction;
use vrcx_0_runtime_host_desktop::RuntimeHostActions;

use crate::state::AppState;

/// `init_error_logging` 内部会 `tracing_subscriber::init()`，重复调用会 panic；
/// 用 `Once` 兜住（安卓上数据目录只有进 setup 之后才知道）。
static ERROR_LOGGING: Once = Once::new();

pub(crate) fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // 1. 数据目录。安卓上 `dirs::config_dir()` 不可用，桌面的 `resolve_app_data_dir()`
    //    会直接失败，因此走宿主注入入口：Tauri 的 `app_data_dir()` 作为 base，
    //    目录创建 / 可写校验 / `--data-dir` 覆盖仍由 platform 复用桌面实现，
    //    但不做桌面旧目录迁移。
    let base_dir = app.path().app_data_dir()?;
    let app_data_dir = vrcx_0_platform::app_paths::resolve_app_data_dir_for_host(base_dir)?;
    ERROR_LOGGING
        .call_once(|| crate::bootstrap::init_error_logging(Some(app_data_dir.current_dir.clone())));
    tracing::info!(
        dir = %app_data_dir.current_dir.display(),
        "mobile app data directory resolved"
    );

    // 1.5 安卓证书校验器：必须早于任何网络请求（否则第一次 HTTPS 握手 panic）。
    // 放在这里而不是 `mobile::run()` 的最前面，是为了让它在日志系统装好之后执行，
    // 初始化成功 / 失败都能在日志里看到。
    crate::mobile::tls::init_platform_certificate_verifier();

    // 1.6 安卓系统代理：把 Wi-Fi 里设置的 HTTP 代理写进本进程环境变量，让 reqwest 的
    // 系统代理生效（安卓上 reqwest 自己读不到系统代理）。必须早于 `AppState::new`
    // ——那时才会 build reqwest 客户端。
    crate::mobile::system_proxy::install_android_system_proxy_env();

    // 2. 静态密钥：应用私有目录里的随机密钥文件（跨重启稳定），否则登录态每次启动都丢。
    //    必须在 `AppState::new`（会初始化 secrets-at-rest）之前调用。
    install_secrets_key(&app_data_dir.current_dir);

    // 2.5 仅调试构建：读数据目录里的 JSON，把 VRChat 接口指向本地模拟服务。
    crate::mobile::debug_endpoints::install_debug_endpoint_overrides(&app_data_dir.current_dir);

    // 3. AppState。桌面在数据库损坏时会弹对话框并隔离坏库；移动端第 0 波先只报错，
    //    TODO(mobile/wave-1): 复用 `AppPaths` 做隔离 + 前端提示重登。
    let database_maintenance_cache_dir = app.path().app_cache_dir().ok();
    // 更新端口：移动端清单（`mobile::updater`，默认 GET latest_android.json）。
    // 桌面更新器插件在安卓上不存在；`download` / `install` 由 mobile_only 命令负责。
    let updater_port: Arc<dyn UpdaterPort> = Arc::new(
        crate::mobile::updater::MobileUpdaterPort::new(app.handle().clone()),
    );
    let state = AppState::new(
        app_data_dir,
        database_maintenance_cache_dir,
        updater_port,
        Arc::new(crate::bootstrap::TauriRuntimeTaskExecutor),
    )
    .map_err(|error| -> Box<dyn std::error::Error> { Box::new(error) })?;
    app.manage(state);

    // 4. 主窗口：由 `tauri.android.conf.json` 的 `create: true` 在 setup 之前建好。
    if app.get_webview_window("main").is_none() {
        tracing::error!("main window is missing; check tauri.android.conf.json app.windows[0]");
    }

    let handle = app.handle().clone();
    wire_runtime_host(&handle);
    crate::mobile::notification::after_setup(&handle);
    log_deep_links(&handle);
    crate::mobile::lifecycle::mark_ready();
    Ok(())
}

/// 深链：安卓上 scheme 由 `plugins.deep-link.mobile` 生成 intent filter，运行时
/// 插件把每次打开转成 `deep-link://new-url` 事件。这里只记录日志（前端用插件
/// 的 JS API 自己消费）；同时把启动时的那条 URL 读一次，方便排查 intent filter。
fn log_deep_links(app: &tauri::AppHandle) {
    use tauri_plugin_deep_link::DeepLinkExt;

    match app.deep_link().get_current() {
        Ok(Some(urls)) if !urls.is_empty() => {
            tracing::info!(?urls, "mobile app launched from a deep link")
        }
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "failed to read the launch deep link"),
    }
    app.deep_link().on_open_url(|event| {
        tracing::info!(urls = ?event.urls(), "mobile deep link opened");
    });
}

/// 安装存储密钥覆盖值。
///
/// 桌面用 machine-id 派生（`vrcx-0-platform::machine_key::derive_secrets_key`）；安卓上
/// `machine-uid` 没有实现，必须由宿主注入一个**跨重启稳定**的密钥，否则已保存的 cookie /
/// 凭据每次启动都解不开（表现为每次都要重新登录 + 2FA）。
///
/// 当前实现是「应用私有目录里的随机密钥文件」（`mobile::secrets_key`）：首次启动生成，
/// 之后一直复用，文件权限 `0600`。必须在 `AppState::new`（初始化 secrets-at-rest）之前调用。
///
/// TODO(mobile/wave-2): 换成 Android Keystore 包装的随机密钥（硬件绑定、卸载即失效）；
/// 现在的方案只防「其他应用读取」，不防 root 或备份提取。
fn install_secrets_key(app_data_dir: &std::path::Path) {
    match crate::mobile::secrets_key::load_or_create_app_secret(app_data_dir) {
        Ok(key) => {
            vrcx_0_platform::machine_key::set_secrets_key_override(Some(key));
            tracing::info!("mobile secrets key installed from the app data directory");
        }
        Err(error) => {
            vrcx_0_platform::machine_key::set_secrets_key_override(None);
            tracing::warn!(
                %error,
                "no host secrets key: encrypted credentials are disabled, \
                 the login state will not survive a restart"
            );
        }
    }
}

fn wire_runtime_host(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    state
        .runtime_host()
        .set_runtime_event_sink(MobileRuntimeEventSink::new(app.clone()));
    state
        .runtime_host()
        .set_runtime_host_actions(MobileRuntimeHostActions::new(app.clone()));
    // 通知投递端口：桌面分发器（活动过滤 / 免打扰 / 群组世界名补全）照旧跑，
    // 出口换成安卓系统通知（见 `mobile::notification`）。
    state
        .runtime_host()
        .set_notification_desktop_notifier(std::sync::Arc::new(
            crate::mobile::notification::MobileDesktopNotifier::new(app.clone()),
        ));
    state.runtime_host().start_telemetry_runtime();
    state.runtime_host().start_data_services();
    state.runtime_host().start_game_services();
    // 不调用 `start_desktop_services()`：那里是 app update loop、discord RPC、VR overlay、
    // desktop widget 等桌面服务。
    // TODO(mobile/wave-2): 需要的部分（例如本地 API / 集成服务）单独启移动版实现。
    state.runtime_host().record_lifecycle_phase(
        "appState",
        RuntimeOperationStatus::Completed,
        "Mobile AppState initialized.",
    );
}

/// 移动端的事件出口：直接发给 `main` 窗口。
///
/// 桌面版（`bootstrap::adapters::TauriRuntimeEventSink`）会先判断「后台模式且窗口已隐藏」
/// 再决定是否丢弃；安卓没有后台隐身模式，窗口不在就丢弃。
struct MobileRuntimeEventSink {
    app_handle: tauri::AppHandle,
}

impl MobileRuntimeEventSink {
    fn new(app_handle: tauri::AppHandle) -> Self {
        Self { app_handle }
    }
}

impl RuntimeEventSink for MobileRuntimeEventSink {
    fn emit(&self, event: &str, payload: serde_json::Value) {
        let Some(window) = self.app_handle.get_webview_window("main") else {
            tracing::debug!(event, "dropped mobile frontend event: no main window");
            return;
        };
        if let Err(error) = window.emit(event, payload) {
            tracing::debug!(error = %error, event, "skipped mobile frontend event emit");
        }
    }
}

/// 移动端宿主动作：只保留「把窗口拉到前台」。
///
/// 托盘的三个动作（托盘角标 / 托盘菜单 / 活动目标跳转）在安卓上没有对应物。
struct MobileRuntimeHostActions {
    app_handle: tauri::AppHandle,
}

impl MobileRuntimeHostActions {
    fn new(app_handle: tauri::AppHandle) -> Self {
        Self { app_handle }
    }
}

impl RuntimeHostActions for MobileRuntimeHostActions {
    fn focus_main_window(&self) {
        if let Some(window) = self.app_handle.get_webview_window("main") {
            let _ = window.set_focus();
        }
    }

    fn set_tray_icon_notification(&self, _notify: bool) {
        // TODO(mobile/wave-1): 换成 launcher badge（通知角标）。
        // 需要 Kotlin 侧插件或新的 crate；第 0 波不新增依赖。
    }

    fn vrchat_auth_failed(
        &self,
        failure: &vrcx_0_application_core::RuntimeVrchatAuthFailurePayload,
    ) {
        tracing::warn!(?failure, "vrchat auth failed");
        // auth 渠道（重要性 High）：点开应用即可，不带页面路由。
        crate::mobile::notification::post_auth_failure(&self.app_handle, &failure.reason);
    }

    fn refresh_tray_menu(&self) {
        // 安卓没有托盘菜单。
    }

    fn open_activity_target(&self, _action: DesktopNotificationAction) {
        // TODO(mobile/wave-1): 通知点击后用自定义 scheme / 路由跳到对应页面。
    }
}
