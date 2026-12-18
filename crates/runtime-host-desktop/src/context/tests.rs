use std::path::PathBuf;
use std::sync::Arc;

use vrcx_0_application_core::{ImageCache, WebClient};
use vrcx_0_application_game::{EmptyEventPayload, NowPlayingPayload};
use vrcx_0_composition::RuntimeHostDesktopAssemblyDeps;
use vrcx_0_persistence::{storage::StorageService, DatabaseService};

use super::*;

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
            "vrcx-0-runtime-host-desktop-{name}-{}-{nonce}",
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

fn test_services(
    name: &str,
) -> (
    TestDir,
    RuntimeHostDesktopAssemblyDeps,
    DesktopRuntimeServices,
) {
    let dir = TestDir::new(name);
    let db = Arc::new(DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap());
    let storage = Arc::new(StorageService::new(&dir.path.join("storage.json")).unwrap());
    let web = Arc::new(WebClient::new(
        vrcx_0_outbound_adapters::LocalWebClientAdapter::new(
            &storage,
            Arc::clone(&db),
            "wss://pipeline.vrchat.cloud".to_string(),
            env!("CARGO_PKG_VERSION"),
        )
        .unwrap(),
    ));
    let image_cache = Arc::new(ImageCache::new(Arc::new(
        vrcx_0_outbound_adapters::LocalImageCacheAdapter::new(
            dir.path.join("ImageCache"),
            Arc::clone(&web),
        )
        .unwrap(),
    )));
    let context = RuntimeHostDesktopAssemblyDeps::new(db, storage, web, image_cache);
    let services =
        DesktopRuntimeServices::new(crate::state::build_desktop_runtime_services_deps(&context))
            .unwrap();
    (dir, context, services)
}

#[test]
fn desktop_assembly_exposes_the_isolated_add_account_channel() {
    let (_dir, context, _services) = test_services("add-account-channel");

    // 添加账号必须跑在隔离客户端上；传输实现不可用时这里会退化为 false。
    assert!(context.add_account_channel_available());
}

#[test]
fn game_log_side_effect_observer_merges_and_resets_now_playing() {
    let (_dir, _context, services) = test_services("now-playing-observer");
    let event = GameLogSideEffectEvent::NowPlaying(Box::new(NowPlayingPayload {
        name: Some("Test Track".into()),
        position: Some(42),
        started_at: Some("start".into()),
        updated_at: "update".into(),
        ..Default::default()
    }));

    services.on_game_log_side_effect(&event);

    assert_eq!(services.now_playing().name, "Test Track");
    assert_eq!(services.now_playing().position, 42);
    assert_eq!(services.now_playing().url, "");

    services.on_game_log_side_effect(&GameLogSideEffectEvent::NowPlayingReset(
        EmptyEventPayload::default(),
    ));

    assert_eq!(
        services.now_playing().as_ref(),
        &NowPlayingSnapshot::default()
    );
}

#[test]
fn friend_roster_change_detection_flags_first_seen_and_membership_changes() {
    let mut known: HashMap<String, HashSet<String>> = HashMap::new();
    let baseline: HashSet<String> = ["usr_f1", "usr_f2"]
        .into_iter()
        .map(str::to_string)
        .collect();
    // 首次看到该账号（含登录后的首个名册）也触发清空：多清一次无代价，
    // 避免空初始名单之后第一次新增被当成「首次基线」漏掉。
    assert!(record_friend_roster_and_detect_change(
        &mut known, "usr_self", &baseline
    ));
    // 集合不变（仅在场 / 档案变化的好友投影）不触发
    assert!(!record_friend_roster_and_detect_change(
        &mut known, "usr_self", &baseline
    ));

    let added: HashSet<String> = ["usr_f1", "usr_f2", "usr_f3"]
        .into_iter()
        .map(str::to_string)
        .collect();
    assert!(record_friend_roster_and_detect_change(
        &mut known, "usr_self", &added
    ));
    assert!(!record_friend_roster_and_detect_change(
        &mut known, "usr_self", &added
    ));

    let removed: HashSet<String> = ["usr_f1", "usr_f3"]
        .into_iter()
        .map(str::to_string)
        .collect();
    assert!(record_friend_roster_and_detect_change(
        &mut known, "usr_self", &removed
    ));

    // 空初始名单：首次空集合建立记录，之后第一次出现非空集合必须判定为变化
    let empty: HashSet<String> = HashSet::new();
    assert!(record_friend_roster_and_detect_change(
        &mut known,
        "usr_empty",
        &empty
    ));
    assert!(!record_friend_roster_and_detect_change(
        &mut known,
        "usr_empty",
        &empty
    ));
    let first_friend: HashSet<String> = ["usr_f1"].into_iter().map(str::to_string).collect();
    assert!(record_friend_roster_and_detect_change(
        &mut known,
        "usr_empty",
        &first_friend
    ));

    // 不同账号的基线相互独立
    let other: HashSet<String> = ["usr_x"].into_iter().map(str::to_string).collect();
    assert!(record_friend_roster_and_detect_change(
        &mut known,
        "usr_other",
        &other
    ));
    assert!(!record_friend_roster_and_detect_change(
        &mut known,
        "usr_other",
        &other
    ));
}
