import { commands } from '../bindings';
import { useMobileSyncStatusStore } from '../state/mobileSyncStatusStore';
import { isMobileHostAvailable } from './mobileHost';

/**
 * 「上次同步」副标题的数据源。
 *
 * 后端命令 `app__mobile_sync_status_get`（移动专属）给出前后台暂停态与最近一次
 * 前后台切换 / 补拉时间。只在「回前台 / 页面可见」时刷新一次，**不轮询**。
 */

/** ISO 时间 → `HH:mm`（本地时区）；解析不了返回 null。 */
export function formatSyncClock(
    value: string | null | undefined
): string | null {
    const raw = String(value ?? '').trim();
    if (!raw) {
        return null;
    }
    const parsed = new Date(raw);
    const time = parsed.getTime();
    if (!Number.isFinite(time)) {
        return null;
    }
    const hours = String(parsed.getHours()).padStart(2, '0');
    const minutes = String(parsed.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
}

/**
 * 两个 ISO 时间里较晚的那个（解析不出来的那个忽略；都无效返回 null）。
 *
 * 标题栏的「上次同步」有两个来源：后端的前后台补拉时间，以及前端最近一次成功取到
 * 好友名册基线的时间（`useFriendRosterStore.lastLoadedAt`）。冷启动后还没退过后台
 * 时补拉时间是空的，但启动时明明已经同步过一轮——只看补拉时间会误报「尚未同步」。
 */
export function pickLaterIso(
    first: string | null | undefined,
    second: string | null | undefined
): string | null {
    const parse = (value: string | null | undefined): number | null => {
        const raw = String(value ?? '').trim();
        if (!raw) {
            return null;
        }
        const time = new Date(raw).getTime();
        return Number.isFinite(time) ? time : null;
    };
    const firstTime = parse(first);
    const secondTime = parse(second);
    if (firstTime === null) {
        return secondTime === null ? null : String(second);
    }
    if (secondTime === null) {
        return String(first);
    }
    return firstTime >= secondTime ? String(first) : String(second);
}

/** 副标题文案键（`notifications.sync_status.*`）。 */
export function resolveSyncStatusLabelKey(status: {
    ready: boolean;
    background: boolean;
    lastCatchUpAt: string | null;
}): string | null {
    if (!status.ready) {
        return null;
    }
    if (status.background) {
        return 'notifications.sync_status.background_paused';
    }
    return formatSyncClock(status.lastCatchUpAt)
        ? 'notifications.sync_status.last_sync'
        : 'notifications.sync_status.never';
}

/** 取一次同步状态；失败静默（副标题保持上一次的值）。 */
export async function refreshMobileSyncStatus(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    try {
        const status = await commands.appMobileSyncStatusGet();
        useMobileSyncStatusStore.getState().setStatus(status);
    } catch (error) {
        console.debug('[mobile-sync-status] refresh failed:', error);
    }
}

/** 绑定「回前台 / 页面可见」刷新；返回清理函数。 */
export function bindMobileSyncStatusRefresh(): () => void {
    const refreshIfVisible = () => {
        if (document.visibilityState === 'visible') {
            void refreshMobileSyncStatus();
        }
    };
    const refresh = () => {
        void refreshMobileSyncStatus();
    };
    document.addEventListener('visibilitychange', refreshIfVisible);
    window.addEventListener('pageshow', refresh);
    return () => {
        document.removeEventListener('visibilitychange', refreshIfVisible);
        window.removeEventListener('pageshow', refresh);
    };
}
