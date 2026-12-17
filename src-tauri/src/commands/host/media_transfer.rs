#![allow(non_snake_case)]

//! 「视频解析」后端基础设施：下载管理器、本地媒体链接服务、解析历史命令。
//!
//! - 下载管理器：进程级单例（[`MEDIA_MANAGER`]），最多 3 个并发下载，其余排队；
//!   流式写入 `<target>.part`，暂停/失败保留 `.part` 供续传，取消时删除 `.part`；
//!   进度通过 `media-download-progress` 事件广播（最多约 5 次/秒）。
//! - 本地媒体服务：首次使用才启动的 axum 服务，URL 形如
//!   `http://<host>:<port>/m/<token>/<相对路径>`；token 每次启动进程随机生成，
//!   只允许读取下载目录内的文件（拒绝 `..`、绝对路径与逃逸软链接）。
//! - 解析历史：持久层在 `vrcx_0_persistence::media_history`，这里只是命令转发。

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::{Request as AxumRequest, State as AxumState};
use axum::http::{StatusCode, Uri};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response as AxumResponse};
use axum::Router;
use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;
use tokio::sync::Notify;
use tower_http::services::ServeDir;
use vrcx_0_contracts::media_history::{MediaParseHistoryInput, MediaParseHistoryRow};
use vrcx_0_contracts::ConfigWriteEntry;
use vrcx_0_runtime_host_desktop::DesktopRuntimeHostState;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

// ---------------------------------------------------------------------------
// 常量与对外类型
// ---------------------------------------------------------------------------

const CONFIG_DOWNLOAD_DIR_KEY: &str = "VRCX_mediaDownloadDir";
const CONFIG_SERVER_LAN_KEY: &str = "VRCX_mediaServerLan";
const DOWNLOAD_DIR_NAME: &str = "Downloads";
const DOWNLOAD_PROGRESS_EVENT: &str = "media-download-progress";
const MAX_CONCURRENT_DOWNLOADS: usize = 3;
const DEFAULT_SERVER_PORT: u16 = 8787;
const MAX_FILE_NAME_CHARS: usize = 120;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(200);
const COMMAND_WAIT_TIMEOUT: Duration = Duration::from_secs(5);
pub(crate) const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const INVALID_FILE_NAME_CHARS: [char; 9] = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

/// 下载任务入参。`fileName` 缺省时从 URL 路径取最后一段。
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaDownloadStartInput {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub referer: Option<String>,
    #[serde(default)]
    pub headers: Option<HashMap<String, String>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum MediaDownloadStatus {
    Queued,
    Downloading,
    Paused,
    Failed,
    Completed,
    Cancelled,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaDownloadJob {
    pub id: String,
    pub url: String,
    pub file_name: String,
    pub target_path: String,
    pub total_bytes: Option<u64>,
    pub received_bytes: u64,
    pub status: MediaDownloadStatus,
    pub error: Option<String>,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes_per_second: Option<u64>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaDownloadDirState {
    pub dir: String,
    pub is_default: bool,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaServerStatus {
    pub running: bool,
    pub port: u16,
    pub loopback_base_url: String,
    pub lan_base_url: Option<String>,
}

// ---------------------------------------------------------------------------
// 进程级状态
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct DownloadSpec {
    url: String,
    referer: Option<String>,
    headers: HashMap<String, String>,
}

struct DownloadControl {
    pause: AtomicBool,
    cancel: AtomicBool,
    notify: Notify,
}

impl DownloadControl {
    fn new() -> Self {
        Self {
            pause: AtomicBool::new(false),
            cancel: AtomicBool::new(false),
            notify: Notify::new(),
        }
    }

    fn pause(&self) {
        self.pause.store(true, Ordering::SeqCst);
        // notify_one 在无人等待时会存一个许可，避免检查标志与进入 select 之间丢失唤醒。
        self.notify.notify_one();
    }

    fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        self.notify.notify_one();
    }

    fn paused(&self) -> bool {
        self.pause.load(Ordering::SeqCst)
    }

    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }
}

struct RunningDownload {
    run_token: u64,
    control: Arc<DownloadControl>,
    handle: tauri::async_runtime::JoinHandle<()>,
}

struct ServerHandle {
    port: u16,
    lan: bool,
    shutdown: Option<tokio::sync::oneshot::Sender<()>>,
    join: tokio::task::JoinHandle<()>,
}

struct MediaState {
    /// 新建的插到最前面，天然「最新在前」。
    jobs: Vec<MediaDownloadJob>,
    specs: HashMap<String, DownloadSpec>,
    running: HashMap<String, RunningDownload>,
    next_sequence: u64,
    next_run_token: u64,
    server: Option<ServerHandle>,
    server_token: String,
    server_port: Option<u16>,
}

struct MediaManager {
    state: Mutex<MediaState>,
}

static MEDIA_MANAGER: OnceLock<MediaManager> = OnceLock::new();

fn manager() -> &'static MediaManager {
    MEDIA_MANAGER.get_or_init(|| MediaManager {
        state: Mutex::new(MediaState {
            jobs: Vec::new(),
            specs: HashMap::new(),
            running: HashMap::new(),
            next_sequence: 0,
            next_run_token: 0,
            server: None,
            server_token: generate_server_token(),
            server_port: None,
        }),
    })
}

fn lock_state() -> MutexGuard<'static, MediaState> {
    manager()
        .state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn snapshot_job(id: &str) -> Option<MediaDownloadJob> {
    lock_state().jobs.iter().find(|job| job.id == id).cloned()
}

// ---------------------------------------------------------------------------
// 设置：下载目录 / LAN 开关
// ---------------------------------------------------------------------------

/// 默认下载目录刻意放在程序目录内的 `Downloads` 下（便携）。
fn default_download_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."))
        .join(DOWNLOAD_DIR_NAME)
}

fn resolve_download_dir(runtime_host: &DesktopRuntimeHostState) -> (PathBuf, bool) {
    let configured = runtime_host.config_string(CONFIG_DOWNLOAD_DIR_KEY, "");
    let configured = configured.trim();
    if configured.is_empty() {
        (default_download_dir(), true)
    } else {
        (PathBuf::from(configured), false)
    }
}

pub(crate) fn ensure_download_dir(
    runtime_host: &DesktopRuntimeHostState,
) -> Result<PathBuf, AppError> {
    let (dir, _) = resolve_download_dir(runtime_host);
    std::fs::create_dir_all(&dir).map_err(|error| {
        AppError::Custom(format!(
            "Failed to create the media download directory ({}): {error}",
            dir.display()
        ))
    })?;
    Ok(dir)
}

pub(crate) fn write_config(app: &AppHandle, key: &str, value: String) -> Result<(), AppError> {
    app.state::<AppState>()
        .runtime_host()
        .config_set_values(vec![ConfigWriteEntry {
            key: key.to_string(),
            value,
        }])
        .map_err(AppError::from)
}

pub(crate) fn remove_config(app: &AppHandle, key: &str) -> Result<(), AppError> {
    app.state::<AppState>()
        .runtime_host()
        .config_remove_value(key.to_string())
        .map(|_| ())
        .map_err(AppError::from)
}

fn parse_bool_value(raw: &str, fallback: bool) -> bool {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" | "on" => true,
        "false" | "0" | "no" | "off" => false,
        _ => fallback,
    }
}

fn lan_enabled(app: &AppHandle) -> bool {
    let raw = app
        .state::<AppState>()
        .runtime_host()
        .config_string(CONFIG_SERVER_LAN_KEY, "true");
    parse_bool_value(&raw, true)
}

// ---------------------------------------------------------------------------
// 文件名处理（纯函数，可单测）
// ---------------------------------------------------------------------------

pub(crate) fn sanitize_file_name(raw: &str) -> String {
    let mapped: String = raw
        .trim()
        .chars()
        .map(|ch| {
            if ch.is_control() || INVALID_FILE_NAME_CHARS.contains(&ch) {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let trimmed = mapped
        .trim()
        .trim_end_matches(|ch| ch == '.' || ch == ' ')
        .to_string();
    if trimmed.is_empty() {
        return "download".to_string();
    }
    let truncated = truncate_file_name(&trimmed, MAX_FILE_NAME_CHARS);
    let final_name = truncated.trim_end_matches(|ch| ch == '.' || ch == ' ');
    if final_name.is_empty() {
        "download".to_string()
    } else {
        final_name.to_string()
    }
}

/// 超长时截断主文件名，保留最后一个扩展名。
fn truncate_file_name(name: &str, max_chars: usize) -> String {
    if name.chars().count() <= max_chars {
        return name.to_string();
    }
    let (stem, extension) = match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() && !extension.is_empty() => {
            (stem, format!(".{extension}"))
        }
        _ => (name, String::new()),
    };
    let extension_chars = extension.chars().count();
    if extension_chars >= max_chars {
        return name.chars().take(max_chars).collect();
    }
    let stem_budget = max_chars - extension_chars;
    let stem: String = stem.chars().take(stem_budget).collect();
    let stem = stem.trim_end_matches(|ch| ch == '.' || ch == ' ');
    format!("{stem}{extension}")
}

fn split_name_extension(file_name: &str) -> (&str, &str) {
    match file_name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() && !extension.is_empty() => {
            (stem, &file_name[stem.len()..])
        }
        _ => (file_name, ""),
    }
}

fn dedupe_file_name(file_name: &str, mut is_taken: impl FnMut(&str) -> bool) -> String {
    if !is_taken(file_name) {
        return file_name.to_string();
    }
    let (stem, extension) = split_name_extension(file_name);
    let mut index = 1_u32;
    loop {
        let candidate = format!("{stem} ({index}){extension}");
        if !is_taken(&candidate) {
            return candidate;
        }
        index += 1;
    }
}

pub(crate) fn choose_file_name(dir: &Path, file_name: &str, taken: &[String]) -> String {
    dedupe_file_name(file_name, |candidate| {
        dir.join(candidate).exists()
            || taken
                .iter()
                .any(|name| name.eq_ignore_ascii_case(candidate))
    })
}

fn file_name_from_url(url: &reqwest::Url) -> Option<String> {
    let segment = url
        .path_segments()?
        .rev()
        .find(|segment| !segment.is_empty())?;
    let decoded = percent_encoding::percent_decode_str(segment)
        .decode_utf8()
        .ok()?;
    let decoded = decoded.trim();
    (!decoded.is_empty()).then(|| decoded.to_string())
}

fn part_path(target_path: &Path) -> PathBuf {
    let mut value = target_path.as_os_str().to_os_string();
    value.push(".part");
    PathBuf::from(value)
}

fn remove_file_if_exists_sync(path: &Path) {
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            tracing::debug!(%error, path = %path.display(), "failed to delete a media download file");
        }
    }
}

async fn remove_file_if_exists(path: &Path) {
    match tokio::fs::remove_file(path).await {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            tracing::debug!(%error, path = %path.display(), "failed to delete a media download partial file");
        }
    }
}

// ---------------------------------------------------------------------------
// 下载引擎
// ---------------------------------------------------------------------------

fn range_header_value(part_bytes: u64) -> Option<String> {
    (part_bytes > 0).then(|| format!("bytes={part_bytes}-"))
}

fn content_range_total(value: &str) -> Option<u64> {
    let (_, total) = value.split_once('/')?;
    let total = total.trim();
    if total == "*" {
        return None;
    }
    total.parse::<u64>().ok()
}

pub(crate) fn reqwest_error_message(error: &reqwest::Error) -> String {
    let mut message = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(cause) = source {
        let text = cause.to_string();
        if !text.is_empty() && !message.contains(&text) {
            message.push_str(": ");
            message.push_str(&text);
        }
        source = cause.source();
    }
    message
}

fn bytes_per_second(bytes: u64, elapsed: Duration) -> Option<u64> {
    let seconds = elapsed.as_secs_f64();
    if seconds <= 0.0 {
        return None;
    }
    Some((bytes as f64 / seconds).round().max(0.0) as u64)
}

/// 下载专用 reqwest 客户端：与共享客户端同样的代理策略（显式代理优先，
/// 否则跟随系统代理），但返回原始字节流，不走「整包读进内存」的外部请求通道。
pub(crate) fn build_download_client(proxy_url: Option<&str>) -> Result<reqwest::Client, AppError> {
    client_builder(proxy_url)?
        // 保留调用方显式设置的 Referer；默认行为会在重定向时把它改成上一跳 URL，
        // B 站 upos -> PCDN 会因此不再带站内 Referer，最终被边缘节点拒绝。
        .referer(false)
        .build()
        .map_err(|error| {
            AppError::Custom(format!("Failed to build the download HTTP client: {error}"))
        })
}

/// 不自动解压的客户端：给「响应头把压缩格式标错」的接口用（B 站弹幕）。
/// 原始字节交给调用方按实际格式解压（`thirdparty_api::bili::inflate_body`）。
pub(crate) fn build_raw_client(proxy_url: Option<&str>) -> Result<reqwest::Client, AppError> {
    client_builder(proxy_url)?
        .gzip(false)
        .brotli(false)
        .deflate(false)
        .build()
        .map_err(|error| AppError::Custom(format!("Failed to build the raw HTTP client: {error}")))
}

fn client_builder(proxy_url: Option<&str>) -> Result<reqwest::ClientBuilder, AppError> {
    let mut builder = reqwest::Client::builder()
        .user_agent(BROWSER_USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .tcp_keepalive(Duration::from_secs(60))
        .pool_max_idle_per_host(4)
        .redirect(reqwest::redirect::Policy::limited(10));
    if let Some(proxy) = proxy_url.map(str::trim).filter(|value| !value.is_empty()) {
        // 与共享客户端一致：显式代理先关掉系统代理，避免两套代理叠加。
        builder = builder.no_proxy().proxy(
            reqwest::Proxy::all(vrcx_0_core::proxy::with_remote_dns(proxy).as_ref())
                .map_err(|error| AppError::Custom(format!("Invalid proxy URL: {error}")))?,
        );
    }
    Ok(builder)
}

fn emit_job(app: &AppHandle, job: &MediaDownloadJob) {
    if let Err(error) = app.emit(DOWNLOAD_PROGRESS_EVENT, job.clone()) {
        tracing::debug!(%error, job_id = %job.id, "failed to emit media download progress");
    }
}

fn emit_jobs(app: &AppHandle, jobs: &[MediaDownloadJob]) {
    for job in jobs {
        emit_job(app, job);
    }
}

fn update_job_progress(
    id: &str,
    received: u64,
    total: Option<u64>,
    speed: Option<u64>,
) -> Option<MediaDownloadJob> {
    let mut state = lock_state();
    let job = state.jobs.iter_mut().find(|job| job.id == id)?;
    if job.status != MediaDownloadStatus::Downloading {
        return None;
    }
    job.received_bytes = received;
    if total.is_some() {
        job.total_bytes = total;
    }
    if speed.is_some() {
        job.bytes_per_second = speed;
    }
    Some(job.clone())
}

/// 把排队的任务填进空余并发槽位；调用方需持有状态锁，并在释放锁后 emit 返回值。
fn pump_locked(state: &mut MediaState, app: &AppHandle) -> Vec<MediaDownloadJob> {
    let mut started = Vec::new();
    while state.running.len() < MAX_CONCURRENT_DOWNLOADS {
        let next_index = state
            .jobs
            .iter()
            .enumerate()
            .filter(|(_, job)| {
                job.status == MediaDownloadStatus::Queued
                    && !state.running.contains_key(&job.id)
                    && state.specs.contains_key(&job.id)
            })
            .min_by_key(|(_, job)| (job.created_at, job.id.clone()))
            .map(|(index, _)| index);
        let Some(index) = next_index else {
            break;
        };
        let id = state.jobs[index].id.clone();
        let Some(spec) = state.specs.get(&id).cloned() else {
            break;
        };
        let target_path = PathBuf::from(&state.jobs[index].target_path);
        let proxy_url = app
            .state::<AppState>()
            .runtime_host()
            .web_client()
            .proxy_url()
            .map(str::to_string);
        state.next_run_token += 1;
        let run_token = state.next_run_token;
        let control = Arc::new(DownloadControl::new());
        {
            let job = &mut state.jobs[index];
            job.status = MediaDownloadStatus::Downloading;
            job.error = None;
            job.bytes_per_second = None;
        }
        let snapshot = state.jobs[index].clone();
        let task_app = app.clone();
        let task_id = id.clone();
        let task_control = Arc::clone(&control);
        let handle = tauri::async_runtime::spawn(async move {
            run_download_task(
                task_app,
                task_id,
                run_token,
                spec,
                target_path,
                task_control,
                proxy_url,
            )
            .await;
        });
        state.running.insert(
            id,
            RunningDownload {
                run_token,
                control,
                handle,
            },
        );
        started.push(snapshot);
    }
    started
}

enum RunOutcome {
    Completed {
        received_bytes: u64,
        total_bytes: Option<u64>,
    },
    Failed {
        message: String,
        received_bytes: u64,
        total_bytes: Option<u64>,
    },
    Paused,
    Cancelled,
}

async fn send_with_control(
    request: reqwest::RequestBuilder,
    control: &DownloadControl,
) -> Result<Result<reqwest::Response, reqwest::Error>, ()> {
    let send_future = request.send();
    tokio::pin!(send_future);
    loop {
        if control.cancelled() || control.paused() {
            return Err(());
        }
        tokio::select! {
            biased;
            _ = control.notify.notified() => {
                if control.cancelled() || control.paused() {
                    return Err(());
                }
            }
            result = &mut send_future => return Ok(result),
        }
    }
}

async fn execute_download(
    app: &AppHandle,
    id: &str,
    spec: &DownloadSpec,
    control: &DownloadControl,
    proxy_url: Option<&str>,
    target_path: &Path,
) -> RunOutcome {
    if control.cancelled() {
        return RunOutcome::Cancelled;
    }
    if control.paused() {
        return RunOutcome::Paused;
    }

    let partial_path = part_path(target_path);
    let resume_from = tokio::fs::metadata(&partial_path)
        .await
        .ok()
        .filter(|metadata| metadata.is_file())
        .map(|metadata| metadata.len())
        .unwrap_or(0);

    let client = match build_download_client(proxy_url) {
        Ok(client) => client,
        Err(error) => {
            return RunOutcome::Failed {
                message: error.to_string(),
                received_bytes: resume_from,
                total_bytes: None,
            }
        }
    };

    let mut request = client
        .get(&spec.url)
        .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
        .header(reqwest::header::ACCEPT, "*/*");
    for (name, value) in &spec.headers {
        let name = name.trim();
        if name.is_empty()
            || name.eq_ignore_ascii_case("user-agent")
            || name.eq_ignore_ascii_case("accept")
            || name.eq_ignore_ascii_case("range")
            || name.eq_ignore_ascii_case("host")
            || name.eq_ignore_ascii_case("content-length")
        {
            continue;
        }
        let Ok(header_name) = reqwest::header::HeaderName::from_bytes(name.as_bytes()) else {
            continue;
        };
        let Ok(header_value) = reqwest::header::HeaderValue::from_str(value) else {
            continue;
        };
        request = request.header(header_name, header_value);
    }
    if let Some(referer) = spec
        .referer
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        request = request.header(reqwest::header::REFERER, referer);
    }
    if let Some(range) = range_header_value(resume_from) {
        request = request.header(reqwest::header::RANGE, range);
    }

    let mut response = match send_with_control(request, control).await {
        Ok(Ok(response)) => response,
        Ok(Err(error)) => {
            if control.cancelled() {
                return RunOutcome::Cancelled;
            }
            if control.paused() {
                return RunOutcome::Paused;
            }
            return RunOutcome::Failed {
                message: format!("Download request failed: {}", reqwest_error_message(&error)),
                received_bytes: resume_from,
                total_bytes: None,
            };
        }
        Err(()) => {
            if control.cancelled() {
                return RunOutcome::Cancelled;
            }
            return RunOutcome::Paused;
        }
    };

    let status = response.status().as_u16();
    let content_range = response
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let content_length = response.content_length();
    let (mut received, total_bytes, append) = match status {
        206 => {
            let total = content_range
                .as_deref()
                .and_then(content_range_total)
                .or_else(|| content_length.map(|length| resume_from.saturating_add(length)));
            (resume_from, total, true)
        }
        200 => (0, content_length, false),
        _ => {
            let reason = response.status().canonical_reason().unwrap_or("");
            let message = if reason.is_empty() {
                format!("The server responded with HTTP {status}.")
            } else {
                format!("The server responded with HTTP {status} {reason}.")
            };
            return RunOutcome::Failed {
                message,
                received_bytes: resume_from,
                total_bytes: None,
            };
        }
    };

    if let Some(parent) = partial_path.parent() {
        if let Err(error) = tokio::fs::create_dir_all(parent).await {
            return RunOutcome::Failed {
                message: format!("Failed to create the download directory: {error}"),
                received_bytes: resume_from,
                total_bytes,
            };
        }
    }
    let mut options = tokio::fs::OpenOptions::new();
    options.create(true);
    if append {
        options.append(true);
    } else {
        options.write(true).truncate(true);
    }
    let mut file = match options.open(&partial_path).await {
        Ok(file) => file,
        Err(error) => {
            return RunOutcome::Failed {
                message: format!("Failed to open {}: {error}", partial_path.display()),
                received_bytes: resume_from,
                total_bytes,
            }
        }
    };

    if let Some(job) = update_job_progress(id, received, total_bytes, None) {
        emit_job(app, &job);
    }

    let mut last_emit = Instant::now();
    let mut last_emit_bytes = received;
    loop {
        if control.cancelled() {
            let _ = file.flush().await;
            drop(file);
            return RunOutcome::Cancelled;
        }
        if control.paused() {
            let _ = file.flush().await;
            drop(file);
            return RunOutcome::Paused;
        }
        let chunk = tokio::select! {
            biased;
            _ = control.notify.notified() => continue,
            result = response.chunk() => result,
        };
        match chunk {
            Ok(Some(bytes)) => {
                if let Err(error) = file.write_all(&bytes).await {
                    return RunOutcome::Failed {
                        message: format!("Failed to write the downloaded file: {error}"),
                        received_bytes: received,
                        total_bytes,
                    };
                }
                received = received.saturating_add(bytes.len() as u64);
                let elapsed = last_emit.elapsed();
                if elapsed >= PROGRESS_EMIT_INTERVAL {
                    let delta = received.saturating_sub(last_emit_bytes);
                    let speed = bytes_per_second(delta, elapsed);
                    last_emit = Instant::now();
                    last_emit_bytes = received;
                    if let Some(job) = update_job_progress(id, received, total_bytes, speed) {
                        emit_job(app, &job);
                    }
                }
            }
            Ok(None) => break,
            Err(error) => {
                let _ = file.flush().await;
                if control.cancelled() {
                    return RunOutcome::Cancelled;
                }
                if control.paused() {
                    return RunOutcome::Paused;
                }
                return RunOutcome::Failed {
                    message: format!(
                        "Download interrupted after {received} bytes: {}",
                        reqwest_error_message(&error)
                    ),
                    received_bytes: received,
                    total_bytes,
                };
            }
        }
    }

    if let Err(error) = file.flush().await {
        return RunOutcome::Failed {
            message: format!("Failed to flush the downloaded file: {error}"),
            received_bytes: received,
            total_bytes,
        };
    }
    let _ = file.sync_all().await;
    drop(file);
    if let Some(total) = total_bytes {
        if received < total {
            return RunOutcome::Failed {
                message: format!("Download ended early: received {received} of {total} bytes."),
                received_bytes: received,
                total_bytes: Some(total),
            };
        }
    }
    RunOutcome::Completed {
        received_bytes: received,
        total_bytes,
    }
}

async fn run_download_task(
    app: AppHandle,
    id: String,
    run_token: u64,
    spec: DownloadSpec,
    target_path: PathBuf,
    control: Arc<DownloadControl>,
    proxy_url: Option<String>,
) {
    let partial_path = part_path(&target_path);
    let outcome = execute_download(
        &app,
        &id,
        &spec,
        &control,
        proxy_url.as_deref(),
        &target_path,
    )
    .await;
    match outcome {
        RunOutcome::Completed {
            received_bytes,
            total_bytes,
        } => {
            finish_download(
                &app,
                &id,
                run_token,
                Some((received_bytes, total_bytes)),
                None,
            );
        }
        RunOutcome::Failed {
            message,
            received_bytes,
            total_bytes,
        } => {
            finish_download(
                &app,
                &id,
                run_token,
                Some((received_bytes, total_bytes)),
                Some(message),
            );
        }
        RunOutcome::Paused => {
            let started = release_run_slot(&app, &id, run_token);
            emit_jobs(&app, &started);
        }
        RunOutcome::Cancelled => {
            let _ = tokio::fs::remove_file(&partial_path).await;
            let started = release_run_slot(&app, &id, run_token);
            emit_jobs(&app, &started);
        }
    }
}

/// 暂停/取消时命令已经把 running 里的条目拿走；这里只在状态机兜底时移除并补排队。
fn release_run_slot(app: &AppHandle, id: &str, run_token: u64) -> Vec<MediaDownloadJob> {
    let mut state = lock_state();
    if state
        .running
        .get(id)
        .is_some_and(|running| running.run_token == run_token)
    {
        state.running.remove(id);
    }
    pump_locked(&mut state, app)
}

fn finish_download(
    app: &AppHandle,
    id: &str,
    run_token: u64,
    progress: Option<(u64, Option<u64>)>,
    failure: Option<String>,
) {
    let mut state = lock_state();
    let matches = state
        .running
        .get(id)
        .is_some_and(|running| running.run_token == run_token);
    if !matches {
        // 这次运行已被暂停/取消接管（状态由命令写入）；只补一次排队调度。
        let started = pump_locked(&mut state, app);
        drop(state);
        emit_jobs(app, &started);
        return;
    }

    let mut changed = None;
    if let Some(index) = state.jobs.iter().position(|job| job.id == id) {
        let target_path = PathBuf::from(&state.jobs[index].target_path);
        let job = &mut state.jobs[index];
        if job.status == MediaDownloadStatus::Downloading {
            if let Some((received_bytes, total_bytes)) = progress {
                job.received_bytes = received_bytes;
                if total_bytes.is_some() {
                    job.total_bytes = total_bytes;
                } else if failure.is_none() {
                    job.total_bytes = Some(received_bytes);
                }
            }
            job.bytes_per_second = None;
            match failure {
                Some(message) => {
                    job.status = MediaDownloadStatus::Failed;
                    job.error = Some(message);
                }
                None => {
                    let partial = part_path(&target_path);
                    match std::fs::rename(&partial, &target_path) {
                        Ok(()) => {
                            job.status = MediaDownloadStatus::Completed;
                            job.error = None;
                        }
                        Err(error) => {
                            job.status = MediaDownloadStatus::Failed;
                            job.error = Some(format!(
                                "Failed to move the downloaded file into place ({}): {error}",
                                target_path.display()
                            ));
                        }
                    }
                }
            }
            changed = Some(job.clone());
        }
    }
    state.running.remove(id);
    let started = pump_locked(&mut state, app);
    drop(state);
    if let Some(job) = changed {
        emit_job(app, &job);
    }
    emit_jobs(app, &started);
}

// ---------------------------------------------------------------------------
// 本地媒体链接服务
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct MediaServerContext {
    token: String,
    root: PathBuf,
}

fn server_lifecycle_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// 每次进程启动生成一次；16 字节随机（系统时间 / 进程 / 栈地址 / RandomState 混入 SHA-256）。
fn generate_server_token() -> String {
    use sha2::{Digest, Sha256};
    use std::hash::{BuildHasher, Hasher};

    let mut hasher = Sha256::new();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    hasher.update(now.as_nanos().to_le_bytes());
    hasher.update(std::process::id().to_le_bytes());
    let stack_marker = 0_u8;
    hasher.update((&stack_marker as *const u8 as usize).to_le_bytes());
    // RandomState 的种子来自系统随机源；经它再 hash 一次，补足可预测性。
    let random_state = std::collections::hash_map::RandomState::new();
    let mut random_hasher = random_state.build_hasher();
    random_hasher.write_u64(now.as_nanos() as u64);
    hasher.update(random_hasher.finish().to_le_bytes());
    let digest = hasher.finalize();
    let mut token = String::with_capacity(32);
    for byte in digest.iter().take(16) {
        token.push_str(&format!("{byte:02x}"));
    }
    token
}

/// 只用 UDP `connect` 选默认路由出口，不会真的发网络包。
fn detect_lan_ipv4() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(8, 8, 8, 8), 80)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_unspecified() => Some(ip),
        _ => None,
    }
}

fn build_lan_base_url(lan_enabled: bool, ip: Option<Ipv4Addr>, port: u16) -> Option<String> {
    if !lan_enabled || port == 0 {
        return None;
    }
    ip.filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
        .map(|ip| format!("http://{ip}:{port}"))
}

const PATH_SEGMENT_ENCODE_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'%')
    .add(b'<')
    .add(b'>')
    .add(b'?')
    .add(b'`')
    .add(b'{')
    .add(b'}')
    .add(b'^')
    .add(b'[')
    .add(b']')
    .add(b'|')
    .add(b'/')
    .add(b'\\');

pub(crate) fn build_media_url(base_url: &str, token: &str, relative_path: &str) -> String {
    let normalized = relative_path.replace('\\', "/");
    let encoded_segments: Vec<String> = normalized
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(|segment| utf8_percent_encode(segment, PATH_SEGMENT_ENCODE_SET).to_string())
        .collect();
    format!(
        "{}/m/{token}/{}",
        base_url.trim_end_matches('/'),
        encoded_segments.join("/")
    )
}

fn media_relative_path(path: &str, token: &str) -> Option<String> {
    let rest = path.strip_prefix("/m/")?;
    let (candidate_token, relative) = rest.split_once('/')?;
    if token.is_empty() || candidate_token.is_empty() || candidate_token != token {
        return None;
    }
    if relative.is_empty() {
        return None;
    }
    Some(relative.to_string())
}

fn decode_relative_path(raw: &str) -> Option<String> {
    if raw.contains('\0') {
        return None;
    }
    percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .ok()
        .map(|decoded| decoded.into_owned())
}

/// 只允许下载目录内的真实文件：拒绝 `..`、绝对路径、盘符/ADS 冒号、反斜杠、
/// 尾随点/空格（Windows 会悄悄去掉），最后用 canonicalize 拦住软链接逃逸。
fn resolve_media_file(root: &Path, relative: &str) -> Option<PathBuf> {
    if relative.is_empty()
        || relative.starts_with('/')
        || relative
            .chars()
            .any(|ch| ch == '\\' || ch == ':' || ch.is_control())
    {
        return None;
    }
    let mut segments = Vec::new();
    for segment in relative.split('/') {
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment.ends_with('.')
            || segment.ends_with(' ')
        {
            return None;
        }
        segments.push(segment);
    }
    let root_canonical = std::fs::canonicalize(root).ok()?;
    let candidate = segments
        .iter()
        .fold(root_canonical.clone(), |path, segment| path.join(segment));
    let canonical = std::fs::canonicalize(candidate).ok()?;
    if !canonical.starts_with(&root_canonical) || !canonical.is_file() {
        return None;
    }
    Some(canonical)
}

async fn guard_media_request(
    AxumState(context): AxumState<MediaServerContext>,
    mut request: AxumRequest,
    next: Next,
) -> AxumResponse {
    let Some(relative_raw) = media_relative_path(request.uri().path(), &context.token) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(relative_decoded) = decode_relative_path(&relative_raw) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if resolve_media_file(&context.root, &relative_decoded).is_none() {
        return StatusCode::NOT_FOUND.into_response();
    }
    // 去掉 /m/<token> 前缀再交给 tower-http 的 fs 服务（ServeDir 内部走
    // ServeFile 同一套实现，支持 HTTP Range，视频播放器拖动进度条要用）。
    let target = match request.uri().query() {
        Some(query) => format!("/{relative_raw}?{query}"),
        None => format!("/{relative_raw}"),
    };
    let Ok(uri) = target.parse::<Uri>() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    *request.uri_mut() = uri;
    next.run(request).await
}

/// ServeDir 的 mime_guess 把 `.m3u8` 标成 `audio/x-mpegurl`、`.ts` 标成
/// `video/vnd.dlna.mpeg-tts`；HLS 播放器只认标准 MIME，这里覆盖这两个扩展名。
async fn override_hls_content_type(request: AxumRequest, next: Next) -> AxumResponse {
    let path = request.uri().path().to_ascii_lowercase();
    let content_type = if path.ends_with(".m3u8") {
        Some("application/vnd.apple.mpegurl")
    } else if path.ends_with(".ts") {
        Some("video/mp2t")
    } else {
        None
    };
    let mut response = next.run(request).await;
    if let Some(content_type) = content_type {
        if response.status().is_success() {
            if let Ok(value) = axum::http::HeaderValue::from_str(content_type) {
                response
                    .headers_mut()
                    .insert(axum::http::header::CONTENT_TYPE, value);
            }
        }
    }
    response
}

pub(crate) fn build_media_router(token: String, root: PathBuf) -> Router {
    let context = MediaServerContext {
        token,
        root: root.clone(),
    };
    Router::new()
        .fallback_service(ServeDir::new(root).append_index_html_on_directories(false))
        .layer(middleware::from_fn(override_hls_content_type))
        .layer(middleware::from_fn_with_state(context, guard_media_request))
}

async fn bind_server_listener(
    lan: bool,
    preferred_port: Option<u16>,
) -> Result<(tokio::net::TcpListener, u16), AppError> {
    let host = if lan {
        Ipv4Addr::UNSPECIFIED
    } else {
        Ipv4Addr::LOCALHOST
    };
    let candidates: Vec<u16> = match preferred_port {
        Some(port) if port != 0 => vec![port, 0],
        _ => vec![DEFAULT_SERVER_PORT, 0],
    };
    let mut last_error = None;
    for port in candidates {
        let address = SocketAddr::from((host, port));
        match tokio::net::TcpListener::bind(address).await {
            Ok(listener) => {
                let bound_port = listener
                    .local_addr()
                    .map_err(|error| {
                        AppError::Custom(format!(
                            "Failed to read the media link server port: {error}"
                        ))
                    })?
                    .port();
                return Ok((listener, bound_port));
            }
            Err(error) => last_error = Some(error),
        }
    }
    Err(AppError::Custom(format!(
        "Failed to start the media link server: {}",
        last_error
            .map(|error| error.to_string())
            .unwrap_or_else(|| "no port available".to_string())
    )))
}

async fn stop_server(mut server: ServerHandle) {
    if let Some(shutdown) = server.shutdown.take() {
        let _ = shutdown.send(());
    }
    let mut join = server.join;
    if tokio::time::timeout(Duration::from_secs(2), &mut join)
        .await
        .is_err()
    {
        join.abort();
    }
}

async fn start_server_locked(app: &AppHandle) -> Result<(u16, String), AppError> {
    let lan = lan_enabled(app);
    let (root, token, preferred_port) = {
        let app_state = app.state::<AppState>();
        let root = ensure_download_dir(app_state.runtime_host())?;
        let state = lock_state();
        (root, state.server_token.clone(), state.server_port)
    };
    let (listener, port) = bind_server_listener(lan, preferred_port).await?;
    let root = std::fs::canonicalize(&root).unwrap_or(root);
    let router = build_media_router(token.clone(), root);
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    let join = tokio::spawn(async move {
        let result = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
            })
            .await;
        if let Err(error) = result {
            tracing::warn!(%error, "media link server stopped with an error");
        }
    });
    let mut state = lock_state();
    state.server = Some(ServerHandle {
        port,
        lan,
        shutdown: Some(shutdown_tx),
        join,
    });
    state.server_port = Some(port);
    tracing::info!(port, lan, "media link server started");
    Ok((port, token))
}

pub(crate) async fn ensure_server_running(app: &AppHandle) -> Result<(u16, String), AppError> {
    let _guard = server_lifecycle_lock().lock().await;
    {
        let state = lock_state();
        if let Some(server) = state.server.as_ref() {
            return Ok((server.port, state.server_token.clone()));
        }
    }
    start_server_locked(app).await
}

async fn restart_server_if_running(app: &AppHandle) -> Result<(), AppError> {
    let _guard = server_lifecycle_lock().lock().await;
    let existing = {
        let mut state = lock_state();
        state.server.take()
    };
    let Some(server) = existing else {
        return Ok(());
    };
    stop_server(server).await;
    start_server_locked(app).await.map(|_| ())
}

/// 不管服务当前有没有在运行，都按最新设置重新启动一次。
/// 用户手动改开关时用这个：服务平时是按需启动的，没启动时「只重启」等于什么都没做，
/// 开关看上去就怎么点都打不开。
async fn restart_server(app: &AppHandle) -> Result<(), AppError> {
    let _guard = server_lifecycle_lock().lock().await;
    let existing = {
        let mut state = lock_state();
        state.server.take()
    };
    if let Some(server) = existing {
        stop_server(server).await;
    }
    start_server_locked(app).await.map(|_| ())
}

fn server_status_snapshot() -> MediaServerStatus {
    let (running, port, lan) = {
        let state = lock_state();
        match state.server.as_ref() {
            Some(server) => (true, server.port, server.lan),
            None => (false, 0, false),
        }
    };
    let loopback_base_url = if port > 0 {
        format!("http://127.0.0.1:{port}")
    } else {
        String::new()
    };
    let lan_base_url = if running && lan {
        build_lan_base_url(true, detect_lan_ipv4(), port)
    } else {
        None
    };
    MediaServerStatus {
        running,
        port,
        loopback_base_url,
        lan_base_url,
    }
}

// ---------------------------------------------------------------------------
// 命令：下载管理
// ---------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn media__download_start(
    app_handle: AppHandle,
    input: MediaDownloadStartInput,
) -> Result<MediaDownloadJob, AppError> {
    let url = reqwest::Url::parse(input.url.trim())
        .map_err(|error| AppError::Custom(format!("Invalid download URL: {error}")))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::Custom(format!(
            "Unsupported download URL scheme: {}",
            url.scheme()
        )));
    }
    let dir = {
        let app_state = app_handle.state::<AppState>();
        ensure_download_dir(app_state.runtime_host())?
    };
    let requested_name = input
        .file_name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| file_name_from_url(&url))
        .unwrap_or_else(|| "download".to_string());
    let sanitized_name = sanitize_file_name(&requested_name);
    let referer = input
        .referer
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let headers = input.headers.unwrap_or_default();

    let mut state = lock_state();
    let taken: Vec<String> = state
        .jobs
        .iter()
        .filter(|job| job.status != MediaDownloadStatus::Cancelled)
        .filter_map(|job| {
            Path::new(&job.target_path)
                .file_name()
                .and_then(|name| name.to_str())
                .map(ToOwned::to_owned)
        })
        .collect();
    let file_name = choose_file_name(&dir, &sanitized_name, &taken);
    let target_path = dir.join(&file_name);
    let created_at = chrono::Utc::now().timestamp_millis();
    state.next_sequence += 1;
    let id = format!("dl-{created_at:x}-{:x}", state.next_sequence);
    let job = MediaDownloadJob {
        id: id.clone(),
        url: url.to_string(),
        file_name,
        target_path: target_path.to_string_lossy().into_owned(),
        total_bytes: None,
        received_bytes: 0,
        status: MediaDownloadStatus::Queued,
        error: None,
        created_at,
        bytes_per_second: None,
    };
    state.jobs.insert(0, job.clone());
    state.specs.insert(
        id.clone(),
        DownloadSpec {
            url: url.to_string(),
            referer,
            headers,
        },
    );
    let started = pump_locked(&mut state, &app_handle);
    let snapshot = state
        .jobs
        .iter()
        .find(|job| job.id == id)
        .cloned()
        .unwrap_or(job);
    drop(state);
    emit_job(&app_handle, &snapshot);
    for started_job in &started {
        if started_job.id != snapshot.id {
            emit_job(&app_handle, started_job);
        }
    }
    Ok(snapshot)
}

#[tauri::command]
#[specta::specta]
pub async fn media__download_list() -> Result<Vec<MediaDownloadJob>, AppError> {
    run_blocking("list media downloads", || {
        Ok::<_, AppError>(lock_state().jobs.clone())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn media__download_pause(
    app_handle: AppHandle,
    id: String,
) -> Result<MediaDownloadJob, AppError> {
    let (job, handle) = {
        let mut state = lock_state();
        let Some(index) = state.jobs.iter().position(|job| job.id == id) else {
            return Err(AppError::Custom(format!("Download job not found: {id}")));
        };
        let status = state.jobs[index].status;
        match status {
            MediaDownloadStatus::Queued => {
                state.jobs[index].status = MediaDownloadStatus::Paused;
                state.jobs[index].bytes_per_second = None;
                let job = state.jobs[index].clone();
                drop(state);
                emit_job(&app_handle, &job);
                return Ok(job);
            }
            MediaDownloadStatus::Downloading => {
                state.jobs[index].status = MediaDownloadStatus::Paused;
                state.jobs[index].bytes_per_second = None;
                let job = state.jobs[index].clone();
                let handle = state.running.remove(&id).map(|running| {
                    running.control.pause();
                    running.handle
                });
                (job, handle)
            }
            _ => {
                let job = state.jobs[index].clone();
                drop(state);
                return Ok(job);
            }
        }
    };
    emit_job(&app_handle, &job);
    if let Some(handle) = handle {
        let _ = tokio::time::timeout(COMMAND_WAIT_TIMEOUT, handle).await;
    }
    let started = {
        let mut state = lock_state();
        pump_locked(&mut state, &app_handle)
    };
    emit_jobs(&app_handle, &started);
    Ok(snapshot_job(&id).unwrap_or(job))
}

#[tauri::command]
#[specta::specta]
pub async fn media__download_resume(
    app_handle: AppHandle,
    id: String,
) -> Result<MediaDownloadJob, AppError> {
    let snapshot = {
        let mut state = lock_state();
        let Some(index) = state.jobs.iter().position(|job| job.id == id) else {
            return Err(AppError::Custom(format!("Download job not found: {id}")));
        };
        let status = state.jobs[index].status;
        if !matches!(
            status,
            MediaDownloadStatus::Paused | MediaDownloadStatus::Failed
        ) {
            return Ok(state.jobs[index].clone());
        }
        state.jobs[index].status = MediaDownloadStatus::Queued;
        state.jobs[index].error = None;
        state.jobs[index].bytes_per_second = None;
        let queued = state.jobs[index].clone();
        let started = pump_locked(&mut state, &app_handle);
        let snapshot = state
            .jobs
            .iter()
            .find(|job| job.id == id)
            .cloned()
            .unwrap_or(queued.clone());
        drop(state);
        emit_job(&app_handle, &queued);
        emit_jobs(&app_handle, &started);
        snapshot
    };
    Ok(snapshot)
}

#[tauri::command]
#[specta::specta]
pub async fn media__download_cancel(
    app_handle: AppHandle,
    id: String,
) -> Result<MediaDownloadJob, AppError> {
    let (job, handle, partial) = {
        let mut state = lock_state();
        let Some(index) = state.jobs.iter().position(|job| job.id == id) else {
            return Err(AppError::Custom(format!("Download job not found: {id}")));
        };
        let status = state.jobs[index].status;
        if matches!(
            status,
            MediaDownloadStatus::Completed | MediaDownloadStatus::Cancelled
        ) {
            let job = state.jobs[index].clone();
            drop(state);
            return Ok(job);
        }
        let partial = part_path(Path::new(&state.jobs[index].target_path));
        state.jobs[index].status = MediaDownloadStatus::Cancelled;
        state.jobs[index].error = None;
        state.jobs[index].bytes_per_second = None;
        let job = state.jobs[index].clone();
        let handle = if status == MediaDownloadStatus::Downloading {
            state.running.remove(&id).map(|running| {
                running.control.cancel();
                running.handle
            })
        } else {
            None
        };
        (job, handle, partial)
    };
    emit_job(&app_handle, &job);
    if let Some(handle) = handle {
        let _ = tokio::time::timeout(COMMAND_WAIT_TIMEOUT, handle).await;
    }
    // 不管任务是否已经自己删过，这里再删一次兜底（不存在就忽略）。
    remove_file_if_exists(&partial).await;
    let started = {
        let mut state = lock_state();
        pump_locked(&mut state, &app_handle)
    };
    emit_jobs(&app_handle, &started);
    Ok(snapshot_job(&id).unwrap_or(job))
}

#[tauri::command]
#[specta::specta]
pub async fn media__download_remove(id: String, delete_file: bool) -> Result<(), AppError> {
    run_blocking("remove media download", move || {
        remove_download_job(&id, delete_file)
    })
    .await
}

/// 从列表移除一个下载任务；`delete_file` 为真时连同已下载的文件与半成品一起删除。
fn remove_download_job(id: &str, delete_file: bool) -> Result<(), AppError> {
    let mut state = lock_state();
    let Some(index) = state.jobs.iter().position(|job| job.id == id) else {
        return Ok(());
    };
    if state.running.contains_key(id)
        || state.jobs[index].status == MediaDownloadStatus::Downloading
    {
        return Err(AppError::Custom(
            "Cancel the active download before removing it.".into(),
        ));
    }
    let job = state.jobs.remove(index);
    state.specs.remove(id);
    drop(state);
    if delete_file {
        let target_path = Path::new(&job.target_path);
        remove_file_if_exists_sync(target_path);
        remove_file_if_exists_sync(&part_path(target_path));
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn media__download_reveal(id: String) -> Result<(), AppError> {
    let target_path = snapshot_job(&id)
        .map(|job| job.target_path)
        .ok_or_else(|| AppError::Custom(format!("Download job not found: {id}")))?;
    run_blocking("reveal media download", move || -> Result<(), AppError> {
        reveal_in_file_manager(&target_path);
        Ok(())
    })
    .await
}

fn reveal_in_file_manager(path: &str) {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        // explorer.exe 的 /select 参数要求目标紧跟在逗号后；打不开就忽略（可选 UI）。
        let _ = Command::new("explorer.exe")
            .arg(format!("/select,{path}"))
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
    }
}

#[tauri::command]
#[specta::specta]
pub async fn media__download_dir_get(
    state: State<'_, AppState>,
) -> Result<MediaDownloadDirState, AppError> {
    // 只读一条配置，耗时可忽略；不放进 run_blocking 是因为 runtime_host 是 State 借用出来的引用。
    let (dir, is_default) = resolve_download_dir(state.runtime_host());
    Ok(MediaDownloadDirState {
        dir: dir.to_string_lossy().into_owned(),
        is_default,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn media__download_dir_set(
    app_handle: AppHandle,
    dir: Option<String>,
) -> Result<MediaDownloadDirState, AppError> {
    let normalized = dir
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    match normalized {
        Some(dir) => {
            let path = PathBuf::from(&dir);
            if !path.is_absolute() {
                return Err(AppError::Custom(format!(
                    "The media download directory must be an absolute path: {dir}"
                )));
            }
            std::fs::create_dir_all(&path).map_err(|error| {
                AppError::Custom(format!(
                    "Failed to create the media download directory ({dir}): {error}"
                ))
            })?;
            write_config(&app_handle, CONFIG_DOWNLOAD_DIR_KEY, dir)?;
        }
        None => remove_config(&app_handle, CONFIG_DOWNLOAD_DIR_KEY)?,
    }
    // 服务根目录固定在启动时传入，目录变了就重启监听（没启动过则保持懒启动）。
    restart_server_if_running(&app_handle).await?;
    let app_state = app_handle.state::<AppState>();
    let (dir, is_default) = resolve_download_dir(app_state.runtime_host());
    Ok(MediaDownloadDirState {
        dir: dir.to_string_lossy().into_owned(),
        is_default,
    })
}

// ---------------------------------------------------------------------------
// 命令：本地媒体链接服务
// ---------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn media__server_status() -> Result<MediaServerStatus, AppError> {
    run_blocking("read media server status", || {
        Ok::<_, AppError>(server_status_snapshot())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn media__server_url_for(
    app_handle: AppHandle,
    relative_path: String,
) -> Result<String, AppError> {
    let (port, token) = ensure_server_running(&app_handle).await?;
    Ok(build_media_url(
        &format!("http://127.0.0.1:{port}"),
        &token,
        &relative_path,
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn media__server_lan_set(
    app_handle: AppHandle,
    enabled: bool,
) -> Result<MediaServerStatus, AppError> {
    let previous = app_handle
        .state::<AppState>()
        .runtime_host()
        .config_string(CONFIG_SERVER_LAN_KEY, "true");
    write_config(
        &app_handle,
        CONFIG_SERVER_LAN_KEY,
        if enabled {
            "true".to_string()
        } else {
            "false".to_string()
        },
    )?;
    // 改完开关就把服务启动起来，状态里才有局域网地址，开关才会显示为已打开。
    if let Err(error) = restart_server(&app_handle).await {
        // 启动失败（例如端口被占）时把设置改回去，不让开关和实际状态对不上。
        let _ = write_config(&app_handle, CONFIG_SERVER_LAN_KEY, previous);
        return Err(error);
    }
    Ok(server_status_snapshot())
}

// ---------------------------------------------------------------------------
// 命令：解析历史
// ---------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn media__history_list(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<MediaParseHistoryRow>, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("media parse history list", move || {
        local_data.media_history_list(limit.unwrap_or(0))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn media__history_upsert(
    state: State<'_, AppState>,
    row: MediaParseHistoryInput,
) -> Result<MediaParseHistoryRow, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("media parse history upsert", move || {
        local_data.media_history_upsert(row)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn media__history_remove(state: State<'_, AppState>, id: i64) -> Result<i64, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("media parse history remove", move || {
        local_data.media_history_remove(id)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn media__history_clear(state: State<'_, AppState>) -> Result<i64, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("media parse history clear", move || {
        local_data.media_history_clear()
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_TEST_ID: AtomicU64 = AtomicU64::new(1);

    struct TestDir {
        path: PathBuf,
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn test_dir(name: &str) -> TestDir {
        let path = std::env::temp_dir().join(format!(
            "vrcx-0-media-transfer-{name}-{}-{}",
            std::process::id(),
            NEXT_TEST_ID.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&path).unwrap();
        TestDir { path }
    }

    #[test]
    fn sanitize_file_name_replaces_illegal_and_control_chars() {
        assert_eq!(
            sanitize_file_name("a<b>c:d\"e/f\\g|h?i*j"),
            "a_b_c_d_e_f_g_h_i_j"
        );
        assert_eq!(sanitize_file_name("bad\u{7}name.mp4"), "bad_name.mp4");
        assert_eq!(sanitize_file_name("  clip.mp4  "), "clip.mp4");
    }

    #[test]
    fn sanitize_file_name_drops_trailing_dots_and_spaces() {
        assert_eq!(sanitize_file_name("movie. . "), "movie");
        assert_eq!(sanitize_file_name("dir/../name.mp4..."), "dir_.._name.mp4");
        assert_eq!(sanitize_file_name("name.mp4   "), "name.mp4");
    }

    #[test]
    fn sanitize_file_name_falls_back_to_download_when_empty() {
        assert_eq!(sanitize_file_name(""), "download");
        assert_eq!(sanitize_file_name("   "), "download");
        assert_eq!(sanitize_file_name("..."), "download");
        assert_eq!(sanitize_file_name("\t\n"), "download");
    }

    #[test]
    fn sanitize_file_name_truncates_but_keeps_extension() {
        let long_stem = "a".repeat(200);
        let sanitized = sanitize_file_name(&format!("{long_stem}.mp4"));
        assert_eq!(sanitized.chars().count(), MAX_FILE_NAME_CHARS);
        assert!(sanitized.ends_with(".mp4"));
        assert!(sanitized.starts_with(&"a".repeat(MAX_FILE_NAME_CHARS - 4)));

        // 扩展名本身超出上限时直接按字符截断。
        let long_extension = "b".repeat(200);
        let sanitized = sanitize_file_name(&format!("clip.{long_extension}"));
        assert_eq!(sanitized.chars().count(), MAX_FILE_NAME_CHARS);
    }

    #[test]
    fn dedupe_file_name_appends_numbered_suffix() {
        let taken = |candidate: &str| matches!(candidate, "video.mp4" | "video (1).mp4");
        assert_eq!(dedupe_file_name("video.mp4", taken), "video (2).mp4");
        assert_eq!(dedupe_file_name("other.mp4", taken), "other.mp4");
        let no_ext = |candidate: &str| candidate == "file";
        assert_eq!(dedupe_file_name("file", no_ext), "file (1)");
        let archive = |candidate: &str| candidate == "a.tar.gz";
        assert_eq!(dedupe_file_name("a.tar.gz", archive), "a.tar (1).gz");
    }

    #[test]
    fn choose_file_name_checks_disk_and_reserved_jobs() {
        let dir = test_dir("dedupe-disk");
        std::fs::write(dir.path.join("clip.mp4"), b"x").unwrap();
        let taken = vec!["clip (1).mp4".to_string()];
        assert_eq!(
            choose_file_name(&dir.path, "clip.mp4", &taken),
            "clip (2).mp4"
        );
    }

    #[test]
    fn range_header_is_only_sent_when_resuming() {
        assert_eq!(range_header_value(0), None);
        assert_eq!(range_header_value(1), Some("bytes=1-".to_string()));
        assert_eq!(
            range_header_value(1024 * 1024),
            Some("bytes=1048576-".to_string())
        );
    }

    #[test]
    fn content_range_total_parses_total_or_star() {
        assert_eq!(content_range_total("bytes 100-199/200"), Some(200));
        assert_eq!(content_range_total("bytes 0-0/1"), Some(1));
        assert_eq!(content_range_total("bytes 100-199/*"), None);
        assert_eq!(content_range_total("garbage"), None);
    }

    #[test]
    fn media_url_encodes_segments_and_trims_slashes() {
        assert_eq!(
            build_media_url(
                "http://127.0.0.1:8787/",
                "0123456789abcdef0123456789abcdef",
                "/sub dir/clip 1.mp4"
            ),
            "http://127.0.0.1:8787/m/0123456789abcdef0123456789abcdef/sub%20dir/clip%201.mp4"
        );
        assert_eq!(
            build_media_url("http://127.0.0.1:8787", "tok", "a\\b.mp4"),
            "http://127.0.0.1:8787/m/tok/a/b.mp4"
        );
    }

    #[test]
    fn media_relative_path_requires_matching_token() {
        assert_eq!(
            media_relative_path("/m/tok/sub/file.mp4", "tok").as_deref(),
            Some("sub/file.mp4")
        );
        assert_eq!(media_relative_path("/m/wrong/file.mp4", "tok"), None);
        assert_eq!(media_relative_path("/m/tok/", "tok"), None);
        assert_eq!(media_relative_path("/m/tok", "tok"), None);
        assert_eq!(media_relative_path("/other/tok/file.mp4", "tok"), None);
    }

    #[test]
    fn resolve_media_file_allows_nested_paths_and_rejects_escapes() {
        let dir = test_dir("resolve");
        let root = dir.path.join("downloads");
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::write(root.join("sub").join("clip.mp4"), b"video").unwrap();
        std::fs::write(dir.path.join("secret.txt"), b"secret").unwrap();

        assert!(resolve_media_file(&root, "sub/clip.mp4").is_some());
        assert!(resolve_media_file(&root, "../secret.txt").is_none());
        assert!(resolve_media_file(&root, "sub/../../secret.txt").is_none());
        assert!(resolve_media_file(&root, "/etc/passwd").is_none());
        assert!(resolve_media_file(&root, "sub\\clip.mp4").is_none());
        assert!(resolve_media_file(&root, "C:/Windows/win.ini").is_none());
        assert!(resolve_media_file(&root, "sub").is_none());
        assert!(resolve_media_file(&root, "missing.mp4").is_none());
        assert!(resolve_media_file(&root, "sub/clip.mp4 ").is_none());

        // 百分号编码的穿越在解码后同样被拦住。
        let decoded = decode_relative_path("..%2Fsecret.txt").unwrap();
        assert_eq!(decoded, "../secret.txt");
        assert!(resolve_media_file(&root, &decoded).is_none());

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path.join("secret.txt"), root.join("link.txt")).unwrap();
            assert!(resolve_media_file(&root, "link.txt").is_none());
        }
    }

    #[test]
    fn lan_base_url_only_when_enabled_with_a_usable_address() {
        let ip = Some(Ipv4Addr::new(192, 168, 1, 5));
        assert_eq!(
            build_lan_base_url(true, ip, 8787).as_deref(),
            Some("http://192.168.1.5:8787")
        );
        assert_eq!(build_lan_base_url(false, ip, 8787), None);
        assert_eq!(build_lan_base_url(true, None, 8787), None);
        assert_eq!(
            build_lan_base_url(true, Some(Ipv4Addr::LOCALHOST), 8787),
            None
        );
        assert_eq!(build_lan_base_url(true, ip, 0), None);
    }

    #[test]
    fn bool_config_values_parse_and_fall_back() {
        assert!(parse_bool_value("true", false));
        assert!(parse_bool_value(" TRUE ", false));
        assert!(!parse_bool_value("false", true));
        assert_eq!(parse_bool_value("unknown", true), true);
        assert_eq!(parse_bool_value("unknown", false), false);
    }

    #[test]
    fn server_token_is_32_hex_chars() {
        let token = generate_server_token();
        assert_eq!(token.len(), 32);
        assert!(token.chars().all(|ch| ch.is_ascii_hexdigit()));
    }

    #[tokio::test]
    async fn media_server_serves_nested_files_with_range_and_rejects_bad_requests() {
        let dir = test_dir("server");
        let root = dir.path.join("downloads");
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::write(root.join("sub").join("clip.mp4"), b"0123456789").unwrap();
        std::fs::write(dir.path.join("secret.txt"), b"secret").unwrap();
        let root = std::fs::canonicalize(&root).unwrap();
        let token = "tok123".to_string();
        let router = build_media_router(token.clone(), root);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let base = format!("http://{addr}");

        let response = client
            .get(format!("{base}/m/{token}/sub/clip.mp4"))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), 200);
        assert_eq!(
            response.bytes().await.unwrap().to_vec(),
            b"0123456789".to_vec()
        );

        let response = client
            .get(format!("{base}/m/{token}/sub/clip.mp4"))
            .header("Range", "bytes=2-5")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), 206);
        assert_eq!(response.bytes().await.unwrap().to_vec(), b"2345".to_vec());

        for path in [
            format!("/m/wrong/sub/clip.mp4"),
            format!("/m/{token}/missing.mp4"),
            format!("/m/{token}/sub"),
            format!("/m/{token}"),
        ] {
            let response = client.get(format!("{base}{path}")).send().await.unwrap();
            assert_eq!(response.status().as_u16(), 404, "path {path}");
        }

        // 原始 HTTP：绕过 URL 规范化，验证百分号编码的 `..` 同样返回 404。
        use tokio::io::AsyncReadExt;
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        let request = format!(
            "GET /m/{token}/%2e%2e/secret.txt HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).await.unwrap();
        let raw = String::from_utf8_lossy(&raw);
        assert!(raw.starts_with("HTTP/1.1 404"), "{raw}");

        server.abort();
    }
}
