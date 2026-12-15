//! 移动端壳（第 1 波：Android 宿主完善；第 2 波：冷启动点击通知补跳）。
//!
//! 与桌面壳共用同一套 crate、同一份 `state::AppState`、同一个 invoke_handler，
//! 但**不**安装任何桌面语义的插件：单实例互斥、开机自启、窗口状态记忆、桌面更新器、
//! 系统托盘、全局快捷键、deep-link 桌面注册。
//!
//! 第 1 波补的东西：
//! - [`bootstrap`]：数据目录 / 密钥 / AppState / 宿主服务接线 + 通知端口安装；
//! - [`lifecycle`]：前后台暂停 / 恢复（维护循环、主 WS、副账号通道）+ 回前台补拉；
//! - [`notification`]：安卓通知渠道、实时活动 → 系统通知、点击路由（含路由持久化）；
//! - [`launch_intent`]：冷启动点击通知——读 Activity 启动 intent + 持久化路由补跳；
//! - [`commands`]：移动专属命令（系统浏览器开外链、通知点击取件、同步状态）；
//! - [`sync_status`]：前后台 / 补拉时间快照；
//! - [`tls`] / [`secrets_key`]：安卓证书校验器与静态密钥；
//! - [`updater`]：APK 更新清单 / 下载 / 校验 / 安装意图（后续波次）；
//! - [`import`]：从桌面库导入数据（后续波次）。
//!
//! ## 与桌面的差异（第 1 波）
//! - 主窗口由 `tauri.android.conf.json` 的 `app.windows[0].create = true` 自动创建，
//!   不沿用桌面「`create: false` + 自建窗口 + 贴边/状态恢复」那套。
//! - 4 个自定义图片协议（`vrcx-0-img` / `vrcx-0-thumb` / `vrcx-0-bg-img` /
//!   `vrcx-0-recap-audio`）一个都不注册：截图缓存、缩略图、年度回顾音频在安卓上没有
//!   数据来源，`platform::host_capabilities::mobile_host_capabilities()` 也把
//!   `screenshot_cache` 标为不支持。前端的图片加载要拿到这些能力标记后走普通 URL。
//! - 更新器插件不安装，改用 `NoopUpdaterPort`（见 [`updater`]）。
//! - 通知走自建的 `DesktopNotifier` 实现（[`notification::MobileDesktopNotifier`]），
//!   桌面分发器 / 活动过滤 / 免打扰策略一行不动。
//! - deep-link 插件重新装回安卓：scheme 由 `tauri.android.conf.json` 的
//!   `plugins.deep-link.mobile` 在 Gradle 生成 AndroidManifest 时写成 intent filter，
//!   Rust 侧只接收 `deep-link://new-url` 事件（前端用插件 JS API 消费）。
//!
//! ## 第 2 波补的东西（冷启动点击通知）
//! 进程被杀后点通知时，插件的 `actionPerformed` 在 Kotlin `load()` 里就发完了，
//! 接不到。补齐方式是「投递时把路由持久化进 configs + 启动时读 Activity 的启动
//! intent」：[`notification`] 写 / 消费 `mobileNotificationActivation.<通知 id>`，
//! [`launch_intent`] 认 `NotificationId` extra 后调
//! [`notification::on_launch_notification_intent`] 入队。第 1 波的三条路径（前台 /
//! 后台存活时点击、take 一次消费、空 payload 事件）语义不变。

pub(crate) mod bootstrap;
pub(crate) mod commands;
pub(crate) mod debug_endpoints;
pub(crate) mod import;
pub(crate) mod launch_intent;
pub(crate) mod lifecycle;
pub(crate) mod notification;
pub(crate) mod open_link;
pub(crate) mod secrets_key;
pub(crate) mod sync_status;
pub(crate) mod system_proxy;
pub(crate) mod tls;
pub(crate) mod update_commands;
pub(crate) mod updater;

/// 移动端入口，由 `crate::app::run()` 在 `cfg(mobile)` 下调用。
pub fn run() {
    // 证书校验器的初始化在 `mobile::bootstrap::setup_app` 里做（那里日志系统已经装好，
    // 初始化成功/失败都能留下记录），仍然早于任何网络请求。
    // rustls 的 crypto provider 必须先装，后面所有 TLS 都依赖它。
    crate::bootstrap::init_tls_crypto_provider();
    // 与桌面一致：按机器规格装 tokio 运行时并交给 Tauri；移动端同样跑 realtime / HTTP / SQLite。
    let _async_runtime = crate::app::install_adaptive_tauri_async_runtime();

    let builder = tauri::Builder::default()
        // 通知是第 0 波保留的唯一「桌面也有」的插件；对话框 / fs 给前端文件选择与缓存读写用。
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        // 深链：安卓上只能靠配置声明 scheme（intent filter 由插件 build.rs 生成），
        // 运行时只负责把 `deep-link://new-url` 转给前端。
        .plugin(tauri_plugin_deep_link::init())
        .setup(bootstrap::setup_app)
        .on_window_event(|window, event| lifecycle::on_window_event(window, event))
        // 移动端命令面：共用命令 + 移动专属命令（桌面专属命令不注册）。
        // `tauri.conf.json` 的 `app.windows[0].create = false` 让桌面自己建窗口，
        // 而安卓由 `tauri.android.conf.json` 里的 `create = true` 自动建。
        .invoke_handler(crate::bindings_export::mobile_builder().invoke_handler());

    builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| lifecycle::on_run_event(app, event));
}
