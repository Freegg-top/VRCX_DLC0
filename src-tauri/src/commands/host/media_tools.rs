#![allow(non_snake_case)]

//! 本机媒体处理：ffmpeg 工具安装/覆盖路径 + 任务队列（合并音视频、转码、
//! 烧录弹幕、歌单生成 HLS、上传网站换公开链接）。
//!
//! 工具装在 `<exe 目录>\tools\ffmpeg\`，版本/大小/sha256 固定；用户可用配置键
//! `VRCX_ffmpegPath` 覆盖。任务队列进程级单例，同一时间只跑一个 ffmpeg 任务，
//! 其余按提交顺序排队；进度经 `media-job-progress` 广播（最多约 5 次/秒）。

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Component, Path, PathBuf};
use std::pin::Pin;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::task::{Context, Poll};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use thirdparty_api::bili::DanmakuItem;
use thirdparty_api::danmaku::{danmaku_to_ass, DanmakuAssOptions};
use thirdparty_api::lyric::{escape_ass_path, hls_index, lrc_to_ass};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader, ReadBuf};
use tokio::process::Command;
use tokio::sync::Notify;
use tokio::task::JoinSet;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

use super::freegg_api;
use super::media_transfer;

// ---------------------------------------------------------------------------
// 常量与对外类型
// ---------------------------------------------------------------------------

const TOOL_VERSION: &str = "9.1";
const TOOL_PACKAGE_URL: &str =
    "https://s3.freegg.top/vrcx/tools/ffmpeg/9.1/ffmpeg-9.1-essentials-win64-vrcx.zip";
const TOOL_PACKAGE_SIZE: u64 = 40_245_581;
const TOOL_PACKAGE_SHA256: &str =
    "6c8004e80464231249221b861b2183efd3a29a9188686f616a0d7858bb1fd7d4";
const TOOL_FFMPEG_EXE_SIZE: u64 = 110_590_976;
const CONFIG_FFMPEG_PATH_KEY: &str = "VRCX_ffmpegPath";
const TOOL_PROGRESS_EVENT: &str = "media-tool-progress";
const JOB_PROGRESS_EVENT: &str = "media-job-progress";
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(200);
const COMMAND_WAIT_TIMEOUT: Duration = Duration::from_secs(5);
const FFMPEG_ERR_TAIL_LINES: usize = 8;
const TMP_DIR_NAME: &str = ".vrcx-tmp";
const DEFAULT_VIDEO_WIDTH: u32 = 1920;
const DEFAULT_VIDEO_HEIGHT: u32 = 1080;
const HLS_WIDTH: u32 = 1280;
const HLS_HEIGHT: u32 = 720;
const HLS_SEGMENT_TIME: &str = "6";
const PLAYLIST_INDEX_NAME: &str = "index.m3u8";
const PLAYLIST_MAX_FILES: usize = 600;
const PLAYLIST_MAX_TOTAL_BYTES: u64 = 500 * 1024 * 1024;
const PLAYLIST_UPLOAD_CONCURRENCY: usize = 4;
const RECORD_LIVE_MAX_DURATION: Duration = Duration::from_secs(4 * 60 * 60);
const RECORD_LIVE_MESSAGE_INTERVAL: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolProgress {
    pub received_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolStatus {
    pub installed: bool,
    pub installing: bool,
    pub version: Option<String>,
    pub path: Option<String>,
    pub progress: Option<MediaToolProgress>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaJob {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub status: String,
    pub stage: String,
    pub progress: Option<f32>,
    pub message: Option<String>,
    pub output_path: Option<String>,
    pub output_url: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaSong {
    #[serde(default)]
    pub audio_url: String,
    /// 只随任务输入传进来（界面上显示用），程序侧目前不读。
    #[serde(default)]
    #[allow(dead_code)]
    pub title: Option<String>,
    #[serde(default)]
    pub cover_url: Option<String>,
    #[serde(default)]
    pub lyric: Option<String>,
}

/// 任务入参统一成一个可选字段很多的扁平结构；具体需要哪些字段由 `kind` 决定。
#[derive(Debug, Clone, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaJobInput {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub video_url: Option<String>,
    #[serde(default)]
    pub audio_url: Option<String>,
    #[serde(default)]
    pub referer: Option<String>,
    #[serde(default)]
    pub input_path: Option<String>,
    #[serde(default)]
    pub cid: Option<i64>,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub output_name: Option<String>,
    #[serde(default)]
    pub songs: Option<Vec<MediaSong>>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub quality: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
}

// ---------------------------------------------------------------------------
// 工具安装状态
// ---------------------------------------------------------------------------

#[derive(Default)]
struct ToolState {
    installing: bool,
    progress: Option<MediaToolProgress>,
    error: Option<String>,
}

static TOOL_STATE: OnceLock<Mutex<ToolState>> = OnceLock::new();

fn lock_tool_state() -> MutexGuard<'static, ToolState> {
    TOOL_STATE
        .get_or_init(|| Mutex::new(ToolState::default()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn tool_install_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."))
        .join("tools")
        .join("ffmpeg")
}

fn tool_ffmpeg_exe_path() -> PathBuf {
    tool_install_dir().join("ffmpeg.exe")
}

fn tool_version_path() -> PathBuf {
    tool_install_dir().join("version.txt")
}

fn tool_zip_part_path() -> PathBuf {
    tool_install_dir().join("ffmpeg.zip.part")
}

fn read_tool_version() -> Option<String> {
    std::fs::read_to_string(tool_version_path())
        .ok()
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

fn config_ffmpeg_override(app: &AppHandle) -> Option<PathBuf> {
    let raw = app
        .state::<AppState>()
        .runtime_host()
        .config_string(CONFIG_FFMPEG_PATH_KEY, "");
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    (path.is_absolute() && path.is_file()).then_some(path)
}

/// 解析顺序：用户覆盖路径（文件存在时）-> 安装目录 -> `media:tool_missing:` 错误。
fn resolve_ffmpeg(app: &AppHandle) -> Result<PathBuf, AppError> {
    if let Some(path) = config_ffmpeg_override(app) {
        return Ok(path);
    }
    let installed = tool_ffmpeg_exe_path();
    if installed.is_file() {
        return Ok(installed);
    }
    Err(AppError::Custom(
        "media:tool_missing: 未找到 ffmpeg，请先安装媒体处理工具".to_string(),
    ))
}

fn tool_status(app: &AppHandle) -> MediaToolStatus {
    let effective = config_ffmpeg_override(app).or_else(|| {
        let installed = tool_ffmpeg_exe_path();
        installed.is_file().then_some(installed)
    });
    let state = lock_tool_state();
    MediaToolStatus {
        installed: effective.is_some(),
        installing: state.installing,
        version: read_tool_version(),
        path: effective.map(|path| path.to_string_lossy().into_owned()),
        progress: state.progress,
        error: state.error.clone(),
    }
}

fn emit_tool_progress(app: &AppHandle, progress: MediaToolProgress) {
    if let Err(error) = app.emit(TOOL_PROGRESS_EVENT, progress) {
        tracing::debug!(%error, "failed to emit media tool progress");
    }
}

fn store_tool_progress(app: &AppHandle, progress: MediaToolProgress) {
    {
        let mut state = lock_tool_state();
        state.progress = Some(progress);
    }
    emit_tool_progress(app, progress);
}

async fn download_tool_package(
    app: &AppHandle,
    client: &reqwest::Client,
    zip_path: &Path,
) -> Result<(), String> {
    let mut response = client
        .get(TOOL_PACKAGE_URL)
        .header(reqwest::header::ACCEPT, "*/*")
        .send()
        .await
        .map_err(|error| {
            format!(
                "下载 ffmpeg 失败: {}",
                media_transfer::reqwest_error_message(&error)
            )
        })?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("下载 ffmpeg 失败: HTTP {}", status.as_u16()));
    }
    let total = response
        .content_length()
        .filter(|length| *length > 0)
        .unwrap_or(TOOL_PACKAGE_SIZE);
    let mut file = tokio::fs::File::create(zip_path)
        .await
        .map_err(|error| format!("无法创建 ffmpeg 下载文件: {error}"))?;
    let mut hasher = Sha256::new();
    let mut received: u64 = 0;
    let mut last_emit: Option<Instant> = None;
    let report = |received: u64, force: bool, last: &mut Option<Instant>| {
        let should =
            force || last.is_none_or(|emitted| emitted.elapsed() >= PROGRESS_EMIT_INTERVAL);
        if !should {
            return;
        }
        *last = Some(Instant::now());
        store_tool_progress(
            app,
            MediaToolProgress {
                received_bytes: received,
                total_bytes: total,
            },
        );
    };
    report(0, true, &mut last_emit);
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        format!(
            "下载 ffmpeg 中断: {}",
            media_transfer::reqwest_error_message(&error)
        )
    })? {
        file.write_all(&chunk)
            .await
            .map_err(|error| format!("写入 ffmpeg 安装包失败: {error}"))?;
        hasher.update(&chunk);
        received = received.saturating_add(chunk.len() as u64);
        report(received, false, &mut last_emit);
    }
    file.flush()
        .await
        .map_err(|error| format!("写入 ffmpeg 安装包失败: {error}"))?;
    let _ = file.sync_all().await;
    drop(file);
    report(received, true, &mut last_emit);
    if received != TOOL_PACKAGE_SIZE {
        return Err(format!(
            "ffmpeg 安装包大小不正确：收到 {received} 字节，应为 {TOOL_PACKAGE_SIZE} 字节"
        ));
    }
    let digest = hasher.finalize();
    let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    if hex != TOOL_PACKAGE_SHA256 {
        return Err("ffmpeg 安装包校验失败（sha256 不匹配）".to_string());
    }
    Ok(())
}

/// 解压安装包内的 `ffmpeg.exe` 与 `LICENSE.txt`（校验通过才替换正式文件）。
fn extract_tool_zip(zip_path: &Path, install_dir: &Path) -> Result<(), AppError> {
    let file = std::fs::File::open(zip_path)
        .map_err(|error| AppError::Custom(format!("无法打开 ffmpeg 安装包: {error}")))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| AppError::Custom(format!("ffmpeg 安装包格式无效: {error}")))?;
    let ffmpeg_tmp = install_dir.join("ffmpeg.exe.tmp");
    let license_tmp = install_dir.join("LICENSE.txt.tmp");
    let license_final = install_dir.join("LICENSE.txt");
    let ffmpeg_final = install_dir.join("ffmpeg.exe");
    let version_final = install_dir.join("version.txt");
    let mut replaced = false;
    let result = (|| -> Result<(), AppError> {
        let mut ffmpeg_written: u64 = 0;
        let mut has_license = false;
        for index in 0..archive.len() {
            let mut entry = archive
                .by_index(index)
                .map_err(|error| AppError::Custom(format!("读取 ffmpeg 安装包失败: {error}")))?;
            let name = entry
                .name()
                .map_err(|error| AppError::Custom(format!("读取 ffmpeg 安装包失败: {error}")))?
                .replace('\\', "/");
            let base = name.rsplit('/').next().unwrap_or("");
            match base {
                "ffmpeg.exe" => {
                    let mut out = std::fs::File::create(&ffmpeg_tmp).map_err(|error| {
                        AppError::Custom(format!("无法写入解压文件 ffmpeg.exe: {error}"))
                    })?;
                    ffmpeg_written = std::io::copy(&mut entry, &mut out).map_err(|error| {
                        AppError::Custom(format!("解压 ffmpeg.exe 失败: {error}"))
                    })?;
                    out.sync_all().ok();
                }
                "LICENSE.txt" => {
                    let mut out = std::fs::File::create(&license_tmp).map_err(|error| {
                        AppError::Custom(format!("无法写入解压文件 LICENSE.txt: {error}"))
                    })?;
                    std::io::copy(&mut entry, &mut out).map_err(|error| {
                        AppError::Custom(format!("解压 LICENSE.txt 失败: {error}"))
                    })?;
                    out.sync_all().ok();
                    has_license = true;
                }
                _ => {}
            }
        }
        if ffmpeg_written != TOOL_FFMPEG_EXE_SIZE {
            return Err(AppError::Custom(format!(
                "ffmpeg.exe 大小不正确：{ffmpeg_written} 字节"
            )));
        }
        if !has_license {
            return Err(AppError::Custom(
                "ffmpeg 安装包缺少 LICENSE.txt".to_string(),
            ));
        }
        // 新文件都校验过了再替换；先删 version.txt，半途失败不会误判为已安装。
        let _ = std::fs::remove_file(&version_final);
        let _ = std::fs::remove_file(&license_final);
        let _ = std::fs::remove_file(&ffmpeg_final);
        replaced = true;
        std::fs::rename(&license_tmp, &license_final)
            .map_err(|error| AppError::Custom(format!("安装 LICENSE.txt 失败: {error}")))?;
        std::fs::rename(&ffmpeg_tmp, &ffmpeg_final)
            .map_err(|error| AppError::Custom(format!("安装 ffmpeg.exe 失败: {error}")))?;
        std::fs::write(&version_final, format!("{TOOL_VERSION}\n"))
            .map_err(|error| AppError::Custom(format!("写入 version.txt 失败: {error}")))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&ffmpeg_tmp);
        let _ = std::fs::remove_file(&license_tmp);
        if replaced {
            let _ = std::fs::remove_file(&ffmpeg_final);
            let _ = std::fs::remove_file(&license_final);
            let _ = std::fs::remove_file(&version_final);
        }
    }
    result
}

async fn install_tool(app: &AppHandle) -> Result<(), String> {
    let install_dir = tool_install_dir();
    let zip_path = tool_zip_part_path();
    let proxy_url = app
        .state::<AppState>()
        .runtime_host()
        .web_client()
        .proxy_url()
        .map(str::to_string);
    run_blocking("prepare ffmpeg install dir", {
        let install_dir = install_dir.clone();
        move || -> Result<(), AppError> {
            std::fs::create_dir_all(&install_dir)
                .map_err(|error| AppError::Custom(format!("无法创建 ffmpeg 安装目录: {error}")))?;
            let _ = std::fs::remove_file(install_dir.join("ffmpeg.zip.part"));
            Ok(())
        }
    })
    .await
    .map_err(|error| error.to_string())?;
    let client = media_transfer::build_download_client(proxy_url.as_deref())
        .map_err(|error| error.to_string())?;
    if let Err(message) = download_tool_package(app, &client, &zip_path).await {
        let _ = tokio::fs::remove_file(&zip_path).await;
        return Err(message);
    }
    let extract_zip = zip_path.clone();
    let extract_dir = install_dir.clone();
    let extract_result = run_blocking("extract ffmpeg tool", move || -> Result<(), AppError> {
        extract_tool_zip(&extract_zip, &extract_dir)
    })
    .await;
    let _ = tokio::fs::remove_file(&zip_path).await;
    extract_result.map_err(|error| error.to_string())
}

// ---------------------------------------------------------------------------
// 工具命令
// ---------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn media__tool_status(app_handle: AppHandle) -> Result<MediaToolStatus, AppError> {
    Ok(tool_status(&app_handle))
}

#[tauri::command]
#[specta::specta]
pub async fn media__tool_install(app_handle: AppHandle) -> Result<MediaToolStatus, AppError> {
    if tool_ffmpeg_exe_path().is_file() && read_tool_version().as_deref() == Some(TOOL_VERSION) {
        lock_tool_state().error = None;
        return Ok(tool_status(&app_handle));
    }
    {
        let mut state = lock_tool_state();
        if state.installing {
            drop(state);
            return Ok(tool_status(&app_handle));
        }
        state.installing = true;
        state.error = None;
        state.progress = Some(MediaToolProgress {
            received_bytes: 0,
            total_bytes: TOOL_PACKAGE_SIZE,
        });
    }
    emit_tool_progress(
        &app_handle,
        MediaToolProgress {
            received_bytes: 0,
            total_bytes: TOOL_PACKAGE_SIZE,
        },
    );
    let error = match install_tool(&app_handle).await {
        Ok(()) => None,
        Err(message) => Some(message),
    };
    {
        let mut state = lock_tool_state();
        state.installing = false;
        state.progress = None;
        state.error = error;
    }
    Ok(tool_status(&app_handle))
}

#[tauri::command]
#[specta::specta]
pub async fn media__tool_path_set(
    app_handle: AppHandle,
    path: Option<String>,
) -> Result<MediaToolStatus, AppError> {
    let trimmed = path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    match trimmed {
        Some(value) => {
            if !Path::new(value).is_absolute() {
                return Err(AppError::Custom(format!(
                    "VRCX_ffmpegPath 必须是绝对路径: {value}"
                )));
            }
            media_transfer::write_config(&app_handle, CONFIG_FFMPEG_PATH_KEY, value.to_string())?;
        }
        None => media_transfer::remove_config(&app_handle, CONFIG_FFMPEG_PATH_KEY)?,
    }
    Ok(tool_status(&app_handle))
}

// ---------------------------------------------------------------------------
// 任务队列状态
// ---------------------------------------------------------------------------

struct JobControl {
    cancel: AtomicBool,
    notify: Notify,
    done: AtomicBool,
    done_notify: Notify,
}

impl JobControl {
    fn new() -> Self {
        Self {
            cancel: AtomicBool::new(false),
            notify: Notify::new(),
            done: AtomicBool::new(false),
            done_notify: Notify::new(),
        }
    }

    fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        self.notify.notify_one();
    }

    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    async fn wait_cancel(&self) {
        loop {
            if self.cancelled() {
                return;
            }
            self.notify.notified().await;
        }
    }

    fn mark_done(&self) {
        self.done.store(true, Ordering::SeqCst);
        self.done_notify.notify_one();
    }

    async fn wait_done(&self) {
        loop {
            if self.done.load(Ordering::SeqCst) {
                return;
            }
            self.done_notify.notified().await;
        }
    }
}

struct ActiveJob {
    id: String,
    run_token: u64,
    control: Arc<JobControl>,
}

struct JobsState {
    jobs: Vec<MediaJob>,
    inputs: HashMap<String, MediaJobInput>,
    active: Option<ActiveJob>,
    next_sequence: u64,
    next_run_token: u64,
}

static JOBS: OnceLock<tokio::sync::Mutex<JobsState>> = OnceLock::new();

fn jobs_mutex() -> &'static tokio::sync::Mutex<JobsState> {
    JOBS.get_or_init(|| {
        tokio::sync::Mutex::new(JobsState {
            jobs: Vec::new(),
            inputs: HashMap::new(),
            active: None,
            next_sequence: 0,
            next_run_token: 0,
        })
    })
}

fn emit_job(app: &AppHandle, job: &MediaJob) {
    if let Err(error) = app.emit(JOB_PROGRESS_EVENT, job.clone()) {
        tracing::debug!(%error, job_id = %job.id, "failed to emit media job progress");
    }
}

async fn update_job(
    app: &AppHandle,
    id: &str,
    mutate: impl FnOnce(&mut MediaJob),
) -> Option<MediaJob> {
    let snapshot = {
        let mut state = jobs_mutex().lock().await;
        let job = state.jobs.iter_mut().find(|job| job.id == id)?;
        mutate(job);
        job.clone()
    };
    emit_job(app, &snapshot);
    Some(snapshot)
}

/// 新任务插在 `jobs` 最前面，"最新在前"；FIFO 排队所以要取最后一个 queued。
fn pick_next_queued_index(jobs: &[MediaJob], has_active: bool) -> Option<usize> {
    if has_active {
        return None;
    }
    jobs.iter().rposition(|job| job.status == "queued")
}

/// 取下一个排队任务并启动（调用方需持有状态锁）；同一时间只允许一个任务运行。
fn pump_jobs_locked(state: &mut JobsState, app: &AppHandle) -> Option<MediaJob> {
    let index = pick_next_queued_index(&state.jobs, state.active.is_some())?;
    let id = state.jobs[index].id.clone();
    let Some(input) = state.inputs.remove(&id) else {
        return None;
    };
    state.next_run_token += 1;
    let run_token = state.next_run_token;
    let control = Arc::new(JobControl::new());
    {
        let job = &mut state.jobs[index];
        job.status = "running".to_string();
        job.stage = "starting".to_string();
        job.progress = Some(0.0);
        job.message = None;
    }
    let snapshot = state.jobs[index].clone();
    let task_app = app.clone();
    let task_id = id.clone();
    let task_control = Arc::clone(&control);
    tauri::async_runtime::spawn(async move {
        run_job_task(task_app, task_id, run_token, task_control, input).await;
    });
    state.active = Some(ActiveJob {
        id,
        run_token,
        control,
    });
    Some(snapshot)
}

// ---------------------------------------------------------------------------
// 任务命令
// ---------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn media__job_start(
    app_handle: AppHandle,
    input: MediaJobInput,
) -> Result<MediaJob, AppError> {
    let download_dir = {
        let app_state = app_handle.state::<AppState>();
        media_transfer::ensure_download_dir(app_state.runtime_host())?
    };
    let kind = validate_job_input(&input, &download_dir).map_err(AppError::Custom)?;
    if kind.needs_ffmpeg() {
        resolve_ffmpeg(&app_handle)?;
    }
    let label = job_label(&input, kind);
    let created_at = chrono::Utc::now().timestamp_millis();
    let (snapshot, started) = {
        let mut state = jobs_mutex().lock().await;
        state.next_sequence += 1;
        let id = format!("job-{created_at:x}-{:x}", state.next_sequence);
        let job = MediaJob {
            id: id.clone(),
            kind: kind.as_str().to_string(),
            label,
            status: "queued".to_string(),
            stage: "queued".to_string(),
            progress: None,
            message: None,
            output_path: None,
            output_url: None,
            created_at,
        };
        state.jobs.insert(0, job);
        state.inputs.insert(id.clone(), input);
        let started = pump_jobs_locked(&mut state, &app_handle);
        let snapshot = state.jobs.iter().find(|job| job.id == id).cloned();
        (snapshot, started)
    };
    if let Some(started) = started.as_ref() {
        if Some(&started.id) != snapshot.as_ref().map(|job| &job.id) {
            emit_job(&app_handle, started);
        }
    }
    let Some(snapshot) = snapshot else {
        return Err(AppError::Custom(
            "Failed to create the media job.".to_string(),
        ));
    };
    emit_job(&app_handle, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
#[specta::specta]
pub async fn media__job_list(app_handle: AppHandle) -> Result<Vec<MediaJob>, AppError> {
    // 启动后第一次读任务列表时，顺手收尾上次退出时留下的录制文件。
    if !RECORD_RECOVERY_DONE.swap(true, Ordering::SeqCst) {
        let app = app_handle.clone();
        tokio::task::spawn_blocking(move || {
            let dir = media_transfer::ensure_download_dir(app.state::<AppState>().runtime_host());
            match dir {
                Ok(dir) => {
                    let count = recover_interrupted_recordings(&dir, SystemTime::now());
                    if count > 0 {
                        tracing::info!(count, "recovered interrupted live recordings");
                    }
                }
                Err(error) => tracing::debug!(%error, "live recording recovery skipped"),
            }
        });
    }
    Ok(jobs_mutex().lock().await.jobs.clone())
}

#[tauri::command]
#[specta::specta]
pub async fn media__job_cancel(app_handle: AppHandle, id: String) -> Result<MediaJob, AppError> {
    let (job, control) = {
        let mut state = jobs_mutex().lock().await;
        let Some(index) = state.jobs.iter().position(|job| job.id == id) else {
            return Err(AppError::Custom(format!("Media job not found: {id}")));
        };
        let status = state.jobs[index].status.clone();
        if matches!(status.as_str(), "completed" | "failed" | "cancelled") {
            return Ok(state.jobs[index].clone());
        }
        if status == "queued" {
            state.jobs[index].status = "cancelled".to_string();
            state.jobs[index].stage = "cancelled".to_string();
            state.jobs[index].progress = None;
            state.inputs.remove(&id);
            let job = state.jobs[index].clone();
            drop(state);
            emit_job(&app_handle, &job);
            return Ok(job);
        }
        let control = state
            .active
            .as_ref()
            .filter(|active| active.id == id)
            .map(|active| Arc::clone(&active.control));
        (state.jobs[index].clone(), control)
    };
    if let Some(control) = control {
        control.cancel();
        let _ = tokio::time::timeout(COMMAND_WAIT_TIMEOUT, control.wait_done()).await;
    }
    let snapshot = {
        let state = jobs_mutex().lock().await;
        state
            .jobs
            .iter()
            .find(|job| job.id == id)
            .cloned()
            .unwrap_or(job)
    };
    Ok(snapshot)
}

#[tauri::command]
#[specta::specta]
pub async fn media__job_remove(id: String) -> Result<(), AppError> {
    let mut state = jobs_mutex().lock().await;
    let Some(index) = state.jobs.iter().position(|job| job.id == id) else {
        return Ok(());
    };
    let is_active = state.active.as_ref().is_some_and(|active| active.id == id)
        || state.jobs[index].status == "running";
    if is_active {
        return Err(AppError::Custom(
            "Cancel the active job before removing it.".to_string(),
        ));
    }
    state.jobs.remove(index);
    state.inputs.remove(&id);
    Ok(())
}

// ---------------------------------------------------------------------------
// 入参校验（纯函数，可单测）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum JobKind {
    MergeDash,
    Transcode,
    DanmakuBurn,
    MusicHls,
    UploadPublic,
    UploadPlaylist,
    RecordLive,
}

impl JobKind {
    fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim() {
            "merge_dash" => Ok(Self::MergeDash),
            "transcode" => Ok(Self::Transcode),
            "danmaku_burn" => Ok(Self::DanmakuBurn),
            "music_hls" => Ok(Self::MusicHls),
            "upload_public" => Ok(Self::UploadPublic),
            "upload_playlist" => Ok(Self::UploadPlaylist),
            "record_live" => Ok(Self::RecordLive),
            other => Err(format!("未知的媒体任务类型: {other}")),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::MergeDash => "merge_dash",
            Self::Transcode => "transcode",
            Self::DanmakuBurn => "danmaku_burn",
            Self::MusicHls => "music_hls",
            Self::UploadPublic => "upload_public",
            Self::UploadPlaylist => "upload_playlist",
            Self::RecordLive => "record_live",
        }
    }

    fn needs_ffmpeg(self) -> bool {
        !matches!(self, Self::UploadPublic | Self::UploadPlaylist)
    }
}

fn validate_http_url(raw: Option<&str>, field: &str) -> Result<(), String> {
    let value = raw
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("缺少 {field}"))?;
    let url =
        reqwest::Url::parse(value).map_err(|error| format!("{field} 不是有效 URL: {error}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("{field} 只支持 http/https: {}", url.scheme()));
    }
    Ok(())
}

/// 输入文件：绝对路径直接接受（必须存在）；相对路径只在下载目录内查找。
fn resolve_input_file(raw: &str, download_dir: &Path) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("inputPath 不能为空".to_string());
    }
    let path = PathBuf::from(trimmed);
    if path.is_absolute() {
        return if path.is_file() {
            Ok(path)
        } else {
            Err(format!("输入文件不存在: {trimmed}"))
        };
    }
    if path.components().any(|component| {
        matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(format!("输入路径无效: {trimmed}"));
    }
    let joined = download_dir.join(&path);
    if joined.is_file() {
        Ok(joined)
    } else {
        Err(format!("输入文件不存在: {trimmed}"))
    }
}

/// 输入目录：与 `resolve_input_file` 同样的解析规则，但要求目标必须是目录。
fn resolve_input_dir(raw: &str, download_dir: &Path) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("inputPath 不能为空".to_string());
    }
    let path = PathBuf::from(trimmed);
    if path.is_absolute() {
        return if path.is_dir() {
            Ok(path)
        } else {
            Err(format!("输入目录不存在: {trimmed}"))
        };
    }
    if path.components().any(|component| {
        matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(format!("输入路径无效: {trimmed}"));
    }
    let joined = download_dir.join(&path);
    if joined.is_dir() {
        Ok(joined)
    } else {
        Err(format!("输入目录不存在: {trimmed}"))
    }
}

fn validate_job_input(input: &MediaJobInput, download_dir: &Path) -> Result<JobKind, String> {
    let kind = JobKind::parse(&input.kind)?;
    match kind {
        JobKind::MergeDash => {
            validate_http_url(input.video_url.as_deref(), "videoUrl")?;
            validate_http_url(input.audio_url.as_deref(), "audioUrl")?;
        }
        JobKind::Transcode => {
            let raw = input
                .input_path
                .as_deref()
                .ok_or_else(|| "缺少 inputPath".to_string())?;
            resolve_input_file(raw, download_dir)?;
        }
        JobKind::DanmakuBurn => {
            let raw = input
                .input_path
                .as_deref()
                .ok_or_else(|| "缺少 inputPath".to_string())?;
            resolve_input_file(raw, download_dir)?;
            if input.cid.unwrap_or(0) <= 0 {
                return Err("danmaku_burn 需要有效的 cid".to_string());
            }
        }
        JobKind::MusicHls => {
            let songs = input.songs.as_deref().unwrap_or(&[]);
            if songs.is_empty() {
                return Err("music_hls 需要至少一首歌曲".to_string());
            }
            for (index, song) in songs.iter().enumerate() {
                validate_http_url(
                    Some(song.audio_url.as_str()),
                    &format!("songs[{index}].audioUrl"),
                )?;
                if let Some(cover) = song
                    .cover_url
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                {
                    validate_http_url(Some(cover), &format!("songs[{index}].coverUrl"))?;
                }
            }
            let mode = input.mode.as_deref().unwrap_or("audio").trim();
            if !matches!(mode, "audio" | "cover" | "lyric") {
                return Err(format!("不支持的歌单模式: {mode}"));
            }
            let quality = input.quality.as_deref().unwrap_or("standard").trim();
            if !matches!(quality, "standard" | "higher" | "exhigh" | "lossless") {
                return Err(format!("不支持的音质: {quality}"));
            }
        }
        JobKind::UploadPublic => {
            let raw = input
                .path
                .as_deref()
                .ok_or_else(|| "缺少 path".to_string())?;
            let resolved = resolve_input_file(raw, download_dir)?;
            let is_mp4 = resolved
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("mp4"));
            if !is_mp4 {
                return Err("upload_public 只支持 mp4 文件".to_string());
            }
        }
        JobKind::UploadPlaylist => {
            let raw = input
                .input_path
                .as_deref()
                .ok_or_else(|| "缺少 inputPath".to_string())?;
            let folder = resolve_input_dir(raw, download_dir)?;
            collect_playlist_files(&folder)?;
        }
        JobKind::RecordLive => {
            validate_http_url(input.video_url.as_deref(), "videoUrl")?;
        }
    }
    Ok(kind)
}

fn job_label(input: &MediaJobInput, kind: JobKind) -> String {
    let pick = |value: Option<&str>| {
        value
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
    };
    let file_name_of = |value: Option<&str>| {
        pick(value).and_then(|path| {
            Path::new(&path)
                .file_name()
                .and_then(|name| name.to_str())
                .map(ToOwned::to_owned)
        })
    };
    match kind {
        JobKind::MergeDash => {
            pick(input.file_name.as_deref()).unwrap_or_else(|| "video.mp4".to_string())
        }
        JobKind::Transcode => file_name_of(input.file_name.as_deref())
            .or_else(|| file_name_of(input.input_path.as_deref()))
            .unwrap_or_else(|| "transcode".to_string()),
        JobKind::DanmakuBurn => file_name_of(input.input_path.as_deref())
            .or_else(|| pick(input.file_name.as_deref()))
            .unwrap_or_else(|| "danmaku".to_string()),
        JobKind::MusicHls => {
            pick(input.output_name.as_deref()).unwrap_or_else(|| "music".to_string())
        }
        JobKind::UploadPublic => {
            file_name_of(input.path.as_deref()).unwrap_or_else(|| "upload".to_string())
        }
        JobKind::UploadPlaylist => pick(input.output_name.as_deref())
            .or_else(|| file_name_of(input.input_path.as_deref()))
            .unwrap_or_else(|| "playlist".to_string()),
        JobKind::RecordLive => {
            pick(input.file_name.as_deref()).unwrap_or_else(|| "live".to_string())
        }
    }
}

fn desired_mp4_name(raw: Option<&str>, fallback_stem: Option<&str>, fallback: &str) -> String {
    let raw = raw.map(str::trim).filter(|value| !value.is_empty());
    let mut name = match raw {
        Some(value) => media_transfer::sanitize_file_name(value),
        None => match fallback_stem.filter(|stem| !stem.trim().is_empty()) {
            Some(stem) => media_transfer::sanitize_file_name(&format!("{stem}.mp4")),
            None => fallback.to_string(),
        },
    };
    if !name.to_ascii_lowercase().ends_with(".mp4") {
        name.push_str(".mp4");
    }
    name
}

fn choose_output_file(download_dir: &Path, desired: &str) -> PathBuf {
    let name = media_transfer::choose_file_name(download_dir, desired, &[]);
    download_dir.join(name)
}

fn audio_bitrate(quality: &str) -> &'static str {
    match quality.trim() {
        "higher" => "192k",
        "exhigh" => "256k",
        "lossless" => "320k",
        _ => "128k",
    }
}

// ---------------------------------------------------------------------------
// 任务执行公共件
// ---------------------------------------------------------------------------

enum JobError {
    Cancelled,
    Failed(String),
}

impl From<AppError> for JobError {
    fn from(error: AppError) -> Self {
        Self::Failed(error.to_string())
    }
}

struct JobOutput {
    output_path: String,
    output_url: Option<String>,
    message: Option<String>,
}

enum JobOutcome {
    Completed {
        output_path: Option<String>,
        output_url: Option<String>,
        message: Option<String>,
    },
    Failed(String),
    Cancelled,
}

struct JobReporter {
    app: AppHandle,
    id: String,
    last_progress_emit: Option<Instant>,
}

impl JobReporter {
    fn new(app: AppHandle, id: String) -> Self {
        Self {
            app,
            id,
            last_progress_emit: None,
        }
    }

    async fn set_stage(&mut self, stage: &str, progress: Option<f32>) {
        let app = self.app.clone();
        let id = self.id.clone();
        let stage = stage.to_string();
        update_job(&app, &id, |job| {
            if job.status == "running" {
                job.stage = stage;
                job.progress = progress;
                job.message = None;
            }
        })
        .await;
        self.last_progress_emit = Some(Instant::now());
    }

    async fn set_progress(&mut self, progress: f32) {
        let now = Instant::now();
        if self
            .last_progress_emit
            .is_some_and(|last| now.duration_since(last) < PROGRESS_EMIT_INTERVAL)
        {
            return;
        }
        self.last_progress_emit = Some(now);
        let app = self.app.clone();
        let id = self.id.clone();
        let progress = progress.clamp(0.0, 1.0);
        update_job(&app, &id, |job| {
            if job.status == "running" {
                job.progress = Some(progress);
            }
        })
        .await;
    }

    /// 只更新提示文字，不改阶段与进度（录制直播的耗时/体积提示用）。
    async fn set_message(&mut self, message: Option<String>) {
        let app = self.app.clone();
        let id = self.id.clone();
        update_job(&app, &id, |job| {
            if job.status == "running" {
                job.message = message;
            }
        })
        .await;
    }
}

async fn run_job_task(
    app: AppHandle,
    id: String,
    run_token: u64,
    control: Arc<JobControl>,
    input: MediaJobInput,
) {
    let mut reporter = JobReporter::new(app.clone(), id.clone());
    let outcome = execute_job(&app, &id, &control, &input, &mut reporter).await;
    // 已经正常完成的任务（例如 record_live 取消即保存）不能被覆盖成 cancelled。
    let outcome = match outcome {
        JobOutcome::Completed { .. } => outcome,
        _ if control.cancelled() => JobOutcome::Cancelled,
        other => other,
    };
    finish_job(&app, &id, run_token, &control, outcome).await;
}

async fn execute_job(
    app: &AppHandle,
    id: &str,
    control: &JobControl,
    input: &MediaJobInput,
    reporter: &mut JobReporter,
) -> JobOutcome {
    let download_dir =
        match media_transfer::ensure_download_dir(app.state::<AppState>().runtime_host()) {
            Ok(dir) => dir,
            Err(error) => return JobOutcome::Failed(error.to_string()),
        };
    let temp_root = download_dir.join(TMP_DIR_NAME);
    let temp_dir = temp_root.join(id);
    if let Err(error) = tokio::fs::create_dir_all(&temp_dir).await {
        return JobOutcome::Failed(format!("无法创建任务临时目录: {error}"));
    }
    let result = match input.kind.as_str() {
        "merge_dash" => {
            run_merge_dash(app, control, input, reporter, &download_dir, &temp_dir).await
        }
        "transcode" => run_transcode(app, control, input, reporter, &download_dir).await,
        "danmaku_burn" => {
            run_danmaku_burn(app, control, input, reporter, &download_dir, &temp_dir).await
        }
        "music_hls" => run_music_hls(app, control, input, reporter, &download_dir, &temp_dir).await,
        "upload_public" => run_upload_public(app, control, input, reporter, &download_dir).await,
        "upload_playlist" => {
            run_upload_playlist(app, control, input, reporter, &download_dir).await
        }
        "record_live" => run_record_live(app, control, input, reporter, &download_dir).await,
        other => Err(JobError::Failed(format!("未知的媒体任务类型: {other}"))),
    };
    let _ = tokio::fs::remove_dir_all(&temp_dir).await;
    let _ = tokio::fs::remove_dir(&temp_root).await;
    match result {
        Ok(output) => JobOutcome::Completed {
            output_path: Some(output.output_path),
            output_url: output.output_url,
            message: output.message,
        },
        Err(JobError::Cancelled) => JobOutcome::Cancelled,
        Err(JobError::Failed(message)) => JobOutcome::Failed(message),
    }
}

async fn finish_job(
    app: &AppHandle,
    id: &str,
    run_token: u64,
    control: &JobControl,
    outcome: JobOutcome,
) {
    let (snapshot, started) = {
        let mut state = jobs_mutex().lock().await;
        if state
            .active
            .as_ref()
            .is_some_and(|active| active.run_token == run_token)
        {
            state.active = None;
        }
        let snapshot = state.jobs.iter_mut().find(|job| job.id == id).map(|job| {
            match &outcome {
                JobOutcome::Completed {
                    output_path,
                    output_url,
                    message,
                } => {
                    job.status = "completed".to_string();
                    job.stage = "completed".to_string();
                    job.progress = Some(1.0);
                    job.message = message.clone();
                    job.output_path = output_path.clone();
                    job.output_url = output_url.clone();
                }
                JobOutcome::Failed(message) => {
                    job.status = "failed".to_string();
                    job.stage = "failed".to_string();
                    job.message = Some(message.clone());
                }
                JobOutcome::Cancelled => {
                    job.status = "cancelled".to_string();
                    job.stage = "cancelled".to_string();
                    job.message = None;
                }
            }
            job.clone()
        });
        let started = if state.active.is_none() {
            pump_jobs_locked(&mut state, app)
        } else {
            None
        };
        (snapshot, started)
    };
    if let Some(snapshot) = snapshot.as_ref() {
        emit_job(app, snapshot);
    }
    if let Some(started) = started.as_ref() {
        emit_job(app, started);
    }
    control.mark_done();
}

fn build_job_client(app: &AppHandle) -> Result<reqwest::Client, JobError> {
    let proxy_url = app
        .state::<AppState>()
        .runtime_host()
        .web_client()
        .proxy_url()
        .map(str::to_string);
    media_transfer::build_download_client(proxy_url.as_deref())
        .map_err(|error| JobError::Failed(error.to_string()))
}

async fn local_media_url(app: &AppHandle, relative: &str) -> Option<String> {
    match media_transfer::ensure_server_running(app).await {
        Ok((port, token)) => Some(media_transfer::build_media_url(
            &format!("http://127.0.0.1:{port}"),
            &token,
            relative,
        )),
        Err(error) => {
            tracing::warn!(%error, relative, "failed to build local media link for job output");
            None
        }
    }
}

fn path_arg(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

// ---------------------------------------------------------------------------
// 下载 / ffmpeg 进程辅助
// ---------------------------------------------------------------------------

async fn download_to_file(
    client: &reqwest::Client,
    url: &str,
    referer: Option<&str>,
    target: &Path,
    control: &JobControl,
    mut progress: Option<(&mut JobReporter, (f32, f32))>,
) -> Result<u64, JobError> {
    if control.cancelled() {
        return Err(JobError::Cancelled);
    }
    let mut request = client.get(url).header(reqwest::header::ACCEPT, "*/*");
    if let Some(referer) = referer.map(str::trim).filter(|value| !value.is_empty()) {
        request = request.header(reqwest::header::REFERER, referer);
    }
    let send_future = request.send();
    tokio::pin!(send_future);
    let mut response = tokio::select! {
        biased;
        _ = control.wait_cancel() => return Err(JobError::Cancelled),
        result = &mut send_future => result.map_err(|error| JobError::Failed(format!(
            "下载失败: {}",
            media_transfer::reqwest_error_message(&error)
        )))?,
    };
    let status = response.status();
    if !status.is_success() {
        return Err(JobError::Failed(format!(
            "下载失败: HTTP {}",
            status.as_u16()
        )));
    }
    let total = response.content_length();
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| JobError::Failed(format!("无法创建临时目录: {error}")))?;
    }
    let mut file = tokio::fs::File::create(target)
        .await
        .map_err(|error| JobError::Failed(format!("无法创建临时文件: {error}")))?;
    let mut received: u64 = 0;
    loop {
        let chunk = tokio::select! {
            biased;
            _ = control.wait_cancel() => return Err(JobError::Cancelled),
            result = response.chunk() => result,
        };
        match chunk {
            Ok(Some(bytes)) => {
                file.write_all(&bytes)
                    .await
                    .map_err(|error| JobError::Failed(format!("写入临时文件失败: {error}")))?;
                received = received.saturating_add(bytes.len() as u64);
                if let (Some((reporter, range)), Some(total)) = (progress.as_mut(), total) {
                    if total > 0 {
                        let fraction = (received as f32 / total as f32).clamp(0.0, 1.0);
                        reporter
                            .set_progress(range.0 + (range.1 - range.0) * fraction)
                            .await;
                    }
                }
            }
            Ok(None) => break,
            Err(error) => {
                return Err(JobError::Failed(format!(
                    "下载中断: {}",
                    media_transfer::reqwest_error_message(&error)
                )))
            }
        }
    }
    file.flush()
        .await
        .map_err(|error| JobError::Failed(format!("写入临时文件失败: {error}")))?;
    let _ = file.sync_all().await;
    Ok(received)
}

struct MediaProbe {
    duration: Option<f64>,
    width: Option<u32>,
    height: Option<u32>,
}

async fn probe_media(ffmpeg: &Path, input: &Path) -> MediaProbe {
    let mut command = Command::new(ffmpeg);
    command
        .arg("-hide_banner")
        .arg("-i")
        .arg(input)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    hide_console_window(&mut command);
    let output = command.output().await;
    match output {
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let dimensions = parse_video_dimensions(&stderr);
            MediaProbe {
                duration: parse_duration_line(&stderr),
                width: dimensions.map(|(width, _)| width),
                height: dimensions.map(|(_, height)| height),
            }
        }
        Err(error) => {
            tracing::debug!(%error, "ffmpeg probe failed");
            MediaProbe {
                duration: None,
                width: None,
                height: None,
            }
        }
    }
}

/// 解析 ffmpeg `-progress` 输出行，返回已处理时长（秒）。
fn parse_progress_line(line: &str) -> Option<f64> {
    let line = line.trim();
    if let Some(value) = line.strip_prefix("out_time_us=") {
        return parse_microseconds(value);
    }
    // ffmpeg 的历史命名：`out_time_ms` 实际也是微秒。
    if let Some(value) = line.strip_prefix("out_time_ms=") {
        return parse_microseconds(value);
    }
    if let Some(value) = line.strip_prefix("out_time=") {
        return parse_hms_time(value.trim());
    }
    None
}

fn parse_microseconds(value: &str) -> Option<f64> {
    let value = value.trim();
    if value.eq_ignore_ascii_case("N/A") {
        return None;
    }
    let micros = value.parse::<i64>().ok()?;
    if micros < 0 {
        return None;
    }
    Some(micros as f64 / 1_000_000.0)
}

fn parse_hms_time(value: &str) -> Option<f64> {
    if value.is_empty() || value.eq_ignore_ascii_case("N/A") || value.starts_with('-') {
        return None;
    }
    let mut parts = value.split(':');
    let hours = parts.next()?.trim().parse::<u64>().ok()?;
    let minutes = parts.next()?.trim().parse::<u64>().ok()?;
    let seconds = parts.next()?.trim().parse::<f64>().ok()?;
    if parts.next().is_some() || !seconds.is_finite() || seconds < 0.0 {
        return None;
    }
    Some(hours as f64 * 3600.0 + minutes as f64 * 60.0 + seconds)
}

/// 从 `ffmpeg -i` 的 stderr 里读 `Duration: HH:MM:SS.xx`。
fn parse_duration_line(stderr: &str) -> Option<f64> {
    let index = stderr.find("Duration:")?;
    let rest = stderr[index + "Duration:".len()..].trim_start();
    let token = rest.split([',', '\n', '\r']).next()?.trim();
    parse_hms_time(token)
}

/// 从 `ffmpeg -i` 的 stderr 的视频流行里读 `宽x高`。
fn parse_video_dimensions(stderr: &str) -> Option<(u32, u32)> {
    let index = stderr.find("Video:")?;
    let rest = &stderr[index..];
    let line = rest.lines().next().unwrap_or(rest);
    let bytes = line.as_bytes();
    let mut cursor = 0usize;
    while cursor < bytes.len() {
        if !bytes[cursor].is_ascii_digit() {
            cursor += 1;
            continue;
        }
        let width_start = cursor;
        while cursor < bytes.len() && bytes[cursor].is_ascii_digit() {
            cursor += 1;
        }
        let width_end = cursor;
        if cursor >= bytes.len() || (bytes[cursor] != b'x' && bytes[cursor] != b'X') {
            continue;
        }
        cursor += 1;
        let height_start = cursor;
        while cursor < bytes.len() && bytes[cursor].is_ascii_digit() {
            cursor += 1;
        }
        if cursor == height_start {
            continue;
        }
        let Ok(width) = line[width_start..width_end].parse::<u32>() else {
            continue;
        };
        let Ok(height) = line[height_start..cursor].parse::<u32>() else {
            continue;
        };
        if width > 0 && height > 0 && width <= 16_384 && height <= 16_384 {
            return Some((width, height));
        }
    }
    None
}

/// ffmpeg 是命令行程序：主程序没有控制台，直接启动会新开一个可见的黑色窗口，
/// 窗口一被关掉任务就中断（退出码 0xC000013A）。后台任务一律不显示窗口。
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hide_console_window(command: &mut Command) {
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    #[cfg(not(windows))]
    let _ = command;
}

/// 运行 ffmpeg：`-progress pipe:1` 读进度，stderr 保留尾部错误；取消时杀进程。
async fn run_ffmpeg(
    ffmpeg: &Path,
    args: &[String],
    duration: Option<f64>,
    control: &JobControl,
    reporter: &mut JobReporter,
    progress_range: (f32, f32),
) -> Result<(), JobError> {
    if control.cancelled() {
        return Err(JobError::Cancelled);
    }
    let mut command = Command::new(ffmpeg);
    command
        .arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-nostdin")
        .arg("-y")
        .arg("-progress")
        .arg("pipe:1")
        .arg("-nostats")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    hide_console_window(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| JobError::Failed(format!("无法启动 ffmpeg: {error}")))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let stderr_task = tokio::spawn(async move {
        let mut tail: VecDeque<String> = VecDeque::new();
        if let Some(stderr) = stderr {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let line = line.trim_end().to_string();
                if line.is_empty() {
                    continue;
                }
                if tail.len() >= FFMPEG_ERR_TAIL_LINES {
                    tail.pop_front();
                }
                tail.push_back(line);
            }
        }
        tail
    });
    let mut cancelled = false;
    if let Some(stdout) = stdout {
        let mut lines = BufReader::new(stdout).lines();
        loop {
            tokio::select! {
                biased;
                _ = control.wait_cancel() => {
                    cancelled = true;
                    break;
                }
                line = lines.next_line() => {
                    match line {
                        Ok(Some(line)) => {
                            if let Some(seconds) = parse_progress_line(&line) {
                                if let Some(duration) = duration.filter(|value| *value > 0.0) {
                                    let fraction = (seconds / duration).clamp(0.0, 1.0) as f32;
                                    let mapped = progress_range.0
                                        + (progress_range.1 - progress_range.0) * fraction;
                                    reporter.set_progress(mapped).await;
                                }
                            }
                        }
                        Ok(None) => break,
                        Err(_) => break,
                    }
                }
            }
        }
    }
    let exit_result = if cancelled {
        None
    } else {
        tokio::select! {
            biased;
            _ = control.wait_cancel() => None,
            result = child.wait() => Some(result),
        }
    };
    let Some(exit_result) = exit_result.filter(|_| !control.cancelled()) else {
        let _ = child.kill().await;
        let _ = child.wait().await;
        let _ = tokio::time::timeout(Duration::from_secs(2), stderr_task).await;
        return Err(JobError::Cancelled);
    };
    let exit_status = match exit_result {
        Ok(status) => status,
        Err(error) => {
            let _ = tokio::time::timeout(Duration::from_secs(2), stderr_task).await;
            return Err(JobError::Failed(format!("等待 ffmpeg 退出失败: {error}")));
        }
    };
    let tail = match tokio::time::timeout(Duration::from_secs(2), stderr_task).await {
        Ok(Ok(tail)) => tail,
        _ => VecDeque::new(),
    };
    if exit_status.success() {
        Ok(())
    } else {
        let lines: Vec<String> = tail.into_iter().collect();
        let detail = if lines.is_empty() {
            format!("ffmpeg 退出码 {exit_status}")
        } else {
            format!("ffmpeg 退出码 {exit_status}: {}", lines.join("\n"))
        };
        Err(JobError::Failed(detail))
    }
}

// ---------------------------------------------------------------------------
// 各类型任务
// ---------------------------------------------------------------------------

async fn run_merge_dash(
    app: &AppHandle,
    control: &JobControl,
    input: &MediaJobInput,
    reporter: &mut JobReporter,
    download_dir: &Path,
    temp_dir: &Path,
) -> Result<JobOutput, JobError> {
    let ffmpeg = resolve_ffmpeg(app)?;
    let video_url = input.video_url.as_deref().unwrap_or("").trim();
    let audio_url = input.audio_url.as_deref().unwrap_or("").trim();
    let referer = input.referer.as_deref();
    let client = build_job_client(app)?;
    let video_path = temp_dir.join("video.m4s");
    let audio_path = temp_dir.join("audio.m4s");
    reporter.set_stage("downloading", Some(0.0)).await;
    download_to_file(
        &client,
        video_url,
        referer,
        &video_path,
        control,
        Some((reporter, (0.0, 0.45))),
    )
    .await?;
    download_to_file(
        &client,
        audio_url,
        referer,
        &audio_path,
        control,
        Some((reporter, (0.45, 0.9))),
    )
    .await?;
    let desired = desired_mp4_name(input.file_name.as_deref(), None, "video.mp4");
    let output_path = choose_output_file(download_dir, &desired);
    let probe = probe_media(&ffmpeg, &video_path).await;
    reporter.set_stage("merging", Some(0.9)).await;
    let args = vec![
        "-i".to_string(),
        path_arg(&video_path),
        "-i".to_string(),
        path_arg(&audio_path),
        "-c".to_string(),
        "copy".to_string(),
        "-movflags".to_string(),
        "+faststart".to_string(),
        path_arg(&output_path),
    ];
    if let Err(error) = run_ffmpeg(
        &ffmpeg,
        &args,
        probe.duration,
        control,
        reporter,
        (0.9, 1.0),
    )
    .await
    {
        let _ = tokio::fs::remove_file(&output_path).await;
        return Err(error);
    }
    let file_name = output_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("video.mp4")
        .to_string();
    let output_url = local_media_url(app, &file_name).await;
    Ok(JobOutput {
        output_path: output_path.to_string_lossy().into_owned(),
        output_url,
        message: None,
    })
}

async fn run_transcode(
    app: &AppHandle,
    control: &JobControl,
    input: &MediaJobInput,
    reporter: &mut JobReporter,
    download_dir: &Path,
) -> Result<JobOutput, JobError> {
    let ffmpeg = resolve_ffmpeg(app)?;
    let input_path = resolve_input_file(input.input_path.as_deref().unwrap_or(""), download_dir)
        .map_err(JobError::Failed)?;
    let stem = input_path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("video")
        .to_string();
    let desired = desired_mp4_name(input.file_name.as_deref(), Some(&stem), "video.mp4");
    let output_path = choose_output_file(download_dir, &desired);
    let probe = probe_media(&ffmpeg, &input_path).await;
    reporter.set_stage("transcoding", Some(0.0)).await;
    let args = vec![
        "-i".to_string(),
        path_arg(&input_path),
        "-c:v".to_string(),
        "libx264".to_string(),
        "-preset".to_string(),
        "veryfast".to_string(),
        "-crf".to_string(),
        "23".to_string(),
        "-pix_fmt".to_string(),
        "yuv420p".to_string(),
        "-c:a".to_string(),
        "aac".to_string(),
        "-b:a".to_string(),
        "192k".to_string(),
        "-movflags".to_string(),
        "+faststart".to_string(),
        path_arg(&output_path),
    ];
    if let Err(error) = run_ffmpeg(
        &ffmpeg,
        &args,
        probe.duration,
        control,
        reporter,
        (0.0, 1.0),
    )
    .await
    {
        let _ = tokio::fs::remove_file(&output_path).await;
        return Err(error);
    }
    let file_name = output_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default()
        .to_string();
    let output_url = local_media_url(app, &file_name).await;
    Ok(JobOutput {
        output_path: output_path.to_string_lossy().into_owned(),
        output_url,
        message: None,
    })
}

fn danmaku_items_from_value(value: &Value) -> Vec<DanmakuItem> {
    value
        .get("items")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(DanmakuItem {
                        time: item.get("time")?.as_f64()?,
                        mode: item.get("mode")?.as_i64()?,
                        size: item.get("size")?.as_i64()?,
                        color: item.get("color")?.as_i64()?,
                        text: item.get("text")?.as_str()?.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

async fn run_danmaku_burn(
    app: &AppHandle,
    control: &JobControl,
    input: &MediaJobInput,
    reporter: &mut JobReporter,
    download_dir: &Path,
    temp_dir: &Path,
) -> Result<JobOutput, JobError> {
    let ffmpeg = resolve_ffmpeg(app)?;
    let input_path = resolve_input_file(input.input_path.as_deref().unwrap_or(""), download_dir)
        .map_err(JobError::Failed)?;
    let cid = input.cid.unwrap_or(0);
    if cid <= 0 {
        return Err(JobError::Failed("danmaku_burn 需要有效的 cid".to_string()));
    }
    reporter.set_stage("fetching_danmaku", None).await;
    let danmaku_value = super::bili_api::bili__danmaku(app.clone(), cid)
        .await
        .map_err(JobError::from)?;
    let items = danmaku_items_from_value(&danmaku_value);
    let probe = probe_media(&ffmpeg, &input_path).await;
    let width = probe.width.unwrap_or(DEFAULT_VIDEO_WIDTH);
    let height = probe.height.unwrap_or(DEFAULT_VIDEO_HEIGHT);
    reporter.set_stage("preparing", None).await;
    let ass_text = danmaku_to_ass(&items, width, height, DanmakuAssOptions::default());
    let ass_path = temp_dir.join("danmaku.ass");
    tokio::fs::write(&ass_path, ass_text)
        .await
        .map_err(|error| JobError::Failed(format!("写入弹幕字幕失败: {error}")))?;
    let stem = input_path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("video");
    let fallback_stem = format!("{stem}_danmaku");
    let desired = desired_mp4_name(
        input.file_name.as_deref(),
        Some(&fallback_stem),
        "danmaku.mp4",
    );
    let output_path = choose_output_file(download_dir, &desired);
    let ass_arg = format!("ass={}", escape_ass_path(&path_arg(&ass_path)));
    let build_args = |audio_codec: &str| {
        vec![
            "-i".to_string(),
            path_arg(&input_path),
            "-vf".to_string(),
            ass_arg.clone(),
            "-c:v".to_string(),
            "libx264".to_string(),
            "-preset".to_string(),
            "veryfast".to_string(),
            "-crf".to_string(),
            "23".to_string(),
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-c:a".to_string(),
            audio_codec.to_string(),
            path_arg(&output_path),
        ]
    };
    reporter.set_stage("burning", Some(0.0)).await;
    let first = run_ffmpeg(
        &ffmpeg,
        &build_args("copy"),
        probe.duration,
        control,
        reporter,
        (0.0, 1.0),
    )
    .await;
    if let Err(error) = first {
        if matches!(&error, JobError::Cancelled) {
            let _ = tokio::fs::remove_file(&output_path).await;
            return Err(error);
        }
        // 输入音频若不是 mp4 兼容编码（如某些 mkv 音轨），`-c:a copy` 会失败；改用 aac 重试一次。
        let _ = tokio::fs::remove_file(&output_path).await;
        reporter.set_stage("burning", Some(0.0)).await;
        if let Err(error) = run_ffmpeg(
            &ffmpeg,
            &build_args("aac"),
            probe.duration,
            control,
            reporter,
            (0.0, 1.0),
        )
        .await
        {
            let _ = tokio::fs::remove_file(&output_path).await;
            return Err(error);
        }
    }
    let file_name = output_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default()
        .to_string();
    let output_url = local_media_url(app, &file_name).await;
    Ok(JobOutput {
        output_path: output_path.to_string_lossy().into_owned(),
        output_url,
        message: None,
    })
}

fn build_hls_args(
    mode: &str,
    bitrate: &str,
    cover_path: Option<&Path>,
    audio_path: &Path,
    lyric_ass: Option<&Path>,
    segment_pattern: &Path,
    playlist_path: &Path,
) -> Vec<String> {
    let mut args = Vec::new();
    if mode == "audio" {
        args.push("-i".to_string());
        args.push(path_arg(audio_path));
        args.push("-vn".to_string());
        args.push("-c:a".to_string());
        args.push("aac".to_string());
        args.push("-b:a".to_string());
        args.push(bitrate.to_string());
    } else {
        if let Some(cover) = cover_path {
            args.push("-loop".to_string());
            args.push("1".to_string());
            args.push("-i".to_string());
            args.push(path_arg(cover));
        } else {
            args.push("-f".to_string());
            args.push("lavfi".to_string());
            args.push("-i".to_string());
            args.push(format!("color=c=black:s={HLS_WIDTH}x{HLS_HEIGHT}"));
        }
        args.push("-i".to_string());
        args.push(path_arg(audio_path));
        for value in [
            "-c:v",
            "libx264",
            "-tune",
            "stillimage",
            "-pix_fmt",
            "yuv420p",
            "-r",
            "25",
            "-g",
            "50",
            "-c:a",
            "aac",
            "-b:a",
        ] {
            args.push(value.to_string());
        }
        args.push(bitrate.to_string());
        args.push("-shortest".to_string());
        if let Some(ass) = lyric_ass {
            args.push("-vf".to_string());
            args.push(format!("ass={}", escape_ass_path(&path_arg(ass))));
        }
    }
    args.push("-f".to_string());
    args.push("hls".to_string());
    args.push("-hls_time".to_string());
    args.push(HLS_SEGMENT_TIME.to_string());
    args.push("-hls_list_size".to_string());
    args.push("0".to_string());
    args.push("-hls_segment_filename".to_string());
    args.push(path_arg(segment_pattern));
    args.push(path_arg(playlist_path));
    args
}

fn parse_playlist_text(content: &str) -> Vec<(f64, String)> {
    let mut segments = Vec::new();
    let mut pending_duration: Option<f64> = None;
    for line in content.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("#EXTINF:") {
            let duration_text = rest.split(',').next().unwrap_or("").trim();
            pending_duration = duration_text.parse::<f64>().ok();
        } else if !line.is_empty() && !line.starts_with('#') {
            let file_name = Path::new(line)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or(line)
                .to_string();
            let duration = pending_duration.take().unwrap_or(0.0);
            segments.push((duration, file_name));
        }
    }
    segments
}

async fn run_music_hls(
    app: &AppHandle,
    control: &JobControl,
    input: &MediaJobInput,
    reporter: &mut JobReporter,
    download_dir: &Path,
    temp_dir: &Path,
) -> Result<JobOutput, JobError> {
    let ffmpeg = resolve_ffmpeg(app)?;
    let songs = input.songs.as_deref().unwrap_or(&[]);
    if songs.is_empty() {
        return Err(JobError::Failed("music_hls 需要至少一首歌曲".to_string()));
    }
    let mode = input.mode.as_deref().unwrap_or("audio").trim();
    let quality = input.quality.as_deref().unwrap_or("standard").trim();
    // 带封面的视频模式统一用 standard 码率，避免高码率音频拖慢画面编码。
    let bitrate = if mode == "audio" {
        audio_bitrate(quality)
    } else {
        audio_bitrate("standard")
    };
    let desired_folder = media_transfer::sanitize_file_name(
        input
            .output_name
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or("music"),
    );
    let folder_name = media_transfer::choose_file_name(download_dir, &desired_folder, &[]);
    let output_dir = download_dir.join(&folder_name);
    tokio::fs::create_dir_all(&output_dir)
        .await
        .map_err(|error| JobError::Failed(format!("无法创建歌单目录: {error}")))?;
    let client = build_job_client(app)?;
    let referer = input.referer.as_deref();
    let total_songs = songs.len();
    let mut entries: Vec<(f64, Vec<String>)> = Vec::new();
    let mut max_segment_duration: f64 = 0.0;
    let loop_result: Result<(), JobError> = async {
        for (index, song) in songs.iter().enumerate() {
            if control.cancelled() {
                return Err(JobError::Cancelled);
            }
            let song_number = index + 1;
            let song_start = index as f32 / total_songs as f32;
            reporter.set_stage("downloading", Some(song_start)).await;
            let audio_path = temp_dir.join(format!("song_{song_number}.audio"));
            download_to_file(
                &client,
                song.audio_url.trim(),
                referer,
                &audio_path,
                control,
                None,
            )
            .await?;
            let mut cover_path: Option<PathBuf> = None;
            if mode != "audio" {
                if let Some(cover_url) = song
                    .cover_url
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                {
                    let path = temp_dir.join(format!("cover_{song_number}.jpg"));
                    download_to_file(&client, cover_url, referer, &path, control, None).await?;
                    cover_path = Some(path);
                }
            }
            let mut lyric_ass: Option<PathBuf> = None;
            if mode == "lyric" {
                if let Some(lyric) = song.lyric.as_deref().filter(|text| !text.trim().is_empty()) {
                    let ass_path = temp_dir.join(format!("lyric_{song_number}.ass"));
                    let ass_text = lrc_to_ass(lyric, None, HLS_WIDTH, HLS_HEIGHT);
                    tokio::fs::write(&ass_path, ass_text)
                        .await
                        .map_err(|error| JobError::Failed(format!("写入歌词字幕失败: {error}")))?;
                    lyric_ass = Some(ass_path);
                }
            }
            let probe = probe_media(&ffmpeg, &audio_path).await;
            reporter.set_stage("encoding", Some(song_start)).await;
            let playlist_path = output_dir.join(format!("s{song_number}.m3u8"));
            let segment_pattern = output_dir.join(format!("s{song_number}_%05d.ts"));
            let args = build_hls_args(
                mode,
                bitrate,
                cover_path.as_deref(),
                &audio_path,
                lyric_ass.as_deref(),
                &segment_pattern,
                &playlist_path,
            );
            let song_end = (index + 1) as f32 / total_songs as f32;
            run_ffmpeg(
                &ffmpeg,
                &args,
                probe.duration,
                control,
                reporter,
                (song_start, song_end),
            )
            .await?;
            let playlist_text = tokio::fs::read_to_string(&playlist_path)
                .await
                .map_err(|error| JobError::Failed(format!("读取 HLS 播放列表失败: {error}")))?;
            let parsed = parse_playlist_text(&playlist_text);
            if parsed.is_empty() {
                return Err(JobError::Failed("ffmpeg 未生成 HLS 分片".to_string()));
            }
            let song_duration: f64 = parsed.iter().map(|(duration, _)| *duration).sum();
            for (duration, _) in &parsed {
                if *duration > max_segment_duration {
                    max_segment_duration = *duration;
                }
            }
            let files: Vec<String> = parsed.into_iter().map(|(_, file)| file).collect();
            entries.push((song_duration, files));
            let _ = tokio::fs::remove_file(&playlist_path).await;
        }
        Ok(())
    }
    .await;
    if let Err(error) = loop_result {
        let _ = tokio::fs::remove_dir_all(&output_dir).await;
        return Err(error);
    }
    let index_path = output_dir.join("index.m3u8");
    let index_text = hls_index(&entries, max_segment_duration);
    if let Err(error) = tokio::fs::write(&index_path, index_text).await {
        let _ = tokio::fs::remove_dir_all(&output_dir).await;
        return Err(JobError::Failed(format!("写入 HLS 索引失败: {error}")));
    }
    let relative = format!("{folder_name}/index.m3u8");
    let output_url = local_media_url(app, &relative).await;
    Ok(JobOutput {
        output_path: output_dir.to_string_lossy().into_owned(),
        output_url,
        message: None,
    })
}

// ---------------------------------------------------------------------------
// 上传公开链接
// ---------------------------------------------------------------------------

fn collect_set_cookies(headers: &reqwest::header::HeaderMap) -> Vec<String> {
    headers
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok().map(ToOwned::to_owned))
        .collect()
}

async fn apply_freegg_cookie_update(
    app: &AppHandle,
    set_cookies: &[String],
) -> Result<(), JobError> {
    if let Some(update) = freegg_api::local_user_cookie_update(set_cookies) {
        freegg_api::apply_session_cookie_update(app.clone(), update)
            .await
            .map_err(|error| JobError::Failed(error.to_string()))?;
    }
    Ok(())
}

/// 网站经过 CDN 回源，空闲一段时间后的第一次请求常回 52x（源站连接超时），
/// 紧接着重试就能成功：这里记两次重试前的等待时间。
const GATEWAY_RETRY_DELAYS_MS: [u64; 2] = [700, 1500];

fn is_gateway_timeout(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 522 | 523 | 524)
}

async fn send_cancelable(
    request: reqwest::RequestBuilder,
    control: &JobControl,
) -> Result<reqwest::Response, JobError> {
    let mut pending = Some(request);
    let mut attempt = 0;
    loop {
        let request = pending.take().expect("request builder is present");
        // 请求体可以复制时才留一份重试用（这些请求的请求体都是内存里的字节）。
        let retry_builder = if attempt < GATEWAY_RETRY_DELAYS_MS.len() {
            request.try_clone()
        } else {
            None
        };
        let send_future = request.send();
        tokio::pin!(send_future);
        let result = tokio::select! {
            biased;
            _ = control.wait_cancel() => Err(JobError::Cancelled),
            result = &mut send_future => result.map_err(|error| JobError::Failed(format!(
                "请求失败: {}",
                media_transfer::reqwest_error_message(&error)
            ))),
        };
        let response = result?;
        if !is_gateway_timeout(response.status()) {
            return Ok(response);
        }
        match retry_builder {
            Some(builder) => {
                attempt += 1;
                tokio::select! {
                    biased;
                    _ = control.wait_cancel() => return Err(JobError::Cancelled),
                    _ = tokio::time::sleep(Duration::from_millis(
                        GATEWAY_RETRY_DELAYS_MS[attempt - 1]
                    )) => {}
                }
                pending = Some(builder);
            }
            None => return Ok(response),
        }
    }
}

fn parse_api_json(text: &str, status: reqwest::StatusCode, label: &str) -> Result<Value, JobError> {
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return Err(JobError::Failed(if status.is_success() {
            format!("{label}响应不是有效 JSON")
        } else {
            format!("{label}失败: HTTP {}", status.as_u16())
        }));
    };
    let failed = !status.is_success()
        || value.get("success") == Some(&Value::Bool(false))
        || value.get("ok") == Some(&Value::Bool(false));
    if failed {
        let message = freegg_api::extract_server_message(text)
            .unwrap_or_else(|| format!("{label}失败: HTTP {}", status.as_u16()));
        return Err(JobError::Failed(message));
    }
    Ok(value)
}

fn json_field_value<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    let mut candidates: Vec<&Value> = vec![value];
    for container_key in ["data", "result"] {
        if let Some(container) = value.get(container_key) {
            candidates.push(container);
        }
    }
    for candidate in candidates {
        for key in keys {
            if let Some(found) = candidate.get(*key) {
                if !found.is_null() {
                    return Some(found);
                }
            }
        }
    }
    None
}

fn json_field_str(value: &Value, keys: &[&str]) -> Option<String> {
    json_field_value(value, keys)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(ToOwned::to_owned)
}

fn normalize_expires_at(value: &Value) -> Option<String> {
    if let Some(text) = value.as_str() {
        let text = text.trim();
        return (!text.is_empty()).then(|| text.to_string());
    }
    let number = value.as_f64()?;
    if !number.is_finite() || number <= 0.0 {
        return None;
    }
    let (seconds, nanos) = if number >= 1e12 {
        let millis = number as i64;
        (
            millis.div_euclid(1000),
            (millis.rem_euclid(1000) * 1_000_000) as u32,
        )
    } else if number >= 1e9 {
        (number as i64, 0)
    } else {
        let millis = (number * 1000.0).round() as i64;
        (
            millis.div_euclid(1000),
            (millis.rem_euclid(1000) * 1_000_000) as u32,
        )
    };
    chrono::DateTime::from_timestamp(seconds, nanos)
        .map(|time| time.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
}

struct CountingReader {
    inner: tokio::fs::File,
    counter: Arc<AtomicU64>,
}

impl CountingReader {
    fn new(inner: tokio::fs::File, counter: Arc<AtomicU64>) -> Self {
        Self { inner, counter }
    }
}

impl AsyncRead for CountingReader {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let result = Pin::new(&mut self.inner).poll_read(cx, buf);
        if let Poll::Ready(Ok(())) = &result {
            let read = buf.filled().len().saturating_sub(before);
            if read > 0 {
                self.counter.fetch_add(read as u64, Ordering::Relaxed);
            }
        }
        result
    }
}

async fn run_upload_public(
    app: &AppHandle,
    control: &JobControl,
    input: &MediaJobInput,
    reporter: &mut JobReporter,
    download_dir: &Path,
) -> Result<JobOutput, JobError> {
    let input_path = resolve_input_file(input.path.as_deref().unwrap_or(""), download_dir)
        .map_err(JobError::Failed)?;
    let file_name = input_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("video.mp4")
        .to_string();
    let size = tokio::fs::metadata(&input_path)
        .await
        .map_err(|error| JobError::Failed(format!("无法读取待上传文件: {error}")))?
        .len();
    let client = build_job_client(app)?;
    let cookie = freegg_api::read_stored_cookie(app)
        .await
        .map_err(JobError::from)?;
    let cookie_header = cookie
        .as_deref()
        .map(|value| format!("{}={value}", freegg_api::FREEGG_SESSION_COOKIE_NAME));

    reporter.set_stage("signing", Some(0.0)).await;
    let sign_url = format!("{}/api/media-share/sign", freegg_api::FREEGG_API_BASE_URL);
    let mut request = client
        .post(&sign_url)
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({ "name": file_name, "size": size }));
    if let Some(cookie_header) = cookie_header.as_deref() {
        request = request.header(reqwest::header::COOKIE, cookie_header);
    }
    let response = send_cancelable(request, control).await?;
    let status = response.status();
    let set_cookies = collect_set_cookies(response.headers());
    let text = response.text().await.map_err(|error| {
        JobError::Failed(format!(
            "读取上传签名响应失败: {}",
            media_transfer::reqwest_error_message(&error)
        ))
    })?;
    apply_freegg_cookie_update(app, &set_cookies).await?;
    let sign_json = parse_api_json(&text, status, "上传签名")?;
    let upload_url = json_field_str(&sign_json, &["uploadUrl", "upload_url"])
        .ok_or_else(|| JobError::Failed("上传签名响应缺少 uploadUrl".to_string()))?;
    let upload_id = json_field_str(&sign_json, &["id", "uploadId", "upload_id"])
        .ok_or_else(|| JobError::Failed("上传签名响应缺少 id".to_string()))?;
    let content_type = json_field_str(&sign_json, &["contentType", "content_type", "content-type"])
        .or_else(|| {
            json_field_value(&sign_json, &["headers"]).and_then(|headers| {
                json_field_str(headers, &["Content-Type", "content-type", "content_type"])
            })
        })
        .unwrap_or_else(|| "video/mp4".to_string());

    reporter.set_stage("uploading", Some(0.0)).await;
    let file = tokio::fs::File::open(&input_path)
        .await
        .map_err(|error| JobError::Failed(format!("无法打开待上传文件: {error}")))?;
    let sent = Arc::new(AtomicU64::new(0));
    let counting = CountingReader::new(file, Arc::clone(&sent));
    let stream = tokio_util::io::ReaderStream::new(counting);
    let body = reqwest::Body::wrap_stream(stream);
    let upload_request = client
        .put(&upload_url)
        .header(reqwest::header::CONTENT_TYPE, content_type.as_str())
        .header(reqwest::header::ACCEPT, "*/*")
        .body(body);
    let upload_future = upload_request.send();
    tokio::pin!(upload_future);
    let mut ticker = tokio::time::interval(PROGRESS_EMIT_INTERVAL);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let upload_response = loop {
        tokio::select! {
            biased;
            _ = control.wait_cancel() => return Err(JobError::Cancelled),
            result = &mut upload_future => break result.map_err(|error| JobError::Failed(format!(
                "上传失败: {}",
                media_transfer::reqwest_error_message(&error)
            )))?,
            _ = ticker.tick() => {
                let sent_bytes = sent.load(Ordering::Relaxed).min(size);
                let progress = if size > 0 { sent_bytes as f32 / size as f32 } else { 1.0 };
                reporter.set_progress(progress).await;
            }
        }
    };
    let upload_status = upload_response.status();
    if !upload_status.is_success() {
        let body_text = upload_response.text().await.unwrap_or_default();
        let trimmed = body_text.trim();
        let detail: String = trimmed.chars().take(200).collect();
        return Err(JobError::Failed(if detail.is_empty() {
            format!("上传失败: HTTP {}", upload_status.as_u16())
        } else {
            format!("上传失败: HTTP {} {detail}", upload_status.as_u16())
        }));
    }
    let upload_headers = collect_set_cookies(upload_response.headers());
    let _ = upload_response.bytes().await;
    apply_freegg_cookie_update(app, &upload_headers).await?;

    reporter.set_stage("completing", Some(1.0)).await;
    let complete_url = format!(
        "{}/api/media-share/complete",
        freegg_api::FREEGG_API_BASE_URL
    );
    let mut request = client
        .post(&complete_url)
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({ "id": upload_id }));
    if let Some(cookie_header) = cookie_header.as_deref() {
        request = request.header(reqwest::header::COOKIE, cookie_header);
    }
    let response = send_cancelable(request, control).await?;
    let status = response.status();
    let set_cookies = collect_set_cookies(response.headers());
    let text = response.text().await.map_err(|error| {
        JobError::Failed(format!(
            "读取完成上传响应失败: {}",
            media_transfer::reqwest_error_message(&error)
        ))
    })?;
    apply_freegg_cookie_update(app, &set_cookies).await?;
    let complete_json = parse_api_json(&text, status, "完成上传")?;
    let url = json_field_str(&complete_json, &["url", "publicUrl", "public_url"])
        .ok_or_else(|| JobError::Failed("完成上传响应缺少 url".to_string()))?;
    let expires_at = json_field_value(&complete_json, &["expiresAt", "expires_at"])
        .and_then(normalize_expires_at);
    Ok(JobOutput {
        output_path: input_path.to_string_lossy().into_owned(),
        output_url: Some(url),
        message: expires_at,
    })
}

// ---------------------------------------------------------------------------
// 歌单（HLS 目录）上传公开链接
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
struct PlaylistFile {
    name: String,
    size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct PlaylistUploadTarget {
    name: String,
    upload_url: String,
    content_type: String,
}

struct PlaylistSignResponse {
    id: String,
    uploads: Vec<PlaylistUploadTarget>,
}

/// 分片文件名必须匹配 `^[a-z0-9_]{1,48}\.ts$`，避免把目录里的任意文件传上去。
fn is_valid_segment_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".ts") else {
        return false;
    };
    !stem.is_empty()
        && stem.len() <= 48
        && stem
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
}

/// 读取 index.m3u8 里非注释行引用的分片名，并校验名字合法性。
fn playlist_segment_names(index_text: &str) -> Result<Vec<String>, String> {
    let mut names = Vec::new();
    for line in index_text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if !is_valid_segment_name(line) {
            return Err(format!("播放列表包含无效的分片名: {line}"));
        }
        names.push(line.to_string());
    }
    Ok(names)
}

/// 校验文件数量与总大小；`files` 已包含 index.m3u8。
fn validate_playlist_files(files: Vec<PlaylistFile>) -> Result<Vec<PlaylistFile>, String> {
    if files.len() < 2 {
        return Err("播放列表至少需要 1 个分片文件".to_string());
    }
    if files.len() > PLAYLIST_MAX_FILES {
        return Err(format!(
            "播放列表文件数量过多（最多 {PLAYLIST_MAX_FILES} 个文件）"
        ));
    }
    let total_bytes = files
        .iter()
        .fold(0_u64, |total, file| total.saturating_add(file.size));
    if total_bytes > PLAYLIST_MAX_TOTAL_BYTES {
        return Err("播放列表过大，无法发布（上限 500MB）".to_string());
    }
    Ok(files)
}

/// 收集目录内的 `index.m3u8` + 所有合法命名的 `.ts`（不递归），并校验引用完整。
fn collect_playlist_files(folder: &Path) -> Result<Vec<PlaylistFile>, String> {
    let index_path = folder.join(PLAYLIST_INDEX_NAME);
    let index_meta = match std::fs::metadata(&index_path) {
        Ok(metadata) if metadata.is_file() => metadata,
        Ok(_) => return Err(format!("{PLAYLIST_INDEX_NAME} 不是文件")),
        Err(_) => return Err(format!("目录内缺少 {PLAYLIST_INDEX_NAME}")),
    };
    let index_text = std::fs::read_to_string(&index_path)
        .map_err(|error| format!("读取 {PLAYLIST_INDEX_NAME} 失败: {error}"))?;
    let referenced = playlist_segment_names(&index_text)?;
    let mut segment_files: Vec<PlaylistFile> = Vec::new();
    let mut names: HashSet<String> = HashSet::new();
    let entries =
        std::fs::read_dir(folder).map_err(|error| format!("读取歌单目录失败: {error}"))?;
    for entry in entries {
        let entry = entry.map_err(|error| format!("读取歌单目录失败: {error}"))?;
        let file_type = entry
            .file_type()
            .map_err(|error| format!("读取歌单目录失败: {error}"))?;
        if !file_type.is_file() {
            continue;
        }
        let raw_name = entry.file_name();
        let Some(name) = raw_name.to_str() else {
            continue;
        };
        if !is_valid_segment_name(name) {
            continue;
        }
        let size = entry
            .metadata()
            .map_err(|error| format!("读取分片信息失败: {error}"))?
            .len();
        let name = name.to_string();
        names.insert(name.clone());
        segment_files.push(PlaylistFile { name, size });
    }
    for name in &referenced {
        if !names.contains(name) {
            return Err(format!("播放列表引用的分片不存在: {name}"));
        }
    }
    segment_files.sort_by(|left, right| left.name.cmp(&right.name));
    let mut files = Vec::with_capacity(segment_files.len() + 1);
    files.push(PlaylistFile {
        name: PLAYLIST_INDEX_NAME.to_string(),
        size: index_meta.len(),
    });
    files.extend(segment_files);
    validate_playlist_files(files)
}

fn playlist_display_name(output_name: Option<&str>, folder: &Path) -> String {
    output_name
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            folder
                .file_name()
                .and_then(|name| name.to_str())
                .map(ToOwned::to_owned)
        })
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "playlist".to_string())
}

fn build_playlist_sign_payload(name: &str, files: &[PlaylistFile]) -> Value {
    serde_json::json!({
        "type": "hls",
        "name": name,
        "files": files
            .iter()
            .map(|file| serde_json::json!({ "name": file.name, "size": file.size }))
            .collect::<Vec<_>>(),
    })
}

fn playlist_default_content_type(name: &str) -> &'static str {
    if name == PLAYLIST_INDEX_NAME {
        "application/vnd.apple.mpegurl"
    } else {
        "video/mp2t"
    }
}

fn parse_playlist_sign_response(value: &Value) -> Result<PlaylistSignResponse, String> {
    let id = json_field_str(value, &["id", "uploadId", "upload_id"])
        .ok_or_else(|| "上传签名响应缺少 id".to_string())?;
    let uploads_value = json_field_value(value, &["uploads"])
        .and_then(Value::as_array)
        .ok_or_else(|| "上传签名响应缺少 uploads".to_string())?;
    let mut uploads = Vec::with_capacity(uploads_value.len());
    for item in uploads_value {
        let name =
            json_field_str(item, &["name"]).ok_or_else(|| "上传签名响应缺少文件名".to_string())?;
        let upload_url = json_field_str(item, &["uploadUrl", "upload_url"])
            .ok_or_else(|| format!("上传签名响应缺少上传地址: {name}"))?;
        let content_type = json_field_str(item, &["contentType", "content_type", "content-type"])
            .unwrap_or_else(|| playlist_default_content_type(&name).to_string());
        uploads.push(PlaylistUploadTarget {
            name,
            upload_url,
            content_type,
        });
    }
    Ok(PlaylistSignResponse { id, uploads })
}

/// 按本地文件顺序匹配签名响应里的上传目标，缺一个就失败。
fn match_playlist_uploads(
    files: &[PlaylistFile],
    uploads: &[PlaylistUploadTarget],
) -> Result<Vec<PlaylistUploadTarget>, String> {
    let mut targets = Vec::with_capacity(files.len());
    for file in files {
        let target = uploads
            .iter()
            .find(|upload| upload.name == file.name)
            .ok_or_else(|| format!("上传签名响应缺少文件上传信息: {}", file.name))?;
        targets.push(target.clone());
    }
    Ok(targets)
}

async fn upload_playlist_file(
    client: &reqwest::Client,
    target: &PlaylistUploadTarget,
    path: &Path,
    sent: &Arc<AtomicU64>,
) -> Result<(), JobError> {
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|error| JobError::Failed(format!("无法打开待上传文件: {error}")))?;
    let counting = CountingReader::new(file, Arc::clone(sent));
    let stream = tokio_util::io::ReaderStream::new(counting);
    let body = reqwest::Body::wrap_stream(stream);
    let response = client
        .put(&target.upload_url)
        .header(reqwest::header::CONTENT_TYPE, target.content_type.as_str())
        .header(reqwest::header::ACCEPT, "*/*")
        .body(body)
        .send()
        .await
        .map_err(|error| {
            JobError::Failed(format!(
                "上传失败: {}",
                media_transfer::reqwest_error_message(&error)
            ))
        })?;
    let status = response.status();
    if !status.is_success() {
        let body_text = response.text().await.unwrap_or_default();
        let trimmed = body_text.trim();
        let detail: String = trimmed.chars().take(200).collect();
        return Err(JobError::Failed(if detail.is_empty() {
            format!("上传失败: HTTP {}", status.as_u16())
        } else {
            format!("上传失败: HTTP {} {detail}", status.as_u16())
        }));
    }
    let _ = response.bytes().await;
    Ok(())
}

/// 取消或上传失败后尽力通知服务端删除未完成的歌单上传。
async fn delete_media_share_upload(
    client: &reqwest::Client,
    upload_id: &str,
    cookie_header: Option<&str>,
) {
    let delete_url = format!("{}/api/media-share/delete", freegg_api::FREEGG_API_BASE_URL);
    let mut request = client
        .post(&delete_url)
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({ "id": upload_id }));
    if let Some(cookie_header) = cookie_header {
        request = request.header(reqwest::header::COOKIE, cookie_header);
    }
    match request.send().await {
        Ok(response) => {
            let status = response.status();
            let _ = response.bytes().await;
            if !status.is_success() {
                tracing::warn!(
                    upload_id,
                    status = status.as_u16(),
                    "failed to clean up incomplete media-share upload"
                );
            }
        }
        Err(error) => {
            tracing::warn!(
                %error,
                upload_id,
                "failed to clean up incomplete media-share upload"
            );
        }
    }
}

async fn run_upload_playlist(
    app: &AppHandle,
    control: &JobControl,
    input: &MediaJobInput,
    reporter: &mut JobReporter,
    download_dir: &Path,
) -> Result<JobOutput, JobError> {
    let folder = resolve_input_dir(input.input_path.as_deref().unwrap_or(""), download_dir)
        .map_err(JobError::Failed)?;
    let listing_folder = folder.clone();
    let files = run_blocking("collect playlist files", move || {
        collect_playlist_files(&listing_folder).map_err(AppError::Custom)
    })
    .await
    .map_err(JobError::from)?;
    let client = build_job_client(app)?;
    let cookie = freegg_api::read_stored_cookie(app)
        .await
        .map_err(JobError::from)?;
    let cookie_header = cookie
        .as_deref()
        .map(|value| format!("{}={value}", freegg_api::FREEGG_SESSION_COOKIE_NAME));

    reporter.set_stage("signing", Some(0.0)).await;
    let display_name = playlist_display_name(input.output_name.as_deref(), &folder);
    let sign_url = format!("{}/api/media-share/sign", freegg_api::FREEGG_API_BASE_URL);
    let mut request = client
        .post(&sign_url)
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(&build_playlist_sign_payload(&display_name, &files));
    if let Some(cookie_header) = cookie_header.as_deref() {
        request = request.header(reqwest::header::COOKIE, cookie_header);
    }
    let response = send_cancelable(request, control).await?;
    let status = response.status();
    let set_cookies = collect_set_cookies(response.headers());
    let text = response.text().await.map_err(|error| {
        JobError::Failed(format!(
            "读取上传签名响应失败: {}",
            media_transfer::reqwest_error_message(&error)
        ))
    })?;
    apply_freegg_cookie_update(app, &set_cookies).await?;
    let sign_json = parse_api_json(&text, status, "上传签名")?;
    let signed = parse_playlist_sign_response(&sign_json).map_err(JobError::Failed)?;
    let uploads = match_playlist_uploads(&files, &signed.uploads).map_err(JobError::Failed)?;

    reporter.set_stage("uploading", Some(0.0)).await;
    let total_bytes = files
        .iter()
        .fold(0_u64, |total, file| total.saturating_add(file.size));
    let sent = Arc::new(AtomicU64::new(0));
    let mut pending: VecDeque<PlaylistUploadTarget> = uploads.into();
    let mut tasks: JoinSet<(String, Result<(), JobError>)> = JoinSet::new();
    let mut ticker = tokio::time::interval(PROGRESS_EMIT_INTERVAL);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let upload_error: Option<JobError> = loop {
        while tasks.len() < PLAYLIST_UPLOAD_CONCURRENCY {
            let Some(target) = pending.pop_front() else {
                break;
            };
            let client = client.clone();
            let folder = folder.clone();
            let sent = Arc::clone(&sent);
            let name = target.name.clone();
            tasks.spawn(async move {
                let path = folder.join(&name);
                let result = upload_playlist_file(&client, &target, &path, &sent).await;
                (name, result)
            });
        }
        if tasks.is_empty() {
            break None;
        }
        tokio::select! {
            biased;
            _ = control.wait_cancel() => {
                tasks.abort_all();
                while tasks.join_next().await.is_some() {}
                break Some(JobError::Cancelled);
            }
            result = tasks.join_next() => {
                match result {
                    Some(Ok((_name, Ok(())))) => {}
                    Some(Ok((name, Err(error)))) => {
                        tasks.abort_all();
                        while tasks.join_next().await.is_some() {}
                        break Some(match error {
                            JobError::Cancelled => JobError::Cancelled,
                            JobError::Failed(message) => {
                                JobError::Failed(format!("上传 {name} 失败: {message}"))
                            }
                        });
                    }
                    Some(Err(join_error)) => {
                        tasks.abort_all();
                        while tasks.join_next().await.is_some() {}
                        break Some(JobError::Failed(format!("上传任务异常: {join_error}")));
                    }
                    None => {}
                }
            }
            _ = ticker.tick() => {
                let sent_bytes = sent.load(Ordering::Relaxed).min(total_bytes);
                let progress = if total_bytes > 0 {
                    sent_bytes as f32 / total_bytes as f32
                } else {
                    1.0
                };
                reporter.set_progress(progress).await;
            }
        }
    };
    if let Some(error) = upload_error {
        delete_media_share_upload(&client, &signed.id, cookie_header.as_deref()).await;
        return Err(error);
    }

    reporter.set_stage("completing", Some(1.0)).await;
    let complete_url = format!(
        "{}/api/media-share/complete",
        freegg_api::FREEGG_API_BASE_URL
    );
    let mut request = client
        .post(&complete_url)
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({ "id": signed.id }));
    if let Some(cookie_header) = cookie_header.as_deref() {
        request = request.header(reqwest::header::COOKIE, cookie_header);
    }
    let response = match send_cancelable(request, control).await {
        Ok(response) => response,
        Err(error) => {
            if matches!(&error, JobError::Cancelled) {
                delete_media_share_upload(&client, &signed.id, cookie_header.as_deref()).await;
            }
            return Err(error);
        }
    };
    let status = response.status();
    let set_cookies = collect_set_cookies(response.headers());
    let text = response.text().await.map_err(|error| {
        JobError::Failed(format!(
            "读取完成上传响应失败: {}",
            media_transfer::reqwest_error_message(&error)
        ))
    })?;
    apply_freegg_cookie_update(app, &set_cookies).await?;
    let complete_json = parse_api_json(&text, status, "完成上传")?;
    let url = json_field_str(&complete_json, &["url", "publicUrl", "public_url"])
        .ok_or_else(|| JobError::Failed("完成上传响应缺少 url".to_string()))?;
    Ok(JobOutput {
        output_path: folder.to_string_lossy().into_owned(),
        output_url: Some(url),
        message: None,
    })
}

// ---------------------------------------------------------------------------
// 录制直播
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RecordStopReason {
    UserStop,
    MaxDuration,
    SourceEnded,
}

/// 录制先写 `<最终文件名>.part.mp4`，停止后再改名成最终的 `.mp4`。
fn record_part_path(output_path: &Path) -> PathBuf {
    output_path.with_extension("part.mp4")
}

/// 录制临时文件的后缀。
const RECORD_PART_SUFFIX: &str = ".part.mp4";

/// 启动后只收尾一次上次退出留下的录制文件。
static RECORD_RECOVERY_DONE: AtomicBool = AtomicBool::new(false);

/// 上次退出时没来得及收尾的录制文件。分片 mp4 中断后仍能播放：有内容的改成正式
/// 文件名（重名时自动编号），空文件删掉；一分钟内还在写入的不动，那可能是正在进行的
/// 录制。返回恢复成正式文件的个数。
fn recover_interrupted_recordings(download_dir: &Path, now: SystemTime) -> usize {
    let mut recovered = 0;
    let Ok(entries) = std::fs::read_dir(download_dir) else {
        return 0;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(file_name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        let Some(base) = file_name.strip_suffix(RECORD_PART_SUFFIX) else {
            continue;
        };
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        let recently_written = metadata
            .modified()
            .map(|modified| {
                now.duration_since(modified)
                    .map(|age| age < Duration::from_secs(60))
                    .unwrap_or(true)
            })
            .unwrap_or(true);
        if recently_written {
            continue;
        }
        if metadata.len() == 0 {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        let final_name =
            media_transfer::choose_file_name(download_dir, &format!("{base}.mp4"), &[]);
        if std::fs::rename(&path, download_dir.join(&final_name)).is_ok() {
            recovered += 1;
        }
    }
    recovered
}

/// 先看直播源开头的几个字节，判断它的格式。
///
/// 网站的直播稳定地址会直接回一份播放清单，但地址里没有 `.m3u8`、类型也不是标准的，
/// ffmpeg 认不出来会直接报错（`Not detecting m3u8/hls ...`）；这里把格式提前告诉它。
async fn probe_stream_format(
    client: &reqwest::Client,
    video_url: &str,
    referer: Option<&str>,
) -> Option<&'static str> {
    let mut request = client
        .get(video_url)
        .header("Range", "bytes=0-2047")
        .header("User-Agent", media_transfer::BROWSER_USER_AGENT);
    if let Some(referer) = referer.map(str::trim).filter(|value| !value.is_empty()) {
        request = request.header("Referer", referer);
    }
    let mut response = tokio::time::timeout(Duration::from_secs(12), request.send())
        .await
        .ok()?
        .ok()?;
    let chunk = tokio::time::timeout(Duration::from_secs(8), response.chunk())
        .await
        .ok()?
        .ok()??;
    stream_format_from_head(&chunk)
}

fn stream_format_from_head(head: &[u8]) -> Option<&'static str> {
    let text = String::from_utf8_lossy(&head[..head.len().min(64)]);
    let trimmed = text.trim_start_matches('\u{feff}').trim_start();
    if trimmed.starts_with("#EXTM3U") {
        return Some("hls");
    }
    if head.starts_with(b"FLV") {
        return Some("flv");
    }
    None
}

fn build_record_live_args(
    video_url: &str,
    referer: Option<&str>,
    format_hint: Option<&str>,
    output_path: &Path,
) -> Vec<String> {
    // 不少视频 / 直播服务器只认浏览器身份，用 ffmpeg 默认身份会被拒（403）。
    let mut args = vec![
        "-user_agent".to_string(),
        media_transfer::BROWSER_USER_AGENT.to_string(),
    ];
    if let Some(referer) = referer.map(str::trim).filter(|value| !value.is_empty()) {
        let cleaned: String = referer.chars().filter(|ch| !ch.is_control()).collect();
        if !cleaned.is_empty() {
            args.push("-headers".to_string());
            args.push(format!("Referer: {cleaned}\r\n"));
        }
    }
    // 网络读写超过 20 秒没有动静就报错退出：直播源不响应时不让任务无限期干等。
    // （单位是微秒；只对网络协议生效，读本地文件不受影响。）
    args.push("-rw_timeout".to_string());
    args.push("20000000".to_string());
    if let Some(format) = format_hint {
        args.push("-f".to_string());
        args.push(format.to_string());
    }
    for value in [
        "-i",
        video_url,
        "-c",
        "copy",
        "-movflags",
        "+frag_keyframe+empty_moov+default_base_moof",
        "-f",
        "mp4",
    ] {
        args.push(value.to_string());
    }
    args.push(path_arg(output_path));
    args
}

fn format_record_live_message(elapsed_seconds: f64, size_bytes: u64) -> String {
    let total_seconds = if elapsed_seconds.is_finite() && elapsed_seconds > 0.0 {
        elapsed_seconds.floor() as u64
    } else {
        0
    };
    let hours = total_seconds / 3600;
    let minutes = (total_seconds % 3600) / 60;
    let seconds = total_seconds % 60;
    let megabytes = size_bytes as f64 / (1024.0 * 1024.0);
    format!("已录制 {hours:02}:{minutes:02}:{seconds:02} · {megabytes:.1} MB")
}

async fn update_record_live_message(
    reporter: &mut JobReporter,
    part_path: &Path,
    elapsed_seconds: f64,
) {
    let size_bytes = tokio::fs::metadata(part_path)
        .await
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    reporter
        .set_message(Some(format_record_live_message(
            elapsed_seconds,
            size_bytes,
        )))
        .await;
}

async fn run_record_live(
    app: &AppHandle,
    control: &JobControl,
    input: &MediaJobInput,
    reporter: &mut JobReporter,
    download_dir: &Path,
) -> Result<JobOutput, JobError> {
    let ffmpeg = resolve_ffmpeg(app)?;
    let video_url = input.video_url.as_deref().unwrap_or("").trim();
    if video_url.is_empty() {
        return Err(JobError::Failed("缺少 videoUrl".to_string()));
    }
    let desired = desired_mp4_name(input.file_name.as_deref(), None, "live.mp4");
    let output_path = choose_output_file(download_dir, &desired);
    let part_path = record_part_path(&output_path);
    let format_hint = match build_job_client(app) {
        Ok(client) => probe_stream_format(&client, video_url, input.referer.as_deref()).await,
        Err(_) => None,
    };
    let args = build_record_live_args(video_url, input.referer.as_deref(), format_hint, &part_path);

    reporter.set_stage("recording", None).await;
    let mut command = Command::new(&ffmpeg);
    command
        .arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-nostdin")
        .arg("-y")
        .arg("-progress")
        .arg("pipe:1")
        .arg("-nostats")
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    hide_console_window(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| JobError::Failed(format!("无法启动 ffmpeg: {error}")))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let stderr_task = tokio::spawn(async move {
        let mut tail: VecDeque<String> = VecDeque::new();
        if let Some(stderr) = stderr {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let line = line.trim_end().to_string();
                if line.is_empty() {
                    continue;
                }
                if tail.len() >= FFMPEG_ERR_TAIL_LINES {
                    tail.pop_front();
                }
                tail.push_back(line);
            }
        }
        tail
    });

    let mut elapsed_seconds: f64 = 0.0;
    let mut message_ticker = tokio::time::interval(RECORD_LIVE_MESSAGE_INTERVAL);
    message_ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let deadline = tokio::time::sleep(RECORD_LIVE_MAX_DURATION);
    tokio::pin!(deadline);
    let mut stop_reason: Option<RecordStopReason> = None;
    let mut exit_status: Option<std::io::Result<std::process::ExitStatus>> = None;
    if let Some(stdout) = stdout {
        let mut lines = BufReader::new(stdout).lines();
        loop {
            tokio::select! {
                biased;
                _ = control.wait_cancel() => {
                    stop_reason = Some(RecordStopReason::UserStop);
                    break;
                }
                _ = &mut deadline => {
                    stop_reason = Some(RecordStopReason::MaxDuration);
                    break;
                }
                _ = message_ticker.tick() => {
                    update_record_live_message(reporter, &part_path, elapsed_seconds).await;
                }
                line = lines.next_line() => {
                    match line {
                        Ok(Some(line)) => {
                            if let Some(seconds) = parse_progress_line(&line) {
                                if seconds >= 0.0 {
                                    elapsed_seconds = seconds;
                                }
                            }
                        }
                        Ok(None) => break,
                        Err(_) => break,
                    }
                }
            }
        }
    }
    while stop_reason.is_none() {
        tokio::select! {
            biased;
            _ = control.wait_cancel() => {
                stop_reason = Some(RecordStopReason::UserStop);
            }
            _ = &mut deadline => {
                stop_reason = Some(RecordStopReason::MaxDuration);
            }
            _ = message_ticker.tick() => {
                update_record_live_message(reporter, &part_path, elapsed_seconds).await;
            }
            status = child.wait() => {
                exit_status = Some(status);
                stop_reason = Some(RecordStopReason::SourceEnded);
            }
        }
    }
    let stop_reason = stop_reason.unwrap_or(RecordStopReason::SourceEnded);
    if stop_reason != RecordStopReason::SourceEnded {
        let _ = child.kill().await;
        let _ = child.wait().await;
    }
    let tail: Vec<String> = match tokio::time::timeout(Duration::from_secs(2), stderr_task).await {
        Ok(Ok(tail)) => tail.into_iter().collect(),
        _ => Vec::new(),
    };
    let size_bytes = tokio::fs::metadata(&part_path)
        .await
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    if size_bytes == 0 {
        let _ = tokio::fs::remove_file(&part_path).await;
        let detail = if !tail.is_empty() {
            tail.join("\n")
        } else if let Some(Ok(status)) = exit_status.as_ref() {
            if status.success() {
                "未录制到任何数据".to_string()
            } else {
                format!("ffmpeg 退出码 {status}")
            }
        } else {
            "未录制到任何数据".to_string()
        };
        return Err(JobError::Failed(format!("录制失败: {detail}")));
    }
    if let Err(error) = tokio::fs::rename(&part_path, &output_path).await {
        return Err(JobError::Failed(format!("保存录制文件失败: {error}")));
    }
    let file_name = output_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("live.mp4")
        .to_string();
    let output_url = local_media_url(app, &file_name).await;
    let message = match stop_reason {
        RecordStopReason::UserStop => "已停止录制，文件已保存",
        RecordStopReason::MaxDuration => "已达到最长录制时长（4 小时），文件已保存",
        RecordStopReason::SourceEnded => "直播已结束，文件已保存",
    };
    Ok(JobOutput {
        output_path: output_path.to_string_lossy().into_owned(),
        output_url,
        message: Some(message.to_string()),
    })
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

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
            "vrcx-0-media-tools-{name}-{}-{}",
            std::process::id(),
            NEXT_TEST_ID.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&path).unwrap();
        TestDir { path }
    }

    fn job(id: &str, status: &str, created_at: i64) -> MediaJob {
        MediaJob {
            id: id.to_string(),
            kind: "transcode".to_string(),
            label: id.to_string(),
            status: status.to_string(),
            stage: status.to_string(),
            progress: None,
            message: None,
            output_path: None,
            output_url: None,
            created_at,
        }
    }

    #[test]
    fn interrupted_recordings_are_recovered_or_removed() {
        let dir = test_dir("record-recovery");
        std::fs::write(dir.path.join("old.part.mp4"), b"video").unwrap();
        std::fs::write(dir.path.join("old.mp4"), b"taken").unwrap();
        std::fs::write(dir.path.join("empty.part.mp4"), b"").unwrap();
        std::fs::write(dir.path.join("fresh.part.mp4"), b"recording").unwrap();
        std::fs::write(dir.path.join("clip.mp4"), b"normal").unwrap();
        // 把三个文件的时间拨回十分钟前，模拟上次退出时留下的。
        let past = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        for name in ["old.part.mp4", "empty.part.mp4", "old.mp4"] {
            let path = dir.path.join(name);
            let file = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
            file.set_times(
                std::fs::FileTimes::new()
                    .set_modified(past)
                    .set_accessed(past),
            )
            .unwrap();
        }

        let recovered = recover_interrupted_recordings(&dir.path, SystemTime::now());

        assert_eq!(recovered, 1);
        // 正式名已被占用：自动编号，不覆盖已有文件。
        assert_eq!(
            std::fs::read(dir.path.join("old (1).mp4")).unwrap(),
            b"video"
        );
        assert_eq!(std::fs::read(dir.path.join("old.mp4")).unwrap(), b"taken");
        assert!(!dir.path.join("old.part.mp4").exists());
        assert!(!dir.path.join("empty.part.mp4").exists());
        // 正在写入的（时间很新）和普通文件都不动。
        assert!(dir.path.join("fresh.part.mp4").exists());
        assert!(dir.path.join("clip.mp4").exists());
    }

    #[test]
    fn stream_format_is_detected_from_the_first_bytes() {
        assert_eq!(
            stream_format_from_head(b"#EXTM3U\n#EXT-X-VERSION:3"),
            Some("hls")
        );
        assert_eq!(
            stream_format_from_head("\u{feff}#EXTM3U\n".as_bytes()),
            Some("hls")
        );
        assert_eq!(
            stream_format_from_head(b"FLV\x01\x05\x00\x00\x00"),
            Some("flv")
        );
        assert_eq!(stream_format_from_head(b"{\"success\":false}"), None);
        assert_eq!(stream_format_from_head(b""), None);
    }

    #[test]
    fn only_gateway_timeouts_are_retried() {
        for code in [522, 523, 524] {
            assert!(is_gateway_timeout(
                reqwest::StatusCode::from_u16(code).unwrap()
            ));
        }
        for code in [200, 401, 413, 500, 502, 503] {
            assert!(!is_gateway_timeout(
                reqwest::StatusCode::from_u16(code).unwrap()
            ));
        }
    }

    #[test]
    fn progress_line_parses_microseconds_and_timestamps() {
        assert_eq!(parse_progress_line("out_time_us=1500000"), Some(1.5));
        assert_eq!(parse_progress_line("out_time_ms=2500000"), Some(2.5));
        assert_eq!(
            parse_progress_line("out_time=00:00:12.345000"),
            Some(12.345)
        );
        assert_eq!(parse_progress_line("out_time=01:02:03.5"), Some(3723.5));
        assert_eq!(parse_progress_line("out_time_us=N/A"), None);
        assert_eq!(parse_progress_line("out_time_us=-5"), None);
        assert_eq!(parse_progress_line("frame=10"), None);
    }

    #[test]
    fn duration_line_parses_from_ffmpeg_stderr() {
        let stderr = "  Duration: 00:34:15.64, start: 0.000000, bitrate: 204 kb/s\n";
        assert_eq!(parse_duration_line(stderr), Some(2055.64));
        assert_eq!(
            parse_duration_line("  Duration: 00:01:30.00, start: 0"),
            Some(90.0)
        );
        assert_eq!(parse_duration_line("  Duration: N/A, bitrate: N/A"), None);
        assert_eq!(parse_duration_line("no duration here"), None);
    }

    #[test]
    fn video_dimensions_parse_from_ffmpeg_stderr() {
        let stderr = "  Stream #0:0[0x1](und): Video: hevc (Main) (hev1 / 0x31766568), yuv420p(tv, bt709), 512x384 [SAR 1:1 DAR 4:3], 67 kb/s, 15 fps";
        assert_eq!(parse_video_dimensions(stderr), Some((512, 384)));
        assert_eq!(parse_video_dimensions("Audio: aac, 44100 Hz"), None);
    }

    #[test]
    fn queue_picks_oldest_queued_job_and_never_while_active() {
        // 新任务插在最前面，最后一个 queued 就是最早提交的。
        let jobs = vec![
            job("newest-queued", "queued", 30),
            job("running", "running", 20),
            job("oldest-queued", "queued", 10),
            job("done", "completed", 5),
        ];
        assert_eq!(pick_next_queued_index(&jobs, false), Some(2));
        assert_eq!(pick_next_queued_index(&jobs, true), None);
        let only_running = vec![job("a", "running", 1), job("b", "failed", 2)];
        assert_eq!(pick_next_queued_index(&only_running, false), None);
    }

    #[test]
    fn validation_rejects_unknown_kind_and_missing_fields() {
        let dir = test_dir("validate");
        let input = MediaJobInput {
            kind: "nope".to_string(),
            ..Default::default()
        };
        assert!(validate_job_input(&input, &dir.path)
            .unwrap_err()
            .contains("未知"));

        let merge = MediaJobInput {
            kind: "merge_dash".to_string(),
            video_url: Some("https://example.com/video.m4s".to_string()),
            ..Default::default()
        };
        assert!(validate_job_input(&merge, &dir.path).is_err());

        let burn = MediaJobInput {
            kind: "danmaku_burn".to_string(),
            input_path: Some("missing.mp4".to_string()),
            ..Default::default()
        };
        assert!(validate_job_input(&burn, &dir.path).is_err());

        let songs = MediaJobInput {
            kind: "music_hls".to_string(),
            songs: Some(Vec::new()),
            ..Default::default()
        };
        assert!(validate_job_input(&songs, &dir.path).is_err());
    }

    #[test]
    fn validation_rejects_missing_relative_input_and_accepts_existing() {
        let dir = test_dir("inputs");
        let missing = MediaJobInput {
            kind: "transcode".to_string(),
            input_path: Some("missing.mp4".to_string()),
            ..Default::default()
        };
        assert!(validate_job_input(&missing, &dir.path).is_err());

        std::fs::write(dir.path.join("clip.mp4"), b"data").unwrap();
        let relative = MediaJobInput {
            kind: "transcode".to_string(),
            input_path: Some("clip.mp4".to_string()),
            ..Default::default()
        };
        assert_eq!(
            validate_job_input(&relative, &dir.path).unwrap(),
            JobKind::Transcode
        );

        let absolute_path = dir.path.join("clip.mp4").to_string_lossy().into_owned();
        let absolute = MediaJobInput {
            kind: "transcode".to_string(),
            input_path: Some(absolute_path),
            ..Default::default()
        };
        assert_eq!(
            validate_job_input(&absolute, &dir.path).unwrap(),
            JobKind::Transcode
        );

        let escape = MediaJobInput {
            kind: "transcode".to_string(),
            input_path: Some("../clip.mp4".to_string()),
            ..Default::default()
        };
        assert!(validate_job_input(&escape, &dir.path).is_err());
    }

    #[test]
    fn validation_checks_danmaku_cid_and_upload_extension() {
        let dir = test_dir("burn-upload");
        std::fs::write(dir.path.join("clip.mp4"), b"data").unwrap();
        std::fs::write(dir.path.join("clip.mkv"), b"data").unwrap();
        let burn = MediaJobInput {
            kind: "danmaku_burn".to_string(),
            input_path: Some("clip.mp4".to_string()),
            ..Default::default()
        };
        assert!(validate_job_input(&burn, &dir.path).is_err());
        let burn_ok = MediaJobInput {
            cid: Some(123),
            ..burn
        };
        assert_eq!(
            validate_job_input(&burn_ok, &dir.path).unwrap(),
            JobKind::DanmakuBurn
        );

        let upload_mkv = MediaJobInput {
            kind: "upload_public".to_string(),
            path: Some("clip.mkv".to_string()),
            ..Default::default()
        };
        assert!(validate_job_input(&upload_mkv, &dir.path).is_err());
        let upload_mp4 = MediaJobInput {
            kind: "upload_public".to_string(),
            path: Some("clip.mp4".to_string()),
            ..Default::default()
        };
        assert_eq!(
            validate_job_input(&upload_mp4, &dir.path).unwrap(),
            JobKind::UploadPublic
        );
    }

    #[test]
    fn desired_mp4_name_sanitizes_and_appends_extension() {
        assert_eq!(
            desired_mp4_name(Some("bad/name"), None, "video.mp4"),
            "bad_name.mp4"
        );
        assert_eq!(
            desired_mp4_name(Some("clip.MP4"), None, "video.mp4"),
            "clip.MP4"
        );
        assert_eq!(
            desired_mp4_name(None, Some("song"), "video.mp4"),
            "song.mp4"
        );
        assert_eq!(desired_mp4_name(None, None, "video.mp4"), "video.mp4");
    }

    #[test]
    fn audio_bitrate_maps_quality_levels() {
        assert_eq!(audio_bitrate("standard"), "128k");
        assert_eq!(audio_bitrate("higher"), "192k");
        assert_eq!(audio_bitrate("exhigh"), "256k");
        assert_eq!(audio_bitrate("lossless"), "320k");
        assert_eq!(audio_bitrate("unknown"), "128k");
    }

    #[test]
    fn playlist_text_extracts_segment_durations_and_names() {
        let playlist = "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6.019144,\ns1_00000.ts\n#EXTINF:1.996956,\ns1_00001.ts\n#EXT-X-ENDLIST\n";
        let parsed = parse_playlist_text(playlist);
        assert_eq!(parsed.len(), 2);
        assert!((parsed[0].0 - 6.019144).abs() < 1e-6);
        assert_eq!(parsed[0].1, "s1_00000.ts");
        assert_eq!(parsed[1].1, "s1_00001.ts");
    }

    #[test]
    fn job_input_deserializes_camel_case_shape() {
        let input: MediaJobInput = serde_json::from_str(
            r#"{
                "kind": "music_hls",
                "outputName": "playlist",
                "mode": "lyric",
                "quality": "exhigh",
                "songs": [
                    {"audioUrl": "https://example.com/a.mp3", "title": "A", "coverUrl": "https://example.com/c.jpg", "lyric": "[00:01.00]hi"}
                ]
            }"#,
        )
        .unwrap();
        assert_eq!(input.kind, "music_hls");
        assert_eq!(input.output_name.as_deref(), Some("playlist"));
        let songs = input.songs.unwrap();
        assert_eq!(songs[0].audio_url, "https://example.com/a.mp3");
        assert_eq!(
            songs[0].cover_url.as_deref(),
            Some("https://example.com/c.jpg")
        );
    }

    #[test]
    fn json_field_helpers_read_top_level_and_data() {
        let top = serde_json::json!({"success": true, "uploadUrl": "https://u", "id": 7});
        assert_eq!(
            json_field_str(&top, &["uploadUrl"]).as_deref(),
            Some("https://u")
        );
        let wrapped = serde_json::json!({"success": true, "data": {"url": "https://v", "expiresAt": "2026-12-17T10:00:00Z"}});
        assert_eq!(
            json_field_str(&wrapped, &["url"]).as_deref(),
            Some("https://v")
        );
        assert_eq!(
            json_field_value(&wrapped, &["expiresAt"])
                .and_then(normalize_expires_at)
                .as_deref(),
            Some("2026-12-17T10:00:00Z")
        );
    }

    #[test]
    fn api_json_error_uses_server_message() {
        let status = reqwest::StatusCode::BAD_REQUEST;
        let result = parse_api_json(
            r#"{"success":false,"message":"单个文件不能超过 500MB"}"#,
            status,
            "上传签名",
        );
        match result {
            Err(JobError::Failed(message)) => assert_eq!(message, "单个文件不能超过 500MB"),
            _ => panic!("expected failure"),
        }
        let ok = parse_api_json(
            r#"{"success":true,"id":"x"}"#,
            reqwest::StatusCode::OK,
            "上传签名",
        );
        assert!(ok.is_ok());
    }

    #[tokio::test]
    async fn hls_content_types_are_overridden_by_media_router() {
        let dir = test_dir("content-type");
        let root = dir.path.join("downloads");
        std::fs::create_dir_all(root.join("playlist")).unwrap();
        std::fs::write(root.join("playlist").join("index.m3u8"), b"#EXTM3U\n").unwrap();
        std::fs::write(root.join("playlist").join("s1_00000.ts"), b"ts").unwrap();
        let root = std::fs::canonicalize(&root).unwrap();
        let token = "tok123".to_string();
        let router = media_transfer::build_media_router(token.clone(), root);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let base = format!("http://{addr}");
        let index = client
            .get(format!("{base}/m/{token}/playlist/index.m3u8"))
            .send()
            .await
            .unwrap();
        assert_eq!(
            index.headers().get(reqwest::header::CONTENT_TYPE).unwrap(),
            "application/vnd.apple.mpegurl"
        );
        let segment = client
            .get(format!("{base}/m/{token}/playlist/s1_00000.ts"))
            .send()
            .await
            .unwrap();
        assert_eq!(
            segment
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .unwrap(),
            "video/mp2t"
        );
        server.abort();
    }

    #[test]
    fn playlist_segment_names_filters_comments_and_rejects_bad_names() {
        let index = "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6.0,\ns1_00000.ts\n\n#EXTINF:6.0,\ns2_00001.ts\n#EXT-X-ENDLIST\n";
        assert_eq!(
            playlist_segment_names(index).unwrap(),
            vec!["s1_00000.ts".to_string(), "s2_00001.ts".to_string()]
        );
        assert!(playlist_segment_names("#EXTM3U\n../evil.ts\n").is_err());
        assert!(playlist_segment_names("#EXTM3U\nS1_00000.ts\n").is_err());
        assert!(playlist_segment_names("#EXTM3U\nplain.mp4\n").is_err());
        assert!(is_valid_segment_name("a.ts"));
        assert!(is_valid_segment_name("s1_00000.ts"));
        assert!(is_valid_segment_name(&format!("{}.ts", "a".repeat(48))));
        assert!(!is_valid_segment_name(".ts"));
        assert!(!is_valid_segment_name(&format!("{}.ts", "a".repeat(49))));
        assert!(!is_valid_segment_name("s1-00000.ts"));
    }

    #[test]
    fn playlist_listing_requires_existing_segments_and_filters_files() {
        let dir = test_dir("playlist-collect");
        let folder = dir.path.join("list");
        std::fs::create_dir_all(&folder).unwrap();
        let missing_index = collect_playlist_files(&folder).unwrap_err();
        assert!(missing_index.contains("index.m3u8"));

        std::fs::write(
            folder.join("index.m3u8"),
            "#EXTM3U\n#EXTINF:6.0,\ns1_00000.ts\n#EXTINF:6.0,\ns1_00001.ts\n#EXT-X-ENDLIST\n",
        )
        .unwrap();
        std::fs::write(folder.join("s1_00000.ts"), b"aaaa").unwrap();
        let missing_segment = collect_playlist_files(&folder).unwrap_err();
        assert!(missing_segment.contains("s1_00001.ts"));

        std::fs::write(folder.join("s1_00001.ts"), b"bb").unwrap();
        // 命名不合法的 .ts 与其它文件应被忽略。
        std::fs::write(folder.join("Bad-Name.ts"), b"x").unwrap();
        std::fs::write(folder.join("cover.jpg"), b"x").unwrap();
        let files = collect_playlist_files(&folder).unwrap();
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].name, "index.m3u8");
        assert!(files[0].size > 0);
        assert_eq!(
            files[1],
            PlaylistFile {
                name: "s1_00000.ts".to_string(),
                size: 4
            }
        );
        assert_eq!(
            files[2],
            PlaylistFile {
                name: "s1_00001.ts".to_string(),
                size: 2
            }
        );

        // index 引用了非法名字要直接报错。
        std::fs::write(folder.join("index.m3u8"), "#EXTM3U\nBad-Name.ts\n").unwrap();
        let bad_name = collect_playlist_files(&folder).unwrap_err();
        assert!(bad_name.contains("Bad-Name.ts"));
    }

    #[test]
    fn playlist_size_and_count_limits_are_enforced() {
        let index = PlaylistFile {
            name: "index.m3u8".to_string(),
            size: 100,
        };
        let segment = PlaylistFile {
            name: "s1_00000.ts".to_string(),
            size: 200,
        };
        assert!(validate_playlist_files(vec![index.clone()]).is_err());
        assert!(validate_playlist_files(vec![index.clone(), segment.clone()]).is_ok());

        let mut many = vec![index.clone()];
        for number in 0..599 {
            many.push(PlaylistFile {
                name: format!("s_{number:05}.ts"),
                size: 1,
            });
        }
        assert!(validate_playlist_files(many).is_ok());

        let mut too_many = vec![index.clone()];
        for number in 0..600 {
            too_many.push(PlaylistFile {
                name: format!("s_{number:05}.ts"),
                size: 1,
            });
        }
        let count_error = validate_playlist_files(too_many).unwrap_err();
        assert!(count_error.contains("600"));

        let too_large = vec![
            index.clone(),
            PlaylistFile {
                name: "s1_00000.ts".to_string(),
                size: PLAYLIST_MAX_TOTAL_BYTES - 50,
            },
            PlaylistFile {
                name: "s1_00001.ts".to_string(),
                size: 200,
            },
        ];
        let size_error = validate_playlist_files(too_large).unwrap_err();
        assert!(size_error.contains("过大"));
        assert!(size_error.contains("500MB"));

        let at_limit = vec![
            index,
            PlaylistFile {
                name: "s1_00000.ts".to_string(),
                size: PLAYLIST_MAX_TOTAL_BYTES - 200,
            },
            PlaylistFile {
                name: "s1_00001.ts".to_string(),
                size: 100,
            },
        ];
        assert!(validate_playlist_files(at_limit).is_ok());
    }

    #[test]
    fn playlist_sign_payload_has_expected_shape() {
        let files = vec![
            PlaylistFile {
                name: "index.m3u8".to_string(),
                size: 42,
            },
            PlaylistFile {
                name: "s1_00000.ts".to_string(),
                size: 1024,
            },
        ];
        let payload = build_playlist_sign_payload("我的歌单", &files);
        assert_eq!(
            payload,
            serde_json::json!({
                "type": "hls",
                "name": "我的歌单",
                "files": [
                    { "name": "index.m3u8", "size": 42 },
                    { "name": "s1_00000.ts", "size": 1024 },
                ],
            })
        );
        assert_eq!(
            playlist_display_name(Some("  "), Path::new("C:/downloads/my_list")),
            "my_list"
        );
        assert_eq!(
            playlist_display_name(Some("显示名"), Path::new("C:/downloads/my_list")),
            "显示名"
        );
    }

    #[test]
    fn playlist_sign_response_parses_uploads_and_matches_files() {
        let value = serde_json::json!({
            "success": true,
            "id": "up-1",
            "uploads": [
                { "name": "index.m3u8", "uploadUrl": "https://storage/index", "contentType": "application/vnd.apple.mpegurl" },
                { "name": "s1_00000.ts", "uploadUrl": "https://storage/s1", "contentType": "video/mp2t" },
                { "name": "s1_00001.ts", "uploadUrl": "https://storage/s2" }
            ],
            "expiresAt": "2026-12-18T00:00:00Z"
        });
        let parsed = parse_playlist_sign_response(&value).unwrap();
        assert_eq!(parsed.id, "up-1");
        assert_eq!(parsed.uploads.len(), 3);
        assert_eq!(
            parsed.uploads[0].content_type,
            "application/vnd.apple.mpegurl"
        );
        assert_eq!(parsed.uploads[1].upload_url, "https://storage/s1");
        assert_eq!(parsed.uploads[2].content_type, "video/mp2t");

        let files = vec![
            PlaylistFile {
                name: "index.m3u8".to_string(),
                size: 1,
            },
            PlaylistFile {
                name: "missing.ts".to_string(),
                size: 1,
            },
        ];
        let error = match match_playlist_uploads(&files, &parsed.uploads) {
            Ok(_) => panic!("expected missing upload target"),
            Err(error) => error,
        };
        assert!(error.contains("missing.ts"));
        assert!(parse_playlist_sign_response(&serde_json::json!({"success": true})).is_err());
        assert!(parse_playlist_sign_response(&serde_json::json!({
            "success": true,
            "id": "up-1",
            "uploads": [{ "name": "index.m3u8" }]
        }))
        .is_err());
    }

    #[test]
    fn validation_supports_upload_playlist_and_record_live() {
        let dir = test_dir("new-kinds");
        let folder = dir.path.join("playlist");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(
            folder.join("index.m3u8"),
            "#EXTM3U\n#EXTINF:6.0,\ns1_00000.ts\n",
        )
        .unwrap();
        std::fs::write(folder.join("s1_00000.ts"), b"ts").unwrap();
        let playlist = MediaJobInput {
            kind: "upload_playlist".to_string(),
            input_path: Some(folder.to_string_lossy().into_owned()),
            ..Default::default()
        };
        assert_eq!(
            validate_job_input(&playlist, &dir.path).unwrap(),
            JobKind::UploadPlaylist
        );
        assert!(!JobKind::UploadPlaylist.needs_ffmpeg());
        let relative = MediaJobInput {
            kind: "upload_playlist".to_string(),
            input_path: Some("playlist".to_string()),
            ..Default::default()
        };
        assert_eq!(
            validate_job_input(&relative, &dir.path).unwrap(),
            JobKind::UploadPlaylist
        );
        let missing = MediaJobInput {
            kind: "upload_playlist".to_string(),
            input_path: Some("nope".to_string()),
            ..Default::default()
        };
        assert!(validate_job_input(&missing, &dir.path).is_err());

        let record = MediaJobInput {
            kind: "record_live".to_string(),
            video_url: Some("https://example.com/live.m3u8".to_string()),
            ..Default::default()
        };
        assert_eq!(
            validate_job_input(&record, &dir.path).unwrap(),
            JobKind::RecordLive
        );
        assert!(JobKind::RecordLive.needs_ffmpeg());
        let bad_url = MediaJobInput {
            kind: "record_live".to_string(),
            video_url: Some("ftp://example.com/live.m3u8".to_string()),
            ..Default::default()
        };
        assert!(validate_job_input(&bad_url, &dir.path).is_err());
    }

    #[test]
    fn record_live_message_formats_elapsed_and_size() {
        assert_eq!(
            format_record_live_message(754.0, 129_394_278),
            "已录制 00:12:34 · 123.4 MB"
        );
        assert_eq!(
            format_record_live_message(0.0, 0),
            "已录制 00:00:00 · 0.0 MB"
        );
        assert_eq!(
            format_record_live_message(3600.9, 1024 * 1024),
            "已录制 01:00:00 · 1.0 MB"
        );
        assert_eq!(
            format_record_live_message(f64::NAN, 0),
            "已录制 00:00:00 · 0.0 MB"
        );
    }

    #[test]
    fn record_live_args_use_referer_and_fragmented_mp4() {
        let output = PathBuf::from("live.mp4");
        assert_eq!(record_part_path(&output), PathBuf::from("live.part.mp4"));
        let part = record_part_path(&output);
        let args = build_record_live_args(
            "https://example.com/live.m3u8",
            Some(" https://example.com/ "),
            Some("hls"),
            &part,
        );
        assert_eq!(args[0], "-user_agent");
        assert_eq!(args[1], media_transfer::BROWSER_USER_AGENT);
        assert_eq!(args[2], "-headers");
        assert_eq!(args[3], "Referer: https://example.com/\r\n");
        let input_index = args.iter().position(|arg| arg == "-i").unwrap();
        assert_eq!(args[input_index + 1], "https://example.com/live.m3u8");
        // 格式提示要放在输入地址前面。
        let format_index = args.iter().position(|arg| arg == "-f").unwrap();
        assert!(format_index < input_index);
        assert_eq!(args[format_index + 1], "hls");
        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "-c" && pair[1] == "copy"));
        assert!(args.windows(2).any(|pair| {
            pair[0] == "-movflags" && pair[1] == "+frag_keyframe+empty_moov+default_base_moof"
        }));
        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "-f" && pair[1] == "mp4"));
        assert_eq!(args.last().unwrap(), &path_arg(&part));
        let without_referer =
            build_record_live_args("https://example.com/live.flv", None, None, &part);
        assert!(!without_referer.iter().any(|arg| arg == "-headers"));
        // 没有格式提示时只留输出格式的那个 -f。
        assert_eq!(
            without_referer.iter().filter(|arg| **arg == "-f").count(),
            1
        );
    }
}
