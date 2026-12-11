import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import {
    getFeedRowId,
    normalizeFeedId as normalizeId,
    resolveDisplayNameCandidate,
    resolveFeedUserId
} from '@/components/feed/feedRows';
import type {
    FeedFilterType,
    FeedLoadStatus,
    FeedRow
} from '@/components/feed/feedTypes';
import { useFeedGroupedFriendIds } from '@/components/feed/useFeedGroupedFriendIds';
import { useFeedHiddenUserFilters } from '@/components/feed/useFeedHiddenUserFilters';
import { toIsoRangeStart, toIsoRangeEnd } from '@/lib/dateRange';
import type { FeedCursor } from '@/repositories/feedPersistenceRepository';
import feedRepository from '@/repositories/feedRepository';
import friendLogRepository from '@/repositories/friendLogRepository';
import gameLogRepository from '@/repositories/gameLogRepository';
import type { FeedLiveMergeOptionsBuilder } from '@/services/feedLiveMergeService';
import {
    mergeFeedRowsWithLiveEntries,
    prepareFeedRowsForCommit
} from '@/services/feedLiveMergeService';
import type { AccountRecord } from '@/shared/accounts/identity';
import {
    selectOrderedAccounts,
    useAccountRegistryStore
} from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFeedLiveStore } from '@/state/feedLiveStore';
import { useFriendLogStore } from '@/state/friendLogStore';
import { useOfflineRecordStore } from '@/state/offlineRecordStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import {
    fillSingleScopeRowOwners,
    mergeFeedRowsByRecency,
    resolveFeedAccountScope,
    resolveFeedRowOwnerId
} from './feedAccountScope';
import { subscribeFeedLiveMerge } from './feedLiveMergeScheduler';
import {
    appendUniqueFeedRows,
    FEED_PAGE_SIZE,
    retainFeedRowWindow,
    resolveLastFeedCursor
} from './feedPaging';

type UseFeedRowsOptions = {
    activeFilters: FeedFilterType[];
    dateFrom: string;
    dateTo: string;
    deferredSearchQuery: string;
    favoritesOnly: boolean;
    scopedUserIds: readonly string[];
    preferencesReady: boolean;
};

/** 单个账号的一页结果（合流态每账号各自查询）。 */
type OwnerPage = {
    ownerUserId: string;
    rows: FeedRow[];
    failed: boolean;
};

/** 单账号态的稳定空范围（避免每次渲染新建数组触发依赖抖动）。 */
const EMPTY_OWNER_USER_IDS: string[] = [];

/** 多账号 UI 不可见时使用的稳定空账号列表（走单账号查询）。 */
const EMPTY_ACCOUNTS: AccountRecord[] = [];

export function useFeedRows({
    activeFilters,
    dateFrom,
    dateTo,
    deferredSearchQuery,
    favoritesOnly,
    scopedUserIds,
    preferencesReady
}: UseFeedRowsOptions) {
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const isFavoritesLoaded = useSessionStore(
        (state) => state.isFavoritesLoaded
    );
    const favoriteUserIds = useFeedGroupedFriendIds(favoritesOnly);
    const {
        excludedUserIds: hiddenExcludedUserIds,
        locationHiddenUserIds: hiddenUserIds
    } = useFeedHiddenUserFilters();
    const feedPersistenceDisabled = usePreferencesStore(
        (state) => state.feedPersistenceDisabled
    );
    const friendLogRevision = useFriendLogStore((state) => state.revision);
    const backfillRevision = useOfflineRecordStore(
        (state) => state.backfillRevision
    );
    const registryAccounts = useAccountRegistryStore(
        useShallow(selectOrderedAccounts)
    );
    // 温备数据版本：一轮温备同步刚写入非会话账号的数据时 +1，
    // 合流 feed 据此重新查询（否则新落库的行要等用户手动刷新才出现）。
    // 仅多账号范围（合流 / 聚焦非当前账号）消费该版本：单账号视图的
    // 数据来自当前会话的实时推送，温备不会写它的表，重查只是白费。
    const warmSyncRevisionRaw = useAccountRegistryStore(
        (state) => state.warmSyncRevision
    );
    // 多账号 UI 不可见（单账号 / 总开关关）时按单账号查询：
    // 账号列表清空 + 忽略聚焦态，resolveFeedAccountScope 走 zero 改动的 single 路径。
    const multiAccountUi = useMultiAccountUi();
    const accounts = multiAccountUi ? registryAccounts : EMPTY_ACCOUNTS;
    const [rows, setRows] = useState<FeedRow[]>([]);
    const [friendLogSeedNamesById, setFriendLogSeedNamesById] = useState<
        Record<string, string>
    >({});
    const [resolvedGameLogNamesById, setResolvedGameLogNamesById] = useState<
        Record<string, string>
    >({});
    const [loadStatus, setLoadStatus] = useState<FeedLoadStatus>('idle');
    const [hasMore, setHasMore] = useState(false);
    const [hasUnloadedLatest, setHasUnloadedLatest] = useState(false);
    const [newSinceLeftCount, setNewSinceLeftCount] = useState(0);
    const [latestReloadToken, setLatestReloadToken] = useState(0);
    const [loadingOlder, setLoadingOlder] = useState(false);
    const cursorRef = useRef<FeedCursor | null>(null);
    // 合流态：每个账号各自持游标与「还有更早」标记（Rust 合流查询不提供跨账号游标）。
    const ownerCursorsRef = useRef<Map<string, FeedCursor | null>>(new Map());
    const ownerHasMoreRef = useRef<Map<string, boolean>>(new Map());
    const requestIdRef = useRef(0);
    const lastLiveFeedSequenceRef = useRef(0);
    const rowsRef = useRef(rows);
    const liveMergeRequestIdRef = useRef(0);
    const unresolvedUserIdsRef = useRef<Set<string>>(new Set());
    const viewingLatestRef = useRef(true);
    const hasUnloadedLatestRef = useRef(false);

    const searchMode = Boolean(
        deferredSearchQuery.trim() || scopedUserIds.length || dateFrom || dateTo
    );
    const scopeFocusedUserId = useAccountScopeStore(
        (state) => state.focusedUserId
    );
    // 聚焦态只在多账号 UI 可见时生效。
    const focusedUserId = multiAccountUi ? scopeFocusedUserId : null;
    // 账号范围：单账号（零改动）/ 聚焦其它账号 / 合流（账号 ≥2）。
    const scope = useMemo(
        () =>
            resolveFeedAccountScope({
                accounts,
                focusedUserId,
                currentUserId
            }),
        [accounts, currentUserId, focusedUserId]
    );
    const isScopedMulti = scope.kind === 'multi';
    const scopeOwnerUserIds = isScopedMulti
        ? scope.ownerUserIds
        : EMPTY_OWNER_USER_IDS;
    const scopeOwnerKey = scopeOwnerUserIds.join(',');
    // 单账号范围固定为 0：温备版本变化不触发任何重查（避免单账号 /
    // 聚焦当前账号时无谓的整页重查与分页重置）。
    const warmSyncRevision = isScopedMulti ? warmSyncRevisionRaw : 0;
    const normalQueryKey = useMemo(
        () =>
            JSON.stringify({
                activeFilters,
                backfillRevision,
                currentUserId,
                favoriteUserIds,
                feedPersistenceDisabled,
                focusedUserId,
                hiddenExcludedUserIds,
                hiddenUserIds,
                latestReloadToken,
                scopeOwnerKey,
                warmSyncRevision
            }),
        [
            activeFilters,
            backfillRevision,
            currentUserId,
            favoriteUserIds,
            feedPersistenceDisabled,
            focusedUserId,
            hiddenExcludedUserIds,
            hiddenUserIds,
            latestReloadToken,
            scopeOwnerKey,
            warmSyncRevision
        ]
    );
    const friendLogNamesById = useMemo(
        () => ({ ...friendLogSeedNamesById, ...resolvedGameLogNamesById }),
        [friendLogSeedNamesById, resolvedGameLogNamesById]
    );

    useEffect(() => {
        rowsRef.current = rows;
    }, [rows]);

    const clearNewSinceLeftCount = useCallback(() => {
        setNewSinceLeftCount((current) => (current === 0 ? current : 0));
    }, []);

    const updateHasUnloadedLatest = useCallback(
        (value: boolean) => {
            hasUnloadedLatestRef.current = value;
            setHasUnloadedLatest((current) =>
                current === value ? current : value
            );
            if (!value) {
                clearNewSinceLeftCount();
            }
        },
        [clearNewSinceLeftCount]
    );

    const setViewingLatest = useCallback(
        (value: boolean) => {
            viewingLatestRef.current = value && !hasUnloadedLatestRef.current;
            if (viewingLatestRef.current) {
                clearNewSinceLeftCount();
            }
        },
        [clearNewSinceLeftCount]
    );

    const reloadLatest = useCallback(() => {
        viewingLatestRef.current = true;
        updateHasUnloadedLatest(false);
        setLatestReloadToken((current) => current + 1);
    }, [updateHasUnloadedLatest]);

    const commitRowsToWindow = useCallback(
        (nextRows: FeedRow[], edge: 'latest' | 'oldest') => {
            const retainedRows = retainFeedRowWindow(nextRows, edge);
            if (retainedRows !== nextRows) {
                if (edge === 'latest') {
                    cursorRef.current = resolveLastFeedCursor(retainedRows);
                    if (
                        !feedPersistenceDisabled &&
                        cursorRef.current !== null
                    ) {
                        setHasMore(true);
                    }
                } else {
                    updateHasUnloadedLatest(true);
                }
            }
            rowsRef.current = retainedRows;
            setRows(retainedRows);
        },
        [feedPersistenceDisabled, updateHasUnloadedLatest]
    );

    const hasAnyOwnerMore = useCallback(
        () =>
            Array.from(ownerHasMoreRef.current.values()).some(
                (ownerHasMore) => ownerHasMore
            ),
        []
    );

    /**
     * 合流态提交：先按时间归并排序，再走同一套窗口裁剪；
     * 裁剪发生时游标按保留集重算，避免指向已被裁掉的行。
     */
    const commitScopedRowsToWindow = useCallback(
        (nextRows: FeedRow[], edge: 'latest' | 'oldest') => {
            const sortedRows = mergeFeedRowsByRecency(nextRows);
            const retainedRows = retainFeedRowWindow(sortedRows, edge);
            if (retainedRows !== sortedRows) {
                if (edge === 'oldest') {
                    updateHasUnloadedLatest(true);
                }
                for (const ownerUserId of ownerCursorsRef.current.keys()) {
                    const cursor = resolveLastFeedCursor(
                        retainedRows.filter(
                            (row) =>
                                resolveFeedRowOwnerId(row, currentUserId) ===
                                ownerUserId
                        )
                    );
                    ownerCursorsRef.current.set(ownerUserId, cursor);
                    if (cursor === null) {
                        ownerHasMoreRef.current.set(ownerUserId, false);
                    }
                }
            }
            setHasMore(
                !feedPersistenceDisabled && !searchMode && hasAnyOwnerMore()
            );
            rowsRef.current = retainedRows;
            setRows(retainedRows);
        },
        [
            currentUserId,
            feedPersistenceDisabled,
            hasAnyOwnerMore,
            searchMode,
            updateHasUnloadedLatest
        ]
    );

    const commitRows = useCallback(
        (nextRows: FeedRow[], edge: 'latest' | 'oldest') => {
            if (isScopedMulti) {
                commitScopedRowsToWindow(nextRows, edge);
                return;
            }
            commitRowsToWindow(nextRows, edge);
        },
        [commitRowsToWindow, commitScopedRowsToWindow, isScopedMulti]
    );

    useEffect(() => {
        rowsRef.current = [];
        cursorRef.current = null;
        ownerCursorsRef.current = new Map();
        ownerHasMoreRef.current = new Map();
        viewingLatestRef.current = true;
        setRows([]);
        setHasMore(false);
        setLoadingOlder(false);
        updateHasUnloadedLatest(false);
    }, [feedPersistenceDisabled, updateHasUnloadedLatest]);

    const createMergeOptionsBuilder = useCallback(
        ({
            excludedUserIds,
            locationHiddenUserIds,
            favoriteUserIds
        }: {
            excludedUserIds: string[];
            locationHiddenUserIds: string[];
            favoriteUserIds: string[];
        }): FeedLiveMergeOptionsBuilder =>
            ({ liveEntries, rows }) => ({
                rows,
                userId: currentUserId || '',
                ownerUserIds: scopeOwnerUserIds,
                search: deferredSearchQuery,
                filters: activeFilters,
                excludedFavoriteUserIds: excludedUserIds,
                locationHiddenUserIds,
                favoriteUserIds,
                scopedUserIds,
                dateFrom: toIsoRangeStart(dateFrom),
                dateTo: toIsoRangeEnd(dateTo),
                favoritesOnly,
                maxRows: Math.max(
                    rows.length + liveEntries.length,
                    rows.length + FEED_PAGE_SIZE
                )
            }),
        [
            activeFilters,
            currentUserId,
            dateFrom,
            dateTo,
            deferredSearchQuery,
            favoritesOnly,
            scopeOwnerUserIds,
            scopedUserIds
        ]
    );

    useEffect(() => {
        lastLiveFeedSequenceRef.current = useFeedLiveStore.getState().version;
    }, [currentUserId, feedPersistenceDisabled]);

    useEffect(() => {
        let active = true;
        unresolvedUserIdsRef.current = new Set();
        setResolvedGameLogNamesById({});
        const normalizedCurrentUserId = normalizeId(currentUserId);
        if (!normalizedCurrentUserId) {
            setFriendLogSeedNamesById({});
            return () => {
                active = false;
            };
        }
        friendLogRepository
            .getFriendLogCurrent(normalizedCurrentUserId)
            .then((entries) => {
                if (!active) {
                    return;
                }
                const nextNamesById: Record<string, string> = {};
                for (const entry of entries) {
                    const userId = normalizeId(entry?.userId);
                    const displayName = resolveDisplayNameCandidate(
                        entry?.displayName,
                        userId
                    );
                    if (userId && displayName) {
                        nextNamesById[userId] = displayName;
                    }
                }
                setFriendLogSeedNamesById(nextNamesById);
            })
            .catch(() => {
                if (active) {
                    setFriendLogSeedNamesById({});
                }
            });
        return () => {
            active = false;
        };
    }, [currentUserId, friendLogRevision]);

    useEffect(() => {
        const missingUserIds: string[] = [];
        const seenUserIds = new Set<string>();
        for (const row of rows) {
            const userId = resolveFeedUserId(row);
            if (
                !userId ||
                friendLogNamesById[userId] ||
                seenUserIds.has(userId) ||
                unresolvedUserIdsRef.current.has(userId)
            ) {
                continue;
            }
            if (resolveDisplayNameCandidate(row?.displayName, userId)) {
                continue;
            }
            seenUserIds.add(userId);
            missingUserIds.push(userId);
            if (missingUserIds.length >= 100) {
                break;
            }
        }
        if (missingUserIds.length === 0) {
            return undefined;
        }
        let active = true;
        gameLogRepository
            .getAllUserStats({
                userIds: missingUserIds
            })
            .then((statsRows) => {
                if (!active) {
                    return;
                }
                const resolvedNamesById: Record<string, string> = {};
                for (const row of Array.isArray(statsRows) ? statsRows : []) {
                    const userId = normalizeId(row?.userId);
                    const displayName = resolveDisplayNameCandidate(
                        row?.displayName,
                        userId
                    );
                    if (userId && displayName) {
                        resolvedNamesById[userId] = displayName;
                    }
                }
                for (const userId of missingUserIds) {
                    if (!resolvedNamesById[userId]) {
                        unresolvedUserIdsRef.current.add(userId);
                    }
                }
                setResolvedGameLogNamesById((current) => {
                    let changed = false;
                    const nextNamesById = {
                        ...current
                    };
                    for (const [userId, displayName] of Object.entries(
                        resolvedNamesById
                    )) {
                        if (!nextNamesById[userId]) {
                            nextNamesById[userId] = displayName;
                            changed = true;
                        }
                    }
                    return changed ? nextNamesById : current;
                });
            })
            .catch((error) => {
                console.debug(
                    '[feed] resolve game log display names failed:',
                    error
                );
            });
        return () => {
            active = false;
        };
    }, [friendLogNamesById, rows]);

    useEffect(() => {
        const currentUserIds = new Set(
            rows.map(resolveFeedUserId).filter(Boolean)
        );
        unresolvedUserIdsRef.current = new Set(
            Array.from(unresolvedUserIdsRef.current).filter((userId) =>
                currentUserIds.has(userId)
            )
        );
        setResolvedGameLogNamesById((current) => {
            const retainedEntries = Object.entries(current).filter(([userId]) =>
                currentUserIds.has(userId)
            );
            return retainedEntries.length === Object.keys(current).length
                ? current
                : Object.fromEntries(retainedEntries);
        });
    }, [rows]);

    /** 单账号的一页查询（合流态每个账号各发一次，owner 归属由 Rust 带回）。 */
    const queryOwnerPage = useCallback(
        async (
            ownerUserId: string,
            cursor: FeedCursor | null
        ): Promise<FeedRow[]> => {
            const userId = currentUserId ?? '';
            if (!userId) {
                return [];
            }
            return feedRepository.queryFeedPage({
                userId,
                ownerUserIds: [ownerUserId],
                search: deferredSearchQuery,
                filters: activeFilters,
                excludedFavoriteUserIds: hiddenExcludedUserIds,
                locationHiddenUserIds: hiddenUserIds,
                favoriteUserIds,
                scopedUserIds,
                dateFrom: toIsoRangeStart(dateFrom),
                dateTo: toIsoRangeEnd(dateTo),
                favoritesOnly,
                // 搜索态沿用现有 searchLimit（不传 maxEntries）。
                ...(searchMode ? {} : { maxEntries: FEED_PAGE_SIZE }),
                cursor
            });
        },
        [
            activeFilters,
            currentUserId,
            dateFrom,
            dateTo,
            deferredSearchQuery,
            favoriteUserIds,
            favoritesOnly,
            hiddenExcludedUserIds,
            hiddenUserIds,
            scopedUserIds,
            searchMode
        ]
    );

    const queryOwnerPages = useCallback(
        async (
            ownerUserIds: readonly string[],
            cursors: ReadonlyMap<string, FeedCursor | null>
        ): Promise<OwnerPage[]> =>
            Promise.all(
                ownerUserIds.map(async (ownerUserId): Promise<OwnerPage> => {
                    try {
                        return {
                            ownerUserId,
                            rows: await queryOwnerPage(
                                ownerUserId,
                                cursors.get(ownerUserId) ?? null
                            ),
                            failed: false
                        };
                    } catch (error) {
                        // 单个账号失败不影响其它账号的展示。
                        console.warn(
                            `[feed] aggregate feed query missed rows for account ${ownerUserId}:`,
                            error
                        );
                        return { ownerUserId, rows: [], failed: true };
                    }
                })
            ),
        [queryOwnerPage]
    );

    useEffect(() => {
        if (!preferencesReady) {
            return;
        }
        if (!currentUserId) {
            requestIdRef.current += 1;
            viewingLatestRef.current = true;
            updateHasUnloadedLatest(false);
            setRows([]);
            setLoadStatus('idle');
            return;
        }
        if (favoritesOnly && !isFavoritesLoaded) {
            requestIdRef.current += 1;
            viewingLatestRef.current = true;
            updateHasUnloadedLatest(false);
            setLoadStatus('idle');
            setRows([]);
            return;
        }
        const requestId = requestIdRef.current + 1;
        requestIdRef.current = requestId;
        cursorRef.current = null;
        ownerCursorsRef.current = new Map();
        ownerHasMoreRef.current = new Map();
        setHasMore(false);
        setLoadingOlder(false);
        if (!searchMode) {
            viewingLatestRef.current = true;
            updateHasUnloadedLatest(false);
        }
        const liveFeedSequenceAtRequestStart =
            useFeedLiveStore.getState().version;
        setLoadStatus('running');
        if (scope.kind === 'multi') {
            const ownerUserIds = scope.ownerUserIds;
            void (async () => {
                // 关闭持久化时只展示实时行，与单账号路径保持一致。
                const pages = feedPersistenceDisabled
                    ? []
                    : await queryOwnerPages(ownerUserIds, new Map());
                if (requestIdRef.current !== requestId) {
                    return;
                }
                if (pages.length > 0 && pages.every((page) => page.failed)) {
                    setRows([]);
                    setLoadStatus('error');
                    return;
                }
                const persistedRows: FeedRow[] = [];
                for (const page of pages) {
                    persistedRows.push(...page.rows);
                    const cursor = searchMode
                        ? null
                        : resolveLastFeedCursor(page.rows);
                    ownerCursorsRef.current.set(page.ownerUserId, cursor);
                    ownerHasMoreRef.current.set(
                        page.ownerUserId,
                        !searchMode &&
                            !feedPersistenceDisabled &&
                            cursor !== null &&
                            page.rows.length >= FEED_PAGE_SIZE
                    );
                }
                const buildMergeOptions = createMergeOptionsBuilder({
                    excludedUserIds: hiddenExcludedUserIds,
                    locationHiddenUserIds: hiddenUserIds,
                    favoriteUserIds
                });
                // 合流态没有 Rust 的实时水位：缓冲里的实时增量全部参与归并
                // （同账号重复行由 contentKey 去重），再由客户端统一排序。
                const mergedResult = await mergeFeedRowsWithLiveEntries({
                    buildMergeOptions,
                    minLiveSequence: 0,
                    requestIsCurrent: () => requestIdRef.current === requestId,
                    rows: mergeFeedRowsByRecency(persistedRows)
                });
                if (!mergedResult || requestIdRef.current !== requestId) {
                    return;
                }
                const commitResult = await prepareFeedRowsForCommit({
                    buildMergeOptions,
                    onMergeRound: () => {
                        liveMergeRequestIdRef.current += 1;
                    },
                    requestIsCurrent: () => requestIdRef.current === requestId,
                    result: mergedResult
                });
                if (!commitResult || requestIdRef.current !== requestId) {
                    return;
                }
                lastLiveFeedSequenceRef.current = Math.max(
                    commitResult.maxSequence,
                    liveFeedSequenceAtRequestStart
                );
                commitScopedRowsToWindow(commitResult.rows, 'latest');
                setLoadStatus('ready');
            })().catch((error: unknown) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                setRows([]);
                setLoadStatus('error');
                console.error(error);
            });
            return;
        }
        if (searchMode) {
            feedRepository
                .queryFeed({
                    userId: currentUserId,
                    search: deferredSearchQuery,
                    filters: activeFilters,
                    excludedFavoriteUserIds: hiddenExcludedUserIds,
                    locationHiddenUserIds: hiddenUserIds,
                    favoriteUserIds,
                    scopedUserIds,
                    dateFrom: toIsoRangeStart(dateFrom),
                    dateTo: toIsoRangeEnd(dateTo),
                    favoritesOnly
                })
                .then((searchRows) => {
                    if (requestIdRef.current !== requestId) {
                        return;
                    }
                    rowsRef.current = searchRows;
                    setRows(searchRows);
                    setLoadStatus('ready');
                })
                .catch((error: unknown) => {
                    if (requestIdRef.current !== requestId) {
                        return;
                    }
                    setRows([]);
                    setLoadStatus('error');
                    console.error(error);
                });
            return;
        }
        feedRepository
            .queryFeedLatest({
                userId: currentUserId,
                filters: activeFilters,
                excludedFavoriteUserIds: hiddenExcludedUserIds,
                locationHiddenUserIds: hiddenUserIds,
                favoriteUserIds,
                scopedUserIds,
                favoritesOnly,
                maxRows: FEED_PAGE_SIZE
            })
            .then(async (result) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                const buildMergeOptions = createMergeOptionsBuilder({
                    excludedUserIds: hiddenExcludedUserIds,
                    locationHiddenUserIds: hiddenUserIds,
                    favoriteUserIds
                });
                cursorRef.current = result.persistedCursor ?? null;
                setHasMore(
                    !feedPersistenceDisabled &&
                        result.persistedHasMore === true &&
                        cursorRef.current !== null
                );
                const mergedResult = await mergeFeedRowsWithLiveEntries({
                    buildMergeOptions,
                    minLiveSequence: result.maxSequence,
                    requestIsCurrent: () => requestIdRef.current === requestId,
                    rows: result.rows
                });
                if (!mergedResult || requestIdRef.current !== requestId) {
                    return;
                }
                const commitResult = await prepareFeedRowsForCommit({
                    buildMergeOptions,
                    onMergeRound: () => {
                        liveMergeRequestIdRef.current += 1;
                    },
                    requestIsCurrent: () => requestIdRef.current === requestId,
                    result: mergedResult
                });
                if (!commitResult || requestIdRef.current !== requestId) {
                    return;
                }
                const maxSequence = Math.max(
                    commitResult.maxSequence,
                    liveFeedSequenceAtRequestStart
                );
                lastLiveFeedSequenceRef.current = maxSequence;
                commitRowsToWindow(commitResult.rows, 'latest');
                setLoadStatus('ready');
            })
            .catch((error: unknown) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                setRows([]);
                setLoadStatus('error');
                console.error(error);
            });
    }, [
        activeFilters,
        backfillRevision,
        commitRowsToWindow,
        commitScopedRowsToWindow,
        createMergeOptionsBuilder,
        currentUserId,
        dateFrom,
        dateTo,
        deferredSearchQuery,
        favoriteUserIds,
        favoritesOnly,
        feedPersistenceDisabled,
        hiddenExcludedUserIds,
        hiddenUserIds,
        isFavoritesLoaded,
        latestReloadToken,
        preferencesReady,
        queryOwnerPages,
        scope,
        searchMode,
        scopedUserIds,
        updateHasUnloadedLatest,
        // 温备数据版本：非会话账号的新数据落库后重新查询合流 feed。
        warmSyncRevision
    ]);

    useEffect(() => {
        liveMergeRequestIdRef.current += 1;
        if (!preferencesReady || !currentUserId || searchMode) {
            return undefined;
        }
        return subscribeFeedLiveMerge(() => {
            const mergeRequestId = liveMergeRequestIdRef.current + 1;
            liveMergeRequestIdRef.current = mergeRequestId;
            // 多账号范围（合流 / 聚焦其它账号）：各通道 sequence 空间独立，
            // 单一水位会把低水位通道的新增量整批滤掉；合流行按 contentKey 去重 +
            // 按时间重排（commitScopedRowsToWindow），重放缓冲是幂等的，所以从 0 起。
            const minLiveSequence = isScopedMulti
                ? 0
                : lastLiveFeedSequenceRef.current;
            mergeFeedRowsWithLiveEntries({
                buildMergeOptions: createMergeOptionsBuilder({
                    excludedUserIds: hiddenExcludedUserIds,
                    locationHiddenUserIds: hiddenUserIds,
                    favoriteUserIds
                }),
                minLiveSequence,
                requestIsCurrent: () =>
                    liveMergeRequestIdRef.current === mergeRequestId,
                rows: rowsRef.current
            })
                .then((result) => {
                    if (!result) {
                        return;
                    }
                    if (liveMergeRequestIdRef.current !== mergeRequestId) {
                        return;
                    }
                    if (result.maxSequence > lastLiveFeedSequenceRef.current) {
                        lastLiveFeedSequenceRef.current = result.maxSequence;
                    }
                    if (!viewingLatestRef.current) {
                        const previousKeys = new Set(
                            rowsRef.current.map(getFeedRowId)
                        );
                        const added = result.rows.reduce(
                            (count, row) =>
                                previousKeys.has(getFeedRowId(row))
                                    ? count
                                    : count + 1,
                            0
                        );
                        if (added > 0) {
                            setNewSinceLeftCount((current) => current + added);
                        }
                    }
                    commitRows(
                        result.rows,
                        viewingLatestRef.current ? 'latest' : 'oldest'
                    );
                })
                .catch((error: unknown) => {
                    console.error(error);
                });
        });
    }, [
        commitRows,
        createMergeOptionsBuilder,
        currentUserId,
        favoriteUserIds,
        hiddenExcludedUserIds,
        hiddenUserIds,
        isScopedMulti,
        preferencesReady,
        searchMode
    ]);

    const loadOlder = useCallback(() => {
        const cursor = cursorRef.current;
        if (
            searchMode ||
            loadingOlder ||
            loadStatus !== 'ready' ||
            !hasMore ||
            feedPersistenceDisabled ||
            !currentUserId ||
            (scope.kind !== 'multi' && !cursor)
        ) {
            return;
        }
        const requestId = requestIdRef.current;
        setLoadingOlder(true);
        if (scope.kind === 'multi') {
            // 加载更早：对所有还有更早数据的账号各取一页，再整体归并。
            const ownerUserIds = scope.ownerUserIds.filter(
                (ownerUserId) =>
                    ownerHasMoreRef.current.get(ownerUserId) === true &&
                    ownerCursorsRef.current.get(ownerUserId) != null
            );
            void queryOwnerPages(ownerUserIds, ownerCursorsRef.current)
                .then((pages) => {
                    if (requestIdRef.current !== requestId) {
                        return;
                    }
                    const olderRows: FeedRow[] = [];
                    for (const page of pages) {
                        olderRows.push(...page.rows);
                        if (page.failed) {
                            ownerHasMoreRef.current.set(
                                page.ownerUserId,
                                false
                            );
                            continue;
                        }
                        const nextOwnerCursor = resolveLastFeedCursor(
                            page.rows
                        );
                        ownerCursorsRef.current.set(
                            page.ownerUserId,
                            nextOwnerCursor
                        );
                        ownerHasMoreRef.current.set(
                            page.ownerUserId,
                            nextOwnerCursor !== null &&
                                page.rows.length >= FEED_PAGE_SIZE
                        );
                    }
                    commitScopedRowsToWindow(
                        appendUniqueFeedRows(rowsRef.current, olderRows),
                        'oldest'
                    );
                })
                .catch((error: unknown) => {
                    if (requestIdRef.current === requestId) {
                        setHasMore(false);
                    }
                    console.error(error);
                })
                .finally(() => {
                    if (requestIdRef.current === requestId) {
                        setLoadingOlder(false);
                    }
                });
            return;
        }
        feedRepository
            .queryFeedPage({
                userId: currentUserId,
                filters: activeFilters,
                excludedFavoriteUserIds: hiddenExcludedUserIds,
                locationHiddenUserIds: hiddenUserIds,
                favoriteUserIds,
                favoritesOnly,
                maxEntries: FEED_PAGE_SIZE,
                cursor
            })
            .then((pageRows) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                const nextCursor = resolveLastFeedCursor(pageRows);
                cursorRef.current = nextCursor;
                setHasMore(
                    nextCursor !== null && pageRows.length >= FEED_PAGE_SIZE
                );
                commitRowsToWindow(
                    appendUniqueFeedRows(rowsRef.current, pageRows),
                    'oldest'
                );
            })
            .catch((error: unknown) => {
                if (requestIdRef.current === requestId) {
                    setHasMore(false);
                }
                console.error(error);
            })
            .finally(() => {
                if (requestIdRef.current === requestId) {
                    setLoadingOlder(false);
                }
            });
    }, [
        activeFilters,
        commitRowsToWindow,
        commitScopedRowsToWindow,
        currentUserId,
        favoriteUserIds,
        favoritesOnly,
        feedPersistenceDisabled,
        hasMore,
        hiddenExcludedUserIds,
        hiddenUserIds,
        loadingOlder,
        loadStatus,
        queryOwnerPages,
        scope,
        searchMode
    ]);

    // 单账号查询的持久化行 owner 为 NULL（实时行带 owner），渲染前把空 owner
    // 归一成当前活跃账号 —— 来源列纹章在所有行上一致显示。
    // 纯显示层：不影响游标、合流去重与内部状态，合流态行已有 owner 不做处理。
    const displayRows = useMemo(
        () =>
            scope.kind === 'single'
                ? fillSingleScopeRowOwners(rows, currentUserId)
                : rows,
        [currentUserId, rows, scope.kind]
    );

    return {
        friendLogNamesById,
        hasMore,
        hasUnloadedLatest,
        isFavoritesLoaded,
        loadOlder,
        loadStatus,
        loadingOlder,
        newSinceLeftCount,
        normalQueryKey,
        reloadLatest,
        searchMode,
        setViewingLatest,
        rows: displayRows
    };
}
