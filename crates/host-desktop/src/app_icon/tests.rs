use std::io::Cursor;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use image::ImageEncoder;

use super::image_pipeline::decode_png_bytes;
use super::*;

fn non_square_test_png() -> Vec<u8> {
    // 200x100：左右各 50px 为红/蓝，中间 100x100 为绿；居中裁剪后应全部是绿色。
    let width = 200u32;
    let height = 100u32;
    let mut rgba = Vec::with_capacity((width * height * 4) as usize);
    for _y in 0..height {
        for x in 0..width {
            let color = if x < 50 {
                [255, 0, 0, 255]
            } else if x >= 150 {
                [0, 0, 255, 255]
            } else {
                [0, 128, 0, 255]
            };
            rgba.extend_from_slice(&color);
        }
    }
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(&rgba, width, height, image::ExtendedColorType::Rgba8)
        .unwrap();
    png
}

fn pixel_at(rgba: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
    let offset = ((y * width + x) * 4) as usize;
    [
        rgba[offset],
        rgba[offset + 1],
        rgba[offset + 2],
        rgba[offset + 3],
    ]
}

fn assert_greenish(pixel: [u8; 4]) {
    assert_eq!(pixel[3], 255);
    assert!(pixel[1] >= 120, "expected green center, got {pixel:?}");
    assert!(pixel[0] <= 8, "expected no red bleed, got {pixel:?}");
    assert!(pixel[2] <= 8, "expected no blue bleed, got {pixel:?}");
}

#[test]
fn app_icon_pipeline_crops_center_and_encodes_all_sizes() {
    let png = non_square_test_png();
    let assets = build_custom_icon_from_bytes(&png).unwrap();

    let window = decode_png_bytes(&assets.window_png_bytes).unwrap();
    assert_eq!((window.width, window.height), (256, 256));
    assert_eq!(window.rgba.len(), 256 * 256 * 4);
    assert_greenish(pixel_at(&window.rgba, 256, 128, 128));
    assert_greenish(pixel_at(&window.rgba, 256, 0, 0));

    let dir = ico::IconDir::read(Cursor::new(&assets.ico_bytes)).unwrap();
    let mut sizes: Vec<u32> = dir.entries().iter().map(|entry| entry.width()).collect();
    sizes.sort_unstable();
    assert_eq!(sizes, vec![16, 24, 32, 48, 64, 128, 256]);
    for entry in dir.entries() {
        let decoded = entry.decode().unwrap();
        assert_eq!(decoded.width(), entry.width());
        assert_eq!(decoded.height(), entry.height());
        assert_eq!(
            decoded.rgba_data().len(),
            (decoded.width() * decoded.height() * 4) as usize
        );
        assert_greenish(pixel_at(
            decoded.rgba_data(),
            decoded.width(),
            decoded.width() / 2,
            decoded.height() / 2,
        ));
    }

    assert!(assets
        .preview_data_url
        .starts_with("data:image/png;base64,"));
    let encoded = assets
        .preview_data_url
        .strip_prefix("data:image/png;base64,")
        .unwrap();
    let preview = decode_png_bytes(&B64.decode(encoded).unwrap()).unwrap();
    assert_eq!((preview.width, preview.height), (128, 128));
}

#[test]
fn app_icon_pipeline_rejects_images_smaller_than_64_pixels() {
    let mut rgba = Vec::new();
    for _ in 0..63 * 100 {
        rgba.extend_from_slice(&[0, 128, 0, 255]);
    }
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(&rgba, 63, 100, image::ExtendedColorType::Rgba8)
        .unwrap();
    assert!(matches!(
        build_custom_icon_from_bytes(&png),
        Err(AppIconError::InvalidImage)
    ));
    assert!(matches!(
        build_custom_icon_from_bytes(b"not an image"),
        Err(AppIconError::InvalidImage)
    ));

    let mut wide_short = Vec::new();
    for _ in 0..100 * 63 {
        wide_short.extend_from_slice(&[0, 128, 0, 255]);
    }
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(&wide_short, 100, 63, image::ExtendedColorType::Rgba8)
        .unwrap();
    assert!(matches!(
        build_custom_icon_from_bytes(&png),
        Err(AppIconError::InvalidImage)
    ));
}

#[test]
fn app_icon_pipeline_rejects_images_larger_than_the_limit() {
    // 比上限宽 1 像素：必须在解码像素之前就被拒绝。
    let width = MAX_CUSTOM_ICON_SIZE + 1;
    let height = 64u32;
    let mut rgba = Vec::with_capacity((width * height * 4) as usize);
    for _ in 0..width * height {
        rgba.extend_from_slice(&[0, 128, 0, 255]);
    }
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(&rgba, width, height, image::ExtendedColorType::Rgba8)
        .unwrap();
    assert!(matches!(
        build_custom_icon_from_bytes(&png),
        Err(AppIconError::InvalidImage)
    ));
}

#[test]
fn app_icon_config_values_parse_and_invalid_falls_back_to_default() {
    assert_eq!(AppIconMode::from_config_value(None), AppIconMode::Default);
    assert_eq!(
        AppIconMode::from_config_value(Some("default")),
        AppIconMode::Default
    );
    assert_eq!(
        AppIconMode::from_config_value(Some("transparent")),
        AppIconMode::Transparent
    );
    assert_eq!(
        AppIconMode::from_config_value(Some("light")),
        AppIconMode::Light
    );
    assert_eq!(
        AppIconMode::from_config_value(Some("custom")),
        AppIconMode::Custom
    );
    for invalid in [
        "",
        "bogus",
        "Transparent",
        "Light",
        "light ",
        " light",
        "CUSTOM",
        " default ",
    ] {
        assert_eq!(
            AppIconMode::from_config_value(Some(invalid)),
            AppIconMode::Default
        );
    }
    for mode in [
        AppIconMode::Default,
        AppIconMode::Transparent,
        AppIconMode::Light,
        AppIconMode::Custom,
    ] {
        assert_eq!(
            AppIconMode::from_config_value(Some(mode.as_config_value())),
            mode
        );
    }
}

#[test]
fn app_icon_state_serializes_with_contract_field_names_and_enum_values() {
    let state = AppIconState {
        mode: AppIconMode::Custom,
        custom_source_path: Some(r"C:\icons\source.png".into()),
        custom_preview_data_url: Some("data:image/png;base64,AAAA".into()),
        shortcut_count: 3,
        warning: Some(AppIconWarning::ShortcutUpdateFailed),
    };
    let value = serde_json::to_value(&state).unwrap();
    assert_eq!(value["mode"], "custom");
    assert_eq!(value["customSourcePath"], r"C:\icons\source.png");
    assert_eq!(value["customPreviewDataUrl"], "data:image/png;base64,AAAA");
    assert_eq!(value["shortcutCount"], 3);
    assert_eq!(value["warning"], "shortcut-update-failed");
    assert!(value.get("custom_source_path").is_none());

    let modes = serde_json::to_value([
        AppIconMode::Default,
        AppIconMode::Transparent,
        AppIconMode::Light,
        AppIconMode::Custom,
    ])
    .unwrap();
    assert_eq!(
        modes,
        serde_json::json!(["default", "transparent", "light", "custom"])
    );

    let light_state = AppIconState {
        mode: AppIconMode::Light,
        custom_source_path: None,
        custom_preview_data_url: None,
        shortcut_count: 0,
        warning: None,
    };
    let light_value = serde_json::to_value(&light_state).unwrap();
    assert_eq!(light_value["mode"], "light");
    let light_object = light_value.as_object().unwrap();
    assert_eq!(light_object.len(), 5);
    for key in [
        "mode",
        "customSourcePath",
        "customPreviewDataUrl",
        "shortcutCount",
        "warning",
    ] {
        assert!(light_object.contains_key(key), "missing field: {key}");
    }

    let warnings = serde_json::to_value([
        AppIconWarning::WindowIconFailed,
        AppIconWarning::TrayIconFailed,
    ])
    .unwrap();
    assert_eq!(
        warnings,
        serde_json::json!(["window-icon-failed", "tray-icon-failed"])
    );
}

struct TestDir {
    path: PathBuf,
}

impl TestDir {
    fn new(label: &str) -> Self {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("vrcx-0-{label}-{}-{nonce}", std::process::id()));
        std::fs::create_dir_all(&path).unwrap();
        Self { path }
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

#[test]
fn app_icon_generate_writes_custom_files_and_runtime_caches_icons() {
    let dir = TestDir::new("app-icon-generate");
    let source = dir.path.join("source.png");
    let image = image::RgbaImage::from_pixel(120, 80, image::Rgba([20, 140, 60, 255]));
    image
        .save_with_format(&source, image::ImageFormat::Png)
        .unwrap();

    let assets = generate_custom_icon(&source, &dir.path).unwrap();
    assert!(!assets.ico_bytes.is_empty());
    assert!(custom_ico_path(&dir.path).is_file());
    assert!(custom_window_png_path(&dir.path).is_file());

    let runtime = AppIconRuntime::new(
        dir.path.clone(),
        AppIconMode::Custom,
        Some(source.to_string_lossy().to_string()),
    );
    assert!(runtime.has_custom_icon());
    let window = runtime.window_icon().unwrap();
    assert_eq!((window.width, window.height), (256, 256));
    let preview = runtime.custom_preview_data_url().unwrap();
    assert!(preview.starts_with("data:image/png;base64,"));

    let missing = AppIconRuntime::new(dir.path.join("empty"), AppIconMode::Custom, None);
    assert!(!missing.has_custom_icon());
    assert!(missing.window_icon().is_none());
    assert!(missing.custom_preview_data_url().is_none());
}

#[test]
fn app_icon_generate_rejects_source_files_over_the_size_limit_before_reading() {
    let dir = TestDir::new("app-icon-file-limit");
    let source = dir.path.join("source.png");
    std::fs::write(&source, non_square_test_png()).unwrap();

    // 图片本身合法，但文件大小超过给定的上限：读取之前就拒绝，不生成任何文件。
    let limited = image_pipeline::generate_custom_icon_for_test(&source, &dir.path, 16);
    assert!(matches!(limited, Err(AppIconError::InvalidImage)));
    assert!(!custom_ico_path(&dir.path).exists());
    assert!(!custom_window_png_path(&dir.path).exists());

    // 默认上限下正常生成。
    generate_custom_icon(&source, &dir.path).unwrap();
    assert!(custom_ico_path(&dir.path).is_file());
    assert!(custom_window_png_path(&dir.path).is_file());
    // 目录里不残留临时文件。
    let leftovers: Vec<String> = std::fs::read_dir(app_icon_dir(&dir.path))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
        .filter(|name| name.ends_with(".tmp"))
        .collect();
    assert!(leftovers.is_empty(), "unexpected temp files: {leftovers:?}");
}

#[test]
fn app_icon_light_ico_writes_embedded_bytes_and_runtime_uses_light_window_icon() {
    let dir = TestDir::new("app-icon-light-ico");
    let path = ensure_light_ico(&dir.path).unwrap();
    assert_eq!(path, light_ico_path(&dir.path));
    assert_eq!(path, dir.path.join("app-icon").join("light.ico"));
    assert_eq!(std::fs::read(&path).unwrap().as_slice(), light::LIGHT_ICO);

    // 已有文件内容不一致时重新写出内嵌内容。
    std::fs::write(&path, b"stale").unwrap();
    let rewritten = ensure_light_ico(&dir.path).unwrap();
    assert_eq!(rewritten, path);
    assert_eq!(std::fs::read(&path).unwrap().as_slice(), light::LIGHT_ICO);

    let runtime = AppIconRuntime::new(dir.path.clone(), AppIconMode::Light, None);
    let window = runtime.window_icon().unwrap();
    assert_eq!((window.width, window.height), (256, 256));
    assert_eq!(window.rgba.len(), 256 * 256 * 4);

    // 目录里不残留临时文件。
    let leftovers: Vec<String> = std::fs::read_dir(app_icon_dir(&dir.path))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
        .filter(|name| name.ends_with(".tmp"))
        .collect();
    assert!(leftovers.is_empty(), "unexpected temp files: {leftovers:?}");
}
