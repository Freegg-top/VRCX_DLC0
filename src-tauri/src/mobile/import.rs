//! 从桌面库导入历史数据（移动端第 6 波）——壳层薄命令。
//!
//! ## 场景
//! 用户在 PC 上已有 `VRCX_DLC0.sqlite3`（好友分组、备注、浏览历史、动态等），
//! 想在手机上接着用。**只带历史数据**：桌面的 cookie / 密码按机器码加密
//! （`enc1:`），安卓的解密密钥不同，解不开，导入后按「无会话」处理，用户要重新登录。
//!
//! ## 分层
//! 巡检判定、备份、冲突检测、sidecar 搬移顺序、原子替换与回滚全部在
//! `vrcx_0_runtime_host_desktop::mobile_import` 的宿主门面里。这里只做壳层独有的
//! 三件事：
//! 1. 系统文件选择器（`tauri-plugin-dialog`）；
//! 2. `content://` → 暂存区的流式复制（`tauri-plugin-fs`，复制时算 sha256、限
//!    8 GiB，先写 `.partial` 再 rename）；
//! 3. 把门面结果逐字段映射成命令返回类型。
//!
//! 命令名 / 参数 / 返回形状都已被 `bindings.mobile.ts` 导出，改动会破坏前端契约，
//! 不要动。
//!
//! ## 为什么必须重启
//! 移动壳在启动时就打开了数据库（`AppState::new`），进程活着期间没有「关库」入口。
//! 因此宿主门面做的是「替换磁盘文件」而不是热切换：当前连接继续读写它持有的旧
//! inode，重启后才打开新库。前端必须在导入前登出、导入成功后立即重启应用——落盘
//! 成功时返回值里的 `requiresRestart` 恒为 `true`（有冲突且未确认时不会落盘，为
//! `false`）。

#![allow(non_snake_case)]

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions as FsOpenOptions};

use vrcx_0_runtime_host_desktop::mobile_import::{
    ProfileImportAccountSummary, ProfileImportApplyOutcome, ProfileImportConflict,
    ProfileImportInspectReport, ProfileImportStaging, StagedProfileImport,
    MAX_IMPORT_DATABASE_BYTES,
};

use crate::error::AppError;
use crate::state::AppState;

const COPY_BUFFER_BYTES: usize = 128 * 1024;

// ---------------------------------------------------------------------------
// 命令返回类型
// ---------------------------------------------------------------------------

/// 库里的一个账号（只给前端展示 userId / 显示名）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileImportAccount {
    pub user_id: String,
    pub display_name: String,
}

/// [`app__mobile_import_inspect`] 的返回。
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileImportInspection {
    pub file_name: String,
    pub size_bytes: u64,
    pub schema_version: Option<i64>,
    /// 桌面库记录的构建版本；当前桌面导出不一定写这个键，缺失为 `null`。
    pub app_version: Option<String>,
    pub accounts: Vec<MobileImportAccount>,
    pub table_count: i64,
    pub integrity_ok: bool,
    /// 库的 schema / 应用版本比本机新：不能导入（前端应禁用「导入」按钮）。
    pub newer_than_app: bool,
    /// 桌面按机器码加密的字段（cookie / 密码）存在，手机上解不开、导入后会被忽略。
    pub encrypted_fields_present: bool,
    /// 暂存副本的 sha256（十六进制小写）；确认导入时回传给 `apply` 做一致性校验。
    pub staged_sha256: String,
    /// 拒绝导入的原因（`null` 表示可以导入）。
    pub rejected_reason: Option<String>,
    /// 给用户看的提示（加密字段、需要重启等）。
    pub notes: Vec<String>,
}

/// 本地已登录账号与导入账号重叠的条目。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileImportAccountConflict {
    pub user_id: String,
    pub display_name: String,
    pub local_friend_count: i64,
    pub imported_friend_count: i64,
}

/// [`app__mobile_import_apply`] 的返回。
///
/// `ok = false` 只出现在「有账号冲突、用户还没确认」这一种情况：此时没有动任何
/// 文件，`conflicts` 非空，前端展示后带 `overwriteExistingAccounts = true` 再调一次。
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileImportApplyResult {
    pub ok: bool,
    pub imported_accounts: Vec<MobileImportAccount>,
    /// 备份目录（`<app_data_dir>/import-backup/<时间戳>/`）；还没有库可备份时为 `null`。
    pub backup_path: Option<String>,
    pub notes: Vec<String>,
    pub conflicts: Vec<MobileImportAccountConflict>,
    /// 导入成功后必须重启应用才会打开新库。
    pub requires_restart: bool,
}

// ---------------------------------------------------------------------------
// 命令
// ---------------------------------------------------------------------------

/// 选择一份桌面导出的 `.sqlite3` 并做只读巡检。
///
/// 返回 `null` 表示用户取消了选择。拒绝导入（损坏 / 非本应用库 / 版本更新）不是
/// 命令错误：返回完整巡检结果 + `rejectedReason`，让前端能显示具体原因。
#[tauri::command]
#[specta::specta]
pub async fn app__mobile_import_inspect(
    app: AppHandle,
) -> Result<Option<MobileImportInspection>, AppError> {
    ensure_android("app__mobile_import_inspect")?;
    tauri::async_runtime::spawn_blocking(move || inspect_flow(&app))
        .await
        .map_err(|error| AppError::Custom(format!("import inspection task failed: {error}")))?
}

/// 把已巡检的副本落盘成当前库。
///
/// `expected_sha256`：`inspect` 返回的 `stagedSha256`，回传后会在替换前重新核对；
/// `overwrite_existing_accounts`：本地已有同名账号时是否继续（默认拒绝并要求前端确认）。
#[tauri::command]
#[specta::specta]
pub async fn app__mobile_import_apply(
    app: AppHandle,
    expected_sha256: Option<String>,
    overwrite_existing_accounts: Option<bool>,
) -> Result<MobileImportApplyResult, AppError> {
    ensure_android("app__mobile_import_apply")?;
    let overwrite = overwrite_existing_accounts.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || apply_flow(&app, expected_sha256, overwrite))
        .await
        .map_err(|error| AppError::Custom(format!("import apply task failed: {error}")))?
}

// ---------------------------------------------------------------------------
// 命令实现
// ---------------------------------------------------------------------------

fn inspect_flow(app: &AppHandle) -> Result<Option<MobileImportInspection>, AppError> {
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Import a VRCX_DLC0 desktop database")
        .add_filter("VRCX_DLC0 database", &["sqlite3", "sqlite", "db"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let display_name = display_file_name(&picked);
    let state = app.state::<AppState>();
    let runtime_host = state.runtime_host();
    let staging = runtime_host.prepare_profile_import_staging()?;
    let staged = stage_selected_file(app, &picked, &staging)?;
    let report = runtime_host.inspect_profile_import(StagedProfileImport {
        path: &staged.path,
        file_name: &display_name,
        size_bytes: staged.size_bytes,
        sha256: &staged.sha256,
    })?;
    Ok(Some(MobileImportInspection::from(report)))
}

fn apply_flow(
    app: &AppHandle,
    expected_sha256: Option<String>,
    overwrite_existing_accounts: bool,
) -> Result<MobileImportApplyResult, AppError> {
    let state = app.state::<AppState>();
    let runtime_host = state.runtime_host();
    let staged_path = runtime_host.profile_import_staging().staged_path;
    let outcome = runtime_host.apply_profile_import(
        &staged_path,
        expected_sha256.as_deref(),
        overwrite_existing_accounts,
    )?;
    Ok(MobileImportApplyResult::from(outcome))
}

// ---------------------------------------------------------------------------
// 门面结果 → 命令返回类型
// ---------------------------------------------------------------------------

impl From<ProfileImportAccountSummary> for MobileImportAccount {
    fn from(account: ProfileImportAccountSummary) -> Self {
        Self {
            user_id: account.user_id,
            display_name: account.display_name,
        }
    }
}

impl From<ProfileImportConflict> for MobileImportAccountConflict {
    fn from(conflict: ProfileImportConflict) -> Self {
        Self {
            user_id: conflict.user_id,
            display_name: conflict.display_name,
            local_friend_count: conflict.local_friend_count,
            imported_friend_count: conflict.imported_friend_count,
        }
    }
}

impl From<ProfileImportInspectReport> for MobileImportInspection {
    fn from(report: ProfileImportInspectReport) -> Self {
        Self {
            file_name: report.file_name,
            size_bytes: report.size_bytes,
            schema_version: report.schema_version,
            app_version: report.app_version,
            accounts: report
                .accounts
                .into_iter()
                .map(MobileImportAccount::from)
                .collect(),
            table_count: report.table_count,
            integrity_ok: report.integrity_ok,
            newer_than_app: report.newer_than_app,
            encrypted_fields_present: report.encrypted_fields_present,
            staged_sha256: report.staged_sha256,
            rejected_reason: report.rejected_reason,
            notes: report.notes,
        }
    }
}

impl From<ProfileImportApplyOutcome> for MobileImportApplyResult {
    fn from(outcome: ProfileImportApplyOutcome) -> Self {
        Self {
            ok: outcome.requires_restart,
            imported_accounts: outcome
                .imported_accounts
                .into_iter()
                .map(MobileImportAccount::from)
                .collect(),
            backup_path: outcome
                .backup_dir
                .as_ref()
                .map(|path| path.to_string_lossy().into_owned()),
            notes: outcome.notes,
            conflicts: outcome
                .conflicts
                .into_iter()
                .map(MobileImportAccountConflict::from)
                .collect(),
            requires_restart: outcome.requires_restart,
        }
    }
}

// ---------------------------------------------------------------------------
// 选择 + 暂存复制
// ---------------------------------------------------------------------------

struct StagedFile {
    path: PathBuf,
    size_bytes: u64,
    sha256: String,
}

/// 把用户选中的文件（安卓上是 `content://` URI）流式复制到暂存目录。
fn stage_selected_file(
    app: &AppHandle,
    picked: &FilePath,
    staging: &ProfileImportStaging,
) -> Result<StagedFile, AppError> {
    let staged_path = staging.staged_path.clone();
    let partial_path = staging.partial_path.clone();
    let mut source = {
        let mut options = FsOpenOptions::new();
        options.read(true);
        app.fs().open(picked.clone(), options).map_err(|error| {
            AppError::Custom(format!("failed to open the selected file: {error}"))
        })?
    };

    let copy_result = (|| -> Result<(u64, String), AppError> {
        let mut output = std::fs::File::create(&partial_path)?;
        let mut hasher = Sha256::new();
        let mut buffer = [0_u8; COPY_BUFFER_BYTES];
        let mut total = 0_u64;
        loop {
            let read = source.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            total = total
                .checked_add(read as u64)
                .ok_or_else(|| AppError::Custom("The selected file is too large.".to_string()))?;
            if total > MAX_IMPORT_DATABASE_BYTES {
                return Err(AppError::Custom(format!(
                    "The selected file is larger than the supported limit ({} bytes).",
                    MAX_IMPORT_DATABASE_BYTES
                )));
            }
            output.write_all(&buffer[..read])?;
            hasher.update(&buffer[..read]);
        }
        output.sync_all()?;
        Ok((total, hex_lower(&hasher.finalize())))
    })();

    let (size_bytes, sha256) = match copy_result {
        Ok(result) => result,
        Err(error) => {
            let _ = std::fs::remove_file(&partial_path);
            return Err(error);
        }
    };
    if size_bytes == 0 {
        let _ = std::fs::remove_file(&partial_path);
        return Err(AppError::Custom("The selected file is empty.".to_string()));
    }
    if let Err(error) = std::fs::rename(&partial_path, &staged_path) {
        let _ = std::fs::remove_file(&partial_path);
        return Err(AppError::Custom(format!(
            "failed to stage the selected file: {error}"
        )));
    }
    sync_parent_directory(&staged_path);
    tracing::info!(
        bytes = size_bytes,
        %sha256,
        "staged a desktop database for the mobile import"
    );
    Ok(StagedFile {
        path: staged_path,
        size_bytes,
        sha256,
    })
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        output.push_str(&format!("{byte:02x}"));
    }
    output
}

fn display_file_name(picked: &FilePath) -> String {
    match picked {
        FilePath::Path(path) => path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "VRCX_DLC0.sqlite3".to_string()),
        FilePath::Url(url) => url
            .path_segments()
            .and_then(|mut segments| segments.next_back())
            .map(|name| name.to_string())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "VRCX_DLC0.sqlite3".to_string()),
    }
}

fn ensure_android(command: &str) -> Result<(), AppError> {
    if cfg!(target_os = "android") {
        Ok(())
    } else {
        Err(AppError::Custom(format!(
            "{command} is only available on Android."
        )))
    }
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
