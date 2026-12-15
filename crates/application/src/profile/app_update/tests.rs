use std::cmp::Ordering;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use chrono::{FixedOffset, NaiveDate, TimeZone};
use tokio::sync::Semaphore;
use vrcx_0_application_core::{
    ConfigStore, Error, RuntimeBackgroundJobs, RuntimeEventBus, UpdaterCheckRequest,
    UpdaterDownloadOutcome, UpdaterDownloadProgress, UpdaterInstallHandle, UpdaterMetadata,
    UpdaterPort, UpdaterProgressCallback,
};

use super::release::{
    compare_release_versions, is_preview_build_label, normalize_release,
    parse_preview_badge_timestamp_ms, parse_preview_build_timestamp_ms, parse_release_version,
    TOKYO_UTC_OFFSET_SECONDS,
};
use super::{
    run_check_inner, up_to_date_outcome, AppUpdateBuildInfo, AppUpdateCatalogAsset,
    AppUpdateCatalogRelease, AppUpdateChannel, AppUpdateCheckContext, AppUpdateDeliveryKind,
    AppUpdateDownloadPhase, AppUpdateReleaseCatalogFuture, AppUpdateReleaseCatalogPort,
    AppUpdateReleaseSnapshot, AppUpdateRuntime, AppUpdateRuntimeDeps, AppUpdateSource,
    AppUpdateStatusSnapshot, DownloadState, PendingDownload,
};
use vrcx_0_application_core::MemoryConfigStore;

const TEST_UPDATE_VERSION: &str = "2.15.0";
const TEST_TARGET: &str = "windows-x86_64-stable";
const S3_MANIFEST_URL: &str = "https://s3.freegg.top/vrcx/manifests/2.15.0/latest_windows.json";
const GITHUB_MANIFEST_URL: &str =
    "https://github.com/Freegg-top/VRCX_DLC0/releases/download/v2.15.0/latest_windows.json";

#[derive(Clone, Copy)]
enum InstallOutcome {
    Success,
    ArtifactInvalid,
    OtherError,
}

/// 让第一次下载（或每一次下载）永不完成，用来模拟「正在下载、可被取消」。
struct BlockingDownload {
    /// 每次进入阻塞下载都会加一个 permit，测试据此确认请求已经真的发出去。
    started: Semaphore,
    /// 下载 future 被丢弃（即取消）时置为 true。
    dropped: Arc<AtomicBool>,
    /// 只让第一次调用卡住，之后的调用正常完成（用来测「取消后重新下载」）。
    first_call_only: bool,
}

struct DownloadDropGuard(Arc<AtomicBool>);

impl Drop for DownloadDropGuard {
    fn drop(&mut self) {
        self.0.store(true, AtomicOrdering::SeqCst);
    }
}

struct MockUpdaterPort {
    check_count: AtomicUsize,
    download_count: AtomicUsize,
    install_count: AtomicUsize,
    install_outcomes: Mutex<VecDeque<InstallOutcome>>,
    check_requests: Mutex<Vec<UpdaterCheckRequest>>,
    download_requests: Mutex<Vec<UpdaterCheckRequest>>,
    fail_downloads: bool,
    blocking_download: Option<BlockingDownload>,
}

impl MockUpdaterPort {
    fn new(install_outcomes: impl IntoIterator<Item = InstallOutcome>) -> Self {
        Self::with_failing_downloads(install_outcomes, false)
    }

    fn with_failing_downloads(
        install_outcomes: impl IntoIterator<Item = InstallOutcome>,
        fail_downloads: bool,
    ) -> Self {
        Self {
            check_count: AtomicUsize::new(0),
            download_count: AtomicUsize::new(0),
            install_count: AtomicUsize::new(0),
            install_outcomes: Mutex::new(install_outcomes.into_iter().collect()),
            check_requests: Mutex::new(Vec::new()),
            download_requests: Mutex::new(Vec::new()),
            fail_downloads,
            blocking_download: None,
        }
    }

    fn with_blocking_download(first_call_only: bool) -> Self {
        let mut port = Self::with_failing_downloads([], false);
        port.blocking_download = Some(BlockingDownload {
            started: Semaphore::new(0),
            dropped: Arc::new(AtomicBool::new(false)),
            first_call_only,
        });
        port
    }

    /// 等到端口里的下载真的开始（`download` future 已被轮询）。
    async fn wait_for_download_start(&self) {
        let started = self
            .blocking_download
            .as_ref()
            .expect("test port has a blocking download");
        started
            .started
            .acquire()
            .await
            .expect("blocking download semaphore stays open")
            .forget();
    }

    fn download_future_dropped(&self) -> bool {
        self.blocking_download
            .as_ref()
            .expect("test port has a blocking download")
            .dropped
            .load(AtomicOrdering::SeqCst)
    }
}

#[async_trait]
impl UpdaterPort for MockUpdaterPort {
    async fn check(
        &self,
        request: UpdaterCheckRequest,
    ) -> vrcx_0_application_core::Result<Option<UpdaterMetadata>> {
        self.check_count.fetch_add(1, AtomicOrdering::Relaxed);
        let metadata = UpdaterMetadata {
            current_version: request.current_version.clone(),
            version: request.expected_version.clone(),
            date: None,
            body: None,
        };
        self.check_requests.lock().unwrap().push(request);
        Ok(Some(metadata))
    }

    async fn download(
        &self,
        request: UpdaterCheckRequest,
        on_progress: UpdaterProgressCallback,
    ) -> vrcx_0_application_core::Result<UpdaterDownloadOutcome> {
        let call_index = self.download_count.fetch_add(1, AtomicOrdering::Relaxed);
        if self.fail_downloads {
            self.download_requests.lock().unwrap().push(request);
            return Err(Error::Custom("network unreachable".into()));
        }
        if let Some(blocking) = &self.blocking_download {
            if !blocking.first_call_only || call_index == 0 {
                // 守卫跟着 future 走：future 被取消（丢弃）时置位，证明请求被中止。
                let _drop_guard = DownloadDropGuard(blocking.dropped.clone());
                blocking.started.add_permits(1);
                std::future::pending::<()>().await;
            }
        }
        on_progress(UpdaterDownloadProgress::Started {
            content_length: Some(10),
        });
        on_progress(UpdaterDownloadProgress::Progress { chunk_length: 10 });
        on_progress(UpdaterDownloadProgress::Finished);
        let metadata = UpdaterMetadata {
            current_version: request.current_version.clone(),
            version: request.expected_version.clone(),
            date: None,
            body: None,
        };
        self.download_requests.lock().unwrap().push(request);
        Ok(UpdaterDownloadOutcome {
            metadata,
            handle: UpdaterInstallHandle(Box::new(())),
        })
    }

    async fn install(&self, _handle: UpdaterInstallHandle) -> vrcx_0_application_core::Result<()> {
        self.install_count.fetch_add(1, AtomicOrdering::Relaxed);
        match self
            .install_outcomes
            .lock()
            .expect("lock install outcomes")
            .pop_front()
            .unwrap_or(InstallOutcome::Success)
        {
            InstallOutcome::Success => Ok(()),
            InstallOutcome::ArtifactInvalid => Err(Error::UpdateArtifactInvalid(
                "checksum mismatch in test artifact".into(),
            )),
            InstallOutcome::OtherError => Err(Error::Custom("installer failed".into())),
        }
    }
}

struct AppUpdateTestContext {
    runtime: AppUpdateRuntime,
    config: Arc<MemoryConfigStore>,
    port: Arc<MockUpdaterPort>,
    event_bus: RuntimeEventBus,
}

/// 测试用的双渠道目录：`releases` 是服务器（s3）目录，`github_releases` 是回退用的
/// GitHub 目录，`s3_error` 用来模拟服务器不可用（可中途翻转），调用计数用来断言
/// 「本地已有产物/正在下载时不再请求目录」。
#[derive(Default)]
struct TestAppUpdateReleaseCatalog {
    releases: Vec<AppUpdateCatalogRelease>,
    github_releases: Vec<AppUpdateCatalogRelease>,
    s3_error: Mutex<Option<String>>,
    s3_calls: AtomicUsize,
    github_calls: AtomicUsize,
}

impl TestAppUpdateReleaseCatalog {
    fn set_s3_error(&self, error: impl Into<String>) {
        *self.s3_error.lock().unwrap() = Some(error.into());
    }

    fn s3_call_count(&self) -> usize {
        self.s3_calls.load(AtomicOrdering::Relaxed)
    }

    fn github_call_count(&self) -> usize {
        self.github_calls.load(AtomicOrdering::Relaxed)
    }
}

impl AppUpdateReleaseCatalogPort for TestAppUpdateReleaseCatalog {
    fn list_releases(&self, source: AppUpdateSource) -> AppUpdateReleaseCatalogFuture<'_> {
        let result = match source {
            AppUpdateSource::S3 => {
                self.s3_calls.fetch_add(1, AtomicOrdering::Relaxed);
                match self.s3_error.lock().unwrap().as_ref() {
                    Some(error) => Err(Error::Custom(error.clone())),
                    None => Ok(self.releases.clone()),
                }
            }
            AppUpdateSource::Github => {
                self.github_calls.fetch_add(1, AtomicOrdering::Relaxed);
                Ok(self.github_releases.clone())
            }
        };
        Box::pin(async move { result })
    }
}

fn test_updater_metadata() -> UpdaterMetadata {
    UpdaterMetadata {
        current_version: "2.14.0".into(),
        version: TEST_UPDATE_VERSION.into(),
        date: None,
        body: None,
    }
}

fn update_release_snapshot() -> AppUpdateReleaseSnapshot {
    update_release_snapshot_from(AppUpdateSource::S3)
}

fn update_release_snapshot_from(source: AppUpdateSource) -> AppUpdateReleaseSnapshot {
    AppUpdateReleaseSnapshot {
        display_name: "VRCX_DLC0 2.15.0".into(),
        tag_name: "v2.15.0".into(),
        html_url: "https://example.test/releases/v2.15.0".into(),
        published_at: "2026-07-18T00:00:00Z".into(),
        body: String::new(),
        canonical_version: TEST_UPDATE_VERSION.into(),
        display_version: TEST_UPDATE_VERSION.into(),
        channel: AppUpdateChannel::Stable,
        manifest_url: "https://example.test/latest.json".into(),
        alternate_manifest_url: GITHUB_MANIFEST_URL.into(),
        target: TEST_TARGET.into(),
        installer_size_bytes: None,
        updater_type: AppUpdateDeliveryKind::Tauri,
        source,
    }
}

#[test]
fn up_to_date_outcome_keeps_the_checked_release() {
    let outcome = up_to_date_outcome(update_release_snapshot(), "No newer release was found.");

    assert!(!outcome.has_available_update);
    assert_eq!(
        outcome
            .release
            .expect("checked release remains available")
            .canonical_version,
        TEST_UPDATE_VERSION
    );
}

#[test]
fn update_source_config_values_default_to_the_server() {
    assert_eq!(AppUpdateSource::default(), AppUpdateSource::S3);
    assert_eq!(AppUpdateSource::from_config_value(""), AppUpdateSource::S3);
    assert_eq!(
        AppUpdateSource::from_config_value("s3"),
        AppUpdateSource::S3
    );
    assert_eq!(
        AppUpdateSource::from_config_value("  S3  "),
        AppUpdateSource::S3
    );
    assert_eq!(
        AppUpdateSource::from_config_value("github"),
        AppUpdateSource::Github
    );
    assert_eq!(
        AppUpdateSource::from_config_value("GitHub"),
        AppUpdateSource::Github
    );
    // 旧口径里的 auto / 任何未知值都回落默认的服务器源。
    assert_eq!(
        AppUpdateSource::from_config_value("auto"),
        AppUpdateSource::S3
    );
    assert_eq!(
        serde_json::to_string(&AppUpdateSource::S3).unwrap(),
        "\"s3\""
    );
    assert_eq!(
        serde_json::to_string(&AppUpdateSource::Github).unwrap(),
        "\"github\""
    );
}

fn app_update_test_context(
    install_outcomes: impl IntoIterator<Item = InstallOutcome>,
) -> AppUpdateTestContext {
    app_update_test_context_full(install_outcomes, false, AppUpdateSource::S3, false)
}

fn app_update_test_context_with_update_check(
    install_outcomes: impl IntoIterator<Item = InstallOutcome>,
    update_check_disabled: bool,
) -> AppUpdateTestContext {
    app_update_test_context_full(
        install_outcomes,
        update_check_disabled,
        AppUpdateSource::S3,
        false,
    )
}

fn app_update_test_context_with_source(
    install_outcomes: impl IntoIterator<Item = InstallOutcome>,
    update_source: AppUpdateSource,
) -> AppUpdateTestContext {
    app_update_test_context_full(install_outcomes, false, update_source, false)
}

fn app_update_test_context_full(
    install_outcomes: impl IntoIterator<Item = InstallOutcome>,
    update_check_disabled: bool,
    update_source: AppUpdateSource,
    fail_downloads: bool,
) -> AppUpdateTestContext {
    build_app_update_test_context(
        update_check_disabled,
        update_source,
        MockUpdaterPort::with_failing_downloads(install_outcomes, fail_downloads),
    )
}

/// 端口里的下载会一直卡住（`first_call_only` 时只卡第一次），用于取消相关的测试。
fn app_update_test_context_with_blocking_download(first_call_only: bool) -> AppUpdateTestContext {
    build_app_update_test_context(
        false,
        AppUpdateSource::S3,
        MockUpdaterPort::with_blocking_download(first_call_only),
    )
}

fn build_app_update_test_context(
    update_check_disabled: bool,
    update_source: AppUpdateSource,
    port: MockUpdaterPort,
) -> AppUpdateTestContext {
    let config = Arc::new(MemoryConfigStore::default());
    if update_source != AppUpdateSource::S3 {
        config
            .set_string("updateSource", update_source.as_str())
            .expect("seed the update source preference");
    }
    let event_bus = RuntimeEventBus::new();
    let port = Arc::new(port);
    let updater_port: Arc<dyn UpdaterPort> = port.clone();
    let runtime = AppUpdateRuntime::new(AppUpdateRuntimeDeps {
        release_catalog: Arc::new(TestAppUpdateReleaseCatalog::default()),
        config: config.clone(),
        event_bus: event_bus.clone(),
        background_jobs: RuntimeBackgroundJobs::new(),
        build: AppUpdateBuildInfo {
            app_version: "2.14.0".into(),
            build_label: "stable".into(),
            build_badge: String::new(),
            update_check_disabled,
        },
        target_resolver: Arc::new(|| Some(TEST_TARGET.into())),
        port: updater_port,
    });
    if !update_check_disabled {
        *runtime.inner.status.lock().expect("lock update status") = AppUpdateStatusSnapshot {
            has_available_update: true,
            checked_at: "2026-07-18T00:00:00.000Z".into(),
            detail: "Update available.".into(),
            error: None,
            release: Some(update_release_snapshot()),
            source: Some(AppUpdateSource::S3),
            should_notify: true,
        };
    }

    AppUpdateTestContext {
        runtime,
        config,
        port,
        event_bus,
    }
}

fn release_catalog_with_s3_release() -> Arc<TestAppUpdateReleaseCatalog> {
    Arc::new(TestAppUpdateReleaseCatalog {
        releases: vec![s3_catalog_release()],
        ..Default::default()
    })
}

#[tokio::test]
async fn beta_update_check_ignores_stable_releases() {
    let release_catalog = TestAppUpdateReleaseCatalog {
        releases: vec![
            release("v2.16.0", false, Vec::new()),
            release("v2.15.0-beta.2", true, Vec::new()),
        ],
        ..Default::default()
    };
    let updater: Arc<dyn UpdaterPort> = Arc::new(MockUpdaterPort::new([]));
    let context = AppUpdateCheckContext {
        release_catalog: &release_catalog,
        app_version: "2.15.0-beta.1",
        build_label: "stable",
        build_badge: "",
        channel: AppUpdateChannel::Beta,
        target: None,
        source: AppUpdateSource::S3,
        port: &updater,
        proxy: None,
    };

    let outcome = run_check_inner(&context).await.unwrap();

    assert!(outcome.has_available_update);
    assert_eq!(outcome.release.unwrap().canonical_version, "2.15.0-beta.2");
}

#[tokio::test]
async fn stable_update_check_ignores_beta_releases() {
    let release_catalog = TestAppUpdateReleaseCatalog {
        releases: vec![
            release("v3.0.0-beta.1", true, Vec::new()),
            release("v2.15.0", false, Vec::new()),
        ],
        ..Default::default()
    };
    let updater: Arc<dyn UpdaterPort> = Arc::new(MockUpdaterPort::new([]));
    let context = AppUpdateCheckContext {
        release_catalog: &release_catalog,
        app_version: "2.14.0",
        build_label: "stable",
        build_badge: "",
        channel: AppUpdateChannel::Stable,
        target: None,
        source: AppUpdateSource::S3,
        port: &updater,
        proxy: None,
    };

    let outcome = run_check_inner(&context).await.unwrap();

    assert!(outcome.has_available_update);
    assert_eq!(
        outcome.release.unwrap().canonical_version,
        TEST_UPDATE_VERSION
    );
}

#[tokio::test]
async fn disabled_build_skips_update_check() {
    let context = app_update_test_context_with_update_check([], true);

    let snapshot = context.runtime.check_now().await;

    assert!(!snapshot.has_available_update);
    assert_eq!(context.port.check_count.load(AtomicOrdering::Relaxed), 0);
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
}

fn error_progress_event_count(event_bus: &RuntimeEventBus) -> usize {
    event_bus
        .take_events_for_test()
        .into_iter()
        .filter(|event| {
            event.name == "appUpdateDownloadProgress"
                && event
                    .payload
                    .get("phase")
                    .and_then(serde_json::Value::as_str)
                    == Some("error")
        })
        .count()
}

#[test]
fn download_progress_coalesces_chunk_bursts_and_keeps_boundaries() {
    let context = app_update_test_context([]);
    context.runtime.with_download_state(|state| {
        *state = DownloadState {
            phase: AppUpdateDownloadPhase::Downloading,
            version: Some(TEST_UPDATE_VERSION.into()),
            started_at: Some("2026-07-18T00:00:00.000Z".into()),
            downloaded_bytes: 0,
            total_bytes: 0,
            percent: 0,
            error: None,
            pending: None,
            cancel: None,
            last_progress_emitted_at: None,
        };
    });
    let started_at = Instant::now();

    context.runtime.apply_download_progress_at(
        TEST_UPDATE_VERSION,
        UpdaterDownloadProgress::Started {
            content_length: Some(101),
        },
        started_at,
    );
    for _ in 0..100 {
        context.runtime.apply_download_progress_at(
            TEST_UPDATE_VERSION,
            UpdaterDownloadProgress::Progress { chunk_length: 1 },
            started_at + Duration::from_millis(1),
        );
    }
    context.runtime.apply_download_progress_at(
        TEST_UPDATE_VERSION,
        UpdaterDownloadProgress::Progress { chunk_length: 1 },
        started_at + super::APP_UPDATE_PROGRESS_EMIT_INTERVAL,
    );
    context.runtime.apply_download_progress_at(
        TEST_UPDATE_VERSION,
        UpdaterDownloadProgress::Finished,
        started_at + super::APP_UPDATE_PROGRESS_EMIT_INTERVAL,
    );

    let progress_events = context
        .event_bus
        .take_events_for_test()
        .into_iter()
        .filter(|event| event.name == "appUpdateDownloadProgress")
        .collect::<Vec<_>>();
    assert_eq!(progress_events.len(), 3);
    assert_eq!(context.runtime.download_status().downloaded_bytes, 101);
    assert_eq!(context.runtime.download_status().percent, 100);
}

fn asset(name: &str, state: &str, url: &str) -> AppUpdateCatalogAsset {
    asset_with_size(name, state, url, None)
}

fn asset_with_size(name: &str, state: &str, url: &str, size: Option<i64>) -> AppUpdateCatalogAsset {
    AppUpdateCatalogAsset {
        state: Some(state.into()),
        name: Some(name.into()),
        browser_download_url: Some(url.into()),
        size,
    }
}

fn release(
    tag_name: &str,
    prerelease: bool,
    assets: Vec<AppUpdateCatalogAsset>,
) -> AppUpdateCatalogRelease {
    AppUpdateCatalogRelease {
        tag_name: Some(tag_name.into()),
        assets,
        html_url: Some("https://github.com/Map1en/VRCX-0/releases/tag/v1.2.3".into()),
        name: None,
        prerelease,
        published_at: Some("2026-07-16T12:00:00Z".into()),
        body: Some("Release notes.".into()),
    }
}

fn s3_catalog_release() -> AppUpdateCatalogRelease {
    release(
        "v2.15.0",
        false,
        vec![asset("latest_windows.json", "uploaded", S3_MANIFEST_URL)],
    )
}

fn github_catalog_release() -> AppUpdateCatalogRelease {
    release(
        "v2.15.0",
        false,
        vec![asset(
            "latest_windows.json",
            "uploaded",
            GITHUB_MANIFEST_URL,
        )],
    )
}

#[test]
fn parses_valid_release_versions() {
    let parsed = parse_release_version("v1.2.3").expect("valid version parses");
    assert_eq!(parsed.canonical_version, "1.2.3");
    assert_eq!(parsed.channel, AppUpdateChannel::Stable);

    let parsed = parse_release_version("2.0.0").expect("valid version parses");
    assert_eq!(parsed.canonical_version, "2.0.0");

    let parsed = parse_release_version("v2.1.0-beta.12").expect("valid beta parses");
    assert_eq!(parsed.channel, AppUpdateChannel::Beta);
    assert_eq!(parsed.canonical_version, "2.1.0-beta.12");
}

#[test]
fn rejects_invalid_release_versions() {
    assert!(parse_release_version("").is_none());
    assert!(parse_release_version("1.2").is_none());
    assert!(parse_release_version("1.2.3.4").is_none());
    assert!(parse_release_version("01.2.3").is_none());
    assert!(parse_release_version("1.02.3").is_none());
    assert!(parse_release_version("0.1.0").is_none());
    assert!(parse_release_version("1.2.3-beta.0").is_none());
    assert!(parse_release_version("1.2.3-beta.1000000").is_none());
    assert!(parse_release_version("1.2.3-alpha.1").is_none());
    assert!(parse_release_version("abc").is_none());
}

#[test]
fn compares_release_versions_numerically() {
    assert_eq!(compare_release_versions("1.2.3", "1.2.3"), Ordering::Equal);
    assert_eq!(
        compare_release_versions("1.10.0", "1.9.0"),
        Ordering::Greater
    );
    assert_eq!(compare_release_versions("1.2.3", "1.2.4"), Ordering::Less);
    assert_eq!(
        compare_release_versions("1.2.3-beta.10", "1.2.3-beta.2"),
        Ordering::Greater
    );
    assert_eq!(
        compare_release_versions("1.2.3", "1.2.3-beta.10"),
        Ordering::Greater
    );
    assert_eq!(compare_release_versions("bad", "1.0.0"), Ordering::Less);
    assert_eq!(compare_release_versions("1.0.0", "bad"), Ordering::Greater);
}

#[test]
fn detects_preview_build_labels_case_insensitively() {
    assert!(is_preview_build_label("preview"));
    assert!(is_preview_build_label("Preview"));
    assert!(is_preview_build_label("test"));
    assert!(!is_preview_build_label("stable"));
    assert!(!is_preview_build_label("devkit"));
    assert!(!is_preview_build_label(""));
}

#[test]
fn parses_preview_badge_timestamp_from_tokyo_local_time() {
    let timestamp_ms = parse_preview_badge_timestamp_ms("Preview 20260716-1230")
        .expect("valid preview badge parses");
    let expected = FixedOffset::east_opt(TOKYO_UTC_OFFSET_SECONDS)
        .unwrap()
        .from_local_datetime(
            &NaiveDate::from_ymd_opt(2026, 7, 16)
                .unwrap()
                .and_hms_opt(12, 30, 0)
                .unwrap(),
        )
        .single()
        .unwrap()
        .timestamp_millis();
    assert_eq!(timestamp_ms, expected);
}

#[test]
fn rejects_malformed_preview_badges() {
    assert!(parse_preview_badge_timestamp_ms("Preview20260716-1230").is_none());
    assert!(parse_preview_badge_timestamp_ms("Preview 2026071-1230").is_none());
    assert!(parse_preview_badge_timestamp_ms("Preview 20261316-1230").is_none());
    assert!(parse_preview_badge_timestamp_ms("Preview 20260732-1230").is_none());
    assert!(parse_preview_badge_timestamp_ms("Preview 20260716-2460").is_none());
    assert!(parse_preview_badge_timestamp_ms("Stable 20260716-1230").is_none());
    assert!(parse_preview_badge_timestamp_ms("").is_none());
}

#[test]
fn parse_preview_build_timestamp_requires_preview_label() {
    assert!(parse_preview_build_timestamp_ms("stable", "Preview 20260716-1230").is_none());
    assert!(parse_preview_build_timestamp_ms("preview", "Preview 20260716-1230").is_some());
}

#[test]
fn normalize_release_requires_matching_installer_asset_when_required() {
    let release = release(
        "v1.2.3",
        false,
        vec![asset(
            "latest_windows.json",
            "uploaded",
            "https://github.com/Map1en/VRCX-0/releases/download/v1.2.3/latest_windows.json",
        )],
    );

    let normalized = normalize_release(
        &release,
        Some("windows-x86_64-stable"),
        true,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("release with matching asset normalizes");
    assert_eq!(normalized.updater_type, AppUpdateDeliveryKind::Tauri);
    assert_eq!(normalized.target, "windows-x86_64-stable");
    assert!(!normalized.manifest_url.is_empty());

    assert!(normalize_release(
        &release,
        Some("macos-aarch64-stable"),
        true,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .is_none());
    let notify_only = normalize_release(
        &release,
        Some("macos-aarch64-stable"),
        false,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("notify-only normalize succeeds without a matching asset");
    assert_eq!(notify_only.updater_type, AppUpdateDeliveryKind::Manual);
    assert!(notify_only.manifest_url.is_empty());
}

#[test]
fn normalize_release_chooses_the_manifest_for_the_configured_source() {
    let release = release(
        "v2.37.2-dlc0",
        false,
        vec![asset(
            "latest_windows.json",
            "uploaded",
            "https://s3.freegg.top/vrcx/manifests/2.37.2/latest_windows.json",
        )],
    );

    let server = normalize_release(
        &release,
        Some(TEST_TARGET),
        true,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("server release normalizes");
    assert_eq!(server.source, AppUpdateSource::S3);
    assert_eq!(
        server.manifest_url,
        "https://s3.freegg.top/vrcx/manifests/2.37.2/latest_windows.json"
    );
    // 标签里的 -dlc0 后缀原样保留。
    assert_eq!(
        server.alternate_manifest_url,
        "https://github.com/Freegg-top/VRCX_DLC0/releases/download/v2.37.2-dlc0/latest_windows.json"
    );

    let github = normalize_release(
        &release,
        Some(TEST_TARGET),
        true,
        AppUpdateSource::S3,
        AppUpdateSource::Github,
    )
    .expect("github-preferred release normalizes");
    assert_eq!(github.source, AppUpdateSource::Github);
    assert_eq!(
        github.manifest_url,
        "https://github.com/Freegg-top/VRCX_DLC0/releases/download/v2.37.2-dlc0/latest_windows.json"
    );
    assert_eq!(
        github.alternate_manifest_url,
        "https://s3.freegg.top/vrcx/manifests/2.37.2/latest_windows.json"
    );
}

#[test]
fn a_github_catalog_entry_has_no_mirror_manifest() {
    let release = github_catalog_release();

    for preferred in [AppUpdateSource::S3, AppUpdateSource::Github] {
        let normalized = normalize_release(
            &release,
            Some(TEST_TARGET),
            true,
            AppUpdateSource::Github,
            preferred,
        )
        .expect("github catalog release normalizes");
        // 目录来自 GitHub 时没有镜像清单，只能用 GitHub 那份。
        assert_eq!(normalized.source, AppUpdateSource::Github);
        assert_eq!(normalized.manifest_url, GITHUB_MANIFEST_URL);
        assert!(normalized.alternate_manifest_url.is_empty());
    }
}

#[test]
fn normalize_release_rejects_unparseable_tag_names() {
    let release = release("not-a-version", false, Vec::new());
    assert!(normalize_release(
        &release,
        None,
        false,
        AppUpdateSource::S3,
        AppUpdateSource::S3
    )
    .is_none());
}

#[test]
fn normalize_release_requires_github_prerelease_state_to_match_the_channel() {
    assert!(normalize_release(
        &release("v1.2.3-beta.1", false, Vec::new()),
        None,
        false,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .is_none());
    assert!(normalize_release(
        &release("v1.2.3", true, Vec::new()),
        None,
        false,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .is_none());

    let beta = normalize_release(
        &release("v1.2.3-beta.1", true, Vec::new()),
        None,
        false,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("matching beta release normalizes");
    assert_eq!(beta.channel, AppUpdateChannel::Beta);
}

#[tokio::test]
async fn update_check_uses_the_server_catalog_and_its_manifest() {
    let mut context = app_update_test_context([]);
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = release_catalog_with_s3_release();

    let snapshot = context.runtime.check_now().await;

    assert!(snapshot.has_available_update, "{snapshot:?}");
    assert_eq!(snapshot.source, Some(AppUpdateSource::S3));
    let release = snapshot.release.expect("release snapshot");
    assert_eq!(release.source, AppUpdateSource::S3);
    assert_eq!(release.manifest_url, S3_MANIFEST_URL);
    assert_eq!(release.alternate_manifest_url, GITHUB_MANIFEST_URL);
    // 清单校验用的是生效的那份（服务器清单）。
    assert_eq!(
        context.port.check_requests.lock().unwrap()[0].manifest_url,
        S3_MANIFEST_URL
    );
    // 只检查：不自动下载、不自动安装。
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn update_check_falls_back_to_the_github_catalog_when_the_server_fails() {
    let mut context = app_update_test_context([]);
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = Arc::new(TestAppUpdateReleaseCatalog {
        s3_error: Mutex::new(Some("S3 release catalog request failed (503).".into())),
        github_releases: vec![github_catalog_release()],
        ..Default::default()
    });

    let snapshot = context.runtime.check_now().await;

    assert!(snapshot.has_available_update, "{snapshot:?}");
    assert_eq!(snapshot.source, Some(AppUpdateSource::Github));
    let release = snapshot.release.expect("release snapshot");
    assert_eq!(release.source, AppUpdateSource::Github);
    assert_eq!(release.manifest_url, GITHUB_MANIFEST_URL);
    assert!(release.alternate_manifest_url.is_empty());
}

#[tokio::test]
async fn update_check_falls_back_to_github_when_the_server_has_no_installable_release() {
    let mut context = app_update_test_context([]);
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = Arc::new(TestAppUpdateReleaseCatalog {
        // 服务器目录里只有 mac/linux 清单 → 这个平台拿不到可安装版本。
        releases: vec![release(
            "v2.15.0",
            false,
            vec![asset(
                "latest_linux_and_macos.json",
                "uploaded",
                "https://s3.freegg.top/vrcx/manifests/2.15.0/latest_linux_and_macos.json",
            )],
        )],
        github_releases: vec![github_catalog_release()],
        ..Default::default()
    });

    let snapshot = context.runtime.check_now().await;

    assert!(snapshot.has_available_update, "{snapshot:?}");
    let release = snapshot.release.expect("release snapshot");
    assert_eq!(release.source, AppUpdateSource::Github);
    assert_eq!(release.manifest_url, GITHUB_MANIFEST_URL);
}

#[tokio::test]
async fn the_configured_update_source_decides_which_manifest_is_downloaded() {
    let mut context = app_update_test_context_with_source([], AppUpdateSource::Github);
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = release_catalog_with_s3_release();

    let snapshot = context.runtime.check_now().await;
    let release = snapshot.release.expect("release snapshot");
    // 目录来自服务器，但用户选了 GitHub 源 → 用 GitHub 发行页的清单，镜像那份当备选。
    assert_eq!(release.source, AppUpdateSource::Github);
    assert_eq!(release.manifest_url, GITHUB_MANIFEST_URL);
    assert_eq!(release.alternate_manifest_url, S3_MANIFEST_URL);
    assert_eq!(
        context.port.check_requests.lock().unwrap()[0].manifest_url,
        GITHUB_MANIFEST_URL
    );

    context
        .runtime
        .start_download(&release.canonical_version)
        .await
        .expect("download uses the chosen manifest");
    assert_eq!(
        context.port.download_requests.lock().unwrap()[0].manifest_url,
        GITHUB_MANIFEST_URL
    );
}

#[tokio::test]
async fn switching_the_update_source_after_a_check_reuses_the_alternate_manifest() {
    for (initial, switched, expected_manifest_url) in [
        (
            AppUpdateSource::S3,
            AppUpdateSource::Github,
            GITHUB_MANIFEST_URL,
        ),
        (
            AppUpdateSource::Github,
            AppUpdateSource::S3,
            S3_MANIFEST_URL,
        ),
    ] {
        let mut context = app_update_test_context_with_source([], initial);
        let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
        inner.release_catalog = release_catalog_with_s3_release();

        let snapshot = context.runtime.check_now().await;
        let release = snapshot.release.expect("release snapshot");
        assert_eq!(release.source, initial);

        // 检查之后用户切源：下载应该改用另一条渠道的清单（快照里的备选地址）。
        context
            .config
            .set_string("updateSource", switched.as_str())
            .expect("switch the update source");
        context
            .runtime
            .start_download(TEST_UPDATE_VERSION)
            .await
            .expect("download after switching the source");

        assert_eq!(
            context.port.download_requests.lock().unwrap()[0].manifest_url,
            expected_manifest_url
        );
    }
}

#[tokio::test]
async fn update_check_uses_the_github_manifest_when_the_catalog_came_from_github() {
    let mut context = app_update_test_context([]);
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = Arc::new(TestAppUpdateReleaseCatalog {
        s3_error: Mutex::new(Some("S3 release catalog request failed (500).".into())),
        github_releases: vec![github_catalog_release()],
        ..Default::default()
    });

    let snapshot = context.runtime.check_now().await;
    let release = snapshot.release.expect("release snapshot");

    context
        .runtime
        .start_download(&release.canonical_version)
        .await
        .expect("download");
    assert_eq!(
        context.port.download_requests.lock().unwrap()[0].manifest_url,
        GITHUB_MANIFEST_URL
    );
}

#[tokio::test]
async fn start_download_downloads_without_installing_and_is_idempotent() {
    let context = app_update_test_context([]);

    let first = context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("download starts");
    assert_eq!(first.phase, AppUpdateDownloadPhase::Downloaded);
    assert_eq!(first.version.as_deref(), Some(TEST_UPDATE_VERSION));
    assert_eq!(first.percent, 100);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);

    let second = context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("repeat download is idempotent");
    assert_eq!(second.phase, AppUpdateDownloadPhase::Downloaded);
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 1);

    let metadata = context
        .runtime
        .install(TEST_UPDATE_VERSION)
        .await
        .expect("install after download");
    assert_eq!(metadata.version, TEST_UPDATE_VERSION);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 1);
}

#[tokio::test]
async fn start_download_is_idempotent_even_when_the_catalog_breaks() {
    let mut context = app_update_test_context([]);
    let catalog = Arc::new(TestAppUpdateReleaseCatalog {
        releases: vec![s3_catalog_release()],
        ..Default::default()
    });
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = catalog.clone();
    // 清掉检查缓存，逼第一次下载去解析目录。
    *context.runtime.inner.status.lock().unwrap() = AppUpdateStatusSnapshot::idle();

    let first = context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("first download");
    assert_eq!(first.phase, AppUpdateDownloadPhase::Downloaded);
    assert_eq!(catalog.s3_call_count(), 1);

    // 目录随后失效：重复点击不能再请求目录。
    catalog.set_s3_error("S3 release catalog request failed (503).");
    let second = context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("repeat download is idempotent without the catalog");
    assert_eq!(second.phase, AppUpdateDownloadPhase::Downloaded);
    assert_eq!(second.version.as_deref(), Some(TEST_UPDATE_VERSION));
    assert_eq!(catalog.s3_call_count(), 1);
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 1);
}

#[tokio::test]
async fn start_download_waits_for_the_running_download_without_the_catalog() {
    let mut context = app_update_test_context([]);
    let catalog = Arc::new(TestAppUpdateReleaseCatalog::default());
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = catalog.clone();
    // 目录不可用、检查缓存为空：只要本地正在下同一版本，就不该碰目录。
    *context.runtime.inner.status.lock().unwrap() = AppUpdateStatusSnapshot::idle();
    catalog.set_s3_error("S3 release catalog request failed (503).");
    context.runtime.with_download_state(|state| {
        state.phase = AppUpdateDownloadPhase::Downloading;
        state.version = Some(TEST_UPDATE_VERSION.into());
    });

    let download = context.runtime.start_download(TEST_UPDATE_VERSION);
    tokio::pin!(download);
    assert!(futures_util::poll!(download.as_mut()).is_pending());

    context.runtime.with_download_state(|state| {
        state.phase = AppUpdateDownloadPhase::Downloaded;
        state.percent = 100;
        state.pending = Some(PendingDownload {
            version: TEST_UPDATE_VERSION.into(),
            metadata: test_updater_metadata(),
            handle: UpdaterInstallHandle(Box::new(())),
        });
    });
    context.runtime.inner.download_notify.notify_waiters();

    let status = download
        .await
        .expect("download completes without resolving the catalog");
    assert_eq!(status.phase, AppUpdateDownloadPhase::Downloaded);
    assert_eq!(catalog.s3_call_count(), 0);
    assert_eq!(catalog.github_call_count(), 0);
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn start_download_resolves_a_same_channel_version_from_the_catalog() {
    let mut context = app_update_test_context([]);
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = Arc::new(TestAppUpdateReleaseCatalog {
        releases: vec![release(
            "v2.15.1",
            false,
            vec![asset("latest_windows.json", "uploaded", S3_MANIFEST_URL)],
        )],
        ..Default::default()
    });
    *context.runtime.inner.status.lock().unwrap() = AppUpdateStatusSnapshot::idle();

    let status = context
        .runtime
        .start_download("2.15.1")
        .await
        .expect("same-channel download resolves the release from the catalog");

    assert_eq!(status.phase, AppUpdateDownloadPhase::Downloaded);
    let requests = context.port.download_requests.lock().unwrap();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].expected_version, "2.15.1");
    assert!(!requests[0].allow_downgrades);
}

#[tokio::test]
async fn start_download_rejects_versions_that_are_not_installable() {
    let context = app_update_test_context([]);

    assert!(context
        .runtime
        .start_download("2.16.0-beta.1")
        .await
        .is_err());
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn a_download_failure_names_the_source_that_failed() {
    let context = app_update_test_context_full([], false, AppUpdateSource::S3, true);

    let error = context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect_err("download fails");
    let message = error.to_string();
    assert!(message.contains("s3"), "{message}");
    assert!(message.contains("network unreachable"), "{message}");

    let status = context.runtime.download_status();
    assert_eq!(status.phase, AppUpdateDownloadPhase::Error);
    let status_error = status.error.unwrap_or_default();
    assert!(status_error.contains("s3"), "{status_error}");
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);
}

#[test]
fn download_failure_messages_name_the_source() {
    let error = Error::Custom("network unreachable".into());
    assert_eq!(
        super::download_failure_message(AppUpdateSource::S3, &error),
        "update download from s3 failed: network unreachable"
    );
    assert_eq!(
        super::download_failure_message(AppUpdateSource::Github, &error),
        "update download from github failed: network unreachable"
    );
}

#[tokio::test]
async fn install_surfaces_a_failed_download_of_the_same_version() {
    let context = app_update_test_context_full([], false, AppUpdateSource::Github, true);

    let download_error = context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect_err("download fails");
    assert!(
        download_error.to_string().contains("github"),
        "{download_error}"
    );

    let install_error = context
        .runtime
        .install(TEST_UPDATE_VERSION)
        .await
        .expect_err("install reports the failed download instead of a generic error");
    assert!(
        install_error.to_string().contains("github"),
        "{install_error}"
    );
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn install_requires_a_completed_download() {
    let context = app_update_test_context([]);

    let error = context
        .runtime
        .install(TEST_UPDATE_VERSION)
        .await
        .expect_err("install must not download implicitly");
    assert!(
        matches!(&error, Error::Custom(message) if message == "update-not-downloaded"),
        "{error:?}"
    );
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn install_does_not_resolve_a_version_before_it_is_downloaded() {
    let mut context = app_update_test_context([]);
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = Arc::new(TestAppUpdateReleaseCatalog {
        releases: vec![release(
            "v2.15.1",
            false,
            vec![asset("latest_windows.json", "uploaded", S3_MANIFEST_URL)],
        )],
        ..Default::default()
    });
    *context.runtime.inner.status.lock().unwrap() = AppUpdateStatusSnapshot::idle();

    assert!(context.runtime.install("2.15.1").await.is_err());
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn install_waits_for_a_running_download_of_the_same_version() {
    let context = app_update_test_context([]);
    context.runtime.with_download_state(|state| {
        state.phase = AppUpdateDownloadPhase::Downloading;
        state.version = Some(TEST_UPDATE_VERSION.into());
    });
    let install = context.runtime.install(TEST_UPDATE_VERSION);
    tokio::pin!(install);
    assert!(futures_util::poll!(install.as_mut()).is_pending());
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);

    context.runtime.with_download_state(|state| {
        state.phase = AppUpdateDownloadPhase::Downloaded;
        state.percent = 100;
        state.pending = Some(PendingDownload {
            version: TEST_UPDATE_VERSION.into(),
            metadata: test_updater_metadata(),
            handle: UpdaterInstallHandle(Box::new(())),
        });
    });
    context.runtime.inner.download_notify.notify_waiters();

    let metadata = install
        .await
        .expect("install resumes once the same version finishes downloading");
    assert_eq!(metadata.version, TEST_UPDATE_VERSION);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 1);
}

#[tokio::test]
async fn install_does_not_wait_for_a_different_versions_download() {
    let context = app_update_test_context([]);
    context.runtime.with_download_state(|state| {
        state.phase = AppUpdateDownloadPhase::Downloading;
        state.version = Some("2.16.0-beta.1".into());
    });

    let error = context
        .runtime
        .install(TEST_UPDATE_VERSION)
        .await
        .expect_err("another version's download does not satisfy install");
    assert!(
        matches!(&error, Error::Custom(message) if message == "update-not-downloaded"),
        "{error:?}"
    );
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn update_checks_never_download_or_install_automatically() {
    let mut context = app_update_test_context([]);
    let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
    inner.release_catalog = release_catalog_with_s3_release();

    let manual = context.runtime.check_now().await;
    assert!(manual.has_available_update);
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);

    let cycle = context.runtime.run_check_cycle().await;
    assert!(cycle.has_available_update);
    // 周期检查（含启动后的第一次）也只检查，不下载、不安装。
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn install_switches_channels_using_the_verified_target_release() {
    for (current, target) in [
        ("2.14.0", "2.16.0-beta.1"),
        ("2.16.0-beta.1", "2.15.0"),
        ("2.17.0", "2.16.0-beta.1"),
    ] {
        let mut context = app_update_test_context([]);
        let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
        inner.build.app_version = current.into();
        inner.channel = super::release_channel_for_version(current).unwrap();
        inner.release_catalog = Arc::new(TestAppUpdateReleaseCatalog {
            releases: vec![release(
                &format!("v{target}"),
                target.contains("beta"),
                vec![asset(
                    "latest_windows.json",
                    "uploaded",
                    "https://example.test/latest_windows.json",
                )],
            )],
            ..Default::default()
        });
        let before = context.runtime.snapshot();

        context
            .runtime
            .start_download(target)
            .await
            .expect("channel switch download");
        let metadata = context
            .runtime
            .install(target)
            .await
            .expect("channel switch installs");

        assert_eq!(metadata.version, target);
        assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 1);
        let requests = context.port.download_requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].expected_version, target);
        assert!(requests[0].allow_downgrades);
        assert_eq!(
            requests[0].manifest_url,
            "https://example.test/latest_windows.json"
        );
        assert_eq!(
            context
                .runtime
                .snapshot()
                .release
                .map(|release| release.canonical_version),
            before.release.map(|release| release.canonical_version)
        );
    }
}

#[tokio::test]
async fn channel_release_selection_uses_the_platform_installation_policy() {
    for target in [Some("windows-x86_64-stable"), None] {
        let mut context = app_update_test_context([]);
        let inner = Arc::get_mut(&mut context.runtime.inner).unwrap();
        inner.target_resolver = Arc::new(move || target.map(str::to_string));
        inner.release_catalog = Arc::new(TestAppUpdateReleaseCatalog {
            releases: vec![
                release(
                    "v2.16.0-beta.3",
                    true,
                    vec![asset(
                        "latest_linux_and_macos.json",
                        "uploaded",
                        "https://example.test/linux.json",
                    )],
                ),
                release(
                    "v2.16.0-beta.2",
                    true,
                    vec![asset(
                        "latest_windows.json",
                        "uploading",
                        "https://example.test/pending.json",
                    )],
                ),
                release(
                    "v2.16.0-beta.1",
                    true,
                    vec![asset(
                        "latest_windows.json",
                        "uploaded",
                        "https://example.test/windows.json",
                    )],
                ),
            ],
            ..Default::default()
        });

        let release = context
            .runtime
            .latest_release_for_channel(AppUpdateChannel::Beta)
            .await
            .unwrap()
            .expect("channel has a release");
        if target.is_some() {
            assert_eq!(release.canonical_version, "2.16.0-beta.1");
            assert_eq!(release.updater_type, AppUpdateDeliveryKind::Tauri);
            context
                .runtime
                .start_download(&release.canonical_version)
                .await
                .expect("download the installable release");
            let installed = context
                .runtime
                .install(&release.canonical_version)
                .await
                .expect("older installable release can be installed");
            assert_eq!(installed.version, "2.16.0-beta.1");
        } else {
            assert_eq!(release.canonical_version, "2.16.0-beta.3");
            assert_eq!(release.updater_type, AppUpdateDeliveryKind::Manual);
        }
    }
}

#[tokio::test]
async fn install_rejects_a_cross_channel_version_missing_from_the_catalog() {
    let context = app_update_test_context([]);
    assert!(context.runtime.install("2.16.0-beta.1").await.is_err());
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn install_redownloads_once_after_an_invalid_artifact_without_flashing_error() {
    let context =
        app_update_test_context([InstallOutcome::ArtifactInvalid, InstallOutcome::Success]);
    context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("download first");

    let metadata = context
        .runtime
        .install(TEST_UPDATE_VERSION)
        .await
        .expect("second artifact installs");

    assert_eq!(metadata.version, TEST_UPDATE_VERSION);
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 2);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 2);
    assert_eq!(error_progress_event_count(&context.event_bus), 0);
}

#[tokio::test]
async fn install_reports_an_error_when_the_retried_artifact_is_still_invalid() {
    let context = app_update_test_context([
        InstallOutcome::ArtifactInvalid,
        InstallOutcome::ArtifactInvalid,
    ]);
    context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("download first");

    assert!(matches!(
        context.runtime.install(TEST_UPDATE_VERSION).await,
        Err(Error::UpdateArtifactInvalid(_))
    ));
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 2);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 2);
    assert_eq!(error_progress_event_count(&context.event_bus), 1);
}

#[tokio::test]
async fn install_does_not_redownload_after_an_installer_error() {
    let context = app_update_test_context([InstallOutcome::OtherError]);
    context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("download first");

    assert!(matches!(
        context.runtime.install(TEST_UPDATE_VERSION).await,
        Err(Error::Custom(message)) if message == "installer failed"
    ));
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 1);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 1);
    assert_eq!(error_progress_event_count(&context.event_bus), 1);
}

#[tokio::test]
async fn download_does_not_replace_an_installing_flight() {
    let context = app_update_test_context([]);
    context.runtime.with_download_state(|state| {
        *state = DownloadState {
            phase: AppUpdateDownloadPhase::Installing,
            version: Some(TEST_UPDATE_VERSION.into()),
            started_at: Some("2026-07-18T00:00:00.000Z".into()),
            downloaded_bytes: 10,
            total_bytes: 10,
            percent: 100,
            error: None,
            pending: None,
            cancel: None,
            last_progress_emitted_at: None,
        };
    });

    let status = context
        .runtime
        .ensure_downloaded(&update_release_snapshot())
        .await
        .expect("installing snapshot is returned");

    assert_eq!(status.phase, AppUpdateDownloadPhase::Installing);
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
}

#[tokio::test]
async fn download_does_not_start_for_another_versions_flight() {
    let context = app_update_test_context([]);
    context.runtime.with_download_state(|state| {
        state.phase = AppUpdateDownloadPhase::Downloading;
        state.version = Some("2.16.0-beta.1".into());
    });

    let status = context
        .runtime
        .ensure_downloaded(&update_release_snapshot())
        .await
        .expect("current download status is returned");

    // 不排队、不隐式开始第二个下载。
    assert_eq!(status.phase, AppUpdateDownloadPhase::Downloading);
    assert_eq!(status.version.as_deref(), Some("2.16.0-beta.1"));
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
}

#[test]
fn parses_our_dlc0_release_tags_as_stable_releases() {
    let parsed = parse_release_version("v2.37.2-dlc0").expect("our release tag parses");
    assert_eq!(parsed.channel, AppUpdateChannel::Stable);
    assert_eq!(parsed.canonical_version, "2.37.2");

    // 上游的 beta 仍然按 beta 认，其他预发布后缀仍然不认。
    assert_eq!(
        parse_release_version("v2.37.0-beta.1").map(|parsed| parsed.channel),
        Some(AppUpdateChannel::Beta)
    );
    assert!(parse_release_version("v2.37.2-rc.1").is_none());
}

// ---- 取消下载 ---------------------------------------------------------------

const TEST_INSTALLER_NAME: &str = "VRCX_DLC0_2.15.0_x64-setup.exe";
const TEST_INSTALLER_SIZE: i64 = 96_206_848;

#[tokio::test]
async fn cancelling_a_running_download_aborts_it_and_resets_to_idle() {
    let context = app_update_test_context_with_blocking_download(false);
    let runtime = context.runtime.clone();
    let download = tokio::spawn(async move { runtime.start_download(TEST_UPDATE_VERSION).await });

    context.port.wait_for_download_start().await;
    assert_eq!(
        context.runtime.download_status().phase,
        AppUpdateDownloadPhase::Downloading
    );

    let cancelled = context.runtime.cancel_download();

    // 复位成 idle —— 不是 error，也不留错误信息/版本。
    assert_eq!(cancelled.phase, AppUpdateDownloadPhase::Idle);
    assert!(cancelled.error.is_none(), "{cancelled:?}");
    assert!(cancelled.version.is_none(), "{cancelled:?}");

    let status = download
        .await
        .expect("the cancelled download task finishes")
        .expect("cancelling does not surface as a download error");
    assert_eq!(status.phase, AppUpdateDownloadPhase::Idle);
    assert!(status.error.is_none());
    // 真的丢了端口里的下载 future —— HTTP 请求随之被中止。
    assert!(
        context.port.download_future_dropped(),
        "cancel must drop the port download future to abort the request"
    );
    // 不发失败事件。
    assert_eq!(error_progress_event_count(&context.event_bus), 0);
    // 没有留下可安装的产物。
    assert!(matches!(
        context.runtime.install(TEST_UPDATE_VERSION).await,
        Err(Error::Custom(message)) if message == "update-not-downloaded"
    ));
}

#[test]
fn cancelling_without_a_running_download_is_a_noop() {
    let context = app_update_test_context([]);

    let before = context.runtime.download_status();
    let after = context.runtime.cancel_download();

    assert_eq!(after.phase, AppUpdateDownloadPhase::Idle);
    assert_eq!(after.phase, before.phase);
    assert!(after.error.is_none());
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 0);
    assert!(context.event_bus.take_events_for_test().is_empty());
}

#[tokio::test]
async fn cancelling_keeps_an_already_downloaded_artifact() {
    let context = app_update_test_context([]);
    context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("download first");

    let snapshot = context.runtime.cancel_download();
    assert_eq!(snapshot.phase, AppUpdateDownloadPhase::Downloaded);
    assert!(snapshot.error.is_none());

    let metadata = context
        .runtime
        .install(TEST_UPDATE_VERSION)
        .await
        .expect("a completed download still installs after a cancel no-op");
    assert_eq!(metadata.version, TEST_UPDATE_VERSION);
    assert_eq!(context.port.install_count.load(AtomicOrdering::Relaxed), 1);
}

#[tokio::test]
async fn a_cancelled_download_can_be_started_again() {
    let context = app_update_test_context_with_blocking_download(true);
    let runtime = context.runtime.clone();
    let first = tokio::spawn(async move { runtime.start_download(TEST_UPDATE_VERSION).await });
    context.port.wait_for_download_start().await;
    context.runtime.cancel_download();
    let first_status = first
        .await
        .expect("first download task finishes")
        .expect("cancelling is not an error");
    assert_eq!(first_status.phase, AppUpdateDownloadPhase::Idle);

    let restarted = context
        .runtime
        .start_download(TEST_UPDATE_VERSION)
        .await
        .expect("the same version can be downloaded again after a cancel");
    assert_eq!(restarted.phase, AppUpdateDownloadPhase::Downloaded);
    assert_eq!(restarted.version.as_deref(), Some(TEST_UPDATE_VERSION));
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 2);

    let metadata = context
        .runtime
        .install(TEST_UPDATE_VERSION)
        .await
        .expect("the restarted download installs");
    assert_eq!(metadata.version, TEST_UPDATE_VERSION);
}

#[tokio::test]
async fn cancelling_does_not_restart_a_download_for_waiting_callers() {
    let context = app_update_test_context_with_blocking_download(true);
    let runtime = context.runtime.clone();
    let owner = tokio::spawn(async move { runtime.start_download(TEST_UPDATE_VERSION).await });
    context.port.wait_for_download_start().await;

    let runtime = context.runtime.clone();
    let waiter = tokio::spawn(async move { runtime.start_download(TEST_UPDATE_VERSION).await });
    // 让等待方进入「等同一个版本下载结束」的分支。
    tokio::task::yield_now().await;
    tokio::task::yield_now().await;

    context.runtime.cancel_download();

    let owner_status = owner
        .await
        .expect("owner finishes")
        .expect("cancelling is not an error");
    let waiter_status = waiter
        .await
        .expect("waiter finishes")
        .expect("cancelling is not an error");
    assert_eq!(owner_status.phase, AppUpdateDownloadPhase::Idle);
    assert_eq!(waiter_status.phase, AppUpdateDownloadPhase::Idle);
    // 取消没有把下载重新拉起来。
    assert_eq!(context.port.download_count.load(AtomicOrdering::Relaxed), 1);
}

// ---- 安装包大小 -------------------------------------------------------------

#[test]
fn normalize_release_reads_the_installer_size_from_the_server_catalog() {
    let release = release(
        "v2.15.0",
        false,
        vec![
            asset_with_size(
                TEST_INSTALLER_NAME,
                "uploaded",
                "https://s3.freegg.top/vrcx/VRCX_DLC0_2.15.0_x64-setup.exe",
                Some(TEST_INSTALLER_SIZE),
            ),
            asset("latest_windows.json", "uploaded", S3_MANIFEST_URL),
        ],
    );

    let normalized = normalize_release(
        &release,
        Some(TEST_TARGET),
        true,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("server release normalizes");

    // 安装包 = 目录里不是清单的那个资产。
    assert_eq!(normalized.installer_size_bytes, Some(TEST_INSTALLER_SIZE));
}

#[test]
fn normalize_release_reads_the_installer_size_from_the_github_catalog() {
    let release = release(
        "v2.15.0",
        false,
        vec![
            asset("latest_windows.json", "uploaded", GITHUB_MANIFEST_URL),
            asset_with_size(
                TEST_INSTALLER_NAME,
                "uploaded",
                "https://github.com/Freegg-top/VRCX_DLC0/releases/download/v2.15.0/VRCX_DLC0_2.15.0_x64-setup.exe",
                Some(4_096),
            ),
        ],
    );

    let normalized = normalize_release(
        &release,
        Some(TEST_TARGET),
        true,
        AppUpdateSource::Github,
        AppUpdateSource::Github,
    )
    .expect("github catalog release normalizes");

    assert_eq!(normalized.installer_size_bytes, Some(4_096));
}

#[test]
fn normalize_release_leaves_the_installer_size_empty_without_one() {
    // 目录里只有清单条目：拿不到安装包大小。
    let manifest_only = release(
        "v2.15.0",
        false,
        vec![asset("latest_windows.json", "uploaded", S3_MANIFEST_URL)],
    );
    let normalized = normalize_release(
        &manifest_only,
        Some(TEST_TARGET),
        true,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("manifest-only release normalizes");
    assert_eq!(normalized.installer_size_bytes, None);

    // 安装包条目没带 size。
    let installer_without_size = release(
        "v2.15.0",
        false,
        vec![
            asset(
                TEST_INSTALLER_NAME,
                "uploaded",
                "https://s3.freegg.top/vrcx/VRCX_DLC0_2.15.0_x64-setup.exe",
            ),
            asset("latest_windows.json", "uploaded", S3_MANIFEST_URL),
        ],
    );
    let normalized = normalize_release(
        &installer_without_size,
        Some(TEST_TARGET),
        true,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("release without a size normalizes");
    assert_eq!(normalized.installer_size_bytes, None);

    // size 是 0（不可信的值）：也当成拿不到。
    let zero_size = release(
        "v2.15.0",
        false,
        vec![
            asset_with_size(
                TEST_INSTALLER_NAME,
                "uploaded",
                "https://s3.freegg.top/vrcx/VRCX_DLC0_2.15.0_x64-setup.exe",
                Some(0),
            ),
            asset("latest_windows.json", "uploaded", S3_MANIFEST_URL),
        ],
    );
    let normalized = normalize_release(
        &zero_size,
        Some(TEST_TARGET),
        true,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("zero-size release normalizes");
    assert_eq!(normalized.installer_size_bytes, None);
}

#[test]
fn normalize_release_has_no_installer_size_for_unsupported_targets() {
    let release = release(
        "v2.15.0",
        false,
        vec![
            asset_with_size(
                TEST_INSTALLER_NAME,
                "uploaded",
                "https://s3.freegg.top/vrcx/VRCX_DLC0_2.15.0_x64-setup.exe",
                Some(TEST_INSTALLER_SIZE),
            ),
            asset("latest_windows.json", "uploaded", S3_MANIFEST_URL),
        ],
    );

    let manual = normalize_release(
        &release,
        Some("android-arm64-unstable"),
        false,
        AppUpdateSource::S3,
        AppUpdateSource::S3,
    )
    .expect("notify-only normalize succeeds without a matching asset");

    assert_eq!(manual.updater_type, AppUpdateDeliveryKind::Manual);
    assert_eq!(manual.installer_size_bytes, None);
}

#[test]
fn the_release_snapshot_exposes_the_installer_size_in_camel_case() {
    let mut snapshot = update_release_snapshot();
    snapshot.installer_size_bytes = Some(1_234);

    let value = serde_json::to_value(&snapshot).expect("release snapshot serializes");
    assert_eq!(value["installerSizeBytes"], serde_json::json!(1_234));

    snapshot.installer_size_bytes = None;
    let value = serde_json::to_value(&snapshot).expect("release snapshot serializes");
    assert_eq!(value["installerSizeBytes"], serde_json::Value::Null);
}
