use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::{json, Value};
use tokio::sync::watch;
use vrcx_0_application_core::{
    ConfigStore, FileCache, MemoryConfigStore, MemoryFileCachePort, RuntimeEventBus, TaskSupervisor,
};
use vrcx_0_application_realtime::{
    RealtimeMessageSink, RealtimeSessionContext, RealtimeTransportTermination,
    RealtimeWsMessagePayload, RealtimeWsStatus,
};
use vrcx_0_contracts::account::AccountSyncStatus;
use vrcx_0_contracts::realtime::RealtimePersistenceBatch;
use vrcx_0_core::OwnerId;

use super::{
    reconnect_delay, SecondaryRealtimeAccount, SecondaryRealtimeAccountSource,
    SecondaryRealtimeFuture, SecondaryRealtimeRemote, SecondaryRealtimeRosterRow,
    SecondaryRealtimeRuntime, SecondaryRealtimeRuntimeDeps, SecondaryRealtimeStore,
    SecondaryRealtimeSyncTrigger, ACCOUNT_REALTIME_CONFIG_KEY_PREFIX,
    SECONDARY_REALTIME_RECONNECT_INITIAL, SECONDARY_REALTIME_RECONNECT_MAX,
};

const OWNER: &str = "usr_other";
const ENABLED_KEY: &str = "accountRealtime_usr_other";

fn account() -> SecondaryRealtimeAccount {
    SecondaryRealtimeAccount {
        user_id: OWNER.into(),
        endpoint: "https://api.vrchat.cloud/api/1".into(),
        websocket: "wss://pipeline.vrchat.cloud".into(),
        cookies: "cookies-owner".into(),
    }
}

struct TestAccountSource {
    accounts: Mutex<Vec<SecondaryRealtimeAccount>>,
}

impl TestAccountSource {
    fn new(accounts: Vec<SecondaryRealtimeAccount>) -> Self {
        Self {
            accounts: Mutex::new(accounts),
        }
    }

    fn set_cookies(&self, owner_user_id: &str, cookies: &str) {
        let mut accounts = self
            .accounts
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(account) = accounts
            .iter_mut()
            .find(|account| account.user_id == owner_user_id)
        {
            account.cookies = cookies.to_string();
        }
    }
}

impl SecondaryRealtimeAccountSource for TestAccountSource {
    fn accounts(&self) -> vrcx_0_application_core::Result<Vec<SecondaryRealtimeAccount>> {
        Ok(self
            .accounts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone())
    }

    fn account(
        &self,
        user_id: &str,
    ) -> vrcx_0_application_core::Result<Option<SecondaryRealtimeAccount>> {
        Ok(self
            .accounts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .iter()
            .find(|account| account.user_id == user_id.trim())
            .cloned())
    }
}

#[derive(Default)]
struct TestStore {
    roster: Mutex<HashMap<String, Vec<SecondaryRealtimeRosterRow>>>,
    writes: Mutex<Vec<(OwnerId, RealtimePersistenceBatch)>>,
}

impl TestStore {
    fn write_count(&self) -> usize {
        self.writes
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .len()
    }

    fn writes(&self) -> Vec<(OwnerId, RealtimePersistenceBatch)> {
        self.writes
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    fn seed_roster(&self, owner_user_id: &str, rows: Vec<SecondaryRealtimeRosterRow>) {
        self.roster
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .insert(owner_user_id.to_string(), rows);
    }
}

impl SecondaryRealtimeStore for TestStore {
    fn friend_roster(
        &self,
        owner_user_id: &str,
    ) -> vrcx_0_application_core::Result<Vec<SecondaryRealtimeRosterRow>> {
        Ok(self
            .roster
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .get(owner_user_id)
            .cloned()
            .unwrap_or_default())
    }

    fn write_batch(
        &self,
        owner_user_id: &OwnerId,
        batch: &RealtimePersistenceBatch,
    ) -> vrcx_0_application_core::Result<()> {
        self.writes
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push((owner_user_id.clone(), batch.clone()));
        Ok(())
    }
}

#[derive(Clone)]
enum ScriptStep {
    AuthExpired,
    UnexpectedExit,
    EmitAndWait(Value),
    Wait,
}

struct TestRemote {
    runs: AtomicUsize,
    steps: Mutex<VecDeque<ScriptStep>>,
}

impl TestRemote {
    fn new(steps: impl IntoIterator<Item = ScriptStep>) -> Self {
        Self {
            runs: AtomicUsize::new(0),
            steps: Mutex::new(steps.into_iter().collect()),
        }
    }

    fn runs(&self) -> usize {
        self.runs.load(Ordering::SeqCst)
    }
}

impl SecondaryRealtimeRemote for TestRemote {
    fn run(
        &self,
        account: SecondaryRealtimeAccount,
        sink: Arc<dyn RealtimeMessageSink>,
        generation: u64,
        cancel_rx: watch::Receiver<u64>,
    ) -> SecondaryRealtimeFuture {
        self.runs.fetch_add(1, Ordering::SeqCst);
        let step = self
            .steps
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .pop_front()
            .unwrap_or(ScriptStep::Wait);
        let session =
            RealtimeSessionContext::new(account.user_id, account.endpoint, account.websocket);
        Box::pin(async move {
            match step {
                ScriptStep::AuthExpired => RealtimeTransportTermination::AuthExpired {
                    reason: "auth rejected".into(),
                    status_code: Some(401),
                },
                ScriptStep::UnexpectedExit => RealtimeTransportTermination::UnexpectedExit {
                    reason: "socket closed".into(),
                    connected_secs: None,
                },
                ScriptStep::Wait => {
                    sink.handle_realtime_transport_status(
                        generation,
                        0,
                        &session,
                        RealtimeWsStatus::Connected,
                    );
                    wait_for_cancel(cancel_rx, generation).await;
                    RealtimeTransportTermination::Stopped
                }
                ScriptStep::EmitAndWait(value) => {
                    sink.handle_realtime_transport_status(
                        generation,
                        0,
                        &session,
                        RealtimeWsStatus::Connected,
                    );
                    let payload = RealtimeWsMessagePayload {
                        raw: value.to_string(),
                        json: value,
                        received_at: "2026-12-09T01:02:03.000Z".into(),
                    };
                    sink.handle_realtime_ws_message(generation, 0, &session, &payload);
                    wait_for_cancel(cancel_rx, generation).await;
                    RealtimeTransportTermination::Stopped
                }
            }
        })
    }
}

async fn wait_for_cancel(mut cancel_rx: watch::Receiver<u64>, generation: u64) {
    loop {
        if *cancel_rx.borrow() != generation {
            return;
        }
        if cancel_rx.changed().await.is_err() {
            return;
        }
    }
}

struct Harness {
    runtime: Arc<SecondaryRealtimeRuntime>,
    store: Arc<TestStore>,
    config: MemoryConfigStore,
    event_bus: RuntimeEventBus,
    remote: Arc<TestRemote>,
    accounts: Arc<TestAccountSource>,
}

fn harness(input: impl IntoIterator<Item = ScriptStep>) -> Harness {
    harness_with_trigger(input, None)
}

fn harness_with_trigger(
    input: impl IntoIterator<Item = ScriptStep>,
    sync_trigger: Option<Arc<dyn SecondaryRealtimeSyncTrigger>>,
) -> Harness {
    let config = MemoryConfigStore::default();
    let store = Arc::new(TestStore::default());
    let event_bus = RuntimeEventBus::new();
    let remote = Arc::new(TestRemote::new(input));
    let accounts = Arc::new(TestAccountSource::new(vec![account()]));
    let mut deps = SecondaryRealtimeRuntimeDeps::new(
        Arc::new(config.clone()),
        accounts.clone(),
        remote.clone(),
        store.clone(),
        FileCache::new(MemoryFileCachePort::default()),
        event_bus.clone(),
        TaskSupervisor::new(),
    )
    .with_reconnect_backoff(Duration::from_millis(5), Duration::from_millis(20));
    if let Some(sync_trigger) = sync_trigger {
        deps = deps.with_sync_trigger(sync_trigger);
    }
    let runtime = Arc::new(SecondaryRealtimeRuntime::new(deps));
    Harness {
        runtime,
        store,
        config,
        event_bus,
        remote,
        accounts,
    }
}

/// 记录「通道启动即同步」回调的测试端口。
#[derive(Default)]
struct TestSyncTrigger {
    calls: Mutex<Vec<String>>,
    syncing: Mutex<Vec<String>>,
}

impl TestSyncTrigger {
    fn calls(&self) -> Vec<String> {
        self.calls
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    fn set_syncing(&self, user_id: &str) {
        self.syncing
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(user_id.to_string());
    }
}

impl SecondaryRealtimeSyncTrigger for TestSyncTrigger {
    fn sync_account_now(&self, user_id: &str) -> BoxFuture<'static, ()> {
        self.calls
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(user_id.to_string());
        Box::pin(async {})
    }

    fn is_syncing(&self, user_id: &str) -> bool {
        self.syncing
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .iter()
            .any(|owner| owner == user_id)
    }
}

async fn wait_until(mut check: impl FnMut() -> bool, label: &str) {
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while std::time::Instant::now() < deadline {
        if check() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out waiting for {label}");
}

fn channel_running(runtime: &SecondaryRealtimeRuntime, owner: &str) -> bool {
    runtime
        .live
        .lock()
        .map(|live| live.channels.contains_key(owner))
        .unwrap_or(false)
}

fn friend_online_event() -> Value {
    json!({
        "type": "friend-online",
        "content": {
            "userId": "usr_friend",
            "user": {
                "id": "usr_friend",
                "displayName": "Friend",
                "state": "online",
                "location": "wrld_1:1"
            }
        }
    })
}

#[tokio::test]
async fn start_is_idempotent_and_stop_cancels_the_channel() {
    let harness = harness([ScriptStep::Wait]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    assert!(
        !harness.runtime.start_account(OWNER),
        "second start must not add a second supervisor"
    );
    wait_until(|| harness.remote.runs() == 1, "first connection").await;
    assert!(channel_running(&harness.runtime, OWNER));

    harness.runtime.stop_all();

    assert!(!channel_running(&harness.runtime, OWNER));
    wait_until(
        || harness.runtime.account_status(OWNER).unwrap().sync_status == AccountSyncStatus::Idle,
        "idle after stop",
    )
    .await;
    assert_eq!(harness.remote.runs(), 1);
}

#[tokio::test]
async fn auth_rejection_stops_the_channel_and_marks_stale_credentials() {
    let harness = harness([ScriptStep::AuthExpired]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || !channel_running(&harness.runtime, OWNER),
        "supervisor exits after auth rejection",
    )
    .await;

    let status = harness.runtime.account_status(OWNER).unwrap();
    assert_eq!(status.sync_status, AccountSyncStatus::StaleCredentials);
    let state = harness.runtime.load_state(OWNER).unwrap();
    assert!(state.stale_credentials);
    assert!(state.stale_cookies_fingerprint.is_some());
    assert_eq!(
        harness.remote.runs(),
        1,
        "stale credentials must not reconnect"
    );

    // 同一份 cookie 再次 start 会被指纹门拦住。
    assert!(!harness.runtime.start_account(OWNER));
    assert_eq!(harness.remote.runs(), 1);
}

#[tokio::test]
async fn updated_cookies_clear_stale_and_restart_the_channel() {
    let harness = harness([ScriptStep::AuthExpired, ScriptStep::Wait]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || {
            harness.runtime.load_state(OWNER).unwrap().stale_credentials
                && !channel_running(&harness.runtime, OWNER)
        },
        "stale credentials after the supervisor exits",
    )
    .await;

    // 用户重新登录该账号：cookie 快照被替换，下一次对账自动恢复。
    harness.accounts.set_cookies(OWNER, "cookies-owner-v2");
    harness.runtime.reconcile(Some("usr_active"));
    wait_until(
        || harness.remote.runs() >= 2,
        "reconnect with refreshed cookies",
    )
    .await;
    wait_until(
        || !harness.runtime.load_state(OWNER).unwrap().stale_credentials,
        "stale cleared after reconnect",
    )
    .await;

    assert_eq!(harness.remote.runs(), 2);
    harness.runtime.stop_all();
}

#[tokio::test]
async fn unexpected_exit_reconnects_without_stacking_supervisors() {
    let harness = harness([ScriptStep::UnexpectedExit, ScriptStep::Wait]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(|| harness.remote.runs() >= 2, "reconnect attempt").await;
    assert_eq!(
        harness
            .runtime
            .live
            .lock()
            .map(|live| live.channels.len())
            .unwrap_or(0),
        1,
        "reconnects reuse the single supervisor"
    );

    harness.runtime.stop_all();
}

#[tokio::test]
async fn friend_event_is_persisted_for_the_owner_and_projected_with_owner() {
    let harness = harness([ScriptStep::EmitAndWait(friend_online_event())]);
    harness.store.seed_roster(
        OWNER,
        vec![SecondaryRealtimeRosterRow {
            user_id: "usr_friend".into(),
            display_name: "Friend".into(),
            trust_level: "Known User".into(),
            profile_json: None,
        }],
    );
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(|| harness.store.write_count() > 0, "persisted batch").await;

    let writes = harness.store.writes();
    let (owner, batch) = writes.last().expect("batch write");
    assert_eq!(owner.as_str(), OWNER);
    assert!(!batch.feed_entries.is_empty(), "friend online writes feed");

    wait_until(
        || {
            harness
                .event_bus
                .take_events_for_test()
                .iter()
                .any(|event| {
                    event.name == "realtimeFeedProjection" && event.payload["ownerUserId"] == OWNER
                })
        },
        "owner-stamped feed projection",
    )
    .await;

    harness.runtime.stop_all();
}

fn notification_v2_event() -> Value {
    json!({
        "type": "notification-v2",
        "content": {
            "id": "notif_1",
            "createdAt": "2026-12-09T01:02:03.000Z",
            "type": "friendRequest",
            "message": "Please add me",
            "senderUserId": "usr_sender",
            "senderUsername": "Sender"
        }
    })
}

#[tokio::test]
async fn notification_event_is_persisted_and_projected_with_owner() {
    let harness = harness([ScriptStep::EmitAndWait(notification_v2_event())]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(|| harness.store.write_count() > 0, "notification batch").await;

    let writes = harness.store.writes();
    let (owner, batch) = writes.last().expect("batch write");
    assert_eq!(owner.as_str(), OWNER);
    assert_eq!(batch.notification_v2_upserts.len(), 1);
    assert_eq!(batch.notification_v2_upserts[0]["id"], "notif_1");

    wait_until(
        || {
            harness
                .event_bus
                .take_events_for_test()
                .iter()
                .any(|event| {
                    event.name == "realtimeNotificationProjection"
                        && event.payload["ownerUserId"] == OWNER
                        && event.payload["upserts"][0]["notification"]["id"] == "notif_1"
                })
        },
        "owner-stamped notification projection",
    )
    .await;

    harness.runtime.stop_all();
}

#[tokio::test]
async fn friend_projection_is_emitted_with_owner_and_channel_generation() {
    let harness = harness([ScriptStep::EmitAndWait(friend_online_event())]);
    harness.store.seed_roster(
        OWNER,
        vec![SecondaryRealtimeRosterRow {
            user_id: "usr_friend".into(),
            display_name: "Friend".into(),
            trust_level: "Known User".into(),
            profile_json: None,
        }],
    );
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || {
            harness
                .event_bus
                .take_events_for_test()
                .iter()
                .any(|event| {
                    event.name == "realtimeFriendProjection"
                        && event.payload["ownerUserId"] == OWNER
                        && event.payload["generation"].as_u64() == Some(1)
                        && event.payload["patches"][0]["userId"] == "usr_friend"
                })
        },
        "owner-stamped friend projection",
    )
    .await;

    harness.runtime.stop_all();
}

#[tokio::test]
async fn channel_start_triggers_one_immediate_sync_and_respects_the_guard() {
    let trigger = Arc::new(TestSyncTrigger::default());
    let harness = harness_with_trigger([ScriptStep::Wait], Some(trigger.clone()));
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(|| !trigger.calls().is_empty(), "startup sync trigger").await;
    assert_eq!(trigger.calls(), vec![OWNER.to_string()]);

    harness.runtime.stop_all();
}

#[tokio::test]
async fn channel_start_skips_sync_while_a_warm_sync_is_already_running() {
    // 添加账号路径的即时同步尚未结束：通道启动不能再并发拉一轮全量名册。
    let trigger = Arc::new(TestSyncTrigger::default());
    trigger.set_syncing(OWNER);
    let harness = harness_with_trigger([ScriptStep::Wait], Some(trigger.clone()));
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(|| harness.remote.runs() == 1, "channel connects").await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(
        trigger.calls().is_empty(),
        "an in-flight warm sync must suppress the startup sync"
    );

    harness.runtime.stop_all();
}

#[test]
fn start_sync_due_enforces_the_five_minute_guard() {
    let harness = harness([ScriptStep::Wait]);
    let key = format!("{}{}", OWNER, crate::accounts::WARM_SYNC_STATE_KEY_SUFFIX);

    // 没有温备状态：需要同步。
    assert!(harness.runtime.start_sync_due(OWNER));

    // 刚同步过（<5 分钟）：跳过。
    harness
        .config
        .set_json(
            &key,
            &json!({ "lastSyncedAt": chrono::Utc::now().to_rfc3339() }),
        )
        .expect("seed warm sync state");
    assert!(!harness.runtime.start_sync_due(OWNER));

    // 超过 5 分钟：重新同步。
    let stale = chrono::Utc::now() - chrono::Duration::minutes(6);
    harness
        .config
        .set_json(&key, &json!({ "lastSyncedAt": stale.to_rfc3339() }))
        .expect("seed stale warm sync state");
    assert!(harness.runtime.start_sync_due(OWNER));

    // 时间戳损坏 / 缺失：按需要同步处理，不让坏状态卡住新名册。
    harness
        .config
        .set_json(&key, &json!({ "lastSyncedAt": "not-a-timestamp" }))
        .expect("seed broken warm sync state");
    assert!(harness.runtime.start_sync_due(OWNER));
}

#[tokio::test]
async fn reconcile_skips_the_active_account_and_follows_the_switch() {
    let harness = harness([ScriptStep::Wait]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    harness.runtime.reconcile(Some(OWNER));
    assert!(!channel_running(&harness.runtime, OWNER));

    harness.runtime.reconcile(Some("usr_active"));
    wait_until(
        || channel_running(&harness.runtime, OWNER),
        "channel starts once the account is inactive",
    )
    .await;

    harness
        .config
        .set_bool(ENABLED_KEY, false)
        .expect("disable switch");
    harness.runtime.reconcile(Some("usr_active"));
    assert!(!channel_running(&harness.runtime, OWNER));
}

#[tokio::test]
async fn logout_reconcile_stops_every_channel() {
    let harness = harness([ScriptStep::Wait]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    harness.runtime.reconcile(Some("usr_active"));
    wait_until(
        || channel_running(&harness.runtime, OWNER),
        "channel starts",
    )
    .await;

    harness.runtime.reconcile(None);
    assert!(!channel_running(&harness.runtime, OWNER));
}

#[test]
fn account_online_switch_defaults_to_online_and_can_be_disabled() {
    let config = MemoryConfigStore::default();

    // 键缺失 = 默认在线（所有账号平级；内部会话轮换依赖这个语义）。
    assert!(super::account_realtime_enabled(&config, OWNER).expect("read online switch"));

    config
        .set_bool(ENABLED_KEY, false)
        .expect("disable the account");
    assert!(!super::account_realtime_enabled(&config, OWNER).expect("read online switch"));

    // 空 user id 永远不算在线。
    assert!(!super::account_realtime_enabled(&config, " ").expect("read empty switch"));
}

#[test]
fn reconnect_delay_backs_off_exponentially_up_to_the_cap() {
    let initial = SECONDARY_REALTIME_RECONNECT_INITIAL;
    let max = SECONDARY_REALTIME_RECONNECT_MAX;

    assert_eq!(reconnect_delay(0, initial, max), initial);
    assert_eq!(reconnect_delay(1, initial, max), initial * 2);
    assert_eq!(reconnect_delay(2, initial, max), initial * 4);
    assert_eq!(reconnect_delay(30, initial, max), max);
}

#[test]
fn config_key_matches_the_documented_pattern() {
    let account = account();
    assert_eq!(
        format!("{}{}", ACCOUNT_REALTIME_CONFIG_KEY_PREFIX, account.user_id),
        ENABLED_KEY
    );
}

fn own_location_event(location: &str, world_id: &str) -> Value {
    json!({
        "type": "user-location",
        "content": {
            "userId": OWNER,
            "location": location,
            "worldId": world_id
        }
    })
}

#[tokio::test]
async fn presence_snapshot_tracks_own_events_and_clears_on_stop() {
    let harness = harness([ScriptStep::EmitAndWait(own_location_event(
        "wrld_1:1", "wrld_1",
    ))]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || harness.runtime.presence_snapshot(OWNER).is_some(),
        "connected presence snapshot",
    )
    .await;

    let presence = harness
        .runtime
        .presence_snapshot(OWNER)
        .expect("presence snapshot");
    assert_eq!(presence.state, "online");
    assert_eq!(presence.location, "wrld_1:1");
    assert_eq!(presence.world_id, "wrld_1");

    harness.runtime.stop_all();
    assert!(
        harness.runtime.presence_snapshot(OWNER).is_none(),
        "stopping the channel clears the per-account presence snapshot"
    );
}

#[tokio::test]
async fn multi_account_master_switch_stops_and_restarts_channels() {
    let harness = harness([ScriptStep::Wait, ScriptStep::Wait]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    harness.runtime.reconcile(Some("usr_active"));
    wait_until(|| harness.remote.runs() == 1, "channel connects").await;
    assert!(channel_running(&harness.runtime, OWNER));

    harness
        .config
        .set_bool(crate::accounts::MULTI_ACCOUNT_ENABLED_CONFIG_KEY, false)
        .expect("disable multi account");
    harness.runtime.reconcile(Some("usr_active"));
    assert!(
        !channel_running(&harness.runtime, OWNER),
        "the master switch stops existing channels"
    );
    assert_eq!(
        harness.remote.runs(),
        1,
        "a disabled master switch must not open new connections"
    );

    harness
        .config
        .set_bool(crate::accounts::MULTI_ACCOUNT_ENABLED_CONFIG_KEY, true)
        .expect("enable multi account");
    harness.runtime.reconcile(Some("usr_active"));
    wait_until(|| harness.remote.runs() >= 2, "channel restarts").await;

    harness.runtime.stop_all();
}
