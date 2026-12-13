//! 移动端「导入桌面库」的编排（第 6 波从 Tauri 壳层搬来）。
//!
//! 壳层只负责「拿到文件」（系统选择器 + `content://` 流式复制到暂存区），这里的
//! 门面负责所有碰数据库文件的判断与动作：
//!
//! 1. [`DesktopRuntimeHostState::inspect_profile_import`]：在暂存副本上做只读巡检
//!    （`PRAGMA integrity_check`、schema 版本、账号列表、加密字段探测），给出拒绝
//!    原因与面向用户的提示。被拒绝的副本会立即删除，避免下一次 `apply` 误用。
//! 2. [`DesktopRuntimeHostState::apply_profile_import`]：重新校验副本与 sha256，算
//!    本地 / 导入的账号冲突。有冲突且未显式确认（`overwrite_existing_accounts`）时
//!    **不动任何文件**，只把冲突列表返回给调用方；真正落盘时先备份现有库（SQLite
//!    online backup 的一致快照，失败才退回逐文件复制），再原子替换，任何一步失败
//!    都回滚。
//!
//! ## 为什么必须重启
//! 应用在启动时就打开了数据库，进程活着期间没有「关库」入口。因此这里做的是
//! 「替换磁盘文件」而不是热切换：当前连接继续读写它持有的旧 inode，重启后才打开
//! 新库。落盘成功时返回值里的 `requires_restart` 恒为 `true`（有冲突且未确认时
//! 不会落盘，为 `false`）。
//!
//! 替换顺序刻意先搬 `-wal` / `-shm` 再原子换主库：如果反过来，主库已换成新文件而
//! 旧 WAL 还在原路径，下次启动 SQLite 可能把旧 WAL 帧应用到新库上。先搬走 sidecar
//! 保证任何时刻原路径上都不存在「新主库 + 旧 WAL」的组合。
//!
//! 桌面按机器码加密的字段（cookie / 密码，`enc1:`）在这里从不尝试解密：手机上密钥
//! 不同，解不开，导入后按「无会话」处理，用户要重新登录。

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

pub use vrcx_0_persistence::profile_import::MAX_IMPORT_DATABASE_BYTES;
use vrcx_0_persistence::profile_import::{self, ProfileImportAccount, ProfileImportInspection};

use crate::{DesktopRuntimeHostState, Error, Result};

const STAGING_DIRECTORY: &str = "import-staging";
const BACKUP_DIRECTORY: &str = "import-backup";
const STAGED_FILE_NAME: &str = "selected.sqlite3";
const STAGED_PARTIAL_FILE_NAME: &str = "selected.sqlite3.partial";
const COPY_BUFFER_BYTES: usize = 128 * 1024;

// ---------------------------------------------------------------------------
// 门面数据类型（命令层负责映射到自己的 IPC 类型）
// ---------------------------------------------------------------------------

/// 暂存目录里的位置：壳层把选中的文件复制到 `staged_path`（先写 `partial_path`，
/// 完整落盘后再 rename）。
#[derive(Clone, Debug)]
pub struct ProfileImportStaging {
    pub directory: PathBuf,
    pub staged_path: PathBuf,
    pub partial_path: PathBuf,
}

/// 一份已暂存、待巡检的候选库。
///
/// `sha256` 是壳层流式复制时算出来的副本摘要，原样进巡检结果、由前端在确认导入时
/// 回传给 `apply` 做一致性校验（防止两次调用之间副本被换掉）。
#[derive(Clone, Copy, Debug)]
pub struct StagedProfileImport<'a> {
    pub path: &'a Path,
    pub file_name: &'a str,
    pub size_bytes: u64,
    pub sha256: &'a str,
}

/// 库里的一个账号（只给前端展示 userId / 显示名）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProfileImportAccountSummary {
    pub user_id: String,
    pub display_name: String,
}

/// 本地已登录账号与导入账号重叠的条目。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProfileImportConflict {
    pub user_id: String,
    pub display_name: String,
    pub local_friend_count: i64,
    pub imported_friend_count: i64,
}

/// [`DesktopRuntimeHostState::inspect_profile_import`] 的结果。
#[derive(Clone, Debug)]
pub struct ProfileImportInspectReport {
    pub file_name: String,
    pub size_bytes: u64,
    pub schema_version: Option<i64>,
    /// 桌面库记录的构建版本；当前桌面导出不一定写这个键，缺失为 `None`。
    pub app_version: Option<String>,
    pub accounts: Vec<ProfileImportAccountSummary>,
    pub table_count: i64,
    pub integrity_ok: bool,
    /// 库的 schema / 应用版本比本机新：不能导入。
    pub newer_than_app: bool,
    /// 桌面按机器码加密的字段（cookie / 密码）存在，手机上解不开、导入后会被忽略。
    pub encrypted_fields_present: bool,
    /// 暂存副本的 sha256（十六进制小写）。
    pub staged_sha256: String,
    /// 拒绝导入的原因（`None` 表示可以导入）。
    pub rejected_reason: Option<String>,
    /// 给用户看的提示（加密字段、需要重启等）。
    pub notes: Vec<String>,
}

/// [`DesktopRuntimeHostState::apply_profile_import`] 的结果。
///
/// `requires_restart = false` 只出现在「有账号冲突、用户还没确认」这一种情况：
/// 此时没有动任何文件，`conflicts` 非空，调用方展示后带
/// `overwrite_existing_accounts = true` 再调一次。
#[derive(Clone, Debug)]
pub struct ProfileImportApplyOutcome {
    pub imported_accounts: Vec<ProfileImportAccountSummary>,
    pub conflicts: Vec<ProfileImportConflict>,
    /// 备份目录（`<app_data_dir>/import-backup/<时间戳>/`）；还没有库可备份时为 `None`。
    pub backup_dir: Option<PathBuf>,
    pub notes: Vec<String>,
    /// 导入成功后必须重启应用才会打开新库。
    pub requires_restart: bool,
}

// ---------------------------------------------------------------------------
// 门面
// ---------------------------------------------------------------------------

impl DesktopRuntimeHostState {
    /// 暂存导入副本的位置（壳层把选中的文件流式复制到 `staged_path`）。
    pub fn profile_import_staging(&self) -> ProfileImportStaging {
        let directory = self.app_data_path().join(STAGING_DIRECTORY);
        ProfileImportStaging {
            staged_path: directory.join(STAGED_FILE_NAME),
            partial_path: directory.join(STAGED_PARTIAL_FILE_NAME),
            directory,
        }
    }

    /// 建好暂存目录并清掉上一次的暂存（含副本可能留下的 sidecar 与未完成的
    /// partial 文件），避免残留被误用。
    pub fn prepare_profile_import_staging(&self) -> Result<ProfileImportStaging> {
        let staging = self.profile_import_staging();
        std::fs::create_dir_all(&staging.directory)?;
        let _ = std::fs::remove_file(&staging.staged_path);
        let _ = remove_sidecars(&staging.staged_path);
        let _ = std::fs::remove_file(&staging.partial_path);
        Ok(staging)
    }

    /// 只读巡检一份暂存副本。
    ///
    /// 拒绝导入（损坏 / 非本应用库 / 版本更新）不是错误：返回完整巡检结果 +
    /// `rejected_reason`，让调用方显示具体原因。被拒绝的副本会被删除。
    pub fn inspect_profile_import(
        &self,
        staged: StagedProfileImport<'_>,
    ) -> Result<ProfileImportInspectReport> {
        let report = build_inspection(staged, self.app_version());
        if report.rejected_reason.is_some() {
            // 拒绝的副本没有保留价值，删掉避免下次 apply 误用。
            let _ = std::fs::remove_file(staged.path);
            let _ = remove_sidecars(staged.path);
        }
        Ok(report)
    }

    /// 校验暂存副本 → 算冲突 → 备份 → 原子替换。
    ///
    /// `expected_sha256` 来自巡检结果，回传后会在替换前重新核对；
    /// `overwrite_existing_accounts` 为 `false` 时，本地已有同名账号就整体中止，
    /// 不碰任何文件。
    pub fn apply_profile_import(
        &self,
        staged_path: &Path,
        expected_sha256: Option<&str>,
        overwrite_existing_accounts: bool,
    ) -> Result<ProfileImportApplyOutcome> {
        let paths = self.runtime_paths();
        let outcome = apply_staged_import(
            &paths.app_data,
            &paths.db_file,
            staged_path,
            expected_sha256,
            overwrite_existing_accounts,
            self.app_version(),
        )?;
        if outcome.requires_restart {
            tracing::info!(
                db = %paths.db_file.display(),
                backup = ?outcome.backup_dir.as_ref().map(|path| path.display().to_string()),
                imported_accounts = outcome.imported_accounts.len(),
                conflicts = outcome.conflicts.len(),
                "mobile desktop-database import applied; a restart is required"
            );
        }
        Ok(outcome)
    }
}

// ---------------------------------------------------------------------------
// 巡检
// ---------------------------------------------------------------------------

/// 巡检全部结果 + 拒绝原因 + 提示。
fn build_inspection(
    staged: StagedProfileImport<'_>,
    app_version: &str,
) -> ProfileImportInspectReport {
    let inspection = profile_import::inspect_profile_database(staged.path)
        .unwrap_or_else(|error| failed_inspection(&error));
    let newer_than_app = profile_is_newer_than_app(&inspection, app_version);
    let rejected_reason = rejection_reason(&inspection, newer_than_app);
    let mut notes = Vec::new();
    if inspection.encrypted_fields_present {
        notes.push(
            "Encrypted cookies and passwords from the desktop profile cannot be decrypted on this device; they are ignored and you have to sign in again.".to_string(),
        );
    }
    if inspection.app_version.is_none() && inspection.schema_version.is_some() {
        notes.push(
            "The database does not record the desktop app version; compatibility was checked against the database schema version.".to_string(),
        );
    }
    if inspection.accounts.is_empty() {
        notes.push("The database does not contain any saved account.".to_string());
    }
    notes.push(
        "Export the desktop database after closing the desktop app so pending WAL changes are included.".to_string(),
    );
    ProfileImportInspectReport {
        file_name: staged.file_name.to_string(),
        size_bytes: staged.size_bytes,
        schema_version: inspection.schema_version,
        app_version: inspection.app_version.clone(),
        accounts: inspection
            .accounts
            .iter()
            .map(ProfileImportAccountSummary::from)
            .collect(),
        table_count: inspection.table_count,
        integrity_ok: inspection.integrity_ok,
        newer_than_app,
        encrypted_fields_present: inspection.encrypted_fields_present,
        // 巡检会把副本规范化（`PRAGMA journal_mode=DELETE` 把残留 WAL 并回主文件），
        // 文件字节因此会变；`apply` 之后重新哈希的正是**规范化之后**的副本，所以这里
        // 必须报规范化之后的摘要，否则第一次导入必然报「暂存副本已变化」。
        // （2026-12-13 真机实测：WAL 模式的桌面库一按「导入」就失败。）
        staged_sha256: hash_file(staged.path)
            .map(|(digest, _)| digest)
            .unwrap_or_else(|_| staged.sha256.to_string()),
        rejected_reason,
        notes,
    }
}

fn failed_inspection(error: &vrcx_0_persistence::Error) -> ProfileImportInspection {
    ProfileImportInspection {
        integrity_ok: false,
        integrity_message: Some(error.to_string()),
        ..Default::default()
    }
}

fn rejection_reason(inspection: &ProfileImportInspection, newer_than_app: bool) -> Option<String> {
    if !inspection.integrity_ok {
        return Some(match inspection.integrity_message.as_deref() {
            Some(message) if !message.is_empty() => {
                format!("The database failed its integrity check: {message}")
            }
            _ => "The database failed its integrity check.".to_string(),
        });
    }
    if !inspection.is_profile_database {
        return Some(
            "The selected file is not a VRCX_DLC0 profile database (the configs table is missing)."
                .to_string(),
        );
    }
    if inspection.schema_version.is_none() {
        return Some(
            "The selected database does not carry a VRCX_DLC0 schema version and cannot be imported."
                .to_string(),
        );
    }
    if newer_than_app {
        return Some(format!(
            "The database was written by a newer build than this app (schema {} / app {}); update the app first.",
            inspection
                .schema_version
                .map(|version| version.to_string())
                .unwrap_or_else(|| "?".to_string()),
            inspection.app_version.as_deref().unwrap_or("not recorded"),
        ));
    }
    None
}

fn profile_is_newer_than_app(inspection: &ProfileImportInspection, app_version: &str) -> bool {
    if let Some(version) = inspection.schema_version {
        if version > vrcx_0_persistence::VRCX0_SCHEMA_VERSION {
            return true;
        }
    }
    let Some(recorded) = inspection.app_version.as_deref() else {
        return false;
    };
    let (Ok(recorded), Ok(current)) = (
        semver::Version::parse(recorded),
        semver::Version::parse(app_version),
    ) else {
        return false;
    };
    recorded > current
}

impl From<&ProfileImportAccount> for ProfileImportAccountSummary {
    fn from(account: &ProfileImportAccount) -> Self {
        Self {
            user_id: account.user_id.clone(),
            display_name: account.display_name.clone(),
        }
    }
}

fn summarize_accounts(accounts: &[ProfileImportAccount]) -> Vec<ProfileImportAccountSummary> {
    accounts
        .iter()
        .map(ProfileImportAccountSummary::from)
        .collect()
}

// ---------------------------------------------------------------------------
// 落盘
// ---------------------------------------------------------------------------

/// 校验暂存副本 → 算冲突 → 备份 → 原子替换。
///
/// 纯文件操作，便于做回滚测试（门面只负责取路径 / 打日志）。
fn apply_staged_import(
    app_data_dir: &Path,
    db_file: &Path,
    staged_path: &Path,
    expected_sha256: Option<&str>,
    overwrite_existing_accounts: bool,
    app_version: &str,
) -> Result<ProfileImportApplyOutcome> {
    let inspection = inspect_staged_file(staged_path, expected_sha256, app_version)?;
    let mut notes = Vec::new();
    if inspection.encrypted_fields_present {
        notes.push(
            "Encrypted cookies and passwords from the desktop profile were ignored; sign in again after the restart."
                .to_string(),
        );
    }
    notes.push(
        "The imported database replaces the whole profile database; local history is not merged."
            .to_string(),
    );

    // 1) 冲突：本地库里的账号与导入库重叠时，先让用户决定。
    let local_accounts = if db_file.is_file() {
        match profile_import::inspect_shared_profile_accounts(db_file) {
            Ok(accounts) => accounts,
            Err(error) => {
                tracing::warn!(%error, "failed to read the local account list for import conflicts");
                notes.push(
                    "The local account list could not be read, so account conflicts were not checked."
                        .to_string(),
                );
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };
    let conflicts = account_conflicts(&local_accounts, &inspection.accounts);
    if !conflicts.is_empty() && !overwrite_existing_accounts {
        notes.push(
            "Accounts from the imported database already exist on this device. Call apply again with overwriteExistingAccounts to continue; nothing was changed."
                .to_string(),
        );
        return Ok(ProfileImportApplyOutcome {
            imported_accounts: summarize_accounts(&inspection.accounts),
            conflicts,
            backup_dir: None,
            notes,
            requires_restart: false,
        });
    }

    // 2) 备份现有库。优先用 SQLite online backup（一致快照，WAL 也会并进来）。
    let backup_dir = if db_file.is_file() {
        let backup_dir = unique_backup_directory(app_data_dir);
        std::fs::create_dir_all(&backup_dir)?;
        let backup_db = backup_dir.join(db_file.file_name().unwrap_or_default());
        match profile_import::snapshot_profile_database(db_file, &backup_db) {
            Ok(()) => {}
            Err(error) => {
                tracing::warn!(%error, "online backup failed; falling back to a raw file copy");
                notes.push(
                    "The current database could not be snapshotted; a raw file copy was stored as the backup."
                        .to_string(),
                );
                copy_database_files_raw(db_file, &backup_dir)?;
            }
        }
        Some(backup_dir)
    } else {
        notes.push("No existing database was present, so nothing had to be backed up.".to_string());
        None
    };

    // 3) 替换：先搬 sidecar，再原子换主库；失败整体回滚。
    let backup_dir_for_swap = backup_dir
        .clone()
        .unwrap_or_else(|| app_data_dir.to_path_buf());
    swap_database_files(
        db_file,
        staged_path,
        &backup_dir_for_swap,
        |staged, current| vrcx_0_platform::path_utils::replace_file_atomically(staged, current),
    )?;
    // 4) 清理：暂存副本已经被 rename 走，剩下的 sidecar / 临时文件不再需要。
    let _ = remove_sidecars(staged_path);
    let _ = std::fs::remove_file(staged_path.with_extension("partial"));
    notes.push(
        "Sign in again and restart the app now: the imported data is opened on the next start."
            .to_string(),
    );

    Ok(ProfileImportApplyOutcome {
        imported_accounts: summarize_accounts(&inspection.accounts),
        conflicts,
        backup_dir,
        notes,
        requires_restart: true,
    })
}

fn inspect_staged_file(
    staged_path: &Path,
    expected_sha256: Option<&str>,
    app_version: &str,
) -> Result<ProfileImportInspection> {
    let metadata = std::fs::metadata(staged_path).map_err(|error| {
        custom_error(format!(
            "No inspected database is staged ({}); call app__mobile_import_inspect first: {error}",
            staged_path.display()
        ))
    })?;
    if !metadata.is_file() {
        return Err(custom_error(
            "The staged import is not a regular file.".to_string(),
        ));
    }
    if metadata.len() > MAX_IMPORT_DATABASE_BYTES {
        return Err(custom_error(format!(
            "The staged import is larger than the supported limit ({} bytes).",
            MAX_IMPORT_DATABASE_BYTES
        )));
    }
    if let Some(expected) = expected_sha256 {
        let expected = expected.trim().to_ascii_lowercase();
        let (actual, _) = hash_file(staged_path)?;
        if actual != expected {
            return Err(custom_error(
                "The staged database changed since it was inspected; run the inspection again."
                    .to_string(),
            ));
        }
    }
    let inspection = profile_import::inspect_profile_database(staged_path)
        .map_err(|error| custom_error(format!("failed to inspect the staged database: {error}")))?;
    let newer_than_app = profile_is_newer_than_app(&inspection, app_version);
    if let Some(reason) = rejection_reason(&inspection, newer_than_app) {
        return Err(custom_error(reason));
    }
    Ok(inspection)
}

fn account_conflicts(
    local: &[ProfileImportAccount],
    imported: &[ProfileImportAccount],
) -> Vec<ProfileImportConflict> {
    let local_by_id: HashMap<&str, &ProfileImportAccount> = local
        .iter()
        .map(|account| (account.user_id.as_str(), account))
        .collect();
    imported
        .iter()
        .filter_map(|imported| {
            let local = local_by_id.get(imported.user_id.as_str())?;
            Some(ProfileImportConflict {
                user_id: imported.user_id.clone(),
                display_name: if imported.display_name.is_empty() {
                    local.display_name.clone()
                } else {
                    imported.display_name.clone()
                },
                local_friend_count: local.friend_count,
                imported_friend_count: imported.friend_count,
            })
        })
        .collect()
}

fn unique_backup_directory(app_data_dir: &Path) -> PathBuf {
    let root = app_data_dir.join(BACKUP_DIRECTORY);
    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S");
    let mut candidate = root.join(stamp.to_string());
    let mut attempt = 1;
    while candidate.exists() {
        candidate = root.join(format!("{stamp}-{attempt}"));
        attempt += 1;
    }
    candidate
}

/// 逐文件复制库 + sidecar（online backup 失败时的兜底）。
fn copy_database_files_raw(db_file: &Path, backup_dir: &Path) -> Result<()> {
    let mut copied_any = false;
    for suffix in ["", "-wal", "-shm"] {
        let source = if suffix.is_empty() {
            db_file.to_path_buf()
        } else {
            sidecar_path(db_file, suffix)
        };
        if !source.is_file() {
            continue;
        }
        let name = source.file_name().unwrap_or_default();
        std::fs::copy(&source, backup_dir.join(name)).map_err(|error| {
            custom_error(format!("failed to back up {}: {error}", source.display()))
        })?;
        copied_any = true;
    }
    if !copied_any {
        return Err(custom_error(
            "The current database could not be backed up.".to_string(),
        ));
    }
    Ok(())
}

/// 先把 `-wal` / `-shm` 移到备份目录，再原子替换主库；任一步失败都还原已移动的
/// sidecar，保证原路径上的库仍然是完整的一份。
fn swap_database_files(
    db_file: &Path,
    staged_path: &Path,
    backup_dir: &Path,
    replace: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
) -> Result<()> {
    let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut failure: Option<String> = None;
    for suffix in ["-wal", "-shm"] {
        let source = sidecar_path(db_file, suffix);
        if !source.exists() {
            continue;
        }
        let target = backup_dir.join(
            source
                .file_name()
                .map(|name| name.to_os_string())
                .unwrap_or_else(|| format!("VRCX_DLC0.sqlite3{suffix}").into()),
        );
        match std::fs::rename(&source, &target) {
            Ok(()) => moved.push((source, target)),
            Err(error) => {
                failure = Some(format!(
                    "failed to move {} aside: {error}",
                    source.display()
                ));
                break;
            }
        }
    }
    if failure.is_none() {
        if let Err(error) = replace(staged_path, db_file) {
            failure = Some(format!("failed to replace {}: {error}", db_file.display()));
        }
    }
    if let Some(message) = failure {
        let mut rollback_failed = false;
        for (original, moved_to) in moved.iter().rev() {
            if let Err(error) = std::fs::rename(moved_to, original) {
                rollback_failed = true;
                tracing::error!(
                    %error,
                    from = %moved_to.display(),
                    to = %original.display(),
                    "failed to roll back an import sidecar move"
                );
            }
        }
        let suffix = if rollback_failed {
            " Rolling back the moved database sidecars failed; the previous database files (and the backup) are still on disk."
        } else {
            " The previous database was left untouched."
        };
        return Err(custom_error(format!("Import failed: {message}.{suffix}")));
    }
    sync_parent_directory(db_file);
    Ok(())
}

fn sidecar_path(db_file: &Path, suffix: &str) -> PathBuf {
    let mut name = db_file.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn remove_sidecars(db_file: &Path) -> std::io::Result<()> {
    for suffix in ["-wal", "-shm"] {
        match std::fs::remove_file(sidecar_path(db_file, suffix)) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

#[cfg(unix)]
fn sync_parent_directory(path: &Path) {
    if let Some(parent) = path.parent() {
        if let Ok(directory) = std::fs::File::open(parent) {
            let _ = directory.sync_all();
        }
    }
}

#[cfg(not(unix))]
fn sync_parent_directory(path: &Path) {
    // Windows 的 `replace_file_atomically` 已经带 MOVEFILE_WRITE_THROUGH；
    // 目录 fsync 需要 FILE_FLAG_BACKUP_SEMANTICS，这里不做（移动端只跑 Linux）。
    let _ = path;
}

fn hash_file(path: &Path) -> Result<(String, u64)> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; COPY_BUFFER_BYTES];
    let mut total = 0_u64;
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        total += read as u64;
        hasher.update(&buffer[..read]);
    }
    Ok((hex_lower(&hasher.finalize()), total))
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        output.push_str(&format!("{byte:02x}"));
    }
    output
}

fn custom_error(message: impl Into<String>) -> Error {
    vrcx_0_application_core::Error::Custom(message.into()).into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use vrcx_0_platform::app_paths::AppPaths;

    const TEST_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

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
                "vrcx-0-mobile-import-{name}-{}-{nonce}",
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

    fn write_profile_database(path: &Path, schema_version: i64, accounts: &[(&str, &str)]) {
        let connection = Connection::open(path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE configs (key TEXT PRIMARY KEY, value TEXT);
                 CREATE TABLE cookies (key TEXT PRIMARY KEY, value TEXT);",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO configs (key, value) VALUES (?1, ?2)",
                rusqlite::params![
                    vrcx_0_persistence::config::resolve_config_key(
                        vrcx_0_persistence::VRCX0_SCHEMA_VERSION_KEY
                    ),
                    schema_version.to_string()
                ],
            )
            .unwrap();
        let mut saved = serde_json::Map::new();
        for (user_id, display_name) in accounts {
            saved.insert(
                (*user_id).to_string(),
                serde_json::json!({
                    "user": { "id": user_id, "displayName": display_name },
                    "loginParams": { "username": "u", "password": "enc1:AAAA", "endpoint": "", "websocket": "" },
                    "cookies": "enc1:BBBB"
                }),
            );
            let prefix =
                vrcx_0_persistence::realtime::normalize_user_table_prefix(user_id).unwrap();
            connection
                .execute_batch(&format!(
                    "CREATE TABLE {prefix}_friend_log_current (
                        user_id TEXT PRIMARY KEY,
                        display_name TEXT,
                        trust_level TEXT,
                        friend_number INTEGER,
                        avatar_url TEXT,
                        profile_json TEXT
                    )"
                ))
                .unwrap();
            connection
                .execute(
                    &format!(
                        "INSERT INTO {prefix}_friend_log_current (user_id, display_name) VALUES ('usr_friend', 'Friend')"
                    ),
                    [],
                )
                .unwrap();
        }
        connection
            .execute(
                "INSERT INTO configs (key, value) VALUES (?1, ?2)",
                rusqlite::params![
                    vrcx_0_persistence::config::resolve_config_key("savedCredentials"),
                    serde_json::to_string(&saved).unwrap()
                ],
            )
            .unwrap();
    }

    /// 造一份「已巡检、已暂存」的副本。
    fn stage_copy(source: &Path, app_data: &Path) -> PathBuf {
        let staging = app_data.join(STAGING_DIRECTORY);
        std::fs::create_dir_all(&staging).unwrap();
        let staged = staging.join(STAGED_FILE_NAME);
        std::fs::copy(source, &staged).unwrap();
        staged
    }

    fn db_file(app_data: &Path) -> PathBuf {
        AppPaths::from_app_data(app_data.to_path_buf()).db_file
    }

    #[test]
    fn inspection_reports_the_hash_of_the_normalized_staged_copy() {
        // 真机回归（2026-12-13）：WAL 模式的桌面库在巡检时会被规范化
        // （`PRAGMA journal_mode=DELETE` 把残留 WAL 并回主文件），文件字节因此改变。
        // 巡检结果必须报**规范化之后**的摘要，否则第一次「导入」必然报
        // 「暂存副本已变化」（apply 会重新哈希规范化后的副本）。
        let dir = TestDir::new("normalized-hash");
        let app_data = dir.path.join("app-data");
        std::fs::create_dir_all(&app_data).unwrap();
        let current = db_file(&app_data);
        write_profile_database(&current, 18, &[("usr_local", "Local")]);

        let imported_source = dir.path.join("desktop.sqlite3");
        write_profile_database(&imported_source, 18, &[("usr_imported", "Imported")]);
        {
            // 桌面库通常是 WAL 模式；只把主文件拷进暂存区（不带 -wal）。
            let connection = Connection::open(&imported_source).unwrap();
            connection
                .execute_batch("PRAGMA journal_mode=WAL;")
                .unwrap();
            connection
                .execute_batch(
                    "CREATE TABLE extra (id INTEGER PRIMARY KEY);
                     INSERT INTO extra (id) VALUES (1);",
                )
                .unwrap();
        }
        let staged = stage_copy(&imported_source, &app_data);
        let before = hash_file(&staged).unwrap().0;

        let report = build_inspection(
            StagedProfileImport {
                path: &staged,
                file_name: "desktop.sqlite3",
                size_bytes: 0,
                sha256: &before,
            },
            TEST_APP_VERSION,
        );
        assert!(
            report.rejected_reason.is_none(),
            "unexpected rejection: {:?}",
            report.rejected_reason
        );
        let after = hash_file(&staged).unwrap().0;
        assert_ne!(
            before, after,
            "the WAL-mode copy should have been normalized by the inspection"
        );
        assert_eq!(
            report.staged_sha256, after,
            "the report must carry the post-normalization digest"
        );

        // 带着巡检给的摘要去导入：必须成功。
        let applied = apply_staged_import(
            &app_data,
            &current,
            &staged,
            Some(&report.staged_sha256),
            true,
            TEST_APP_VERSION,
        )
        .unwrap();
        assert!(applied.requires_restart);
    }

    #[test]
    fn apply_requires_explicit_confirmation_when_accounts_overlap() {
        let dir = TestDir::new("conflict");
        let app_data = dir.path.join("app-data");
        std::fs::create_dir_all(&app_data).unwrap();
        let current = db_file(&app_data);
        write_profile_database(&current, 18, &[("usr_a", "Local Alice")]);

        let imported_source = dir.path.join("desktop.sqlite3");
        write_profile_database(&imported_source, 18, &[("usr_a", "Desktop Alice")]);
        let staged = stage_copy(&imported_source, &app_data);

        let declined =
            apply_staged_import(&app_data, &current, &staged, None, false, TEST_APP_VERSION)
                .unwrap();

        assert!(!declined.requires_restart);
        assert!(declined.backup_dir.is_none());
        assert_eq!(declined.conflicts.len(), 1);
        assert_eq!(declined.conflicts[0].user_id, "usr_a");
        assert_eq!(declined.conflicts[0].local_friend_count, 1);
        assert_eq!(declined.conflicts[0].imported_friend_count, 1);
        // 没有动任何文件：当前库还是本地那份（显示名不同）。
        assert_eq!(
            profile_import::inspect_shared_profile_accounts(&current)
                .unwrap()
                .first()
                .map(|account| account.display_name.as_str()),
            Some("Local Alice")
        );
        assert!(staged.is_file());

        let applied =
            apply_staged_import(&app_data, &current, &staged, None, true, TEST_APP_VERSION)
                .unwrap();
        assert!(applied.requires_restart);
        assert!(applied.backup_dir.is_some());
        assert_eq!(
            profile_import::inspect_shared_profile_accounts(&current)
                .unwrap()
                .first()
                .map(|account| account.display_name.as_str()),
            Some("Desktop Alice")
        );
        assert!(
            !staged.exists(),
            "the staged copy should be moved into place"
        );
    }

    #[test]
    fn apply_rejects_a_newer_database_and_leaves_the_current_database_intact() {
        let dir = TestDir::new("newer");
        let app_data = dir.path.join("app-data");
        std::fs::create_dir_all(&app_data).unwrap();
        let current = db_file(&app_data);
        write_profile_database(&current, 18, &[("usr_local", "Local")]);

        let imported_source = dir.path.join("desktop.sqlite3");
        write_profile_database(
            &imported_source,
            vrcx_0_persistence::VRCX0_SCHEMA_VERSION + 1,
            &[("usr_imported", "Imported")],
        );
        let staged = stage_copy(&imported_source, &app_data);

        let error = apply_staged_import(&app_data, &current, &staged, None, true, TEST_APP_VERSION)
            .unwrap_err();

        assert!(
            error.to_string().contains("newer build"),
            "unexpected error: {error}"
        );
        assert_eq!(
            profile_import::inspect_shared_profile_accounts(&current)
                .unwrap()
                .first()
                .map(|account| account.user_id.as_str()),
            Some("usr_local")
        );
        assert!(
            staged.is_file(),
            "a rejected staging copy is left for inspection"
        );
        assert!(!app_data.join(BACKUP_DIRECTORY).exists());
    }

    #[test]
    fn apply_rejects_a_corrupt_database() {
        let dir = TestDir::new("corrupt");
        let app_data = dir.path.join("app-data");
        std::fs::create_dir_all(&app_data).unwrap();
        let current = db_file(&app_data);
        write_profile_database(&current, 18, &[("usr_local", "Local")]);

        let staging = app_data.join(STAGING_DIRECTORY);
        std::fs::create_dir_all(&staging).unwrap();
        let staged = staging.join(STAGED_FILE_NAME);
        std::fs::write(&staged, b"not a sqlite database at all").unwrap();

        let error = apply_staged_import(&app_data, &current, &staged, None, true, TEST_APP_VERSION)
            .unwrap_err();

        assert!(
            error.to_string().contains("integrity"),
            "unexpected error: {error}"
        );
        assert!(current.is_file());
        assert!(!app_data.join(BACKUP_DIRECTORY).exists());
    }

    #[test]
    fn apply_rejects_a_staged_copy_whose_hash_changed() {
        let dir = TestDir::new("hash");
        let app_data = dir.path.join("app-data");
        std::fs::create_dir_all(&app_data).unwrap();
        let current = db_file(&app_data);
        write_profile_database(&current, 18, &[]);

        let imported_source = dir.path.join("desktop.sqlite3");
        write_profile_database(&imported_source, 18, &[]);
        let staged = stage_copy(&imported_source, &app_data);

        let error = apply_staged_import(
            &app_data,
            &current,
            &staged,
            Some("deadbeef"),
            true,
            TEST_APP_VERSION,
        )
        .unwrap_err();

        assert!(
            error.to_string().contains("changed since it was inspected"),
            "unexpected error: {error}"
        );
        assert!(current.is_file());
    }

    #[test]
    fn a_failed_swap_rolls_the_sidecars_back_and_keeps_the_old_database() {
        let dir = TestDir::new("rollback");
        let app_data = dir.path.join("app-data");
        std::fs::create_dir_all(&app_data).unwrap();
        let current = db_file(&app_data);
        write_profile_database(&current, 18, &[("usr_local", "Local")]);
        // 模拟桌面库残留 sidecar：替换前会被移到备份目录。
        std::fs::write(sidecar_path(&current, "-wal"), b"wal-bytes").unwrap();
        std::fs::write(sidecar_path(&current, "-shm"), b"shm-bytes").unwrap();

        let staged = app_data.join(STAGING_DIRECTORY).join(STAGED_FILE_NAME);
        std::fs::create_dir_all(staged.parent().unwrap()).unwrap();
        write_profile_database(&staged, 18, &[("usr_imported", "Imported")]);
        let backup_dir = app_data.join(BACKUP_DIRECTORY).join("backup");
        std::fs::create_dir_all(&backup_dir).unwrap();

        let error = swap_database_files(&current, &staged, &backup_dir, |_, _| {
            Err(std::io::Error::other("simulated rename failure"))
        })
        .unwrap_err();

        assert!(
            error.to_string().contains("simulated rename failure"),
            "unexpected error: {error}"
        );
        // sidecar 被搬回原位，主库还是旧库，暂存副本还在。
        assert_eq!(
            std::fs::read(sidecar_path(&current, "-wal")).unwrap(),
            b"wal-bytes"
        );
        assert_eq!(
            std::fs::read(sidecar_path(&current, "-shm")).unwrap(),
            b"shm-bytes"
        );
        assert_eq!(
            profile_import::inspect_shared_profile_accounts(&current)
                .unwrap()
                .first()
                .map(|account| account.user_id.as_str()),
            Some("usr_local")
        );
        assert!(staged.is_file());
    }

    #[test]
    fn a_successful_swap_moves_sidecars_into_the_backup_and_installs_the_staged_database() {
        let dir = TestDir::new("swap");
        let app_data = dir.path.join("app-data");
        std::fs::create_dir_all(&app_data).unwrap();
        let current = db_file(&app_data);
        write_profile_database(&current, 18, &[("usr_local", "Local")]);
        std::fs::write(sidecar_path(&current, "-wal"), b"wal-bytes").unwrap();

        let staged = app_data.join(STAGING_DIRECTORY).join(STAGED_FILE_NAME);
        std::fs::create_dir_all(staged.parent().unwrap()).unwrap();
        write_profile_database(&staged, 18, &[("usr_imported", "Imported")]);
        let backup_dir = app_data.join(BACKUP_DIRECTORY).join("backup");
        std::fs::create_dir_all(&backup_dir).unwrap();

        swap_database_files(&current, &staged, &backup_dir, |staged, current| {
            vrcx_0_platform::path_utils::replace_file_atomically(staged, current)
        })
        .unwrap();

        assert!(!sidecar_path(&current, "-wal").exists());
        assert!(backup_dir
            .join(format!(
                "{}-wal",
                current.file_name().unwrap().to_string_lossy()
            ))
            .is_file());
        assert_eq!(
            profile_import::inspect_shared_profile_accounts(&current)
                .unwrap()
                .first()
                .map(|account| account.user_id.as_str()),
            Some("usr_imported")
        );
    }

    #[test]
    fn the_schema_version_gate_rejects_only_newer_databases() {
        let current = semver::Version::parse(TEST_APP_VERSION).unwrap();
        let newer = ProfileImportInspection {
            schema_version: Some(vrcx_0_persistence::VRCX0_SCHEMA_VERSION),
            app_version: Some(format!(
                "{}.{}.{}",
                current.major,
                current.minor,
                current.patch + 1
            )),
            ..Default::default()
        };
        assert!(profile_is_newer_than_app(&newer, TEST_APP_VERSION));

        let same = ProfileImportInspection {
            schema_version: Some(vrcx_0_persistence::VRCX0_SCHEMA_VERSION),
            app_version: Some(current.to_string()),
            ..Default::default()
        };
        assert!(!profile_is_newer_than_app(&same, TEST_APP_VERSION));

        let unparseable = ProfileImportInspection {
            schema_version: Some(vrcx_0_persistence::VRCX0_SCHEMA_VERSION),
            app_version: Some("nightly".to_string()),
            ..Default::default()
        };
        assert!(!profile_is_newer_than_app(&unparseable, TEST_APP_VERSION));
    }
}
