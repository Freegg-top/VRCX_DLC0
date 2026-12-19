#[cfg(target_os = "windows")]
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE};
#[cfg(target_os = "windows")]
use windows_sys::Win32::System::DataExchange::COPYDATASTRUCT;
#[cfg(target_os = "windows")]
use windows_sys::Win32::System::Threading::{CreateMutexW, ReleaseMutex};
#[cfg(target_os = "windows")]
use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, SendMessageW, WM_COPYDATA};

#[cfg(target_os = "windows")]
use std::time::Duration;
#[cfg(target_os = "windows")]
use vrcx_0_runtime_host_desktop::single_instance::{acquire_or_notify_with_retry, AcquireAttempt};

#[cfg(target_os = "windows")]
const SINGLE_INSTANCE_MUTEX_NAME: &str = r"Local\VRCX-0.App.SingleInstanceGuard";
#[cfg(target_os = "windows")]
const SINGLE_INSTANCE_HANDOFF_RETRIES: usize = 15;
#[cfg(target_os = "windows")]
const SINGLE_INSTANCE_HANDOFF_INTERVAL: Duration = Duration::from_millis(200);

// Mirrors tauri-plugin-single-instance 2.x Windows transport so the early guard
// can still wake the already-running app before Tauri finishes initializing.
// The plugin names its message window `<bundle identifier>-sic` / `-siw`, so the
// names must follow tauri.conf.json's identifier. Hardcoding the pre-rename one
// (`com.vrcx-0.app`) made a second launch exit without handing its arguments to
// the running app, which silently dropped every deep link (collection import
// from the website, relay links) while the app was already open.
#[cfg(target_os = "windows")]
const WMCOPYDATA_SINGLE_INSTANCE_DATA: usize = 1542;

pub(crate) struct SingleInstanceGuard {
    #[cfg(target_os = "windows")]
    handle: HANDLE,
}

#[cfg(target_os = "windows")]
impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.handle);
            CloseHandle(self.handle);
        }
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn try_acquire_or_notify_existing() -> Option<SingleInstanceGuard> {
    let mutex_name = encode_wide(SINGLE_INSTANCE_MUTEX_NAME);
    acquire_or_notify_with_retry(
        SINGLE_INSTANCE_HANDOFF_RETRIES,
        || try_acquire_windows_mutex(&mutex_name),
        notify_tauri_single_instance_window,
        || std::thread::sleep(SINGLE_INSTANCE_HANDOFF_INTERVAL),
    )
}

#[cfg(target_os = "windows")]
fn try_acquire_windows_mutex(mutex_name: &[u16]) -> AcquireAttempt<SingleInstanceGuard> {
    let handle = unsafe { CreateMutexW(std::ptr::null(), true.into(), mutex_name.as_ptr()) };
    if handle.is_null() {
        return AcquireAttempt::Failed;
    }

    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        unsafe {
            CloseHandle(handle);
        }
        return AcquireAttempt::Contended;
    }

    AcquireAttempt::Acquired(SingleInstanceGuard { handle })
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn try_acquire_or_notify_existing() -> Option<SingleInstanceGuard> {
    Some(SingleInstanceGuard {})
}

#[cfg(target_os = "windows")]
fn notify_tauri_single_instance_window() -> bool {
    let Some(hwnd) = find_tauri_single_instance_window() else {
        return false;
    };

    let cwd = std::env::current_dir().unwrap_or_default();
    let cwd = cwd.to_str().unwrap_or_default();
    let args = std::env::args().collect::<Vec<String>>().join("|");
    let data = format!("{cwd}|{args}\0");
    let bytes = data.as_bytes();
    let copy_data = COPYDATASTRUCT {
        dwData: WMCOPYDATA_SINGLE_INSTANCE_DATA,
        cbData: bytes.len() as _,
        lpData: bytes.as_ptr() as _,
    };
    unsafe {
        SendMessageW(hwnd, WM_COPYDATA, 0, &copy_data as *const _ as _);
    }
    true
}

/// `(class_name, window_name)` 候选：先按当前 identifier 找，再按改名前的兜底。
#[cfg(target_os = "windows")]
fn single_instance_window_names() -> Vec<(Vec<u16>, Vec<u16>)> {
    [
        vrcx_0_platform::app_paths::tauri_identifier(),
        vrcx_0_platform::app_paths::legacy_tauri_identifier(),
    ]
    .into_iter()
    .map(|id| {
        (
            encode_wide(&format!("{id}-sic")),
            encode_wide(&format!("{id}-siw")),
        )
    })
    .collect()
}

#[cfg(target_os = "windows")]
fn find_tauri_single_instance_window() -> Option<windows_sys::Win32::Foundation::HWND> {
    for (class_name, window_name) in single_instance_window_names() {
        let hwnd = unsafe { FindWindowW(class_name.as_ptr(), window_name.as_ptr()) };
        if !hwnd.is_null() {
            return Some(hwnd);
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn encode_wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::single_instance_window_names;

    fn wide_to_string(value: &[u16]) -> String {
        String::from_utf16_lossy(value)
            .trim_end_matches('\0')
            .to_string()
    }

    // 改 identifier 时如果忘了同步这里的窗口名，第二次启动会静默丢掉所有链接参数。
    #[test]
    fn first_window_name_candidate_follows_tauri_conf_identifier() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json must parse");
        let identifier = config["identifier"].as_str().expect("identifier");

        let names = single_instance_window_names();
        assert_eq!(wide_to_string(&names[0].0), format!("{identifier}-sic"));
        assert_eq!(wide_to_string(&names[0].1), format!("{identifier}-siw"));
    }

    #[test]
    fn legacy_identifier_is_only_a_fallback() {
        let names = single_instance_window_names();
        assert_eq!(
            wide_to_string(&names[1].0),
            format!(
                "{}-sic",
                vrcx_0_platform::app_paths::legacy_tauri_identifier()
            )
        );
        assert_ne!(names[0].0, names[1].0);
    }
}
