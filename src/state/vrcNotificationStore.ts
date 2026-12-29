import { create } from 'zustand';

import type { LoadStatus } from '@/domain/shared/types';
import {
    NOTIFICATION_LIST_LOAD_LIMIT,
    type NotificationListCursor,
    type NotificationRow
} from '@/repositories/notificationPersistenceRepository';
import {
    getNotificationCategory,
    getNotificationTs
} from '@/shared/utils/notificationCategory';
import { getDismissResponse } from '@/shared/utils/notificationResponse';
import {
    isNotificationExpired,
    isUnreadInvite,
    isUnseenNotification,
    RECENT_WINDOW_MS
} from '@/shared/utils/notificationSeen';
import { isRecord } from '@/shared/utils/record';
import { structuralEqual } from '@/shared/utils/structuralEqual';

export type { LoadStatus };
type NotificationCategoryKey = 'friend' | 'group' | 'other';
export type NotificationPatch = Partial<{
    displayName: string;
    senderDisplayName: string;
    senderUsername: string;
    worldName: string;
    displayLocation: string;
}>;
export type NotificationBucket = {
    unseen: NotificationRow[];
    recent: NotificationRow[];
};
type NotificationDerivedState = {
    categories: NotificationCategories;
    unseenCount: number;
    unreadInviteCount: number;
    recentDismissibleCount: number;
    /**
     * 「最近」里的群组变更通知数（上游）：这类行是本地产生的、远端标不了已读，
     * 「全部已读」要能被它们点亮，处理完再由 `hideFromDrawer` 收进抽屉外。
     */
    recentLocalCount: number;
};
const NOTIFICATION_ROWS_MAX_ENTRIES = 2000;

/**
 * 视图范围：合流（全部账号）或聚焦某个账号。
 *
 * `rowsByOwner` 是唯一真值，`rows` / `categories` / `unseenCount` 等视图字段都是
 * 「当前范围」的派生：合流 = 各账号按时间归并，聚焦 = 该账号自己的行。
 */
export type NotificationViewScope =
    | { kind: 'all' }
    | { kind: 'owner'; ownerUserId: string };

const NOTIFICATION_DETAILS_PATCH_KEYS = [
    'worldName',
    'displayLocation'
] as const;
const NOTIFICATION_PATCH_KEYS = [
    'displayName',
    'senderDisplayName',
    'senderUsername',
    'worldName',
    'displayLocation'
] as const;

const EMPTY_ROWS: NotificationRow[] = [];
const EMPTY_ROWS_BY_OWNER: Record<string, NotificationRow[]> = {};
const EMPTY_UNSEEN_BY_OWNER: Record<string, number> = {};
const EMPTY_BACKEND_UNREAD_BY_OWNER: Record<string, number> = {};
const EMPTY_CURSOR_BY_OWNER: Record<string, NotificationListCursor | null> = {};
const ALL_OWNERS_SCOPE: NotificationViewScope = { kind: 'all' };

function nonEmptyNotificationPatch(
    fields: NotificationPatch
): NotificationPatch {
    const patch: NotificationPatch = {};
    for (const key of NOTIFICATION_PATCH_KEYS) {
        const value = fields[key];
        if (typeof value === 'string' && value.trim() !== '') {
            patch[key] = value;
        }
    }
    return patch;
}

function notificationDetailsPatch(
    patch: NotificationPatch
): Record<string, unknown> {
    const detailsPatch: Record<string, unknown> = {};
    for (const key of NOTIFICATION_DETAILS_PATCH_KEYS) {
        if (patch[key]) {
            detailsPatch[key] = patch[key];
        }
    }
    return detailsPatch;
}

export type NotificationCategories = Record<
    NotificationCategoryKey,
    NotificationBucket
>;
export type MarkAllSeenProgress = {
    total: number;
    done: number;
    activeId: string;
    queuedIds: string[];
};
export type MarkAllSeenRowState = 'queued' | 'active' | 'failed' | null;
export type MarkAllSeenResult = {
    failedCount: number;
};
export type MarkNotificationReadResult = {
    remoteFailed: boolean;
    message: string;
};
type VrcNotificationStore = {
    /** 视图行：合流 = 各账号按时间归并；聚焦 = 该账号自己的行。 */
    rows: NotificationRow[];
    olderCursor: NotificationListCursor | null;
    loadedLimit: number;
    categories: NotificationCategories;
    /** 视图范围内的未读数：合流 = totalUnseen，聚焦 = 该账号的未读数。 */
    unseenCount: number;
    unreadInviteCount: number;
    recentDismissibleCount: number;
    recentLocalCount: number;
    drawerHiddenIds: ReadonlySet<string>;
    isCenterOpen: boolean;
    loadStatus: LoadStatus;
    detail: string;
    markAllSeenProgress: MarkAllSeenProgress | null;
    markAllSeenFailedIds: string[];
    /** 账号 → 该账号的通知行（唯一真值，按时间倒序）。 */
    rowsByOwner: Record<string, NotificationRow[]>;
    /** 账号 → 该账号的未读数。 */
    unseenByOwner: Record<string, number>;
    /** 全部账号未读数之和（兼容层：给需要「全局红点」的调用方）。 */
    totalUnseen: number;
    /**
     * 账号 → 该账号的**后端**未读计数（`account_overview` 口径：v1+v2 里
     * `seen = 0` 且未过期的全部行），由 services/accountRegistryService 镜像写入。
     *
     * 与 `unseenByOwner`（已加载行派生）口径不同：未加载的行、v1 其它类型都算在后端计数里，
     * 聚合卡 / 聚合面板显示的正是这个数字 —— 「全部已读」按钮的可用性必须跟它同源，
     * 否则会出现「卡片有数字、按钮灰着」。
     */
    backendUnreadByOwner: Record<string, number>;
    /** 全部账号的后端未读合计。 */
    backendUnreadTotal: number;
    /** 账号 → 该账号的「更早一页」游标；null = 没有更早的数据。 */
    olderCursorByOwner: Record<string, NotificationListCursor | null>;
    viewScope: NotificationViewScope;
    setLoadState(loadStatus: LoadStatus, detail: string): void;
    setViewScope(scope: NotificationViewScope): void;
    /** 写入后端未读计数镜像（按账号）；内容未变时保持引用，避免无谓重渲染。 */
    setBackendUnreadCounts(counts: Record<string, number>): void;
    setLoadedRowsForOwner(
        ownerUserId: string,
        rows: NotificationRow[],
        olderCursor: NotificationListCursor | null,
        loadedLimit: number
    ): void;
    appendOlderRowsForOwner(
        ownerUserId: string,
        rows: NotificationRow[],
        olderCursor: NotificationListCursor | null
    ): void;
    clearRows(loadStatus: LoadStatus, detail: string): void;
    setCenterOpen(isCenterOpen: boolean): void;
    upsertNotification(
        notification: NotificationRow,
        ownerUserId: string
    ): void;
    patchNotification(id: string, fields: NotificationPatch): void;
    expireNotifications(idSet: ReadonlySet<string>, ownerUserId?: string): void;
    markNotificationsSeen(
        idSet: ReadonlySet<string>,
        ownerUserId?: string
    ): void;
    flagReadFailure(id: string): void;
    hideFromDrawer(ids: ReadonlySet<string>): void;
    startMarkAllSeen(progress: MarkAllSeenProgress): void;
    updateMarkAllSeenProgress(
        update: (progress: MarkAllSeenProgress) => MarkAllSeenProgress
    ): void;
    finishMarkAllSeen(failedIds: string[]): void;
    reset(): void;
};

function createEmptyCategories(): NotificationCategories {
    return {
        friend: { unseen: [], recent: [] },
        group: { unseen: [], recent: [] },
        other: { unseen: [], recent: [] }
    };
}

function buildNotificationDerivedState(
    rows: NotificationRow[],
    drawerHiddenIds: ReadonlySet<string>
): NotificationDerivedState {
    const categories = createEmptyCategories();
    const recentCutoff = Date.now() - RECENT_WINDOW_MS;
    let unseenCount = 0;
    let unreadInviteCount = 0;
    let recentDismissibleCount = 0;
    let recentLocalCount = 0;

    for (const notification of rows) {
        if (isUnreadInvite(notification)) {
            unreadInviteCount += 1;
        }
        const category = getNotificationCategory(
            String(notification?.type || '')
        );
        const bucket = categories[category] || categories.other;
        if (isUnseenNotification(notification)) {
            bucket.unseen.push(notification);
            unseenCount += 1;
            continue;
        }
        if (isRecentDismissible(notification, recentCutoff)) {
            recentDismissibleCount += 1;
        }
        if (
            isRecentNotification(notification, recentCutoff) &&
            !isReadPendingAction(notification) &&
            !(notification.id && drawerHiddenIds.has(notification.id))
        ) {
            if (notification.type === 'groupChange') {
                recentLocalCount += 1;
            }
            bucket.recent.push(notification);
        }
    }

    return {
        categories,
        unseenCount,
        unreadInviteCount,
        recentDismissibleCount,
        recentLocalCount
    };
}

function isRecentNotification(
    notification: NotificationRow,
    recentCutoff: number
): boolean {
    return (
        !isNotificationExpired(notification) &&
        getNotificationTs(notification) > recentCutoff
    );
}

const DRAWER_HIDDEN_WHEN_READ_TYPES = new Set<string>([
    'friendRequest',
    'invite',
    'requestInvite',
    'boop',
    'group.invite'
]);

function isReadPendingAction(notification: NotificationRow): boolean {
    return (
        notification.seen === true &&
        DRAWER_HIDDEN_WHEN_READ_TYPES.has(notification.type ?? '')
    );
}

export function isRecentDismissible(
    notification: NotificationRow,
    recentCutoff: number
): boolean {
    return (
        !isUnseenNotification(notification) &&
        isRecentNotification(notification, recentCutoff) &&
        getDismissResponse(notification.responses) !== null
    );
}

function notificationRowsCapacity(currentLength: number): number {
    return Math.max(NOTIFICATION_ROWS_MAX_ENTRIES, currentLength);
}

function reuseUnchangedRows(
    nextRows: NotificationRow[],
    currentRows: NotificationRow[]
): NotificationRow[] {
    if (!currentRows.length) {
        return nextRows;
    }
    const currentById = new Map<string, NotificationRow>();
    for (const row of currentRows) {
        if (row.id) {
            currentById.set(row.id, row);
        }
    }
    return nextRows.map((row) => {
        const current = row.id ? currentById.get(row.id) : undefined;
        return current && structuralEqual(current, row) ? current : row;
    });
}

function sortRows(rows: NotificationRow[]): NotificationRow[] {
    return [...rows].sort((left, right) => {
        const leftTime = getNotificationTs(left);
        const rightTime = getNotificationTs(right);
        if (leftTime !== rightTime) {
            return rightTime - leftTime;
        }
        return String(right?.id || '').localeCompare(String(left?.id || ''));
    });
}

/** 单个账号的行：排序 + 按容量截断（与旧实现同款语义，只是作用域变成账号）。 */
function normalizeOwnerRows(
    rows: NotificationRow[],
    capacity = Number.POSITIVE_INFINITY
): NotificationRow[] {
    const sortedRows = sortRows(rows);
    return sortedRows.length > capacity
        ? sortedRows.slice(0, capacity)
        : sortedRows;
}

function unseenCountOf(rows: NotificationRow[]): number {
    let count = 0;
    for (const notification of rows) {
        if (isUnseenNotification(notification)) {
            count += 1;
        }
    }
    return count;
}

function buildOwnerDerived(rowsByOwner: Record<string, NotificationRow[]>): {
    unseenByOwner: Record<string, number>;
    totalUnseen: number;
} {
    const unseenByOwner: Record<string, number> = {};
    let totalUnseen = 0;
    for (const [ownerUserId, rows] of Object.entries(rowsByOwner)) {
        const count = unseenCountOf(rows);
        unseenByOwner[ownerUserId] = count;
        totalUnseen += count;
    }
    return { unseenByOwner, totalUnseen };
}

/** 视图范围内的行：聚焦 = 该账号自己的切片；合流 = 各账号按时间归并。 */
function scopeRows(
    rowsByOwner: Record<string, NotificationRow[]>,
    scope: NotificationViewScope
): NotificationRow[] {
    if (scope.kind === 'owner') {
        return rowsByOwner[scope.ownerUserId] ?? EMPTY_ROWS;
    }
    const owners = Object.keys(rowsByOwner);
    if (owners.length === 0) {
        return EMPTY_ROWS;
    }
    if (owners.length === 1) {
        return rowsByOwner[owners[0]];
    }
    const merged: NotificationRow[] = [];
    for (const ownerUserId of owners) {
        merged.push(...rowsByOwner[ownerUserId]);
    }
    return sortRows(merged);
}

/** 视图范围内的「还有更早数据」游标：合流时任一账号还有就非空。 */
function scopeOlderCursor(
    olderCursorByOwner: Record<string, NotificationListCursor | null>,
    scope: NotificationViewScope
): NotificationListCursor | null {
    if (scope.kind === 'owner') {
        return olderCursorByOwner[scope.ownerUserId] ?? null;
    }
    let oldest: NotificationListCursor | null = null;
    for (const cursor of Object.values(olderCursorByOwner)) {
        if (!cursor) {
            continue;
        }
        if (!oldest || String(cursor.createdAt) < String(oldest.createdAt)) {
            oldest = cursor;
        }
    }
    return oldest;
}

function scopeSlicesUnchanged(
    previous: Record<string, NotificationRow[]>,
    next: Record<string, NotificationRow[]>,
    scope: NotificationViewScope
): boolean {
    if (scope.kind === 'owner') {
        return (
            (previous[scope.ownerUserId] ?? EMPTY_ROWS) ===
            (next[scope.ownerUserId] ?? EMPTY_ROWS)
        );
    }
    const owners = new Set([...Object.keys(previous), ...Object.keys(next)]);
    for (const ownerUserId of owners) {
        if (
            (previous[ownerUserId] ?? EMPTY_ROWS) !==
            (next[ownerUserId] ?? EMPTY_ROWS)
        ) {
            return false;
        }
    }
    return true;
}

export function mergeLoadedNotificationRows(
    loadedRows: NotificationRow[],
    currentRows: NotificationRow[]
): NotificationRow[] {
    const loadedRowsById = new Map<string, NotificationRow>();
    for (const row of loadedRows) {
        if (row.id) {
            loadedRowsById.set(row.id, row);
        }
    }
    const currentIds = new Set<string>();
    const mergedCurrentRows = currentRows.map((row) => {
        if (!row.id) {
            return row;
        }
        currentIds.add(row.id);
        return { ...loadedRowsById.get(row.id), ...row };
    });
    return [
        ...mergedCurrentRows,
        ...loadedRows.filter((row) => !row.id || !currentIds.has(row.id))
    ];
}

export function markRowsSeen(
    rows: NotificationRow[],
    idSet: ReadonlySet<string>
): NotificationRow[] {
    if (!idSet.size) {
        return rows;
    }
    return rows.map((row) =>
        row.id && idSet.has(row.id) ? { ...row, seen: true } : row
    );
}

function withoutFailedIds(
    failedIds: string[],
    idSet: ReadonlySet<string>
): string[] {
    return failedIds.some((id) => idSet.has(id))
        ? failedIds.filter((id) => !idSet.has(id))
        : failedIds;
}

export function selectCanMarkAllSeen(
    state: Pick<
        VrcNotificationStore,
        | 'unseenCount'
        | 'unreadInviteCount'
        | 'recentDismissibleCount'
        | 'recentLocalCount'
        | 'markAllSeenProgress'
        | 'viewScope'
        | 'backendUnreadByOwner'
        | 'backendUnreadTotal'
    >
): boolean {
    return (
        state.markAllSeenProgress === null &&
        (state.unseenCount > 0 ||
            state.unreadInviteCount > 0 ||
            state.recentDismissibleCount > 0 ||
            // 上游：本地产生的群组变更通知（远端标不了已读）也算「有得标」。
            state.recentLocalCount > 0 ||
            // 后端未读 > 0 也可点：已加载行推不出后端口径（v1 其它类型 / 未加载行），
            // 只按前三个派生计数会让「卡片有数字、按钮灰着」。
            selectBackendUnreadCount(state) > 0)
    );
}

/**
 * 「全部已读」入口的**可见性**口径：只认真正还有未读的行。
 *
 * 与 `selectCanMarkAllSeen` 的差别：
 * - 不看 `recentDismissibleCount`（最近可忽略的行早已读过），否则导航栏会常驻一颗
 *   点了也没变化的按钮；
 * - 不看 `markAllSeenProgress`：进行中的转圈由调用方自己的 pending 状态负责，
 *   这样按钮不会在「开始收集行」之前就消失。
 */
export function selectHasUnreadToMark(
    state: Pick<
        VrcNotificationStore,
        | 'unseenCount'
        | 'unreadInviteCount'
        | 'viewScope'
        | 'backendUnreadByOwner'
        | 'backendUnreadTotal'
    >
): boolean {
    return (
        state.unseenCount > 0 ||
        state.unreadInviteCount > 0 ||
        selectBackendUnreadCount(state) > 0
    );
}

/**
 * 当前视图范围内的后端未读数：合流 = 全部账号合计；聚焦 / 单账号 = 该账号自己。
 *
 * 范围必须与「全部已读」实际标记的范围一致（聚合态跨全部账号，聚焦态只标聚焦账号），
 * 否则用户会看到跨账号合计却只清了一个账号。
 */
export function selectBackendUnreadCount(
    state: Pick<
        VrcNotificationStore,
        'viewScope' | 'backendUnreadByOwner' | 'backendUnreadTotal'
    >
): number {
    if (state.viewScope.kind === 'owner') {
        return state.backendUnreadByOwner[state.viewScope.ownerUserId] ?? 0;
    }
    return state.backendUnreadTotal;
}

export function selectMarkAllSeenRowState(
    state: Pick<
        VrcNotificationStore,
        'markAllSeenProgress' | 'markAllSeenFailedIds'
    >,
    id: string | null | undefined
): MarkAllSeenRowState {
    if (!id) {
        return null;
    }
    const progress = state.markAllSeenProgress;
    if (progress?.activeId === id) {
        return 'active';
    }
    if (progress?.queuedIds.includes(id)) {
        return 'queued';
    }
    return state.markAllSeenFailedIds.includes(id) ? 'failed' : null;
}

/** 行的归属账号（按 id 在各账号切片里找）；找不到返回 undefined。 */
export function resolveNotificationOwnerUserId(
    state: Pick<VrcNotificationStore, 'rowsByOwner'>,
    id: string | null | undefined
): string | undefined {
    const normalizedId = typeof id === 'string' ? id.trim() : '';
    if (!normalizedId) {
        return undefined;
    }
    for (const [ownerUserId, rows] of Object.entries(state.rowsByOwner)) {
        if (rows.some((row) => row.id === normalizedId)) {
            return ownerUserId;
        }
    }
    return undefined;
}

/** 按 owner 重建视图派生状态（rows / categories / 计数 / 游标）。 */
function nextViewState(
    state: VrcNotificationStore,
    rowsByOwner: Record<string, NotificationRow[]>,
    olderCursorByOwner: Record<string, NotificationListCursor | null>
) {
    const rows = scopeSlicesUnchanged(
        state.rowsByOwner,
        rowsByOwner,
        state.viewScope
    )
        ? state.rows
        : scopeRows(rowsByOwner, state.viewScope);
    return {
        rows,
        ...buildNotificationDerivedState(rows, state.drawerHiddenIds),
        olderCursor: scopeOlderCursor(olderCursorByOwner, state.viewScope)
    };
}

const initialState = {
    rows: EMPTY_ROWS,
    olderCursor: null,
    loadedLimit: NOTIFICATION_LIST_LOAD_LIMIT,
    categories: createEmptyCategories(),
    unseenCount: 0,
    unreadInviteCount: 0,
    recentDismissibleCount: 0,
    recentLocalCount: 0,
    drawerHiddenIds: new Set<string>(),
    isCenterOpen: false,
    loadStatus: 'idle' as LoadStatus,
    detail: '',
    markAllSeenProgress: null,
    markAllSeenFailedIds: [] as string[],
    rowsByOwner: EMPTY_ROWS_BY_OWNER,
    unseenByOwner: EMPTY_UNSEEN_BY_OWNER,
    totalUnseen: 0,
    backendUnreadByOwner: EMPTY_BACKEND_UNREAD_BY_OWNER,
    backendUnreadTotal: 0,
    olderCursorByOwner: EMPTY_CURSOR_BY_OWNER,
    viewScope: ALL_OWNERS_SCOPE
};

export const useVrcNotificationStore = create<VrcNotificationStore>((set) => ({
    ...initialState,
    setLoadState(loadStatus, detail) {
        set({ loadStatus, detail });
    },
    setViewScope(scope) {
        set((state) => {
            const sameScope =
                state.viewScope.kind === scope.kind &&
                (scope.kind === 'all' ||
                    (state.viewScope.kind === 'owner' &&
                        state.viewScope.ownerUserId === scope.ownerUserId));
            if (sameScope) {
                return state;
            }
            return {
                viewScope: scope,
                ...nextViewState(
                    { ...state, viewScope: scope },
                    state.rowsByOwner,
                    state.olderCursorByOwner
                )
            };
        });
    },
    setBackendUnreadCounts(counts) {
        set((state) => {
            let total = 0;
            let changed =
                Object.keys(counts).length !==
                Object.keys(state.backendUnreadByOwner).length;
            for (const [ownerUserId, count] of Object.entries(counts)) {
                total += count;
                if (state.backendUnreadByOwner[ownerUserId] !== count) {
                    changed = true;
                }
            }
            if (!changed && state.backendUnreadTotal === total) {
                return state;
            }
            return { backendUnreadByOwner: counts, backendUnreadTotal: total };
        });
    },
    setLoadedRowsForOwner(ownerUserId, rows, olderCursor, loadedLimit) {
        set((state) => {
            const currentRows = state.rowsByOwner[ownerUserId] ?? EMPTY_ROWS;
            const nextRowsByOwner = {
                ...state.rowsByOwner,
                [ownerUserId]: normalizeOwnerRows(
                    reuseUnchangedRows(rows, currentRows)
                )
            };
            const nextCursorByOwner = {
                ...state.olderCursorByOwner,
                [ownerUserId]: olderCursor
            };
            return {
                ...state,
                ...buildOwnerDerived(nextRowsByOwner),
                rowsByOwner: nextRowsByOwner,
                olderCursorByOwner: nextCursorByOwner,
                ...nextViewState(state, nextRowsByOwner, nextCursorByOwner),
                loadedLimit,
                loadStatus: 'ready'
            };
        });
    },
    appendOlderRowsForOwner(ownerUserId, rows, olderCursor) {
        set((state) => {
            const currentRows = state.rowsByOwner[ownerUserId] ?? EMPTY_ROWS;
            const knownIds = new Set(currentRows.map((row) => row.id));
            const nextRowsByOwner = {
                ...state.rowsByOwner,
                [ownerUserId]: normalizeOwnerRows([
                    ...currentRows,
                    ...rows.filter((row) => !knownIds.has(row.id))
                ])
            };
            const nextCursorByOwner = {
                ...state.olderCursorByOwner,
                [ownerUserId]: olderCursor
            };
            return {
                ...state,
                ...buildOwnerDerived(nextRowsByOwner),
                rowsByOwner: nextRowsByOwner,
                olderCursorByOwner: nextCursorByOwner,
                ...nextViewState(state, nextRowsByOwner, nextCursorByOwner),
                loadedLimit: state.loadedLimit + rows.length
            };
        });
    },
    clearRows(loadStatus, detail) {
        set((state) => ({
            ...initialState,
            // 后端未读镜像来自账号注册表，与会话行无关：清行不清它，
            // 否则切账号那一瞬间「全部已读」会灰掉而卡片数字还在。
            backendUnreadByOwner: state.backendUnreadByOwner,
            backendUnreadTotal: state.backendUnreadTotal,
            isCenterOpen: state.isCenterOpen,
            // 上游口径：抽屉里已收起的行（`hideFromDrawer`）跨清行保留，
            // 只有 `reset()` 才整份丢掉 —— 否则重新拉一次行它们又冒出来。
            drawerHiddenIds: state.drawerHiddenIds,
            loadStatus,
            detail
        }));
    },
    setCenterOpen(isCenterOpen) {
        set({ isCenterOpen });
    },
    upsertNotification(notification, ownerUserId) {
        set((state) => {
            const currentRows = state.rowsByOwner[ownerUserId] ?? EMPTY_ROWS;
            const existing = currentRows.find(
                (row) => row.id === notification.id
            );
            const merged: NotificationRow = { ...existing, ...notification };
            if (existing?.seen === true) {
                merged.seen = true;
            }
            const rows = [
                merged,
                ...currentRows.filter((row) => row.id !== notification.id)
            ];
            let nextRows = normalizeOwnerRows(
                rows,
                notificationRowsCapacity(currentRows.length)
            );
            if (!nextRows.some((row) => row.id === notification.id)) {
                // 被容量挤出时仍要保留这条刚到的通知（与旧实现一致）。
                nextRows = normalizeOwnerRows([
                    merged,
                    ...nextRows.slice(0, -1)
                ]);
            }
            const nextRowsByOwner = {
                ...state.rowsByOwner,
                [ownerUserId]: nextRows
            };
            return {
                ...state,
                ...buildOwnerDerived(nextRowsByOwner),
                rowsByOwner: nextRowsByOwner,
                ...nextViewState(
                    state,
                    nextRowsByOwner,
                    state.olderCursorByOwner
                )
            };
        });
    },
    patchNotification(id, fields) {
        set((state) => {
            const patch = nonEmptyNotificationPatch(fields);
            if (!Object.keys(patch).length) {
                return state;
            }
            let changed = false;
            const nextRowsByOwner: Record<string, NotificationRow[]> = {};
            for (const [ownerUserId, rows] of Object.entries(
                state.rowsByOwner
            )) {
                let ownerChanged = false;
                const nextRows = rows.map((row: NotificationRow) => {
                    if (row.id !== id) {
                        return row;
                    }
                    const details = isRecord(row.details) ? row.details : {};
                    const detailsPatch = notificationDetailsPatch(patch);
                    ownerChanged = true;
                    return {
                        ...row,
                        ...patch,
                        ...(Object.keys(detailsPatch).length
                            ? { details: { ...details, ...detailsPatch } }
                            : {})
                    };
                });
                changed = changed || ownerChanged;
                nextRowsByOwner[ownerUserId] = ownerChanged
                    ? normalizeOwnerRows(nextRows)
                    : rows;
            }
            if (!changed) {
                return state;
            }
            return {
                ...state,
                ...buildOwnerDerived(nextRowsByOwner),
                rowsByOwner: nextRowsByOwner,
                ...nextViewState(
                    state,
                    nextRowsByOwner,
                    state.olderCursorByOwner
                )
            };
        });
    },
    expireNotifications(idSet, ownerUserId) {
        const expiresAt = new Date().toISOString();
        set((state) => {
            let changed = false;
            const nextRowsByOwner: Record<string, NotificationRow[]> = {};
            for (const [owner, rows] of Object.entries(state.rowsByOwner)) {
                if (ownerUserId && owner !== ownerUserId) {
                    nextRowsByOwner[owner] = rows;
                    continue;
                }
                let ownerChanged = false;
                const nextRows = rows.map((row) => {
                    if (!row.id || !idSet.has(row.id)) {
                        return row;
                    }
                    ownerChanged = true;
                    return {
                        ...row,
                        expiresAt,
                        expired: true,
                        seen: true
                    };
                });
                changed = changed || ownerChanged;
                nextRowsByOwner[owner] = ownerChanged ? nextRows : rows;
            }
            return {
                ...state,
                ...(changed
                    ? {
                          ...buildOwnerDerived(nextRowsByOwner),
                          rowsByOwner: nextRowsByOwner,
                          ...nextViewState(
                              state,
                              nextRowsByOwner,
                              state.olderCursorByOwner
                          )
                      }
                    : {}),
                markAllSeenFailedIds: withoutFailedIds(
                    state.markAllSeenFailedIds,
                    idSet
                )
            };
        });
    },
    markNotificationsSeen(idSet, ownerUserId) {
        set((state) => {
            let changed = false;
            const nextRowsByOwner: Record<string, NotificationRow[]> = {};
            for (const [owner, rows] of Object.entries(state.rowsByOwner)) {
                if (ownerUserId && owner !== ownerUserId) {
                    nextRowsByOwner[owner] = rows;
                    continue;
                }
                const nextRows = markRowsSeen(rows, idSet);
                if (nextRows !== rows) {
                    changed = true;
                }
                nextRowsByOwner[owner] = nextRows;
            }
            return {
                ...state,
                ...(changed
                    ? {
                          ...buildOwnerDerived(nextRowsByOwner),
                          rowsByOwner: nextRowsByOwner,
                          ...nextViewState(
                              state,
                              nextRowsByOwner,
                              state.olderCursorByOwner
                          )
                      }
                    : {}),
                markAllSeenFailedIds: withoutFailedIds(
                    state.markAllSeenFailedIds,
                    idSet
                )
            };
        });
    },
    flagReadFailure(id) {
        set((state) => ({
            markAllSeenFailedIds: [
                ...withoutFailedIds(state.markAllSeenFailedIds, new Set([id])),
                id
            ]
        }));
    },
    hideFromDrawer(ids) {
        set((state) => {
            const drawerHiddenIds = new Set([...state.drawerHiddenIds, ...ids]);
            return {
                drawerHiddenIds,
                ...buildNotificationDerivedState(state.rows, drawerHiddenIds)
            };
        });
    },
    startMarkAllSeen(progress) {
        set({
            markAllSeenProgress: progress,
            markAllSeenFailedIds: []
        });
    },
    updateMarkAllSeenProgress(update) {
        set((state) =>
            state.markAllSeenProgress
                ? {
                      markAllSeenProgress: update(state.markAllSeenProgress)
                  }
                : state
        );
    },
    finishMarkAllSeen(failedIds) {
        set({
            markAllSeenProgress: null,
            markAllSeenFailedIds: failedIds
        });
    },
    reset() {
        set((state) => ({
            ...initialState,
            // 同 clearRows：注册表来的后端未读镜像不随会话行重置。
            backendUnreadByOwner: state.backendUnreadByOwner,
            backendUnreadTotal: state.backendUnreadTotal
        }));
    }
}));
