use std::fmt;

use serde::Serialize;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HostPlatform {
    Windows,
    Linux,
    Macos,
    Android,
    #[default]
    Unknown,
}

impl HostPlatform {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Windows => "windows",
            Self::Linux => "linux",
            Self::Macos => "macos",
            Self::Android => "android",
            Self::Unknown => "unknown",
        }
    }
}

impl fmt::Display for HostPlatform {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HostArchitecture {
    #[serde(rename = "x86_64")]
    X86_64,
    Aarch64,
    #[default]
    Unknown,
}

impl HostArchitecture {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::X86_64 => "x86_64",
            Self::Aarch64 => "aarch64",
            Self::Unknown => "unknown",
        }
    }
}

impl fmt::Display for HostArchitecture {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

pub const fn current_host_platform() -> HostPlatform {
    if cfg!(target_os = "windows") {
        HostPlatform::Windows
    } else if cfg!(target_os = "linux") {
        HostPlatform::Linux
    } else if cfg!(target_os = "macos") {
        HostPlatform::Macos
    } else if cfg!(target_os = "android") {
        HostPlatform::Android
    } else {
        HostPlatform::Unknown
    }
}

/// 注意：本函数只认识 64 位目标（`aarch64` / `x86_64`），其余一律 `Unknown`。
///
/// 安卓上的实际映射：`arm64-v8a` → `Aarch64`，`x86_64` 模拟器 → `X86_64`；
/// `armeabi-v7a`（32 位 ARM）与 `x86` 会落到 `Unknown`。第 0 波只覆盖前两者；
/// 桌面上没有任何既有目标受影响（桌面只出 `x86_64` / `aarch64` 包）。
pub const fn current_host_architecture() -> HostArchitecture {
    if cfg!(target_arch = "aarch64") {
        HostArchitecture::Aarch64
    } else if cfg!(target_arch = "x86_64") {
        HostArchitecture::X86_64
    } else {
        HostArchitecture::Unknown
    }
}

pub const fn current_platform() -> &'static str {
    current_host_platform().as_str()
}

pub const fn current_arch() -> &'static str {
    current_host_architecture().as_str()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CapabilityState {
    Available,
    Unavailable,
    Unsupported,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityStatus {
    pub state: CapabilityState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LinuxPackageKind {
    #[default]
    Unknown,
    Appimage,
    Deb,
    Rpm,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HostCapabilities {
    pub platform: HostPlatform,
    pub arch: HostArchitecture,
    pub linux_package_kind: LinuxPackageKind,
    pub local_database: CapabilityStatus,
    pub websocket_runtime: CapabilityStatus,
    pub game_log_watcher: CapabilityStatus,
    pub runtime_game_log_ingest: CapabilityStatus,
    pub runtime_game_log_side_effects: CapabilityStatus,
    pub runtime_game_client_lifecycle: CapabilityStatus,
    pub runtime_realtime_transport: CapabilityStatus,
    pub game_process_monitor: CapabilityStatus,
    pub vrchat_path_discovery: CapabilityStatus,
    pub steam_library_discovery: CapabilityStatus,
    pub steam_runtime_integration: CapabilityStatus,
    pub registry_prefs: CapabilityStatus,
    pub game_launch: CapabilityStatus,
    pub vrchat_launch_pipe: CapabilityStatus,
    pub screenshot_cache: CapabilityStatus,
}

#[derive(Clone, Copy, Debug)]
pub enum HostCapability {
    GameLogWatcher,
    GameProcessMonitor,
    VrchatPathDiscovery,
    RegistryPrefs,
    GameLaunch,
    VrchatLaunchPipe,
    ScreenshotCache,
}

impl CapabilityStatus {
    pub fn available() -> Self {
        Self {
            state: CapabilityState::Available,
            reason: None,
        }
    }

    pub fn unavailable(reason: &str) -> Self {
        Self {
            state: CapabilityState::Unavailable,
            reason: Some(reason.to_string()),
        }
    }

    pub fn unsupported(label: &str, platform: impl std::fmt::Display) -> Self {
        Self {
            state: CapabilityState::Unsupported,
            reason: Some(format!("{label} is not supported on {platform}")),
        }
    }

    pub fn is_available(&self) -> bool {
        self.state == CapabilityState::Available
    }
}

impl HostCapabilities {
    pub fn status(&self, capability: HostCapability) -> &CapabilityStatus {
        match capability {
            HostCapability::GameLogWatcher => &self.game_log_watcher,
            HostCapability::GameProcessMonitor => &self.game_process_monitor,
            HostCapability::VrchatPathDiscovery => &self.vrchat_path_discovery,
            HostCapability::RegistryPrefs => &self.registry_prefs,
            HostCapability::GameLaunch => &self.game_launch,
            HostCapability::VrchatLaunchPipe => &self.vrchat_launch_pipe,
            HostCapability::ScreenshotCache => &self.screenshot_cache,
        }
    }
}

impl HostCapability {
    pub fn label(self) -> &'static str {
        match self {
            HostCapability::GameLogWatcher => "GameLog watcher",
            HostCapability::GameProcessMonitor => "Game process monitor",
            HostCapability::VrchatPathDiscovery => "VRChat path discovery",
            HostCapability::RegistryPrefs => "VRChat registry preferences",
            HostCapability::GameLaunch => "Game launch",
            HostCapability::VrchatLaunchPipe => "VRChat launch pipe",
            HostCapability::ScreenshotCache => "Screenshot cache",
        }
    }
}

/// 移动端（安卓）能力集：手机壳用它替代桌面侧的 `current_host_capabilities()`。
///
/// 只有本地数据库与 WebSocket 运行时可用；GameLog 监视、进程/路径发现、注册表、
/// 启动游戏等桌面专属能力全部标记为「移动端不支持」，避免壳误判后调用缺失实现。
pub fn mobile_host_capabilities() -> HostCapabilities {
    let available = CapabilityStatus::available();
    let unsupported = |label: &str| CapabilityStatus::unsupported(label, "mobile");

    HostCapabilities {
        platform: HostPlatform::Android,
        arch: current_host_architecture(),
        linux_package_kind: LinuxPackageKind::Unknown,
        local_database: available.clone(),
        websocket_runtime: available,
        game_log_watcher: unsupported("GameLog watcher"),
        runtime_game_log_ingest: unsupported("runtime GameLog ingest"),
        runtime_game_log_side_effects: unsupported("runtime GameLog side effects"),
        runtime_game_client_lifecycle: unsupported("runtime game client lifecycle"),
        runtime_realtime_transport: unsupported("runtime realtime transport"),
        game_process_monitor: unsupported("Game process monitor"),
        vrchat_path_discovery: unsupported("VRChat path discovery"),
        steam_library_discovery: unsupported("Steam library discovery"),
        steam_runtime_integration: unsupported("Steam runtime integration"),
        registry_prefs: unsupported("VRChat registry preferences"),
        game_launch: unsupported("Game launch"),
        vrchat_launch_pipe: unsupported("VRChat launch pipe"),
        screenshot_cache: unsupported("Screenshot cache"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn android_platform_serializes_like_the_other_variants() {
        assert_eq!(HostPlatform::Android.as_str(), "android");
        assert_eq!(HostPlatform::Android.to_string(), "android");
        assert_eq!(
            serde_json::to_string(&HostPlatform::Android).unwrap(),
            "\"android\""
        );
    }

    #[test]
    fn mobile_capability_set_only_keeps_database_and_websocket_runtime() {
        let capabilities = mobile_host_capabilities();

        assert_eq!(capabilities.platform, HostPlatform::Android);
        assert_eq!(capabilities.arch, current_host_architecture());
        assert_eq!(capabilities.linux_package_kind, LinuxPackageKind::Unknown);
        assert_eq!(capabilities.local_database, CapabilityStatus::available());
        assert_eq!(
            capabilities.websocket_runtime,
            CapabilityStatus::available()
        );

        for (name, status) in [
            ("game_log_watcher", &capabilities.game_log_watcher),
            (
                "runtime_game_log_ingest",
                &capabilities.runtime_game_log_ingest,
            ),
            (
                "runtime_game_log_side_effects",
                &capabilities.runtime_game_log_side_effects,
            ),
            (
                "runtime_game_client_lifecycle",
                &capabilities.runtime_game_client_lifecycle,
            ),
            (
                "runtime_realtime_transport",
                &capabilities.runtime_realtime_transport,
            ),
            ("game_process_monitor", &capabilities.game_process_monitor),
            ("vrchat_path_discovery", &capabilities.vrchat_path_discovery),
            (
                "steam_library_discovery",
                &capabilities.steam_library_discovery,
            ),
            (
                "steam_runtime_integration",
                &capabilities.steam_runtime_integration,
            ),
            ("registry_prefs", &capabilities.registry_prefs),
            ("game_launch", &capabilities.game_launch),
            ("vrchat_launch_pipe", &capabilities.vrchat_launch_pipe),
            ("screenshot_cache", &capabilities.screenshot_cache),
        ] {
            assert_eq!(
                status.state,
                CapabilityState::Unsupported,
                "{name} must be unsupported on mobile"
            );
            assert!(
                !status.is_available(),
                "{name} must be unavailable on mobile"
            );
            let reason = status.reason.as_deref().unwrap_or_default();
            assert!(
                reason.contains("not supported on mobile"),
                "{name} reason must mention mobile: {reason}"
            );
        }
    }

    #[test]
    fn current_platform_reports_a_known_variant() {
        let platform = current_host_platform();
        assert_eq!(platform.as_str(), current_platform());
        assert_eq!(current_host_architecture().as_str(), current_arch());
        // 安卓构建只有两种 64 位目标，桌面构建固定在 Windows/Linux/macOS 上。
        #[cfg(target_os = "android")]
        assert_eq!(platform, HostPlatform::Android);
    }
}
