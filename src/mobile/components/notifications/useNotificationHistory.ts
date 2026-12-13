import { useCallback, useEffect, useRef, useState } from 'react';

import {
    commands,
    type NotificationActionOutcome,
    type NotificationListCursor,
    type NotificationMarkSeenBatchItem
} from '../../bindings';
import {
    currentMobileUserId,
    describeMobileCommandError,
    ensureMobileUserTables,
    isMobileHostAvailable
} from '../../runtime/mobileHost';
import { loadMobileListPreviewMock } from '../../runtime/mobilePreviewFlag';
import {
    mobileQueryScopeKey,
    readMobileQueryScope,
    type MobileQueryScope
} from '../../runtime/mobileQueryScope';
import { refreshMobileUnreadCount } from '../../runtime/notificationsController';
import { useMobileAccountScopeStore } from '../../state/mobileAccountScopeStore';
import { useMobileNotificationsStore } from '../../state/mobileNotificationsStore';
import { resolveMobileRowActionIdentity } from '../accounts/mobileAccountScopeModel';
import {
    appendHistoryRows,
    isStrictlyOlderHistoryCursor,
    type MobileNotificationHistoryActionKey
} from './notificationHistoryModel';
import {
    canMarkMobileNotificationRead,
    normalizeNotificationText,
    notificationTargetOf,
    sortNotificationRowsDescending,
    type MobileNotificationRow
} from './notificationRowModel';

/**
 * 通知历史页的加载与动作。
 *
 * 与通知页共用同一套后端命令与行模型，差别只在口径：
 *
 * - 列表：`app__notification_list_query`，不带 `includeUnseen`（历史是存档视图，
 *   不需要把「当前未读」补拉进来），按游标一页一页往更早翻；
 * - 动作：只有「标为已读」(`app__notification_mark_seen_batch`) 与
 *   「隐藏并过期」(`app__notification_hide_and_expire`)，不做接受邀请之类的写操作；
 * - 动作成功后同步通知页的渲染镜像与后端口径的未读数，避免两边显示不一致。
 */

/** 每页从后端取的行数。 */
const HISTORY_PAGE_SIZE = 100;

/** 聚合态行上动作被拒绝（拿不到行 owner）时抛给页面提示。 */
export const MOBILE_NOTIFICATION_HISTORY_ROW_OWNER_MISSING =
    'row-owner-missing';

/** 跨账号范围字段：单账号（`null`）时**整个键不存在**（payload 与单账号逐字节一致）。 */
function ownerScopeFields(scope: MobileQueryScope): {
    ownerUserIds?: string[];
} {
    return scope.ownerUserIds ? { ownerUserIds: scope.ownerUserIds } : {};
}

/**
 * 行上动作的身份与数据归属（与通知页同一口径）：
 * 聚合态只认行上的 owner，owner 缺失就拒绝；聚焦 / 单账号按聚焦账号或会话账号。
 */
function resolveHistoryRowIdentity(
    row: MobileNotificationRow,
    scope: MobileQueryScope
): { ownerUserId: string; actingUserId: string | undefined } {
    const rowOwnerUserId = normalizeNotificationText(row.ownerUserId);
    const identity = resolveMobileRowActionIdentity({
        mode: scope.mode,
        focusedUserId: scope.focusedUserId,
        activeUserId: scope.activeUserId,
        rowOwnerUserId
    });
    if (!identity.ok) {
        throw new Error(MOBILE_NOTIFICATION_HISTORY_ROW_OWNER_MISSING);
    }
    return {
        ownerUserId: rowOwnerUserId || scope.activeUserId,
        actingUserId: identity.actingUserId
    };
}

export type NotificationHistoryStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type NotificationHistoryState = {
    status: NotificationHistoryStatus;
    error: string | null;
    rows: MobileNotificationRow[];
    cursor: NotificationListCursor | null;
    hasMore: boolean;
    loadingMore: boolean;
    refreshing: boolean;
    pendingIds: string[];
};

const INITIAL_STATE: NotificationHistoryState = {
    status: 'idle',
    error: null,
    rows: [],
    cursor: null,
    hasMore: false,
    loadingMore: false,
    refreshing: false,
    pendingIds: []
};

function withRowPatch(
    rows: readonly MobileNotificationRow[],
    id: string,
    patch: Partial<MobileNotificationRow>
): MobileNotificationRow[] {
    return rows.map((row) =>
        normalizeNotificationText(row.id) === id ? { ...row, ...patch } : row
    );
}

function unwrapActionOutcome(outcome: NotificationActionOutcome): void {
    if (outcome.status === 'remoteFailed') {
        throw new Error(outcome.remoteError || 'VRChat request failed');
    }
    if (outcome.status === 'remoteOkLocalFailed') {
        throw new Error(outcome.localError || 'Local update failed');
    }
}

/** 通知页镜像里的同一行也标已读（历史页与通知页共用后端事实）。 */
function syncNotificationsStoreSeen(id: string): void {
    const store = useMobileNotificationsStore.getState();
    if (!store.rows.some((row) => normalizeNotificationText(row.id) === id)) {
        return;
    }
    store.setRows(withRowPatch(store.rows, id, { seen: true }));
}

/** 通知页镜像里的同一行摘掉（已经在后端隐藏并过期）。 */
function syncNotificationsStoreRemoved(id: string): void {
    const store = useMobileNotificationsStore.getState();
    if (!store.rows.some((row) => normalizeNotificationText(row.id) === id)) {
        return;
    }
    store.setRows(
        store.rows.filter((row) => normalizeNotificationText(row.id) !== id)
    );
}

export function useNotificationHistory(): {
    state: NotificationHistoryState;
    loadFirstPage: () => Promise<void>;
    loadOlder: () => Promise<void>;
    runAction: (
        row: MobileNotificationRow,
        key: MobileNotificationHistoryActionKey
    ) => Promise<void>;
} {
    const [state, setState] = useState<NotificationHistoryState>(INITIAL_STATE);
    const stateRef = useRef(state);
    const requestSeqRef = useRef(0);
    const mountedRef = useRef(true);

    useEffect(() => {
        stateRef.current = state;
    }, [state]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const setPending = useCallback((id: string, pending: boolean) => {
        setState((current) => ({
            ...current,
            pendingIds: pending
                ? [...new Set([...current.pendingIds, id])]
                : current.pendingIds.filter((entry) => entry !== id)
        }));
    }, []);

    const loadFirstPage = useCallback(async () => {
        if (await loadMobileListPreviewMock()) {
            if (!mountedRef.current) {
                return;
            }
            const rows = useMobileNotificationsStore.getState().rows;
            setState({
                ...INITIAL_STATE,
                status: 'ready',
                rows: sortNotificationRowsDescending(rows)
            });
            return;
        }
        if (!isMobileHostAvailable()) {
            setState((current) => ({
                ...current,
                status: 'host-unavailable',
                refreshing: false
            }));
            return;
        }
        const userId = currentMobileUserId();
        if (!userId) {
            setState({ ...INITIAL_STATE, status: 'ready' });
            return;
        }

        requestSeqRef.current += 1;
        const seq = requestSeqRef.current;
        setState((current) => ({
            ...current,
            status: current.rows.length ? current.status : 'loading',
            refreshing: true,
            error: null
        }));
        try {
            await ensureMobileUserTables(userId);
            const scope = readMobileQueryScope();
            const page = await commands.appNotificationListQuery({
                userId,
                ...ownerScopeFields(scope),
                limit: HISTORY_PAGE_SIZE,
                perTableLimit: HISTORY_PAGE_SIZE * 2,
                includeUnseen: false,
                cursor: null
            });
            if (!mountedRef.current || seq !== requestSeqRef.current) {
                return;
            }
            setState((current) => ({
                ...current,
                status: 'ready',
                error: null,
                rows: sortNotificationRowsDescending(page.items ?? []),
                cursor: page.nextCursor ?? null,
                hasMore: page.hasMore === true,
                refreshing: false
            }));
        } catch (error) {
            if (!mountedRef.current || seq !== requestSeqRef.current) {
                return;
            }
            setState((current) => ({
                ...current,
                status: 'error',
                error: describeMobileCommandError(error),
                refreshing: false
            }));
        }
    }, []);

    const loadOlder = useCallback(async () => {
        const current = stateRef.current;
        if (
            current.loadingMore ||
            current.status !== 'ready' ||
            !current.hasMore ||
            !current.cursor
        ) {
            return;
        }
        const userId = currentMobileUserId();
        if (!userId || !isMobileHostAvailable()) {
            return;
        }
        const cursor = current.cursor;
        const seq = requestSeqRef.current;
        setState((value) => ({ ...value, loadingMore: true }));
        try {
            // 翻页沿用首屏拿到的游标；范围在首屏之后变了由「范围变化重载」兜底。
            const scope = readMobileQueryScope();
            const page = await commands.appNotificationListQuery({
                userId,
                ...ownerScopeFields(scope),
                limit: HISTORY_PAGE_SIZE,
                perTableLimit: HISTORY_PAGE_SIZE * 2,
                includeUnseen: false,
                cursor
            });
            if (!mountedRef.current || seq !== requestSeqRef.current) {
                return;
            }
            const nextCursor = page.nextCursor ?? null;
            // 游标必须严格向更早推进，否则后端游标异常时会一直翻同一页。
            const advanced =
                nextCursor !== null &&
                isStrictlyOlderHistoryCursor(nextCursor, cursor);
            setState((value) => ({
                ...value,
                rows: appendHistoryRows(value.rows, page.items ?? []),
                cursor: advanced ? nextCursor : null,
                hasMore: advanced && page.hasMore === true,
                loadingMore: false
            }));
        } catch (error) {
            if (!mountedRef.current) {
                return;
            }
            setState((value) => ({
                ...value,
                loadingMore: false,
                error: describeMobileCommandError(error)
            }));
        }
    }, []);

    const markRead = useCallback(
        async (row: MobileNotificationRow) => {
            const id = normalizeNotificationText(row.id);
            if (!id || !canMarkMobileNotificationRead(row)) {
                return;
            }
            if (stateRef.current.pendingIds.includes(id)) {
                return;
            }
            if (!isMobileHostAvailable()) {
                throw new Error('host-unavailable');
            }
            const item: NotificationMarkSeenBatchItem = {
                id,
                version: Number(row.version) || 1
            };
            // 行上动作按行 owner 执行（聚合态拿不到 owner 就拒绝）。
            const { actingUserId } = resolveHistoryRowIdentity(
                row,
                readMobileQueryScope()
            );
            const previousRows = stateRef.current.rows;
            setPending(id, true);
            setState((current) => ({
                ...current,
                rows: withRowPatch(current.rows, id, { seen: true })
            }));
            try {
                const result = await commands.appNotificationMarkSeenBatch({
                    items: [item],
                    ...(actingUserId ? { actingUserId } : {})
                });
                const failed = result.items.find(
                    (entry) => entry.state === 'remoteFailed'
                );
                if (failed) {
                    throw new Error(failed.message || 'mark seen failed');
                }
                syncNotificationsStoreSeen(id);
            } catch (error) {
                setState((current) => ({ ...current, rows: previousRows }));
                throw error;
            } finally {
                setPending(id, false);
                await refreshMobileUnreadCount();
            }
        },
        [setPending]
    );

    const hide = useCallback(
        async (row: MobileNotificationRow) => {
            const id = normalizeNotificationText(row.id);
            if (!id) {
                return;
            }
            if (stateRef.current.pendingIds.includes(id)) {
                return;
            }
            if (!isMobileHostAvailable()) {
                throw new Error('host-unavailable');
            }
            const userId = currentMobileUserId();
            if (!userId) {
                throw new Error('no-current-user');
            }
            // 行上动作按**行 owner** 执行（聚合态拿不到 owner 就拒绝，不回退到当前会话）。
            const { ownerUserId, actingUserId } = resolveHistoryRowIdentity(
                row,
                readMobileQueryScope()
            );
            const previousRows = stateRef.current.rows;
            setPending(id, true);
            try {
                const outcome = await commands.appNotificationHideAndExpire({
                    ownerUserId,
                    target: notificationTargetOf(row),
                    ...(actingUserId ? { actingUserId } : {})
                });
                unwrapActionOutcome(outcome);
                setState((current) => ({
                    ...current,
                    rows: current.rows.filter(
                        (entry) => normalizeNotificationText(entry.id) !== id
                    )
                }));
                syncNotificationsStoreRemoved(id);
            } catch (error) {
                setState((current) => ({ ...current, rows: previousRows }));
                throw error;
            } finally {
                setPending(id, false);
                await refreshMobileUnreadCount();
            }
        },
        [setPending]
    );

    const runAction = useCallback(
        async (
            row: MobileNotificationRow,
            key: MobileNotificationHistoryActionKey
        ) => {
            if (key === 'mark-read') {
                await markRead(row);
                return;
            }
            await hide(row);
        },
        [hide, markRead]
    );

    // 账号范围变了（聚合 ↔ 聚焦 / 换聚焦账号 / 换会话账号）就重取首屏：
    // 游标不能跨范围复用。首次加载仍由页面自己触发。
    const focusedUserId = useMobileAccountScopeStore(
        (state_) => state_.focusedUserId
    );
    const multiAccountEnabled = useMobileAccountScopeStore(
        (state_) => state_.multiAccountEnabled
    );
    const accountCount = useMobileAccountScopeStore(
        (state_) => state_.accounts.length
    );
    const scopeKey = mobileQueryScopeKey(readMobileQueryScope());
    const loadedScopeKeyRef = useRef<string | null>(null);
    useEffect(() => {
        if (loadedScopeKeyRef.current === null) {
            loadedScopeKeyRef.current = scopeKey;
            return;
        }
        if (loadedScopeKeyRef.current !== scopeKey) {
            loadedScopeKeyRef.current = scopeKey;
            void loadFirstPage();
        }
    }, [
        scopeKey,
        focusedUserId,
        multiAccountEnabled,
        accountCount,
        loadFirstPage
    ]);

    return { state, loadFirstPage, loadOlder, runAction };
}
