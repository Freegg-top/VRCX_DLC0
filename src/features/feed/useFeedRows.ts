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
import { DEFAULT_SEARCH_LIMIT } from '@/shared/constants/settings';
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
    resolveFeedAccountScope
} from './feedAccountScope';
import { subscribeFeedLiveMerge } from './feedLiveMergeScheduler';
import {
    appendUniqueFeedRows,
    FEED_PAGE_SIZE,
    isFeedLoadedRowLimitReached,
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
    loadAllSearchResults: boolean;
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
    preferencesReady,
    loadAllSearchResults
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
    // 硬上限：设置里的「最大读取记录数」（与 feedRepository 读同一个 searchLimit 配置）。
    // 已加载行数到顶后只停续拉、不裁剪 —— 裁剪正是翻页死循环的成因。
    const maxLoadedRows = usePreferencesStore(
        (state) => state.tableLimits.searchLimit
    );
    // 合流态搜索「一页到底」的读取条数：同一个「最大读取记录数」配置
    // （配置非法时退回默认上限），避免搜索结果被默认页大小截断。
    const searchMaxEntries =
        Number.isFinite(maxLoadedRows) && maxLoadedRows > 0
            ? Math.floor(maxLoadedRows)
            : DEFAULT_SEARCH_LIMIT;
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
    // 合流态：一次跨账号查询只有一个全局游标（`{createdAt, sourceRank, rowId}`，
    // 其中 rowId 是后端编码的跨账号 id），翻页时原样回传；`ownerKey` 记录这份游标
    // 对应的账号集合，账号集合一变游标即失效（必须重置后重查首页）。
    const aggregateCursorRef = useRef<FeedCursor | null>(null);
    const aggregateHasMoreRef = useRef(false);
    const aggregateOwnerKeyRef = useRef('');
    const requestIdRef = useRef(0);
    // 已渲染行对应的数据语义键（见 rowsSemanticsKey）。
    const rowsSemanticsKeyRef = useRef('');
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
    /**
     * 数据语义键：账号范围 / 筛选条件 / 主动刷新 / 当前账号 / 持久化开关。
     *
     * 这些一变，已渲染的行就不再属于当前视图，重查前必须清空（数据语义变了，不是失败）。
     * 温备版本、离线回填这类「同一语义的新数据落库」不在键里：重查期间旧行继续显示，
     * 请求失败时也保留 —— 一次网络抖动不该把整页清掉。
     */
    const rowsSemanticsKey = useMemo(
        () =>
            JSON.stringify({
                activeFilters,
                currentUserId,
                dateFrom,
                dateTo,
                deferredSearchQuery,
                favoriteUserIds,
                favoritesOnly,
                feedPersistenceDisabled,
                hiddenExcludedUserIds,
                hiddenUserIds,
                latestReloadToken,
                scopeKind: scope.kind,
                scopeOwnerKey,
                scopedUserIds
            }),
        [
            activeFilters,
            currentUserId,
            dateFrom,
            dateTo,
            deferredSearchQuery,
            favoriteUserIds,
            favoritesOnly,
            feedPersistenceDisabled,
            hiddenExcludedUserIds,
            hiddenUserIds,
            latestReloadToken,
            scope.kind,
            scopeOwnerKey,
            scopedUserIds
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

    /**
     * 单账号态提交：已加载的行全部保留（不裁剪）。
     *
     * 游标 / hasMore 由后端给出的那份直接沿用 —— 旧实现裁剪窗口后要按保留集
     * 尾部重算游标，页数随之原地踏步，末页永远是末页（串行死循环）。
     */
    const commitSingleRows = useCallback((nextRows: FeedRow[]) => {
        rowsRef.current = nextRows;
        setRows(nextRows);
    }, []);

    /**
     * 合流态提交：按时间归并排序后整批保留；翻页能力只看后端给的全局游标
     * （`has_more=false` 即停止），不再因裁剪重算游标。
     */
    const commitScopedRows = useCallback(
        (nextRows: FeedRow[]) => {
            const sortedRows = mergeFeedRowsByRecency(nextRows);
            setHasMore(
                !feedPersistenceDisabled &&
                    !searchMode &&
                    aggregateHasMoreRef.current &&
                    aggregateCursorRef.current !== null
            );
            rowsRef.current = sortedRows;
            setRows(sortedRows);
        },
        [feedPersistenceDisabled, searchMode]
    );

    const commitRows = useCallback(
        (nextRows: FeedRow[]) => {
            if (isScopedMulti) {
                commitScopedRows(nextRows);
                return;
            }
            commitSingleRows(nextRows);
        },
        [commitScopedRows, commitSingleRows, isScopedMulti]
    );

    useEffect(() => {
        rowsRef.current = [];
        cursorRef.current = null;
        aggregateCursorRef.current = null;
        aggregateHasMoreRef.current = false;
        aggregateOwnerKeyRef.current = '';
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
        aggregateCursorRef.current = null;
        aggregateHasMoreRef.current = false;
        aggregateOwnerKeyRef.current = '';
        setHasMore(false);
        setLoadingOlder(false);
        // 数据语义变了（账号集合 / 筛选条件 / 主动刷新 / 换账号）：已渲染的行不再
        // 属于当前视图，重查前清空。语义没变（温备版本、离线回填触发的重查）时旧行
        // 继续显示，请求失败也不清 —— 只有「请求失败」不该把整页清掉。
        if (rowsSemanticsKeyRef.current !== rowsSemanticsKey) {
            rowsSemanticsKeyRef.current = rowsSemanticsKey;
            rowsRef.current = [];
            setRows([]);
        }
        if (!searchMode) {
            viewingLatestRef.current = true;
            updateHasUnloadedLatest(false);
        }
        const liveFeedSequenceAtRequestStart =
            useFeedLiveStore.getState().version;
        setLoadStatus('running');
        if (scope.kind === 'multi') {
            // 合流态：一次跨账号查询（ownerUserIds 整页期间保持不变），
            // 首页游标由后端的 persistedCursor / persistedHasMore 播种。
            const ownerUserIds = scope.ownerUserIds;
            const ownerKey = scopeOwnerKey;
            void (async () => {
                let persistedRows: FeedRow[] = [];
                let seededCursor: FeedCursor | null = null;
                let seededHasMore = false;
                if (!feedPersistenceDisabled) {
                    if (searchMode) {
                        // 搜索态一页到底：不播种游标，也不翻页（合流态的游标分页
                        // 只覆盖非搜索态）。页大小显式给到「最大读取记录数」上限 ——
                        // 搜索查询默认只取 maxTableSize 一页，不给就会把结果截断。
                        persistedRows = await feedRepository.queryFeed({
                            userId: currentUserId,
                            ownerUserIds,
                            search: deferredSearchQuery,
                            filters: activeFilters,
                            excludedFavoriteUserIds: hiddenExcludedUserIds,
                            locationHiddenUserIds: hiddenUserIds,
                            favoriteUserIds,
                            scopedUserIds,
                            dateFrom: toIsoRangeStart(dateFrom),
                            dateTo: toIsoRangeEnd(dateTo),
                            favoritesOnly,
                            maxEntries: searchMaxEntries
                        });
                    } else {
                        const result = await feedRepository.queryFeedLatest({
                            userId: currentUserId,
                            ownerUserIds,
                            filters: activeFilters,
                            excludedFavoriteUserIds: hiddenExcludedUserIds,
                            locationHiddenUserIds: hiddenUserIds,
                            favoriteUserIds,
                            scopedUserIds,
                            favoritesOnly,
                            maxRows: FEED_PAGE_SIZE
                        });
                        persistedRows = result.rows;
                        seededCursor = result.persistedCursor ?? null;
                        seededHasMore =
                            result.persistedHasMore === true &&
                            seededCursor !== null;
                    }
                }
                if (requestIdRef.current !== requestId) {
                    return;
                }
                // 只有仍是当前请求才播种游标：过期响应不得覆盖新范围的游标。
                aggregateCursorRef.current = seededCursor;
                aggregateHasMoreRef.current = seededHasMore;
                aggregateOwnerKeyRef.current = feedPersistenceDisabled
                    ? ''
                    : ownerKey;
                const buildMergeOptions = createMergeOptionsBuilder({
                    excludedUserIds: hiddenExcludedUserIds,
                    locationHiddenUserIds: hiddenUserIds,
                    favoriteUserIds
                });
                // 合流态各通道 sequence 空间独立：缓冲里的实时增量全部参与归并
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
                commitScopedRows(commitResult.rows);
                setLoadStatus('ready');
            })().catch((error: unknown) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                // 请求失败：保留已渲染的行（语义没变才有可保留的行），只标记错误态；
                // 首次加载就失败时没有可保留的行，自然回到空态 + 错误展示。
                setLoadStatus('error');
                console.error(error);
            });
            return;
        }
        if (searchMode) {
            feedRepository
                .queryFeedSearch({
                    userId: currentUserId,
                    search: deferredSearchQuery,
                    filters: activeFilters,
                    excludedFavoriteUserIds: hiddenExcludedUserIds,
                    locationHiddenUserIds: hiddenUserIds,
                    favoriteUserIds,
                    scopedUserIds,
                    dateFrom: toIsoRangeStart(dateFrom),
                    dateTo: toIsoRangeEnd(dateTo),
                    favoritesOnly,
                    maxRows: loadAllSearchResults ? undefined : FEED_PAGE_SIZE
                })
                .then((result) => {
                    if (requestIdRef.current !== requestId) {
                        return;
                    }
                    cursorRef.current = result.persistedCursor ?? null;
                    setHasMore(
                        !loadAllSearchResults &&
                            !feedPersistenceDisabled &&
                            result.persistedHasMore === true &&
                            cursorRef.current !== null
                    );
                    rowsRef.current = result.rows;
                    setRows(result.rows);
                    setLoadStatus('ready');
                })
                .catch((error: unknown) => {
                    if (requestIdRef.current !== requestId) {
                        return;
                    }
                    // 请求失败：保留已渲染的行（搜索条件没变时），只标记错误态。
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
                commitSingleRows(commitResult.rows);
                setLoadStatus('ready');
            })
            .catch((error: unknown) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                // 请求失败：保留已渲染的行（语义没变才有可保留的行），只标记错误态。
                setLoadStatus('error');
                console.error(error);
            });
    }, [
        activeFilters,
        backfillRevision,
        commitScopedRows,
        commitSingleRows,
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
        loadAllSearchResults,
        preferencesReady,
        rowsSemanticsKey,
        scope,
        scopeOwnerKey,
        searchMaxEntries,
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
            // 按时间重排（commitScopedRows），重放缓冲是幂等的，所以从 0 起。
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
                    commitRows(result.rows);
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
        const aggregateCursor = aggregateCursorRef.current;
        if (
            loadingOlder ||
            loadStatus !== 'ready' ||
            !hasMore ||
            feedPersistenceDisabled ||
            !currentUserId ||
            // 硬上限：已加载行数到「最大读取记录数」即停续拉（不裁剪）。
            isFeedLoadedRowLimitReached(
                rowsRef.current.length,
                maxLoadedRows
            ) ||
            (scope.kind !== 'multi' && !cursor)
        ) {
            return;
        }
        const requestId = requestIdRef.current;
        if (scope.kind === 'multi') {
            // 账号集合变了（增删账号）：全局游标里的账号位次失效，必须重置。
            // 主查询 effect 也会随范围变化重跑并重新播种首页游标。
            if (
                !aggregateCursor ||
                aggregateOwnerKeyRef.current !== scopeOwnerKey
            ) {
                aggregateCursorRef.current = null;
                aggregateHasMoreRef.current = false;
                setHasMore(false);
                return;
            }
            setLoadingOlder(true);
            // 加载更早：一次跨账号查询，游标原样回传（同一份账号列表）。
            feedRepository
                .queryFeedPage({
                    userId: currentUserId,
                    ownerUserIds: scope.ownerUserIds,
                    filters: activeFilters,
                    excludedFavoriteUserIds: hiddenExcludedUserIds,
                    locationHiddenUserIds: hiddenUserIds,
                    favoriteUserIds,
                    favoritesOnly,
                    maxEntries: FEED_PAGE_SIZE,
                    cursor: aggregateCursor
                })
                .then((page) => {
                    if (requestIdRef.current !== requestId) {
                        return;
                    }
                    // 游标 / hasMore 直接用后端给的：has_more=false 即停止翻页。
                    aggregateCursorRef.current = page.cursor;
                    aggregateHasMoreRef.current =
                        page.hasMore && page.cursor !== null;
                    commitScopedRows(
                        appendUniqueFeedRows(rowsRef.current, page.rows)
                    );
                })
                .catch((error: unknown) => {
                    if (requestIdRef.current === requestId) {
                        aggregateHasMoreRef.current = false;
                        setHasMore(false);
                        // 加载更早失败：已渲染的行原样保留，只标记错误态。
                        setLoadStatus('error');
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
        setLoadingOlder(true);
        feedRepository
            .queryFeedPage({
                userId: currentUserId,
                search: deferredSearchQuery,
                filters: activeFilters,
                excludedFavoriteUserIds: hiddenExcludedUserIds,
                locationHiddenUserIds: hiddenUserIds,
                favoriteUserIds,
                scopedUserIds,
                dateFrom: toIsoRangeStart(dateFrom),
                dateTo: toIsoRangeEnd(dateTo),
                favoritesOnly,
                maxEntries: FEED_PAGE_SIZE,
                cursor
            })
            .then((page) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                const pageRows = page.rows;
                const nextCursor = resolveLastFeedCursor(pageRows);
                cursorRef.current = nextCursor;
                setHasMore(
                    nextCursor !== null && pageRows.length >= FEED_PAGE_SIZE
                );
                // 单账号续拉：已加载的行全部保留（不裁剪窗口），游标 / hasMore 沿用
                // 后端给的那份 —— 裁剪窗口后重算游标正是旧版翻页死循环的成因。
                // 搜索态（上游新增的游标分页）同样走这里：追加即可，不需要区分。
                commitSingleRows(
                    appendUniqueFeedRows(rowsRef.current, pageRows)
                );
            })
            .catch((error: unknown) => {
                if (requestIdRef.current === requestId) {
                    setHasMore(false);
                    // 加载更早失败：已渲染的行原样保留，只标记错误态。
                    setLoadStatus('error');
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
        commitScopedRows,
        commitSingleRows,
        currentUserId,
        dateFrom,
        dateTo,
        deferredSearchQuery,
        favoriteUserIds,
        favoritesOnly,
        feedPersistenceDisabled,
        hasMore,
        hiddenExcludedUserIds,
        hiddenUserIds,
        loadingOlder,
        loadStatus,
        maxLoadedRows,
        scope,
        scopeOwnerKey,
        scopedUserIds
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

    // 已加载行数到硬上限：对外 hasMore 变 false，页面上的 canLoadMore
    // （= hasMore && isLastPage）随之变 false —— 哨兵与「加载更多」都停止续拉。
    const loadedRowLimitReached = isFeedLoadedRowLimitReached(
        rows.length,
        maxLoadedRows
    );

    return {
        friendLogNamesById,
        hasMore: hasMore && !loadedRowLimitReached,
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
