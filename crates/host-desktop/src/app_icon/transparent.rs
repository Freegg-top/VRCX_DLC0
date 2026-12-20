use std::sync::OnceLock;

use super::image_pipeline::decode_png_bytes;
use super::DecodedIcon;

/// 透明版 256×256 窗口/托盘图标（原备份 `icon.png`）。
pub const TRANSPARENT_WINDOW_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/icon.png"
));
/// 透明版多尺寸 `.ico`（快捷方式图标源）。
pub const TRANSPARENT_ICO: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/icon.ico"
));
pub const TRANSPARENT_128_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/128x128.png"
));
pub const TRANSPARENT_64_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/64x64.png"
));
pub const TRANSPARENT_32_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/32x32.png"
));
pub const TRANSPARENT_TRAY_16_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/tray-16.png"
));
pub const TRANSPARENT_TRAY_20_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/tray-20.png"
));
pub const TRANSPARENT_TRAY_24_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/tray-24.png"
));
pub const TRANSPARENT_TRAY_28_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/tray-28.png"
));
pub const TRANSPARENT_TRAY_NOTIFY_16_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/tray-notify-16.png"
));
pub const TRANSPARENT_TRAY_NOTIFY_20_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/tray-notify-20.png"
));
pub const TRANSPARENT_TRAY_NOTIFY_24_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/tray-notify-24.png"
));
pub const TRANSPARENT_TRAY_NOTIFY_28_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/transparent/tray-notify-28.png"
));

const TRAY_SIZES: [i32; 4] = [16, 20, 24, 28];

fn tray_icon_index(target_size: i32) -> usize {
    TRAY_SIZES
        .iter()
        .position(|size| *size >= target_size)
        .unwrap_or(TRAY_SIZES.len() - 1)
}

pub fn transparent_tray_png_for_size(target_size: i32) -> &'static [u8] {
    match tray_icon_index(target_size) {
        0 => TRANSPARENT_TRAY_16_PNG,
        1 => TRANSPARENT_TRAY_20_PNG,
        2 => TRANSPARENT_TRAY_24_PNG,
        _ => TRANSPARENT_TRAY_28_PNG,
    }
}

/// 带红点的透明托盘图标（有新消息时用），按系统小图标尺寸挑选。
fn transparent_tray_notify_png_for_size(target_size: i32) -> &'static [u8] {
    match tray_icon_index(target_size) {
        0 => TRANSPARENT_TRAY_NOTIFY_16_PNG,
        1 => TRANSPARENT_TRAY_NOTIFY_20_PNG,
        2 => TRANSPARENT_TRAY_NOTIFY_24_PNG,
        _ => TRANSPARENT_TRAY_NOTIFY_28_PNG,
    }
}

static TRANSPARENT_WINDOW_ICON: OnceLock<Option<DecodedIcon>> = OnceLock::new();
static TRANSPARENT_TRAY_ICONS: [OnceLock<Option<DecodedIcon>>; 4] = [
    OnceLock::new(),
    OnceLock::new(),
    OnceLock::new(),
    OnceLock::new(),
];
static TRANSPARENT_TRAY_NOTIFY_ICONS: [OnceLock<Option<DecodedIcon>>; 4] = [
    OnceLock::new(),
    OnceLock::new(),
    OnceLock::new(),
    OnceLock::new(),
];

/// 内嵌透明窗口图标（懒解码并缓存）。
pub fn transparent_window_icon() -> Option<DecodedIcon> {
    TRANSPARENT_WINDOW_ICON
        .get_or_init(|| match decode_png_bytes(TRANSPARENT_WINDOW_PNG) {
            Ok(icon) => Some(icon),
            Err(error) => {
                tracing::warn!(error = %error, "failed to decode the embedded transparent app icon");
                None
            }
        })
        .clone()
}

/// 按系统小图标尺寸挑选透明托盘图标（懒解码并缓存）。
///
/// `notify` 为 true 时用带红点的那套（有新消息），与默认 / 浅色模式的两套图口径一致。
pub fn transparent_tray_icon(target_size: i32, notify: bool) -> Option<DecodedIcon> {
    let index = tray_icon_index(target_size);
    let cache = if notify {
        &TRANSPARENT_TRAY_NOTIFY_ICONS[index]
    } else {
        &TRANSPARENT_TRAY_ICONS[index]
    };
    cache
        .get_or_init(|| {
            let size = TRAY_SIZES[index];
            let bytes = if notify {
                transparent_tray_notify_png_for_size(size)
            } else {
                transparent_tray_png_for_size(size)
            };
            match decode_png_bytes(bytes) {
                Ok(icon) => Some(icon),
                Err(error) => {
                    tracing::warn!(error = %error, size, notify, "failed to decode the embedded transparent tray icon");
                    None
                }
            }
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::{transparent_tray_icon, transparent_tray_png_for_size, transparent_window_icon};

    #[test]
    fn app_icon_transparent_tray_sizes_cover_requested_target() {
        for (target, expected) in [(8, 16), (16, 16), (18, 20), (24, 24), (28, 28), (48, 28)] {
            let icon = super::decode_png_bytes(transparent_tray_png_for_size(target)).unwrap();
            assert_eq!((icon.width, icon.height), (expected, expected));
        }
    }

    #[test]
    fn app_icon_transparent_embedded_icons_decode() {
        let window = transparent_window_icon().unwrap();
        assert_eq!((window.width, window.height), (256, 256));
        let tray = transparent_tray_icon(24, false).unwrap();
        assert_eq!((tray.width, tray.height), (24, 24));
    }

    #[test]
    fn app_icon_transparent_tray_notifying_variant_has_red_dot() {
        for size in [16u32, 20, 24, 28] {
            let normal = transparent_tray_icon(size as i32, false).unwrap();
            let notify = transparent_tray_icon(size as i32, true).unwrap();
            assert_eq!((notify.width, notify.height), (size, size));
            // 带红点的那套与普通态不同：有新消息时托盘图标才会变。
            assert_ne!(normal.rgba, notify.rgba);
            // 通知态里必须真的有红色像素（红点）。
            assert!(notify
                .rgba
                .chunks_exact(4)
                .any(|px| { px[0] > 200 && px[1] < 110 && px[2] < 110 && px[3] > 200 }));
        }
    }
}
