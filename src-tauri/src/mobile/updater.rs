//! 移动端 APK 应用内更新：清单 / 下载 / 校验 / 安装。
//!
//! 桌面走 `tauri-plugin-updater`（NSIS 安装包，minisign 签名，清单地址在
//! `tauri.conf.json` 的 `plugins.updater.endpoints`）。安卓没有这条路径，这里是
//! 移动端自己的最小实现：
//!
//! 1. **清单**：GET 一份 `latest_android.json`，字段
//!    `{ version, versionCode, url, sha256, minSdk, notes, publishedAt }`（可选
//!    `package`）。地址默认 [`DEFAULT_MANIFEST_URL`]，可用环境变量
//!    [`MANIFEST_URL_ENV`]、`<app_data_dir>/mobile-update.json` 的 `manifestUrl`，
//!    或命令参数覆盖——不写死在代码里。
//! 2. **认不出就明说**：清单不是 JSON / 版本不是 semver / versionCode 非法 /
//!    URL 不是 https（调试回环允许 http）/ sha256 不是 64 位十六进制 / `package`
//!    写了别的应用，都返回 `recognized: false` + 原因，**不会**谎报「没有更新」。
//! 3. **版本比较**：`version` 按 semver 比较；相同版本再比 `versionCode`。
//!    当前 `versionCode` 由 `CARGO_PKG_VERSION` 按 Tauri 的安卓规则换算
//!    （`major * 1_000_000 + minor * 1_000 + patch`，与 `tauri.properties` 里的
//!    `tauri.android.versionCode` 一致）。
//! 4. **下载**：流式写到 `<app_cache_dir>/updates/`，进度走 `mobileUpdateProgress`
//!    事件（`started` / `progress` / `finished` / `failed`），可取消；结束时校验
//!    sha256，不一致就删文件并报错。安装前还会再算一遍（防止文件被替换）。
//! 5. **安装**：纯 Rust 打不开系统安装器，安卓侧需要
//!    `REQUEST_INSTALL_PACKAGES` + `FileProvider` + 一段 Kotlin（
//!    `MobileUpdateInstaller.launchInstaller`），Rust 通过 JNI 调它（写法和
//!    `mobile::launch_intent` 一致）。Kotlin / Manifest 片段由主会话合进
//!    `agents-work/android-setup/patch-android-debug.mjs`。
//!
//! 失败点与表现：
//! - 清单请求失败 / 非 2xx / 超时 → 命令错误（`recognized: false` 不适用于网络层）；
//! - 清单认不出 → `recognized: false` + `recognizedReason`，`updateAvailable: false`；
//! - 下载被取消 → 半截文件删除，`failed` 事件带 `message: "cancelled"`，命令报错；
//! - sha256 / 大小不符 → 文件删除，`failed` 事件 + 命令报「Update artifact is invalid」；
//! - 安装器没权限 → Kotlin 侧打开「安装未知应用」设置页，返回
//!   `permissionRequired: true`（不是命令错误）；
//! - 非安卓目标 → 三条命令都返回「only available on Android」。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use vrcx_0_application_core::{
    Error as ApplicationError, UpdaterCheckRequest, UpdaterDownloadOutcome, UpdaterInstallHandle,
    UpdaterMetadata, UpdaterPort, UpdaterProgressCallback,
};

use crate::error::AppError;

/// 默认清单地址（Cloudflare 镜像上的移动端发布清单）。覆盖方式见模块文档。
pub const DEFAULT_MANIFEST_URL: &str = "https://dl.bgsxbz.com/vrcx/latest_android.json";

/// 覆盖清单地址的环境变量（调试 / 灰度用，不改代码）。
pub const MANIFEST_URL_ENV: &str = "VRCX_0_MOBILE_UPDATE_MANIFEST_URL";

/// `<app_data_dir>` 下可覆盖清单地址的配置文件（`{ "manifestUrl": "..." }`）。
pub const MANIFEST_CONFIG_FILE: &str = "mobile-update.json";

/// 下载进度事件名（前端 `listen('mobileUpdateProgress', ...)`）。
pub const PROGRESS_EVENT: &str = "mobileUpdateProgress";

/// 本应用的安卓包名（`tauri.conf.json` 的 identifier 在 Gradle 里落成这个
/// applicationId；`MainActivity.kt` / `MobileUpdateInstaller.kt` 同包）。
pub const ANDROID_APPLICATION_ID: &str = "com.vrcx_dlc0.app";

/// 与 Kotlin 侧 `MobileUpdateInstaller` 约定的返回码。
const INSTALL_RESULT_STARTED: i32 = 0;
const INSTALL_RESULT_PERMISSION_REQUIRED: i32 = 1;
const INSTALL_RESULT_FILE_MISSING: i32 = 2;

const UPDATES_DIRECTORY: &str = "updates";
const MANIFEST_BYTES_LIMIT: u64 = 256 * 1024;
const HASH_BUFFER_BYTES: usize = 128 * 1024;
const PROGRESS_MIN_BYTES: u64 = 512 * 1024;
const PROGRESS_MIN_INTERVAL: Duration = Duration::from_millis(200);
const INSTALL_JNI_TIMEOUT: Duration = Duration::from_secs(15);

// ---------------------------------------------------------------------------
// 清单
// ---------------------------------------------------------------------------

/// 移动端发布清单。
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileUpdateManifest {
    pub version: String,
    pub version_code: i64,
    pub url: String,
    pub sha256: String,
    #[serde(default)]
    pub min_sdk: Option<i64>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub published_at: Option<String>,
    /// 可选：清单声明自己属于哪个安卓包名，写了就必须和 [`ANDROID_APPLICATION_ID`]
    /// 一致，否则视为「不是我们的发行版」。
    #[serde(default)]
    pub package: Option<String>,
}

/// 给前端的清单摘要（只含校验过的字段）。
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileUpdateManifestInfo {
    pub version: String,
    pub version_code: i64,
    pub url: String,
    pub sha256: String,
    pub min_sdk: Option<i64>,
    pub notes: Option<String>,
    pub published_at: Option<String>,
}

impl MobileUpdateManifestInfo {
    fn from_manifest(manifest: &MobileUpdateManifest) -> Self {
        Self {
            version: manifest.version.clone(),
            version_code: manifest.version_code,
            url: manifest.url.clone(),
            sha256: manifest.sha256.to_ascii_lowercase(),
            min_sdk: manifest.min_sdk,
            notes: manifest.notes.clone(),
            published_at: manifest.published_at.clone(),
        }
    }
}

/// 清单解析结论。`recognized == false` 一定带 `reason`，前端要显式展示，
/// 不能当成「已是最新」。
#[derive(Clone, Debug)]
pub struct ManifestAnalysis {
    pub recognized: bool,
    pub reason: Option<String>,
    pub manifest: Option<MobileUpdateManifest>,
}

impl ManifestAnalysis {
    fn unrecognized(reason: impl Into<String>) -> Self {
        Self {
            recognized: false,
            reason: Some(reason.into()),
            manifest: None,
        }
    }
}

/// 解析并校验清单原文。纯函数（可单测）。
pub fn analyze_manifest(raw: &str) -> ManifestAnalysis {
    let manifest: MobileUpdateManifest = match serde_json::from_str(raw) {
        Ok(manifest) => manifest,
        Err(error) => {
            return ManifestAnalysis::unrecognized(format!(
                "The manifest is not a VRCX_DLC0 Android manifest: {error}"
            ))
        }
    };
    if let Err(reason) = validate_manifest(&manifest) {
        return ManifestAnalysis::unrecognized(reason);
    }
    ManifestAnalysis {
        recognized: true,
        reason: None,
        manifest: Some(manifest),
    }
}

fn validate_manifest(manifest: &MobileUpdateManifest) -> Result<(), String> {
    if semver::Version::parse(manifest.version.trim()).is_err() {
        return Err(format!(
            "The manifest version '{}' is not a semantic version.",
            manifest.version
        ));
    }
    if manifest.version_code <= 0 {
        return Err(format!(
            "The manifest versionCode {} is not a positive integer.",
            manifest.version_code
        ));
    }
    if !is_acceptable_download_url(&manifest.url) {
        return Err(format!(
            "The manifest download URL '{}' must be https (http is only accepted for loopback debug servers).",
            manifest.url
        ));
    }
    if !is_sha256_hex(&manifest.sha256) {
        return Err("The manifest sha256 is not a 64 character hexadecimal digest.".to_string());
    }
    if let Some(min_sdk) = manifest.min_sdk {
        if min_sdk <= 0 {
            return Err(format!("The manifest minSdk {min_sdk} is not valid."));
        }
    }
    if let Some(package) = manifest.package.as_deref() {
        let package = package.trim();
        if !package.is_empty() && package != ANDROID_APPLICATION_ID {
            return Err(format!(
                "The manifest targets the package '{package}', not {ANDROID_APPLICATION_ID}."
            ));
        }
    }
    Ok(())
}

fn is_acceptable_download_url(url: &str) -> bool {
    let url = url.trim();
    if url.starts_with("https://") {
        return true;
    }
    let Some(rest) = url.strip_prefix("http://") else {
        return false;
    };
    let host = rest
        .split(['/', ':', '?', '#'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        host.as_str(),
        "127.0.0.1" | "localhost" | "10.0.2.2" | "[::1]"
    )
}

fn is_sha256_hex(value: &str) -> bool {
    let value = value.trim();
    value.len() == 64 && value.chars().all(|ch| ch.is_ascii_hexdigit())
}

/// 当前构建的安卓 versionCode（Tauri 的规则：`major*10^6 + minor*10^3 + patch`）。
///
/// 与 `tauri android init` 写进 `app/tauri.properties` 的
/// `tauri.android.versionCode` 相同（例如 2.37.3 → 2037003）。
pub fn version_code_from_semver(version: &str) -> Option<i64> {
    let version = semver::Version::parse(version.trim()).ok()?;
    let major = i64::try_from(version.major).ok()?;
    let minor = i64::try_from(version.minor).ok()?;
    let patch = i64::try_from(version.patch).ok()?;
    if minor >= 1_000 || patch >= 1_000 {
        return None;
    }
    Some(major * 1_000_000 + minor * 1_000 + patch)
}

/// 清单版本是否比当前构建新。
pub fn manifest_is_newer(
    current_version: &str,
    current_version_code: i64,
    manifest: &MobileUpdateManifest,
) -> bool {
    let Ok(current) = semver::Version::parse(current_version.trim()) else {
        return false;
    };
    let Ok(published) = semver::Version::parse(manifest.version.trim()) else {
        return false;
    };
    if published > current {
        return true;
    }
    if published < current {
        return false;
    }
    manifest.version_code > current_version_code
}

pub fn current_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub fn current_app_version_code() -> i64 {
    version_code_from_semver(env!("CARGO_PKG_VERSION")).unwrap_or(0)
}

// ---------------------------------------------------------------------------
// 清单地址解析
// ---------------------------------------------------------------------------

/// 解析清单地址：命令参数 > 环境变量 > `mobile-update.json` > 默认值。
pub fn resolve_manifest_url(app: &AppHandle, requested: Option<&str>) -> String {
    if let Some(requested) = requested.map(str::trim).filter(|url| !url.is_empty()) {
        return requested.to_string();
    }
    if let Ok(from_env) = std::env::var(MANIFEST_URL_ENV) {
        let from_env = from_env.trim();
        if !from_env.is_empty() {
            return from_env.to_string();
        }
    }
    if let Some(from_file) = manifest_url_from_config_file(app) {
        return from_file;
    }
    DEFAULT_MANIFEST_URL.to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManifestUrlConfig {
    manifest_url: Option<String>,
}

fn manifest_url_from_config_file(app: &AppHandle) -> Option<String> {
    let path = app.path().app_data_dir().ok()?.join(MANIFEST_CONFIG_FILE);
    let raw = std::fs::read_to_string(&path).ok()?;
    match serde_json::from_str::<ManifestUrlConfig>(&raw) {
        Ok(config) => config
            .manifest_url
            .map(|url| url.trim().to_string())
            .filter(|url| !url.is_empty()),
        Err(error) => {
            tracing::warn!(%error, path = %path.display(), "ignored an unreadable mobile update config file");
            None
        }
    }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(format!(
                "VRCX_DLC0/{} (mobile; +https://github.com/vrcx-dlc0)",
                env!("CARGO_PKG_VERSION")
            ))
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|error| {
                tracing::error!(%error, "failed to build the mobile updater HTTP client");
                reqwest::Client::new()
            })
    })
}

fn download_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(format!(
                "VRCX_DLC0/{} (mobile; +https://github.com/vrcx-dlc0)",
                env!("CARGO_PKG_VERSION")
            ))
            .connect_timeout(Duration::from_secs(20))
            // 整个下载的上限：APK 几十 MB，30 分钟足够；超时按失败处理，不会无限挂着。
            .timeout(Duration::from_secs(30 * 60))
            .build()
            .unwrap_or_else(|error| {
                tracing::error!(%error, "failed to build the mobile updater download client");
                reqwest::Client::new()
            })
    })
}

async fn fetch_manifest_raw(url: &str) -> Result<String, AppError> {
    let response = http_client()
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|error| {
            AppError::Custom(format!(
                "failed to fetch the update manifest from {url}: {error}"
            ))
        })?;
    let response = response.error_for_status().map_err(|error| {
        AppError::Custom(format!("the update manifest request failed: {error}"))
    })?;
    if let Some(length) = response.content_length() {
        if length > MANIFEST_BYTES_LIMIT {
            return Err(AppError::Custom(format!(
                "The update manifest is larger than {MANIFEST_BYTES_LIMIT} bytes."
            )));
        }
    }
    let bytes = response.bytes().await.map_err(|error| {
        AppError::Custom(format!("failed to read the update manifest: {error}"))
    })?;
    if bytes.len() as u64 > MANIFEST_BYTES_LIMIT {
        return Err(AppError::Custom(format!(
            "The update manifest is larger than {MANIFEST_BYTES_LIMIT} bytes."
        )));
    }
    String::from_utf8(bytes.to_vec()).map_err(|error| {
        AppError::Custom(format!("The update manifest is not valid UTF-8: {error}"))
    })
}

// ---------------------------------------------------------------------------
// 检查
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileUpdateCheckResult {
    /// 清单是否被认成「我们的安卓发行版」。`false` 时前端要显示 `recognizedReason`，
    /// 不能当成「没有更新」。
    pub recognized: bool,
    pub recognized_reason: Option<String>,
    pub update_available: bool,
    pub current_version: String,
    pub current_version_code: i64,
    pub manifest_url: String,
    pub manifest: Option<MobileUpdateManifestInfo>,
    /// 设备 SDK（`Build.VERSION.SDK_INT`）；读不到为 `null`。
    pub device_sdk: Option<i64>,
    /// 清单 `minSdk` 与设备 SDK 的比较；任一侧缺失为 `null`。
    pub min_sdk_satisfied: Option<bool>,
}

pub async fn check(
    app: &AppHandle,
    requested_manifest_url: Option<String>,
) -> Result<MobileUpdateCheckResult, AppError> {
    let manifest_url = resolve_manifest_url(app, requested_manifest_url.as_deref());
    let raw = fetch_manifest_raw(&manifest_url).await?;
    let analysis = analyze_manifest(&raw);
    let current_version = current_app_version();
    let current_version_code = current_app_version_code();
    // `Build.VERSION.SDK_INT` 要走 JNI 投递到 UI 线程并等回包：放到阻塞线程池，
    // 别占着 async 运行时的工作线程。
    let sdk_app = app.clone();
    let device_sdk = tauri::async_runtime::spawn_blocking(move || read_device_sdk(&sdk_app))
        .await
        .ok()
        .flatten();
    let Some(manifest) = analysis.manifest else {
        return Ok(MobileUpdateCheckResult {
            recognized: false,
            recognized_reason: analysis.reason,
            update_available: false,
            current_version,
            current_version_code,
            manifest_url,
            manifest: None,
            device_sdk,
            min_sdk_satisfied: None,
        });
    };
    let update_available = manifest_is_newer(&current_version, current_version_code, &manifest);
    let min_sdk_satisfied = match (manifest.min_sdk, device_sdk) {
        (Some(required), Some(device)) => Some(device >= required),
        _ => None,
    };
    tracing::info!(
        manifest_url,
        version = %manifest.version,
        version_code = manifest.version_code,
        current_version,
        current_version_code,
        update_available,
        "checked the mobile update manifest"
    );
    Ok(MobileUpdateCheckResult {
        recognized: true,
        recognized_reason: None,
        update_available,
        current_version,
        current_version_code,
        manifest_url,
        manifest: Some(MobileUpdateManifestInfo::from_manifest(&manifest)),
        device_sdk,
        min_sdk_satisfied,
    })
}

// ---------------------------------------------------------------------------
// 下载
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum MobileUpdatePhase {
    Started,
    Progress,
    Finished,
    Failed,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileUpdateProgressPayload {
    pub phase: MobileUpdatePhase,
    pub received_bytes: u64,
    pub total_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileUpdateDownloadResult {
    pub path: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub version: String,
    pub version_code: i64,
}

#[derive(Clone, Debug)]
struct DownloadedUpdate {
    path: PathBuf,
    size_bytes: u64,
    sha256: String,
    version: String,
    version_code: i64,
}

struct ActiveDownloadSlot {
    token: u64,
    cancel: Arc<AtomicBool>,
}

static DOWNLOAD_SLOT: Mutex<Option<ActiveDownloadSlot>> = Mutex::new(None);
static DOWNLOAD_SEQUENCE: AtomicU64 = AtomicU64::new(0);
static DOWNLOADED_UPDATE: Mutex<Option<DownloadedUpdate>> = Mutex::new(None);

struct DownloadRegistration {
    token: u64,
    cancel: Arc<AtomicBool>,
}

impl DownloadRegistration {
    fn register() -> Result<Self, AppError> {
        let mut slot = DOWNLOAD_SLOT
            .lock()
            .map_err(|_| AppError::Custom("The update download state is poisoned.".to_string()))?;
        if slot.is_some() {
            return Err(AppError::Custom(
                "An update download is already running.".to_string(),
            ));
        }
        let token = DOWNLOAD_SEQUENCE.fetch_add(1, Ordering::SeqCst) + 1;
        let cancel = Arc::new(AtomicBool::new(false));
        *slot = Some(ActiveDownloadSlot {
            token,
            cancel: cancel.clone(),
        });
        Ok(Self { token, cancel })
    }
}

impl Drop for DownloadRegistration {
    fn drop(&mut self) {
        if let Ok(mut slot) = DOWNLOAD_SLOT.lock() {
            if slot.as_ref().map(|active| active.token) == Some(self.token) {
                *slot = None;
            }
        }
    }
}

/// 取消正在进行的下载（返回是否真的取消了一个）。
pub fn cancel_active_download() -> bool {
    match DOWNLOAD_SLOT.lock() {
        Ok(slot) => match slot.as_ref() {
            Some(active) => {
                active.cancel.store(true, Ordering::SeqCst);
                true
            }
            None => false,
        },
        Err(_) => false,
    }
}

fn emit_progress(app: &AppHandle, payload: MobileUpdateProgressPayload) {
    if let Err(error) = app.emit(PROGRESS_EVENT, payload) {
        tracing::debug!(%error, "failed to emit the mobile update progress event");
    }
}

fn failed_progress(app: &AppHandle, received: u64, total: Option<u64>, message: String) {
    emit_progress(
        app,
        MobileUpdateProgressPayload {
            phase: MobileUpdatePhase::Failed,
            received_bytes: received,
            total_bytes: total,
            message: Some(message),
        },
    );
}

/// 下载并校验清单里的新 APK。返回落盘路径与摘要（供安装复用）。
///
/// 不信任渲染层传来的 URL / 摘要：这里重新拉一次清单，以清单为准。
pub async fn download(
    app: &AppHandle,
    requested_manifest_url: Option<String>,
) -> Result<MobileUpdateDownloadResult, AppError> {
    let registration = DownloadRegistration::register()?;
    let manifest_url = resolve_manifest_url(app, requested_manifest_url.as_deref());
    let raw = fetch_manifest_raw(&manifest_url).await?;
    let analysis = analyze_manifest(&raw);
    let manifest = analysis.manifest.ok_or_else(|| {
        AppError::Custom(analysis.reason.unwrap_or_else(|| {
            "The update manifest is not a VRCX_DLC0 Android manifest.".to_string()
        }))
    })?;
    let current_version = current_app_version();
    let current_version_code = current_app_version_code();
    if !manifest_is_newer(&current_version, current_version_code, &manifest) {
        return Err(AppError::Custom(format!(
            "The published build {} ({}) is not newer than the installed app {} ({}).",
            manifest.version, manifest.version_code, current_version, current_version_code
        )));
    }

    let updates_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| {
            AppError::Custom(format!("failed to resolve the cache directory: {error}"))
        })?
        .join(UPDATES_DIRECTORY);
    tokio::fs::create_dir_all(&updates_dir).await?;
    let file_name = format!(
        "VRCX_DLC0-{}-{}.apk",
        sanitize_version(&manifest.version),
        manifest.version_code
    );
    let final_path = updates_dir.join(file_name);
    let partial_path = final_path.with_extension("apk.partial");
    let _ = tokio::fs::remove_file(&partial_path).await;

    let response = download_client()
        .get(manifest.url.trim())
        .send()
        .await
        .map_err(|error| {
            AppError::Custom(format!(
                "failed to start the APK download from {}: {error}",
                manifest.url
            ))
        })?;
    let response = response
        .error_for_status()
        .map_err(|error| AppError::Custom(format!("the APK download request failed: {error}")))?;
    let total_bytes = response.content_length();

    emit_progress(
        app,
        MobileUpdateProgressPayload {
            phase: MobileUpdatePhase::Started,
            received_bytes: 0,
            total_bytes,
            message: None,
        },
    );

    let write_result = stream_response_to_file(
        app,
        response,
        &partial_path,
        total_bytes,
        &registration.cancel,
    )
    .await;
    let received_bytes = match write_result {
        Ok(bytes) => bytes,
        Err(error) => {
            let _ = tokio::fs::remove_file(&partial_path).await;
            failed_progress(app, 0, total_bytes, error.to_string());
            return Err(error);
        }
    };

    if let Err(error) = verify_downloaded_apk(&partial_path, &manifest, received_bytes, total_bytes)
    {
        let _ = tokio::fs::remove_file(&partial_path).await;
        failed_progress(app, received_bytes, total_bytes, error.to_string());
        return Err(error);
    }
    if let Err(error) = tokio::fs::rename(&partial_path, &final_path).await {
        let _ = tokio::fs::remove_file(&partial_path).await;
        let message = format!(
            "failed to move the downloaded APK into place ({}): {error}",
            final_path.display()
        );
        failed_progress(app, received_bytes, total_bytes, message.clone());
        return Err(AppError::Custom(message));
    }

    let sha256 = manifest.sha256.to_ascii_lowercase();
    emit_progress(
        app,
        MobileUpdateProgressPayload {
            phase: MobileUpdatePhase::Finished,
            received_bytes,
            total_bytes: Some(total_bytes.unwrap_or(received_bytes)),
            message: None,
        },
    );
    let downloaded = DownloadedUpdate {
        path: final_path.clone(),
        size_bytes: received_bytes,
        sha256: sha256.clone(),
        version: manifest.version.clone(),
        version_code: manifest.version_code,
    };
    if let Ok(mut slot) = DOWNLOADED_UPDATE.lock() {
        *slot = Some(downloaded);
    }
    tracing::info!(
        path = %final_path.display(),
        bytes = received_bytes,
        %sha256,
        "downloaded a mobile update APK"
    );
    Ok(MobileUpdateDownloadResult {
        path: final_path.to_string_lossy().into_owned(),
        size_bytes: received_bytes,
        sha256,
        version: manifest.version,
        version_code: manifest.version_code,
    })
}

async fn stream_response_to_file(
    app: &AppHandle,
    mut response: reqwest::Response,
    partial_path: &Path,
    total_bytes: Option<u64>,
    cancel: &AtomicBool,
) -> Result<u64, AppError> {
    use tokio::io::AsyncWriteExt;

    let mut file = tokio::fs::File::create(partial_path)
        .await
        .map_err(|error| {
            AppError::Custom(format!(
                "failed to create {}: {error}",
                partial_path.display()
            ))
        })?;
    let mut received = 0_u64;
    let mut last_emitted = 0_u64;
    let mut last_emitted_at = Instant::now();

    loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = file.flush().await;
            drop(file);
            return Err(AppError::Custom(
                "The update download was cancelled.".to_string(),
            ));
        }
        let chunk = match response.chunk().await {
            Ok(chunk) => chunk,
            Err(error) => {
                return Err(AppError::Custom(format!(
                    "the APK download failed after {received} bytes: {error}"
                )))
            }
        };
        let Some(chunk) = chunk else {
            break;
        };
        file.write_all(&chunk).await.map_err(|error| {
            AppError::Custom(format!("failed to write the APK to disk: {error}"))
        })?;
        received = received.saturating_add(chunk.len() as u64);
        if received.saturating_sub(last_emitted) >= PROGRESS_MIN_BYTES
            || last_emitted_at.elapsed() >= PROGRESS_MIN_INTERVAL
        {
            last_emitted = received;
            last_emitted_at = Instant::now();
            emit_progress(
                app,
                MobileUpdateProgressPayload {
                    phase: MobileUpdatePhase::Progress,
                    received_bytes: received,
                    total_bytes,
                    message: None,
                },
            );
        }
    }
    file.flush()
        .await
        .map_err(|error| AppError::Custom(format!("failed to flush the APK: {error}")))?;
    file.sync_all()
        .await
        .map_err(|error| AppError::Custom(format!("failed to sync the APK: {error}")))?;
    Ok(received)
}

fn verify_downloaded_apk(
    path: &Path,
    manifest: &MobileUpdateManifest,
    received_bytes: u64,
    total_bytes: Option<u64>,
) -> Result<(), AppError> {
    if let Some(total) = total_bytes {
        if received_bytes != total {
            return Err(AppError::UpdateArtifactInvalid(format!(
                "the APK is {received_bytes} bytes but the server announced {total}"
            )));
        }
    }
    let (actual_sha256, actual_bytes) = hash_file(path)?;
    if actual_bytes != received_bytes {
        return Err(AppError::UpdateArtifactInvalid(
            "the APK size changed while it was being verified".to_string(),
        ));
    }
    if !actual_sha256.eq_ignore_ascii_case(manifest.sha256.trim()) {
        return Err(AppError::UpdateArtifactInvalid(format!(
            "sha256 mismatch: expected {}, got {actual_sha256}",
            manifest.sha256
        )));
    }
    Ok(())
}

fn sanitize_version(version: &str) -> String {
    version
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

fn hash_file(path: &Path) -> Result<(String, u64), AppError> {
    use std::io::Read;

    let mut file = std::fs::File::open(path)
        .map_err(|error| AppError::Custom(format!("failed to open {}: {error}", path.display())))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; HASH_BUFFER_BYTES];
    let mut total = 0_u64;
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| AppError::Custom(format!("failed to read the APK: {error}")))?;
        if read == 0 {
            break;
        }
        total += read as u64;
        hasher.update(&buffer[..read]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        hex.push_str(&format!("{byte:02x}"));
    }
    Ok((hex, total))
}

// ---------------------------------------------------------------------------
// 安装
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileUpdateInstallResult {
    /// 系统安装器已经拉起。
    pub started: bool,
    /// 缺少「安装未知应用」权限：Kotlin 侧已经打开系统设置页，用户授权后重试。
    pub permission_required: bool,
    pub message: Option<String>,
}

/// 拉起系统安装器安装已下载的 APK。
pub fn install(app: &AppHandle) -> Result<MobileUpdateInstallResult, AppError> {
    let downloaded = DOWNLOADED_UPDATE
        .lock()
        .ok()
        .and_then(|slot| slot.clone())
        .ok_or_else(|| {
            AppError::Custom(
                "No downloaded update is available; download the APK first.".to_string(),
            )
        })?;
    if !downloaded.path.is_file() {
        clear_downloaded_update();
        return Err(AppError::Custom(format!(
            "The downloaded APK is missing: {}",
            downloaded.path.display()
        )));
    }
    let (actual_sha256, actual_bytes) = hash_file(&downloaded.path)?;
    if actual_bytes != downloaded.size_bytes
        || !actual_sha256.eq_ignore_ascii_case(&downloaded.sha256)
    {
        clear_downloaded_update();
        let _ = std::fs::remove_file(&downloaded.path);
        return Err(AppError::UpdateArtifactInvalid(
            "the downloaded APK no longer matches the verified digest".to_string(),
        ));
    }
    install_apk(app, &downloaded.path)
}

fn clear_downloaded_update() {
    if let Ok(mut slot) = DOWNLOADED_UPDATE.lock() {
        *slot = None;
    }
}

#[cfg(not(target_os = "android"))]
fn install_apk(_app: &AppHandle, _path: &Path) -> Result<MobileUpdateInstallResult, AppError> {
    Err(AppError::Custom(
        "APK installation is only available on Android.".to_string(),
    ))
}

#[cfg(target_os = "android")]
fn install_apk(app: &AppHandle, path: &Path) -> Result<MobileUpdateInstallResult, AppError> {
    let window = app.get_webview_window("main").ok_or_else(|| {
        AppError::Custom("The main window is missing; cannot reach the Android installer.".into())
    })?;
    let apk_path = path.to_string_lossy().into_owned();
    let (tx, rx) = std::sync::mpsc::channel::<Result<i32, String>>();
    window
        .with_webview(move |webview| {
            webview.jni_handle().exec(move |env, activity, _webview| {
                // wry 0.58 用的是 jni 0.21，本 crate 依赖 0.22；闭包里只做方法调用，
                // 返回值以纯 Rust 值（i32 / String）回传。
                let result: Result<i32, String> = (|| {
                    // 通过 **Activity 实例** 调 `MainActivity.launchUpdateInstaller`
                    // （它再转给 `MobileUpdateInstaller`）：不查类。wry 的回调跑在没有
                    // Java 栈帧的原生线程上，JNI 的 `FindClass` / `call_static_method(&str)`
                    // 这时只用 boot class loader，找不到应用自己的类——实测直接
                    // `NoClassDefFoundError` 把应用带崩。与 `launch_intent.rs` 同一写法。
                    let path_string = env
                        .new_string(apk_path.as_str())
                        .map_err(|error| format!("new_string(apkPath): {error}"))?;
                    let output = env
                        .call_method(
                            activity,
                            "launchUpdateInstaller",
                            "(Ljava/lang/String;)I",
                            &[(&path_string).into()],
                        )
                        .map_err(|error| format!("MainActivity.launchUpdateInstaller: {error}"))?;
                    output
                        .i()
                        .map_err(|error| format!("launchUpdateInstaller result type: {error}"))
                })();
                if result.is_err() {
                    // JNI 调用失败时 Java 异常还挂着；不清掉的话控制权一回到 Java
                    // 就会在主线程抛出来（实测 FATAL EXCEPTION: main）。
                    let _ = env.exception_clear();
                }
                let _ = tx.send(result);
            });
        })
        .map_err(|error| {
            AppError::Custom(format!(
                "failed to dispatch the APK install intent: {error}"
            ))
        })?;
    let code = match rx.recv_timeout(INSTALL_JNI_TIMEOUT) {
        Ok(Ok(code)) => code,
        Ok(Err(error)) => {
            return Err(AppError::Custom(format!(
                "failed to launch the Android installer: {error}"
            )))
        }
        Err(error) => {
            return Err(AppError::Custom(format!(
                "timed out launching the Android installer: {error}"
            )))
        }
    };
    match code {
        INSTALL_RESULT_STARTED => Ok(MobileUpdateInstallResult {
            started: true,
            permission_required: false,
            message: None,
        }),
        INSTALL_RESULT_PERMISSION_REQUIRED => Ok(MobileUpdateInstallResult {
            started: false,
            permission_required: true,
            message: Some("Allow this app to install unknown apps, then try again.".to_string()),
        }),
        INSTALL_RESULT_FILE_MISSING => Err(AppError::Custom(
            "The installer could not read the downloaded APK.".to_string(),
        )),
        other => Err(AppError::Custom(format!(
            "The Android installer returned an unexpected code: {other}"
        ))),
    }
}

// ---------------------------------------------------------------------------
// 读设备 SDK（安卓）
// ---------------------------------------------------------------------------

#[cfg(not(target_os = "android"))]
pub(crate) fn read_device_sdk(_app: &AppHandle) -> Option<i64> {
    None
}

#[cfg(target_os = "android")]
pub(crate) fn read_device_sdk(app: &AppHandle) -> Option<i64> {
    let window = app.get_webview_window("main")?;
    let (tx, rx) = std::sync::mpsc::channel::<Result<i64, String>>();
    let dispatched = window.with_webview(move |webview| {
        webview.jni_handle().exec(move |env, _activity, _webview| {
            let result: Result<i64, String> = (|| {
                let value = env
                    .get_static_field("android/os/Build$VERSION", "SDK_INT", "I")
                    .map_err(|error| format!("Build.VERSION.SDK_INT: {error}"))?;
                value
                    .i()
                    .map(i64::from)
                    .map_err(|error| format!("Build.VERSION.SDK_INT type: {error}"))
            })();
            let _ = tx.send(result);
        });
    });
    if let Err(error) = dispatched {
        tracing::warn!(%error, "failed to read the Android SDK level");
        return None;
    }
    match rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(sdk)) => Some(sdk),
        Ok(Err(error)) => {
            tracing::warn!(%error, "failed to read the Android SDK level");
            None
        }
        Err(error) => {
            tracing::warn!(%error, "timed out reading the Android SDK level");
            None
        }
    }
}

// ---------------------------------------------------------------------------
// UpdaterPort 适配（替换 bootstrap 里的 NoopUpdaterPort）
// ---------------------------------------------------------------------------

/// `UpdaterPort` 的移动端实现：`check` 走真实的移动清单，`download` / `install`
/// 交给专门的命令（桌面的 `UpdaterDownloadOutcome` 假设一个安装器句柄，安卓没有）。
pub struct MobileUpdaterPort {
    app: AppHandle,
}

impl MobileUpdaterPort {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

#[async_trait::async_trait]
impl UpdaterPort for MobileUpdaterPort {
    async fn check(
        &self,
        _request: UpdaterCheckRequest,
    ) -> Result<Option<UpdaterMetadata>, ApplicationError> {
        let result = check(&self.app, None)
            .await
            .map_err(|error| ApplicationError::Custom(error.to_string()))?;
        if !result.recognized {
            // 认不出清单时按「没有可用的更新」返回，但把原因写进日志：桌面侧的
            // 更新循环在移动端不跑，这条日志是排查依据。
            tracing::warn!(
                reason = result.recognized_reason.as_deref().unwrap_or("unknown"),
                "the mobile update manifest was not recognized"
            );
            return Ok(None);
        }
        if !result.update_available {
            return Ok(None);
        }
        let Some(manifest) = result.manifest else {
            return Ok(None);
        };
        Ok(Some(UpdaterMetadata {
            current_version: result.current_version,
            version: manifest.version,
            date: manifest.published_at,
            body: manifest.notes,
        }))
    }

    async fn download(
        &self,
        _request: UpdaterCheckRequest,
        _on_progress: UpdaterProgressCallback,
    ) -> Result<UpdaterDownloadOutcome, ApplicationError> {
        Err(ApplicationError::Custom(
            "Mobile updates download through app__mobile_update_download.".into(),
        ))
    }

    async fn install(&self, _handle: UpdaterInstallHandle) -> Result<(), ApplicationError> {
        Err(ApplicationError::Custom(
            "Mobile updates install through app__mobile_update_install.".into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest_json(extra: &str) -> String {
        format!(
            r#"{{
                "version": "2.38.0",
                "versionCode": 2038000,
                "url": "https://dl.bgsxbz.com/vrcx/VRCX_DLC0-2.38.0.apk",
                "sha256": "{}",
                "minSdk": 24,
                "notes": "what's new",
                "publishedAt": "2026-12-01T00:00:00Z"{extra}
            }}"#,
            "a".repeat(64)
        )
    }

    #[test]
    fn a_well_formed_manifest_is_recognized() {
        let analysis = analyze_manifest(&manifest_json(""));
        assert!(analysis.recognized, "{:?}", analysis.reason);
        let manifest = analysis.manifest.unwrap();
        assert_eq!(manifest.version, "2.38.0");
        assert_eq!(manifest.version_code, 2038000);
        assert_eq!(manifest.min_sdk, Some(24));
    }

    #[test]
    fn a_manifest_for_another_package_is_not_recognized() {
        let analysis = analyze_manifest(&manifest_json(r#", "package": "com.example.other""#));
        assert!(!analysis.recognized);
        assert!(analysis
            .reason
            .as_deref()
            .unwrap_or_default()
            .contains("com.example.other"));
    }

    #[test]
    fn a_manifest_with_a_matching_package_is_recognized() {
        let analysis = analyze_manifest(&manifest_json(&format!(
            r#", "package": "{ANDROID_APPLICATION_ID}""#
        )));
        assert!(analysis.recognized, "{:?}", analysis.reason);
    }

    #[test]
    fn a_bad_sha256_is_rejected_instead_of_reported_as_up_to_date() {
        let raw = manifest_json("").replace(&"a".repeat(64), "not-a-digest");
        let analysis = analyze_manifest(&raw);
        assert!(!analysis.recognized);
        assert!(analysis
            .reason
            .as_deref()
            .unwrap_or_default()
            .contains("sha256"));
        assert!(analysis.manifest.is_none());
    }

    #[test]
    fn a_manifest_with_a_non_semver_version_is_rejected() {
        let raw = manifest_json("").replace("\"2.38.0\"", "\"nightly\"");
        let analysis = analyze_manifest(&raw);
        assert!(!analysis.recognized);
        assert!(analysis
            .reason
            .unwrap_or_default()
            .contains("semantic version"));
    }

    #[test]
    fn a_manifest_with_a_non_positive_version_code_is_rejected() {
        let raw = manifest_json("").replace("2038000", "0");
        let analysis = analyze_manifest(&raw);
        assert!(!analysis.recognized);
        assert!(analysis.reason.unwrap_or_default().contains("versionCode"));
    }

    #[test]
    fn a_plain_http_download_url_is_only_accepted_for_loopback_servers() {
        let loopback = manifest_json("").replace(
            "https://dl.bgsxbz.com/vrcx/VRCX_DLC0-2.38.0.apk",
            "http://10.0.2.2:8787/VRCX_DLC0.apk",
        );
        assert!(analyze_manifest(&loopback).recognized);

        let remote = manifest_json("").replace(
            "https://dl.bgsxbz.com/vrcx/VRCX_DLC0-2.38.0.apk",
            "http://cdn.example.com/VRCX_DLC0.apk",
        );
        assert!(!analyze_manifest(&remote).recognized);
    }

    #[test]
    fn garbage_is_reported_as_unrecognized_not_as_no_update() {
        let analysis = analyze_manifest("{\"hello\":");
        assert!(!analysis.recognized);
        assert!(analysis.reason.is_some());
    }

    #[test]
    fn version_codes_follow_tauris_android_scheme() {
        // 与 `src-tauri/gen/android/app/tauri.properties` 的
        // `tauri.android.versionCode=2037003` 对齐。
        assert_eq!(version_code_from_semver("2.37.3"), Some(2037003));
        assert_eq!(version_code_from_semver("2.37.3-beta.1"), Some(2037003));
        assert_eq!(version_code_from_semver("1.0.0"), Some(1_000_000));
        assert_eq!(version_code_from_semver("not-a-version"), None);
    }

    #[test]
    fn newer_semver_or_same_version_with_a_higher_version_code_is_newer() {
        let manifest = analyze_manifest(&manifest_json("")).manifest.unwrap();
        assert!(manifest_is_newer("2.37.3", 2037003, &manifest));

        let same_version = analyze_manifest(&manifest_json("")).manifest.unwrap();
        assert!(!manifest_is_newer("2.38.0", 2038000, &same_version));
        assert!(manifest_is_newer("2.38.0", 2037999, &same_version));
        assert!(!manifest_is_newer("2.39.0", 2039000, &same_version));
        assert!(!manifest_is_newer("nightly", 0, &same_version));
    }

    #[test]
    fn a_size_or_digest_mismatch_invalidates_the_artifact() {
        let dir = std::env::temp_dir().join(format!(
            "vrcx-0-mobile-update-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let apk = dir.join("update.apk");
        std::fs::write(&apk, b"apk-bytes").unwrap();

        let mut manifest = analyze_manifest(&manifest_json("")).manifest.unwrap();
        manifest.sha256 = "b".repeat(64);
        let error = verify_downloaded_apk(&apk, &manifest, 9, Some(9)).unwrap_err();
        assert!(matches!(error, AppError::UpdateArtifactInvalid(_)));

        manifest.sha256 = hash_file(&apk).unwrap().0;
        assert!(verify_downloaded_apk(&apk, &manifest, 9, Some(9)).is_ok());
        assert!(verify_downloaded_apk(&apk, &manifest, 9, Some(10)).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn download_registration_refuses_a_second_concurrent_download() {
        let first = DownloadRegistration::register().unwrap();
        assert!(DownloadRegistration::register().is_err());
        assert!(cancel_active_download());
        drop(first);
        assert!(!cancel_active_download());
        // 释放后可以重新注册。
        let second = DownloadRegistration::register().unwrap();
        drop(second);
    }

    #[test]
    fn the_updater_port_can_be_injected_as_a_trait_object() {
        // `bootstrap::setup_app` 要把它塞进 `Arc<dyn UpdaterPort>`；这里在编译期
        // 钉住这三个 bound，主会话替换 NoopUpdaterPort 时不会再踩类型坑。
        fn assert_injectable<T: UpdaterPort + Send + Sync + 'static>() {}
        assert_injectable::<MobileUpdaterPort>();
        fn assert_shared<T: Send + Sync>() {}
        assert_shared::<Arc<dyn UpdaterPort>>();
    }
}
