use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::{Barrier, Notify, Semaphore};
use vrcx_0_application_core::{ConfigStore, Error, MemoryConfigStore, Result};

use super::*;
use crate::accounts::secondary_realtime::ACCOUNT_REALTIME_CONFIG_KEY_PREFIX;

const SAVED_CREDENTIALS_KEY: &str = "savedCredentials";

fn seed_account(config: &MemoryConfigStore, user_id: &str, cookies: &str) {
    let mut entries = config
        .get_raw(SAVED_CREDENTIALS_KEY)
        .expect("read saved credentials")
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default();
    entries.insert(
        user_id.to_string(),
        json!({
            "user": { "id": user_id, "displayName": user_id },
            "loginParams": {
                "username": user_id,
                "endpoint": "",
                "websocket": ""
            },
            "cookies": cookies
        }),
    );
    config
        .set_string(
            SAVED_CREDENTIALS_KEY,
            &serde_json::to_string(&entries).expect("serialize saved credentials"),
        )
        .expect("seed saved credentials");
}

#[derive(Clone)]
enum Scripted {
    Ok(WarmSyncFetchResult),
    Err(String),
}

type FetchRecord = (String, WarmSyncFetchKind, i32);
type FriendWriteRecord = (String, Vec<WarmSyncFriendUpsert>, Vec<String>);

#[derive(Default)]
struct FakeBackend {
    /// 以 `(user_id, kind)` 为键的脚本化响应队列。
    responses: Mutex<HashMap<(String, WarmSyncFetchKind), VecDeque<Scripted>>>,
    records: Mutex<Vec<FetchRecord>>,
    open_calls: Mutex<Vec<String>>,
    account_busy: Mutex<HashSet<String>>,
    same_account_overlaps: AtomicUsize,
    active_requests: AtomicUsize,
    max_active_requests: AtomicUsize,
    first_fetches: Mutex<HashSet<String>>,
    barrier: Option<Arc<Barrier>>,
    started: Option<Arc<Notify>>,
    release: Option<Arc<Semaphore>>,
}

impl FakeBackend {
    fn script(&self, user_id: &str, kind: WarmSyncFetchKind, status: i32, body: &str) {
        self.scripted(
            user_id,
            kind,
            Scripted::Ok(WarmSyncFetchResult {
                status,
                body: body.to_string(),
                retry_after_seconds: None,
            }),
        );
    }

    fn script_transport_error(&self, user_id: &str, kind: WarmSyncFetchKind, error: &str) {
        self.scripted(user_id, kind, Scripted::Err(error.to_string()));
    }

    fn script_rate_limited(
        &self,
        user_id: &str,
        kind: WarmSyncFetchKind,
        retry_after_seconds: u64,
    ) {
        self.scripted(
            user_id,
            kind,
            Scripted::Ok(WarmSyncFetchResult {
                status: 429,
                body: "{}".into(),
                retry_after_seconds: Some(retry_after_seconds),
            }),
        );
    }

    fn scripted(&self, user_id: &str, kind: WarmSyncFetchKind, response: Scripted) {
        self.responses
            .lock()
            .expect("script lock")
            .entry((user_id.to_string(), kind))
            .or_default()
            .push_back(response);
    }

    fn next_response(&self, user_id: &str, kind: WarmSyncFetchKind) -> Scripted {
        self.responses
            .lock()
            .expect("script lock")
            .get_mut(&(user_id.to_string(), kind))
            .and_then(VecDeque::pop_front)
            .unwrap_or_else(|| {
                Scripted::Ok(WarmSyncFetchResult {
                    status: 200,
                    body: "[]".into(),
                    retry_after_seconds: None,
                })
            })
    }

    fn is_first_fetch(&self, user_id: &str) -> bool {
        self.first_fetches
            .lock()
            .expect("first fetch lock")
            .insert(user_id.to_string())
    }

    fn fetch_count(&self) -> usize {
        self.records.lock().expect("records lock").len()
    }
}

struct FakeRemote {
    backend: Arc<FakeBackend>,
}

struct FakeSession {
    backend: Arc<FakeBackend>,
    user_id: String,
}

impl WarmSyncRemote for FakeRemote {
    fn open_session(&self, account: &WarmSyncAccount) -> Result<Arc<dyn WarmSyncSession>> {
        self.backend
            .open_calls
            .lock()
            .expect("open calls lock")
            .push(account.user_id.clone());
        Ok(Arc::new(FakeSession {
            backend: Arc::clone(&self.backend),
            user_id: account.user_id.clone(),
        }))
    }
}

impl WarmSyncSession for FakeSession {
    fn fetch<'a>(&'a self, fetch: WarmSyncFetch) -> WarmSyncSessionFuture<'a> {
        Box::pin(async move {
            let backend = &self.backend;
            {
                let mut busy = backend.account_busy.lock().expect("busy lock");
                if !busy.insert(self.user_id.clone()) {
                    backend.same_account_overlaps.fetch_add(1, Ordering::SeqCst);
                }
            }
            let active = backend.active_requests.fetch_add(1, Ordering::SeqCst) + 1;
            backend
                .max_active_requests
                .fetch_max(active, Ordering::SeqCst);
            backend.records.lock().expect("records lock").push((
                self.user_id.clone(),
                fetch.kind,
                fetch.offset,
            ));
            let response = backend.next_response(&self.user_id, fetch.kind);
            if backend.is_first_fetch(&self.user_id) {
                if let Some(barrier) = &backend.barrier {
                    barrier.wait().await;
                }
                if let Some(started) = &backend.started {
                    started.notify_one();
                }
                if let Some(release) = &backend.release {
                    let _permit = release.acquire().await;
                }
            }
            tokio::task::yield_now().await;
            backend.active_requests.fetch_sub(1, Ordering::SeqCst);
            backend
                .account_busy
                .lock()
                .expect("busy lock")
                .remove(&self.user_id);
            match response {
                Scripted::Ok(result) => Ok(result),
                Scripted::Err(error) => Err(Error::Custom(error)),
            }
        })
    }
}

#[derive(Default)]
struct FakeStore {
    rosters: Mutex<HashMap<String, Vec<WarmSyncFriendRow>>>,
    friend_writes: Mutex<Vec<FriendWriteRecord>>,
    notification_writes: Mutex<Vec<String>>,
    moderation_writes: Mutex<Vec<(String, usize)>>,
    favorite_writes: Mutex<Vec<(String, usize, usize)>>,
}

impl WarmSyncStore for FakeStore {
    fn friend_roster(&self, owner_user_id: &str) -> Result<Vec<WarmSyncFriendRow>> {
        Ok(self
            .rosters
            .lock()
            .expect("rosters lock")
            .get(owner_user_id)
            .cloned()
            .unwrap_or_default())
    }

    fn write_friend_roster(
        &self,
        owner_user_id: &str,
        upserts: &[WarmSyncFriendUpsert],
        deletes: &[String],
    ) -> Result<()> {
        self.friend_writes
            .lock()
            .expect("friend writes lock")
            .push((
                owner_user_id.to_string(),
                upserts.to_vec(),
                deletes.to_vec(),
            ));
        Ok(())
    }

    fn write_notifications(
        &self,
        owner_user_id: &str,
        _write: WarmSyncNotificationWrite,
    ) -> Result<()> {
        self.notification_writes
            .lock()
            .expect("notification writes lock")
            .push(owner_user_id.to_string());
        Ok(())
    }

    fn write_moderation(
        &self,
        owner_user_id: &str,
        rows: Vec<crate::social::RemoteModerationInput>,
    ) -> Result<()> {
        self.moderation_writes
            .lock()
            .expect("moderation writes lock")
            .push((owner_user_id.to_string(), rows.len()));
        Ok(())
    }

    fn write_favorite_entities(
        &self,
        owner_user_id: &str,
        _endpoint: &str,
        worlds: &[Value],
        avatars: &[Value],
    ) -> Result<()> {
        self.favorite_writes
            .lock()
            .expect("favorite writes lock")
            .push((owner_user_id.to_string(), worlds.len(), avatars.len()));
        Ok(())
    }
}

struct Harness {
    runtime: Arc<WarmSyncRuntime>,
    config: Arc<MemoryConfigStore>,
    backend: Arc<FakeBackend>,
    store: Arc<FakeStore>,
}

impl Harness {
    fn new(backend: Arc<FakeBackend>) -> Self {
        let config = Arc::new(MemoryConfigStore::default());
        let credentials: Arc<dyn AuthCredentialStore> = config.clone();
        let config_store: Arc<dyn ConfigStore> = config.clone();
        let store = Arc::new(FakeStore::default());
        let runtime = Arc::new(WarmSyncRuntime::new(
            config_store,
            credentials,
            Arc::new(FakeRemote {
                backend: Arc::clone(&backend),
            }),
            store.clone(),
        ));
        Self {
            runtime,
            config,
            backend,
            store,
        }
    }
}

fn friend(name: &str) -> Value {
    json!({
        "id": format!("usr_{name}"),
        "displayName": name,
        "tags": ["system_trust_trusted"],
        "currentAvatarThumbnailImageUrl": format!("https://images.example/{name}-thumb.png"),
        "status": "join me",
        "statusDescription": format!("{name} status"),
        "iconFrame": "invt_frame",
        "bannerUrl": format!("https://images.example/{name}-banner.png"),
        "ageVerified": true,
        "badges": [{ "badgeId": "bdg_1" }],
    })
}

#[test]
fn plan_friend_roster_sync_carries_the_profile_subset() {
    let entries = vec![
        friend("alpha"),
        // 只有基础字段的行：档案子集为空，持久化层保留旧值。
        json!({ "id": "usr_bravo", "displayName": "Bravo", "tags": [] }),
    ];
    let (upserts, _) = plan_friend_roster_sync(&entries, &[], "usr_owner");

    let alpha: serde_json::Value =
        serde_json::from_str(upserts[0].profile_json.as_deref().expect("profile json")).unwrap();
    assert_eq!(alpha["status"], json!("join me"));
    assert_eq!(alpha["statusDescription"], json!("alpha status"));
    assert_eq!(alpha["iconFrame"], json!("invt_frame"));
    assert_eq!(
        alpha["bannerUrl"],
        json!("https://images.example/alpha-banner.png")
    );
    assert_eq!(alpha["ageVerified"], json!(true));
    assert_eq!(alpha["badges"], json!([{ "badgeId": "bdg_1" }]));
    // 展示名 / 头像不在档案子集里（各走自己的列）。
    assert!(alpha.get("displayName").is_none());
    assert!(alpha.get("currentAvatarThumbnailImageUrl").is_none());

    assert_eq!(upserts[1].profile_json, None);
}

#[test]
fn plan_friend_roster_sync_preserves_numbers_and_deletes_missing_friends() {
    let entries = vec![
        friend("alpha"),
        json!({ "id": "usr_bravo", "displayName": "Bravo", "tags": ["system_trust_basic"] }),
        // 重复条目只取一次。
        json!({ "id": "usr_alpha", "displayName": "Alpha again" }),
        // 自己不能出现在名册里。
        json!({ "id": "usr_owner", "displayName": "Owner" }),
    ];
    let existing = vec![
        WarmSyncFriendRow {
            user_id: "usr_alpha".into(),
            display_name: "Alpha".into(),
            trust_level: "User".into(),
            friend_number: 7,
        },
        WarmSyncFriendRow {
            user_id: "usr_gone".into(),
            display_name: "Gone".into(),
            trust_level: "Visitor".into(),
            friend_number: 8,
        },
    ];

    let (upserts, deletes) = plan_friend_roster_sync(&entries, &existing, "usr_owner");

    assert_eq!(upserts.len(), 2);
    assert_eq!(upserts[0].user_id, "usr_alpha");
    // 旧好友保留原编号；重复条目以第一次出现为准。
    assert_eq!(upserts[0].friend_number, 7);
    assert_eq!(upserts[0].display_name, "alpha");
    assert_eq!(upserts[0].trust_level, "Known User");
    // 名册 API 的头像字段按缩略图尺寸带入 upsert。
    assert_eq!(
        upserts[0].avatar_url,
        "https://images.example/alpha-thumb.png"
    );
    assert_eq!(upserts[1].user_id, "usr_bravo");
    assert_eq!(upserts[1].friend_number, 0);
    assert_eq!(upserts[1].trust_level, "New User");
    // 没有头像字段的行给空串（持久化层保留已有头像）。
    assert_eq!(upserts[1].avatar_url, "");
    assert_eq!(deletes, vec!["usr_gone".to_string()]);
}

#[tokio::test]
async fn multi_account_master_switch_disables_the_worker() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    harness
        .config
        .set_bool(MULTI_ACCOUNT_ENABLED_CONFIG_KEY, false)
        .expect("disable multi account");

    let outcome = harness.runtime.run_round(None).await.expect("round");
    assert_eq!(outcome, WarmSyncRoundOutcome::Disabled);
    assert_eq!(
        harness.backend.fetch_count(),
        0,
        "the master switch must short-circuit before any network request"
    );

    // 恢复总开关后下一轮立即回到多账号同步。
    harness
        .config
        .set_bool(MULTI_ACCOUNT_ENABLED_CONFIG_KEY, true)
        .expect("enable multi account");
    let outcome = harness.runtime.run_round(None).await.expect("round");
    assert!(matches!(outcome, WarmSyncRoundOutcome::Completed { .. }));
    assert!(harness.backend.fetch_count() > 0);
}

/// 按账号登出（在线开关显式 false）：温备 worker 跳过该账号，
/// 概览状态显示 logged_out；键不存在的账号保持默认温备不受影响。
#[tokio::test]
async fn logged_out_accounts_are_skipped_and_reported_as_logged_out() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    seed_account(&harness.config, "usr_c", "ck_c");
    harness
        .config
        .set_bool(
            &format!("{}usr_b", ACCOUNT_REALTIME_CONFIG_KEY_PREFIX),
            false,
        )
        .expect("log the account out");

    let outcome = harness.runtime.run_round(None).await.expect("round");

    // 登出账号计入 skipped；键不存在的 usr_c（老数据 / 从未动过开关）照常同步。
    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 1,
            stale_credentials: 0,
            failed: 0,
            skipped: 1,
            rate_limited: false,
        }
    );
    assert_eq!(
        harness.backend.open_calls.lock().unwrap().clone(),
        vec!["usr_c".to_string()]
    );
    // 概览状态：登出账号直接是 logged_out（UI 据此显示「离线（保留账号数据）」），
    // 其余账号维持既有 idle 语义。
    assert_eq!(
        harness.runtime.account_status("usr_b").unwrap().sync_status,
        AccountSyncStatus::LoggedOut
    );
    assert_eq!(
        harness.runtime.account_status("usr_c").unwrap().sync_status,
        AccountSyncStatus::Idle
    );
}

/// 重新「设为在线」（在线开关写回 true）后，下一轮温备立即恢复该账号。
#[tokio::test]
async fn logged_out_account_resumes_warm_sync_after_being_set_online_again() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    let realtime_key = format!("{}usr_b", ACCOUNT_REALTIME_CONFIG_KEY_PREFIX);
    harness
        .config
        .set_bool(&realtime_key, false)
        .expect("log the account out");
    let outcome = harness.runtime.run_round(None).await.expect("first round");
    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 0,
            stale_credentials: 0,
            failed: 0,
            skipped: 1,
            rate_limited: false,
        }
    );

    harness
        .config
        .set_bool(&realtime_key, true)
        .expect("set the account online again");
    let outcome = harness.runtime.run_round(None).await.expect("second round");
    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 1,
            stale_credentials: 0,
            failed: 0,
            skipped: 0,
            rate_limited: false,
        }
    );
    assert_eq!(
        harness.backend.open_calls.lock().unwrap().clone(),
        vec!["usr_b".to_string()]
    );
    assert_eq!(
        harness.runtime.account_status("usr_b").unwrap().sync_status,
        AccountSyncStatus::Idle
    );
}

/// 登出账号即使被重新添加（凭据刷新），也不触发添加后的即时温备同步；
/// 它的概览状态保持 logged_out，直到用户再次「设为在线」。
#[tokio::test]
async fn logged_out_account_is_skipped_by_the_immediate_post_add_sync() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    harness
        .config
        .set_bool(
            &format!("{}usr_b", ACCOUNT_REALTIME_CONFIG_KEY_PREFIX),
            false,
        )
        .expect("log the account out");

    // None = 完全没有发起同步（不打开会话、不发请求）。
    let outcome = harness.runtime.sync_saved_account_now("usr_b").await;

    assert!(
        outcome.is_none(),
        "logged-out accounts must not be synced immediately"
    );
    assert_eq!(harness.backend.fetch_count(), 0);
}

#[tokio::test]
async fn round_syncs_inactive_accounts_and_excludes_the_active_session() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_active", "ck_a");
    seed_account(&harness.config, "usr_b", "ck_b");
    seed_account(&harness.config, "usr_c", "ck_c");
    for user_id in ["usr_b", "usr_c"] {
        backend.script(
            user_id,
            WarmSyncFetchKind::Friends,
            200,
            &serde_json::to_string(&[friend("alpha")]).unwrap(),
        );
        // 离线段返回另一个好友：两段合并后名册应是完整集合。
        backend.script(
            user_id,
            WarmSyncFetchKind::FriendsOffline,
            200,
            &serde_json::to_string(&[friend("bravo")]).unwrap(),
        );
    }

    let outcome = harness
        .runtime
        .run_round(Some("usr_active"))
        .await
        .expect("round");

    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 2,
            stale_credentials: 0,
            failed: 0,
            skipped: 0,
            rate_limited: false,
        }
    );
    assert_eq!(
        harness.backend.open_calls.lock().unwrap().clone(),
        vec!["usr_b".to_string(), "usr_c".to_string()]
    );
    assert!(!harness
        .backend
        .records
        .lock()
        .unwrap()
        .iter()
        .any(|(user_id, ..)| user_id == "usr_active"));
    let friend_writes = harness.store.friend_writes.lock().unwrap();
    assert_eq!(friend_writes.len(), 2);
    // 在线段 + 离线段合并后是完整名册。
    assert_eq!(friend_writes[0].1.len(), 2);
    assert_eq!(friend_writes[0].1[0].user_id, "usr_alpha");
    assert_eq!(friend_writes[0].1[1].user_id, "usr_bravo");
    drop(friend_writes);
    assert_eq!(harness.store.notification_writes.lock().unwrap().len(), 2);

    let status = harness.runtime.account_status("usr_b").expect("status");
    assert_eq!(status.sync_status, AccountSyncStatus::Idle);
    assert!(status.last_synced_at.is_some());
    assert_eq!(
        harness.runtime.account_status("usr_active").unwrap(),
        WarmSyncAccountStatus {
            owner_user_id: "usr_active".into(),
            last_synced_at: None,
            sync_status: AccountSyncStatus::Idle,
        }
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn account_syncs_run_at_most_two_at_a_time_and_never_overlap_per_account() {
    // 四个账号的首个请求必须两两同时到达栅栏；并发 >2 或 <2 都会暴露。
    let backend = FakeBackend {
        barrier: Some(Arc::new(Barrier::new(WARM_SYNC_MAX_ACCOUNT_CONCURRENCY))),
        ..FakeBackend::default()
    };
    let backend = Arc::new(backend);
    let harness = Harness::new(Arc::clone(&backend));
    for index in 0..4 {
        seed_account(&harness.config, &format!("usr_{index}"), "ck_same");
    }

    let runtime = Arc::clone(&harness.runtime);
    let round = tokio::time::timeout(Duration::from_secs(10), async move {
        runtime.run_round(None).await
    })
    .await
    .expect("warm sync round must not deadlock")
    .expect("round");
    assert!(matches!(
        round,
        WarmSyncRoundOutcome::Completed { synced: 4, .. }
    ));
    assert!(
        harness.backend.max_active_requests.load(Ordering::SeqCst)
            <= WARM_SYNC_MAX_ACCOUNT_CONCURRENCY,
        "warm sync exceeded the global concurrency limit"
    );
    assert_eq!(
        harness.backend.same_account_overlaps.load(Ordering::SeqCst),
        0,
        "requests for the same account overlapped"
    );
}

#[tokio::test]
async fn unauthorized_response_marks_stale_credentials_and_stops_the_account() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    backend.script("usr_b", WarmSyncFetchKind::Friends, 401, "{}");

    let outcome = harness.runtime.run_round(None).await.expect("round");

    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 0,
            stale_credentials: 1,
            failed: 0,
            skipped: 0,
            rate_limited: false,
        }
    );
    // 401 后不再继续请求通知，也不写任何表。
    assert_eq!(harness.backend.fetch_count(), 1);
    assert!(harness.store.friend_writes.lock().unwrap().is_empty());
    assert!(harness.store.notification_writes.lock().unwrap().is_empty());
    let status = harness.runtime.account_status("usr_b").expect("status");
    assert_eq!(status.sync_status, AccountSyncStatus::StaleCredentials);
    assert_eq!(status.last_synced_at, None);
}

#[tokio::test]
async fn stale_credentials_are_not_retried_until_the_cookie_snapshot_changes() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    backend.script("usr_b", WarmSyncFetchKind::Friends, 401, "{}");

    harness.runtime.run_round(None).await.expect("first round");
    assert_eq!(harness.backend.fetch_count(), 1);

    // 同一份失效 cookie：直接跳过，不再打 VRChat。
    let second = harness.runtime.run_round(None).await.expect("second round");
    assert_eq!(
        second,
        WarmSyncRoundOutcome::Completed {
            synced: 0,
            stale_credentials: 0,
            failed: 0,
            skipped: 1,
            rate_limited: false,
        }
    );
    assert_eq!(harness.backend.fetch_count(), 1);

    // 用户重新登录后 cookie 快照变化：重新尝试并恢复 idle。
    seed_account(&harness.config, "usr_b", "ck_b_refreshed");
    let third = harness.runtime.run_round(None).await.expect("third round");
    assert!(matches!(
        third,
        WarmSyncRoundOutcome::Completed { synced: 1, .. }
    ));
    let status = harness.runtime.account_status("usr_b").expect("status");
    assert_eq!(status.sync_status, AccountSyncStatus::Idle);
    assert!(status.last_synced_at.is_some());
}

#[tokio::test]
async fn rate_limit_backs_off_the_whole_worker() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    backend.script_rate_limited("usr_b", WarmSyncFetchKind::Friends, 42);

    let outcome = harness.runtime.run_round(None).await.expect("round");
    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 0,
            stale_credentials: 0,
            failed: 0,
            skipped: 1,
            rate_limited: true,
        }
    );
    let fetches_after_rate_limit = harness.backend.fetch_count();

    // 退避期内：即使新增账号也不发请求。
    seed_account(&harness.config, "usr_c", "ck_c");
    let backed_off = harness.runtime.run_round(None).await.expect("round");
    match backed_off {
        WarmSyncRoundOutcome::BackingOff { remaining_seconds } => {
            assert!(remaining_seconds > 0 && remaining_seconds <= 42);
        }
        other => panic!("expected global backoff, got {other:?}"),
    }
    assert_eq!(harness.backend.fetch_count(), fetches_after_rate_limit);
    assert!(harness.store.friend_writes.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn syncing_status_is_visible_while_a_request_is_in_flight() {
    let started = Arc::new(Notify::new());
    let release = Arc::new(Semaphore::new(0));
    let backend = FakeBackend {
        started: Some(Arc::clone(&started)),
        release: Some(Arc::clone(&release)),
        ..FakeBackend::default()
    };
    let backend = Arc::new(backend);
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");

    let notified = started.notified();
    let runtime = Arc::clone(&harness.runtime);
    let handle = tokio::spawn(async move { runtime.run_round(None).await });

    tokio::time::timeout(Duration::from_secs(5), notified)
        .await
        .expect("warm sync request did not start");
    assert_eq!(
        harness
            .runtime
            .account_status("usr_b")
            .expect("status")
            .sync_status,
        AccountSyncStatus::Syncing
    );

    release.add_permits(1);
    let outcome = handle.await.expect("join").expect("round");
    assert!(matches!(
        outcome,
        WarmSyncRoundOutcome::Completed { synced: 1, .. }
    ));
    assert_eq!(
        harness
            .runtime
            .account_status("usr_b")
            .expect("status")
            .sync_status,
        AccountSyncStatus::Idle
    );
}

#[tokio::test]
async fn round_skips_accounts_without_a_cookie_snapshot() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    // 只有 username/password，没有 cookies：无法离线同步。
    harness
        .config
        .set_string(
            SAVED_CREDENTIALS_KEY,
            &serde_json::to_string(&json!({
                "usr_password_only": {
                    "user": { "id": "usr_password_only" },
                    "loginParams": { "username": "only", "password": "secret", "endpoint": "", "websocket": "" }
                }
            }))
            .unwrap(),
        )
        .expect("seed");

    let outcome = harness.runtime.run_round(None).await.expect("round");

    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 0,
            stale_credentials: 0,
            failed: 0,
            skipped: 1,
            rate_limited: false,
        }
    );
    assert_eq!(harness.backend.open_calls.lock().unwrap().len(), 0);
}

#[tokio::test]
async fn transport_errors_fail_the_account_without_partial_writes() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    backend.script_transport_error("usr_b", WarmSyncFetchKind::Friends, "connection reset");

    let outcome = harness.runtime.run_round(None).await.expect("round");

    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 0,
            stale_credentials: 0,
            failed: 1,
            skipped: 0,
            rate_limited: false,
        }
    );
    assert!(harness.store.friend_writes.lock().unwrap().is_empty());
    assert!(harness.store.notification_writes.lock().unwrap().is_empty());
    let status = harness.runtime.account_status("usr_b").expect("status");
    assert_eq!(status.sync_status, AccountSyncStatus::Idle);
    assert_eq!(status.last_synced_at, None);
}

#[tokio::test]
async fn optional_sources_write_moderation_and_favorite_entities() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    backend.script(
        "usr_b",
        WarmSyncFetchKind::PlayerModerations,
        200,
        &serde_json::to_string(&[
            json!({
                "id": "pmod_block",
                "type": "block",
                "targetUserId": "usr_blocked",
                "targetDisplayName": "Blocked",
                "created": "2026-12-01T00:00:00Z",
            }),
            json!({
                "id": "pmod_mute",
                "type": "mute",
                "targetUserId": "usr_muted",
                "targetDisplayName": "Muted",
                "created": "2026-12-02T00:00:00Z",
            }),
        ])
        .unwrap(),
    );
    backend.script(
        "usr_b",
        WarmSyncFetchKind::FavoriteWorlds,
        200,
        &serde_json::to_string(&[json!({
            "id": "wrld_fav",
            "name": "Favorite World",
            "releaseStatus": "public",
            "imageUrl": "https://images.example/fav.png",
        })])
        .unwrap(),
    );
    backend.script(
        "usr_b",
        WarmSyncFetchKind::FavoriteAvatars,
        200,
        &serde_json::to_string(&[json!({
            "id": "avtr_fav",
            "name": "Favorite Avatar",
            "releaseStatus": "public",
            "thumbnailImageUrl": "https://images.example/fav-avatar.png",
        })])
        .unwrap(),
    );

    let outcome = harness.runtime.run_round(None).await.expect("round");
    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 1,
            stale_credentials: 0,
            failed: 0,
            skipped: 0,
            rate_limited: false,
        }
    );
    assert_eq!(
        harness.store.moderation_writes.lock().unwrap().clone(),
        vec![("usr_b".to_string(), 2)]
    );
    assert_eq!(
        harness.store.favorite_writes.lock().unwrap().clone(),
        vec![("usr_b".to_string(), 1, 1)]
    );
}

#[tokio::test]
async fn optional_source_failure_keeps_the_friend_and_notification_writes() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    backend.script(
        "usr_b",
        WarmSyncFetchKind::Friends,
        200,
        &serde_json::to_string(&[friend("alpha")]).unwrap(),
    );
    // 屏蔽列表返回 500：只记日志，本轮仍然算同步成功。
    backend.script(
        "usr_b",
        WarmSyncFetchKind::PlayerModerations,
        500,
        "{\"error\":\"boom\"}",
    );

    let outcome = harness.runtime.run_round(None).await.expect("round");
    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 1,
            stale_credentials: 0,
            failed: 0,
            skipped: 0,
            rate_limited: false,
        }
    );
    assert_eq!(harness.store.friend_writes.lock().unwrap().len(), 1);
    assert_eq!(harness.store.notification_writes.lock().unwrap().len(), 1);
    assert!(harness.store.moderation_writes.lock().unwrap().is_empty());
}

#[tokio::test]
async fn optional_source_unauthorized_still_marks_credentials_stale() {
    let backend = Arc::new(FakeBackend::default());
    let harness = Harness::new(Arc::clone(&backend));
    seed_account(&harness.config, "usr_b", "ck_b");
    backend.script("usr_b", WarmSyncFetchKind::PlayerModerations, 401, "{}");

    let outcome = harness.runtime.run_round(None).await.expect("round");
    assert_eq!(
        outcome,
        WarmSyncRoundOutcome::Completed {
            synced: 0,
            stale_credentials: 1,
            failed: 0,
            skipped: 0,
            rate_limited: false,
        }
    );
    assert_eq!(
        harness.runtime.account_status("usr_b").unwrap().sync_status,
        AccountSyncStatus::StaleCredentials
    );
}
