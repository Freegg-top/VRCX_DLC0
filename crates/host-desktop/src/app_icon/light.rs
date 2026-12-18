use std::sync::OnceLock;

use super::image_pipeline::decode_png_bytes;
use super::DecodedIcon;

/// 浅色版 256×256 窗口图标（原备份 `icon.png`）。
pub const LIGHT_WINDOW_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/icon.png"
));
/// 浅色版多尺寸 `.ico`（快捷方式图标源）。
pub const LIGHT_ICO: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/icon.ico"
));
pub const LIGHT_128_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/128x128.png"
));
pub const LIGHT_128_2X_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/128x128@2x.png"
));
pub const LIGHT_64_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/64x64.png"
));
pub const LIGHT_32_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/32x32.png"
));
pub const LIGHT_TRAY_16_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/tray-16.png"
));
pub const LIGHT_TRAY_20_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/tray-20.png"
));
pub const LIGHT_TRAY_24_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/tray-24.png"
));
pub const LIGHT_TRAY_28_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/tray-28.png"
));
pub const LIGHT_TRAY_NOTIFY_16_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/tray-notify-16.png"
));
pub const LIGHT_TRAY_NOTIFY_20_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/tray-notify-20.png"
));
pub const LIGHT_TRAY_NOTIFY_24_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/tray-notify-24.png"
));
pub const LIGHT_TRAY_NOTIFY_28_PNG: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/icons/light/tray-notify-28.png"
));

const TRAY_SIZES: [i32; 4] = [16, 20, 24, 28];

fn tray_icon_index(target_size: i32) -> usize {
    TRAY_SIZES
        .iter()
        .position(|size| *size >= target_size)
        .unwrap_or(TRAY_SIZES.len() - 1)
}

/// 按系统小图标尺寸挑选浅色托盘 PNG；原图标集里 `tray-notify-*` 与 `tray-*` 不同，
/// 所以通知态与普通态各自取图。
pub fn light_tray_png_for_size(target_size: i32, notify: bool) -> &'static [u8] {
    let index = tray_icon_index(target_size);
    if notify {
        match index {
            0 => LIGHT_TRAY_NOTIFY_16_PNG,
            1 => LIGHT_TRAY_NOTIFY_20_PNG,
            2 => LIGHT_TRAY_NOTIFY_24_PNG,
            _ => LIGHT_TRAY_NOTIFY_28_PNG,
        }
    } else {
        match index {
            0 => LIGHT_TRAY_16_PNG,
            1 => LIGHT_TRAY_20_PNG,
            2 => LIGHT_TRAY_24_PNG,
            _ => LIGHT_TRAY_28_PNG,
        }
    }
}

static LIGHT_WINDOW_ICON: OnceLock<Option<DecodedIcon>> = OnceLock::new();
static LIGHT_TRAY_ICONS: [OnceLock<Option<DecodedIcon>>; 4] = [
    OnceLock::new(),
    OnceLock::new(),
    OnceLock::new(),
    OnceLock::new(),
];
static LIGHT_TRAY_NOTIFY_ICONS: [OnceLock<Option<DecodedIcon>>; 4] = [
    OnceLock::new(),
    OnceLock::new(),
    OnceLock::new(),
    OnceLock::new(),
];

/// 内嵌浅色窗口图标（懒解码并缓存）。
pub fn light_window_icon() -> Option<DecodedIcon> {
    LIGHT_WINDOW_ICON
        .get_or_init(|| match decode_png_bytes(LIGHT_WINDOW_PNG) {
            Ok(icon) => Some(icon),
            Err(error) => {
                tracing::warn!(error = %error, "failed to decode the embedded light app icon");
                None
            }
        })
        .clone()
}

/// 按系统小图标尺寸挑选浅色托盘图标（懒解码并缓存），`notify` 区分通知态与普通态。
pub fn light_tray_icon(target_size: i32, notify: bool) -> Option<DecodedIcon> {
    let index = tray_icon_index(target_size);
    let cache = if notify {
        &LIGHT_TRAY_NOTIFY_ICONS
    } else {
        &LIGHT_TRAY_ICONS
    };
    cache[index]
        .get_or_init(|| {
            let bytes = light_tray_png_for_size(TRAY_SIZES[index], notify);
            match decode_png_bytes(bytes) {
                Ok(icon) => Some(icon),
                Err(error) => {
                    tracing::warn!(
                        error = %error,
                        size = TRAY_SIZES[index],
                        notify,
                        "failed to decode the embedded light tray icon"
                    );
                    None
                }
            }
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::{
        light_tray_icon, light_tray_png_for_size, light_window_icon, LIGHT_TRAY_16_PNG,
        LIGHT_TRAY_NOTIFY_16_PNG,
    };

    #[test]
    fn app_icon_light_tray_sizes_cover_requested_target() {
        for notify in [false, true] {
            for (target, expected) in [(8, 16), (16, 16), (18, 20), (24, 24), (28, 28), (48, 28)] {
                let icon =
                    super::decode_png_bytes(light_tray_png_for_size(target, notify)).unwrap();
                assert_eq!((icon.width, icon.height), (expected, expected));
            }
        }
    }

    #[test]
    fn app_icon_light_tray_notify_and_normal_use_their_own_png() {
        // 原始图标集里 tray-notify-* 与 tray-* 不同，通知态与普通态各自取图。
        assert_ne!(LIGHT_TRAY_16_PNG, LIGHT_TRAY_NOTIFY_16_PNG);
        assert_eq!(light_tray_png_for_size(16, false), LIGHT_TRAY_16_PNG);
        assert_eq!(light_tray_png_for_size(16, true), LIGHT_TRAY_NOTIFY_16_PNG);

        let normal = light_tray_icon(24, false).unwrap();
        let notify = light_tray_icon(24, true).unwrap();
        assert_eq!((normal.width, normal.height), (24, 24));
        assert_eq!((notify.width, notify.height), (24, 24));
        assert_ne!(normal.rgba, notify.rgba);
    }

    #[test]
    fn app_icon_light_embedded_icons_decode() {
        let window = light_window_icon().unwrap();
        assert_eq!((window.width, window.height), (256, 256));
        let tray = light_tray_icon(24, false).unwrap();
        assert_eq!((tray.width, tray.height), (24, 24));
    }
}
