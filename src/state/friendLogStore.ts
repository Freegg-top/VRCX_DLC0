import { create } from 'zustand';

import type { OwnerDataScope } from '@/shared/accounts/ownerDataScope';
import { getOwnerDataScope, useOwnerDataScope } from '@/state/ownerDataScope';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

/**
 * 好友日志的「待读」状态（按账号记）。
 *
 * 过去红点只是 shellStore.notifiedMenus 里的一个全局 'friend-log' 字符串：
 * 谁的变化都点亮、点开又未必有该账号的新行（多账号下尤其明显）。
 * 现在待读按账号存在这里，红点只按「当前视图范围」求值：
 * 聚焦 = 只有聚焦账号的待读亮；聚合 = 任一账号的待读都亮；单账号 = 活跃账号。
 *
 * `revision` 保持全局语义（任何账号的好友日志变化都会 +1），
 * 已打开页面的就地刷新机制不受影响。
 */
interface FriendLogStoreState {
    // Bumped whenever the backend reports a friend-log change (friend add/remove). The friend-log page
    // controller subscribes to this to re-query history even while it is the active route, where
    // shellStore.notifyMenu is suppressed by isCurrentMenuRoute.
    revision: number;
    /** 有未读好友日志变化的账号（去重、保序）。 */
    pendingOwnerUserIds: string[];
    bumpRevision: () => void;
    /** 记一个账号的待读（已存在则不变）。 */
    markOwnerPending: (ownerUserId: string) => void;
    /** 清掉指定账号的待读，返回实际被清掉的账号。 */
    clearPendingOwners: (ownerUserIds: readonly string[]) => string[];
    /** 清掉全部待读（关闭「显示好友日志通知红点」时用），返回实际被清掉的账号。 */
    clearAllPendingOwners: () => string[];
}

export function normalizeFriendLogOwnerUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeOwnerUserIds(ownerUserIds: readonly string[]): Set<string> {
    const normalized = new Set<string>();
    for (const ownerUserId of ownerUserIds) {
        const owner = normalizeFriendLogOwnerUserId(ownerUserId);
        if (owner) {
            normalized.add(owner);
        }
    }
    return normalized;
}

export const useFriendLogStore = create<FriendLogStoreState>((set, get) => ({
    revision: 0,
    pendingOwnerUserIds: [],
    bumpRevision() {
        set((state) => ({ revision: state.revision + 1 }));
    },
    markOwnerPending(ownerUserId) {
        const owner = normalizeFriendLogOwnerUserId(ownerUserId);
        if (!owner || get().pendingOwnerUserIds.includes(owner)) {
            return;
        }
        set((state) => ({
            pendingOwnerUserIds: [...state.pendingOwnerUserIds, owner]
        }));
    },
    clearPendingOwners(ownerUserIds) {
        const owners = normalizeOwnerUserIds(ownerUserIds);
        if (!owners.size) {
            return [];
        }
        const current = get().pendingOwnerUserIds;
        const cleared = current.filter((owner) => owners.has(owner));
        if (!cleared.length) {
            return [];
        }
        set({
            pendingOwnerUserIds: current.filter((owner) => !owners.has(owner))
        });
        return cleared;
    },
    clearAllPendingOwners() {
        const current = get().pendingOwnerUserIds;
        if (!current.length) {
            return [];
        }
        set({ pendingOwnerUserIds: [] });
        return current;
    }
}));

/**
 * 待读账号集合与「当前视图范围」是否有交集（纯函数）。
 *
 * - `scope === null` / 空 = 单账号：不传范围，后端只查活跃会话账号；
 * - 聚焦 = 只有该账号的待读才算；
 * - 聚合 = 范围内任一账号的待读都算。
 */
export function friendLogPendingMatchesScope(
    pendingOwnerUserIds: readonly string[],
    scope: OwnerDataScope,
    activeUserId: string
): boolean {
    if (!pendingOwnerUserIds.length) {
        return false;
    }
    const scopeIds = scope?.length
        ? scope
        : [normalizeFriendLogOwnerUserId(activeUserId)];
    if (!scopeIds.length || !scopeIds[0]) {
        return false;
    }
    return pendingOwnerUserIds.some((owner) => scopeIds.includes(owner));
}

/** 命令式读取：当前视图范围内是否有未读好友日志变化（已含红点开关）。 */
export function isFriendLogDotActive(): boolean {
    if (!usePreferencesStore.getState().friendLogNotificationDot) {
        return false;
    }
    return friendLogPendingMatchesScope(
        useFriendLogStore.getState().pendingOwnerUserIds,
        getOwnerDataScope(),
        normalizeFriendLogOwnerUserId(
            useRuntimeStore.getState().auth.currentUserId
        )
    );
}

/** hook 形态：导航红点 / 托盘红点都按它求值（聚焦切换后自动重算）。 */
export function useFriendLogDotActive(): boolean {
    const pendingOwnerUserIds = useFriendLogStore(
        (state) => state.pendingOwnerUserIds
    );
    const enabled = usePreferencesStore(
        (state) => state.friendLogNotificationDot
    );
    const scope = useOwnerDataScope();
    const activeUserId = useRuntimeStore((state) => state.auth.currentUserId);
    return (
        enabled &&
        friendLogPendingMatchesScope(
            pendingOwnerUserIds,
            scope,
            normalizeFriendLogOwnerUserId(activeUserId)
        )
    );
}

export type { FriendLogStoreState };
