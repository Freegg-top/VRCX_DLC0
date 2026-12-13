import { useRuntimeStore } from '@/state/runtimeStore';

import { commands } from '../bindings';
import { hasTauriHost } from '../platform';

/**
 * 移动端控制器共用的小工具。
 *
 * 三个列表页（动态 / 通知 / 搜索）的控制器都跑在同一套宿主条件下：
 *
 * - 命令只在 Tauri 宿主里存在（本地浏览器预览时 `invoke` 直接抛错），所以每个
 *   控制器在发命令前先问一次 `isMobileHostAvailable()`，不可用时落到
 *   「未连接宿主」空态，而不是让页面白屏；
 * - 当前账号取自共享的 `runtimeStore.auth.currentUserId`（后端会话投影写入），
 *   控制器不自己缓存账号，切换会话后自动跟着走；
 * - 用户分表由 `app__user_tables_ensure` 保证（与桌面仓储同一口径），这里按
 *   账号做一次性记忆，失败不阻断查询（查询命令自己会报缺表）。
 */

/** 当前是否跑在 Tauri 宿主里。 */
export function isMobileHostAvailable(): boolean {
    return hasTauriHost();
}

/** 当前会话账号 id（未登录为空串）。 */
export function currentMobileUserId(): string {
    return String(useRuntimeStore.getState().auth.currentUserId ?? '').trim();
}

/** 把命令错误压成一行可读文案（不泄露堆栈）。 */
export function describeMobileCommandError(error: unknown): string {
    if (error instanceof Error && error.message.trim()) {
        return error.message.trim();
    }
    if (typeof error === 'string' && error.trim()) {
        return error.trim();
    }
    return String(error ?? '').trim();
}

const ensuredUserTables = new Map<string, Promise<void>>();

/** 确保该账号的分表存在；按账号记忆，失败静默（后续查询自己会报错）。 */
export function ensureMobileUserTables(userId: string): Promise<void> {
    const normalized = userId.trim();
    if (!normalized) {
        return Promise.resolve();
    }
    const existing = ensuredUserTables.get(normalized);
    if (existing) {
        return existing;
    }
    const promise = commands
        .appUserTablesEnsure(normalized)
        .then((): void => undefined)
        .catch((error: unknown) => {
            console.debug('[mobile-runtime] user tables ensure failed:', error);
        });
    ensuredUserTables.set(normalized, promise);
    return promise;
}

/** 测试 / 登出时清掉记忆，避免跨会话复用旧结果。 */
export function resetMobileUserTablesCache(): void {
    ensuredUserTables.clear();
}
