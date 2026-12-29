use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};

/// 后台维护循环的进程级暂停闸门（移动端前后台切换用）。
///
/// 移动壳在窗口失焦 / `Activity.onPause` 时置位，回前台复位；循环每轮检查一次，
/// 暂停期间只睡眠、不执行任何刷新动作。桌面宿主从不调用这里，标志恒为 `false`，
/// 维护循环与改动前完全一致。
///
/// 恢复后不会额外补动作：所有 `next_*` 排期时间在暂停期间保持不动，回到前台时
/// 它们已经过期，下一轮 `plan()` 自然把整批刷新跑一遍——这就是「回前台补一次」。
static BACKGROUND_SUSPENDED: AtomicBool = AtomicBool::new(false);

use futures_util::future::BoxFuture;
use vrcx_0_application_core::{
    RuntimeBackgroundJobs, RuntimeOperationStatus, TaskSpawnOutcome, TaskSupervisor,
};

use super::PROFILE_BIO_SCAN_INTERVAL;

pub const BACKGROUND_CURRENT_USER_REFRESH_JOB: &str = "backgroundCurrentUserRefresh";
pub const BACKGROUND_GROUP_INSTANCE_REFRESH_JOB: &str = "backgroundGroupInstanceRefresh";
pub const BACKGROUND_GROUP_INSTANCE_NOTIFICATION_REFRESH_JOB: &str =
    "backgroundGroupInstanceNotificationRefresh";
pub const BACKGROUND_SOCIAL_BASELINE_REFRESH_JOB: &str = "backgroundSocialBaselineRefresh";
pub const BACKGROUND_MODERATION_REFRESH_JOB: &str = "backgroundModerationRefresh";
pub const BACKGROUND_PRINT_CLEANUP_JOB: &str = "printAutoCleanup";
pub const BACKGROUND_PROFILE_BIO_SCAN_JOB: &str = "backgroundProfileBioScan";
pub const BACKGROUND_WATCHED_USER_REFRESH_JOB: &str = "backgroundWatchedUserRefresh";
pub const BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB: &str = "backgroundWatchedMutualRefresh";
/// 好友 mutual（共同好友）周期同步（MutualFriendshipStart/End/MutualOptOut）。
pub const BACKGROUND_FRIEND_MUTUAL_SYNC_JOB: &str = "backgroundFriendMutualSync";
/// 好友 + 关注玩家的群组变更轮询（专用端点 `users/{id}/groups`）。
pub const BACKGROUND_GROUP_CHANGE_REFRESH_JOB: &str = "backgroundGroupChangeRefresh";
/// 多账号温备同步（非活跃账号好友名册 + 通知）。
pub const BACKGROUND_WARM_ACCOUNT_SYNC_JOB: &str = "backgroundWarmAccountSync";
/// 多账号第二实时通道生命周期对账（非活跃账号的独立 WS 开关）。
pub const BACKGROUND_ACCOUNT_REALTIME_RECONCILE_JOB: &str = "backgroundAccountRealtimeReconcile";
pub const BACKGROUND_USER_NOTES_SYNC_JOB: &str = "backgroundUserNotesSync";
pub const BACKGROUND_GROUP_INSTANCE_CADENCE_SECONDS: u64 = 300;
pub const BACKGROUND_GROUP_INSTANCE_NOTIFICATION_CADENCE_SECONDS: u64 = 120;
pub const BACKGROUND_CURRENT_USER_CADENCE_SECONDS: u64 = 300;
pub const BACKGROUND_SOCIAL_BASELINE_CADENCE_SECONDS: u64 = 3_600;
pub const BACKGROUND_MODERATION_CADENCE_SECONDS: u64 = 30 * 60;
pub const BACKGROUND_PRINT_CLEANUP_CADENCE_SECONDS: u64 = 30 * 60;
/// 关注玩家轮询周期：对非好友档案接口保持限流友好的节奏。
/// 取数走 LiveNonFriend 的 120 秒 TTL 缓存，实际出网频率更低。
pub const BACKGROUND_WATCHED_USER_CADENCE_SECONDS: u64 = 90;
/// 关注玩家共同好友比对周期：mutual 端点是 429 重灾区，低频访问
/// （原版 30min 最旧优先、限速 1 人/秒；关注列表通常 <20 人）。
pub const BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS: u64 = 15 * 60;
/// 好友 mutual 同步的**兜底**周期（只在配置缺失时作为任务面板展示用；
/// 实际节奏由 `mutualSyncIntervalMinutes` 配置驱动，0 = 关闭，默认 5 分钟）。
pub const BACKGROUND_FRIEND_MUTUAL_SYNC_CADENCE_SECONDS: u64 = 5 * 60;
/// 群组变更轮询周期（桌面与 `vrcx_0_application_realtime::GROUP_CHANGE_CADENCE_SECONDS`
/// 同值；这里独立声明，避免 application 反向依赖 application-realtime）。
///
/// 安卓默认 15 分钟：这一轮是 1 人/秒串行扫全部好友，好友一多一轮本身就要几分钟，
/// 5 分钟周期等于「一轮接一轮不喘气」——手机上持续 1 请求/秒太费电也容易撞限流。
/// 15 分钟让两轮之间有空闲；桌面保持 5 分钟不变（原版行为）。
pub const BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS: u64 = if cfg!(target_os = "android") {
    15 * 60
} else {
    5 * 60
};
/// 登录后先让主会话稳定下来，再开始第一轮群组变更轮询（对齐原版
/// `nextGroupChangePoll = 300`：避免登录瞬间 1 人/秒扫全好友）。
const BACKGROUND_GROUP_CHANGE_INITIAL_DELAY_SECONDS: u64 = 5 * 60;
/// 温备同步周期：非活跃账号的数据按分钟~小时级保持新鲜；15 分钟起步。
pub const BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS: u64 = 15 * 60;
/// 第二实时通道对账周期：登录后拉起已开启的通道、停掉已关闭/已变活跃的通道。
pub const BACKGROUND_ACCOUNT_REALTIME_CADENCE_SECONDS: u64 = 60;
/// 登录后先让主会话稳定下来，再开始第一轮温备同步。
const BACKGROUND_WARM_ACCOUNT_SYNC_INITIAL_DELAY_SECONDS: u64 = 3 * 60;
pub const BACKGROUND_USER_NOTES_CADENCE_SECONDS: u64 = 3_600;

const SOCIAL_MAINTENANCE_SLEEP_CHUNK: Duration = Duration::from_secs(1);

pub trait SocialMaintenanceActions: Send + Sync {
    fn active_scope_key(&self) -> Option<String>;

    fn favorite_friend_group_membership(&self) -> Option<HashMap<String, Vec<String>>>;

    fn group_instance_notification_group_ids(&self) -> Vec<String>;

    fn refresh_current_user(&self) -> BoxFuture<'_, ()>;

    fn refresh_group_instances(&self) -> BoxFuture<'_, ()>;

    fn refresh_group_instance_notifications<'a>(
        &'a self,
        group_ids: &'a [String],
    ) -> BoxFuture<'a, ()>;

    fn refresh_social_baseline<'a>(
        &'a self,
        favorite_friend_groups_by_key: &'a mut HashMap<String, Vec<String>>,
    ) -> BoxFuture<'a, ()>;

    fn refresh_moderation(&self) -> BoxFuture<'_, ()>;

    /// 轮询关注的非好友玩家档案，把变化写进动态流。
    fn refresh_watched_users(&self) -> BoxFuture<'_, ()>;

    /// 好友 + 关注玩家的群组变更轮询（专用端点 `users/{id}/groups`，
    /// 1 人/秒、429 熔断、24h 同键去重）。实现侧必须自行 spawn，
    /// 不能在维护循环里同步跑完（好友多时一轮要几十秒）。
    fn refresh_group_changes(&self) -> BoxFuture<'_, ()>;

    /// 低频比对关注玩家与我的好友名册，把新成为的共同好友写进动态流。
    fn refresh_watched_user_mutuals(&self) -> BoxFuture<'_, ()>;

    /// 好友 mutual 同步间隔（`mutualSyncIntervalMinutes`）：`None` = 关闭。
    ///
    /// 策略在宿主侧决定（读配置），维护循环只按返回的间隔排期，因此运行期
    /// 改配置在下一轮 plan 就生效，不需要重启。
    fn mutual_sync_interval(&self) -> Option<Duration>;

    /// 按「最旧优先」抓一批我的好友的 mutual 列表，把成为/解除/关闭展示
    /// 写进动态流（VRCX_DLC 原版 mutualSyncCoordinator 语义）。
    fn refresh_friend_mutuals(&self, interval: Duration) -> BoxFuture<'_, ()>;

    /// 温备同步：非活跃账号的好友名册 + 通知（隔离客户端，不碰主会话）。
    fn refresh_warm_accounts(&self) -> BoxFuture<'_, ()>;

    /// 第二实时通道：按账号开关与当前活跃会话对账 WS 通道生命周期。
    fn reconcile_account_realtime(&self) -> BoxFuture<'_, ()>;
    fn sync_user_notes(&self) -> BoxFuture<'_, ()>;

    fn schedule_print_cleanup(&self);

    fn scan_profile_bio(&self) -> BoxFuture<'_, ()>;
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct SocialMaintenanceTickPlan {
    reset_scope_state: bool,
    initialize_favorite_groups: bool,
    refresh_current_user: bool,
    refresh_group_instances: bool,
    refresh_group_instance_notifications: bool,
    refresh_social_baseline: bool,
    refresh_moderation: bool,
    refresh_watched_users: bool,
    refresh_group_changes: bool,
    refresh_watched_user_mutuals: bool,
    refresh_friend_mutuals: bool,
    refresh_warm_accounts: bool,
    reconcile_account_realtime: bool,
    sync_user_notes: bool,
    schedule_print_cleanup: bool,
    scan_profile_bio: bool,
}

struct SocialMaintenanceSchedule {
    active_scope_key: String,
    favorite_groups_initialized: bool,
    next_current_user: Instant,
    next_group_instances: Instant,
    group_instance_notification_group_ids: Vec<String>,
    next_group_instance_notifications: Instant,
    next_social: Instant,
    next_moderation: Instant,
    next_watched_users: Instant,
    next_group_changes: Instant,
    next_watched_user_mutuals: Instant,
    next_friend_mutuals: Instant,
    /// 好友 mutual 同步间隔；`None` = 关闭（配置 `mutualSyncIntervalMinutes` = 0）。
    mutual_sync_interval: Option<Duration>,
    next_warm_accounts: Instant,
    next_account_realtime: Instant,
    next_user_notes: Instant,
    next_print_cleanup: Instant,
    next_profile_bio: Instant,
}

impl SocialMaintenanceSchedule {
    fn new(
        now: Instant,
        active_scope_key: String,
        group_instance_notification_group_ids: Vec<String>,
    ) -> Self {
        Self {
            active_scope_key,
            favorite_groups_initialized: false,
            next_current_user: now,
            next_group_instances: now,
            group_instance_notification_group_ids,
            next_group_instance_notifications: now,
            next_social: now + Duration::from_secs(BACKGROUND_SOCIAL_BASELINE_CADENCE_SECONDS),
            next_moderation: now,
            next_watched_users: now,
            next_group_changes: now
                + Duration::from_secs(BACKGROUND_GROUP_CHANGE_INITIAL_DELAY_SECONDS),
            next_watched_user_mutuals: now,
            next_friend_mutuals: now,
            mutual_sync_interval: None,
            next_warm_accounts: now
                + Duration::from_secs(BACKGROUND_WARM_ACCOUNT_SYNC_INITIAL_DELAY_SECONDS),
            next_account_realtime: now,
            next_user_notes: now,
            next_print_cleanup: now,
            next_profile_bio: now,
        }
    }

    fn plan(
        &mut self,
        now: Instant,
        scope_key: String,
        group_instance_notification_group_ids: Vec<String>,
    ) -> SocialMaintenanceTickPlan {
        let reset_scope_state = scope_key != self.active_scope_key;
        if reset_scope_state {
            self.active_scope_key = scope_key;
            self.favorite_groups_initialized = false;
            self.next_current_user = now;
            self.next_group_instances = now;
            self.next_group_instance_notifications = now;
            self.next_social =
                now + Duration::from_secs(BACKGROUND_SOCIAL_BASELINE_CADENCE_SECONDS);
            self.next_moderation = now;
            self.next_watched_users = now;
            self.next_group_changes =
                now + Duration::from_secs(BACKGROUND_GROUP_CHANGE_INITIAL_DELAY_SECONDS);
            self.next_watched_user_mutuals = now;
            self.next_friend_mutuals = now;
            self.next_warm_accounts =
                now + Duration::from_secs(BACKGROUND_WARM_ACCOUNT_SYNC_INITIAL_DELAY_SECONDS);
            self.next_account_realtime = now;
            self.next_user_notes = now;
            self.next_print_cleanup = now;
            self.next_profile_bio = now;
        }

        if self.group_instance_notification_group_ids != group_instance_notification_group_ids {
            self.group_instance_notification_group_ids = group_instance_notification_group_ids;
            self.next_group_instance_notifications = now;
        }

        let refresh_current_user = now >= self.next_current_user;
        if refresh_current_user {
            self.next_current_user =
                now + Duration::from_secs(BACKGROUND_CURRENT_USER_CADENCE_SECONDS);
        }
        let refresh_group_instances = now >= self.next_group_instances;
        if refresh_group_instances {
            self.next_group_instances =
                now + Duration::from_secs(BACKGROUND_GROUP_INSTANCE_CADENCE_SECONDS);
        }
        let refresh_group_instance_notifications =
            !self.group_instance_notification_group_ids.is_empty()
                && now >= self.next_group_instance_notifications;
        if refresh_group_instance_notifications {
            self.next_group_instance_notifications =
                now + Duration::from_secs(BACKGROUND_GROUP_INSTANCE_NOTIFICATION_CADENCE_SECONDS);
        }
        let refresh_social_baseline = now >= self.next_social;
        if refresh_social_baseline {
            self.next_social =
                now + Duration::from_secs(BACKGROUND_SOCIAL_BASELINE_CADENCE_SECONDS);
        }
        let refresh_moderation = now >= self.next_moderation;
        if refresh_moderation {
            self.next_moderation = now + Duration::from_secs(BACKGROUND_MODERATION_CADENCE_SECONDS);
        }
        let refresh_watched_users = now >= self.next_watched_users;
        if refresh_watched_users {
            self.next_watched_users =
                now + Duration::from_secs(BACKGROUND_WATCHED_USER_CADENCE_SECONDS);
        }
        let refresh_group_changes = now >= self.next_group_changes;
        if refresh_group_changes {
            self.next_group_changes =
                now + Duration::from_secs(BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS);
        }
        let refresh_watched_user_mutuals = now >= self.next_watched_user_mutuals;
        if refresh_watched_user_mutuals {
            self.next_watched_user_mutuals =
                now + Duration::from_secs(BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS);
        }
        // 好友 mutual 同步：节奏由配置决定（0 = 关闭）。关闭时把下次时间钉在
        // 「现在」，重新打开后第一轮立刻可跑。
        let refresh_friend_mutuals = match self.mutual_sync_interval {
            None => {
                self.next_friend_mutuals = now;
                false
            }
            Some(interval) => {
                // 间隔被调小时不让旧排期拖长等待：下次时间最多 now + interval
                //（用户把 30 分钟调到 5 分钟后，最长只需再等 5 分钟）。
                self.next_friend_mutuals = self.next_friend_mutuals.min(now + interval);
                let due = now >= self.next_friend_mutuals;
                if due {
                    self.next_friend_mutuals = now + interval;
                }
                due
            }
        };
        let refresh_warm_accounts = now >= self.next_warm_accounts;
        if refresh_warm_accounts {
            self.next_warm_accounts =
                now + Duration::from_secs(BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS);
        }
        let reconcile_account_realtime = now >= self.next_account_realtime;
        if reconcile_account_realtime {
            self.next_account_realtime =
                now + Duration::from_secs(BACKGROUND_ACCOUNT_REALTIME_CADENCE_SECONDS);
        }
        let sync_user_notes = now >= self.next_user_notes;
        if sync_user_notes {
            self.next_user_notes = now + Duration::from_secs(BACKGROUND_USER_NOTES_CADENCE_SECONDS);
        }
        let schedule_print_cleanup = now >= self.next_print_cleanup;
        if schedule_print_cleanup {
            self.next_print_cleanup =
                now + Duration::from_secs(BACKGROUND_PRINT_CLEANUP_CADENCE_SECONDS);
        }
        let scan_profile_bio = now >= self.next_profile_bio;
        if scan_profile_bio {
            self.next_profile_bio = now + PROFILE_BIO_SCAN_INTERVAL;
        }

        SocialMaintenanceTickPlan {
            reset_scope_state,
            initialize_favorite_groups: !self.favorite_groups_initialized,
            refresh_current_user,
            refresh_group_instances,
            refresh_group_instance_notifications,
            refresh_social_baseline,
            refresh_moderation,
            refresh_watched_users,
            refresh_group_changes,
            refresh_watched_user_mutuals,
            refresh_friend_mutuals,
            refresh_warm_accounts,
            reconcile_account_realtime,
            sync_user_notes,
            schedule_print_cleanup,
            scan_profile_bio,
        }
    }

    fn mark_favorite_groups_initialized(&mut self) {
        self.favorite_groups_initialized = true;
    }

    /// 更新好友 mutual 同步间隔（每轮 plan 前由宿主读取配置后调用）。
    ///
    /// 从关闭切到开启时把下次时间钉在 `Instant::now()` 之前的值不变——plan
    /// 里 `None` 分支每次都会把 `next_friend_mutuals` 钉在当轮 now，因此重新
    /// 打开后的第一轮立刻可跑。
    fn set_mutual_sync_interval(&mut self, interval: Option<Duration>) {
        self.mutual_sync_interval = interval.filter(|interval| !interval.is_zero());
    }
}

pub struct SocialMaintenanceRuntime {
    actions: Arc<dyn SocialMaintenanceActions>,
    background_jobs: RuntimeBackgroundJobs,
    tasks: TaskSupervisor,
    running: Arc<AtomicBool>,
}

impl SocialMaintenanceRuntime {
    pub fn new(
        actions: Arc<dyn SocialMaintenanceActions>,
        background_jobs: RuntimeBackgroundJobs,
        tasks: TaskSupervisor,
    ) -> Self {
        Self {
            actions,
            background_jobs,
            tasks,
            running: Arc::new(AtomicBool::new(false)),
        }
    }

    /// 暂停 / 恢复后台维护循环（进程级，移动端前后台切换用）。
    ///
    /// 暂停只影响维护循环（好友 / 群组 / 温备等周期刷新），不碰主实时 WS、
    /// 数据库写入或前端命令；恢复后过期排期会在下一轮自然补跑。
    /// 桌面宿主从不调用，标志恒为 `false`，行为与改动前一致。
    pub fn set_maintenance_suspended(suspended: bool) {
        if BACKGROUND_SUSPENDED.swap(suspended, Ordering::AcqRel) != suspended {
            tracing::info!(
                suspended,
                "social maintenance loop {}",
                if suspended { "paused" } else { "resumed" }
            );
        }
    }

    /// 维护循环当前是否处于暂停（移动端后台）。
    pub fn maintenance_suspended() -> bool {
        BACKGROUND_SUSPENDED.load(Ordering::Acquire)
    }

    /// 启动常驻维护循环（幂等：已运行时为无操作）。
    ///
    /// 循环不要求调用时已有活跃会话：空壳启动（无会话启动）时先占位
    /// 待命，会话一出现即按「会话刚建立」的节奏开始刷新。旧实现要求
    /// `active_scope_key()` 立即返回 Some，导致 B 线空壳启动路径
    /// （`mark_runtime_running_without_session`）的 start 变成无操作。
    ///
    /// 退出条件只有一个：TaskSupervisor 的 stop token（运行时关闭时
    /// `stop_all()` 会置位并锁存 `accepting_tasks=false`）。会话缺失
    /// （登录切换中 / 登出 / 空壳启动）只等待不退出——期间 phase 会短暂
    /// 经过 Idle / Authenticating，不能用 `phase != Running` 之类当退出
    /// 信号，否则循环会在正常登录瞬间自杀。
    pub fn start(&self) {
        if self.running.swap(true, Ordering::AcqRel) {
            return;
        }

        register_social_maintenance_jobs(&self.background_jobs);

        let actions = Arc::clone(&self.actions);
        let background_jobs = self.background_jobs.clone();
        let running = Arc::clone(&self.running);
        let spawn_outcome = self.tasks.spawn_cancellable(move |stop_token| async move {
            let mut favorite_friend_groups_by_key = HashMap::new();
            // 占位调度：首个真实会话出现时 plan() 会走 scope 切换重置，
            // 把各刷新节奏初始化为「会话刚建立」（温备延后 3 分钟起步）。
            let mut schedule = SocialMaintenanceSchedule::new(
                Instant::now(),
                String::new(),
                actions.group_instance_notification_group_ids(),
            );

            while !stop_token.is_stop_requested() {
                // 移动端退到后台：只睡眠不动作（排期时间原地不动，恢复后自然补跑）。
                if Self::maintenance_suspended() {
                    tokio::time::sleep(SOCIAL_MAINTENANCE_SLEEP_CHUNK).await;
                    continue;
                }
                let Some(scope_key) = actions.active_scope_key() else {
                    // 没有会话（空壳启动 / 登录切换中 / 登出）：常驻等待，
                    // 不退出。旧实现在这里 break——前端登录先用
                    // begin_frontend_authentication 清投影、登录完成再重入
                    // start()，旧循环若还在动作 / 睡眠中，running 尚未复位，
                    // start() 不会重开，旧循环醒来看到投影缺失随即死亡：
                    // 会话活着、全部后台任务（含温备同步）永久停摆。
                    tokio::time::sleep(SOCIAL_MAINTENANCE_SLEEP_CHUNK).await;
                    continue;
                };

                let notification_group_ids = actions.group_instance_notification_group_ids();
                let mutual_sync_interval = actions.mutual_sync_interval();
                schedule.set_mutual_sync_interval(mutual_sync_interval);
                let plan = schedule.plan(Instant::now(), scope_key, notification_group_ids.clone());
                if plan.reset_scope_state {
                    favorite_friend_groups_by_key.clear();
                }
                if plan.refresh_current_user {
                    actions.refresh_current_user().await;
                }
                if plan.refresh_group_instances {
                    actions.refresh_group_instances().await;
                }
                if plan.refresh_group_instance_notifications {
                    actions
                        .refresh_group_instance_notifications(&notification_group_ids)
                        .await;
                }
                if plan.initialize_favorite_groups {
                    if let Some(groups) = actions.favorite_friend_group_membership() {
                        favorite_friend_groups_by_key = groups;
                        schedule.mark_favorite_groups_initialized();
                    }
                }
                if plan.refresh_social_baseline {
                    actions
                        .refresh_social_baseline(&mut favorite_friend_groups_by_key)
                        .await;
                }
                if plan.refresh_moderation {
                    actions.refresh_moderation().await;
                }
                if plan.refresh_watched_users {
                    actions.refresh_watched_users().await;
                }
                if plan.refresh_group_changes {
                    actions.refresh_group_changes().await;
                }
                if plan.refresh_watched_user_mutuals {
                    actions.refresh_watched_user_mutuals().await;
                }
                if plan.refresh_friend_mutuals {
                    if let Some(interval) = mutual_sync_interval {
                        actions.refresh_friend_mutuals(interval).await;
                    }
                }
                if plan.refresh_warm_accounts {
                    actions.refresh_warm_accounts().await;
                }
                if plan.reconcile_account_realtime {
                    actions.reconcile_account_realtime().await;
                }
                if plan.sync_user_notes {
                    actions.sync_user_notes().await;
                }
                if plan.schedule_print_cleanup {
                    actions.schedule_print_cleanup();
                }
                if plan.scan_profile_bio {
                    actions.scan_profile_bio().await;
                }

                tokio::time::sleep(SOCIAL_MAINTENANCE_SLEEP_CHUNK).await;
            }

            // 先把 jobs 标记为停止再复位 running：反过来会有窗口——新线程
            // 重入 start() 拉起新循环并重新注册 jobs，旧循环随后把同一批
            // jobs 又标成 stopped，任务面板会错误显示已停止。
            mark_social_maintenance_jobs_stopped(&background_jobs);
            running.store(false, Ordering::Release);
        });

        // spawn 被拒绝 / 失败时没有任何东西会执行复位：这里必须主动回滚，
        // 否则 running 永远卡在 true，之后的 start() 全部变成无操作。
        if spawn_outcome == TaskSpawnOutcome::Rejected || spawn_outcome == TaskSpawnOutcome::Failed
        {
            mark_social_maintenance_jobs_stopped(&self.background_jobs);
            self.running.store(false, Ordering::Release);
        }
    }
}

fn register_social_maintenance_jobs(background_jobs: &RuntimeBackgroundJobs) {
    for (name, cadence, detail) in [
        (
            BACKGROUND_CURRENT_USER_REFRESH_JOB,
            BACKGROUND_CURRENT_USER_CADENCE_SECONDS,
            "Background current user refresh is scheduled.",
        ),
        (
            BACKGROUND_GROUP_INSTANCE_REFRESH_JOB,
            BACKGROUND_GROUP_INSTANCE_CADENCE_SECONDS,
            "Background group instance refresh is scheduled.",
        ),
        (
            BACKGROUND_GROUP_INSTANCE_NOTIFICATION_REFRESH_JOB,
            BACKGROUND_GROUP_INSTANCE_NOTIFICATION_CADENCE_SECONDS,
            "Saved group instance notification refresh is scheduled.",
        ),
        (
            BACKGROUND_SOCIAL_BASELINE_REFRESH_JOB,
            BACKGROUND_SOCIAL_BASELINE_CADENCE_SECONDS,
            "Background social baseline refresh is scheduled.",
        ),
        (
            BACKGROUND_MODERATION_REFRESH_JOB,
            BACKGROUND_MODERATION_CADENCE_SECONDS,
            "Background moderation refresh is scheduled.",
        ),
        (
            BACKGROUND_WATCHED_USER_REFRESH_JOB,
            BACKGROUND_WATCHED_USER_CADENCE_SECONDS,
            "Background watched user refresh is scheduled.",
        ),
        (
            BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
            BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS,
            "Background group change refresh is scheduled.",
        ),
        (
            BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
            BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS,
            "Background watched user mutual refresh is scheduled.",
        ),
        (
            BACKGROUND_FRIEND_MUTUAL_SYNC_JOB,
            BACKGROUND_FRIEND_MUTUAL_SYNC_CADENCE_SECONDS,
            "Background friend mutual sync is scheduled.",
        ),
        (
            BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
            BACKGROUND_WARM_ACCOUNT_SYNC_CADENCE_SECONDS,
            "Background warm account sync is scheduled.",
        ),
        (
            BACKGROUND_ACCOUNT_REALTIME_RECONCILE_JOB,
            BACKGROUND_ACCOUNT_REALTIME_CADENCE_SECONDS,
            "Account realtime channel reconciliation is scheduled.",
        ),
        (
            BACKGROUND_USER_NOTES_SYNC_JOB,
            BACKGROUND_USER_NOTES_CADENCE_SECONDS,
            "Background user notes sync is scheduled.",
        ),
        (
            BACKGROUND_PRINT_CLEANUP_JOB,
            BACKGROUND_PRINT_CLEANUP_CADENCE_SECONDS,
            "Print auto cleanup fallback is scheduled.",
        ),
        (
            BACKGROUND_PROFILE_BIO_SCAN_JOB,
            PROFILE_BIO_SCAN_INTERVAL.as_secs(),
            "Background profile bio scan is scheduled.",
        ),
    ] {
        background_jobs.register_job(
            name,
            "rust-host",
            Some(cadence),
            RuntimeOperationStatus::Scheduled,
            detail,
        );
    }
}

fn mark_social_maintenance_jobs_stopped(background_jobs: &RuntimeBackgroundJobs) {
    for (name, detail) in [
        (
            BACKGROUND_CURRENT_USER_REFRESH_JOB,
            "Background current user refresh stopped.",
        ),
        (
            BACKGROUND_GROUP_INSTANCE_REFRESH_JOB,
            "Background group instance refresh stopped.",
        ),
        (
            BACKGROUND_GROUP_INSTANCE_NOTIFICATION_REFRESH_JOB,
            "Saved group instance notification refresh stopped.",
        ),
        (
            BACKGROUND_SOCIAL_BASELINE_REFRESH_JOB,
            "Background social baseline refresh stopped.",
        ),
        (
            BACKGROUND_MODERATION_REFRESH_JOB,
            "Background moderation refresh stopped.",
        ),
        (
            BACKGROUND_WATCHED_USER_REFRESH_JOB,
            "Background watched user refresh stopped.",
        ),
        (
            BACKGROUND_GROUP_CHANGE_REFRESH_JOB,
            "Background group change refresh stopped.",
        ),
        (
            BACKGROUND_WATCHED_MUTUAL_REFRESH_JOB,
            "Background watched user mutual refresh stopped.",
        ),
        (
            BACKGROUND_FRIEND_MUTUAL_SYNC_JOB,
            "Background friend mutual sync stopped.",
        ),
        (
            BACKGROUND_WARM_ACCOUNT_SYNC_JOB,
            "Background warm account sync stopped.",
        ),
        (
            BACKGROUND_ACCOUNT_REALTIME_RECONCILE_JOB,
            "Account realtime channel reconciliation stopped.",
        ),
        (
            BACKGROUND_USER_NOTES_SYNC_JOB,
            "Background user notes sync stopped.",
        ),
        (
            BACKGROUND_PRINT_CLEANUP_JOB,
            "Print auto cleanup fallback stopped.",
        ),
        (
            BACKGROUND_PROFILE_BIO_SCAN_JOB,
            "Background profile bio scan stopped.",
        ),
    ] {
        background_jobs.mark_completed(name, detail);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_schedule_runs_fast_refreshes_and_delays_social_baseline() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());

        let plan = schedule.plan(now, "scope-a".into(), Vec::new());

        assert_eq!(
            plan,
            SocialMaintenanceTickPlan {
                initialize_favorite_groups: true,
                refresh_current_user: true,
                refresh_group_instances: true,
                refresh_moderation: true,
                refresh_watched_users: true,
                refresh_watched_user_mutuals: true,
                reconcile_account_realtime: true,
                sync_user_notes: true,
                schedule_print_cleanup: true,
                scan_profile_bio: true,
                ..Default::default()
            }
        );
    }

    #[test]
    fn profile_bio_scan_ticks_every_few_seconds() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        assert!(
            schedule
                .plan(now, "scope-a".into(), Vec::new())
                .scan_profile_bio
        );
        assert!(
            !schedule
                .plan(now + Duration::from_secs(2), "scope-a".into(), Vec::new())
                .scan_profile_bio
        );
        assert!(
            schedule
                .plan(
                    now + PROFILE_BIO_SCAN_INTERVAL,
                    "scope-a".into(),
                    Vec::new()
                )
                .scan_profile_bio
        );
    }

    #[test]
    fn each_refresh_keeps_its_existing_independent_cadence() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        let _ = schedule.plan(now, "scope-a".into(), Vec::new());

        let five_minutes =
            schedule.plan(now + Duration::from_secs(300), "scope-a".into(), Vec::new());
        assert!(five_minutes.refresh_current_user);
        assert!(five_minutes.refresh_group_instances);
        assert!(!five_minutes.refresh_social_baseline);
        assert!(!five_minutes.refresh_moderation);
        assert!(!five_minutes.sync_user_notes);
        assert!(!five_minutes.schedule_print_cleanup);
        assert!(five_minutes.scan_profile_bio);

        let one_hour = schedule.plan(
            now + Duration::from_secs(3_600),
            "scope-a".into(),
            Vec::new(),
        );
        assert!(one_hour.refresh_social_baseline);
        assert!(one_hour.refresh_moderation);
        assert!(one_hour.sync_user_notes);
        assert!(one_hour.schedule_print_cleanup);
    }

    #[test]
    fn scope_switch_resets_cached_membership_and_fast_refreshes() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        let _ = schedule.plan(now, "scope-a".into(), Vec::new());
        schedule.mark_favorite_groups_initialized();

        let switched = schedule.plan(now + Duration::from_secs(10), "scope-b".into(), Vec::new());

        assert!(switched.reset_scope_state);
        assert!(switched.initialize_favorite_groups);
        assert!(switched.refresh_current_user);
        assert!(switched.refresh_group_instances);
        assert!(!switched.refresh_social_baseline);
        assert!(switched.refresh_moderation);
        assert!(switched.refresh_watched_users);
        assert!(switched.refresh_watched_user_mutuals);
        assert!(switched.sync_user_notes);
        assert!(switched.schedule_print_cleanup);
    }

    #[test]
    fn watched_user_refresh_keeps_its_own_ninety_second_cadence() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        let initial = schedule.plan(now, "scope-a".into(), Vec::new());
        assert!(initial.refresh_watched_users);

        assert!(
            !schedule
                .plan(now + Duration::from_secs(89), "scope-a".into(), Vec::new())
                .refresh_watched_users
        );
        assert!(
            schedule
                .plan(now + Duration::from_secs(90), "scope-a".into(), Vec::new())
                .refresh_watched_users
        );
    }

    #[test]
    fn group_change_refresh_waits_for_the_initial_delay_then_keeps_its_own_cadence() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        // 登录后先等 5 分钟再跑第一轮（对齐原版 nextGroupChangePoll = 300）。
        assert!(
            !schedule
                .plan(now, "scope-a".into(), Vec::new())
                .refresh_group_changes
        );
        assert!(
            !schedule
                .plan(
                    now + Duration::from_secs(BACKGROUND_GROUP_CHANGE_INITIAL_DELAY_SECONDS - 1),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_group_changes
        );
        assert!(
            schedule
                .plan(
                    now + Duration::from_secs(BACKGROUND_GROUP_CHANGE_INITIAL_DELAY_SECONDS),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_group_changes
        );

        // 之后每 5 分钟一轮。
        let second_round =
            BACKGROUND_GROUP_CHANGE_INITIAL_DELAY_SECONDS + BACKGROUND_GROUP_CHANGE_CADENCE_SECONDS;
        assert!(
            !schedule
                .plan(
                    now + Duration::from_secs(second_round - 1),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_group_changes
        );
        assert!(
            schedule
                .plan(
                    now + Duration::from_secs(second_round),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_group_changes
        );
    }

    #[test]
    fn watched_user_mutual_refresh_keeps_its_own_fifteen_minute_cadence() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        let initial = schedule.plan(now, "scope-a".into(), Vec::new());
        assert!(initial.refresh_watched_user_mutuals);

        // 90s 档案的快速档不会带动 mutual 比对。
        assert!(
            !schedule
                .plan(now + Duration::from_secs(90), "scope-a".into(), Vec::new())
                .refresh_watched_user_mutuals
        );
        assert!(
            !schedule
                .plan(
                    now + Duration::from_secs(BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS - 1),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_watched_user_mutuals
        );
        assert!(
            schedule
                .plan(
                    now + Duration::from_secs(BACKGROUND_WATCHED_MUTUAL_CADENCE_SECONDS),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_watched_user_mutuals
        );
    }

    #[test]
    fn friend_mutual_sync_follows_the_configured_interval_and_can_be_disabled() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        // 默认关闭（未设置间隔）：不排期。
        assert!(
            !schedule
                .plan(now, "scope-a".into(), Vec::new())
                .refresh_friend_mutuals
        );

        // 打开为 5 分钟：立刻跑一轮，然后按 5 分钟排期。
        schedule.set_mutual_sync_interval(Some(Duration::from_secs(5 * 60)));
        assert!(
            schedule
                .plan(now, "scope-a".into(), Vec::new())
                .refresh_friend_mutuals
        );
        assert!(
            !schedule
                .plan(now + Duration::from_secs(299), "scope-a".into(), Vec::new())
                .refresh_friend_mutuals
        );
        assert!(
            schedule
                .plan(now + Duration::from_secs(300), "scope-a".into(), Vec::new())
                .refresh_friend_mutuals
        );

        // 改成 30 分钟：下一轮按新间隔（300s 处刚跑过，299s 内不再跑）。
        schedule.set_mutual_sync_interval(Some(Duration::from_secs(30 * 60)));
        assert!(
            !schedule
                .plan(now + Duration::from_secs(301), "scope-a".into(), Vec::new())
                .refresh_friend_mutuals
        );
        // 关掉（0 = 关闭）：永远不跑。
        schedule.set_mutual_sync_interval(None);
        assert!(
            !schedule
                .plan(
                    now + Duration::from_secs(10_000),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_friend_mutuals
        );
        // 重新打开立刻跑（关闭期间把下次时间钉在「现在」）。
        schedule.set_mutual_sync_interval(Some(Duration::from_secs(5 * 60)));
        assert!(
            schedule
                .plan(
                    now + Duration::from_secs(10_000),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_friend_mutuals
        );
    }

    #[test]
    fn favorite_membership_initialization_is_not_repeated_until_scope_changes() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        assert!(
            schedule
                .plan(now, "scope-a".into(), Vec::new())
                .initialize_favorite_groups
        );
        schedule.mark_favorite_groups_initialized();

        assert!(
            !schedule
                .plan(now + Duration::from_secs(1), "scope-a".into(), Vec::new())
                .initialize_favorite_groups
        );
    }

    #[test]
    fn saved_groups_have_a_separate_two_minute_notification_cadence() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        let initial = schedule.plan(now, "scope-a".into(), Vec::new());
        assert!(initial.refresh_group_instances);
        assert!(!initial.refresh_group_instance_notifications);

        let enabled = schedule.plan(
            now + Duration::from_secs(1),
            "scope-a".into(),
            vec!["grp_saved".into()],
        );
        assert!(!enabled.refresh_group_instances);
        assert!(enabled.refresh_group_instance_notifications);

        assert!(
            !schedule
                .plan(
                    now + Duration::from_secs(120),
                    "scope-a".into(),
                    vec!["grp_saved".into()]
                )
                .refresh_group_instance_notifications
        );
        assert!(
            schedule
                .plan(
                    now + Duration::from_secs(121),
                    "scope-a".into(),
                    vec!["grp_saved".into()]
                )
                .refresh_group_instance_notifications
        );
    }

    #[test]
    fn changing_the_notification_group_ids_triggers_an_immediate_scan() {
        let now = Instant::now();
        let mut schedule =
            SocialMaintenanceSchedule::new(now, "scope-a".into(), vec!["grp_one".into()]);
        let _ = schedule.plan(now, "scope-a".into(), vec!["grp_one".into()]);

        assert!(
            schedule
                .plan(
                    now + Duration::from_secs(10),
                    "scope-a".into(),
                    vec!["grp_two".into()]
                )
                .refresh_group_instance_notifications
        );
    }

    #[test]
    fn warm_account_sync_waits_for_the_initial_delay_then_keeps_its_own_cadence() {
        let now = Instant::now();
        let mut schedule = SocialMaintenanceSchedule::new(now, "scope-a".into(), Vec::new());
        assert!(
            !schedule
                .plan(now, "scope-a".into(), Vec::new())
                .refresh_warm_accounts
        );
        assert!(
            !schedule
                .plan(now + Duration::from_secs(179), "scope-a".into(), Vec::new())
                .refresh_warm_accounts
        );
        // 主会话稳定 3 分钟后开始第一轮温备同步。
        assert!(
            schedule
                .plan(now + Duration::from_secs(180), "scope-a".into(), Vec::new())
                .refresh_warm_accounts
        );
        assert!(
            !schedule
                .plan(
                    now + Duration::from_secs(1_079),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_warm_accounts
        );
        assert!(
            schedule
                .plan(
                    now + Duration::from_secs(1_080),
                    "scope-a".into(),
                    Vec::new()
                )
                .refresh_warm_accounts
        );
    }
}

/// 常驻循环生命周期的回归测试（温备同步停摆根因）。
#[cfg(test)]
mod runtime_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
    use std::sync::Mutex as StdMutex;

    /// 可脚本化的维护动作桩：会话键可切换、动作带计数。
    struct FakeMaintenanceActions {
        scope: Arc<StdMutex<Option<String>>>,
        current_user_refreshes: Arc<AtomicUsize>,
    }

    /// 测试把手：会话键 / current_user 刷新计数。
    type FakeHandles = (Arc<StdMutex<Option<String>>>, Arc<AtomicUsize>);

    impl FakeMaintenanceActions {
        /// 返回（动作桩, 会话键把手, current_user 刷新计数）。
        fn new() -> (Self, FakeHandles) {
            let scope = Arc::new(StdMutex::new(None));
            let current_user_refreshes = Arc::new(AtomicUsize::new(0));
            (
                Self {
                    scope: Arc::clone(&scope),
                    current_user_refreshes: Arc::clone(&current_user_refreshes),
                },
                (scope, current_user_refreshes),
            )
        }
    }

    impl SocialMaintenanceActions for FakeMaintenanceActions {
        fn active_scope_key(&self) -> Option<String> {
            self.scope
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .clone()
        }

        fn favorite_friend_group_membership(&self) -> Option<HashMap<String, Vec<String>>> {
            None
        }

        fn group_instance_notification_group_ids(&self) -> Vec<String> {
            Vec::new()
        }

        fn refresh_current_user(&self) -> BoxFuture<'_, ()> {
            Box::pin(async move {
                self.current_user_refreshes
                    .fetch_add(1, AtomicOrdering::AcqRel);
            })
        }

        fn refresh_group_instances(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn refresh_group_instance_notifications<'a>(
            &'a self,
            _group_ids: &'a [String],
        ) -> BoxFuture<'a, ()> {
            Box::pin(async {})
        }

        fn refresh_social_baseline<'a>(
            &'a self,
            _favorite_friend_groups_by_key: &'a mut HashMap<String, Vec<String>>,
        ) -> BoxFuture<'a, ()> {
            Box::pin(async {})
        }

        fn refresh_moderation(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn sync_user_notes(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn refresh_watched_users(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn refresh_group_changes(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn refresh_watched_user_mutuals(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn mutual_sync_interval(&self) -> Option<Duration> {
            None
        }

        fn refresh_friend_mutuals(&self, _interval: Duration) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn refresh_warm_accounts(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn reconcile_account_realtime(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }

        fn schedule_print_cleanup(&self) {}

        fn scan_profile_bio(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }
    }

    async fn wait_for(counter: &Arc<AtomicUsize>, expected: usize, context: &str) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while counter.load(AtomicOrdering::Acquire) < expected {
            assert!(
                Instant::now() < deadline,
                "timed out waiting for the maintenance loop ({context})"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    fn job_detail(background_jobs: &RuntimeBackgroundJobs, name: &str) -> String {
        background_jobs
            .snapshot()
            .into_iter()
            .find(|job| job.name == name)
            .map(|job| job.last_detail)
            .unwrap_or_default()
    }

    /// 移动端前后台闸门：默认不暂停，置位 / 复位可来回切换（桌面恒为不暂停）。
    #[test]
    fn maintenance_gate_defaults_to_running_and_round_trips() {
        let previous = SocialMaintenanceRuntime::maintenance_suspended();
        assert!(!previous, "desktop tests never pause the maintenance loop");

        SocialMaintenanceRuntime::set_maintenance_suspended(true);
        assert!(SocialMaintenanceRuntime::maintenance_suspended());
        SocialMaintenanceRuntime::set_maintenance_suspended(false);
        assert!(!SocialMaintenanceRuntime::maintenance_suspended());
    }

    /// 空壳启动（无会话调用 start）：循环注册任务并待命，
    /// 会话一出现立即按「会话刚建立」的节奏开始刷新。
    #[tokio::test]
    async fn start_without_a_session_waits_and_picks_up_the_first_session() {
        let (actions, (scope, refreshes)) = FakeMaintenanceActions::new();
        let background_jobs = RuntimeBackgroundJobs::default();
        let tasks = TaskSupervisor::new();
        let runtime = SocialMaintenanceRuntime::new(
            Arc::new(actions),
            background_jobs.clone(),
            tasks.clone(),
        );

        runtime.start();
        // 无会话：任务已注册（供面板观察），但一个动作都不执行。
        assert_eq!(
            job_detail(&background_jobs, BACKGROUND_WARM_ACCOUNT_SYNC_JOB),
            "Background warm account sync is scheduled."
        );
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(refreshes.load(AtomicOrdering::Acquire), 0);

        // 会话出现：占位调度走 scope 切换重置，快速刷新立即开始。
        *scope.lock().unwrap() = Some("gen:1:usr_a:https://api".into());
        wait_for(&refreshes, 1, "first session tick").await;

        scope.lock().unwrap().take();
        tasks.stop_all();
    }

    /// 登录竞态回归：begin_frontend_authentication 清投影 → 登录完成重入
    /// start()（running 尚未复位 → 无操作）→ 旧循环必须活着穿过会话间隙，
    /// 带着新会话继续跑（旧实现在这里死亡，温备等后台任务永久停摆）。
    #[tokio::test]
    async fn the_loop_survives_a_session_gap_without_a_restart() {
        let (actions, (scope, refreshes)) = FakeMaintenanceActions::new();
        let tasks = TaskSupervisor::new();
        let runtime = SocialMaintenanceRuntime::new(
            Arc::new(actions),
            RuntimeBackgroundJobs::default(),
            tasks.clone(),
        );

        *scope.lock().unwrap() = Some("gen:1:usr_a:https://api".into());
        runtime.start();
        wait_for(&refreshes, 1, "initial session tick").await;

        // 模拟前端登录：投影被清空，循环进入会话间隙。
        scope.lock().unwrap().take();
        tokio::time::sleep(Duration::from_millis(1_500)).await;

        // 登录完成：新会话（换代）出现，但【不】再调用 start()。
        *scope.lock().unwrap() = Some("gen:2:usr_a:https://api".into());
        wait_for(&refreshes, 2, "loop picks up the new session").await;

        scope.lock().unwrap().take();
        tasks.stop_all();
    }

    /// 循环的退出条件只有 TaskSupervisor 的 stop token：`stop_all()` 置位
    /// 并锁存（accepting_tasks=false），循环退出、jobs 标记停止，running
    /// 复位后再次 start() 可以重新拉起。此前实现用 `phase != Running` 当
    /// 停止信号，会把登录间隙的 Idle/Authenticating 误判成永久停止。
    #[tokio::test]
    async fn the_loop_exits_when_the_supervisor_stops_and_can_be_restarted() {
        let (actions, (scope, _refreshes)) = FakeMaintenanceActions::new();
        let background_jobs = RuntimeBackgroundJobs::default();
        let tasks = TaskSupervisor::new();
        let runtime = SocialMaintenanceRuntime::new(
            Arc::new(actions),
            background_jobs.clone(),
            tasks.clone(),
        );

        // 无会话启动后立即 stop_all()：循环应退出并把 jobs 标记为停止。
        runtime.start();
        tasks.stop_all();
        let deadline = Instant::now() + Duration::from_secs(10);
        while !job_detail(&background_jobs, BACKGROUND_WARM_ACCOUNT_SYNC_JOB).contains("stopped.") {
            assert!(
                Instant::now() < deadline,
                "timed out waiting for the loop to stop"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }

        // stop_all 已锁存：同一 supervisor 上再 start() 的 spawn 会被拒绝
        // （不会拉起僵尸循环）。应用重启会换新 supervisor（下方 tasks2）。
        *scope.lock().unwrap() = Some("gen:1:usr_a:https://api".into());
        runtime.start();

        // 会话出现：start() 能再次拉起常驻循环。
        let (actions2, (scope2, refreshes2)) = FakeMaintenanceActions::new();
        let tasks2 = TaskSupervisor::new();
        let runtime2 = SocialMaintenanceRuntime::new(
            Arc::new(actions2),
            RuntimeBackgroundJobs::default(),
            tasks2.clone(),
        );
        *scope2.lock().unwrap() = Some("gen:1:usr_a:https://api".into());
        runtime2.start();
        wait_for(&refreshes2, 1, "restarted loop tick").await;

        scope2.lock().unwrap().take();
        tasks2.stop_all();
    }
}
