import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { normalizeFeedId as normalizeId } from '@/components/feed/feedRows';
import type { FeedLoadStatus, FeedRow } from '@/components/feed/feedTypes';
import { useFeedHiddenUserFilters } from '@/components/feed/useFeedHiddenUserFilters';
import type { FeedCursor } from '@/repositories/feedPersistenceRepository';
import feedRepository from '@/repositories/feedRepository';
import type { FeedLiveMergeOptionsBuilder } from '@/services/feedLiveMergeService';
import {
    mergeFeedRowsWithLiveEntries,
    prepareFeedRowsForCommit
} from '@/services/feedLiveMergeService';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFeedLiveStore } from '@/state/feedLiveStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import {
    buildFeedColumnExcludedFavoriteIds,
    buildFeedColumnFavoriteIds
} from '../feedColumnScope';
import type {
    FeedColumnConfig,
    FeedColumnFavoriteGroupSelection,
    FeedColumnFriendScope
} from '../feedColumnsState';
import { subscribeFeedLiveMerge } from '../feedLiveMergeScheduler';
import {
    appendUniqueFeedRows,
    FEED_PAGE_SIZE,
    resolveLastFeedCursor
} from '../feedPaging';

const ID_LIST_SEPARATOR = '\u0000';
const EMPTY_ID_LIST: string[] = [];

function normalizeGroupSelectionKey(
    selection: FeedColumnFavoriteGroupSelection | undefined
) {
    if (selection === 'all') {
        return 'all';
    }
    if (!Array.isArray(selection)) {
        return null;
    }
    return [...selection].sort();
}

/**
 * 列配置里真正决定查询结果的部分（id / 类型集合 / 好友范围）的规范化序列化。
 *
 * 标题与宽度只是展示属性，收藏组 key 的顺序也不影响查询结果。用值序列化做
 * identity：列对象被整体替换（例如配置弹窗关闭时 `onColumnsChange` 重建所有列）
 * 也不会让内容没变的分栏清空重查。
 */
export function buildFeedColumnQueryKey(column: FeedColumnConfig): string {
    const scope: FeedColumnFriendScope = column.friendScope;
    return JSON.stringify({
        columnId: column.id,
        feedTypes: [...column.feedTypes].sort(),
        scope: [
            scope.kind,
            scope.kind === 'favorites'
                ? normalizeGroupSelectionKey(scope.groupKeys)
                : null,
            normalizeGroupSelectionKey(scope.excludedFavoriteGroupKeys)
        ]
    });
}

/**
 * 按内容稳定下来的 id 列表。
 *
 * 收藏夹 / 隐藏名单 / 列配置每次渲染都可能换引用（identity 抖动），但内容没变时
 * 排序后的 key 也不变，于是这里返回同一个数组引用 —— 下游 effect 与 useCallback
 * 不会因为「引用变了」而重跑，已加载的行不会被清空重查。
 */
function useStableIdList<T extends string>(
    values: readonly T[],
    sorted: boolean
): T[] {
    const key = useMemo(
        () =>
            (sorted ? [...values].sort() : [...values]).join(ID_LIST_SEPARATOR),
        [sorted, values]
    );
    return useMemo(
        () =>
            key
                ? (key.split(ID_LIST_SEPARATOR) as T[])
                : (EMPTY_ID_LIST as T[]),
        [key]
    );
}

export function resolveFeedColumnInitialLiveSequence(value: number) {
    return Number.isFinite(value) && value > 0 ? value : 0;
}

export function useFeedColumnRows(column: FeedColumnConfig) {
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const isFavoritesLoaded = useSessionStore(
        (state) => state.isFavoritesLoaded
    );
    const remoteFavoritesById = useFavoriteStore(
        (state) => state.remoteFavoritesById
    );
    const {
        excludedUserIds: hiddenExcludedUserIds,
        locationHiddenUserIds: hiddenLocationUserIds
    } = useFeedHiddenUserFilters();
    const feedPersistenceDisabled = usePreferencesStore(
        (state) => state.feedPersistenceDisabled
    );
    const localFriendFavorites = useFavoriteStore(
        (state) => state.localFriendFavorites
    );
    const [rows, setRows] = useState<FeedRow[]>([]);
    const [loadStatus, setLoadStatus] = useState<FeedLoadStatus>('idle');
    const [loadingOlder, setLoadingOlder] = useState(false);
    const [hasMore, setHasMore] = useState(true);
    const cursorRef = useRef<FeedCursor | null>(null);
    const requestIdRef = useRef(0);
    const liveMergeRequestIdRef = useRef(0);
    const liveSequenceRef = useRef(0);
    // in-flight 标志放 ref：同一 tick 内连续调用 loadOlder（视口 effect 重跑）也只会
    // 发一次请求，状态只用于渲染 spinner。
    const loadingOlderRef = useRef(false);
    const rowsRef = useRef(rows);

    useEffect(() => {
        rowsRef.current = rows;
    }, [rows]);

    const columnQueryKey = useMemo(
        () => buildFeedColumnQueryKey(column),
        [column]
    );
    const rawFavoriteUserIds = useMemo(
        () =>
            Array.from(
                buildFeedColumnFavoriteIds({
                    column,
                    localFriendFavorites,
                    remoteFavoritesById
                })
            ),
        [column, localFriendFavorites, remoteFavoritesById]
    );
    const rawExcludedUserIds = useMemo(
        () => [
            ...buildFeedColumnExcludedFavoriteIds({
                column,
                localFriendFavorites,
                remoteFavoritesById
            }),
            ...hiddenExcludedUserIds
        ],
        [
            column,
            hiddenExcludedUserIds,
            localFriendFavorites,
            remoteFavoritesById
        ]
    );
    const favoriteUserIds = useStableIdList(rawFavoriteUserIds, true);
    const excludedUserIds = useStableIdList(rawExcludedUserIds, true);
    const locationHiddenUserIds = useStableIdList(hiddenLocationUserIds, true);
    const feedTypes = useStableIdList(column.feedTypes, false);

    const friendScopeKind = column.friendScope.kind;
    const excludedGroupKeys = column.friendScope.excludedFavoriteGroupKeys;
    const excludesFavoriteGroups = Boolean(
        excludedGroupKeys === 'all' ||
        (Array.isArray(excludedGroupKeys) && excludedGroupKeys.length)
    );

    const favoritesReady =
        (friendScopeKind !== 'favorites' && !excludesFavoriteGroups) ||
        isFavoritesLoaded;
    const scopeHasRows =
        friendScopeKind !== 'favorites' || favoriteUserIds.length > 0;
    const queryKey = useMemo(
        () =>
            JSON.stringify({
                column: columnQueryKey,
                currentUserId: normalizeId(currentUserId),
                excludedUserIds,
                favoriteUserIds,
                locationHiddenUserIds
            }),
        [
            columnQueryKey,
            currentUserId,
            excludedUserIds,
            favoriteUserIds,
            locationHiddenUserIds
        ]
    );

    const buildMergeOptions = useCallback<FeedLiveMergeOptionsBuilder>(
        ({ liveEntries, rows }) => ({
            rows,
            userId: currentUserId || '',
            filters: feedTypes,
            excludedFavoriteUserIds: excludedUserIds,
            favoriteUserIds,
            locationHiddenUserIds,
            favoritesOnly: friendScopeKind === 'favorites',
            maxRows: Math.max(
                rows.length + liveEntries.length,
                rows.length + FEED_PAGE_SIZE
            )
        }),
        [
            currentUserId,
            excludedUserIds,
            favoriteUserIds,
            feedTypes,
            friendScopeKind,
            locationHiddenUserIds
        ]
    );

    useEffect(() => {
        const requestId = requestIdRef.current + 1;
        requestIdRef.current = requestId;
        liveMergeRequestIdRef.current += 1;
        cursorRef.current = null;
        liveSequenceRef.current = 0;
        // 复位翻页 in-flight 标志：requestId 已前进，旧翻页请求的收尾守卫全部失效，
        // 不会再把新状态的 loadingOlder 写回 true —— 否则重查后 spinner 永久常驻、
        // 之后所有 loadOlder() 都会在 loadingOlder 守卫处直接 return。
        loadingOlderRef.current = false;
        setLoadingOlder(false);
        rowsRef.current = [];
        setRows([]);
        setHasMore(true);

        if (!normalizeId(currentUserId) || !favoritesReady) {
            setLoadStatus('idle');
            return;
        }
        if (!scopeHasRows) {
            setLoadStatus('ready');
            setHasMore(false);
            return;
        }

        setLoadStatus('running');
        const liveFeedSequenceAtRequestStart =
            resolveFeedColumnInitialLiveSequence(
                useFeedLiveStore.getState().version
            );
        liveSequenceRef.current = liveFeedSequenceAtRequestStart;
        const requestIsCurrent = () => requestIdRef.current === requestId;

        feedRepository
            .queryFeedLatest({
                userId: currentUserId || '',
                filters: feedTypes,
                excludedFavoriteUserIds: excludedUserIds,
                favoriteUserIds,
                locationHiddenUserIds,
                favoritesOnly: friendScopeKind === 'favorites',
                maxRows: FEED_PAGE_SIZE
            })
            .then(async (readModel) => {
                if (!requestIsCurrent()) {
                    return;
                }
                const pageRows = readModel.rows;
                cursorRef.current = readModel.persistedCursor ?? null;
                setHasMore(
                    !feedPersistenceDisabled &&
                        readModel.persistedHasMore === true
                );
                const merged = await mergeFeedRowsWithLiveEntries({
                    buildMergeOptions,
                    minLiveSequence: readModel.maxSequence,
                    requestIsCurrent,
                    rows: pageRows
                });
                if (!merged) {
                    return;
                }
                const commitResult = await prepareFeedRowsForCommit({
                    buildMergeOptions,
                    onMergeRound: () => {
                        liveMergeRequestIdRef.current += 1;
                    },
                    requestIsCurrent,
                    result: merged
                });
                if (!commitResult) {
                    return;
                }
                liveSequenceRef.current = Math.max(
                    commitResult.maxSequence,
                    liveFeedSequenceAtRequestStart
                );
                rowsRef.current = commitResult.rows;
                setRows(commitResult.rows);
                setLoadStatus('ready');
            })
            .catch(() => {
                if (requestIsCurrent()) {
                    setLoadStatus('error');
                    setHasMore(false);
                }
            });
    }, [
        buildMergeOptions,
        currentUserId,
        excludedUserIds,
        favoriteUserIds,
        favoritesReady,
        feedPersistenceDisabled,
        feedTypes,
        friendScopeKind,
        locationHiddenUserIds,
        queryKey,
        scopeHasRows
    ]);

    useEffect(() => {
        liveMergeRequestIdRef.current += 1;
        if (loadStatus !== 'ready' || !normalizeId(currentUserId)) {
            return undefined;
        }
        return subscribeFeedLiveMerge(
            () => {
                const requestId = requestIdRef.current;
                const mergeRequestId = liveMergeRequestIdRef.current + 1;
                liveMergeRequestIdRef.current = mergeRequestId;
                const requestIsCurrent = () =>
                    requestIdRef.current === requestId &&
                    liveMergeRequestIdRef.current === mergeRequestId;
                mergeFeedRowsWithLiveEntries({
                    buildMergeOptions,
                    minLiveSequence: liveSequenceRef.current,
                    requestIsCurrent,
                    rows: rowsRef.current
                })
                    .then((merged) => {
                        if (!merged) {
                            return;
                        }
                        if (!requestIsCurrent()) {
                            return;
                        }
                        if (merged.maxSequence > liveSequenceRef.current) {
                            liveSequenceRef.current = merged.maxSequence;
                        }
                        rowsRef.current = merged.rows;
                        setRows(merged.rows);
                    })
                    .catch((error: unknown) => {
                        console.error(error);
                    });
            },
            (state) => state.version > liveSequenceRef.current
        );
    }, [buildMergeOptions, currentUserId, loadStatus]);

    const loadOlder = useCallback(() => {
        const cursor = cursorRef.current;
        if (
            loadingOlderRef.current ||
            loadStatus !== 'ready' ||
            !hasMore ||
            feedPersistenceDisabled ||
            !cursor ||
            !normalizeId(currentUserId)
        ) {
            return;
        }
        const requestId = requestIdRef.current;
        loadingOlderRef.current = true;
        setLoadingOlder(true);
        feedRepository
            .queryFeedPage({
                userId: currentUserId || '',
                filters: feedTypes,
                excludedFavoriteUserIds: excludedUserIds,
                favoriteUserIds,
                locationHiddenUserIds,
                maxEntries: FEED_PAGE_SIZE,
                cursor
            })
            .then((page) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                const pageRows = page.rows;
                cursorRef.current = resolveLastFeedCursor(pageRows);
                setHasMore(pageRows.length >= FEED_PAGE_SIZE);
                setRows((currentRows) => {
                    const nextRows = appendUniqueFeedRows(
                        currentRows,
                        pageRows
                    );
                    rowsRef.current = nextRows;
                    return nextRows;
                });
            })
            .catch(() => {
                if (requestIdRef.current === requestId) {
                    setHasMore(false);
                }
            })
            .finally(() => {
                if (requestIdRef.current === requestId) {
                    loadingOlderRef.current = false;
                    setLoadingOlder(false);
                }
            });
    }, [
        currentUserId,
        excludedUserIds,
        favoriteUserIds,
        feedPersistenceDisabled,
        feedTypes,
        hasMore,
        loadStatus,
        locationHiddenUserIds
    ]);

    return {
        hasMore,
        loadOlder,
        loadingOlder,
        loadStatus,
        rows
    };
}
