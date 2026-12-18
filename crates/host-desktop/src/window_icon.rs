#[cfg(target_os = "windows")]
use std::sync::{Mutex, OnceLock};

#[cfg(target_os = "windows")]
const APPLICATION_ICON_RESOURCE_ID: u16 = 32512;

#[cfg(target_os = "windows")]
static APPLIED_ICON_HANDLES: OnceLock<Mutex<Vec<isize>>> = OnceLock::new();

/// 用 exe 内嵌的应用图标资源（默认图标）设置窗口大小图标。
#[cfg(target_os = "windows")]
pub fn apply_window_icon(window_handle: isize) -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
    use windows::Win32::UI::WindowsAndMessaging::{
        LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_SHARED, SM_CXICON,
        SM_CXSMICON, SM_CYICON, SM_CYSMICON, WM_SETICON,
    };

    if window_handle == 0 {
        return false;
    }

    let window = HWND(window_handle as *mut core::ffi::c_void);
    let dpi = match unsafe { GetDpiForWindow(window) } {
        0 => 96,
        dpi => dpi,
    };
    let module: HINSTANCE = match unsafe { GetModuleHandleW(PCWSTR::null()) } {
        Ok(module) => module.into(),
        Err(error) => {
            tracing::warn!(%error, "Failed to locate the application module for its window icon");
            return false;
        }
    };
    let resource = PCWSTR(APPLICATION_ICON_RESOURCE_ID as usize as *const u16);

    let mut applied = true;
    for (icon_type, width_metric, height_metric) in [
        (ICON_SMALL, SM_CXSMICON, SM_CYSMICON),
        (ICON_BIG, SM_CXICON, SM_CYICON),
    ] {
        let width = unsafe { GetSystemMetricsForDpi(width_metric, dpi) };
        let height = unsafe { GetSystemMetricsForDpi(height_metric, dpi) };
        match unsafe { LoadImageW(Some(module), resource, IMAGE_ICON, width, height, LR_SHARED) } {
            Ok(icon) => unsafe {
                SendMessageW(
                    window,
                    WM_SETICON,
                    Some(WPARAM(icon_type as usize)),
                    Some(LPARAM(icon.0 as isize)),
                );
            },
            Err(error) => {
                applied = false;
                tracing::warn!(%error, icon_type, "Failed to load the embedded window icon");
            }
        }
    }
    // 换成共享的默认图标之后，之前为自定义图标创建的句柄已经没有窗口在用，释放掉。
    release_created_icon_handles();
    applied
}

/// 释放并清空之前由 `apply_window_icon_image` 创建、缓存的图标句柄。
#[cfg(target_os = "windows")]
fn release_created_icon_handles() {
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};

    let Some(handles) = APPLIED_ICON_HANDLES.get() else {
        return;
    };
    let previous = {
        let mut handles = handles
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        std::mem::take(&mut *handles)
    };
    for handle in previous {
        unsafe {
            let _ = DestroyIcon(HICON(handle as *mut core::ffi::c_void));
        }
    }
}
/// 用任意 RGBA 位图按当前 DPI 生成大小图标并同时设置 `ICON_SMALL` / `ICON_BIG`。
///
/// Tauri 的 `Window::set_icon` 在 Windows 上只发 `ICON_SMALL`（标题栏），任务栏
/// 按钮读的是 `ICON_BIG`；这里补上两者，确保窗口/任务栏图标同步切换。
#[cfg(target_os = "windows")]
pub fn apply_window_icon_image(window_handle: isize, width: u32, height: u32, rgba: &[u8]) -> bool {
    use image::imageops::FilterType;
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
    use windows::Win32::UI::WindowsAndMessaging::{
        DestroyIcon, SendMessageW, HICON, ICON_BIG, ICON_SMALL, SM_CXICON, SM_CXSMICON, SM_CYICON,
        SM_CYSMICON, WM_SETICON,
    };

    if window_handle == 0 || width == 0 || height == 0 {
        return false;
    }
    if rgba.len()
        != (width as usize)
            .saturating_mul(height as usize)
            .saturating_mul(4)
    {
        tracing::warn!(
            width,
            height,
            bytes = rgba.len(),
            "Invalid RGBA data for window icon"
        );
        return false;
    }
    let Some(source) = image::RgbaImage::from_raw(width, height, rgba.to_vec()) else {
        return false;
    };

    let window = HWND(window_handle as *mut core::ffi::c_void);
    let dpi = match unsafe { GetDpiForWindow(window) } {
        0 => 96,
        dpi => dpi,
    };

    let mut created = Vec::with_capacity(2);
    for (icon_type, width_metric, height_metric) in [
        (ICON_SMALL, SM_CXSMICON, SM_CYSMICON),
        (ICON_BIG, SM_CXICON, SM_CYICON),
    ] {
        let target_width = unsafe { GetSystemMetricsForDpi(width_metric, dpi) }.max(1) as u32;
        let target_height = unsafe { GetSystemMetricsForDpi(height_metric, dpi) }.max(1) as u32;
        let resized = if (target_width, target_height) == (width, height) {
            source.clone()
        } else {
            image::imageops::resize(&source, target_width, target_height, FilterType::Lanczos3)
        };
        let Some(icon) = create_icon_from_rgba(resized.as_raw(), target_width, target_height)
        else {
            for (_, handle) in created {
                unsafe {
                    let _ = DestroyIcon(handle);
                }
            }
            return false;
        };
        created.push((icon_type, icon));
    }

    // 「发送 WM_SETICON → 替换缓存 → 销毁旧句柄」必须在同一把锁里完成：
    // 否则两个线程同时替换时，一方可能销毁另一方刚设到窗口上的图标。
    let handles = APPLIED_ICON_HANDLES.get_or_init(|| Mutex::new(Vec::new()));
    let mut cached = handles
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let mut new_handles = Vec::with_capacity(created.len());
    for (icon_type, icon) in created {
        unsafe {
            SendMessageW(
                window,
                WM_SETICON,
                Some(WPARAM(icon_type as usize)),
                Some(LPARAM(icon.0 as isize)),
            );
        }
        new_handles.push(icon.0 as isize);
    }

    let previous = std::mem::replace(&mut *cached, new_handles);
    drop(cached);
    for handle in previous {
        unsafe {
            let result = DestroyIcon(HICON(handle as *mut core::ffi::c_void));
            if let Err(error) = result {
                tracing::debug!(%error, "Failed to destroy a replaced window icon handle");
            }
        }
    }
    true
}

#[cfg(target_os = "windows")]
fn create_icon_from_rgba(
    rgba: &[u8],
    width: u32,
    height: u32,
) -> Option<windows::Win32::UI::WindowsAndMessaging::HICON> {
    use windows::Win32::UI::WindowsAndMessaging::CreateIcon;

    let mut pixels = rgba.to_vec();
    let mut and_mask = Vec::with_capacity((width * height) as usize);
    for pixel in pixels.chunks_exact_mut(4) {
        let alpha = pixel[3];
        pixel.swap(0, 2);
        and_mask.push(alpha.wrapping_sub(u8::MAX));
    }
    match unsafe {
        CreateIcon(
            None,
            width as i32,
            height as i32,
            1,
            32,
            and_mask.as_ptr(),
            pixels.as_ptr(),
        )
    } {
        Ok(icon) => Some(icon),
        Err(error) => {
            tracing::warn!(%error, width, height, "Failed to create a window icon from RGBA data");
            None
        }
    }
}
