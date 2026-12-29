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
use vrcx_0_contracts::realtime::{RealtimePersistenceBatch, SelfProfileField};
use vrcx_0_core::OwnerId;

use super::{
    reconnect_delay, SecondaryGroupOrderSource, SecondaryRealtimeAccount,
    SecondaryRealtimeAccountSource, SecondaryRealtimeFriendRosterFuture, SecondaryRealtimeFuture,
    SecondaryRealtimeProfileFuture, SecondaryRealtimeRemote, SecondaryRealtimeRosterRow,
    SecondaryRealtimeRuntime, SecondaryRealtimeRuntimeDeps, SecondaryRealtimeStore,
    SecondaryRealtimeSyncTrigger, ACCOUNT_REALTIME_CONFIG_KEY_PREFIX,
    SECONDARY_REALTIME_RECONNECT_INITIAL, SECONDARY_REALTIME_RECONNECT_MAX,
};
use crate::accounts::FriendPresenceStateRow;
use crate::game::BackgroundGroupInstancesRefresh;
use vrcx_0_core::json::RawJson;
use vrcx_0_core::presence::PresenceView;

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
    /// 连接时全量名册刷新 / WS 在场变化写下的三档快照行。
    presence_states: Mutex<Vec<(String, Vec<FriendPresenceStateRow>)>>,
    /// 库里已知的在线起点（`user_id → epoch ms`）。
    online_since: Mutex<HashMap<String, i64>>,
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

    fn seed_online_since(&self, rows: &[(&str, i64)]) {
        *self
            .online_since
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = rows
            .iter()
            .map(|(user_id, ms)| (user_id.to_string(), *ms))
            .collect();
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

    fn write_friend_presence_states(
        &self,
        owner_user_id: &str,
        rows: &[FriendPresenceStateRow],
    ) -> vrcx_0_application_core::Result<()> {
        self.presence_states
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push((owner_user_id.to_string(), rows.to_vec()));
        Ok(())
    }

    fn friend_online_since_ms(
        &self,
        _owner_user_id: &str,
    ) -> vrcx_0_application_core::Result<HashMap<String, i64>> {
        Ok(self
            .online_since
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone())
    }
}

#[derive(Clone)]
enum ScriptStep {
    AuthExpired,
    UnexpectedExit,
    EmitAndWait(Value),
    /// 连续投递多条消息后挂起（测节流：同一批事件里重复的档案信号）。
    EmitManyAndWait(Vec<Value>),
    /// 连接后先等一段再连续投递（测按时间窗口的自身档案节流）。
    EmitAfterDelayAndWait {
        delay: Duration,
        values: Vec<Value>,
    },
    Wait,
}

struct TestRemote {
    runs: AtomicUsize,
    steps: Mutex<VecDeque<ScriptStep>>,
    /// 补拉返回的档案对象（按 user_id）。
    profiles: Arc<Mutex<HashMap<String, Value>>>,
    /// 每次补拉请求的 user_id 记录（含失败）。
    profile_fetches: Arc<Mutex<Vec<String>>>,
    /// 指定 user_id 的下一次补拉在返回前等待的闸门（测通道停止竞态用）。
    profile_gates: Arc<Mutex<HashMap<String, tokio::sync::oneshot::Receiver<()>>>>,
    /// 群组实例轮询返回的行 + 调用次数。
    group_instances: Mutex<Vec<Value>>,
    group_instance_fetches: AtomicUsize,
    /// 连接时全量好友名册 API 返回的行（在线段 / 离线段合并后的形态）。
    roster_rows: Mutex<Vec<Value>>,
    roster_fetches: AtomicUsize,
}

impl TestRemote {
    fn new(steps: impl IntoIterator<Item = ScriptStep>) -> Self {
        Self {
            runs: AtomicUsize::new(0),
            steps: Mutex::new(steps.into_iter().collect()),
            profiles: Arc::new(Mutex::new(HashMap::new())),
            profile_fetches: Arc::new(Mutex::new(Vec::new())),
            profile_gates: Arc::new(Mutex::new(HashMap::new())),
            group_instances: Mutex::new(Vec::new()),
            group_instance_fetches: AtomicUsize::new(0),
            roster_rows: Mutex::new(Vec::new()),
            roster_fetches: AtomicUsize::new(0),
        }
    }

    fn set_roster_rows(&self, rows: Vec<Value>) {
        *self
            .roster_rows
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = rows;
    }

    fn roster_fetches(&self) -> usize {
        self.roster_fetches.load(Ordering::SeqCst)
    }

    fn set_group_instances(&self, rows: Vec<Value>) {
        *self
            .group_instances
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = rows;
    }

    fn group_instance_fetches(&self) -> usize {
        self.group_instance_fetches.load(Ordering::SeqCst)
    }

    fn runs(&self) -> usize {
        self.runs.load(Ordering::SeqCst)
    }

    fn set_profile(&self, user_id: &str, profile: Value) {
        self.profiles
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .insert(user_id.to_string(), profile);
    }

    fn profile_fetches(&self) -> Vec<String> {
        self.profile_fetches
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    /// 某个用户的补拉请求次数（好友补拉与自身档案补拉走同一个端口）。
    fn profile_fetches_for(&self, user_id: &str) -> Vec<String> {
        self.profile_fetches()
            .into_iter()
            .filter(|fetched| fetched == user_id)
            .collect()
    }

    /// 让指定用户的下一次补拉在返回前等待信号；返回放行句柄。
    fn hold_next_profile_fetch_for(&self, user_id: &str) -> tokio::sync::oneshot::Sender<()> {
        let (gate_tx, gate_rx) = tokio::sync::oneshot::channel();
        self.profile_gates
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .insert(user_id.to_string(), gate_rx);
        gate_tx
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
                    emit(&sink, generation, &session, value);
                    wait_for_cancel(cancel_rx, generation).await;
                    RealtimeTransportTermination::Stopped
                }
                ScriptStep::EmitManyAndWait(values) => {
                    sink.handle_realtime_transport_status(
                        generation,
                        0,
                        &session,
                        RealtimeWsStatus::Connected,
                    );
                    for value in values {
                        emit(&sink, generation, &session, value);
                    }
                    wait_for_cancel(cancel_rx, generation).await;
                    RealtimeTransportTermination::Stopped
                }
                ScriptStep::EmitAfterDelayAndWait { delay, values } => {
                    sink.handle_realtime_transport_status(
                        generation,
                        0,
                        &session,
                        RealtimeWsStatus::Connected,
                    );
                    tokio::time::sleep(delay).await;
                    for value in values {
                        emit(&sink, generation, &session, value);
                    }
                    wait_for_cancel(cancel_rx, generation).await;
                    RealtimeTransportTermination::Stopped
                }
            }
        })
    }

    fn fetch_user_profile(
        &self,
        _account: SecondaryRealtimeAccount,
        user_id: String,
    ) -> SecondaryRealtimeProfileFuture {
        self.profile_fetches
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(user_id.clone());
        // future 必须 'static：把共享状态与闸门都克隆进来。
        let profiles = Arc::clone(&self.profiles);
        let gate = self
            .profile_gates
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(&user_id);
        Box::pin(async move {
            if let Some(gate) = gate {
                let _ = gate.await;
            }
            profiles
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .get(&user_id)
                .cloned()
                .ok_or_else(|| {
                    vrcx_0_application_core::Error::Custom(format!("no test profile for {user_id}"))
                })
        })
    }

    fn group_instances(
        &self,
        _account: SecondaryRealtimeAccount,
    ) -> super::SecondaryGroupInstancesFuture {
        self.group_instance_fetches.fetch_add(1, Ordering::SeqCst);
        let rows = self
            .group_instances
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        Box::pin(async move {
            Ok(BackgroundGroupInstancesRefresh {
                instances: rows.into_iter().map(RawJson::from).collect(),
                fetched_at: "2026-12-10T00:00:00Z".into(),
            })
        })
    }

    fn friend_roster(
        &self,
        _account: SecondaryRealtimeAccount,
    ) -> SecondaryRealtimeFriendRosterFuture {
        self.roster_fetches.fetch_add(1, Ordering::SeqCst);
        let rows = self
            .roster_rows
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        Box::pin(async move { Ok(rows) })
    }
}

fn emit(
    sink: &Arc<dyn RealtimeMessageSink>,
    generation: u64,
    session: &RealtimeSessionContext,
    value: Value,
) {
    let payload = RealtimeWsMessagePayload {
        raw: value.to_string(),
        json: value,
        received_at: "2026-12-09T01:02:03.000Z".into(),
    };
    sink.handle_realtime_ws_message(generation, 0, session, &payload);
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
    build_harness(input, sync_trigger, None, Duration::ZERO)
}

/// 自身档案补拉节流窗口更短的 harness（真实 60s 窗口测试等不起）。
fn harness_with_self_profile_throttle(
    input: impl IntoIterator<Item = ScriptStep>,
    throttle: Duration,
) -> Harness {
    build_harness(input, None, Some(throttle), Duration::ZERO)
}

/// 连接时全量名册刷新带节流的 harness（测「30 秒内重连不重复拉名册」）。
fn harness_with_roster_refresh_interval(
    input: impl IntoIterator<Item = ScriptStep>,
    interval: Duration,
) -> Harness {
    build_harness(input, None, None, interval)
}

fn build_harness(
    input: impl IntoIterator<Item = ScriptStep>,
    sync_trigger: Option<Arc<dyn SecondaryRealtimeSyncTrigger>>,
    self_profile_throttle: Option<Duration>,
    roster_refresh_interval: Duration,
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
    .with_reconnect_backoff(Duration::from_millis(5), Duration::from_millis(20))
    // 群组实例轮询在测试里用 50ms 节奏：真实 300s 节奏下测试无法观察
    // 「停通道后循环自灭」。
    .with_group_instance_interval(Duration::from_millis(50))
    // 连接时的全量名册刷新默认不节流（每个 Connected 都刷新）：绝大多数
    // 测试不设名册，刷新是空转、不产生事件；需要验证节流的测试另行注入。
    .with_roster_refresh_interval(roster_refresh_interval);
    if let Some(sync_trigger) = sync_trigger {
        deps = deps.with_sync_trigger(sync_trigger);
    }
    if let Some(throttle) = self_profile_throttle {
        deps = deps.with_self_profile_refresh_throttle(throttle);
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
            friend_number: 0,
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
            friend_number: 0,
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
fn second_realtime_channel_default_follows_the_platform_and_respects_explicit_keys() {
    let config = MemoryConfigStore::default();
    let platform_default = super::account_realtime_channel_default_enabled();

    // 键缺失：桌面默认开第二通道（历史行为），安卓默认关（只做温备轮询）。
    assert_eq!(platform_default, !cfg!(target_os = "android"));
    assert_eq!(
        super::account_realtime_channel_enabled(&config, OWNER, platform_default)
            .expect("read channel switch"),
        platform_default
    );

    // 显式写入在两个平台语义一致（true = 开，不管是哪个默认值）。
    config
        .set_bool(ENABLED_KEY, true)
        .expect("enable the channel");
    assert!(
        super::account_realtime_channel_enabled(&config, OWNER, false)
            .expect("read channel switch")
    );
    assert!(
        super::account_realtime_channel_enabled(&config, OWNER, true).expect("read channel switch")
    );
    config
        .set_bool(ENABLED_KEY, false)
        .expect("disable the channel");
    assert!(
        !super::account_realtime_channel_enabled(&config, OWNER, platform_default)
            .expect("read channel switch")
    );

    // 空 user id 永远不会启用通道。
    assert!(
        !super::account_realtime_channel_enabled(&config, " ", platform_default)
            .expect("read empty switch")
    );
}

#[test]
fn account_sync_mode_reads_the_raw_key_state() {
    use super::AccountSyncMode;

    let config = MemoryConfigStore::default();
    let missing = if super::account_realtime_channel_default_enabled() {
        AccountSyncMode::Realtime
    } else {
        AccountSyncMode::PollingOnly
    };

    // 键缺失：桌面 = 实时；安卓 = 仅轮询（省电默认）。
    assert_eq!(
        super::account_sync_mode_from_config(&config, OWNER, false).expect("read mode"),
        missing
    );
    // 活跃账号（提供内部会话）键缺失：永远实时——它走主通道。
    assert_eq!(
        super::account_sync_mode_from_config(&config, OWNER, true).expect("read mode"),
        AccountSyncMode::Realtime
    );

    // 显式落库值在两个平台语义一致。
    config
        .set_bool(ENABLED_KEY, true)
        .expect("enable the account");
    assert_eq!(
        super::account_sync_mode_from_config(&config, OWNER, false).expect("read mode"),
        AccountSyncMode::Realtime
    );
    config
        .set_bool(ENABLED_KEY, false)
        .expect("disable the account");
    assert_eq!(
        super::account_sync_mode_from_config(&config, OWNER, true).expect("read mode"),
        AccountSyncMode::Off
    );

    // 空 user id = 停用（与 `account_realtime_enabled` 的空 id 语义一致）。
    assert_eq!(
        super::account_sync_mode_from_config(&config, " ", false).expect("read empty mode"),
        AccountSyncMode::Off
    );
}

#[test]
fn account_sync_mode_strings_round_trip() {
    use super::AccountSyncMode;

    for mode in [
        AccountSyncMode::Realtime,
        AccountSyncMode::PollingOnly,
        AccountSyncMode::Off,
    ] {
        assert_eq!(AccountSyncMode::parse(mode.as_str()), Some(mode));
    }
    assert_eq!(AccountSyncMode::parse("nope"), None);
    assert_eq!(AccountSyncMode::parse(""), None);
}

#[tokio::test]
async fn set_account_sync_mode_writes_true_removes_the_key_and_writes_false() {
    use super::AccountSyncMode;

    let harness = harness([ScriptStep::Wait]);

    // 实时：写 true 并立刻启动第二通道。
    assert_eq!(
        harness
            .runtime
            .set_account_sync_mode(OWNER, AccountSyncMode::Realtime)
            .expect("set realtime"),
        AccountSyncMode::Realtime
    );
    assert_eq!(
        harness
            .config
            .get_raw(ENABLED_KEY)
            .expect("read raw")
            .as_deref(),
        Some("true")
    );
    wait_until(
        || channel_running(&harness.runtime, OWNER),
        "channel starts",
    )
    .await;

    // 省电：**删键**（温备 worker 仍当它在线）并停掉第二通道。
    assert_eq!(
        harness
            .runtime
            .set_account_sync_mode(OWNER, AccountSyncMode::PollingOnly)
            .expect("set polling"),
        AccountSyncMode::PollingOnly
    );
    assert_eq!(harness.config.get_raw(ENABLED_KEY).expect("read raw"), None);
    assert!(!channel_running(&harness.runtime, OWNER));

    // 停用：写 false（温备 worker 整轮跳过该账号）。
    harness
        .runtime
        .set_account_sync_mode(OWNER, AccountSyncMode::Off)
        .expect("set off");
    assert_eq!(
        harness
            .config
            .get_raw(ENABLED_KEY)
            .expect("read raw")
            .as_deref(),
        Some("false")
    );

    // 空 user id 直接报错，不写任何键。
    assert!(harness
        .runtime
        .set_account_sync_mode(" ", AccountSyncMode::Realtime)
        .is_err());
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
    // 等待条件必须覆盖内容：只等「快照存在」时，高负载下可能先拿到连接建立时
    // 建的空快照（location 为空），下面的断言就会偶发失败（全量并行跑时出现过）。
    wait_until(
        || {
            harness
                .runtime
                .presence_snapshot(OWNER)
                .is_some_and(|presence| {
                    presence.state == "online"
                        && presence.location == "wrld_1:1"
                        && presence.world_id == "wrld_1"
                })
        },
        "connected presence snapshot with own location",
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

/// 主通道会触发档案补拉的那种 WS 事件：带 `user` 对象但没有在线位置证据
/// （`friend-location` 的 offline 被判定为 NotInGame，refetch_hint = true）。
fn friend_profile_signal_event() -> Value {
    json!({
        "type": "friend-location",
        "content": {
            "userId": "usr_friend",
            "location": "offline",
            "user": {
                "id": "usr_friend",
                "displayName": "Friend",
                "state": "online",
                "status": "join me"
            }
        }
    })
}

fn stale_roster_profile() -> String {
    json!({
        "statusDescription": "old signature",
        "bannerUrl": "https://images.example/old-banner.png",
        "bannerType": "userBanner",
        "iconFrame": "old-frame"
    })
    .to_string()
}

fn fetched_friend_profile() -> Value {
    json!({
        "id": "usr_friend",
        "displayName": "Friend",
        "state": "online",
        "location": "wrld_9:9",
        "status": "join me",
        "statusDescription": "fresh signature",
        "bannerUrl": "https://images.example/new-banner.png",
        "bannerType": "userBanner",
        "iconFrame": "new-frame",
        "nameplateEffect": "new-nameplate",
        "profileEffect": "new-effect",
        "iconUrl": "https://images.example/new-icon.png",
        "ageVerified": true,
        "allowAvatarCopying": false,
        "badges": [{ "badgeId": "bdg_1" }]
    })
}

fn roster_row(profile_json: Option<String>) -> SecondaryRealtimeRosterRow {
    SecondaryRealtimeRosterRow {
        user_id: "usr_friend".into(),
        display_name: "Friend".into(),
        trust_level: "Known User".into(),
        friend_number: 0,
        profile_json,
    }
}

fn upserted_profiles(harness: &Harness) -> Vec<Value> {
    harness
        .store
        .writes()
        .into_iter()
        .flat_map(|(_, batch)| batch.friend_log_upserts)
        .filter(|upsert| upsert.target_user_id == "usr_friend")
        .filter_map(|upsert| {
            upsert
                .profile_json
                .as_deref()
                .and_then(|profile| serde_json::from_str::<Value>(profile).ok())
        })
        .collect()
}

#[tokio::test]
async fn profile_refetches_are_throttled_per_user() {
    // 同一批事件里两条档案信号：第一条安排补拉，第二条命中 10 秒节流。
    let harness = harness([ScriptStep::EmitManyAndWait(vec![
        friend_profile_signal_event(),
        friend_profile_signal_event(),
    ])]);
    harness.store.seed_roster(OWNER, vec![roster_row(None)]);
    harness
        .remote
        .set_profile("usr_friend", fetched_friend_profile());
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || !harness.remote.profile_fetches_for("usr_friend").is_empty(),
        "first profile refetch",
    )
    .await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(
        harness.remote.profile_fetches_for("usr_friend"),
        vec!["usr_friend".to_string()],
        "same friend must not be refetched twice within the throttle window"
    );

    harness.runtime.stop_all();
}

#[tokio::test]
async fn refetched_profile_replaces_the_roster_profile_and_projects_with_owner() {
    let harness = harness([ScriptStep::EmitAndWait(friend_profile_signal_event())]);
    harness
        .store
        .seed_roster(OWNER, vec![roster_row(Some(stale_roster_profile()))]);
    harness
        .remote
        .set_profile("usr_friend", fetched_friend_profile());
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || {
            upserted_profiles(&harness)
                .iter()
                .any(|profile| profile["statusDescription"] == json!("fresh signature"))
        },
        "refetched profile persisted",
    )
    .await;

    // 补拉拿到的是完整档案：旧档案的键被整份替换，新装扮字段全部落库。
    let profile = upserted_profiles(&harness)
        .into_iter()
        .find(|profile| profile["statusDescription"] == json!("fresh signature"))
        .expect("full profile upsert");
    assert_eq!(
        profile["bannerUrl"],
        json!("https://images.example/new-banner.png")
    );
    assert_eq!(profile["iconFrame"], json!("new-frame"));
    assert_eq!(profile["nameplateEffect"], json!("new-nameplate"));
    assert_eq!(profile["profileEffect"], json!("new-effect"));
    assert_eq!(profile["badges"][0]["badgeId"], json!("bdg_1"));
    assert_ne!(
        profile["statusDescription"],
        json!("old signature"),
        "the stale profile must be fully replaced"
    );

    // 前端行内档案实时更新：投影 owner = 通道账号、generation = 通道代，
    // 补丁带新档案字段。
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
                        && event.payload["patches"].as_array().is_some_and(|patches| {
                            patches.iter().any(|patch| {
                                patch["userId"] == json!("usr_friend")
                                    && patch["record"]["statusDescription"]
                                        == json!("fresh signature")
                            })
                        })
                })
        },
        "refetched profile friend projection",
    )
    .await;

    harness.runtime.stop_all();
}

#[tokio::test]
async fn stopping_the_channel_discards_an_in_flight_profile_refetch() {
    let harness = harness([ScriptStep::EmitAndWait(friend_profile_signal_event())]);
    harness
        .store
        .seed_roster(OWNER, vec![roster_row(Some(stale_roster_profile()))]);
    harness
        .remote
        .set_profile("usr_friend", fetched_friend_profile());
    let gate = harness.remote.hold_next_profile_fetch_for("usr_friend");
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || !harness.remote.profile_fetches_for("usr_friend").is_empty(),
        "refetch in flight",
    )
    .await;
    // WS 事件本身的落库已经完成；补拉还在闸门后面。
    let writes_before_stop = harness.store.write_count();

    harness.runtime.stop_all();
    let _ = gate.send(());
    tokio::time::sleep(Duration::from_millis(100)).await;

    assert_eq!(
        harness.store.write_count(),
        writes_before_stop,
        "an in-flight refetch must not write after the channel stopped"
    );
    assert!(
        upserted_profiles(&harness)
            .iter()
            .all(|profile| profile["statusDescription"] != json!("fresh signature")),
        "a stale refetch must not leak into the roster"
    );
}

/// 分组顺序来源的测试实现：按账号返回一条可预测的顺序。
struct TestGroupOrderSource;

impl SecondaryGroupOrderSource for TestGroupOrderSource {
    fn group_order(&self, user_id: &str) -> Vec<String> {
        vec![format!("grp_for_{user_id}")]
    }
}

#[tokio::test]
async fn group_instances_are_polled_per_account_and_projected_with_the_owner() {
    let harness = harness([ScriptStep::Wait]);
    harness.remote.set_group_instances(vec![json!({
        "id": "inst_1",
        "location": "wrld_1:1~group(grp_a)",
        "world": { "name": "World One" },
        "group": { "id": "grp_a", "name": "Group A" },
    })]);
    harness
        .runtime
        .set_group_order_source(Arc::new(TestGroupOrderSource));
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
                    event.name == "runtimeGroupInstancesProjection"
                        && event.payload["status"] == "ready"
                        && event.payload["userId"] == OWNER
                        && event.payload["instances"][0]["id"] == "inst_1"
                        && event.payload["groupOrder"][0] == "grp_for_usr_other"
                })
        },
        "owner-scoped group instance projection",
    )
    .await;
    wait_until(
        || harness.remote.group_instance_fetches() >= 2,
        "second group instance poll",
    )
    .await;
    assert!(
        harness.remote.group_instance_fetches() >= 2,
        "轮询在首轮之后继续按间隔重复"
    );

    // 停通道后循环自灭：允许一个在途请求，但之后不再增长。
    harness.runtime.stop_all();
    wait_until(
        || !channel_running(&harness.runtime, OWNER),
        "channel stopped",
    )
    .await;
    let after_stop = harness.remote.group_instance_fetches();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        harness.remote.group_instance_fetches() <= after_stop + 1,
        "channel stop must end the group instance loop"
    );
}

#[tokio::test]
async fn self_update_emits_an_owner_scoped_projection_only_when_the_snapshot_changes() {
    let event = json!({
        "type": "user-update",
        "content": {
            "userId": OWNER,
            "user": {
                "id": OWNER,
                "state": "active",
                "status": "join me",
                "statusDescription": "hello",
                "location": "wrld_2:2",
                "worldId": "wrld_2",
                "worldName": "World Two"
            }
        }
    });
    // 同一条事件投递两次：第二次快照没有变化，不应再产生投影。
    let harness = harness([ScriptStep::EmitManyAndWait(vec![event.clone(), event])]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    // 自己累计事件（wait_until 会反复调用，不能把 drain 掉的事件丢掉）。
    let mut seen = Vec::new();
    wait_until(
        || {
            seen.extend(harness.event_bus.take_events_for_test());
            seen.iter().any(|event| {
                event.name == "secondarySelfUpdate"
                    && event.payload["ownerUserId"] == OWNER
                    && event.payload["state"] == "active"
                    && event.payload["status"] == "join me"
                    && event.payload["statusDescription"] == "hello"
                    && event.payload["worldId"] == "wrld_2"
                    && event.payload["worldName"] == "World Two"
            })
        },
        "secondary self update projection",
    )
    .await;

    // 给第二批投递留出时间后统计：重复事件不应产生第二条投影。
    tokio::time::sleep(Duration::from_millis(100)).await;
    seen.extend(harness.event_bus.take_events_for_test());
    let count = seen
        .iter()
        .filter(|event| event.name == "secondarySelfUpdate" && event.payload["worldId"] == "wrld_2")
        .count();
    assert_eq!(count, 1, "同一快照的重复事件不再产生投影");
    // 连接成功本身也会投一次（空快照 → online），与主通道「连接即在线」一致。
    assert!(
        seen.iter().any(|event| {
            event.name == "secondarySelfUpdate"
                && event.payload["ownerUserId"] == OWNER
                && event.payload["state"] == "online"
                && event.payload["worldId"] == ""
        }),
        "连接成功即在线证据也要投影"
    );
    harness.runtime.stop_all();
}

/// 该账号自己的完整档案（`GET /users/{self}` 的载荷，带全套装扮字段）。
fn own_fetched_profile() -> Value {
    json!({
        "id": OWNER,
        "displayName": "Other",
        // 档案里的在场字段比 WS 旧：不能覆盖实时状态。
        "state": "offline",
        "status": "join me",
        "statusDescription": "own signature",
        "iconFrame": "self-frame",
        "nameplateEffect": "self-nameplate",
        "profileEffect": "self-effect",
        "bannerUrl": "https://images.example/self-banner.png",
        "bannerType": "userBanner",
        "bannerColor": "aabbcc",
        "iconUrl": "https://images.example/self-icon.png",
        "badges": [{ "badgeId": "bdg_self" }]
    })
}

fn own_user_update_event() -> Value {
    json!({
        "type": "user-update",
        "content": {
            "userId": OWNER,
            "user": {
                "id": OWNER,
                "state": "online",
                "status": "active",
                "location": "wrld_3:3"
            }
        }
    })
}

#[tokio::test]
async fn channel_connect_fetches_the_own_profile_and_projects_the_decoration() {
    let harness = harness([ScriptStep::Wait]);
    harness.remote.set_profile(OWNER, own_fetched_profile());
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
                    event.name == "secondarySelfUpdate"
                        && event.payload["ownerUserId"] == OWNER
                        && event.payload["iconFrame"] == "self-frame"
                        && event.payload["nameplateEffect"] == "self-nameplate"
                        && event.payload["profileEffect"] == "self-effect"
                        && event.payload["bannerUrl"] == "https://images.example/self-banner.png"
                        && event.payload["bannerType"] == "userBanner"
                        && event.payload["bannerColor"] == "aabbcc"
                        && event.payload["iconUrl"] == "https://images.example/self-icon.png"
                        && event.payload["badges"][0]["badgeId"] == "bdg_self"
                })
        },
        "self profile decoration projection",
    )
    .await;

    // 连接成功只拉一次（时间戳在排程时写入，失败也不会重试风暴）。
    assert_eq!(
        harness.remote.profile_fetches_for(OWNER),
        vec![OWNER.to_string()]
    );
    // 聚合命令的数据源（在场快照）也带上了装扮；档案里的旧在场字段没有覆盖它。
    let presence = harness
        .runtime
        .presence_snapshot(OWNER)
        .expect("presence snapshot");
    assert_eq!(presence.icon_frame.as_deref(), Some("self-frame"));
    assert_eq!(presence.banner_color.as_deref(), Some("aabbcc"));
    assert_eq!(
        presence.state, "online",
        "档案里的 offline 不能覆盖实时在线"
    );
    assert!(presence.location.is_empty());

    harness.runtime.stop_all();
}

#[tokio::test]
async fn channel_connect_records_the_own_profile_bio_under_the_secondary_owner() {
    let mut profile = own_fetched_profile();
    profile["bio"] = json!("own bio");
    let harness = harness([ScriptStep::Wait]);
    harness.remote.set_profile(OWNER, profile);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || {
            harness.store.writes().iter().any(|(owner, batch)| {
                owner.as_str() == OWNER && !batch.self_profile_observations.is_empty()
            })
        },
        "self profile bio observation",
    )
    .await;

    let writes = harness.store.writes();
    let observations = writes
        .iter()
        .filter(|(owner, _)| owner.as_str() == OWNER)
        .flat_map(|(_, batch)| batch.self_profile_observations.iter())
        .collect::<Vec<_>>();
    assert_eq!(observations.len(), 1);
    assert_eq!(observations[0].field, SelfProfileField::Bio);
    assert_eq!(observations[0].value, "own bio");
    assert!(!observations[0].observed_at.is_empty());

    harness.runtime.stop_all();
}

#[tokio::test]
async fn own_user_update_within_the_throttle_window_does_not_refetch_the_profile() {
    // 连接拉一次；紧接着两条自身 user-update 都落在节流窗口内：不再补拉。
    // 窗口取 1s（远大于事件投递时延），避免调度抖动把事件推到窗口外。
    let harness = harness_with_self_profile_throttle(
        [ScriptStep::EmitManyAndWait(vec![
            own_user_update_event(),
            own_user_update_event(),
        ])],
        Duration::from_secs(1),
    );
    harness.remote.set_profile(OWNER, own_fetched_profile());
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || !harness.remote.profile_fetches_for(OWNER).is_empty(),
        "connect self profile fetch",
    )
    .await;
    tokio::time::sleep(Duration::from_millis(100)).await;

    assert_eq!(
        harness.remote.profile_fetches_for(OWNER),
        vec![OWNER.to_string()],
        "节流窗口内的自身 user-update 不再补拉档案"
    );

    harness.runtime.stop_all();
}

#[tokio::test]
async fn own_user_update_after_the_throttle_window_refetches_the_profile() {
    // 节流窗口 100ms，事件在连接 250ms 后才到：触发第二次自身档案补拉。
    let harness = harness_with_self_profile_throttle(
        [ScriptStep::EmitAfterDelayAndWait {
            delay: Duration::from_millis(250),
            values: vec![own_user_update_event()],
        }],
        Duration::from_millis(100),
    );
    harness.remote.set_profile(OWNER, own_fetched_profile());
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || harness.remote.profile_fetches_for(OWNER).len() >= 2,
        "self profile refetch after the throttle window",
    )
    .await;

    harness.runtime.stop_all();
}

#[tokio::test]
async fn stopping_the_channel_discards_an_in_flight_self_profile_fetch() {
    let harness = harness([ScriptStep::Wait]);
    harness.remote.set_profile(OWNER, own_fetched_profile());
    let gate = harness.remote.hold_next_profile_fetch_for(OWNER);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || !harness.remote.profile_fetches_for(OWNER).is_empty(),
        "self profile fetch in flight",
    )
    .await;

    harness.runtime.stop_all();
    let _ = gate.send(());
    tokio::time::sleep(Duration::from_millis(100)).await;

    let seen = harness.event_bus.take_events_for_test();
    assert!(
        seen.iter()
            .all(|event| event.payload.get("iconFrame").is_none()),
        "停通道后回来的自身档案不得再投影（换代丢弃）"
    );
    assert!(
        harness.runtime.presence_snapshot(OWNER).is_none(),
        "通道停止后在场快照清空，装扮也一起丢弃"
    );
}

fn roster_friend(id: &str, name: &str, platform: &str, location: &str) -> Value {
    json!({
        "id": id,
        "displayName": name,
        "username": name.to_lowercase(),
        "platform": platform,
        "location": location,
        "currentAvatarThumbnailImageUrl": format!("https://images.example/{id}-thumb.png"),
    })
}

#[tokio::test]
async fn connect_refreshes_the_full_roster_projects_every_friend_and_stores_three_buckets() {
    let harness = harness([ScriptStep::Wait]);
    harness.remote.set_roster_rows(vec![
        // 在线（在游戏中）。
        roster_friend("usr_game", "Game", "standalonewindows", "wrld_a:1"),
        // 在线但不在游戏里：必须有 active 档。
        roster_friend("usr_web", "Web", "web", ""),
        // 之前在线、现在已离线：必须被纠正（不能只补新增）。
        roster_friend("usr_off", "Off", "", "offline"),
        // 自己不进名册。
        roster_friend(OWNER, "Owner", "web", ""),
    ]);
    // 库里已知 usr_game 这次会话的起点：连接刷新投影必须带上它（否则整批
    // 刷新会把前端已有的 onlineSinceMs 覆写成 null，排序丢失）。
    harness
        .store
        .seed_online_since(&[("usr_game", 1_700_000_000_000)]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(
        || harness.remote.roster_fetches() == 1,
        "connect-time roster fetch",
    )
    .await;

    // 落库口径：三档快照（active / online / offline），owner = 通道账号。
    wait_until(
        || {
            harness
                .store
                .presence_states
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .iter()
                .any(|(owner, rows)| owner == OWNER && rows.len() == 3)
        },
        "presence snapshot rows",
    )
    .await;
    let (owner, rows) = harness
        .store
        .presence_states
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .iter()
        .find(|(owner, rows)| owner == OWNER && rows.len() == 3)
        .cloned()
        .expect("presence snapshot write");
    assert_eq!(owner, OWNER);
    let state_of = |user_id: &str| {
        rows.iter()
            .find(|row| row.user_id == user_id)
            .map(|row| row.state.as_str())
            .unwrap_or_default()
    };
    assert_eq!(state_of("usr_game"), "online");
    assert_eq!(state_of("usr_web"), "active");
    assert_eq!(state_of("usr_off"), "offline");
    assert!(
        rows.iter().all(|row| row.user_id != OWNER),
        "自己不进好友名册"
    );
    let web_row = rows
        .iter()
        .find(|row| row.user_id == "usr_web")
        .expect("web row");
    assert_eq!(web_row.platform, "web");

    // 投影：一次覆盖全部好友（含离线纠正），owner = 通道账号。
    let mut seen = Vec::new();
    wait_until(
        || {
            seen.extend(harness.event_bus.take_events_for_test());
            seen.iter().any(|event| {
                event.name == "realtimeFriendProjection"
                    && event.payload["ownerUserId"] == OWNER
                    && event.payload["patches"]
                        .as_array()
                        .is_some_and(|patches| patches.len() == 3)
            })
        },
        "full friend projection",
    )
    .await;
    let patches = seen
        .iter()
        .filter(|event| {
            event.name == "realtimeFriendProjection" && event.payload["ownerUserId"] == OWNER
        })
        .flat_map(|event| {
            event.payload["patches"]
                .as_array()
                .cloned()
                .unwrap_or_default()
        })
        .collect::<Vec<_>>();
    let patch_of = |user_id: &str| {
        patches
            .iter()
            .find(|patch| patch["userId"] == user_id)
            .unwrap_or_else(|| panic!("patch for {user_id}"))
    };
    assert_eq!(patch_of("usr_web")["presence"]["view"]["kind"], "active");
    assert_eq!(patch_of("usr_game")["presence"]["view"]["kind"], "online");
    assert_eq!(
        patch_of("usr_game")["presence"]["view"]["place"]["location"]["tag"],
        "wrld_a:1"
    );
    assert_eq!(
        patch_of("usr_game")["presence"]["view"]["onlineSinceMs"],
        1_700_000_000_000_i64,
        "库里已知的在线起点必须进投影"
    );
    assert!(
        patch_of("usr_game")["presence"]["view"]
            .get("onlineSinceLowerBound")
            .is_none(),
        "库内确切起点不标记为下界"
    );
    assert!(
        patch_of("usr_web")["presence"]["view"]
            .get("onlineSinceMs")
            .is_none(),
        "active 档没有起点字段"
    );
    assert_eq!(patch_of("usr_off")["presence"]["view"]["kind"], "offline");
    assert_eq!(
        patch_of("usr_off")["record"]["displayName"],
        "Off",
        "未知好友也要带最小可渲染字段"
    );

    harness.runtime.stop_all();
}

/// 全量刷新投影的起点规则：有库内确切记录用确切，否则用本轮刷新时刻并标记下界。
#[test]
fn roster_projection_patches_carry_online_since_only_for_known_online_friends() {
    const NOW_MS: i64 = 1_800_000_000_000;
    let entries = [
        roster_friend("usr_game", "Game", "standalonewindows", "wrld_a:1"),
        // 在线但库里没有起点（例如本账号离线期间好友重新上线）。
        roster_friend("usr_new", "New", "android", "wrld_b:2"),
        roster_friend("usr_web", "Web", "web", ""),
        // 离线行带 API 的最后活跃 / 最后登录：排序字段必须透出。
        json!({
            "id": "usr_off",
            "displayName": "Off",
            "username": "off",
            "platform": "",
            "location": "offline",
            "last_activity": "2026-12-01T00:00:00.000Z",
            "last_login": "2026-11-30T00:00:00.000Z",
        }),
    ];
    let online_since = HashMap::from([
        ("usr_game".to_string(), 1_700_000_000_000_i64),
        // 离线好友就算表里误带起点也不能进视图。
        ("usr_off".to_string(), 42_i64),
    ]);
    let patches = super::roster_projection_patches(&entries, OWNER, &online_since, NOW_MS);
    assert_eq!(patches.len(), 4);
    let patch_of = |user_id: &str| {
        patches
            .iter()
            .find(|patch| patch.user_id == user_id)
            .unwrap_or_else(|| panic!("patch for {user_id}"))
    };
    assert!(matches!(
        &patch_of("usr_game").presence.view,
        PresenceView::Online {
            online_since_ms: Some(1_700_000_000_000),
            online_since_lower_bound: false,
            place,
            ..
        } if place.location.tag == "wrld_a:1"
    ));
    assert!(matches!(
        &patch_of("usr_new").presence.view,
        PresenceView::Online {
            online_since_ms: Some(NOW_MS),
            online_since_lower_bound: true,
            ..
        }
    ));
    assert!(matches!(
        &patch_of("usr_web").presence.view,
        PresenceView::Active { .. }
    ));
    assert!(matches!(
        &patch_of("usr_off").presence.view,
        PresenceView::Offline { since_ms: None }
    ));
    assert_eq!(
        patch_of("usr_off").record.last_activity.as_str(),
        Some("2026-12-01T00:00:00.000Z")
    );
    assert_eq!(
        patch_of("usr_off").record.last_login.as_str(),
        Some("2026-11-30T00:00:00.000Z")
    );
    // REST 行没带这两个键时不写空串（保持「缺失」语义）。
    assert!(patch_of("usr_game").record.last_activity.is_missing());
    assert!(patch_of("usr_game").record.last_login.is_missing());
}

#[tokio::test]
async fn connect_roster_refresh_is_throttled_across_rapid_reconnects() {
    // 一小时节流窗口：第一次连上刷新，第二次重连必须跳过。
    let harness = harness_with_roster_refresh_interval(
        [ScriptStep::UnexpectedExit, ScriptStep::Wait],
        Duration::from_secs(3600),
    );
    harness.remote.set_roster_rows(vec![roster_friend(
        "usr_game", "Game", "android", "wrld_a:1",
    )]);
    harness
        .config
        .set_bool(ENABLED_KEY, true)
        .expect("enable switch");

    assert!(harness.runtime.start_account(OWNER));
    wait_until(|| harness.remote.runs() >= 2, "reconnect").await;
    wait_until(
        || harness.remote.roster_fetches() == 1,
        "exactly one roster fetch",
    )
    .await;
    // 给第二次 Connected 一点时间：如果节流失效，这里会变成 2。
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(
        harness.remote.roster_fetches(),
        1,
        "快速重连不该重复拉全量名册"
    );

    harness.runtime.stop_all();
}

#[tokio::test]
async fn ws_presence_changes_are_written_into_the_presence_snapshot() {
    let harness = harness([ScriptStep::EmitAndWait(friend_online_event())]);
    harness.store.seed_roster(
        OWNER,
        vec![SecondaryRealtimeRosterRow {
            user_id: "usr_friend".into(),
            display_name: "Friend".into(),
            trust_level: "Known User".into(),
            friend_number: 0,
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
                .store
                .presence_states
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .iter()
                .any(|(owner, rows)| {
                    owner == OWNER
                        && rows.iter().any(|row| {
                            row.user_id == "usr_friend"
                                && row.state == "online"
                                && row.location == "wrld_1:1"
                        })
                })
        },
        "WS presence snapshot write",
    )
    .await;

    harness.runtime.stop_all();
}
