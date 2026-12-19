use std::ffi::{OsStr, OsString};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::error::Error;

const APP_DIR_NAME: &str = "VRCX_DLC0";
const DATA_DIR_POINTER_FILE: &str = "VRCX_DLC0.data-dir.json";
const DATA_DIR_ARG: &str = "--data-dir";
const PROFILE_DB_FILE: &str = "VRCX_DLC0.sqlite3";
const PROFILE_CONFIG_FILE: &str = "VRCX_DLC0.json";
const WRITE_PROBE_FILE: &str = ".vrcx-dlc0-write-test";

// 改名前的名字：只用于启动时的一次性迁移（见 `migrate_legacy_default_app_data_dir`
// 与 `migrate_legacy_profile_files`），迁移完成后不再读取。
const LEGACY_APP_DIR_NAME: &str = "VRCX-0";
const LEGACY_DATA_DIR_POINTER_FILE: &str = "VRCX-0.data-dir.json";
const LEGACY_PROFILE_DB_FILE: &str = "VRCX-0.sqlite3";
const LEGACY_PROFILE_CONFIG_FILE: &str = "VRCX-0.json";

// Tauri 按 bundle identifier 落两个目录（`%APPDATA%\<id>` 窗口状态、
// `%LOCALAPPDATA%\<id>` WebView 配置与本地数据），改 identifier 后要一起搬。
const TAURI_IDENTIFIER: &str = "com.vrcx-dlc0.app";
const LEGACY_TAURI_IDENTIFIER: &str = "com.vrcx-0.app";

/// 当前 Tauri bundle identifier（与 `tauri.conf.json` 的 `identifier` 一致）。
///
/// Tauri 初始化之前就要用到它的地方（例如单实例守卫按 `<identifier>-sic` 找
/// tauri-plugin-single-instance 的消息窗口）拿不到运行期配置，从这里取。
pub fn tauri_identifier() -> &'static str {
    TAURI_IDENTIFIER
}

/// 改名前的 Tauri bundle identifier，只用于兼容查找旧窗口名。
pub fn legacy_tauri_identifier() -> &'static str {
    LEGACY_TAURI_IDENTIFIER
}

#[derive(Clone)]
pub struct AppPaths {
    pub app_data: PathBuf,
    pub db_file: PathBuf,
    pub config_file: PathBuf,
    pub image_cache: PathBuf,
    pub screenshot_thumbs: PathBuf,
}

#[derive(Clone, Debug, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppDataDirResolution {
    pub current_dir: PathBuf,
    pub default_dir: PathBuf,
    pub persisted_dir: Option<PathBuf>,
    pub cli_dir: Option<PathBuf>,
    pub source: AppDataDirSource,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AppDataDirSource {
    Cli,
    Persisted,
    Default,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AppDataDirWarningKind {
    Empty,
    MissingProfileFiles,
}

#[derive(Clone, Debug, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppDataDirState {
    pub current_dir: String,
    pub default_dir: String,
    pub persisted_dir: Option<String>,
    pub cli_dir: Option<String>,
    pub source: AppDataDirSource,
    pub cli_override: bool,
}

#[derive(Clone, Debug, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppDataDirValidation {
    pub path: String,
    pub exists: bool,
    pub is_empty: bool,
    pub has_database: bool,
    pub has_config: bool,
    pub warning_kind: Option<AppDataDirWarningKind>,
    pub warning: Option<String>,
}

#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
struct AppDataDirPointer {
    data_dir: String,
}

impl AppPaths {
    pub fn resolve() -> Result<Self, Error> {
        Ok(Self::from_app_data(resolve_app_data_dir()?.current_dir))
    }

    pub fn from_app_data(app_data: PathBuf) -> Self {
        Self {
            db_file: app_data.join(PROFILE_DB_FILE),
            config_file: app_data.join(PROFILE_CONFIG_FILE),
            image_cache: app_data.join("ImageCache"),
            screenshot_thumbs: app_data.join("ScreenshotThumbs"),
            app_data,
        }
    }
}

pub fn default_app_data_dir() -> Result<PathBuf, Error> {
    Ok(dirs::config_dir()
        .ok_or_else(|| Error::Custom("cannot resolve AppData".into()))?
        .join(APP_DIR_NAME))
}

pub fn resolve_app_data_dir() -> Result<AppDataDirResolution, Error> {
    // 改名前的数据目录 / 文件名必须在这里先接上：解析与校验都按新名字找，
    // 不迁移的话旧库会被当成「没有 profile」而开成新档。
    migrate_legacy_default_app_data_dir();
    let resolution =
        resolve_app_data_dir_from_args(default_app_data_dir()?, std::env::args_os().skip(1))?;
    // 自定义数据目录（--data-dir 或指针文件）里的旧文件名同样要换。
    migrate_legacy_profile_files(&resolution.current_dir);
    Ok(resolution)
}

/// 宿主注入入口：以调用方给的 `base_dir` 为根解析数据目录。
///
/// 安卓等移动宿主上 `dirs::config_dir()` 不可用（返回 `None`），由壳把自己的数据目录
/// （Tauri 的 `app_data_dir()`）传进来。`base_dir` 直接作为默认数据目录，不再拼
/// `VRCX_DLC0` 子目录——壳给的已经是应用私有目录。
///
/// 与 [`resolve_app_data_dir`] 的唯一语义差异：**不做桌面旧目录迁移**
/// （`%APPDATA%\VRCX-0` → `VRCX_DLC0` 与旧 profile 文件名重命名）。注入的目录没有那段
/// 历史，迁移只会误改宿主给的位置。其余行为（目录创建 / 可写校验、指针文件、
/// `--data-dir` 覆盖）与桌面完全复用同一套实现。
pub fn resolve_app_data_dir_for_host(base_dir: PathBuf) -> Result<AppDataDirResolution, Error> {
    resolve_app_data_dir_for_host_from_args(base_dir, std::env::args_os().skip(1))
}

fn resolve_app_data_dir_for_host_from_args(
    base_dir: PathBuf,
    args: impl IntoIterator<Item = OsString>,
) -> Result<AppDataDirResolution, Error> {
    // 刻意不调用 migrate_legacy_default_app_data_dir / migrate_legacy_profile_files。
    resolve_app_data_dir_from_args(base_dir, args)
}

/// 一次性迁移：`%APPDATA%\VRCX-0` → `%APPDATA%\VRCX_DLC0`。
///
/// 只在「新目录不存在且旧目录存在」时整目录改名；两边都在时**都不动**（宁可让用户
/// 手工处理，也不覆盖任何一边）。任何失败只记日志，绝不删除数据。
pub fn migrate_legacy_default_app_data_dir() {
    let Some(config_dir) = dirs::config_dir() else {
        return;
    };
    let legacy_dir = config_dir.join(LEGACY_APP_DIR_NAME);
    let current_dir = config_dir.join(APP_DIR_NAME);
    if legacy_dir.is_dir() && !current_dir.exists() {
        match std::fs::rename(&legacy_dir, &current_dir) {
            Ok(()) => tracing::info!(
                from = %legacy_dir.display(),
                to = %current_dir.display(),
                "migrated the legacy data directory to the renamed location"
            ),
            Err(error) => tracing::warn!(
                error = %error,
                from = %legacy_dir.display(),
                to = %current_dir.display(),
                "failed to migrate the legacy data directory; leaving it untouched"
            ),
        }
    } else if legacy_dir.is_dir() && current_dir.is_dir() {
        tracing::warn!(
            legacy = %legacy_dir.display(),
            current = %current_dir.display(),
            "both the legacy and the renamed data directory exist; leaving both untouched"
        );
    }
    migrate_legacy_profile_files(&current_dir);
}

/// 把目录里的旧 profile 文件名换成新名（库 + WAL/SHM + 配置 + 指针文件）。
///
/// 库与它的 WAL/SHM 必须一起搬：任何一步失败就整体回滚，保证旧状态完整
/// （回滚后应用会按新名字开成新档，但旧数据一个字节都不少）。
pub fn migrate_legacy_profile_files(dir: &Path) {
    if !dir.is_dir() {
        return;
    }

    let mut renamed: Vec<(PathBuf, PathBuf)> = Vec::new();
    for suffix in ["", "-wal", "-shm"] {
        let from = dir.join(format!("{LEGACY_PROFILE_DB_FILE}{suffix}"));
        let to = dir.join(format!("{PROFILE_DB_FILE}{suffix}"));
        if !from.exists() || to.exists() {
            continue;
        }
        if let Err(error) = std::fs::rename(&from, &to) {
            tracing::error!(
                error = %error,
                from = %from.display(),
                to = %to.display(),
                "failed to migrate the legacy profile database; rolling back"
            );
            for (legacy, current) in renamed.iter().rev() {
                let _ = std::fs::rename(current, legacy);
            }
            return;
        }
        renamed.push((from, to));
    }

    for (legacy, current) in [
        (LEGACY_PROFILE_CONFIG_FILE, PROFILE_CONFIG_FILE),
        (LEGACY_DATA_DIR_POINTER_FILE, DATA_DIR_POINTER_FILE),
    ] {
        let from = dir.join(legacy);
        let to = dir.join(current);
        if !from.exists() || to.exists() {
            continue;
        }
        if let Err(error) = std::fs::rename(&from, &to) {
            tracing::warn!(
                error = %error,
                from = %from.display(),
                to = %to.display(),
                "failed to migrate a legacy profile file; leaving it untouched"
            );
        }
    }
}

/// 一次性迁移 Tauri identifier 目录：`com.vrcx-0.app` → `com.vrcx-dlc0.app`。
///
/// 必须在 Tauri 建窗口 / WebView 之前调用（此时没有进程占用这些目录）。同样只在
/// 「新目录不存在且旧目录存在」时整目录改名，两边都在时都不动；失败只记日志。
pub fn migrate_legacy_tauri_identifier_dirs() {
    for base in [dirs::config_dir(), dirs::data_local_dir()]
        .into_iter()
        .flatten()
    {
        let legacy_dir = base.join(LEGACY_TAURI_IDENTIFIER);
        let current_dir = base.join(TAURI_IDENTIFIER);
        if legacy_dir.is_dir() && !current_dir.exists() {
            match std::fs::rename(&legacy_dir, &current_dir) {
                Ok(()) => tracing::info!(
                    from = %legacy_dir.display(),
                    to = %current_dir.display(),
                    "migrated the legacy Tauri identifier directory"
                ),
                Err(error) => tracing::warn!(
                    error = %error,
                    from = %legacy_dir.display(),
                    to = %current_dir.display(),
                    "failed to migrate the legacy Tauri identifier directory; leaving it untouched"
                ),
            }
        } else if legacy_dir.is_dir() && current_dir.is_dir() {
            tracing::warn!(
                legacy = %legacy_dir.display(),
                current = %current_dir.display(),
                "both the legacy and the renamed Tauri identifier directory exist; leaving both untouched"
            );
        }
    }
}

fn resolve_app_data_dir_from_args(
    default_dir: PathBuf,
    args: impl IntoIterator<Item = OsString>,
) -> Result<AppDataDirResolution, Error> {
    let cli_dir = parse_data_dir_arg(args)?;
    if let Some(cli_dir) = cli_dir.clone() {
        let current_dir = validate_startup_app_data_dir(&cli_dir, true)?.resolved_path();
        let persisted_dir = read_persisted_app_data_dir_from_default(&default_dir)
            .ok()
            .flatten();
        return Ok(AppDataDirResolution {
            current_dir,
            default_dir,
            persisted_dir,
            cli_dir: Some(cli_dir),
            source: AppDataDirSource::Cli,
        });
    }

    let persisted_dir = match read_persisted_app_data_dir_from_default(&default_dir) {
        Ok(persisted_dir) => persisted_dir,
        Err(error) => {
            tracing::warn!(
                error = %error,
                "ignored unreadable persisted data directory pointer; using the default data directory"
            );
            None
        }
    };
    let (current_dir, source) = if let Some(persisted_dir) = persisted_dir.clone() {
        (
            validate_startup_app_data_dir(&persisted_dir, false)?.resolved_path(),
            AppDataDirSource::Persisted,
        )
    } else {
        (
            validate_startup_app_data_dir(&default_dir, true)?.resolved_path(),
            AppDataDirSource::Default,
        )
    };

    Ok(AppDataDirResolution {
        current_dir,
        default_dir,
        persisted_dir,
        cli_dir,
        source,
    })
}

pub fn app_data_dir_state(resolution: &AppDataDirResolution) -> Result<AppDataDirState, Error> {
    let persisted_dir = match read_persisted_app_data_dir_from_default(&resolution.default_dir) {
        Ok(persisted_dir) => persisted_dir,
        Err(error) => {
            tracing::warn!(error = %error, "ignored unreadable persisted data directory pointer");
            resolution.persisted_dir.clone()
        }
    };
    Ok(AppDataDirState {
        current_dir: path_string(&resolution.current_dir),
        default_dir: path_string(&resolution.default_dir),
        persisted_dir: persisted_dir.as_ref().map(|path| path_string(path)),
        cli_dir: resolution.cli_dir.as_ref().map(|path| path_string(path)),
        source: resolution.source,
        cli_override: resolution.source == AppDataDirSource::Cli,
    })
}

pub fn validate_app_data_dir_selection(
    path: impl AsRef<Path>,
    current_dir: impl AsRef<Path>,
) -> Result<AppDataDirValidation, Error> {
    let validation = validate_app_data_dir(path.as_ref(), false)?;
    ensure_distinct_data_directories(
        &validation.resolved_path(),
        &current_dir.as_ref().canonicalize()?,
    )?;
    Ok(validation)
}

pub fn prepare_app_data_dir_migration_target(
    path: impl AsRef<Path>,
    current_dir: impl AsRef<Path>,
) -> Result<AppDataDirValidation, Error> {
    let validation = validate_app_data_dir_for_mode(path.as_ref(), true)?;
    ensure_distinct_data_directories(
        &validation.resolved_path(),
        &current_dir.as_ref().canonicalize()?,
    )?;
    Ok(validation)
}

pub fn persist_app_data_dir(
    path: impl AsRef<Path>,
    current_dir: impl AsRef<Path>,
) -> Result<AppDataDirValidation, Error> {
    let default_dir = default_app_data_dir()?;
    let validation = validate_app_data_dir_selection(path.as_ref(), current_dir)?;
    let selected_path = PathBuf::from(&validation.path);
    commit_app_data_dir_pointer(&default_dir, &selected_path)?;
    Ok(validation)
}

pub fn clear_persisted_app_data_dir() -> Result<(), Error> {
    let default_dir = default_app_data_dir()?;
    clear_app_data_dir_pointer(&default_dir)
}

pub fn commit_app_data_dir_pointer(default_dir: &Path, path: &Path) -> Result<(), Error> {
    let resolved_path = path.canonicalize()?;
    if app_data_paths_match(&resolved_path, default_dir) {
        return clear_app_data_dir_pointer(default_dir);
    }
    let pointer = AppDataDirPointer {
        data_dir: path_string(&resolved_path),
    };
    let json = serde_json::to_string_pretty(&pointer)?;
    write_app_data_dir_pointer(default_dir, &json)
}

pub fn clear_app_data_dir_pointer(default_dir: &Path) -> Result<(), Error> {
    let pointer_path = app_data_dir_pointer_path(default_dir);
    match std::fs::remove_file(&pointer_path) {
        Ok(()) => sync_directory_after_pointer_update(default_dir),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(Error::Io(error)),
    }
}

fn parse_data_dir_arg(args: impl IntoIterator<Item = OsString>) -> Result<Option<PathBuf>, Error> {
    let mut data_dir = None;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        if arg.as_os_str() == OsStr::new(DATA_DIR_ARG) {
            let Some(value) = args.next() else {
                return Err(Error::Custom("--data-dir requires a path".into()));
            };
            if value.as_os_str().is_empty() {
                return Err(Error::Custom("--data-dir requires a path".into()));
            }
            data_dir = Some(PathBuf::from(value));
            continue;
        }

        let text = arg.to_string_lossy();
        if let Some(value) = text.strip_prefix("--data-dir=") {
            if value.trim().is_empty() {
                return Err(Error::Custom("--data-dir requires a path".into()));
            }
            data_dir = Some(PathBuf::from(value));
        }
    }
    Ok(data_dir)
}

fn read_persisted_app_data_dir_from_default(default_dir: &Path) -> Result<Option<PathBuf>, Error> {
    let pointer_path = app_data_dir_pointer_path(default_dir);
    if !pointer_path.exists() {
        return Ok(None);
    }

    let content = std::fs::read_to_string(&pointer_path)?;
    let pointer: AppDataDirPointer = serde_json::from_str(&content)?;
    let data_dir = pointer.data_dir.trim();
    if data_dir.is_empty() {
        Ok(None)
    } else {
        Ok(Some(PathBuf::from(data_dir)))
    }
}

fn write_app_data_dir_pointer(default_dir: &Path, json: &str) -> Result<(), Error> {
    std::fs::create_dir_all(default_dir)?;
    let pointer_path = app_data_dir_pointer_path(default_dir);
    let temporary_path = pointer_path.with_extension("json.tmp");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut temporary = options.open(&temporary_path)?;
    temporary.write_all(json.as_bytes())?;
    temporary.sync_all()?;
    drop(temporary);
    crate::path_utils::replace_file_atomically(&temporary_path, &pointer_path)?;
    sync_directory_after_pointer_update(default_dir)
}

#[cfg(not(windows))]
fn sync_directory_after_pointer_update(path: &Path) -> Result<(), Error> {
    std::fs::File::open(path)?.sync_all()?;
    Ok(())
}

#[cfg(windows)]
fn sync_directory_after_pointer_update(path: &Path) -> Result<(), Error> {
    use std::os::windows::fs::OpenOptionsExt;

    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    if let Err(error) = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
        .and_then(|directory| directory.sync_all())
    {
        tracing::warn!(error = %error, "failed to durably sync data directory pointer folder");
    }
    Ok(())
}

fn validate_startup_app_data_dir(
    path: &Path,
    allow_create: bool,
) -> Result<AppDataDirValidation, Error> {
    validate_app_data_dir_for_mode(path, allow_create)
}

fn validate_app_data_dir(path: &Path, allow_create: bool) -> Result<AppDataDirValidation, Error> {
    validate_app_data_dir_for_mode(path, allow_create)
}

fn validate_app_data_dir_for_mode(
    path: &Path,
    allow_create: bool,
) -> Result<AppDataDirValidation, Error> {
    if path.as_os_str().is_empty() {
        return Err(Error::Custom("Data directory path is empty.".into()));
    }

    let existed = path.exists();
    if existed && !path.is_dir() {
        return Err(Error::Custom(format!(
            "Data directory is not a folder: {}",
            path.display()
        )));
    }
    if !existed {
        if allow_create {
            std::fs::create_dir_all(path)?;
        } else {
            return Err(Error::Custom(format!(
                "Data directory does not exist: {}",
                path.display()
            )));
        }
    }

    let resolved_path = path.canonicalize()?;
    let is_empty = directory_is_empty(&resolved_path)?;
    ensure_directory_writable(&resolved_path)?;
    let has_database = resolved_path.join(PROFILE_DB_FILE).is_file();
    let has_config = resolved_path.join(PROFILE_CONFIG_FILE).is_file();
    let (warning_kind, warning) = if is_empty {
        (
            Some(AppDataDirWarningKind::Empty),
            Some("Data directory is empty and will start as a new profile unless data is copied manually.".to_string()),
        )
    } else if !has_database || !has_config {
        (
            Some(AppDataDirWarningKind::MissingProfileFiles),
            Some("Data directory does not contain a complete VRCX_DLC0 profile.".to_string()),
        )
    } else {
        (None, None)
    };

    Ok(AppDataDirValidation {
        path: path_string(&resolved_path),
        exists: existed,
        is_empty,
        has_database,
        has_config,
        warning_kind,
        warning,
    })
}

impl AppDataDirValidation {
    fn resolved_path(&self) -> PathBuf {
        PathBuf::from(&self.path)
    }
}

fn app_data_dir_pointer_path(default_dir: &Path) -> PathBuf {
    default_dir.join(DATA_DIR_POINTER_FILE)
}

fn directory_is_empty(path: &Path) -> Result<bool, Error> {
    let mut entries = std::fs::read_dir(path)?;
    Ok(entries.next().transpose()?.is_none())
}

fn ensure_directory_writable(path: &Path) -> Result<(), Error> {
    let probe = path.join(format!("{}-{}", WRITE_PROBE_FILE, std::process::id()));
    std::fs::write(&probe, b"vrcx-dlc0")?;
    match std::fs::remove_file(&probe) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(Error::Io(error)),
    }
}

pub fn app_data_paths_match(left: &Path, right: &Path) -> bool {
    let left = left.canonicalize().unwrap_or_else(|_| left.to_path_buf());
    let right = right.canonicalize().unwrap_or_else(|_| right.to_path_buf());
    #[cfg(windows)]
    {
        left.to_string_lossy()
            .eq_ignore_ascii_case(&right.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        left == right
    }
}

fn ensure_distinct_data_directories(selected: &Path, current: &Path) -> Result<(), Error> {
    let selected_components = comparable_path_components(selected);
    let current_components = comparable_path_components(current);
    if selected_components == current_components {
        return Err(Error::Custom(
            "Selected data directory is the current data directory.".into(),
        ));
    }
    let shared_components = selected_components
        .iter()
        .zip(&current_components)
        .take_while(|(selected, current)| selected == current)
        .count();
    if shared_components == selected_components.len()
        || shared_components == current_components.len()
    {
        return Err(Error::Custom(
            "Selected and current data directories must not contain each other.".into(),
        ));
    }
    Ok(())
}

fn comparable_path_components(path: &Path) -> Vec<String> {
    path.components()
        .map(|component| {
            let component = component.as_os_str().to_string_lossy();
            #[cfg(windows)]
            {
                component.to_lowercase()
            }
            #[cfg(not(windows))]
            {
                component.into_owned()
            }
        })
        .collect()
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_validation_warns_but_accepts_a_database_only_profile_dir() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "vrcx-0-app-paths-db-only-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(PROFILE_DB_FILE), b"restored database").unwrap();

        let validation = validate_startup_app_data_dir(&dir, false).unwrap();
        assert!(validation.has_database);
        assert!(!validation.has_config);
        assert_eq!(
            validation.warning_kind,
            Some(AppDataDirWarningKind::MissingProfileFiles)
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn selection_rejects_same_and_nested_data_directories() {
        let dir = TestDir::new("selection-overlap");
        let current = dir.path.join("current");
        let child = current.join("child");
        let parent = dir.path.clone();
        let sibling = dir.path.join("sibling");
        for path in [&current, &child, &sibling] {
            std::fs::create_dir_all(path).unwrap();
        }

        assert!(validate_app_data_dir_selection(&current, &current).is_err());
        assert!(validate_app_data_dir_selection(&child, &current).is_err());
        assert!(validate_app_data_dir_selection(&parent, &current).is_err());
        assert!(validate_app_data_dir_selection(&sibling, &current).is_ok());

        #[cfg(windows)]
        {
            let case_changed = PathBuf::from(path_string(&current).to_uppercase());
            let extended = current.canonicalize().unwrap();
            assert!(validate_app_data_dir_selection(case_changed, &current).is_err());
            assert!(validate_app_data_dir_selection(extended, &current).is_err());
        }
    }

    #[test]
    fn migration_target_preparation_creates_a_missing_directory() {
        let dir = TestDir::new("migration-target-create");
        let current = dir.path.join("current");
        let target = dir.path.join("target");
        std::fs::create_dir(&current).unwrap();

        let validation = prepare_app_data_dir_migration_target(&target, &current).unwrap();

        assert!(!validation.exists);
        assert!(target.is_dir());
        assert_eq!(validation.resolved_path(), target.canonicalize().unwrap());
    }

    #[test]
    fn pointer_write_replaces_existing_file_and_ignores_stale_temporary_file() {
        let dir = TestDir::new("atomic-pointer");
        let first = serde_json::to_string_pretty(&AppDataDirPointer {
            data_dir: "first".into(),
        })
        .unwrap();
        write_app_data_dir_pointer(&dir.path, &first).unwrap();
        std::fs::write(
            app_data_dir_pointer_path(&dir.path).with_extension("json.tmp"),
            "stale temporary content",
        )
        .unwrap();
        assert_eq!(
            read_persisted_app_data_dir_from_default(&dir.path).unwrap(),
            Some(PathBuf::from("first"))
        );

        let second = serde_json::to_string_pretty(&AppDataDirPointer {
            data_dir: "second".into(),
        })
        .unwrap();
        write_app_data_dir_pointer(&dir.path, &second).unwrap();
        assert_eq!(
            read_persisted_app_data_dir_from_default(&dir.path).unwrap(),
            Some(PathBuf::from("second"))
        );
    }

    #[test]
    fn startup_falls_back_to_the_default_dir_when_the_pointer_is_unreadable() {
        let dir = TestDir::new("unreadable-pointer");
        std::fs::write(
            app_data_dir_pointer_path(&dir.path),
            "{\n  \"data_dir\": \"D:\\\\elsewhere\"\n}",
        )
        .unwrap();

        let resolution = resolve_app_data_dir_from_args(dir.path.clone(), Vec::new()).unwrap();
        assert_eq!(resolution.source, AppDataDirSource::Default);
        assert_eq!(resolution.current_dir, dir.path.canonicalize().unwrap());
        assert_eq!(resolution.persisted_dir, None);

        let state = app_data_dir_state(&resolution).unwrap();
        assert_eq!(state.persisted_dir, None);
    }

    #[test]
    fn host_injected_data_dir_resolves_without_an_extra_app_subdirectory() {
        let dir = TestDir::new("host-injected");
        let base = dir.path.join("app-data");

        let resolution = resolve_app_data_dir_for_host_from_args(base.clone(), Vec::new()).unwrap();

        assert_eq!(resolution.source, AppDataDirSource::Default);
        // 注入的 base 就是默认数据目录本身，不再拼 `VRCX_DLC0`。
        assert_eq!(resolution.default_dir, base);
        assert_eq!(resolution.current_dir, base.canonicalize().unwrap());
        assert!(base.is_dir(), "the injected directory must be created");
        assert!(!base.join(APP_DIR_NAME).exists());
        assert_eq!(resolution.persisted_dir, None);
        assert_eq!(resolution.cli_dir, None);

        // 同一套指针文件机制也要能用：写指针后再次解析会切到被指向的目录。
        let selected = dir.path.join("selected");
        std::fs::create_dir_all(&selected).unwrap();
        commit_app_data_dir_pointer(&base, &selected).unwrap();
        let reread = resolve_app_data_dir_for_host_from_args(base.clone(), Vec::new()).unwrap();
        assert_eq!(reread.source, AppDataDirSource::Persisted);
        assert_eq!(reread.current_dir, selected.canonicalize().unwrap());
        assert_eq!(reread.persisted_dir, Some(selected.canonicalize().unwrap()));
    }

    #[test]
    fn host_injected_data_dir_does_not_trigger_the_desktop_legacy_migration() {
        let dir = TestDir::new("host-injected-no-legacy");
        let base = dir.path.join("app-data");
        std::fs::create_dir_all(&base).unwrap();
        // 旧 profile 文件名：桌面入口会把它们改名成 VRCX_DLC0.*，注入入口必须原样保留。
        std::fs::write(base.join(LEGACY_PROFILE_DB_FILE), b"legacy").unwrap();
        std::fs::write(base.join(LEGACY_PROFILE_CONFIG_FILE), b"legacy").unwrap();
        // 旧目录名：桌面迁移是 `%APPDATA%\VRCX-0` → `%APPDATA%\VRCX_DLC0`，
        // 注入根下即使有同名目录也不应被改名。
        let legacy_dir = base.join(LEGACY_APP_DIR_NAME);
        std::fs::create_dir_all(&legacy_dir).unwrap();

        let resolution = resolve_app_data_dir_for_host_from_args(base.clone(), Vec::new()).unwrap();

        assert_eq!(resolution.current_dir, base.canonicalize().unwrap());
        assert!(base.join(LEGACY_PROFILE_DB_FILE).is_file());
        assert!(base.join(LEGACY_PROFILE_CONFIG_FILE).is_file());
        assert!(!base.join(PROFILE_DB_FILE).exists());
        assert!(!base.join(PROFILE_CONFIG_FILE).exists());
        assert!(!base.join(DATA_DIR_POINTER_FILE).exists());
        assert!(legacy_dir.is_dir());
        assert!(!base.join(APP_DIR_NAME).exists());
    }

    #[test]
    fn host_injected_data_dir_still_honors_the_cli_override() {
        let dir = TestDir::new("host-injected-cli");
        let base = dir.path.join("app-data");
        let selected = dir.path.join("selected");
        std::fs::create_dir_all(&selected).unwrap();

        let resolution = resolve_app_data_dir_for_host_from_args(
            base.clone(),
            vec![
                OsString::from(DATA_DIR_ARG),
                selected.clone().into_os_string(),
            ],
        )
        .unwrap();

        assert_eq!(resolution.source, AppDataDirSource::Cli);
        assert_eq!(resolution.current_dir, selected.canonicalize().unwrap());
        assert_eq!(resolution.default_dir, base);
        assert_eq!(resolution.cli_dir, Some(selected));
    }

    struct TestDir {
        path: PathBuf,
    }

    impl TestDir {
        fn new(name: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "vrcx-0-app-paths-{name}-{}-{nonce}",
                std::process::id()
            ));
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
    fn legacy_profile_files_are_renamed_with_their_wal_and_shm() {
        let dir = TestDir::new("legacy-profile-rename");
        let legacy_names = vec![
            LEGACY_PROFILE_DB_FILE.to_string(),
            format!("{LEGACY_PROFILE_DB_FILE}-wal"),
            format!("{LEGACY_PROFILE_DB_FILE}-shm"),
            LEGACY_PROFILE_CONFIG_FILE.to_string(),
            LEGACY_DATA_DIR_POINTER_FILE.to_string(),
        ];
        for name in &legacy_names {
            std::fs::write(dir.path.join(name), b"legacy").unwrap();
        }

        migrate_legacy_profile_files(&dir.path);

        let current_names = vec![
            PROFILE_DB_FILE.to_string(),
            format!("{PROFILE_DB_FILE}-wal"),
            format!("{PROFILE_DB_FILE}-shm"),
            PROFILE_CONFIG_FILE.to_string(),
            DATA_DIR_POINTER_FILE.to_string(),
        ];
        for name in &current_names {
            assert!(dir.path.join(name).is_file(), "{name} should exist");
        }
        for name in &legacy_names {
            assert!(!dir.path.join(name).exists(), "{name} should be gone");
        }
    }

    #[test]
    fn legacy_profile_migration_never_overwrites_existing_new_files() {
        let dir = TestDir::new("legacy-profile-no-overwrite");
        std::fs::write(dir.path.join(LEGACY_PROFILE_DB_FILE), b"legacy").unwrap();
        std::fs::write(dir.path.join(PROFILE_DB_FILE), b"current").unwrap();

        migrate_legacy_profile_files(&dir.path);

        assert_eq!(
            std::fs::read(dir.path.join(PROFILE_DB_FILE)).unwrap(),
            b"current"
        );
        assert!(dir.path.join(LEGACY_PROFILE_DB_FILE).is_file());
    }

    #[test]
    fn legacy_profile_migration_is_a_no_op_without_legacy_files() {
        let dir = TestDir::new("legacy-profile-noop");
        std::fs::write(dir.path.join(PROFILE_DB_FILE), b"current").unwrap();

        migrate_legacy_profile_files(&dir.path);

        assert_eq!(
            std::fs::read(dir.path.join(PROFILE_DB_FILE)).unwrap(),
            b"current"
        );
    }
}
