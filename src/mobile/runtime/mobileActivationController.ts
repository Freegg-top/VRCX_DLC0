import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { commands, type MobileNotificationTarget } from '../bindings';
import { useMobileActivationStore } from '../state/mobileActivationStore';
import { isMobileHostAvailable } from './mobileHost';

/**
 * 「用户点了系统通知」→ 跳转。
 *
 * 后端契约（移动专属）：
 * - `app__mobile_notification_activation_take()`：**一次消费**，没有目标时返回 `null`；
 * - `mobileNotificationActivation` 事件：payload 为空对象，收到后再 take 一次。
 *
 * 三条触发路径（都只调 take，不轮询）：
 * - 冷启动：桥启动时立刻 take（应用被杀时点的通知）；
 * - 事件：用户在前台点通知；
 * - 回前台：`visibilitychange` / `pageshow` 变可见时补一次。
 *
 * 取到的目标先落进 `mobileActivationStore`，等「会话就绪 + 导航器已注册」才真跳，
 * 所以冷启动时早于外壳挂载拿到的目标不会丢。
 */

type MobileNavigator = (to: string) => void;

let navigator: MobileNavigator | null = null;
let takeInFlight: Promise<void> | null = null;

/**
 * 目标 → 路由。
 *
 * - `openUserProfile` → 好友资料页（非好友也能进）；
 * - `openGroupProfile` / `openLocation` → 现有功能落点页，目标带在查询串里
 *   （这一波不自造详情页，页面上的展示由标题栏按路由读查询串）。
 */
export function resolveMobileActivationRoute(
    target: MobileNotificationTarget | null | undefined
): string | null {
    if (!target) {
        return null;
    }
    switch (target.kind) {
        case 'openUserProfile': {
            const userId = String(target.userId ?? '').trim();
            return userId ? `/friend/${encodeURIComponent(userId)}` : null;
        }
        case 'openGroupProfile': {
            const groupId = String(target.groupId ?? '').trim();
            return groupId
                ? `/feature/groups?groupId=${encodeURIComponent(groupId)}`
                : null;
        }
        case 'openLocation': {
            const location = String(target.location ?? '').trim();
            return location
                ? `/feature/instance?location=${encodeURIComponent(location)}`
                : null;
        }
        default:
            return null;
    }
}

function isSessionReadyForNavigation(): boolean {
    const session = useSessionStore.getState();
    return session.isLoggedIn && session.sessionPhase === 'ready';
}

/** 外壳（标题栏）挂载时注册路由导航器；注销时传 `null`。 */
export function registerMobileActivationNavigator(
    next: MobileNavigator | null
): void {
    navigator = next;
    if (navigator) {
        flushPendingMobileActivation();
    }
}

/**
 * 把攥着的目标跳出去。
 *
 * 会话没就绪 / 导航器还没注册时原样留着（返回 false），等下一次
 * `authenticatedSessionProjection` 或导航器注册时再试。
 */
export function flushPendingMobileActivation(): boolean {
    const store = useMobileActivationStore.getState();
    const target = store.target;
    if (!target) {
        return false;
    }
    if (!navigator || !isSessionReadyForNavigation()) {
        return false;
    }
    const route = resolveMobileActivationRoute(target);
    store.clear();
    if (!route) {
        return false;
    }
    navigator(route);
    return true;
}

/** 取一次目标（并发调用共享同一次 take，避免重复消费）。 */
export async function takeMobileNotificationActivation(): Promise<void> {
    if (takeInFlight) {
        return takeInFlight;
    }
    if (!isMobileHostAvailable()) {
        return;
    }
    const task = (async () => {
        try {
            const activation =
                await commands.appMobileNotificationActivationTake();
            if (!activation) {
                // 没有目标不是错误：绝大多数 take 都是空的。
                return;
            }
            const ownerUserId = String(activation.ownerUserId ?? '').trim();
            const currentUserId = String(
                useRuntimeStore.getState().auth.currentUserId ?? ''
            ).trim();
            if (ownerUserId && currentUserId && ownerUserId !== currentUserId) {
                console.debug(
                    '[mobile-activation] activation belongs to another account; navigating with the current session',
                    ownerUserId
                );
            }
            useMobileActivationStore.getState().setActivation({
                ownerUserId,
                target: activation.target
            });
            flushPendingMobileActivation();
        } catch (error) {
            console.debug('[mobile-activation] take failed:', error);
        }
    })();
    takeInFlight = task;
    try {
        await task;
    } finally {
        if (takeInFlight === task) {
            takeInFlight = null;
        }
    }
}

/**
 * 绑定「冷启动 + 回前台」两条触发路径；返回清理函数。
 *
 * 事件那条路径由 `mobileRuntimeBridge` 订阅后调用
 * `takeMobileNotificationActivation()`。
 */
export function bindMobileNotificationActivation(): () => void {
    const takeIfVisible = () => {
        if (document.visibilityState === 'visible') {
            void takeMobileNotificationActivation();
        }
    };
    const take = () => {
        void takeMobileNotificationActivation();
    };
    void takeMobileNotificationActivation();
    document.addEventListener('visibilitychange', takeIfVisible);
    window.addEventListener('pageshow', take);
    return () => {
        document.removeEventListener('visibilitychange', takeIfVisible);
        window.removeEventListener('pageshow', take);
    };
}

/** 测试 / 登出时清掉残留目标。 */
export function resetMobileActivation(): void {
    useMobileActivationStore.getState().clear();
}

export type MobileActivationContext = {
    kind: 'group' | 'location';
    value: string;
};

/**
 * 读功能落点页上带出的通知目标（`/feature/groups?groupId=` / `/feature/instance?location=`）。
 *
 * 这一波群组 / 位置没有详情页，目标只带在查询串里；标题栏按路由把它显示出来，
 * 等功能页真正实现后由页面自己接管。
 */
export function readMobileActivationContext(
    pathname: string,
    search: string
): MobileActivationContext | null {
    const params = new URLSearchParams(search ?? '');
    if (pathname === '/feature/groups') {
        const groupId = String(params.get('groupId') ?? '').trim();
        return groupId ? { kind: 'group', value: groupId } : null;
    }
    if (pathname === '/feature/instance') {
        const location = String(params.get('location') ?? '').trim();
        return location ? { kind: 'location', value: location } : null;
    }
    return null;
}
