import { applyFriendProfileLoadStatusPayload } from '@/services/friendProfileLoadService';
import { subscribeRuntimeEvent } from '@/services/runtime-event-bridge/subscription';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { commands } from '../bindings';
import { useMobileFriendProfileLoadStore } from '../state/mobileFriendProfileLoadStore';

/**
 * 移动端「拉取好友资料」控制器。
 *
 * 桌面在好友列表的菜单里手动触发 `app__friend_profile_load_start`；手机端没有
 * 右键菜单，但**不能**「名册就绪就自动触发」—— 后端挑目标的判据是接口返回的好友
 * 记录（好友列表不带 `date_joined`），每次冷启动都会把全部好友的资料重拉一遍
 * （实测 300 个好友约 100 秒、几百 KB 流量）。因此自动触发加了本地判据：
 *
 * - 只有**本地确实缺资料**（落库名册行的 `profile_json` / `avatar_url` 为空）且
 *   缺失占比超过 {@link MISSING_PROFILE_RATIO_THRESHOLD} 时才自动触发；
 * - 判定每个会话只做一次（已补过一轮 / 已判定过都不重复）；
 * - 用户随时可以手动触发（好友页的「补全好友资料」入口）。
 *
 * 触发时机、去重与并发全部沿用后端口径：
 *
 * - 后端只挑 `date_joined` 为空的好友（拉过的不再请求），同一账号已有任务在跑时
 *   直接返回当前进度（幂等）；
 * - 后端并发 3、请求间隔 333ms、429 退避；单个好友失败只计入 `failed`，不影响其余；
 * - 前端只负责：订阅 `friendProfileLoadStatus` 进度事件、启动失败时有限次重试、
 *   订阅 `realtimeWsStatus` 在通道重连后立刻再试一次（退后台回前台的一两秒内
 *   会撞上 `requires an active realtime session`），
 *   不把失败升级成页面错误（头像保持占位图标）。
 */

/** 启动失败（还没有实时会话 / 名册未就绪）时的重试间隔；用尽后静默放弃。 */
const RETRY_DELAYS_MS = [3000, 6000, 12000, 24000, 48000];

/**
 * 缺资料好友占比的自动触发阈值（5%）。
 *
 * 口径：落库名册（`app__friend_log_current_list`）里 `profile_json` 或 `avatar_url`
 * 为空的行算「缺资料」；新加的好友（落了库、资料为空）同样算缺失。
 * 占比 **超过** 阈值才自动触发；等于阈值不触发。
 */
export const MISSING_PROFILE_RATIO_THRESHOLD = 0.05;

let startedForUserId: string | null = null;
/** 自动判定（读落库名册）已经做过的账号：每个会话只判一次，不重复整表读。 */
let autoCheckedForUserId: string | null = null;
let inFlight: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryCount = 0;
let statusSubscription: Promise<() => void> | null = null;
let wsStatusSubscription: Promise<() => void> | null = null;

function currentUserId(): string {
    const auth = useRuntimeStore.getState().auth;
    return String(
        auth.currentUserId || auth.currentUserSnapshot?.id || ''
    ).trim();
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

function isSessionReady(): boolean {
    const session = useSessionStore.getState();
    return session.isLoggedIn && session.sessionPhase === 'ready';
}

function isRosterReady(): boolean {
    const roster = useFriendRosterStore.getState();
    // 后端要求「名册已加载」才允许起任务：空名册也会走 ready，
    // 但 loading / error 期间不能触发（只会拿到一条命令错误）。
    return roster.loadStatus === 'ready' || roster.orderedFriendIds.length > 0;
}

function clearRetryTimer(): void {
    if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }
}

function ensureStatusSubscription(): Promise<() => void> {
    statusSubscription ??= subscribeRuntimeEvent(
        'friendProfileLoadStatus',
        (payload) => {
            applyFriendProfileLoadStatusPayload(payload);
        }
    ).catch((error: unknown) => {
        // 订阅失败只影响进度显示，不影响任务本身；下次触发时再试。
        console.debug(
            '[mobile-friends] friend profile status subscription failed:',
            error
        );
        statusSubscription = null;
        return () => undefined;
    });
    return statusSubscription;
}

/**
 * 订阅实时通道状态：第 1 波后端做了「退后台断开主 WS、回前台重连」，
 * 从后台切回的一两秒内起任务会撞上 `requires an active realtime session`。
 * 通道一变 connected 就立刻再试一次，不必等退避计时器。
 */
function ensureWsStatusSubscription(): Promise<() => void> {
    wsStatusSubscription ??= subscribeRuntimeEvent(
        'realtimeWsStatus',
        (payload) => {
            if (payload?.status === 'connected') {
                retryStartNow();
            }
        }
    ).catch((error: unknown) => {
        console.debug(
            '[mobile-friends] realtime ws status subscription failed:',
            error
        );
        wsStatusSubscription = null;
        return () => undefined;
    });
    return wsStatusSubscription;
}

/** 还有没有「没启动成功」的任务（等退避 / 重试已用尽）。 */
function hasPendingStart(): boolean {
    return (
        retryTimer !== null ||
        useMobileFriendProfileLoadStore.getState().startFailed
    );
}

/**
 * 通道重连后立刻重试：只在「本来就在等重试 / 已经放弃 / 还没触发过」时触发，
 * 不会把已经跑起来（或已完成）的任务再起一遍，也不升级成页面级错误。
 */
function retryStartNow(): void {
    if (inFlight) {
        return;
    }
    const userId = currentUserId();
    if (!userId || !isSessionReady() || !isRosterReady()) {
        return;
    }
    if (hasPendingStart()) {
        clearRetryTimer();
        startedForUserId = userId;
        useMobileFriendProfileLoadStore.getState().setStartFailed(false);
        void runStart(userId);
        return;
    }
    if (startedForUserId !== userId) {
        // 页面挂载时通道还没连上、一直没触发过：走一次常规触发。
        syncMobileFriendProfileLoad();
    }
}

function scheduleRetry(userId: string): void {
    const delay = RETRY_DELAYS_MS[retryCount];
    if (delay === undefined) {
        // 重试用尽：静默放弃（头像保持占位图标），但把「启动失败」交给界面给一个重试入口。
        useMobileFriendProfileLoadStore.getState().setStartFailed(true);
        return;
    }
    retryCount += 1;
    clearRetryTimer();
    retryTimer = setTimeout(() => {
        retryTimer = null;
        if (currentUserId() !== userId || !isSessionReady()) {
            return;
        }
        void runStart(userId);
    }, delay);
}

function runStart(userId: string): Promise<void> {
    const task = (async () => {
        try {
            // 先订阅再调命令：后端在 start 返回前就可能推第一条进度事件。
            await ensureStatusSubscription();
            await ensureWsStatusSubscription();
            applyFriendProfileLoadStatusPayload(
                await commands.appFriendProfileLoadStart(null)
            );
            useMobileFriendProfileLoadStore.getState().setStartFailed(false);
            useMobileFriendProfileLoadStore.getState().setLastError(null);
        } catch (error) {
            console.debug(
                '[mobile-friends] friend profile load start failed:',
                error
            );
            // 原始错误串只留给界面「查看详情」，不直接显示。
            useMobileFriendProfileLoadStore
                .getState()
                .setLastError(errorMessage(error));
            scheduleRetry(userId);
        }
    })();
    inFlight = task;
    void task.finally(() => {
        if (inFlight === task) {
            inFlight = null;
        }
    });
    return task;
}

/**
 * 落库名册里「缺资料」的好友占比。
 *
 * 口径（本地读，不发网络请求）：`app__friend_log_current_list(userId)` 的每一行，
 * `profile_json` 或 `avatar_url` 为空即算缺失；新加的好友（落了库、资料为空）
 * 同样算缺失。整表没有行时返回 `total: 0`（没有可补的目标）。
 * 读取失败返回 null —— 判不出来就不自动触发（手动入口仍然可用）。
 */
export async function readMissingProfileStats(userId: string): Promise<{
    total: number;
    missing: number;
} | null> {
    try {
        const rows = await commands.appFriendLogCurrentList(userId);
        let total = 0;
        let missing = 0;
        for (const row of rows ?? []) {
            if (!String(row?.userId ?? '').trim()) {
                continue;
            }
            total += 1;
            const hasProfile = Boolean(String(row.profileJson ?? '').trim());
            const hasAvatar = Boolean(String(row.avatarUrl ?? '').trim());
            if (!hasProfile || !hasAvatar) {
                missing += 1;
            }
        }
        return { total, missing };
    } catch (error) {
        console.debug(
            '[mobile-friends] read friend log snapshot failed:',
            error
        );
        return null;
    }
}

/** 缺资料占比是否超过阈值（`total === 0` 时不触发）。 */
export function shouldAutoStartProfileLoad(
    stats: { total: number; missing: number } | null,
    threshold: number = MISSING_PROFILE_RATIO_THRESHOLD
): boolean {
    if (!stats || stats.total <= 0) {
        return false;
    }
    return stats.missing / stats.total > threshold;
}

/**
 * 名册就绪后调用（好友页挂载 / 会话与名册状态变化时）。
 *
 * 自动触发只在**本地确实缺资料**（占比超过阈值）时发生，且每个会话只判定一次；
 * 判定过 / 已触发过 / 正在跑 / 正在等重试时直接返回。
 * 未登录时清空触发记录，重新登录后可以再判定。
 */
export function syncMobileFriendProfileLoad(): void {
    if (!isSessionReady()) {
        startedForUserId = null;
        autoCheckedForUserId = null;
        retryCount = 0;
        clearRetryTimer();
        useMobileFriendProfileLoadStore.getState().setStartFailed(false);
        useMobileFriendProfileLoadStore.getState().setLastError(null);
        return;
    }
    const userId = currentUserId();
    if (!userId || !isRosterReady()) {
        return;
    }
    if (
        startedForUserId === userId ||
        autoCheckedForUserId === userId ||
        inFlight ||
        retryTimer !== null
    ) {
        return;
    }
    autoCheckedForUserId = userId;
    void (async () => {
        const stats = await readMissingProfileStats(userId);
        // 判定期间会话 / 账号可能已经切走。
        if (currentUserId() !== userId || !isSessionReady()) {
            return;
        }
        if (!shouldAutoStartProfileLoad(stats)) {
            return;
        }
        if (startedForUserId === userId || inFlight || retryTimer !== null) {
            return;
        }
        startedForUserId = userId;
        retryCount = 0;
        void runStart(userId);
    })();
}

/**
 * 手动触发（好友页的「补全好友资料」入口）：忽略「缺资料占比」判据与
 * 「已触发过」的记录，立刻起一次任务。
 */
export function startMobileFriendProfileLoad(): void {
    const userId = currentUserId();
    if (!userId || !isSessionReady() || !isRosterReady() || inFlight) {
        return;
    }
    startedForUserId = userId;
    autoCheckedForUserId = userId;
    retryCount = 0;
    clearRetryTimer();
    useMobileFriendProfileLoadStore.getState().setStartFailed(false);
    void runStart(userId);
}

/** 手动重试（启动失败后的「重试」按钮）：忽略「已触发过」的记录再试一次。 */
export function retryMobileFriendProfileLoad(): void {
    const userId = currentUserId();
    if (!userId || !isSessionReady() || !isRosterReady() || inFlight) {
        return;
    }
    startedForUserId = userId;
    autoCheckedForUserId = userId;
    retryCount = 0;
    clearRetryTimer();
    useMobileFriendProfileLoadStore.getState().setStartFailed(false);
    void runStart(userId);
}

/** 取消正在跑的资料补全（后端保证幂等；不在运行时直接返回）。 */
export async function cancelMobileFriendProfileLoad(): Promise<void> {
    clearRetryTimer();
    const status = useRuntimeStore.getState().friendProfileLoad.status;
    if (status !== 'running') {
        return;
    }
    try {
        applyFriendProfileLoadStatusPayload(
            await commands.appFriendProfileLoadCancel()
        );
    } catch (error) {
        console.debug(
            '[mobile-friends] friend profile load cancel failed:',
            error
        );
    }
}
