use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use vrcx_0_application_core::RuntimeOperationStatus;

use futures_util::future::BoxFuture;
use serde::{Deserialize, Serialize};
use tokio::sync::Notify;

use vrcx_0_application_core::sleep_until_due_or_stopped;
use vrcx_0_application_core::RuntimeEventBus;
use vrcx_0_application_core::TaskSupervisor;
use vrcx_0_application_core::{Error, Result, RuntimeBackgroundJobs};
use vrcx_0_application_core::{
    UpdaterCheckRequest, UpdaterDownloadProgress, UpdaterMetadata, UpdaterPort,
    UpdaterProgressCallback,
};
use vrcx_0_core::time::now_iso;

use super::ProfileConfigStore;

mod release;
#[cfg(test)]
mod tests;

use self::release::{
    compare_release_versions, is_release_newer_than_current,
    is_stable_release_newer_than_preview_build, normalize_release,
    parse_preview_build_timestamp_ms, release_channel_for_version,
};

const APP_UPDATE_CHECK_JOB: &str = "appUpdateCheck";

fn load_updater_proxy_url(config: &dyn ProfileConfigStore) -> Option<String> {
    let raw_enabled = config.storage_get(vrcx_0_application_core::PROXY_ENABLED_STORAGE_KEY);
    let raw_proxy_url = config
        .storage_get(vrcx_0_application_core::PROXY_STORAGE_KEY)
        .unwrap_or_default();
    vrcx_0_application_core::load_proxy_url(raw_enabled.as_deref(), &raw_proxy_url)
}
const APP_UPDATE_CHECK_INTERVAL_SECONDS: u64 = 10_800;
const APP_UPDATE_PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(500);
/// `updateSource`：`s3`（我们自己的服务器，默认）| `github`。只影响**用哪份清单下载**；
/// 发行目录永远是「先服务器、拿不到可安装版本再 GitHub」。
const CONFIG_UPDATE_SOURCE: &str = "updateSource";
/// 安装前还没下载过产物时的错误码（前端据此提示先点「下载」）。
const UPDATE_NOT_DOWNLOADED: &str = "update-not-downloaded";

fn load_update_source(config: &dyn ProfileConfigStore) -> AppUpdateSource {
    config
        .get_string(CONFIG_UPDATE_SOURCE, AppUpdateSource::S3.as_str())
        .map(|raw| AppUpdateSource::from_config_value(&raw))
        .unwrap_or_default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AppUpdateDeliveryKind {
    Tauri,
    Manual,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AppUpdateChannel {
    Stable,
    Beta,
}

/// 更新来源：服务器镜像（`s3.freegg.top`）或 GitHub。
///
/// 配置项 `updateSource` 用它来决定下载用哪份清单；状态快照里的 `source` 用它表示
/// 这次实际生效的源。
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum AppUpdateSource {
    #[default]
    S3,
    Github,
}

impl AppUpdateSource {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::S3 => "s3",
            Self::Github => "github",
        }
    }

    /// 解析 `updateSource` 配置值；未知/空值回落默认的服务器源。
    pub fn from_config_value(raw: &str) -> Self {
        if raw.trim().eq_ignore_ascii_case("github") {
            Self::Github
        } else {
            Self::S3
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct AppUpdateCatalogAsset {
    pub state: Option<String>,
    pub name: Option<String>,
    pub browser_download_url: Option<String>,
    /// 资产大小（字节）。GitHub Releases API 和镜像目录都带这个字段；缺省为 `None`。
    pub size: Option<i64>,
}

#[derive(Clone, Debug, Default)]
pub struct AppUpdateCatalogRelease {
    pub tag_name: Option<String>,
    pub assets: Vec<AppUpdateCatalogAsset>,
    pub html_url: Option<String>,
    pub name: Option<String>,
    pub prerelease: bool,
    pub published_at: Option<String>,
    pub body: Option<String>,
}

pub type AppUpdateReleaseCatalogFuture<'a> = BoxFuture<'a, Result<Vec<AppUpdateCatalogRelease>>>;

pub trait AppUpdateReleaseCatalogPort: Send + Sync {
    /// 拉取指定来源的发行目录。
    fn list_releases(&self, source: AppUpdateSource) -> AppUpdateReleaseCatalogFuture<'_>;
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateReleaseSnapshot {
    pub display_name: String,
    pub tag_name: String,
    pub html_url: String,
    pub published_at: String,
    pub body: String,
    pub canonical_version: String,
    pub display_version: String,
    pub channel: AppUpdateChannel,
    /// 这次生效的清单地址（由 `updateSource` 决定）。
    pub manifest_url: String,
    /// 另一条渠道的清单地址；没有时为空串。前端切源时不必重新拉目录。
    pub alternate_manifest_url: String,
    pub target: String,
    /// 安装包大小（字节）：目录条目里不是清单的那个资产的大小；拿不到时为 `None`。
    pub installer_size_bytes: Option<i64>,
    pub updater_type: AppUpdateDeliveryKind,
    /// 生效清单所属的源：`s3` 或 `github`。
    pub source: AppUpdateSource,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateStatusSnapshot {
    pub has_available_update: bool,
    pub checked_at: String,
    pub detail: String,
    pub error: Option<String>,
    pub release: Option<AppUpdateReleaseSnapshot>,
    /// 本次检查实际使用的源（没有发行版信息时为 `null`）。
    pub source: Option<AppUpdateSource>,
    pub should_notify: bool,
}

impl AppUpdateStatusSnapshot {
    fn idle() -> Self {
        Self {
            has_available_update: false,
            checked_at: String::new(),
            detail: "App update check has not run yet.".into(),
            error: None,
            release: None,
            source: None,
            should_notify: false,
        }
    }
}

#[derive(Clone, Debug)]
pub struct AppUpdateBuildInfo {
    pub app_version: String,
    pub build_label: String,
    pub build_badge: String,
    pub update_check_disabled: bool,
}

pub type AppUpdateTargetResolver = Arc<dyn Fn() -> Option<String> + Send + Sync>;

pub struct AppUpdateCheckContext<'a> {
    pub(crate) release_catalog: &'a dyn AppUpdateReleaseCatalogPort,
    pub app_version: &'a str,
    pub build_label: &'a str,
    pub build_badge: &'a str,
    pub channel: AppUpdateChannel,
    pub target: Option<&'a str>,
    pub source: AppUpdateSource,
    pub port: &'a Arc<dyn UpdaterPort>,
    pub proxy: Option<&'a str>,
}

struct CheckOutcome {
    has_available_update: bool,
    detail: String,
    release: Option<AppUpdateReleaseSnapshot>,
}

fn no_update_outcome(detail: impl Into<String>) -> CheckOutcome {
    CheckOutcome {
        has_available_update: false,
        detail: detail.into(),
        release: None,
    }
}

fn up_to_date_outcome(
    release: AppUpdateReleaseSnapshot,
    detail: impl Into<String>,
) -> CheckOutcome {
    CheckOutcome {
        has_available_update: false,
        detail: detail.into(),
        release: Some(release),
    }
}

fn update_available_outcome(
    release: AppUpdateReleaseSnapshot,
    detail: impl Into<String>,
) -> CheckOutcome {
    CheckOutcome {
        has_available_update: true,
        detail: detail.into(),
        release: Some(release),
    }
}

async fn fetch_latest_release_from(
    release_catalog: &dyn AppUpdateReleaseCatalogPort,
    catalog_source: AppUpdateSource,
    preferred_source: AppUpdateSource,
    channel: AppUpdateChannel,
    target: Option<&str>,
    require_installer_asset: bool,
) -> Result<Option<AppUpdateReleaseSnapshot>> {
    let releases = release_catalog.list_releases(catalog_source).await?;
    let mut normalized: Vec<AppUpdateReleaseSnapshot> = releases
        .iter()
        .filter_map(|release| {
            normalize_release(
                release,
                target,
                require_installer_asset,
                catalog_source,
                preferred_source,
            )
        })
        .filter(|release| release.channel == channel)
        .collect();
    normalized.sort_by(|left, right| {
        compare_release_versions(&right.canonical_version, &left.canonical_version)
    });
    Ok(normalized.into_iter().next())
}

/// 发行目录永远先走我们自己的服务器；服务器请求失败、或没有可安装的发行版时，
/// 才回退 GitHub Releases API。`preferred_source`（`updateSource`）只影响
/// 「用哪份清单下载」，不影响目录顺序。
async fn fetch_latest_release(
    release_catalog: &dyn AppUpdateReleaseCatalogPort,
    preferred_source: AppUpdateSource,
    channel: AppUpdateChannel,
    target: Option<&str>,
    require_installer_asset: bool,
) -> Result<Option<AppUpdateReleaseSnapshot>> {
    match fetch_latest_release_from(
        release_catalog,
        AppUpdateSource::S3,
        preferred_source,
        channel,
        target,
        require_installer_asset,
    )
    .await
    {
        Ok(Some(release)) => Ok(Some(release)),
        Ok(None) => {
            tracing::debug!(
                "no installable release in the server update catalog; using the GitHub catalog"
            );
            fetch_latest_release_from(
                release_catalog,
                AppUpdateSource::Github,
                preferred_source,
                channel,
                target,
                require_installer_asset,
            )
            .await
        }
        Err(error) => {
            tracing::warn!(
                error = %error,
                "server update catalog failed; using the GitHub catalog"
            );
            fetch_latest_release_from(
                release_catalog,
                AppUpdateSource::Github,
                preferred_source,
                channel,
                target,
                require_installer_asset,
            )
            .await
        }
    }
}

async fn run_check_inner(context: &AppUpdateCheckContext<'_>) -> Result<CheckOutcome> {
    if let Some(preview_build_timestamp_ms) =
        parse_preview_build_timestamp_ms(context.build_label, context.build_badge)
    {
        let release = fetch_latest_release(
            context.release_catalog,
            context.source,
            AppUpdateChannel::Stable,
            context.target,
            false,
        )
        .await?;
        return Ok(
            match release.filter(|release| {
                is_stable_release_newer_than_preview_build(release, preview_build_timestamp_ms)
            }) {
                Some(release) => update_available_outcome(
                    release,
                    "Preview build has a newer Stable release available.",
                ),
                None => no_update_outcome("No newer Stable release found for this preview build."),
            },
        );
    }

    if let Some(target) = context.target {
        let release = fetch_latest_release(
            context.release_catalog,
            context.source,
            context.channel,
            Some(target),
            true,
        )
        .await?;
        let Some(release) = release else {
            return Ok(no_update_outcome("No newer installable release was found."));
        };
        if !is_release_newer_than_current(&release, context.app_version) {
            return Ok(up_to_date_outcome(
                release,
                "No newer installable release was found.",
            ));
        }

        let manifest_check = context
            .port
            .check(UpdaterCheckRequest {
                manifest_url: release.manifest_url.clone(),
                target: target.to_string(),
                current_version: context.app_version.to_string(),
                expected_version: release.canonical_version.clone(),
                allow_downgrades: false,
                proxy: context.proxy.map(str::to_string),
            })
            .await;
        return Ok(match manifest_check {
            Ok(Some(_)) => {
                update_available_outcome(release, "A newer installable release is available.")
            }
            Ok(None) => {
                no_update_outcome("Updater manifest did not confirm an installable update.")
            }
            Err(error) => {
                tracing::warn!(
                    error = %error,
                    "updater manifest check failed; falling back to release comparison"
                );
                update_available_outcome(release, "A newer installable release is available.")
            }
        });
    }

    let release = fetch_latest_release(
        context.release_catalog,
        context.source,
        context.channel,
        None,
        false,
    )
    .await?;
    Ok(match release {
        Some(release) if is_release_newer_than_current(&release, context.app_version) => {
            update_available_outcome(
                release,
                "A newer release is available; this platform does not support in-app installs.",
            )
        }
        Some(release) => up_to_date_outcome(release, "No newer release was found."),
        None => no_update_outcome("No newer release was found."),
    })
}

async fn run_check(context: &AppUpdateCheckContext<'_>) -> AppUpdateStatusSnapshot {
    let checked_at = now_iso();
    match run_check_inner(context).await {
        Ok(outcome) => AppUpdateStatusSnapshot {
            has_available_update: outcome.has_available_update,
            checked_at,
            detail: outcome.detail,
            error: None,
            source: outcome.release.as_ref().map(|release| release.source),
            release: outcome.release,
            should_notify: false,
        },
        Err(error) => AppUpdateStatusSnapshot {
            has_available_update: false,
            checked_at,
            detail: String::new(),
            error: Some(error.to_string()),
            release: None,
            source: None,
            should_notify: false,
        },
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AppUpdateDownloadPhase {
    Idle,
    Downloading,
    Downloaded,
    Installing,
    Error,
}

struct PendingDownload {
    version: String,
    metadata: UpdaterMetadata,
    handle: vrcx_0_application_core::UpdaterInstallHandle,
}

/// 一次下载的取消信号。
///
/// [`AppUpdateRuntime::ensure_downloaded`] 用 `tokio::select!` 同时等
/// `port.download(...)` 和这个信号；信号一响，下载 future 直接被丢弃，HTTP 请求随之
/// 中止（端口实现是「整个文件下到内存再落盘」，所以不会留下半截产物）。
///
/// `cancelled` 标志配合 [`Notify`]：先登记 waiter 再检查标志，避免「取消发生在登记
/// 之前」时丢唤醒。
struct DownloadCancelSignal {
    cancelled: AtomicBool,
    notify: Notify,
}

impl DownloadCancelSignal {
    fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
            notify: Notify::new(),
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, AtomicOrdering::SeqCst);
        self.notify.notify_waiters();
    }

    async fn cancelled(&self) {
        loop {
            let notified = self.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.cancelled.load(AtomicOrdering::SeqCst) {
                return;
            }
            notified.await;
        }
    }
}

struct DownloadState {
    phase: AppUpdateDownloadPhase,
    version: Option<String>,
    started_at: Option<String>,
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: u32,
    error: Option<String>,
    pending: Option<PendingDownload>,
    /// 进行中的下载的取消信号；只有 `phase == Downloading` 时才有。
    cancel: Option<Arc<DownloadCancelSignal>>,
    last_progress_emitted_at: Option<Instant>,
}

impl DownloadState {
    fn idle() -> Self {
        Self {
            phase: AppUpdateDownloadPhase::Idle,
            version: None,
            started_at: None,
            downloaded_bytes: 0,
            total_bytes: 0,
            percent: 0,
            error: None,
            pending: None,
            cancel: None,
            last_progress_emitted_at: None,
        }
    }

    fn snapshot(&self) -> AppUpdateDownloadStatusSnapshot {
        AppUpdateDownloadStatusSnapshot {
            phase: self.phase,
            version: self.version.clone(),
            started_at: self.started_at.clone(),
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            percent: self.percent,
            error: self.error.clone(),
        }
    }
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateDownloadStatusSnapshot {
    pub phase: AppUpdateDownloadPhase,
    pub version: Option<String>,
    pub started_at: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u32,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateDownloadProgressPayload {
    pub version: String,
    pub phase: AppUpdateDownloadPhase,
    pub started_at: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u32,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInstalledPayload {
    pub version: String,
    pub metadata: UpdaterMetadata,
}

struct AppUpdateRuntimeInner {
    release_catalog: Arc<dyn AppUpdateReleaseCatalogPort>,
    config: Arc<dyn ProfileConfigStore>,
    event_bus: RuntimeEventBus,
    background_jobs: RuntimeBackgroundJobs,
    build: AppUpdateBuildInfo,
    channel: AppUpdateChannel,
    target_resolver: AppUpdateTargetResolver,
    port: Arc<dyn UpdaterPort>,
    status: Mutex<AppUpdateStatusSnapshot>,
    download: Mutex<DownloadState>,
    download_notify: Notify,
    /// 每次取消下载自增。等待中的 `start_download`/`ensure_downloaded` 用它判断
    /// 「等到的其实是取消」，避免把取消掉的下载又复活成新下载。
    download_cancel_epoch: AtomicU64,
    started: AtomicBool,
    hydration_notified_version: Mutex<Option<String>>,
}

pub struct AppUpdateRuntimeDeps {
    pub release_catalog: Arc<dyn AppUpdateReleaseCatalogPort>,
    pub config: Arc<dyn ProfileConfigStore>,
    pub event_bus: RuntimeEventBus,
    pub background_jobs: RuntimeBackgroundJobs,
    pub build: AppUpdateBuildInfo,
    pub target_resolver: AppUpdateTargetResolver,
    pub port: Arc<dyn UpdaterPort>,
}

#[derive(Clone)]
pub struct AppUpdateRuntime {
    inner: Arc<AppUpdateRuntimeInner>,
}

impl AppUpdateRuntime {
    pub fn new(deps: AppUpdateRuntimeDeps) -> Self {
        let channel = release_channel_for_version(&deps.build.app_version)
            .unwrap_or(AppUpdateChannel::Stable);
        Self {
            inner: Arc::new(AppUpdateRuntimeInner {
                release_catalog: deps.release_catalog,
                config: deps.config,
                event_bus: deps.event_bus,
                background_jobs: deps.background_jobs,
                build: deps.build,
                channel,
                target_resolver: deps.target_resolver,
                port: deps.port,
                status: Mutex::new(AppUpdateStatusSnapshot::idle()),
                download: Mutex::new(DownloadState::idle()),
                download_notify: Notify::new(),
                download_cancel_epoch: AtomicU64::new(0),
                started: AtomicBool::new(false),
                hydration_notified_version: Mutex::new(None),
            }),
        }
    }

    pub fn snapshot(&self) -> AppUpdateStatusSnapshot {
        match self.inner.status.lock() {
            Ok(status) => status.clone(),
            Err(error) => {
                tracing::warn!("failed to lock app update status: {error}");
                AppUpdateStatusSnapshot::idle()
            }
        }
    }

    pub fn hydration_snapshot(&self) -> AppUpdateStatusSnapshot {
        let mut snapshot = self.snapshot();
        snapshot.should_notify = self.consume_hydration_notified_marker(snapshot.release.as_ref());
        snapshot
    }

    fn consume_hydration_notified_marker(
        &self,
        release: Option<&AppUpdateReleaseSnapshot>,
    ) -> bool {
        let Some(release) = release else {
            return false;
        };
        let mut marker = match self.inner.hydration_notified_version.lock() {
            Ok(marker) => marker,
            Err(poisoned) => poisoned.into_inner(),
        };
        if marker.as_deref() == Some(release.canonical_version.as_str()) {
            false
        } else {
            *marker = Some(release.canonical_version.clone());
            true
        }
    }

    pub fn download_status(&self) -> AppUpdateDownloadStatusSnapshot {
        self.with_download_state(|state| state.snapshot())
    }

    /// 取消正在进行的下载：**真的**中止后端请求（丢弃 `port.download` 的 future），
    /// 把下载状态复位成 `idle` —— 不是 `error`，不写错误信息，也不发失败事件。
    /// 已经下完的产物不删。
    ///
    /// 没有在下载时是幂等的空操作。取消之后 `install` 会像「从没下载过」一样报
    /// `update-not-downloaded`，并且可以重新 `start_download` 同一版本。
    pub fn cancel_download(&self) -> AppUpdateDownloadStatusSnapshot {
        let (snapshot, signal, was_downloading) = self.with_download_state(|state| {
            if state.phase != AppUpdateDownloadPhase::Downloading {
                return (state.snapshot(), None, false);
            }
            let signal = state.cancel.take();
            *state = DownloadState::idle();
            (state.snapshot(), signal, true)
        });
        if !was_downloading {
            return snapshot;
        }
        if let Some(signal) = signal {
            signal.cancel();
        }
        // 让等待这个下载的 install/start_download 立刻醒来（按取消处理）。
        self.inner
            .download_cancel_epoch
            .fetch_add(1, AtomicOrdering::AcqRel);
        self.inner.download_notify.notify_waiters();
        tracing::debug!("app update download was cancelled");
        snapshot
    }

    pub async fn check_now(&self) -> AppUpdateStatusSnapshot {
        self.run_check_cycle().await
    }

    pub async fn latest_release_for_channel(
        &self,
        channel: AppUpdateChannel,
    ) -> Result<Option<AppUpdateReleaseSnapshot>> {
        let target = (self.inner.target_resolver)();
        fetch_latest_release(
            self.inner.release_catalog.as_ref(),
            load_update_source(self.inner.config.as_ref()),
            channel,
            target.as_deref(),
            target.is_some(),
        )
        .await
    }

    /// 只下载、不安装。用户的「下载」按钮走这里；下载完成后产物留在缓存里等
    /// [`Self::install`]。
    ///
    /// 幂等：已经下好同一版本时直接返回当前状态，正在下载同一版本时等它结束——这两种
    /// 情况都**不会**再请求发行目录（目录不可用也不影响重复点击）。
    pub async fn start_download(&self, version: &str) -> Result<AppUpdateDownloadStatusSnapshot> {
        enum LocalAction {
            Ready(AppUpdateDownloadStatusSnapshot),
            Wait,
            Resolve,
        }

        loop {
            let notified = self.inner.download_notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            let action = self.with_download_state(|state| {
                let same_version = state.version.as_deref() == Some(version);
                if same_version
                    && state
                        .pending
                        .as_ref()
                        .is_some_and(|pending| pending.version == version)
                    && state.phase == AppUpdateDownloadPhase::Downloaded
                {
                    return LocalAction::Ready(state.snapshot());
                }
                match state.phase {
                    AppUpdateDownloadPhase::Downloading if same_version => LocalAction::Wait,
                    // 正在安装这个版本：下载已经没有意义，直接把当前状态给出去。
                    AppUpdateDownloadPhase::Installing if same_version => {
                        LocalAction::Ready(state.snapshot())
                    }
                    _ => LocalAction::Resolve,
                }
            });

            match action {
                LocalAction::Ready(snapshot) => return Ok(snapshot),
                LocalAction::Wait => {
                    let cancel_epoch = self
                        .inner
                        .download_cancel_epoch
                        .load(AtomicOrdering::Acquire);
                    notified.await;
                    // 等的是「下载结束」，但等到的可能是用户取消：取消掉的下载不能
                    // 被这个调用重新拉起来。
                    if self
                        .inner
                        .download_cancel_epoch
                        .load(AtomicOrdering::Acquire)
                        != cancel_epoch
                    {
                        return Ok(self.download_status());
                    }
                }
                LocalAction::Resolve => break,
            }
        }

        let release = self.release_for_version(version).await?;
        self.ensure_downloaded(&release).await
    }

    /// 安装已经下载好的更新。没有已下载产物时返回明确错误
    /// （`update-not-downloaded`），不会隐式开始下载。
    ///
    /// 保留一个例外：安装时发现缓存产物校验失败（`UpdateArtifactInvalid`），会重新
    /// 下载一次再试；同一版本正在下载时会等它下完再装。
    pub async fn install(&self, version: &str) -> Result<UpdaterMetadata> {
        enum Action {
            UsePending(PendingDownload),
            Wait,
            NotDownloaded { last_error: Option<String> },
        }

        let mut retried_invalid_artifact = false;
        loop {
            let notified = self.inner.download_notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            let action = self.with_download_state(|state| {
                if let Some(pending) = &state.pending {
                    if pending.version == version
                        && state.phase == AppUpdateDownloadPhase::Downloaded
                    {
                        state.phase = AppUpdateDownloadPhase::Installing;
                        return Action::UsePending(state.pending.take().expect("pending checked"));
                    }
                }
                if state.phase == AppUpdateDownloadPhase::Downloading
                    && state.version.as_deref() == Some(version)
                {
                    return Action::Wait;
                }
                let last_error = state
                    .error
                    .clone()
                    .filter(|_| state.version.as_deref() == Some(version));
                Action::NotDownloaded { last_error }
            });

            match action {
                Action::UsePending(pending) => {
                    let pending_version = pending.version.clone();
                    match self.finish_install(pending).await {
                        Err(Error::UpdateArtifactInvalid(message)) if !retried_invalid_artifact => {
                            retried_invalid_artifact = true;
                            tracing::warn!(
                                version = pending_version,
                                error = %message,
                                "update artifact validation failed; downloading it once more"
                            );
                            self.with_download_state(|state| *state = DownloadState::idle());
                            self.inner.download_notify.notify_waiters();
                            let release = self.release_for_version(version).await?;
                            let status = self.ensure_downloaded(&release).await?;
                            if status.phase != AppUpdateDownloadPhase::Downloaded {
                                return Err(Error::Custom(match status.error {
                                    Some(error) => error,
                                    // 重新下载期间用户取消了：和从没下载过一样。
                                    None if status.phase == AppUpdateDownloadPhase::Idle => {
                                        UPDATE_NOT_DOWNLOADED.into()
                                    }
                                    None => "Update download failed.".into(),
                                }));
                            }
                        }
                        Err(error) => {
                            self.record_install_error(&pending_version, &error);
                            return Err(error);
                        }
                        Ok(metadata) => return Ok(metadata),
                    }
                }
                Action::Wait => {
                    notified.await;
                }
                Action::NotDownloaded { last_error } => {
                    return Err(Error::Custom(
                        last_error.unwrap_or_else(|| UPDATE_NOT_DOWNLOADED.into()),
                    ));
                }
            }
        }
    }

    async fn release_for_version(&self, version: &str) -> Result<AppUpdateReleaseSnapshot> {
        let channel = release_channel_for_version(version)
            .ok_or_else(|| Error::Custom("no-pending-update".into()))?;
        let checked = self.snapshot().release.filter(|release| {
            channel == self.inner.channel && release.canonical_version == version
        });
        let release = match checked {
            Some(release) => Some(release),
            None => self.latest_release_for_channel(channel).await?,
        };
        match release {
            Some(release)
                if release.canonical_version == version
                    && release.updater_type == AppUpdateDeliveryKind::Tauri =>
            {
                Ok(prefer_manifest_source(
                    release,
                    load_update_source(self.inner.config.as_ref()),
                ))
            }
            _ => Err(Error::Custom("no-pending-update".into())),
        }
    }

    fn with_download_state<R>(&self, f: impl FnOnce(&mut DownloadState) -> R) -> R {
        match self.inner.download.lock() {
            Ok(mut state) => f(&mut state),
            Err(poisoned) => {
                tracing::warn!("app update download state mutex poisoned; recovering");
                let mut state = poisoned.into_inner();
                *state = DownloadState::idle();
                f(&mut state)
            }
        }
    }

    async fn ensure_downloaded(
        &self,
        release: &AppUpdateReleaseSnapshot,
    ) -> Result<AppUpdateDownloadStatusSnapshot> {
        let version = release.canonical_version.clone();
        let cancel_signal = Arc::new(DownloadCancelSignal::new());
        enum StartAction {
            Early(AppUpdateDownloadStatusSnapshot),
            Wait,
            Start,
        }

        loop {
            let notified = self.inner.download_notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            let action = self.with_download_state(|state| {
                if let Some(pending) = &state.pending {
                    if pending.version == version {
                        return StartAction::Early(state.snapshot());
                    }
                }
                match state.phase {
                    AppUpdateDownloadPhase::Installing => StartAction::Early(state.snapshot()),
                    AppUpdateDownloadPhase::Downloading
                        if state.version.as_deref() == Some(version.as_str()) =>
                    {
                        StartAction::Wait
                    }
                    // 另一个版本正在下载：不排队。排队等于「用户没点下载却自动开始下载」，
                    // 直接把当前状态返回给调用方/前端。
                    AppUpdateDownloadPhase::Downloading => StartAction::Early(state.snapshot()),
                    _ => {
                        *state = DownloadState {
                            phase: AppUpdateDownloadPhase::Downloading,
                            version: Some(version.clone()),
                            started_at: Some(now_iso()),
                            downloaded_bytes: 0,
                            total_bytes: 0,
                            percent: 0,
                            error: None,
                            pending: None,
                            cancel: Some(cancel_signal.clone()),
                            last_progress_emitted_at: None,
                        };
                        StartAction::Start
                    }
                }
            });

            match action {
                StartAction::Early(snapshot) => return Ok(snapshot),
                StartAction::Wait => {
                    let cancel_epoch = self
                        .inner
                        .download_cancel_epoch
                        .load(AtomicOrdering::Acquire);
                    notified.await;
                    if self
                        .inner
                        .download_cancel_epoch
                        .load(AtomicOrdering::Acquire)
                        != cancel_epoch
                    {
                        return Ok(self.download_status());
                    }
                }
                StartAction::Start => break,
            }
        }

        let proxy = load_updater_proxy_url(self.inner.config.as_ref());
        let request = UpdaterCheckRequest {
            manifest_url: release.manifest_url.clone(),
            target: release.target.clone(),
            current_version: self.inner.build.app_version.clone(),
            expected_version: release.canonical_version.clone(),
            allow_downgrades: release.channel != self.inner.channel,
            proxy,
        };
        let progress_runtime = self.clone();
        let progress_version = version.clone();
        let on_progress: UpdaterProgressCallback = Arc::new(move |event| {
            progress_runtime.apply_download_progress(&progress_version, event);
        });
        let mut download = self.inner.port.download(request, on_progress);
        // 取消（`cancel_download`）会让 select 走下面那条分支，把下载 future 连同
        // 里面的 HTTP 请求一起丢掉。端口实现是「整个文件下到内存再 `.part` + rename
        // 落盘」，所以中止时不会留下会被当成有效缓存的残文件。
        let download_result = tokio::select! {
            result = &mut download => Some(result),
            () = cancel_signal.cancelled() => None,
        };

        let owns_download = |state: &DownloadState| {
            state.phase == AppUpdateDownloadPhase::Downloading
                && state.version.as_deref() == Some(version.as_str())
        };
        let Some(download_result) = download_result else {
            // 已取消：`cancel_download` 把状态复位成了 idle。这里不写错误、不发失败
            // 事件、不删除任何已落盘的产物，只把当前状态交回调用方。
            return Ok(self.download_status());
        };
        let (snapshot, applied, failure_message) = match download_result {
            Ok(outcome) => self.with_download_state(|state| {
                if !owns_download(state) {
                    return (state.snapshot(), false, None);
                }
                state.cancel = None;
                state.phase = AppUpdateDownloadPhase::Downloaded;
                let total = state.total_bytes.max(state.downloaded_bytes);
                state.total_bytes = total;
                state.downloaded_bytes = total;
                state.percent = 100;
                state.error = None;
                state.pending = Some(PendingDownload {
                    version: version.clone(),
                    metadata: outcome.metadata,
                    handle: outcome.handle,
                });
                (state.snapshot(), true, None)
            }),
            Err(error) => {
                let failure_message = download_failure_message(release.source, &error);
                self.with_download_state(|state| {
                    if !owns_download(state) {
                        return (state.snapshot(), false, Some(failure_message));
                    }
                    state.cancel = None;
                    state.phase = AppUpdateDownloadPhase::Error;
                    state.error = Some(failure_message.clone());
                    (state.snapshot(), true, Some(failure_message))
                })
            }
        };
        self.inner.download_notify.notify_waiters();
        if applied {
            self.emit_download_progress_snapshot(&snapshot);
        }

        match failure_message {
            Some(message) => Err(Error::Custom(message)),
            None => Ok(snapshot),
        }
    }

    async fn finish_install(&self, pending: PendingDownload) -> Result<UpdaterMetadata> {
        let PendingDownload {
            version,
            metadata,
            handle,
        } = pending;
        self.inner.port.install(handle).await?;
        self.with_download_state(|state| *state = DownloadState::idle());
        self.inner.download_notify.notify_waiters();
        self.inner.event_bus.emit(AppUpdateInstalledPayload {
            version,
            metadata: metadata.clone(),
        });
        Ok(metadata)
    }

    fn record_install_error(&self, version: &str, error: &Error) {
        let snapshot = self.with_download_state(|state| {
            state.version = Some(version.to_string());
            state.phase = AppUpdateDownloadPhase::Error;
            state.error = Some(error.to_string());
            state.snapshot()
        });
        self.inner.download_notify.notify_waiters();
        self.emit_download_progress_snapshot(&snapshot);
    }

    fn apply_download_progress(&self, version: &str, event: UpdaterDownloadProgress) {
        self.apply_download_progress_at(version, event, Instant::now());
    }

    fn apply_download_progress_at(
        &self,
        version: &str,
        event: UpdaterDownloadProgress,
        now: Instant,
    ) {
        let snapshot = self.with_download_state(|state| {
            if state.version.as_deref() != Some(version) {
                return None;
            }
            let should_emit = match event {
                UpdaterDownloadProgress::Started { content_length } => {
                    state.total_bytes = content_length.unwrap_or(0);
                    state.downloaded_bytes = 0;
                    state.percent = 0;
                    true
                }
                UpdaterDownloadProgress::Progress { chunk_length } => {
                    state.downloaded_bytes =
                        state.downloaded_bytes.saturating_add(chunk_length as u64);
                    state.percent = if state.total_bytes > 0 {
                        ((state.downloaded_bytes as f64 / state.total_bytes as f64) * 100.0)
                            .min(100.0) as u32
                    } else {
                        0
                    };
                    state
                        .last_progress_emitted_at
                        .is_none_or(|last_emitted_at| {
                            now.saturating_duration_since(last_emitted_at)
                                >= APP_UPDATE_PROGRESS_EMIT_INTERVAL
                        })
                }
                UpdaterDownloadProgress::Finished => {
                    state.percent = 100;
                    true
                }
            };
            if !should_emit {
                return None;
            }
            state.last_progress_emitted_at = Some(now);
            Some(state.snapshot())
        });
        if let Some(snapshot) = snapshot {
            self.emit_download_progress_snapshot(&snapshot);
        }
    }

    fn emit_download_progress_snapshot(&self, snapshot: &AppUpdateDownloadStatusSnapshot) {
        let Some(version) = snapshot.version.clone() else {
            return;
        };
        self.inner.event_bus.emit(AppUpdateDownloadProgressPayload {
            version,
            phase: snapshot.phase,
            started_at: snapshot.started_at.clone(),
            downloaded_bytes: snapshot.downloaded_bytes,
            total_bytes: snapshot.total_bytes,
            percent: snapshot.percent,
        });
    }

    pub fn start_loop(&self, tasks: TaskSupervisor) {
        if self.inner.started.swap(true, AtomicOrdering::AcqRel) {
            return;
        }

        if !tasks.has_executor() {
            self.inner.background_jobs.register_job(
                APP_UPDATE_CHECK_JOB,
                "rust",
                Some(APP_UPDATE_CHECK_INTERVAL_SECONDS),
                RuntimeOperationStatus::Unavailable,
                "App update checks need a host task executor.",
            );
            return;
        }

        self.inner.background_jobs.register_job(
            APP_UPDATE_CHECK_JOB,
            "rust",
            Some(APP_UPDATE_CHECK_INTERVAL_SECONDS),
            RuntimeOperationStatus::Scheduled,
            "App update checks are scheduled and executed by the Rust runtime.",
        );

        let runtime = self.clone();
        tasks.spawn_cancellable(move |stop_token| async move {
            loop {
                if stop_token.is_stop_requested() {
                    return;
                }
                runtime.run_check_cycle().await;
                if !sleep_until_due_or_stopped(
                    Duration::from_secs(APP_UPDATE_CHECK_INTERVAL_SECONDS),
                    &stop_token,
                )
                .await
                {
                    return;
                }
            }
        });
    }

    /// 只做检查 + 事件通知。下载与安装永远由用户操作触发。
    async fn run_check_cycle(&self) -> AppUpdateStatusSnapshot {
        if self.inner.build.update_check_disabled {
            return self.snapshot();
        }
        self.inner
            .background_jobs
            .mark_running(APP_UPDATE_CHECK_JOB, "Checking for VRCX_DLC0 updates.");

        let target = (self.inner.target_resolver)();
        let proxy = load_updater_proxy_url(self.inner.config.as_ref());
        let context = AppUpdateCheckContext {
            release_catalog: self.inner.release_catalog.as_ref(),
            app_version: &self.inner.build.app_version,
            build_label: &self.inner.build.build_label,
            build_badge: &self.inner.build.build_badge,
            channel: self.inner.channel,
            target: target.as_deref(),
            source: load_update_source(self.inner.config.as_ref()),
            port: &self.inner.port,
            proxy: proxy.as_deref(),
        };
        let previous_release_version = self
            .snapshot()
            .release
            .map(|release| release.canonical_version);
        let mut snapshot = run_check(&context).await;

        snapshot.should_notify = match &snapshot.release {
            Some(release) if snapshot.has_available_update => {
                Some(release.canonical_version.clone()) != previous_release_version
            }
            _ => false,
        };

        match self.inner.status.lock() {
            Ok(mut status) => *status = snapshot.clone(),
            Err(error) => tracing::warn!("failed to lock app update status: {error}"),
        }
        self.inner.event_bus.emit(snapshot.clone());

        match &snapshot.error {
            Some(error) => self
                .inner
                .background_jobs
                .mark_failed(APP_UPDATE_CHECK_JOB, error.clone()),
            None => self
                .inner
                .background_jobs
                .mark_completed(APP_UPDATE_CHECK_JOB, snapshot.detail.clone()),
        }
        self.inner.background_jobs.mark_scheduled(
            APP_UPDATE_CHECK_JOB,
            "Next app update check is scheduled.",
            APP_UPDATE_CHECK_INTERVAL_SECONDS,
        );

        snapshot
    }
}

/// 下载失败的报错要能看出是哪个源失败（前端据此给「改用 GitHub 源重试」按钮）。
fn download_failure_message(source: AppUpdateSource, error: &Error) -> String {
    format!("update download from {} failed: {error}", source.as_str())
}

/// 用户可能在检查之后切换了 `updateSource`：下载前按当前设置重新选清单。
///
/// 快照里已经带了另一条渠道的清单地址（`alternate_manifest_url`），两条互换即可，
/// 不必重新拉目录。
fn prefer_manifest_source(
    mut release: AppUpdateReleaseSnapshot,
    preferred_source: AppUpdateSource,
) -> AppUpdateReleaseSnapshot {
    if release.updater_type != AppUpdateDeliveryKind::Tauri
        || release.source == preferred_source
        || release.alternate_manifest_url.is_empty()
    {
        return release;
    }
    std::mem::swap(
        &mut release.manifest_url,
        &mut release.alternate_manifest_url,
    );
    release.source = preferred_source;
    release
}
