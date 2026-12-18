use std::collections::{hash_map::Entry, HashMap, HashSet};
use std::sync::{Arc, Mutex, Weak};

use vrcx_0_application::auth::AuthCredentialStore;
use vrcx_0_application::social::{RoomMutualCountsAuthScopeObserver, RoomMutualCountsRuntime};
use vrcx_0_application_activity::notification::{
    extract_file_version, fallback_file_version, reload_activity_router,
    CachedNotificationUserImageResolver, NotificationDoNotDisturbSlot, NotificationRemoteFuture,
    NotificationResolver,
};
use vrcx_0_application_activity::{ActivityRouter, ActivitySink, ActivitySinkRegistry};
use vrcx_0_application_core::{
    ConfigStore, HostSessionRuntime, ImageCache, RuntimeAuthScope, RuntimeEventBus, TaskSupervisor,
    WebClient, WorldCache,
};
use vrcx_0_application_game::{
    GameLogSideEffectEvent, GameLogSideEffectObserver, NowPlayingSnapshot, NowPlayingStore,
    RuntimeSnapshot, RuntimeSnapshotStore,
};
use vrcx_0_application_realtime::{
    FriendProjection, FriendProjectionObserver, RealtimeHostRuntime,
    RealtimeNotificationProjectionObserverRegistry,
};
use vrcx_0_core::files::extract_file_id;
use vrcx_0_core::friends::StateBucket;
use vrcx_0_host_desktop::tts::{SystemTtsEngine, TtsEngine};
#[cfg(any(windows, target_os = "linux"))]
use vrcx_0_overlay_runtime::VrOverlayRuntimeServices;
use vrcx_0_persistence::DatabaseService;

use crate::chatbox::ChatboxRuntime;
use crate::game_isolation::GameIsolationRuntime;
use crate::heart_rate::HeartRateRuntime;
use crate::host_actions::RuntimeHost;
use crate::notification::{
    migrate_legacy_overlay_notification_keys, seed_hmd_notifications_default, DesktopNotifier,
    DesktopNotifierSlot, LocalNotificationPolicy, NotificationDispatcher,
    NotificationDispatcherDeps, NotificationDoNotDisturbRuntime, RealtimeNotificationIndicator,
};
use crate::privacy_lock::PrivacyLockRuntime;

const AVATAR_PREFETCH_MAX_PATCHES: usize = 8;

pub(crate) struct DesktopRuntimeServicesDeps {
    pub db: Arc<DatabaseService>,
    pub web: Arc<WebClient>,
    pub image_cache: Arc<ImageCache>,
    pub config: Arc<dyn ConfigStore>,
    pub notification_resolver: Arc<NotificationResolver>,
    pub auth_credentials: Arc<dyn AuthCredentialStore>,
    pub auth_scope: RuntimeAuthScope,
    pub session: HostSessionRuntime,
    pub world_cache: Arc<WorldCache>,
    pub tasks: TaskSupervisor,
    pub event_bus: RuntimeEventBus,
    pub activity_router: ActivityRouter,
    pub activity_sinks: ActivitySinkRegistry,
    pub notification_projection_observers: RealtimeNotificationProjectionObserverRegistry,
    pub notification_do_not_disturb_slot: NotificationDoNotDisturbSlot,
}

pub struct DesktopRuntimeServices {
    web: Arc<WebClient>,
    image_cache: Arc<ImageCache>,
    config: Arc<dyn ConfigStore>,
    auth_scope: RuntimeAuthScope,
    session: HostSessionRuntime,
    world_cache: Arc<WorldCache>,
    tasks: TaskSupervisor,
    event_bus: RuntimeEventBus,
    activity_router: ActivityRouter,
    activity_sinks: ActivitySinkRegistry,
    notification_do_not_disturb: NotificationDoNotDisturbRuntime,
    game_isolation: GameIsolationRuntime,
    notification_indicator: Arc<RealtimeNotificationIndicator>,
    privacy_lock: Arc<PrivacyLockRuntime>,
    notification_policy: Arc<LocalNotificationPolicy>,
    pub host: RuntimeHost,
    tts: Arc<dyn TtsEngine>,
    notification_desktop_notifier: DesktopNotifierSlot,
    notification_resolver: Arc<NotificationResolver>,
    realtime_user_image_resolver_owner: Mutex<Option<Arc<dyn CachedNotificationUserImageResolver>>>,
    game_log_snapshot: RuntimeSnapshotStore,
    now_playing: NowPlayingStore,
    chatbox: Arc<ChatboxRuntime>,
    heart_rate: Arc<HeartRateRuntime>,
    /// 房内玩家共同好友/共同群组计数：好友变动（好友投影 / 删好友 / 接受好友）
    /// 与登出 / 切换账号（auth scope 观察者）时清空。
    room_mutual_counts: RoomMutualCountsRuntime,
    /// `RuntimeAuthScope::add_observer` 只保留弱引用，这里持有强引用。
    _room_mutual_counts_auth_observer: Arc<RoomMutualCountsAuthScopeObserver>,
    /// 主通道各账号最近一次观察到的好友 id 集合：集合变化即好友新增 / 删除。
    known_friend_ids_by_owner: Mutex<HashMap<String, HashSet<String>>>,
    /// 主通道实时运行时（弱引用）：好友投影回调里读取当前好友集合。
    realtime_runtime: Mutex<Weak<RealtimeHostRuntime>>,
}

impl DesktopRuntimeServices {
    pub(crate) fn new(deps: DesktopRuntimeServicesDeps) -> vrcx_0_application_core::Result<Self> {
        if let Err(error) = migrate_legacy_overlay_notification_keys(deps.config.as_ref()) {
            tracing::warn!(error = %error, "failed to migrate legacy overlay notification keys");
        }
        if let Err(error) = seed_hmd_notifications_default(deps.config.as_ref()) {
            tracing::warn!(error = %error, "failed to seed HMD notification preference");
        }
        let tts: Arc<dyn TtsEngine> = Arc::new(SystemTtsEngine::new());
        let notification_desktop_notifier = DesktopNotifierSlot::default();
        let host = RuntimeHost::new();
        deps.auth_scope
            .add_vrchat_auth_failure_observer(Arc::new(host.clone()));
        let notification_do_not_disturb = NotificationDoNotDisturbRuntime::new(
            deps.config.clone(),
            deps.event_bus.clone(),
            host.clone(),
            deps.tasks.clone(),
        )?;
        deps.notification_do_not_disturb_slot
            .set(Arc::new(notification_do_not_disturb.clone()));
        let game_isolation =
            GameIsolationRuntime::new(deps.config.clone(), deps.event_bus.clone(), host.clone())?;
        let privacy_lock = Arc::new(PrivacyLockRuntime::new(
            deps.auth_credentials,
            deps.event_bus.clone(),
            deps.web.proxy_url().map(str::to_string),
        )?);
        deps.auth_scope.add_observer(privacy_lock.clone());
        let notification_policy = Arc::new(LocalNotificationPolicy::new(
            deps.config.clone(),
            deps.session.clone(),
            notification_do_not_disturb.clone(),
            privacy_lock.clone(),
            game_isolation.clone(),
        ));
        let notification_indicator = Arc::new(RealtimeNotificationIndicator::new(
            Arc::clone(&deps.db),
            deps.config.clone(),
            deps.auth_scope.clone(),
            host.clone(),
            deps.tasks.clone(),
        ));
        deps.notification_projection_observers
            .add(notification_indicator.clone());
        deps.auth_scope.add_observer(notification_indicator.clone());
        let room_mutual_counts = RoomMutualCountsRuntime::new();
        let room_mutual_counts_auth_observer = Arc::new(RoomMutualCountsAuthScopeObserver::new(
            room_mutual_counts.clone(),
        ));
        deps.auth_scope
            .add_observer(room_mutual_counts_auth_observer.clone());
        let notification_sink: Arc<dyn ActivitySink> =
            Arc::new(NotificationDispatcher::new(NotificationDispatcherDeps {
                auth_scope: deps.auth_scope.clone(),
                db: Arc::clone(&deps.db),
                image_cache: Arc::clone(&deps.image_cache),
                resolver: Arc::clone(&deps.notification_resolver),
                desktop: Arc::new(notification_desktop_notifier.clone()),
                tts: Arc::clone(&tts),
                tasks: deps.tasks.clone(),
                policy: Arc::clone(&notification_policy),
            }));
        deps.activity_sinks.add(notification_sink);
        let heart_rate = Arc::new(HeartRateRuntime::new(
            deps.config.clone(),
            deps.session.clone(),
            game_isolation.clone(),
            deps.event_bus.clone(),
        ));
        let chatbox = Arc::new(ChatboxRuntime::new(
            deps.config.clone(),
            deps.session.clone(),
            game_isolation.clone(),
            deps.event_bus.clone(),
            Arc::clone(&heart_rate),
        ));
        Ok(Self {
            web: deps.web,
            image_cache: deps.image_cache,
            config: deps.config,
            auth_scope: deps.auth_scope,
            session: deps.session,
            world_cache: deps.world_cache,
            tasks: deps.tasks,
            event_bus: deps.event_bus,
            activity_router: deps.activity_router,
            activity_sinks: deps.activity_sinks,
            notification_do_not_disturb,
            game_isolation,
            notification_indicator,
            privacy_lock,
            notification_policy,
            host,
            tts,
            notification_desktop_notifier,
            notification_resolver: deps.notification_resolver,
            realtime_user_image_resolver_owner: Mutex::new(None),
            game_log_snapshot: RuntimeSnapshotStore::default(),
            now_playing: NowPlayingStore::default(),
            chatbox,
            heart_rate,
            room_mutual_counts,
            _room_mutual_counts_auth_observer: room_mutual_counts_auth_observer,
            known_friend_ids_by_owner: Mutex::new(HashMap::new()),
            realtime_runtime: Mutex::new(Weak::new()),
        })
    }

    /// 房内玩家共同好友计数运行时（与好友投影 / auth scope 观察者共享同一实例）。
    pub fn room_mutual_counts(&self) -> RoomMutualCountsRuntime {
        self.room_mutual_counts.clone()
    }

    pub fn reload_overlay_activity_filters(&self) {
        reload_activity_router(&self.activity_router, self.config.as_ref());
    }

    pub fn set_overlay_activity_extra_sink(&self, extra_sink: Arc<dyn ActivitySink>) {
        self.activity_sinks.add(extra_sink);
    }

    pub fn set_notification_desktop_notifier(&self, desktop: Arc<dyn DesktopNotifier>) {
        self.notification_desktop_notifier.set(desktop);
    }

    pub fn set_frontend_tray_notification(&self, notify: bool) {
        self.notification_indicator.set_frontend_notify(notify);
    }

    pub fn refresh_tray_notification(&self) {
        self.notification_indicator.refresh();
    }

    pub fn attach_realtime_runtime(&self, realtime_runtime: &Arc<RealtimeHostRuntime>) {
        self.notification_policy.attach_realtime(realtime_runtime);
        match self.realtime_runtime.lock() {
            Ok(mut slot) => *slot = Arc::downgrade(realtime_runtime),
            Err(error) => tracing::warn!(
                error = %error,
                "failed to retain realtime runtime for room mutual counts"
            ),
        }
        let resolver: Arc<dyn CachedNotificationUserImageResolver> = Arc::new(
            vrcx_0_outbound_adapters::RealtimeNotificationUserImageResolver::new(realtime_runtime),
        );
        self.notification_resolver.attach_realtime(&resolver);
        match self.realtime_user_image_resolver_owner.lock() {
            Ok(mut owner) => *owner = Some(resolver),
            Err(error) => tracing::warn!(
                error = %error,
                "failed to retain realtime notification image resolver"
            ),
        }
    }

    pub fn game_log_snapshot_handle(&self) -> RuntimeSnapshotStore {
        self.game_log_snapshot.clone()
    }

    pub fn game_log_snapshot(&self) -> Arc<RuntimeSnapshot> {
        self.game_log_snapshot.snapshot()
    }

    pub fn now_playing(&self) -> Arc<NowPlayingSnapshot> {
        self.now_playing.snapshot()
    }

    pub fn activity_router(&self) -> ActivityRouter {
        self.activity_router.clone()
    }

    pub fn tts(&self) -> Arc<dyn TtsEngine> {
        Arc::clone(&self.tts)
    }

    pub fn notification_do_not_disturb(&self) -> NotificationDoNotDisturbRuntime {
        self.notification_do_not_disturb.clone()
    }

    pub fn game_isolation(&self) -> GameIsolationRuntime {
        self.game_isolation.clone()
    }

    pub fn chatbox(&self) -> Arc<ChatboxRuntime> {
        Arc::clone(&self.chatbox)
    }

    pub fn heart_rate(&self) -> Arc<HeartRateRuntime> {
        Arc::clone(&self.heart_rate)
    }

    pub fn event_bus(&self) -> RuntimeEventBus {
        self.event_bus.clone()
    }

    pub fn activity_sinks(&self) -> ActivitySinkRegistry {
        self.activity_sinks.clone()
    }

    pub fn privacy_lock(&self) -> Arc<PrivacyLockRuntime> {
        Arc::clone(&self.privacy_lock)
    }

    fn prefetch_online_friend_avatars(&self, projection: &FriendProjection) {
        if projection.patches.len() > AVATAR_PREFETCH_MAX_PATCHES {
            return;
        }
        let Some(endpoint) = self
            .session
            .snapshot()
            .realtime_context
            .map(|context| context.endpoint)
            .filter(|endpoint| !endpoint.is_empty())
        else {
            return;
        };
        for patch in &projection.patches {
            if patch.presence.view.section() != StateBucket::Online {
                continue;
            }
            let user_id = patch.user_id.as_str();
            if !user_id.starts_with("usr_") {
                continue;
            }
            let Some(normalized) = self.notification_resolver.friend_image(&endpoint, user_id)
            else {
                continue;
            };
            let Some(file_id) = extract_file_id(&normalized) else {
                continue;
            };
            let version = extract_file_version(&normalized, &file_id)
                .unwrap_or_else(|| fallback_file_version(&normalized));
            if version.is_empty() {
                continue;
            }
            let image_cache = Arc::clone(&self.image_cache);
            self.tasks.spawn(async move {
                let _ = image_cache.get_image(&normalized, &file_id, &version).await;
            });
        }
    }

    /// 好友投影带名册变更（新增 / 删除）时清空房内共同好友计数缓存。
    ///
    /// 用实时运行时当前好友集合作差集判断：好友新增、删除、基线重建都能识别；
    /// 仅在场状态 / 档案变化的好友投影不会误清缓存。只检查活跃账号名册（主通道
    /// 只服务活跃账号；其他账号的名册走独立事件流，切到该账号时 auth scope
    /// 观察者会整张清空缓存）。
    fn invalidate_room_mutual_counts_on_friend_roster_change(&self, projection: &FriendProjection) {
        if projection.patches.is_empty() && projection.removals.is_empty() {
            return;
        }
        let owner_user_id = projection.owner_user_id.trim();
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        if owner_user_id != active_user_id.trim() {
            return;
        }
        // 先取实时好友集合再锁观察者状态，避免嵌套锁。
        let realtime_runtime = match self.realtime_runtime.lock() {
            Ok(slot) => slot.upgrade(),
            Err(error) => {
                tracing::warn!(
                    error = %error,
                    "failed to read realtime runtime for room mutual counts"
                );
                return;
            }
        };
        let Some(realtime_runtime) = realtime_runtime else {
            return;
        };
        let current_friend_ids = realtime_runtime.friend_user_ids_snapshot();
        let roster_changed = match self.known_friend_ids_by_owner.lock() {
            Ok(mut known) => record_friend_roster_and_detect_change(
                &mut known,
                owner_user_id,
                current_friend_ids.as_ref(),
            ),
            Err(error) => {
                tracing::warn!(
                    error = %error,
                    "room mutual counts friend roster lock failed"
                );
                false
            }
        };
        if roster_changed {
            self.room_mutual_counts.invalidate_all();
        }
    }
}

/// 记录某账号最近一次看到的好友 id 集合；与上次不同返回 true。
///
/// 首次看到该账号（`Vacant`）同样返回 true：初始好友名单为空时基线投影
/// 没有 patches/removals、不会给该账号留下空集合基线，之后第一次新增若
/// 被当成「首次建立基线」就会漏清；登录 / 切账号时缓存已由 auth scope
/// 观察者清空，这里多清一次没有代价，却能保证任何真实的好友名单变化不漏。
fn record_friend_roster_and_detect_change(
    known: &mut HashMap<String, HashSet<String>>,
    owner_user_id: &str,
    current_friend_ids: &HashSet<String>,
) -> bool {
    match known.entry(owner_user_id.to_string()) {
        Entry::Occupied(mut entry) => {
            if entry.get() == current_friend_ids {
                false
            } else {
                entry.insert(current_friend_ids.clone());
                true
            }
        }
        Entry::Vacant(entry) => {
            entry.insert(current_friend_ids.clone());
            true
        }
    }
}

impl GameLogSideEffectObserver for DesktopRuntimeServices {
    fn on_game_log_side_effect(&self, event: &GameLogSideEffectEvent) {
        self.now_playing.observe(event);
    }
}

impl FriendProjectionObserver for DesktopRuntimeServices {
    fn on_friend_projection(&self, projection: &FriendProjection) {
        self.prefetch_online_friend_avatars(projection);
        self.invalidate_room_mutual_counts_on_friend_roster_change(projection);
    }
}

#[cfg(any(windows, target_os = "linux"))]
impl VrOverlayRuntimeServices for DesktopRuntimeServices {
    fn config(&self) -> &Arc<dyn ConfigStore> {
        &self.config
    }

    fn web_client(&self) -> &Arc<WebClient> {
        &self.web
    }

    fn auth_scope(&self) -> &RuntimeAuthScope {
        &self.auth_scope
    }

    fn world_cache(&self) -> &Arc<WorldCache> {
        &self.world_cache
    }

    fn tasks(&self) -> &TaskSupervisor {
        &self.tasks
    }

    fn activity_router(&self) -> ActivityRouter {
        self.activity_router.clone()
    }

    fn hmd_notifications_allowed(&self) -> bool {
        self.notification_policy.hmd_allowed()
    }

    fn notification_friend_image(&self, endpoint: &str, user_id: &str) -> Option<String> {
        self.notification_resolver.friend_image(endpoint, user_id)
    }

    fn cached_notification_group_name(&self, group_id: &str) -> Option<String> {
        self.notification_resolver.cached_group_name(group_id)
    }

    fn notification_group_name<'a>(
        &'a self,
        endpoint: &'a str,
        group_id: &'a str,
    ) -> NotificationRemoteFuture<'a, String> {
        Box::pin(self.notification_resolver.group_name(endpoint, group_id))
    }

    fn set_hmd_afk(&self, is_hmd_afk: bool) {
        self.session.set_hmd_afk(is_hmd_afk);
    }

    fn game_log_snapshot(&self) -> RuntimeSnapshot {
        DesktopRuntimeServices::game_log_snapshot(self)
            .as_ref()
            .clone()
    }

    fn now_playing(&self) -> NowPlayingSnapshot {
        DesktopRuntimeServices::now_playing(self).as_ref().clone()
    }

    fn game_started_at(&self) -> Option<String> {
        let session = self.session.snapshot();
        session
            .last_game_started_at
            .filter(|_| session.is_game_running)
    }
}

#[cfg(test)]
mod tests;
