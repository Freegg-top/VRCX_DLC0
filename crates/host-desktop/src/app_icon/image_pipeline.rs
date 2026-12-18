use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use image::codecs::ico::{IcoEncoder, IcoFrame};
use image::codecs::png::PngEncoder;
use image::imageops::FilterType;
use image::{ExtendedColorType, ImageEncoder};

use super::{app_icon_dir, custom_ico_path, custom_window_png_path, AppIconError, DecodedIcon};

/// 自定义图标写出的尺寸集合（`.ico` 多帧 + 256 的窗口/托盘 PNG）。
pub const CUSTOM_ICON_SIZES: [u32; 7] = [16, 24, 32, 48, 64, 128, 256];
pub const MIN_CUSTOM_ICON_SIZE: u32 = 64;
/// 允许的最大边长：先只读图片头部的尺寸，超过就拒绝，避免超大图解码时占满内存
/// （4096×4096 的 RGBA 约 64 MB，裁剪副本再占一份）。
pub const MAX_CUSTOM_ICON_SIZE: u32 = 4096;
/// 源文件大小上限：读取之前先看文件大小。
pub const MAX_CUSTOM_ICON_FILE_BYTES: u64 = 32 * 1024 * 1024;
pub const SUPPORTED_ICON_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "ico", "webp", "bmp"];
pub const PREVIEW_MAX_SIDE: u32 = 128;

static NEXT_ATOMIC_WRITE_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CustomIconAssets {
    pub ico_bytes: Vec<u8>,
    pub window_png_bytes: Vec<u8>,
    pub preview_data_url: String,
}

/// 校验用户选择/传入的源图片路径（扩展名与文件存在性）。
pub fn validate_custom_icon_source(path: &Path) -> Result<(), AppIconError> {
    if !path.is_file() {
        return Err(AppIconError::InvalidImage);
    }
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .ok_or(AppIconError::InvalidImage)?;
    if !SUPPORTED_ICON_EXTENSIONS
        .iter()
        .any(|allowed| extension.eq_ignore_ascii_case(allowed))
    {
        return Err(AppIconError::InvalidImage);
    }
    Ok(())
}

/// 纯图片管线：解码 → 居中最大正方形裁剪 → 7 档缩放 → 多尺寸 ICO + 256 PNG + 128 预览。
pub fn build_custom_icon_from_bytes(bytes: &[u8]) -> Result<CustomIconAssets, AppIconError> {
    if bytes.is_empty() {
        return Err(AppIconError::InvalidImage);
    }
    let (width, height) = read_image_dimensions(bytes)?;
    if width < MIN_CUSTOM_ICON_SIZE || height < MIN_CUSTOM_ICON_SIZE {
        return Err(AppIconError::InvalidImage);
    }
    if width > MAX_CUSTOM_ICON_SIZE || height > MAX_CUSTOM_ICON_SIZE {
        return Err(AppIconError::InvalidImage);
    }
    let decoded = image::load_from_memory(bytes).map_err(|_| AppIconError::InvalidImage)?;
    let side = width.min(height);
    let crop_x = (width - side) / 2;
    let crop_y = (height - side) / 2;
    let square = decoded.crop_imm(crop_x, crop_y, side, side).to_rgba8();

    let mut encoded_frames = Vec::with_capacity(CUSTOM_ICON_SIZES.len());
    for size in CUSTOM_ICON_SIZES {
        let resized = if side == size {
            square.clone()
        } else {
            image::imageops::resize(&square, size, size, FilterType::Lanczos3)
        };
        let png = encode_png(resized.as_raw(), size, size)?;
        encoded_frames.push((size, png));
    }

    let ico_frames = encoded_frames
        .iter()
        .map(|(size, png)| {
            IcoFrame::with_encoded(png.as_slice(), *size, *size, ExtendedColorType::Rgba8)
                .map_err(|_| AppIconError::InvalidImage)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut ico_bytes = Vec::new();
    IcoEncoder::new(&mut ico_bytes)
        .encode_images(&ico_frames)
        .map_err(|_| AppIconError::InvalidImage)?;

    let window_png_bytes = encoded_frames
        .iter()
        .find(|(size, _)| *size == 256)
        .map(|(_, png)| png.clone())
        .ok_or(AppIconError::InvalidImage)?;
    let preview_png = encoded_frames
        .iter()
        .find(|(size, _)| *size == PREVIEW_MAX_SIDE)
        .map(|(_, png)| png)
        .ok_or(AppIconError::InvalidImage)?;
    let preview_data_url = format!("data:image/png;base64,{}", B64.encode(preview_png));

    Ok(CustomIconAssets {
        ico_bytes,
        window_png_bytes,
        preview_data_url,
    })
}

/// 只读图片头部的宽高（不解码像素），用来在解码前做尺寸校验。
fn read_image_dimensions(bytes: &[u8]) -> Result<(u32, u32), AppIconError> {
    image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| AppIconError::InvalidImage)?
        .into_dimensions()
        .map_err(|_| AppIconError::InvalidImage)
}

/// 读取源图片、生成自定义图标并写入 `<app_data>/app-icon/`。
pub fn generate_custom_icon(
    source_path: &Path,
    app_data_dir: &Path,
) -> Result<CustomIconAssets, AppIconError> {
    generate_custom_icon_with_file_limit(source_path, app_data_dir, MAX_CUSTOM_ICON_FILE_BYTES)
}

fn generate_custom_icon_with_file_limit(
    source_path: &Path,
    app_data_dir: &Path,
    max_file_bytes: u64,
) -> Result<CustomIconAssets, AppIconError> {
    validate_custom_icon_source(source_path)?;
    if fs::metadata(source_path).map_err(AppIconError::Io)?.len() > max_file_bytes {
        return Err(AppIconError::InvalidImage);
    }
    let bytes = fs::read(source_path).map_err(|_| AppIconError::InvalidImage)?;
    let assets = build_custom_icon_from_bytes(&bytes)?;
    let ico_path = custom_ico_path(app_data_dir);
    let window_path = custom_window_png_path(app_data_dir);
    // 两个文件都先写成临时文件，再依次替换，尽量避免只换了一半。
    let staged_ico = stage_bytes(&ico_path, &assets.ico_bytes)?;
    let staged_window = match stage_bytes(&window_path, &assets.window_png_bytes) {
        Ok(staged) => staged,
        Err(error) => {
            let _ = fs::remove_file(&staged_ico);
            return Err(error);
        }
    };
    if let Err(error) = commit_staged(staged_ico, &ico_path) {
        let _ = fs::remove_file(&staged_window);
        return Err(error);
    }
    commit_staged(staged_window, &window_path)?;
    Ok(assets)
}

#[cfg(test)]
pub(crate) fn generate_custom_icon_for_test(
    source_path: &Path,
    app_data_dir: &Path,
    max_file_bytes: u64,
) -> Result<CustomIconAssets, AppIconError> {
    generate_custom_icon_with_file_limit(source_path, app_data_dir, max_file_bytes)
}

pub(crate) fn decode_png_bytes(bytes: &[u8]) -> Result<DecodedIcon, AppIconError> {
    let decoded = image::load_from_memory_with_format(bytes, image::ImageFormat::Png)
        .map_err(|_| AppIconError::InvalidImage)?;
    let rgba = decoded.into_rgba8();
    Ok(DecodedIcon {
        width: rgba.width(),
        height: rgba.height(),
        rgba: rgba.into_raw(),
    })
}

pub(crate) fn decode_png_file(path: &Path) -> Result<DecodedIcon, AppIconError> {
    let bytes = fs::read(path)?;
    decode_png_bytes(&bytes)
}

/// 把 RGBA 数据缩到最长边 128 后编码成 PNG data URL（预览用）。
pub fn preview_data_url_from_rgba(rgba: &[u8], width: u32, height: u32) -> Option<String> {
    let image = image::RgbaImage::from_raw(width, height, rgba.to_vec())?;
    let max_side = width.max(height);
    let (out_width, out_height) = if max_side > PREVIEW_MAX_SIDE {
        let scale = PREVIEW_MAX_SIDE as f64 / max_side as f64;
        (
            ((width as f64 * scale).round() as u32).max(1),
            ((height as f64 * scale).round() as u32).max(1),
        )
    } else {
        (width, height)
    };
    let resized = if (out_width, out_height) != (width, height) {
        image::imageops::resize(&image, out_width, out_height, FilterType::Lanczos3)
    } else {
        image
    };
    let png = encode_png(resized.as_raw(), out_width, out_height).ok()?;
    Some(format!("data:image/png;base64,{}", B64.encode(png)))
}

/// 透明模式需要把内嵌的 `icon.ico` 落盘给快捷方式引用。
pub(crate) fn write_transparent_ico(app_data_dir: &Path) -> Result<PathBuf, AppIconError> {
    let path = app_icon_dir(app_data_dir).join(super::TRANSPARENT_ICO_FILE_NAME);
    let needs_write = match fs::read(&path) {
        Ok(existing) => existing != super::transparent::TRANSPARENT_ICO,
        Err(_) => true,
    };
    if needs_write {
        write_bytes_atomically(&path, super::transparent::TRANSPARENT_ICO)?;
    }
    Ok(path)
}

/// 浅色模式需要把内嵌的 `icon.ico` 落盘给快捷方式引用。
pub(crate) fn write_light_ico(app_data_dir: &Path) -> Result<PathBuf, AppIconError> {
    let path = app_icon_dir(app_data_dir).join(super::LIGHT_ICO_FILE_NAME);
    let needs_write = match fs::read(&path) {
        Ok(existing) => existing != super::light::LIGHT_ICO,
        Err(_) => true,
    };
    if needs_write {
        write_bytes_atomically(&path, super::light::LIGHT_ICO)?;
    }
    Ok(path)
}

fn encode_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, AppIconError> {
    let mut png = Vec::new();
    PngEncoder::new(&mut png)
        .write_image(rgba, width, height, ExtendedColorType::Rgba8)
        .map_err(|_| AppIconError::InvalidImage)?;
    Ok(png)
}

pub(crate) fn write_bytes_atomically(path: &Path, bytes: &[u8]) -> Result<(), AppIconError> {
    let staged = stage_bytes(path, bytes)?;
    commit_staged(staged, path)
}

/// 把内容写进同目录下的临时文件（不改动目标文件）。
fn stage_bytes(path: &Path, bytes: &[u8]) -> Result<PathBuf, AppIconError> {
    let parent = path.parent().ok_or_else(|| {
        AppIconError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "icon path has no parent directory",
        ))
    })?;
    fs::create_dir_all(parent)?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("icon");
    let write_id = NEXT_ATOMIC_WRITE_ID.fetch_add(1, Ordering::Relaxed);
    let temporary_path = parent.join(format!(
        ".{file_name}.vrcx-0-{}-{write_id}.tmp",
        std::process::id()
    ));
    let result = (|| -> Result<(), AppIconError> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(&temporary_path);
        return Err(error);
    }
    Ok(temporary_path)
}

/// 用临时文件替换目标文件；失败时清掉临时文件。
fn commit_staged(temporary_path: PathBuf, path: &Path) -> Result<(), AppIconError> {
    match vrcx_0_platform::path_utils::replace_file_atomically(&temporary_path, path) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = fs::remove_file(&temporary_path);
            Err(AppIconError::Io(error))
        }
    }
}
