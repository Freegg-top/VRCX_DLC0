import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { toIsoRangeEnd, toIsoRangeStart } from '@/lib/dateRange';
import type { FriendLogHistoryCursor } from '@/platform/tauri/bindings';
import friendLogHistoryRepository from '@/repositories/friendLogHistoryRepository';
import { toSearchKey } from '@/services/confusables';
import { useFriendLogStore } from '@/state/friendLogStore';
import {
    useOwnerDataScope,
    useOwnerDataScopeKey
} from '@/state/ownerDataScope';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    sortRows,
    getFriendLogRowKey,
    type FriendLogRow
} from './friendLogRows';
import { useFriendLogResolvedNames } from './useFriendLogResolvedNames';

const FRIEND_HISTORY_PAGE_SIZE = 80;
/** 「被筛选挡住的新行」探测取最新多少行（不带任何筛选条件）。 */
const HIDDEN_ROWS_PROBE_LIMIT = 20;

/**
 * 「较新的行被当前筛选挡住」的统计（页面据此给不打扰的提示）。
 *
 * - `total`：比当前展示的最新行更新、却被筛选挡住的行数；
 * - `hiddenByHideUnfriends`：其中「清掉页面筛选后仍被『隐藏删除好友』挡住」的条数
 *   （页面只提示、不替用户改这个偏好）。
 */
export type FriendLogHiddenRows = {
    total: number;
    hiddenByHideUnfriends: number;
};

function cursorFor(row: FriendLogRow): FriendLogHistoryCursor {
    return { createdAt: row.created_at, rowId: row.rowId };
}

/**
 * 行的唯一标识（带归属账号）。
 *
 * 聚合态下不同账号的 `rowId` 会撞号（各账号分表各自自增），只按 rowId 去重 /
 * 标记删除会把别的账号的同名行一起吃掉。
 */
function rowIdentityOf(row: FriendLogRow, ownerUserId: string): string {
    return getFriendLogRowKey(row, ownerUserId);
}

/**
 * 查询成功后清掉「本次实际展示范围」的待读（浏览态与搜索态同一套口径）。
 *
 * - 只清本次实际展示的账号：聚焦 / 聚合 = `ownerScope`，单账号 = 活跃账号；
 * - 请求发起后又来了新信号（`revision` 变化）→ 这份结果已经不是「最新」，
 *   待读留给下一轮查询清（否则刚到、还没显示的行会被当成已读）；
 * - 查询失败不会走到这里（catch 分支不清），红点保留。
 */
function acknowledgeDisplayedPending(
    ownerUserIds: readonly string[],
    revisionAtStart: number
): string[] {
    const store = useFriendLogStore.getState();
    if (store.revision !== revisionAtStart) {
        return [];
    }
    return store.clearPendingOwners(ownerUserIds);
}

/**
 * 探测「较新的行被当前筛选挡住」。
 *
 * 信号只说「某账号的好友日志变了」，不带行信息；页面要判断「点开却看不到新行」，
 * 只能拿一份**不带任何筛选**的最新行与本次查询结果比对：
 * 比当前展示的最新行更新、且不在结果里的行 = 被筛选挡住。
 *
 * 纯读探测：失败就静默不给提示，**绝不**改用户的筛选偏好（尤其 hideUnfriends）。
 */
function probeHiddenNewRows({
    currentUserId,
    deletedRowKeys,
    hideUnfriends,
    isStale,
    ownerScope,
    retained,
    setHiddenNewRows
}: {
    currentUserId: string;
    deletedRowKeys: ReadonlySet<string>;
    hideUnfriends: boolean;
    isStale: () => boolean;
    ownerScope: string[] | null;
    retained: FriendLogRow[];
    setHiddenNewRows: (value: FriendLogHiddenRows | null) => void;
}): void {
    friendLogHistoryRepository
        .getFriendLogHistory(currentUserId, {
            ownerUserIds: ownerScope,
            limit: HIDDEN_ROWS_PROBE_LIMIT
        })
        .then((probeRows) => {
            if (isStale()) {
                return;
            }
            const visibleKeys = new Set(
                retained.map((row) => rowIdentityOf(row, currentUserId))
            );
            let newestVisibleAt = Number.NEGATIVE_INFINITY;
            for (const row of retained) {
                const timestamp = Date.parse(row.created_at);
                if (Number.isFinite(timestamp) && timestamp > newestVisibleAt) {
                    newestVisibleAt = timestamp;
                }
            }
            const hiddenRows = probeRows.filter((row) => {
                const key = rowIdentityOf(row, currentUserId);
                if (visibleKeys.has(key) || deletedRowKeys.has(key)) {
                    return false;
                }
                if (newestVisibleAt === Number.NEGATIVE_INFINITY) {
                    return true;
                }
                const timestamp = Date.parse(row.created_at);
                return (
                    !Number.isFinite(timestamp) || timestamp > newestVisibleAt
                );
            });
            const hiddenByHideUnfriends = hiddenRows.filter(
                (row) => row.type === 'Unfriend' && hideUnfriends
            ).length;
            setHiddenNewRows(
                hiddenRows.length
                    ? { total: hiddenRows.length, hiddenByHideUnfriends }
                    : null
            );
        })
        .catch(() => {
            // 探测失败不打扰：不给提示，也不动筛选。
        });
}

export function useFriendLogRows({
    refreshToken,
    searchQuery,
    selectedTypes,
    targetUserId = '',
    dateFrom,
    dateTo
}: {
    refreshToken: number;
    searchQuery: string;
    selectedTypes: string[];
    targetUserId?: string;
    dateFrom: string;
    dateTo: string;
}) {
    const activeUserId =
        useRuntimeStore((state) => state.auth.currentUserId) ?? '';
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    // 数据范围：
    // - 聚焦 = 只查聚焦账号（ownerUserIds = [focused]，userId 同样是聚焦账号）；
    // - 聚合 = 合并注册表里全部账号（ownerUserIds = 全部，userId 给活跃账号兜底），
    //   每行带 ownerUserId，前端据此画账号纹章、按行归属执行操作；
    // - 单账号 / 总开关关 = null（不传，行为与今天完全一致）。
    const ownerScope = useOwnerDataScope();
    const ownerScopeKey = useOwnerDataScopeKey();
    const currentUserId =
        (ownerScope?.length === 1 ? ownerScope[0] : '') || activeUserId;
    const hideUnfriends = usePreferencesStore((state) => state.hideUnfriends);
    const maxRows = usePreferencesStore(
        (state) => state.tableLimits.maxTableSize
    );
    const revision = useFriendLogStore((state) => state.revision);
    const [rows, setRows] = useState<FriendLogRow[]>([]);
    const [rowsOwnerUserId, setRowsOwnerUserId] = useState('');
    const rowsOwnerUserIdRef = useRef('');
    const [loadStatus, setLoadStatus] = useState<
        'idle' | 'running' | 'ready' | 'error'
    >('idle');
    const [detail, setDetail] = useState('');
    const [hasMore, setHasMore] = useState(false);
    const [loadingOlder, setLoadingOlder] = useState(false);
    const [loadOlderFailed, setLoadOlderFailed] = useState(false);
    const [hasUnloadedLatest, setHasUnloadedLatest] = useState(false);
    const [reloadToken, setReloadToken] = useState(0);
    const [liveRefreshToken, setLiveRefreshToken] = useState(0);
    const [hiddenNewRows, setHiddenNewRows] =
        useState<FriendLogHiddenRows | null>(null);
    const requestRef = useRef(0);
    const loadingOlderRef = useRef(false);
    const cursorRef = useRef<FriendLogHistoryCursor | null>(null);
    const windowBeforeRef = useRef<FriendLogHistoryCursor | null>(null);
    const rowsRef = useRef(rows);
    const deletedRowKeysRef = useRef(new Set<string>());
    const removeRow = useCallback((row: FriendLogRow) => {
        const rowKey = rowIdentityOf(row, rowsOwnerUserIdRef.current);
        deletedRowKeysRef.current.add(rowKey);
        const next = rowsRef.current.filter(
            (current) =>
                rowIdentityOf(current, rowsOwnerUserIdRef.current) !== rowKey
        );
        rowsRef.current = next;
        setRows(next);
    }, []);
    const viewingLatestRef = useRef(true);
    const previousQueryRef = useRef('');
    const [loadedQueryKey, setLoadedQueryKey] = useState('');
    const searchMode = Boolean(searchQuery.trim() || dateFrom || dateTo);
    const queryKey = JSON.stringify([
        currentUserId,
        endpoint,
        ownerScopeKey,
        selectedTypes,
        targetUserId,
        hideUnfriends,
        searchQuery.trim(),
        dateFrom,
        dateTo
    ]);
    const normalQueryKey = JSON.stringify([queryKey, reloadToken]);
    const excludedTypes = useMemo(
        () =>
            hideUnfriends && !selectedTypes.includes('Unfriend')
                ? ['Unfriend']
                : [],
        [hideUnfriends, selectedTypes]
    );
    const queryOptions = useMemo(
        () => ({
            ...(targetUserId ? { targetUserId } : {}),
            types: selectedTypes,
            excludedTypes,
            dateFrom: toIsoRangeStart(dateFrom),
            dateTo: toIsoRangeEnd(dateTo)
        }),
        [targetUserId, selectedTypes, excludedTypes, dateFrom, dateTo]
    );

    const reloadLatest = useCallback(() => {
        windowBeforeRef.current = null;
        viewingLatestRef.current = true;
        setHasUnloadedLatest(false);
        setReloadToken((token) => token + 1);
    }, []);
    const setViewingLatest = useCallback(
        (latest: boolean) => {
            viewingLatestRef.current = latest && !hasUnloadedLatest;
        },
        [hasUnloadedLatest]
    );
    const seenRevisionRef = useRef(revision);
    useEffect(() => {
        if (seenRevisionRef.current === revision) return;
        seenRevisionRef.current = revision;
        // 搜索态同样就地重查：否则用户停在搜索结果上时，新变化点亮的红点
        // 等不到「查询成功」那一轮，只能一直亮到手动刷新 / 改筛选。
        if (viewingLatestRef.current) setLiveRefreshToken((token) => token + 1);
        else setHasUnloadedLatest(true);
    }, [revision]);

    useEffect(() => {
        const requestId = ++requestRef.current;
        deletedRowKeysRef.current.clear();
        const changedQuery = previousQueryRef.current !== normalQueryKey;
        previousQueryRef.current = normalQueryKey;
        if (changedQuery) {
            setRows([]);
            rowsRef.current = [];
            windowBeforeRef.current = null;
            viewingLatestRef.current = true;
            setHasUnloadedLatest(false);
        }
        rowsOwnerUserIdRef.current = currentUserId;
        setRowsOwnerUserId(currentUserId);
        setLoadedQueryKey(queryKey);
        cursorRef.current = null;
        loadingOlderRef.current = false;
        setLoadingOlder(false);
        setLoadOlderFailed(false);
        setHasMore(false);
        setDetail('');
        // 上一轮探测的提示只对上一轮的筛选/范围成立。
        setHiddenNewRows(null);
        if (!currentUserId) {
            setLoadStatus('idle');
            return;
        }
        setLoadStatus('running');
        const limit = Math.max(
            FRIEND_HISTORY_PAGE_SIZE,
            rowsRef.current.length
        );
        // 本次查询实际展示的账号范围：聚焦 / 聚合 = ownerScope，单账号 = 活跃账号。
        const acknowledgedOwnerIds = ownerScope?.length
            ? ownerScope
            : [currentUserId];
        // 请求发起时的信号水位：查询期间又来了变化时，这份结果就不是「最新」，
        // 待读留给下一轮查询清（否则刚到、还没显示的行会被当成已读）。
        const revisionAtStart = useFriendLogStore.getState().revision;
        const windowBefore = windowBeforeRef.current;
        const isLatestWindow = searchMode || !windowBefore;
        friendLogHistoryRepository
            .getFriendLogHistory(currentUserId, {
                ...queryOptions,
                ownerUserIds: ownerScope,
                ...(searchMode
                    ? {}
                    : { cursor: windowBeforeRef.current, limit })
            })
            .then((nextRows) => {
                if (requestRef.current !== requestId) return;
                const retained = deletedRowKeysRef.current.size
                    ? nextRows.filter(
                          (row) =>
                              !deletedRowKeysRef.current.has(
                                  rowIdentityOf(row, currentUserId)
                              )
                      )
                    : nextRows;
                rowsRef.current = retained;
                setRows(retained);
                cursorRef.current = nextRows.length
                    ? cursorFor(nextRows[nextRows.length - 1])
                    : null;
                setHasMore(!searchMode && nextRows.length >= limit);
                setLoadStatus('ready');

                // 查询成功后才清待读，且只清本次实际展示范围内的账号；
                // 查询失败（catch）不清，红点保留。
                const cleared = acknowledgeDisplayedPending(
                    acknowledgedOwnerIds,
                    revisionAtStart
                );
                if (!cleared.length) {
                    return;
                }
                if (!isLatestWindow) {
                    // 用户在看更早的窗口：最新行本来就不在展示范围内，不算「被筛选挡住」。
                    return;
                }
                probeHiddenNewRows({
                    currentUserId,
                    deletedRowKeys: deletedRowKeysRef.current,
                    hideUnfriends,
                    isStale: () => requestRef.current !== requestId,
                    ownerScope,
                    retained,
                    setHiddenNewRows
                });
            })
            .catch(() => {
                if (requestRef.current !== requestId) return;
                setLoadStatus('error');
            });
        return () => {
            requestRef.current += 1;
        };
    }, [
        currentUserId,
        hideUnfriends,
        normalQueryKey,
        ownerScope,
        queryKey,
        queryOptions,
        refreshToken,
        liveRefreshToken,
        searchMode
    ]);

    const loadOlder = useCallback(() => {
        const cursor = cursorRef.current;
        if (
            searchMode ||
            loadingOlderRef.current ||
            loadStatus !== 'ready' ||
            !hasMore ||
            !cursor ||
            !currentUserId
        )
            return;
        const requestId = requestRef.current;
        loadingOlderRef.current = true;
        setLoadingOlder(true);
        setLoadOlderFailed(false);
        friendLogHistoryRepository
            .getFriendLogHistory(currentUserId, {
                ...queryOptions,
                ownerUserIds: ownerScope,
                cursor,
                limit: FRIEND_HISTORY_PAGE_SIZE
            })
            .then((older) => {
                if (requestRef.current !== requestId) return;
                cursorRef.current = older.length
                    ? cursorFor(older[older.length - 1])
                    : null;
                setHasMore(older.length >= FRIEND_HISTORY_PAGE_SIZE);
                const seen = new Set(
                    rowsRef.current.map((row) =>
                        rowIdentityOf(row, currentUserId)
                    )
                );
                const next = [
                    ...rowsRef.current,
                    ...older.filter(
                        (row) =>
                            !seen.has(rowIdentityOf(row, currentUserId)) &&
                            !deletedRowKeysRef.current.has(
                                rowIdentityOf(row, currentUserId)
                            )
                    )
                ];
                const limit = Math.max(
                    FRIEND_HISTORY_PAGE_SIZE,
                    Number.isFinite(maxRows)
                        ? maxRows
                        : FRIEND_HISTORY_PAGE_SIZE
                );
                const removed = next.length - limit;
                if (removed > 0) {
                    windowBeforeRef.current = cursorFor(next[removed - 1]);
                    setHasUnloadedLatest(true);
                    viewingLatestRef.current = false;
                }
                const retained = removed > 0 ? next.slice(removed) : next;
                rowsRef.current = retained;
                setRows(retained);
            })
            .catch(() => {
                if (requestRef.current === requestId) setLoadOlderFailed(true);
            })
            .finally(() => {
                if (requestRef.current === requestId) {
                    loadingOlderRef.current = false;
                    setLoadingOlder(false);
                }
            });
    }, [
        currentUserId,
        hasMore,
        loadStatus,
        maxRows,
        ownerScope,
        queryOptions,
        searchMode
    ]);

    const visibleRows = useMemo(
        () =>
            rowsOwnerUserId === currentUserId && loadedQueryKey === queryKey
                ? rows
                : [],
        [rowsOwnerUserId, currentUserId, loadedQueryKey, queryKey, rows]
    );
    const resolveDisplayName = useFriendLogResolvedNames(
        currentUserId,
        visibleRows
    );
    const orderedRows = useMemo(() => {
        const query = toSearchKey(searchQuery.trim());
        const filtered = query
            ? visibleRows.filter((row) =>
                  toSearchKey(resolveDisplayName(row)).includes(query)
              )
            : visibleRows;
        return searchMode ? sortRows(filtered) : filtered;
    }, [visibleRows, searchQuery, resolveDisplayName, searchMode]);

    return {
        activeUserId,
        currentUserId,
        detail,
        hiddenNewRows,
        hideUnfriends,
        loadStatus,
        orderedRows,
        resolveDisplayName,
        rows: visibleRows,
        rowsOwnerUserId,
        rowsOwnerUserIdRef,
        setDetail,
        removeRow,
        hasMore,
        loadingOlder,
        loadOlderFailed,
        hasUnloadedLatest,
        loadOlder,
        reloadLatest,
        setViewingLatest,
        searchMode,
        normalQueryKey
    };
}
