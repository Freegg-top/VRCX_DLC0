use std::sync::Arc;
use std::time::Duration;

use vrcx_0_application::accounts::{
    SavedCredentialRealtimeAccountSource, SecondaryRealtimeRuntime, SecondaryRealtimeRuntimeDeps,
    WarmSyncRuntime, WarmSyncStartTrigger,
};
use vrcx_0_application::auth::{
    AddAccountSession, AuthCredentialStore, AuthSessionCookies, LoginApi, LoginSessionRuntime,
    NonInteractiveAuthRuntime,
};
use vrcx_0_application::avatars::AvatarModerationRuntime;
use vrcx_0_application::favorites::{
    FavoriteMutationCoordinator, FavoriteMutationRuntimeDeps, FavoriteRemote, FavoriteStore,
};
use vrcx_0_application::profile::{ProfileConfigStore, VrcStatusService};
use vrcx_0_application::social::{
    ModerationSyncRuntime, MutualGraphFetchRuntime, PrintCleanupQueue,
};
use vrcx_0_application_activity::notification::{
    reload_activity_router, save_notification_activity_filters, ActivityFilterProfile,
    AuthWebhookEvent, AuthWebhookQueue, AuthWebhookQueueDeps, NotificationActivityFilterProfiles,
    NotificationActivityFiltersSetInput, NotificationDoNotDisturbSlot, NotificationRemote,
    NotificationResolver, NotificationWebhookSink, NotificationWebhookSinkDeps,
    WebhookDeliveryMonitor, WebhookDeliverySnapshot,
};
use vrcx_0_application_activity::{ActivityRouter, ActivitySinkRegistry, GroupInstanceMonitor};
use vrcx_0_application_core::{
    AvatarCache, FileCache, HostSessionRuntime, ImageCache, RuntimeAuthScope,
    RuntimeBackgroundJobs, RuntimeDiagnostics, RuntimeEventBus, RuntimeLifecycle,
    RuntimeSyncEngine, TaskSupervisor, WebClient, WorldCache,
};
use vrcx_0_application_core::{ConfigStore, RemoteMutationGate};
use vrcx_0_application_realtime::{
    InstanceDwellRegistry, RealtimeNotificationProjectionObserver,
    RealtimeNotificationProjectionObserverRegistry,
};
use vrcx_0_persistence::storage::StorageService;
use vrcx_0_persistence::DatabaseService;

const AVATAR_CACHE_WORKING_CAPACITY: u64 = 32;
const AVATAR_CACHE_WORKING_TTL: Duration = Duration::from_secs(2 * 60);
const WORLD_CACHE_WORKING_CAPACITY: u64 = 64;
const WORLD_CACHE_WORKING_TTL: Duration = Duration::from_secs(30 * 60);
const FILE_CACHE_WORKING_CAPACITY: u64 = 256;

#[derive(Clone)]
pub(crate) struct RuntimeHostContext {
    pub(crate) db: Arc<DatabaseService>,
    pub(crate) web: Arc<WebClient>,
    pub(crate) image_cache: Arc<ImageCache>,
    pub(crate) event_bus: RuntimeEventBus,
    pub(crate) runtime: RuntimeLifecycle,
    pub(crate) background_jobs: RuntimeBackgroundJobs,
    pub(crate) sync: RuntimeSyncEngine,
    pub(crate) diagnostics: RuntimeDiagnostics,
    pub(crate) tasks: TaskSupervisor,
    pub(crate) session: HostSessionRuntime,
    pub(crate) auth_scope: RuntimeAuthScope,
    pub(crate) print_cleanup: PrintCleanupQueue,
    pub(crate) print_adapter: Arc<vrcx_0_outbound_adapters::LocalPrintAdapter>,
    pub(crate) mutual_graph_fetch: MutualGraphFetchRuntime,
    pub(crate) moderation_sync: ModerationSyncRuntime,
    pub(crate) remote_mutations: Arc<RemoteMutationGate>,
    pub(crate) favorite_mutations: FavoriteMutationCoordinator,
    pub(crate) favorite_store: Arc<dyn FavoriteStore>,
    pub(crate) favorite_remote: Arc<dyn FavoriteRemote>,
    pub(crate) vrc_status: VrcStatusService,
    pub(crate) login_session: LoginSessionRuntime,
    pub(crate) auth_credentials: Arc<dyn AuthCredentialStore>,
    pub(crate) login_api: Arc<dyn LoginApi>,
    pub(crate) auth_cookies: Arc<dyn AuthSessionCookies>,
    /// 添加账号通道：跑在独立 cookie jar 的隔离客户端上，绝不影响当前活跃会话。
    pub(crate) add_account: Option<Arc<AddAccountSession>>,
    /// 多账号阶段②：非活跃账号的温备同步 worker（隔离客户端 + owner 分表）。
    pub(crate) warm_sync: Option<Arc<WarmSyncRuntime>>,
    /// 多账号阶段③+：非活跃账号的第二实时 WS 通道（按账号手动开启）。
    pub(crate) secondary_realtime: Option<Arc<SecondaryRealtimeRuntime>>,
    pub(crate) noninteractive_auth: NonInteractiveAuthRuntime,
    pub(crate) avatar_cache: Arc<AvatarCache>,
    pub(crate) avatar_moderation: AvatarModerationRuntime,
    pub(crate) world_cache: Arc<WorldCache>,
    pub(crate) file_cache: FileCache,
    pub(crate) instance_dwell: Arc<InstanceDwellRegistry>,
    config_store: Arc<dyn ConfigStore>,
    profile_config: Arc<dyn ProfileConfigStore>,
    notification_resolver: Arc<NotificationResolver>,
    activity_router: ActivityRouter,
    group_instance_monitor: GroupInstanceMonitor,
    activity_sinks: ActivitySinkRegistry,
    notification_projection_observers: RealtimeNotificationProjectionObserverRegistry,
    auth_webhook_queue: AuthWebhookQueue,
    webhook_delivery_monitor: WebhookDeliveryMonitor,
    notification_do_not_disturb: NotificationDoNotDisturbSlot,
}

#[derive(Clone)]
pub struct RuntimeHostDesktopAssemblyDeps {
    context: Arc<RuntimeHostContext>,
}

impl RuntimeHostDesktopAssemblyDeps {
    pub fn new(
        db: Arc<DatabaseService>,
        storage: Arc<StorageService>,
        web: Arc<WebClient>,
        image_cache: Arc<ImageCache>,
    ) -> Self {
        let config_store = Arc::new(vrcx_0_outbound_adapters::LocalConfigStore::new(
            Arc::clone(&db),
            storage,
        ));
        Self::from_context(Arc::new(RuntimeHostContext::new(
            db,
            web,
            image_cache,
            TaskSupervisor::new(),
            config_store,
        )))
    }

    pub(crate) fn from_context(context: Arc<RuntimeHostContext>) -> Self {
        Self { context }
    }

    pub fn database(&self) -> &Arc<DatabaseService> {
        self.context.database()
    }

    pub fn web_client(&self) -> &Arc<WebClient> {
        self.context.web_client()
    }

    pub fn image_cache(&self) -> &Arc<ImageCache> {
        self.context.image_cache()
    }

    pub fn event_bus(&self) -> &RuntimeEventBus {
        self.context.event_bus()
    }

    pub fn lifecycle(&self) -> &RuntimeLifecycle {
        self.context.lifecycle()
    }

    pub fn background_jobs(&self) -> &RuntimeBackgroundJobs {
        self.context.background_jobs()
    }

    pub fn sync(&self) -> &RuntimeSyncEngine {
        self.context.sync()
    }

    pub fn diagnostics(&self) -> &RuntimeDiagnostics {
        self.context.diagnostics()
    }

    pub fn tasks(&self) -> &TaskSupervisor {
        self.context.tasks()
    }

    pub fn session(&self) -> &HostSessionRuntime {
        self.context.session()
    }

    pub fn auth_scope(&self) -> &RuntimeAuthScope {
        self.context.auth_scope()
    }

    pub fn mutual_graph_fetch(&self) -> &MutualGraphFetchRuntime {
        self.context.mutual_graph_fetch()
    }

    pub fn moderation_sync(&self) -> &ModerationSyncRuntime {
        self.context.moderation_sync()
    }

    pub fn remote_mutations(&self) -> &Arc<RemoteMutationGate> {
        self.context.remote_mutations()
    }

    pub fn favorite_mutations(&self) -> &FavoriteMutationCoordinator {
        self.context.favorite_mutations()
    }

    pub fn auth_credentials(&self) -> &dyn AuthCredentialStore {
        self.context.auth_credentials()
    }

    pub fn auth_credentials_shared(&self) -> Arc<dyn AuthCredentialStore> {
        Arc::clone(&self.context.auth_credentials)
    }

    /// 添加账号通道是否可用（取决于传输实现能否提供隔离 Web 客户端）。
    pub fn add_account_channel_available(&self) -> bool {
        self.context.add_account.is_some()
    }

    /// 温备同步 worker 句柄；命令层只读取状态 / 开关，不直接触发同步。
    pub fn warm_sync_runtime(&self) -> Option<Arc<WarmSyncRuntime>> {
        self.context.warm_sync.clone()
    }

    /// 第二实时通道句柄（非活跃账号的独立 WS 连接）。
    pub fn secondary_realtime_runtime(&self) -> Option<Arc<SecondaryRealtimeRuntime>> {
        self.context.secondary_realtime.clone()
    }

    pub fn vrc_status(&self) -> &VrcStatusService {
        self.context.vrc_status()
    }

    pub fn avatar_cache(&self) -> &Arc<AvatarCache> {
        self.context.avatar_cache()
    }

    pub fn avatar_moderation(&self) -> &AvatarModerationRuntime {
        self.context.avatar_moderation()
    }

    pub fn world_cache(&self) -> &Arc<WorldCache> {
        self.context.world_cache()
    }

    pub fn file_cache(&self) -> &FileCache {
        self.context.file_cache()
    }

    pub fn instance_dwell(&self) -> &Arc<InstanceDwellRegistry> {
        self.context.instance_dwell()
    }

    pub fn activity_router(&self) -> ActivityRouter {
        self.context.activity_router()
    }

    pub fn activity_sink_registry(&self) -> ActivitySinkRegistry {
        self.context.activity_sink_registry()
    }

    pub fn add_realtime_notification_projection_observer(
        &self,
        observer: Arc<dyn RealtimeNotificationProjectionObserver>,
    ) {
        self.context
            .add_realtime_notification_projection_observer(observer);
    }

    pub fn realtime_notification_projection_observer_registry(
        &self,
    ) -> RealtimeNotificationProjectionObserverRegistry {
        self.context
            .realtime_notification_projection_observer_registry()
    }

    pub fn config_store(&self) -> Arc<dyn ConfigStore> {
        self.context.config_store()
    }

    pub fn profile_config(&self) -> Arc<dyn ProfileConfigStore> {
        self.context.profile_config()
    }

    pub fn notification_resolver(&self) -> Arc<NotificationResolver> {
        self.context.notification_resolver()
    }

    pub fn enqueue_auth_webhook(&self, event: AuthWebhookEvent) {
        self.context.enqueue_auth_webhook(event);
    }

    pub fn webhook_delivery_snapshot(&self) -> WebhookDeliverySnapshot {
        self.context.webhook_delivery_snapshot()
    }

    pub fn notification_do_not_disturb_slot(&self) -> NotificationDoNotDisturbSlot {
        self.context.notification_do_not_disturb_slot()
    }

    pub fn reload_overlay_activity_filters(&self) {
        self.context.reload_overlay_activity_filters();
    }

    pub fn notification_activity_filter_profiles(&self) -> NotificationActivityFilterProfiles {
        self.context.notification_activity_filter_profiles()
    }

    pub fn set_notification_activity_filters(
        &self,
        input: NotificationActivityFiltersSetInput,
    ) -> crate::Result<ActivityFilterProfile> {
        self.context.set_notification_activity_filters(input)
    }
}

impl RuntimeHostContext {
    pub(crate) fn new(
        db: Arc<DatabaseService>,
        web: Arc<WebClient>,
        image_cache: Arc<ImageCache>,
        tasks: TaskSupervisor,
        local_config: Arc<vrcx_0_outbound_adapters::LocalConfigStore>,
    ) -> Self {
        Self::new_with_auth_scope(
            db,
            web,
            image_cache,
            tasks,
            local_config,
            RuntimeAuthScope::new(),
        )
    }

    pub(crate) fn new_with_auth_scope(
        db: Arc<DatabaseService>,
        web: Arc<WebClient>,
        image_cache: Arc<ImageCache>,
        tasks: TaskSupervisor,
        local_config: Arc<vrcx_0_outbound_adapters::LocalConfigStore>,
        auth_scope: RuntimeAuthScope,
    ) -> Self {
        let config_store: Arc<dyn ConfigStore> = local_config.clone();
        let profile_config: Arc<dyn ProfileConfigStore> = local_config.clone();
        let auth_credentials: Arc<dyn AuthCredentialStore> = local_config;
        let login_api: Arc<dyn LoginApi> = Arc::new(vrcx_0_outbound_adapters::VrchatLoginApi::new(
            Arc::clone(&web),
        ));
        let auth_cookies: Arc<dyn AuthSessionCookies> = Arc::new(
            vrcx_0_outbound_adapters::WebAuthSessionCookies::new(Arc::clone(&web)),
        );
        // 添加账号通道使用完全隔离的 Web 客户端（独立 cookie jar，cookie 不写回主会话存储）。
        let add_account = web.isolated_client().map(|isolated| {
            let isolated = Arc::new(isolated);
            Arc::new(AddAccountSession::new(
                Arc::new(vrcx_0_outbound_adapters::VrchatLoginApi::new(Arc::clone(
                    &isolated,
                ))),
                Arc::new(vrcx_0_outbound_adapters::IsolatedAuthSessionCookies::new(
                    isolated,
                )),
                Arc::clone(&auth_credentials),
            ))
        });
        let noninteractive_auth = NonInteractiveAuthRuntime::new(Arc::new(
            vrcx_0_outbound_adapters::LocalNonInteractiveAuthActions::new(
                Arc::clone(&web),
                Arc::clone(&auth_credentials),
            ),
        ));
        let event_bus = RuntimeEventBus::new();
        let diagnostics = RuntimeDiagnostics::new();
        let sync = RuntimeSyncEngine::new();
        let session = HostSessionRuntime::new();
        let avatar_cache = Arc::new(AvatarCache::new(
            vrcx_0_outbound_adapters::LocalAvatarCacheAdapter::new(
                Arc::clone(&db),
                Arc::clone(&web),
                AVATAR_CACHE_WORKING_CAPACITY,
                AVATAR_CACHE_WORKING_TTL,
            ),
        ));
        let world_cache = Arc::new(WorldCache::new(
            vrcx_0_outbound_adapters::LocalWorldCacheAdapter::new(
                Arc::clone(&db),
                Arc::clone(&web),
                WORLD_CACHE_WORKING_CAPACITY,
                WORLD_CACHE_WORKING_TTL,
            ),
        ));
        let file_cache = FileCache::new(vrcx_0_outbound_adapters::LocalFileCacheAdapter::new(
            Arc::clone(&db),
            Arc::clone(&web),
            FILE_CACHE_WORKING_CAPACITY,
        ));
        // 温备同步 worker：每个在线账号用 saved credentials 的 cookie 快照
        // 现开隔离客户端，数据只写进该账号自己的 owner 分表。
        // 收藏摘要走实体缓存（世界缓存全局、模型缓存按 user + endpoint 作用域），
        // 因此构造顺序放在两个缓存之后。
        let warm_sync = Some(Arc::new(WarmSyncRuntime::new(
            Arc::clone(&config_store),
            Arc::clone(&auth_credentials),
            Arc::new(vrcx_0_outbound_adapters::VrchatWarmSyncRemote::new(
                Arc::clone(&web),
            )),
            Arc::new(
                vrcx_0_outbound_adapters::LocalWarmSyncStore::new(Arc::clone(&db))
                    .with_caches(Arc::clone(&world_cache), Arc::clone(&avatar_cache)),
            ),
            // 名册在场状态对账差异走好友投影（与第二通道同一个 sink）。
            event_bus.clone(),
        )));
        // 多账号阶段③+：非活跃账号的第二实时 WS 通道。
        // 每个账号的连接由 outbound 适配器现开隔离 Web 客户端（saved cookies），
        // 事件落库复用实时链路的 owner 分表写入。
        let secondary_realtime = Some(Arc::new(SecondaryRealtimeRuntime::new({
            let deps = SecondaryRealtimeRuntimeDeps::new(
                Arc::clone(&config_store),
                Arc::new(SavedCredentialRealtimeAccountSource::new(Arc::clone(
                    &auth_credentials,
                ))),
                Arc::new(
                    vrcx_0_outbound_adapters::VrchatSecondaryRealtimeRemote::new(Arc::clone(&web)),
                ),
                Arc::new(vrcx_0_outbound_adapters::LocalSecondaryRealtimeStore::new(
                    Arc::new(vrcx_0_outbound_adapters::PersistenceRealtimeStore::new(
                        Arc::clone(&db),
                    )),
                )),
                file_cache.clone(),
                event_bus.clone(),
                tasks.clone(),
            );
            // 通道首次启动（启动恢复 / 手动上线）时补一次单账号温备同步：
            // 第二通道只收 WS 增量，本地名册可能落后于服务端。
            match warm_sync.as_ref() {
                Some(warm_sync) => deps
                    .with_sync_trigger(Arc::new(WarmSyncStartTrigger::new(Arc::clone(warm_sync)))),
                None => deps,
            }
        })));
        let activity_router = ActivityRouter::new();
        reload_activity_router(&activity_router, config_store.as_ref());
        let activity_sinks = ActivitySinkRegistry::default();
        let notification_projection_observers =
            RealtimeNotificationProjectionObserverRegistry::default();
        let webhook_delivery_monitor = WebhookDeliveryMonitor::default();
        let notification_do_not_disturb = NotificationDoNotDisturbSlot::default();
        let notification_remote: Arc<dyn NotificationRemote> =
            Arc::new(vrcx_0_outbound_adapters::VrchatNotificationRemote::new(
                Arc::clone(&web),
                Arc::clone(&world_cache),
                file_cache.clone(),
            ));
        let notification_resolver = Arc::new(NotificationResolver::new(notification_remote));
        let notification_webhook_transport = Arc::new(
            vrcx_0_outbound_adapters::LocalNotificationWebhookTransport::new(Arc::clone(&web)),
        );
        let auth_webhook_queue = AuthWebhookQueue::new(AuthWebhookQueueDeps {
            config: Arc::clone(&config_store),
            webhook_transport: notification_webhook_transport.clone(),
            diagnostics: diagnostics.clone(),
            monitor: webhook_delivery_monitor.clone(),
            tasks: tasks.clone(),
        });
        let vrc_status = VrcStatusService::new(
            Arc::new(vrcx_0_outbound_adapters::VrcStatusRemoteAdapter::new(
                Arc::clone(&web),
            )),
            event_bus.clone(),
        );
        activity_sinks.add(Arc::new(NotificationWebhookSink::new(
            NotificationWebhookSinkDeps {
                session: session.clone(),
                config: Arc::clone(&config_store),
                do_not_disturb: notification_do_not_disturb.clone(),
                resolver: Arc::clone(&notification_resolver),
                webhook_transport: notification_webhook_transport,
                diagnostics: diagnostics.clone(),
                monitor: webhook_delivery_monitor.clone(),
                tasks: tasks.clone(),
            },
        )));
        activity_router.set_sink(activity_sinks.clone());
        let mutual_graph_fetch = MutualGraphFetchRuntime::with_event_bus(event_bus.clone());
        let remote_mutations = Arc::new(RemoteMutationGate::default());
        let print_adapter = Arc::new(vrcx_0_outbound_adapters::LocalPrintAdapter::new(
            Arc::clone(&db),
            Arc::clone(&web),
        ));
        let favorite_store: Arc<dyn FavoriteStore> = Arc::new(
            vrcx_0_outbound_adapters::LocalFavoriteStore::new(Arc::clone(&db)),
        );
        let favorite_remote: Arc<dyn FavoriteRemote> =
            Arc::new(vrcx_0_outbound_adapters::VrchatFavoriteRemote::new(
                Arc::clone(&web),
                diagnostics.clone(),
                sync.clone(),
                Arc::clone(&world_cache),
            ));
        let favorite_mutations = FavoriteMutationCoordinator::new(
            Arc::clone(&favorite_store),
            Arc::clone(&favorite_remote),
            FavoriteMutationRuntimeDeps::new(
                diagnostics.clone(),
                sync.clone(),
                event_bus.clone(),
                auth_scope.clone(),
                Arc::clone(&remote_mutations),
                Arc::clone(&world_cache),
            )
            // 动作身份：以已保存账号身份写远程收藏（隔离客户端 + owner 缓存）。
            .with_acting(Arc::new(
                vrcx_0_outbound_adapters::VrchatActingAccountRemote::new(
                    Arc::clone(&web),
                    Arc::clone(&auth_credentials),
                ),
            )),
        );
        Self {
            db,
            web,
            image_cache,
            event_bus,
            runtime: RuntimeLifecycle::new(),
            background_jobs: RuntimeBackgroundJobs::new(),
            sync,
            diagnostics,
            tasks,
            session,
            auth_scope,
            print_cleanup: PrintCleanupQueue::new(),
            print_adapter,
            mutual_graph_fetch,
            moderation_sync: ModerationSyncRuntime::new(),
            remote_mutations,
            favorite_mutations,
            favorite_store,
            favorite_remote,
            vrc_status,
            login_session: LoginSessionRuntime::new(),
            auth_credentials,
            login_api,
            auth_cookies,
            add_account,
            warm_sync,
            secondary_realtime,
            noninteractive_auth,
            avatar_cache,
            avatar_moderation: AvatarModerationRuntime::new(),
            world_cache,
            file_cache,
            instance_dwell: Arc::new(InstanceDwellRegistry::new()),
            config_store,
            profile_config,
            notification_resolver,
            activity_router,
            group_instance_monitor: GroupInstanceMonitor::default(),
            activity_sinks,
            notification_projection_observers,
            auth_webhook_queue,
            webhook_delivery_monitor,
            notification_do_not_disturb,
        }
    }

    pub fn database(&self) -> &Arc<DatabaseService> {
        &self.db
    }

    pub(crate) fn warm_sync_runtime(&self) -> Option<Arc<WarmSyncRuntime>> {
        self.warm_sync.clone()
    }

    pub(crate) fn secondary_realtime_runtime(&self) -> Option<Arc<SecondaryRealtimeRuntime>> {
        self.secondary_realtime.clone()
    }

    pub fn web_client(&self) -> &Arc<WebClient> {
        &self.web
    }

    pub fn image_cache(&self) -> &Arc<ImageCache> {
        &self.image_cache
    }

    pub fn event_bus(&self) -> &RuntimeEventBus {
        &self.event_bus
    }

    pub fn lifecycle(&self) -> &RuntimeLifecycle {
        &self.runtime
    }

    pub fn background_jobs(&self) -> &RuntimeBackgroundJobs {
        &self.background_jobs
    }

    pub fn sync(&self) -> &RuntimeSyncEngine {
        &self.sync
    }

    pub fn diagnostics(&self) -> &RuntimeDiagnostics {
        &self.diagnostics
    }

    pub fn tasks(&self) -> &TaskSupervisor {
        &self.tasks
    }

    pub fn session(&self) -> &HostSessionRuntime {
        &self.session
    }

    pub fn auth_scope(&self) -> &RuntimeAuthScope {
        &self.auth_scope
    }

    pub fn mutual_graph_fetch(&self) -> &MutualGraphFetchRuntime {
        &self.mutual_graph_fetch
    }

    pub fn moderation_sync(&self) -> &ModerationSyncRuntime {
        &self.moderation_sync
    }

    pub fn remote_mutations(&self) -> &Arc<RemoteMutationGate> {
        &self.remote_mutations
    }

    pub fn favorite_mutations(&self) -> &FavoriteMutationCoordinator {
        &self.favorite_mutations
    }

    pub fn auth_credentials(&self) -> &dyn AuthCredentialStore {
        self.auth_credentials.as_ref()
    }

    pub fn vrc_status(&self) -> &VrcStatusService {
        &self.vrc_status
    }

    pub fn avatar_cache(&self) -> &Arc<AvatarCache> {
        &self.avatar_cache
    }

    pub fn avatar_moderation(&self) -> &AvatarModerationRuntime {
        &self.avatar_moderation
    }

    pub fn world_cache(&self) -> &Arc<WorldCache> {
        &self.world_cache
    }

    pub fn file_cache(&self) -> &FileCache {
        &self.file_cache
    }

    pub fn instance_dwell(&self) -> &Arc<InstanceDwellRegistry> {
        &self.instance_dwell
    }

    pub fn activity_router(&self) -> ActivityRouter {
        self.activity_router.clone()
    }

    pub fn group_instance_monitor(&self) -> &GroupInstanceMonitor {
        &self.group_instance_monitor
    }

    pub fn clear_activity_runtime_state(&self) {
        self.activity_router.clear_runtime_state();
        self.group_instance_monitor.clear();
    }

    pub fn activity_sink_registry(&self) -> ActivitySinkRegistry {
        self.activity_sinks.clone()
    }

    pub fn add_realtime_notification_projection_observer(
        &self,
        observer: Arc<dyn RealtimeNotificationProjectionObserver>,
    ) {
        self.notification_projection_observers.add(observer);
    }

    pub fn realtime_notification_projection_observer_registry(
        &self,
    ) -> RealtimeNotificationProjectionObserverRegistry {
        self.notification_projection_observers.clone()
    }

    pub fn config_store(&self) -> Arc<dyn ConfigStore> {
        Arc::clone(&self.config_store)
    }

    pub fn profile_config(&self) -> Arc<dyn ProfileConfigStore> {
        Arc::clone(&self.profile_config)
    }

    pub fn notification_resolver(&self) -> Arc<NotificationResolver> {
        Arc::clone(&self.notification_resolver)
    }

    pub fn enqueue_auth_webhook(&self, event: AuthWebhookEvent) {
        self.auth_webhook_queue.enqueue(event);
    }

    pub fn webhook_delivery_snapshot(&self) -> WebhookDeliverySnapshot {
        self.webhook_delivery_monitor.snapshot()
    }

    pub fn notification_do_not_disturb_slot(&self) -> NotificationDoNotDisturbSlot {
        self.notification_do_not_disturb.clone()
    }

    pub fn reload_overlay_activity_filters(&self) {
        reload_activity_router(&self.activity_router, self.config_store.as_ref());
    }

    pub fn notification_activity_filter_profiles(&self) -> NotificationActivityFilterProfiles {
        NotificationActivityFilterProfiles::from(&self.activity_router.filters())
    }

    pub fn set_notification_activity_filters(
        &self,
        input: NotificationActivityFiltersSetInput,
    ) -> crate::Result<ActivityFilterProfile> {
        let profile = save_notification_activity_filters(self.config_store.as_ref(), input)?;
        self.reload_overlay_activity_filters();
        Ok(profile)
    }
}
