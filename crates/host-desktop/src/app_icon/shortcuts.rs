use std::path::Path;

use super::AppIconMode;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ShortcutApplyResult {
    /// 本次成功把图标指向目标（或本来就是目标图标）的快捷方式数量。
    pub updated: u32,
    /// 是否有目标快捷方式更新失败，或目录遍历失败。
    pub failed: bool,
}

#[cfg(windows)]
mod windows_impl {
    use std::collections::BTreeSet;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};

    use windows::core::{Interface, PCWSTR};
    use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ,
    };
    use windows::Win32::UI::Shell::{
        FOLDERID_CommonPrograms, FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_PublicDesktop,
        IShellLinkW, SHChangeNotify, SHGetKnownFolderPath, ShellLink, KF_FLAG_DEFAULT,
        SHCNE_ASSOCCHANGED, SHCNF_FLUSH, SHCNF_IDLIST,
    };

    use super::{AppIconMode, ShortcutApplyResult};
    use crate::app_icon::{
        custom_ico_path,
        image_pipeline::{write_light_ico, write_transparent_ico},
    };

    const PATH_BUFFER_LEN: usize = 32768;

    struct ComApartment {
        uninitialize: bool,
    }

    impl ComApartment {
        fn initialize() -> Result<Self, windows::core::Error> {
            let status = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            if status.is_ok() {
                Ok(Self { uninitialize: true })
            } else if status == RPC_E_CHANGED_MODE {
                Ok(Self {
                    uninitialize: false,
                })
            } else {
                Err(status.into())
            }
        }
    }

    impl Drop for ComApartment {
        fn drop(&mut self) {
            if self.uninitialize {
                unsafe { CoUninitialize() };
            }
        }
    }

    enum ShortcutUpdateOutcome {
        Updated,
        Skipped,
    }

    fn path_to_wide(path: &Path) -> Vec<u16> {
        path.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn wide_to_string(buffer: &[u16]) -> String {
        let len = buffer
            .iter()
            .position(|unit| *unit == 0)
            .unwrap_or(buffer.len());
        String::from_utf16_lossy(&buffer[..len])
    }

    fn normalize_path_text(path: &Path) -> String {
        path.to_string_lossy()
            .replace('/', "\\")
            .trim()
            .trim_matches('"')
            .to_lowercase()
    }

    fn paths_match_case_insensitive(left: &Path, right: &Path) -> bool {
        if normalize_path_text(left) == normalize_path_text(right) {
            return true;
        }
        match (left.canonicalize(), right.canonicalize()) {
            (Ok(left), Ok(right)) => {
                left.to_string_lossy().to_lowercase() == right.to_string_lossy().to_lowercase()
            }
            _ => false,
        }
    }

    /// 读取快捷方式失败的原因是不是「文件被占用 / 没有权限」
    /// （E_ACCESSDENIED 0x80070005、ERROR_SHARING_VIOLATION 0x80070020、
    /// STG_E_SHAREVIOLATION 0x80030020）。这些情况要报告为失败，而不是跳过。
    fn is_blocked_shortcut_error(error: &windows::core::Error) -> bool {
        matches!(
            error.code().0 as u32,
            0x8007_0005 | 0x8007_0020 | 0x8003_0020
        )
    }

    fn icon_location_matches(current: &str, expected: &Path) -> bool {
        let normalize = |value: &str| {
            value
                .replace('/', "\\")
                .trim()
                .trim_matches('"')
                .to_lowercase()
        };
        normalize(current) == normalize(&expected.to_string_lossy())
    }

    fn known_folder_path(id: &windows::core::GUID) -> Option<PathBuf> {
        let path = match unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) } {
            Ok(path) => path,
            Err(error) => {
                tracing::warn!(%error, "failed to resolve a known folder for shortcut icons");
                return None;
            }
        };
        let converted = unsafe { path.to_string() }.ok().map(PathBuf::from);
        unsafe { CoTaskMemFree(Some(path.0 as *const core::ffi::c_void)) };
        converted.filter(|path| !path.as_os_str().is_empty())
    }

    fn default_shortcut_roots() -> Vec<PathBuf> {
        [
            &FOLDERID_Desktop,
            &FOLDERID_PublicDesktop,
            &FOLDERID_Programs,
            &FOLDERID_CommonPrograms,
        ]
        .into_iter()
        .filter_map(known_folder_path)
        .collect()
    }

    fn collect_shortcuts_in_dir(
        directory: &Path,
        depth: u8,
        paths: &mut BTreeSet<PathBuf>,
        failed: &mut bool,
    ) {
        let entries = match std::fs::read_dir(directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return,
            Err(error) => {
                tracing::warn!(
                    path = %directory.display(),
                    error = %error,
                    "failed to read a shortcut directory"
                );
                *failed = true;
                return;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    tracing::warn!(error = %error, "failed to read a shortcut directory entry");
                    *failed = true;
                    continue;
                }
            };
            let path = entry.path();
            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(error) => {
                    tracing::debug!(path = %path.display(), error = %error, "failed to inspect shortcut entry");
                    continue;
                }
            };
            if file_type.is_file() {
                let is_lnk = path
                    .extension()
                    .and_then(OsStr::to_str)
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("lnk"));
                if is_lnk {
                    paths.insert(path);
                }
            } else if file_type.is_dir() && depth == 0 {
                collect_shortcuts_in_dir(&path, 1, paths, failed);
            }
        }
    }

    fn collect_shortcut_paths(roots: &[PathBuf]) -> (BTreeSet<PathBuf>, bool) {
        let mut paths = BTreeSet::new();
        let mut failed = false;
        for root in roots {
            collect_shortcuts_in_dir(root, 0, &mut paths, &mut failed);
        }
        (paths, failed)
    }

    fn update_shortcut_icon(
        shortcut_path: &Path,
        target_executable: &Path,
        icon_path: &Path,
    ) -> Result<ShortcutUpdateOutcome, windows::core::Error> {
        let link: IShellLinkW =
            unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }?;
        let persist: IPersistFile = link.cast()?;
        let shortcut_wide = path_to_wide(shortcut_path);

        if let Err(error) = unsafe { persist.Load(PCWSTR(shortcut_wide.as_ptr()), STGM_READ) } {
            if is_blocked_shortcut_error(&error) {
                // 文件被别的进程占用 / 没有读取权限：不能当成「不是本程序的快捷方式」
                // 悄悄跳过，要如实报告为失败，让界面给出提示。
                return Err(error);
            }
            // 损坏的、无法识别的第三方快捷方式：跳过，不影响其它快捷方式。
            tracing::debug!(
                path = %shortcut_path.display(),
                error = %error,
                "skipping unreadable shortcut"
            );
            return Ok(ShortcutUpdateOutcome::Skipped);
        }

        let mut target_buffer = vec![0u16; PATH_BUFFER_LEN];
        if let Err(error) = unsafe { link.GetPath(&mut target_buffer, std::ptr::null_mut(), 0) } {
            if is_blocked_shortcut_error(&error) {
                return Err(error);
            }
            tracing::debug!(
                path = %shortcut_path.display(),
                error = %error,
                "skipping shortcut whose target could not be read"
            );
            return Ok(ShortcutUpdateOutcome::Skipped);
        }
        let shortcut_target = PathBuf::from(wide_to_string(&target_buffer));
        if !paths_match_case_insensitive(&shortcut_target, target_executable) {
            return Ok(ShortcutUpdateOutcome::Skipped);
        }

        let mut icon_buffer = vec![0u16; PATH_BUFFER_LEN];
        let mut icon_index = 0i32;
        let icon_read = unsafe { link.GetIconLocation(&mut icon_buffer, &mut icon_index) };
        let already_matches = icon_read.is_ok()
            && icon_index == 0
            && icon_location_matches(&wide_to_string(&icon_buffer), icon_path);
        if already_matches {
            return Ok(ShortcutUpdateOutcome::Updated);
        }

        let icon_wide = path_to_wide(icon_path);
        unsafe { link.SetIconLocation(PCWSTR(icon_wide.as_ptr()), 0)? };
        unsafe { persist.Save(PCWSTR(shortcut_wide.as_ptr()), true)? };
        Ok(ShortcutUpdateOutcome::Updated)
    }

    fn broadcast_shortcut_icon_change() {
        // 资源管理器只在收到这个广播后可靠地刷新桌面/开始菜单快捷方式图标缓存。
        unsafe {
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST | SHCNF_FLUSH, None, None);
        }
    }

    fn apply_shortcut_icons_in_roots(
        target_executable: &Path,
        icon_path: &Path,
        roots: &[PathBuf],
    ) -> ShortcutApplyResult {
        let _com = match ComApartment::initialize() {
            Ok(apartment) => apartment,
            Err(error) => {
                tracing::warn!(%error, "failed to initialize COM for shortcut icon updates");
                return ShortcutApplyResult {
                    updated: 0,
                    failed: true,
                };
            }
        };
        let (shortcuts, mut failed) = collect_shortcut_paths(roots);
        let mut updated = 0u32;
        for shortcut in shortcuts {
            match update_shortcut_icon(&shortcut, target_executable, icon_path) {
                Ok(ShortcutUpdateOutcome::Updated) => updated = updated.saturating_add(1),
                Ok(ShortcutUpdateOutcome::Skipped) => {}
                Err(error) => {
                    failed = true;
                    tracing::warn!(
                        path = %shortcut.display(),
                        error = %error,
                        "failed to update shortcut icon"
                    );
                }
            }
        }
        ShortcutApplyResult { updated, failed }
    }

    /// 按模式解析快捷方式应使用的图标文件；透明 / 浅色模式会先把内嵌 `.ico` 落盘。
    pub(super) fn shortcut_icon_path_for_mode(
        mode: AppIconMode,
        target_executable: &Path,
        app_data_dir: &Path,
    ) -> Option<PathBuf> {
        match mode {
            AppIconMode::Default => Some(target_executable.to_path_buf()),
            AppIconMode::Transparent => match write_transparent_ico(app_data_dir) {
                Ok(path) => Some(path),
                Err(error) => {
                    tracing::warn!(
                        error = %error,
                        "failed to prepare the transparent shortcut icon"
                    );
                    None
                }
            },
            AppIconMode::Light => match write_light_ico(app_data_dir) {
                Ok(path) => Some(path),
                Err(error) => {
                    tracing::warn!(
                        error = %error,
                        "failed to prepare the light shortcut icon"
                    );
                    None
                }
            },
            AppIconMode::Custom => {
                let path = custom_ico_path(app_data_dir);
                if !path.is_file() {
                    tracing::warn!(
                        path = %path.display(),
                        "custom shortcut icon is missing"
                    );
                    return None;
                }
                Some(path)
            }
        }
    }

    pub(super) fn apply_shortcut_icons_for_mode(
        mode: AppIconMode,
        target_executable: &Path,
        app_data_dir: &Path,
    ) -> ShortcutApplyResult {
        let Some(icon_path) = shortcut_icon_path_for_mode(mode, target_executable, app_data_dir)
        else {
            return ShortcutApplyResult {
                updated: 0,
                failed: true,
            };
        };
        let roots = default_shortcut_roots();
        let result = apply_shortcut_icons_in_roots(target_executable, &icon_path, &roots);
        broadcast_shortcut_icon_change();
        result
    }

    #[cfg(test)]
    pub(super) fn apply_shortcut_icons_in_roots_for_test(
        target_executable: &Path,
        icon_path: &Path,
        roots: &[PathBuf],
    ) -> ShortcutApplyResult {
        apply_shortcut_icons_in_roots(target_executable, icon_path, roots)
    }

    #[cfg(test)]
    pub(super) fn create_shortcut_for_test(
        shortcut_path: &Path,
        target: &Path,
        icon_path: &Path,
    ) -> Result<(), windows::core::Error> {
        let _com = ComApartment::initialize()?;
        let link: IShellLinkW =
            unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }?;
        let persist: IPersistFile = link.cast()?;
        let target_wide = path_to_wide(target);
        let icon_wide = path_to_wide(icon_path);
        let shortcut_wide = path_to_wide(shortcut_path);
        unsafe { link.SetPath(PCWSTR(target_wide.as_ptr()))? };
        unsafe { link.SetIconLocation(PCWSTR(icon_wide.as_ptr()), 0)? };
        unsafe { persist.Save(PCWSTR(shortcut_wide.as_ptr()), true)? };
        Ok(())
    }

    #[cfg(test)]
    pub(super) fn read_shortcut_for_test(
        shortcut_path: &Path,
    ) -> Result<(String, String, i32), windows::core::Error> {
        let _com = ComApartment::initialize()?;
        let link: IShellLinkW =
            unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }?;
        let persist: IPersistFile = link.cast()?;
        let shortcut_wide = path_to_wide(shortcut_path);
        unsafe { persist.Load(PCWSTR(shortcut_wide.as_ptr()), STGM_READ)? };
        let mut target_buffer = vec![0u16; PATH_BUFFER_LEN];
        unsafe { link.GetPath(&mut target_buffer, std::ptr::null_mut(), 0)? };
        let mut icon_buffer = vec![0u16; PATH_BUFFER_LEN];
        let mut icon_index = 0i32;
        unsafe { link.GetIconLocation(&mut icon_buffer, &mut icon_index)? };
        Ok((
            wide_to_string(&target_buffer),
            wide_to_string(&icon_buffer),
            icon_index,
        ))
    }
}

#[cfg(windows)]
pub fn apply_shortcut_icons(
    mode: AppIconMode,
    target_executable: &Path,
    app_data_dir: &Path,
) -> ShortcutApplyResult {
    windows_impl::apply_shortcut_icons_for_mode(mode, target_executable, app_data_dir)
}

#[cfg(not(windows))]
pub fn apply_shortcut_icons(
    _mode: AppIconMode,
    _target_executable: &Path,
    _app_data_dir: &Path,
) -> ShortcutApplyResult {
    ShortcutApplyResult::default()
}

#[cfg(all(test, windows))]
mod tests {
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::windows_impl::{
        apply_shortcut_icons_in_roots_for_test, create_shortcut_for_test, read_shortcut_for_test,
        shortcut_icon_path_for_mode,
    };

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

    fn path_eq(left: &str, right: &Path) -> bool {
        left.replace('/', "\\").to_lowercase()
            == right.to_string_lossy().replace('/', "\\").to_lowercase()
    }

    #[test]
    fn app_icon_shortcuts_update_only_matching_shortcuts_and_round_trip() {
        let dir = TestDir::new("app-icon-shortcuts");
        let desktop = dir.path.join("Desktop");
        let programs = desktop.join("Programs");
        let nested = programs.join("Nested");
        std::fs::create_dir_all(&nested).unwrap();

        let exe = dir.path.join("VRCX_DLC0.exe");
        let other_exe = dir.path.join("Other.exe");
        std::fs::write(&exe, b"exe").unwrap();
        std::fs::write(&other_exe, b"other").unwrap();
        let old_icon = dir.path.join("old.ico");
        let new_icon = dir.path.join("new.ico");
        std::fs::write(&old_icon, b"old").unwrap();
        std::fs::write(&new_icon, b"new").unwrap();

        let direct_shortcut = desktop.join("VRCX_DLC0.lnk");
        let sub_shortcut = programs.join("Sub.lnk");
        let other_shortcut = desktop.join("Other.lnk");
        let deep_shortcut = nested.join("Deep.lnk");
        create_shortcut_for_test(&direct_shortcut, &exe, &old_icon).unwrap();
        create_shortcut_for_test(&sub_shortcut, &exe, &old_icon).unwrap();
        create_shortcut_for_test(&other_shortcut, &other_exe, &old_icon).unwrap();
        create_shortcut_for_test(&deep_shortcut, &exe, &old_icon).unwrap();

        let result = apply_shortcut_icons_in_roots_for_test(&exe, &new_icon, &[desktop.clone()]);
        assert_eq!(result.updated, 2);
        assert!(!result.failed);

        for shortcut in [&direct_shortcut, &sub_shortcut] {
            let (target, icon, index) = read_shortcut_for_test(shortcut).unwrap();
            assert!(path_eq(&target, &exe), "target changed: {target}");
            assert!(
                path_eq(&icon, &new_icon),
                "unexpected shortcut icon: {icon}"
            );
            assert_eq!(index, 0);
        }
        let (other_target, other_icon, _) = read_shortcut_for_test(&other_shortcut).unwrap();
        assert!(path_eq(&other_target, &other_exe));
        assert!(path_eq(&other_icon, &old_icon));
        let (_, deep_icon, _) = read_shortcut_for_test(&deep_shortcut).unwrap();
        assert!(path_eq(&deep_icon, &old_icon));

        // 重复应用无副作用，仍匹配同一批快捷方式。
        let again = apply_shortcut_icons_in_roots_for_test(&exe, &new_icon, &[desktop]);
        assert_eq!(again.updated, 2);
        assert!(!again.failed);
        let (_, icon, _) = read_shortcut_for_test(&direct_shortcut).unwrap();
        assert!(path_eq(&icon, &new_icon));
    }

    #[test]
    fn app_icon_shortcuts_light_mode_points_to_app_data_light_ico() {
        use crate::app_icon::light::LIGHT_ICO;
        use crate::app_icon::{light_ico_path, AppIconMode};

        let dir = TestDir::new("app-icon-shortcuts-light");
        let exe = dir.path.join("VRCX_DLC0.exe");
        let app_data = dir.path.join("data");

        let icon_path = shortcut_icon_path_for_mode(AppIconMode::Light, &exe, &app_data).unwrap();
        assert_eq!(icon_path, app_data.join("app-icon").join("light.ico"));
        assert_eq!(icon_path, light_ico_path(&app_data));
        assert_eq!(std::fs::read(&icon_path).unwrap().as_slice(), LIGHT_ICO);

        // 默认模式仍指向可执行文件本身；自定义模式缺少文件时返回 None。
        assert_eq!(
            shortcut_icon_path_for_mode(AppIconMode::Default, &exe, &app_data),
            Some(exe.clone())
        );
        assert!(shortcut_icon_path_for_mode(AppIconMode::Custom, &exe, &app_data).is_none());
    }
}
