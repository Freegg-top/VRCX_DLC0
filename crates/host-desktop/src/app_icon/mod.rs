//! 应用图标自定义：模式/持久化值解析（default / transparent / light / custom）、
//! 图片处理管线、快捷方式更新与运行时缓存。

use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

mod image_pipeline;
pub mod light;
mod shortcuts;
pub mod transparent;

pub use image_pipeline::{
    build_custom_icon_from_bytes, generate_custom_icon, preview_data_url_from_rgba,
    validate_custom_icon_source, CustomIconAssets, CUSTOM_ICON_SIZES, MAX_CUSTOM_ICON_FILE_BYTES,
    MAX_CUSTOM_ICON_SIZE, MIN_CUSTOM_ICON_SIZE, PREVIEW_MAX_SIDE, SUPPORTED_ICON_EXTENSIONS,
};
pub use light::{light_tray_icon, light_tray_png_for_size, light_window_icon};
pub use shortcuts::{apply_shortcut_icons, ShortcutApplyResult};
pub use transparent::{
    transparent_tray_icon, transparent_tray_png_for_size, transparent_window_icon,
};

pub const APP_ICON_MODE_CONFIG_KEY: &str = "VRCX_appIconMode";
pub const APP_ICON_CUSTOM_SOURCE_CONFIG_KEY: &str = "VRCX_appIconCustomSource";
pub const APP_ICON_DIR_NAME: &str = "app-icon";
pub const CUSTOM_ICO_FILE_NAME: &str = "custom.ico";
pub const CUSTOM_WINDOW_FILE_NAME: &str = "window.png";
pub const TRANSPARENT_ICO_FILE_NAME: &str = "transparent.ico";
pub const LIGHT_ICO_FILE_NAME: &str = "light.ico";

pub const APP_ICON_NO_CUSTOM_ICON_MESSAGE: &str = "No custom icon has been chosen yet.";
pub const APP_ICON_INVALID_IMAGE_MESSAGE: &str = "The selected image could not be used as an icon. Choose a PNG, JPG, ICO, WebP or BMP image of at least 64x64 and at most 4096x4096 pixels, in a file no larger than 32 MB.";
pub const APP_ICON_UNSUPPORTED_PLATFORM_MESSAGE: &str =
    "Custom app icons are only supported on Windows.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum AppIconMode {
    Default,
    Transparent,
    Light,
    Custom,
}

impl AppIconMode {
    pub fn as_config_value(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::Transparent => "transparent",
            Self::Light => "light",
            Self::Custom => "custom",
        }
    }

    /// 非法值（包括缺失）按 `default` 处理。
    pub fn from_config_value(value: Option<&str>) -> Self {
        match value {
            Some("transparent") => Self::Transparent,
            Some("light") => Self::Light,
            Some("custom") => Self::Custom,
            _ => Self::Default,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "kebab-case")]
pub enum AppIconWarning {
    ShortcutUpdateFailed,
    WindowIconFailed,
    TrayIconFailed,
}

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppIconState {
    pub mode: AppIconMode,
    /// 自定义模式下用户选择的原始图片路径；其它模式为 None
    pub custom_source_path: Option<String>,
    /// 自定义图标的预览图（最长边 128 的 PNG data URL，`data:image/png;base64,...`）；没有自定义图标时为 None
    pub custom_preview_data_url: Option<String>,
    /// 本次应用图标时成功更新了图标的桌面 / 开始菜单快捷方式数量
    pub shortcut_count: u32,
    /// 应用图标时遇到的不影响主流程的问题；没有则 None
    pub warning: Option<AppIconWarning>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DecodedIcon {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

#[derive(Debug)]
pub enum AppIconError {
    InvalidImage,
    Io(std::io::Error),
}

impl fmt::Display for AppIconError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidImage => formatter.write_str(APP_ICON_INVALID_IMAGE_MESSAGE),
            Self::Io(error) => write!(formatter, "icon file error: {error}"),
        }
    }
}

impl std::error::Error for AppIconError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::InvalidImage => None,
            Self::Io(error) => Some(error),
        }
    }
}

impl From<std::io::Error> for AppIconError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

pub fn app_icon_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(APP_ICON_DIR_NAME)
}

pub fn custom_ico_path(app_data_dir: &Path) -> PathBuf {
    app_icon_dir(app_data_dir).join(CUSTOM_ICO_FILE_NAME)
}

pub fn custom_window_png_path(app_data_dir: &Path) -> PathBuf {
    app_icon_dir(app_data_dir).join(CUSTOM_WINDOW_FILE_NAME)
}

pub fn transparent_ico_path(app_data_dir: &Path) -> PathBuf {
    app_icon_dir(app_data_dir).join(TRANSPARENT_ICO_FILE_NAME)
}

pub fn light_ico_path(app_data_dir: &Path) -> PathBuf {
    app_icon_dir(app_data_dir).join(LIGHT_ICO_FILE_NAME)
}

/// 把内嵌的透明 `.ico` 写到应用数据目录（快捷方式引用它）。
pub fn ensure_transparent_ico(app_data_dir: &Path) -> Result<PathBuf, AppIconError> {
    image_pipeline::write_transparent_ico(app_data_dir)
}

/// 把内嵌的浅色 `.ico` 写到应用数据目录（快捷方式引用它）。
pub fn ensure_light_ico(app_data_dir: &Path) -> Result<PathBuf, AppIconError> {
    image_pipeline::write_light_ico(app_data_dir)
}

#[derive(Default)]
struct CustomIconCache {
    loaded: bool,
    icon: Option<DecodedIcon>,
    preview_data_url: Option<String>,
}

struct RuntimeState {
    mode: AppIconMode,
    custom_source_path: Option<String>,
    shortcut_count: u32,
    custom_cache: CustomIconCache,
}

/// 进程内共享的应用图标运行时状态：当前模式、原始图路径、快捷方式计数与懒加载的已解码图标。
#[derive(Clone)]
pub struct AppIconRuntime {
    app_data_dir: Arc<PathBuf>,
    state: Arc<Mutex<RuntimeState>>,
}

impl AppIconRuntime {
    pub fn new(
        app_data_dir: PathBuf,
        mode: AppIconMode,
        custom_source_path: Option<String>,
    ) -> Self {
        Self {
            app_data_dir: Arc::new(app_data_dir),
            state: Arc::new(Mutex::new(RuntimeState {
                mode,
                custom_source_path: normalize_custom_source_path(custom_source_path),
                shortcut_count: 0,
                custom_cache: CustomIconCache::default(),
            })),
        }
    }

    pub fn app_data_dir(&self) -> &Path {
        self.app_data_dir.as_path()
    }

    pub fn mode(&self) -> AppIconMode {
        self.lock_state().mode
    }

    pub fn custom_source_path(&self) -> Option<String> {
        self.lock_state().custom_source_path.clone()
    }

    pub fn set_mode(&self, mode: AppIconMode) {
        self.lock_state().mode = mode;
    }

    /// 选择了一张新的自定义图标后更新模式、源路径并清空已解码缓存。
    pub fn set_custom_icon_chosen(&self, source_path: String) {
        let mut state = self.lock_state();
        state.mode = AppIconMode::Custom;
        state.custom_source_path = normalize_custom_source_path(Some(source_path));
        state.custom_cache = CustomIconCache::default();
    }

    pub fn shortcut_count(&self) -> u32 {
        self.lock_state().shortcut_count
    }

    pub fn set_shortcut_count(&self, count: u32) {
        self.lock_state().shortcut_count = count;
    }

    pub fn has_custom_icon(&self) -> bool {
        let state = self.lock_state();
        state
            .custom_source_path
            .as_deref()
            .is_some_and(|path| !path.is_empty())
            && self.custom_artifacts_exist()
    }

    /// 按当前模式返回窗口图标（`Default` 返回 None，由调用方使用内置资源）。
    pub fn window_icon(&self) -> Option<DecodedIcon> {
        match self.mode() {
            AppIconMode::Default => None,
            AppIconMode::Transparent => transparent_window_icon(),
            AppIconMode::Light => light_window_icon(),
            AppIconMode::Custom => self.custom_window_icon(),
        }
    }

    /// 懒加载并缓存 `app-icon/window.png`；读取/解码失败时记录警告并返回 None。
    pub fn custom_window_icon(&self) -> Option<DecodedIcon> {
        let mut state = self.lock_state();
        self.ensure_custom_icon_loaded(&mut state);
        state.custom_cache.icon.clone()
    }

    /// 懒加载自定义图标并生成最长边 128 的 PNG data URL 预览。
    pub fn custom_preview_data_url(&self) -> Option<String> {
        let mut state = self.lock_state();
        if !self.custom_artifacts_exist() {
            return None;
        }
        self.ensure_custom_icon_loaded(&mut state);
        state.custom_cache.preview_data_url.clone()
    }

    fn custom_artifacts_exist(&self) -> bool {
        custom_ico_path(&self.app_data_dir).is_file()
            && custom_window_png_path(&self.app_data_dir).is_file()
    }

    fn ensure_custom_icon_loaded(&self, state: &mut RuntimeState) {
        if state.custom_cache.loaded {
            return;
        }
        state.custom_cache.loaded = true;
        let path = custom_window_png_path(&self.app_data_dir);
        match image_pipeline::decode_png_file(&path) {
            Ok(icon) => {
                state.custom_cache.preview_data_url =
                    preview_data_url_from_rgba(&icon.rgba, icon.width, icon.height);
                state.custom_cache.icon = Some(icon);
            }
            Err(error) => {
                tracing::warn!(
                    path = %path.display(),
                    error = %error,
                    "failed to load the custom app icon; falling back to the default icon"
                );
                state.custom_cache.icon = None;
                state.custom_cache.preview_data_url = None;
            }
        }
    }

    fn lock_state(&self) -> std::sync::MutexGuard<'_, RuntimeState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn normalize_custom_source_path(path: Option<String>) -> Option<String> {
    path.map(|path| path.trim().to_string())
        .filter(|path| !path.is_empty())
}

#[cfg(test)]
mod tests;
