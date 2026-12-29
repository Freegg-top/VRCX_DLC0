// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FavoriteGroup, FavoriteGroupMap } from '@/domain/favorites/types';

const mocks = vi.hoisted(() => ({
    queryFeedLatest: vi.fn(),
    queryFeedPage: vi.fn(),
    queryFeed: vi.fn(),
    queryFeedSearch: vi.fn(),
    getFriendLogCurrent: vi.fn(),
    getAllUserStats: vi.fn(),
    runtime: { auth: { currentUserId: 'usr_self' } },
    session: { isFavoritesLoaded: true },
    favorites: {
        favoriteFriendGroups: [] as FavoriteGroup[],
        groupedFavoriteFriendIdsByGroupKey: {} as Record<string, string[]>,
        localFriendFavoriteGroups: [] as string[],
        localFriendFavorites: {} as FavoriteGroupMap
    },
    preferences: {
        localFavoriteFriendsGroups: [] as string[],
        feedHiddenUsers: [] as string[],
        feedHiddenUsersHideAll: false,
        feedPersistenceDisabled: false,
        tableLimits: { maxTableSize: 500, searchLimit: 50000 }
    },
    friendLog: { revision: 0 }
}));

vi.mock('@/repositories/feedRepository', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/repositories/feedRepository')>()),
    default: {
        queryFeedLatest: mocks.queryFeedLatest,
        queryFeedPage: mocks.queryFeedPage,
        queryFeed: mocks.queryFeed,
        queryFeedSearch: mocks.queryFeedSearch
    }
}));

vi.mock('@/repositories/friendLogRepository', () => ({
    default: { getFriendLogCurrent: mocks.getFriendLogCurrent }
}));

vi.mock('@/repositories/gameLogRepository', () => ({
    default: { getAllUserStats: mocks.getAllUserStats }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: <T>(selector: (state: typeof mocks.runtime) => T): T =>
        selector(mocks.runtime)
}));

vi.mock('@/state/sessionStore', () => ({
    useSessionStore: <T>(selector: (state: typeof mocks.session) => T): T =>
        selector(mocks.session)
}));

vi.mock('@/state/favoriteStore', () => ({
    useFavoriteStore: <T>(selector: (state: typeof mocks.favorites) => T): T =>
        selector(mocks.favorites)
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: Object.assign(
        <T>(selector: (state: typeof mocks.preferences) => T): T =>
            selector(mocks.preferences),
        { getState: () => mocks.preferences }
    )
}));

vi.mock('@/state/friendLogStore', () => ({
    useFriendLogStore: <T>(selector: (state: typeof mocks.friendLog) => T): T =>
        selector(mocks.friendLog)
}));

import { gpsFeedEntry } from '@/components/feed/feedLiveTestEntries';
import type { FeedFilterType, FeedRow } from '@/components/feed/feedTypes';
import type { FeedCursor } from '@/repositories/feedPersistenceRepository';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFeedLiveStore } from '@/state/feedLiveStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useOfflineRecordStore } from '@/state/offlineRecordStore';

import { createDeferred, flush, pushLiveEntry } from './feedLiveMergeTestUtils';
import { FEED_PAGE_SIZE } from './feedPaging';
import { useFeedRows } from './useFeedRows';

type FeedRowsProps = {
    activeFilters: FeedFilterType[];
    dateFrom: string;
    dateTo: string;
    deferredSearchQuery: string;
    favoritesOnly: boolean;
    scopedUserIds: readonly string[];
    preferencesReady: boolean;
    loadAllSearchResults: boolean;
};

const BASE_PROPS: FeedRowsProps = {
    activeFilters: [],
    dateFrom: '',
    dateTo: '',
    deferredSearchQuery: '',
    favoritesOnly: false,
    scopedUserIds: [],
    preferencesReady: true,
    loadAllSearchResults: false
};

function renderFeedRows() {
    return renderHook((props: FeedRowsProps) => useFeedRows(props), {
        initialProps: BASE_PROPS
    });
}

/** `app__feed_rows_query` 的一页结果（后端现在返回 rows + cursor + hasMore）。 */
function feedPage(
    rows: FeedRow[],
    overrides: { cursor?: FeedCursor | null; hasMore?: boolean } = {}
) {
    const last = rows.at(-1);
    const cursor =
        overrides.cursor !== undefined
            ? overrides.cursor
            : last &&
                typeof last.rowId === 'number' &&
                typeof last.sourceRank === 'number' &&
                last.created_at
              ? {
                    createdAt: last.created_at,
                    sourceRank: last.sourceRank,
                    rowId: last.rowId
                }
              : null;
    return {
        rows,
        cursor,
        hasMore: overrides.hasMore ?? rows.length >= FEED_PAGE_SIZE
    };
}

describe('useFeedRows', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        mocks.preferences.feedPersistenceDisabled = false;
        mocks.preferences.feedHiddenUsers = [];
        mocks.preferences.feedHiddenUsersHideAll = false;
        mocks.preferences.tableLimits.searchLimit = 50000;
        mocks.friendLog.revision = 0;
        useFeedLiveStore.getState().resetFeedLive();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        mocks.getFriendLogCurrent.mockResolvedValue([]);
        mocks.getAllUserStats.mockResolvedValue([]);
        mocks.queryFeedLatest.mockResolvedValue({ rows: [], maxSequence: 0 });
        mocks.queryFeedPage.mockResolvedValue(feedPage([]));
        mocks.queryFeed.mockResolvedValue([]);
        mocks.queryFeedSearch.mockResolvedValue({ rows: [], maxSequence: 0 });
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('loads the latest snapshot and applies realtime rows without another IPC', async () => {
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_base' }],
            maxSequence: 0
        });
        const { result } = renderFeedRows();
        await flush();

        pushLiveEntry('live');
        await flush();

        expect(result.current.rows.map((row) => row.userId)).toEqual([
            'usr_live',
            'usr_base'
        ]);
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
        expect(mocks.queryFeedSearch).not.toHaveBeenCalled();
    });

    it('counts rows that arrive while the reader is away from the latest edge', async () => {
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_base' }],
            maxSequence: 0
        });
        const { result } = renderFeedRows();
        await flush();

        act(() => result.current.setViewingLatest(false));
        pushLiveEntry('first');
        pushLiveEntry('second');
        await flush();
        act(() => {
            vi.advanceTimersByTime(250);
        });
        await flush();

        expect(result.current.newSinceLeftCount).toBe(2);

        act(() => result.current.setViewingLatest(true));

        expect(result.current.newSinceLeftCount).toBe(0);
    });

    it('hides every row of hidden friends when the hide-all mode is on', async () => {
        mocks.preferences.feedHiddenUsers = ['usr_hidden'];
        mocks.preferences.feedHiddenUsersHideAll = true;
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_base' }],
            maxSequence: 0
        });
        const { result } = renderFeedRows();
        await flush();

        expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
            expect.objectContaining({
                excludedFavoriteUserIds: ['usr_hidden'],
                locationHiddenUserIds: []
            })
        );

        pushLiveEntry('hidden');
        pushLiveEntry('live');
        await flush();
        act(() => {
            vi.advanceTimersByTime(250);
        });
        await flush();

        expect(result.current.rows.map((row) => row.userId)).toEqual([
            'usr_live',
            'usr_base'
        ]);
    });

    it('loads older cursor pages without trimming them when realtime rows arrive', async () => {
        const persistedCursor = {
            createdAt: '2026-05-15T00:00:00.000Z',
            sourceRank: 60,
            rowId: 80
        };
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [
                {
                    created_at: persistedCursor.createdAt,
                    rowId: persistedCursor.rowId,
                    sourceRank: persistedCursor.sourceRank,
                    type: 'GPS',
                    userId: 'usr_base'
                }
            ],
            maxSequence: 0,
            persistedCursor,
            persistedHasMore: true
        });
        const olderRows = Array.from({ length: 80 }, (_, index) => ({
            created_at: `2026-05-14T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
            rowId: 100 + index,
            sourceRank: 60,
            type: 'GPS',
            userId: `usr_older_${index}`
        }));
        mocks.queryFeedPage.mockResolvedValue(feedPage(olderRows));
        const { result } = renderFeedRows();
        await flush();

        expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
            expect.objectContaining({ maxRows: 80 })
        );
        act(() => result.current.loadOlder());
        await flush();
        expect(mocks.queryFeedPage).toHaveBeenCalledWith(
            expect.objectContaining({ cursor: persistedCursor, maxEntries: 80 })
        );
        expect(result.current.rows).toHaveLength(81);

        pushLiveEntry('live-after-older');
        await flush();

        expect(result.current.rows).toHaveLength(82);
        expect(result.current.rows[0].userId).toBe('usr_live-after-older');
        expect(result.current.rows.at(-1)?.userId).toBe('usr_older_79');
    });

    it('keeps every loaded row past the old 500-row window and pages from the backend cursor', async () => {
        const rows = Array.from({ length: 480 }, (_, index) => ({
            created_at: `2026-05-15T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
            rowId: index + 1,
            sourceRank: 60,
            type: 'GPS',
            userId: `usr_base_${index}`
        }));
        const olderRows = Array.from({ length: 80 }, (_, index) => ({
            created_at: `2026-05-14T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
            rowId: 1000 + index,
            sourceRank: 60,
            type: 'GPS',
            userId: `usr_older_${index}`
        }));
        mocks.queryFeedLatest.mockResolvedValue({
            rows,
            maxSequence: 0,
            persistedCursor: {
                createdAt: rows[479].created_at,
                sourceRank: 60,
                rowId: 480
            },
            persistedHasMore: true
        });
        mocks.queryFeedPage.mockResolvedValue(feedPage(olderRows));
        const { result } = renderFeedRows();
        await flush();

        act(() => result.current.loadOlder());
        await flush();

        // 560 > 500：旧的滑动窗口会把最新的 60 行裁掉（页数原地踏步）；
        // 现在全部保留，游标也直接沿用后端那一页的尾部。
        expect(result.current.rows).toHaveLength(560);
        expect(result.current.rows[0].userId).toBe('usr_base_0');
        expect(result.current.rows.at(-1)?.userId).toBe('usr_older_79');
        expect(result.current.hasUnloadedLatest).toBe(false);
        expect(result.current.hasMore).toBe(true);
        expect(mocks.queryFeedPage).toHaveBeenCalledWith(
            expect.objectContaining({
                cursor: {
                    createdAt: rows[479].created_at,
                    sourceRank: 60,
                    rowId: 480
                }
            })
        );
    });

    it('stops auto-continuation at the configured row limit without trimming', async () => {
        mocks.preferences.tableLimits.searchLimit = 160;
        const rows = Array.from({ length: 80 }, (_, index) => ({
            created_at: `2026-05-15T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
            rowId: index + 1,
            sourceRank: 60,
            type: 'GPS',
            userId: `usr_base_${index}`
        }));
        const olderRows = Array.from({ length: 80 }, (_, index) => ({
            created_at: `2026-05-14T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
            rowId: 1000 + index,
            sourceRank: 60,
            type: 'GPS',
            userId: `usr_older_${index}`
        }));
        mocks.queryFeedLatest.mockResolvedValue({
            rows,
            maxSequence: 0,
            persistedCursor: {
                createdAt: rows[79].created_at,
                sourceRank: 60,
                rowId: 80
            },
            persistedHasMore: true
        });
        mocks.queryFeedPage.mockResolvedValue(feedPage(olderRows));
        const { result } = renderFeedRows();
        await flush();

        act(() => result.current.loadOlder());
        await flush();

        // 160 行已到硬上限：后端还有游标（page.hasMore=true），但不再续拉，
        // 已加载的行一行都不能丢。
        expect(result.current.rows).toHaveLength(160);
        expect(result.current.hasMore).toBe(false);

        act(() => result.current.loadOlder());
        await flush();

        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);
        expect(result.current.rows).toHaveLength(160);
    });

    it('keeps newer rows while browsing old pages and reloads latest on demand', async () => {
        const initialRows = Array.from({ length: 80 }, (_, index) => ({
            created_at: `2026-05-15T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
            rowId: index + 1,
            sourceRank: 60,
            type: 'GPS',
            userId: `usr_initial_${index}`
        }));
        const olderRows = Array.from({ length: 80 }, (_, index) => ({
            created_at: `2026-05-14T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
            rowId: 100 + index,
            sourceRank: 60,
            type: 'GPS',
            userId: `usr_older_${index}`
        }));
        mocks.queryFeedLatest
            .mockResolvedValueOnce({
                rows: initialRows,
                maxSequence: 0,
                persistedCursor: {
                    createdAt: initialRows[79].created_at,
                    sourceRank: 60,
                    rowId: 80
                },
                persistedHasMore: true
            })
            .mockResolvedValueOnce({
                rows: [{ userId: 'usr_reloaded_latest' }],
                maxSequence: 0,
                persistedHasMore: false
            });
        mocks.queryFeedPage.mockResolvedValue(feedPage(olderRows));
        const { result } = renderFeedRows();
        await flush();

        act(() => {
            result.current.setViewingLatest(false);
            result.current.loadOlder();
        });
        await flush();

        // 续拉只往后追加：最新的行原样留着，没有任何「未加载的最新行」。
        expect(result.current.rows).toHaveLength(160);
        expect(result.current.rows[0].userId).toBe('usr_initial_0');
        expect(result.current.rows.at(-1)?.userId).toBe('usr_older_79');
        expect(result.current.hasUnloadedLatest).toBe(false);

        act(() => result.current.reloadLatest());
        await flush();

        expect(result.current.rows).toEqual([
            // 单账号模式渲染前空 owner 会被归一成当前活跃账号。
            { userId: 'usr_reloaded_latest', ownerUserId: 'usr_self' }
        ]);
        expect(result.current.hasUnloadedLatest).toBe(false);
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(2);
    });

    it('applies a correction event even when no upsert remains in the frontend buffer', async () => {
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [
                {
                    rowId: 1,
                    sourceRank: 60,
                    type: 'GPS',
                    worldName: 'wrld_1'
                }
            ],
            maxSequence: 0
        });
        const { result } = renderFeedRows();
        await flush();

        act(() => {
            useFeedLiveStore.getState().pushPatches([
                {
                    sequence: 1,
                    id: 'row:GPS:60:1',
                    fields: { worldName: 'Resolved World' }
                }
            ]);
        });
        await flush();

        expect(result.current.rows[0].worldName).toBe('Resolved World');
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
    });

    it('projects every field of a realtime entry onto its row', async () => {
        const { result } = renderFeedRows();
        await flush();

        act(() => {
            useFeedLiveStore.getState().pushEntries(
                [
                    {
                        sequence: 1,
                        entry: gpsFeedEntry({
                            created_at: '2026-05-15T00:00:00Z',
                            userId: 'usr_gps',
                            displayName: 'GPS Friend',
                            location: 'wrld_1:instance',
                            worldName: 'GPS World',
                            time: 1500
                        })
                    }
                ],
                { ownerUserId: 'usr_self' }
            );
        });
        await flush();

        expect(result.current.rows[0]).toMatchObject({
            userId: 'usr_gps',
            displayName: 'GPS Friend',
            worldName: 'GPS World',
            time: 1500
        });
    });

    it('keeps search results static while realtime entries continue arriving', async () => {
        mocks.queryFeedSearch.mockResolvedValue({
            rows: [{ userId: 'usr_search' }],
            maxSequence: 0
        });
        const { result } = renderHook(
            (props: FeedRowsProps) => useFeedRows(props),
            {
                initialProps: {
                    ...BASE_PROPS,
                    deferredSearchQuery: 'needle'
                }
            }
        );
        await flush();

        pushLiveEntry('ignored-by-search');
        await act(async () => {
            vi.advanceTimersByTime(250);
        });
        await flush();

        // 搜索态同样在渲染前把空 owner 归一成当前活跃账号。
        expect(result.current.rows).toEqual([
            { userId: 'usr_search', ownerUserId: 'usr_self' }
        ]);
        // 单账号搜索走上游的游标分页查询：首页按页大小读取。
        expect(mocks.queryFeedSearch).toHaveBeenCalledWith(
            expect.objectContaining({ search: 'needle', maxRows: 80 })
        );
        expect(mocks.queryFeedLatest).not.toHaveBeenCalled();
    });

    it('uses the search query path for a selected friend scope', async () => {
        const { result } = renderHook(
            (props: FeedRowsProps) => useFeedRows(props),
            {
                initialProps: {
                    ...BASE_PROPS,
                    scopedUserIds: ['usr_friend']
                }
            }
        );
        await flush();

        expect(result.current.loadStatus).toBe('ready');
        expect(mocks.queryFeedSearch).toHaveBeenCalledWith(
            expect.objectContaining({ scopedUserIds: ['usr_friend'] })
        );
        expect(mocks.queryFeedLatest).not.toHaveBeenCalled();
    });

    it('pages search results with the search cursor and keeps every loaded page', async () => {
        const searchRow = (index: number) => ({
            created_at: `2026-05-15T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
            rowId: 1000 - index,
            sourceRank: 60,
            type: 'GPS',
            userId: `usr_match_${index}`
        });
        const firstPage = Array.from({ length: 80 }, (_, index) =>
            searchRow(index)
        );
        const persistedCursor = {
            createdAt: firstPage[79].created_at,
            sourceRank: 60,
            rowId: firstPage[79].rowId
        };
        mocks.queryFeedSearch.mockResolvedValue({
            rows: firstPage,
            maxSequence: 0,
            persistedCursor,
            persistedHasMore: true
        });
        mocks.queryFeedPage.mockResolvedValue(
            feedPage(
                Array.from({ length: 80 }, (_, index) => searchRow(80 + index))
            )
        );
        const { result } = renderHook(
            (props: FeedRowsProps) => useFeedRows(props),
            {
                initialProps: {
                    ...BASE_PROPS,
                    deferredSearchQuery: 'match',
                    dateFrom: '2026-05-01'
                }
            }
        );
        await flush();
        expect(result.current.hasMore).toBe(true);

        act(() => result.current.loadOlder());
        await flush();

        expect(mocks.queryFeedPage).toHaveBeenCalledWith(
            expect.objectContaining({
                search: 'match',
                dateFrom: expect.stringMatching(/^2026-0[45]-/),
                cursor: persistedCursor,
                maxEntries: 80
            })
        );
        expect(result.current.rows).toHaveLength(160);
        expect(result.current.rows[0].userId).toBe('usr_match_0');
    });

    it('loads every search result without paging when a column sort needs them', async () => {
        mocks.queryFeedSearch.mockResolvedValue({
            rows: [{ userId: 'usr_search' }],
            maxSequence: 0,
            persistedCursor: {
                createdAt: '2026-05-15T00:00:00.000Z',
                sourceRank: 60,
                rowId: 1
            },
            persistedHasMore: true
        });
        const { result } = renderHook(
            (props: FeedRowsProps) => useFeedRows(props),
            {
                initialProps: {
                    ...BASE_PROPS,
                    deferredSearchQuery: 'needle',
                    loadAllSearchResults: true
                }
            }
        );
        await flush();

        expect(mocks.queryFeedSearch).toHaveBeenCalledWith(
            expect.objectContaining({ search: 'needle', maxRows: undefined })
        );
        expect(result.current.hasMore).toBe(false);
    });

    it('reloads the latest snapshot after search is cleared', async () => {
        mocks.queryFeedSearch.mockResolvedValue({
            rows: [{ userId: 'usr_search' }],
            maxSequence: 0
        });
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_latest' }],
            maxSequence: 4
        });
        const { result, rerender } = renderHook(
            (props: FeedRowsProps) => useFeedRows(props),
            {
                initialProps: {
                    ...BASE_PROPS,
                    deferredSearchQuery: 'needle'
                }
            }
        );
        await flush();

        rerender(BASE_PROPS);
        await flush();

        expect(result.current.rows).toEqual([
            // 单账号模式渲染前空 owner 会被归一成当前活跃账号。
            { userId: 'usr_latest', ownerUserId: 'usr_self' }
        ]);
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
    });

    it('does not let a stale search response overwrite the resynced latest rows', async () => {
        const search = createDeferred<{
            rows: FeedRow[];
            maxSequence: number;
        }>();
        mocks.queryFeedSearch.mockReturnValue(search.promise);
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_latest' }],
            maxSequence: 0
        });
        const { result, rerender } = renderHook(
            (props: FeedRowsProps) => useFeedRows(props),
            {
                initialProps: {
                    ...BASE_PROPS,
                    deferredSearchQuery: 'needle'
                }
            }
        );

        rerender(BASE_PROPS);
        await flush();
        await act(async () => {
            search.resolve({ rows: [{ userId: 'usr_stale' }], maxSequence: 0 });
        });
        await flush();

        expect(result.current.rows).toEqual([
            // 单账号模式渲染前空 owner 会被归一成当前活跃账号。
            { userId: 'usr_latest', ownerUserId: 'usr_self' }
        ]);
    });

    it('uses the Rust latest snapshot and disables older paging when persistence is disabled', async () => {
        mocks.preferences.feedPersistenceDisabled = true;
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_cached' }],
            maxSequence: 0,
            persistedCursor: {
                createdAt: '2026-05-15T00:00:00.000Z',
                sourceRank: 60,
                rowId: 80
            },
            persistedHasMore: true
        });
        const { result } = renderFeedRows();
        await flush();

        expect(result.current.loadStatus).toBe('ready');
        expect(result.current.rows.map((row) => row.userId)).toEqual([
            'usr_cached'
        ]);
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
        expect(mocks.queryFeedSearch).not.toHaveBeenCalled();
        expect(result.current.hasMore).toBe(false);
        act(() => result.current.loadOlder());
        await flush();
        expect(mocks.queryFeedPage).not.toHaveBeenCalled();
    });

    it('accepts restarted Rust sequences after the persistence mode changes', async () => {
        mocks.queryFeedLatest.mockResolvedValue({ rows: [], maxSequence: 9 });
        const { result, rerender } = renderFeedRows();
        await flush();

        useFeedLiveStore.getState().resetFeedLive();
        mocks.preferences.feedPersistenceDisabled = true;
        mocks.queryFeedLatest.mockResolvedValue({ rows: [], maxSequence: 0 });
        rerender(BASE_PROPS);
        await flush();

        pushLiveEntry('restarted');
        await flush();

        expect(result.current.rows.map((row) => row.userId)).toEqual([
            'usr_restarted'
        ]);
    });

    describe('query failures', () => {
        /** 手动控制失败时机的查询（用于断言请求在途时的行为）。 */
        function createPendingQuery<T>() {
            let reject: (reason?: unknown) => void = () => {};
            const promise = new Promise<T>((_, rejectPromise) => {
                reject = rejectPromise;
            });
            return {
                promise,
                fail(reason: unknown) {
                    reject(reason);
                }
            };
        }

        it('falls back to the empty state when the first load fails', async () => {
            mocks.queryFeedLatest.mockRejectedValue(new Error('boom'));

            const { result } = renderFeedRows();
            await flush();

            expect(result.current.loadStatus).toBe('error');
            expect(result.current.rows).toEqual([]);
        });

        it('keeps the rendered rows when a re-query for the same view fails', async () => {
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [{ userId: 'usr_base' }],
                maxSequence: 0
            });
            const { result } = renderFeedRows();
            await flush();
            expect(result.current.loadStatus).toBe('ready');
            expect(result.current.rows.map((row) => row.userId)).toEqual([
                'usr_base'
            ]);

            // 离线回填落库触发同一语义的重查（账号范围 / 筛选都没变），这次失败。
            mocks.queryFeedLatest.mockRejectedValue(new Error('boom'));
            act(() => {
                useOfflineRecordStore.getState().markBackfilled();
            });
            await flush();

            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(2);
            expect(result.current.loadStatus).toBe('error');
            expect(result.current.rows.map((row) => row.userId)).toEqual([
                'usr_base'
            ]);
        });

        it('keeps the rendered rows when loading older rows fails', async () => {
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [
                    {
                        created_at: '2026-05-15T00:00:00.000Z',
                        rowId: 80,
                        sourceRank: 60,
                        type: 'GPS',
                        userId: 'usr_base'
                    }
                ],
                maxSequence: 0,
                persistedCursor: {
                    createdAt: '2026-05-15T00:00:00.000Z',
                    sourceRank: 60,
                    rowId: 80
                },
                persistedHasMore: true
            });
            mocks.queryFeedPage.mockRejectedValue(new Error('boom'));
            const { result } = renderFeedRows();
            await flush();
            expect(result.current.hasMore).toBe(true);

            act(() => result.current.loadOlder());
            await flush();

            expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);
            expect(result.current.rows.map((row) => row.userId)).toEqual([
                'usr_base'
            ]);
            expect(result.current.loadStatus).toBe('error');
        });

        it('clears the rendered rows when the filters change', async () => {
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [{ userId: 'usr_base' }],
                maxSequence: 0
            });
            const { result, rerender } = renderFeedRows();
            await flush();
            expect(result.current.rows).toHaveLength(1);

            // 筛选条件变了：数据语义变了，重查前清空（旧筛选的行不该留着）。
            const pending = createPendingQuery<{
                rows: FeedRow[];
                maxSequence: number;
            }>();
            mocks.queryFeedLatest.mockReturnValueOnce(pending.promise);
            rerender({ ...BASE_PROPS, activeFilters: ['GPS'] });
            await flush();
            expect(result.current.rows).toEqual([]);

            await act(async () => {
                pending.fail(new Error('boom'));
            });
            await flush();

            expect(result.current.loadStatus).toBe('error');
            expect(result.current.rows).toEqual([]);
        });

        it('clears the rendered rows on an explicit reload of the latest edge', async () => {
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [{ userId: 'usr_base' }],
                maxSequence: 0
            });
            const { result } = renderFeedRows();
            await flush();
            expect(result.current.rows).toHaveLength(1);

            mocks.queryFeedLatest.mockRejectedValue(new Error('boom'));
            act(() => result.current.reloadLatest());
            await flush();

            expect(result.current.loadStatus).toBe('error');
            expect(result.current.rows).toEqual([]);
        });
    });

    describe('multi-account scope', () => {
        function accountRecord(
            userId: string,
            overrides: Partial<AccountRecord> = {}
        ): AccountRecord {
            return {
                userId,
                displayName: userId,
                username: userId,
                avatarUrl: null,
                session: userId === 'usr_self' ? 'active' : 'offline',
                friendCount: 1,
                feedCount: 120,
                unreadNotificationCount: 0,
                ...overrides
            };
        }

        function seedAccounts(...userIds: string[]) {
            const accounts = userIds.map((userId) => accountRecord(userId));
            useAccountRegistryStore.getState().setAccountRegistry({
                accounts,
                identities: [],
                order: userIds
            });
        }

        function ownedRows(
            ownerUserId: string,
            count: number,
            startRowId: number,
            baseIso: string
        ) {
            const base = Date.parse(baseIso);
            return Array.from({ length: count }, (_, index) => ({
                rowId: startRowId + index,
                sourceRank: 60,
                type: 'GPS' as const,
                created_at: new Date(base - index * 60_000).toISOString(),
                userId: `usr_friend_${ownerUserId}_${index}`,
                ownerUserId
            }));
        }

        /**
         * 模拟后端的跨账号合流查询：账号位次按 user id 降序，`row_id` 是全局编码 id
         * （高位 = 位次、低位 = 真实 id），游标原样回传即不漏不重。
         */
        function createMergedFeedBackend({
            rowsByOwner,
            pageSize
        }: {
            rowsByOwner: Record<string, FeedRow[]>;
            pageSize: number;
        }) {
            const owners = Object.keys(rowsByOwner).sort((left, right) =>
                right.localeCompare(left)
            );
            const ownerCount = owners.length;
            const encodeRowId = (ownerUserId: string, sourceRowId: number) =>
                (ownerCount - 1 - owners.indexOf(ownerUserId)) * 2 ** 32 +
                sourceRowId;
            const allRows = owners.flatMap((ownerUserId) =>
                rowsByOwner[ownerUserId].map((row) => ({
                    ...row,
                    ownerUserId,
                    sourceRowId: row.rowId as number,
                    rowId: encodeRowId(ownerUserId, row.rowId as number)
                }))
            );
            allRows.sort((left, right) => {
                const timeDiff =
                    Date.parse(right.created_at ?? '') -
                    Date.parse(left.created_at ?? '');
                if (timeDiff !== 0) {
                    return timeDiff;
                }
                const rankDiff =
                    (right.sourceRank ?? 0) - (left.sourceRank ?? 0);
                if (rankDiff !== 0) {
                    return rankDiff;
                }
                const ownerDiff = (right.ownerUserId ?? '').localeCompare(
                    left.ownerUserId ?? ''
                );
                if (ownerDiff !== 0) {
                    return ownerDiff;
                }
                return (right.sourceRowId ?? 0) - (left.sourceRowId ?? 0);
            });
            const page = (cursor: FeedCursor | null | undefined) => {
                const start = cursor
                    ? allRows.findIndex((row) => row.rowId === cursor.rowId) + 1
                    : 0;
                const rows = allRows.slice(start, start + pageSize);
                const last = rows.at(-1);
                return {
                    rows,
                    cursor: last
                        ? {
                              createdAt: last.created_at ?? '',
                              sourceRank: last.sourceRank ?? 0,
                              rowId: last.rowId as number
                          }
                        : null,
                    hasMore: start + pageSize < allRows.length
                };
            };
            return {
                allRows,
                latest: () => {
                    const result = page(null);
                    return {
                        rows: result.rows,
                        maxSequence: 0,
                        persistedCursor: result.cursor,
                        persistedHasMore: result.hasMore
                    };
                },
                older: (cursor: FeedCursor | null) => page(cursor)
            };
        }

        it('issues one merged query for every account', async () => {
            seedAccounts('usr_self', 'usr_other');
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [
                    {
                        rowId: 1,
                        sourceRank: 60,
                        type: 'GPS',
                        created_at: '2026-05-15T00:02:00.000Z',
                        userId: 'usr_friend_self',
                        ownerUserId: 'usr_self'
                    },
                    {
                        rowId: 2,
                        sourceRank: 60,
                        type: 'GPS',
                        created_at: '2026-05-15T00:03:00.000Z',
                        userId: 'usr_friend_other',
                        ownerUserId: 'usr_other'
                    }
                ],
                maxSequence: 0,
                persistedCursor: null,
                persistedHasMore: false
            });

            const { result } = renderFeedRows();
            await flush();

            // 合流态只发一次查询（账号列表整包传给后端），不再逐账号各查一次。
            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
            expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'usr_self',
                    ownerUserIds: ['usr_self', 'usr_other'],
                    maxRows: FEED_PAGE_SIZE
                })
            );
            expect(mocks.queryFeedPage).not.toHaveBeenCalled();
            expect(result.current.rows.map((row) => row.ownerUserId)).toEqual([
                'usr_other',
                'usr_self'
            ]);
            expect(result.current.loadStatus).toBe('ready');
            expect(result.current.hasMore).toBe(false);
        });

        it('keeps the single-account query when only one account is registered', async () => {
            seedAccounts('usr_self');
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [{ userId: 'usr_base' }],
                maxSequence: 0
            });

            const { result } = renderFeedRows();
            await flush();

            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
            expect(mocks.queryFeedPage).not.toHaveBeenCalled();
            expect(result.current.rows.map((row) => row.userId)).toEqual([
                'usr_base'
            ]);
        });

        it('falls back to the single-account query when the master switch is off', async () => {
            seedAccounts('usr_self', 'usr_other');
            useMultiAccountStore.getState().setEnabled(false);
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [{ userId: 'usr_base' }],
                maxSequence: 0
            });

            const { result } = renderFeedRows();
            await flush();

            // 总开关关：合流查询不发生，回到现有单账号查询。
            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
            expect(mocks.queryFeedPage).not.toHaveBeenCalled();
            expect(result.current.rows.map((row) => row.userId)).toEqual([
                'usr_base'
            ]);
        });

        it('ignores the focused account when the master switch is off', async () => {
            seedAccounts('usr_self', 'usr_other');
            useMultiAccountStore.getState().setEnabled(false);
            useAccountScopeStore.getState().setFocusedUserId('usr_other');
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [{ userId: 'usr_base' }],
                maxSequence: 0
            });

            const { result } = renderFeedRows();
            await flush();

            expect(mocks.queryFeedPage).not.toHaveBeenCalled();
            expect(result.current.rows.map((row) => row.userId)).toEqual([
                'usr_base'
            ]);
        });

        it('fills the empty owners of single-scope rows for the sigil display', async () => {
            seedAccounts('usr_self');
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [
                    {
                        rowId: 1,
                        type: 'GPS',
                        userId: 'usr_base',
                        ownerUserId: null
                    },
                    {
                        rowId: 2,
                        type: 'GPS',
                        userId: 'usr_base2',
                        ownerUserId: ''
                    },
                    {
                        rowId: 3,
                        type: 'GPS',
                        userId: 'usr_base3',
                        ownerUserId: 'usr_self'
                    }
                ],
                maxSequence: 0
            });

            const { result } = renderFeedRows();
            await flush();

            // 单账号模式：空 owner 归一成当前活跃账号，已有 owner 不动。
            expect(result.current.rows.map((row) => row.ownerUserId)).toEqual([
                'usr_self',
                'usr_self',
                'usr_self'
            ]);
        });

        it('queries only the focused account', async () => {
            seedAccounts('usr_self', 'usr_other');
            useAccountScopeStore.getState().setFocusedUserId('usr_other');
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [
                    {
                        rowId: 1,
                        sourceRank: 60,
                        type: 'GPS',
                        created_at: '2026-05-15T00:00:00.000Z',
                        userId: 'usr_friend',
                        ownerUserId: 'usr_other'
                    }
                ],
                maxSequence: 0,
                persistedCursor: null,
                persistedHasMore: false
            });

            const { result } = renderFeedRows();
            await flush();

            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
            expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'usr_self',
                    ownerUserIds: ['usr_other']
                })
            );
            expect(mocks.queryFeedPage).not.toHaveBeenCalled();
            expect(result.current.rows).toHaveLength(1);
        });

        // 温备联动回归：一轮温备同步写入非会话账号的新数据后
        // （warmSyncRevision 前进），合流 feed 要自动重新查询。
        it('re-queries the merged feed when a warm sync lands new data', async () => {
            seedAccounts('usr_self', 'usr_other');
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [
                    {
                        rowId: 1,
                        sourceRank: 60,
                        type: 'GPS',
                        created_at: '2026-05-15T00:02:00.000Z',
                        userId: 'usr_friend_self',
                        ownerUserId: 'usr_self'
                    }
                ],
                maxSequence: 0,
                persistedCursor: null,
                persistedHasMore: false
            });

            const { result } = renderFeedRows();
            await flush();
            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
            expect(result.current.loadStatus).toBe('ready');

            // 温备数据版本前进（refreshAccountSyncStates 检测到 lastSyncedAt
            // 变化时 bumpWarmSyncRevision）。
            act(() => {
                useAccountRegistryStore.getState().bumpWarmSyncRevision();
            });
            await flush();

            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(2);
            expect(result.current.loadStatus).toBe('ready');
        });

        it('pages older rows with the backend global cursor and stops on hasMore=false', async () => {
            seedAccounts('usr_self', 'usr_other');
            const backend = createMergedFeedBackend({
                rowsByOwner: {
                    usr_self: ownedRows(
                        'usr_self',
                        3,
                        1,
                        '2026-05-15T02:00:00.000Z'
                    ),
                    usr_other: ownedRows(
                        'usr_other',
                        3,
                        1,
                        '2026-05-15T01:00:00.000Z'
                    )
                },
                pageSize: 2
            });
            const latestPages: ReturnType<typeof backend.latest>[] = [];
            const olderPages: ReturnType<typeof backend.older>[] = [];
            mocks.queryFeedLatest.mockImplementation(() => {
                const page = backend.latest();
                latestPages.push(page);
                return Promise.resolve(page);
            });
            mocks.queryFeedPage.mockImplementation(
                ({ cursor }: { cursor: FeedCursor | null }) => {
                    const page = backend.older(cursor);
                    olderPages.push(page);
                    return Promise.resolve(page);
                }
            );

            const { result } = renderFeedRows();
            await flush();

            // 首页游标由 app__feed_latest_query 的 persistedCursor 播种。
            expect(result.current.rows).toHaveLength(2);
            expect(result.current.hasMore).toBe(true);

            act(() => result.current.loadOlder());
            await flush();

            // 一次跨账号查询，账号列表不变，游标原样回传（同一个对象）。
            expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);
            expect(mocks.queryFeedPage).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'usr_self',
                    ownerUserIds: ['usr_self', 'usr_other'],
                    maxEntries: FEED_PAGE_SIZE,
                    cursor: latestPages[0]?.persistedCursor
                })
            );
            expect(mocks.queryFeedPage.mock.calls[0]?.[0].cursor).toBe(
                latestPages[0]?.persistedCursor
            );
            expect(result.current.rows).toHaveLength(4);

            act(() => result.current.loadOlder());
            await flush();
            expect(mocks.queryFeedPage).toHaveBeenCalledTimes(2);
            expect(mocks.queryFeedPage.mock.calls[1]?.[0].cursor).toBe(
                olderPages[0]?.cursor
            );
            expect(result.current.rows).toHaveLength(6);

            // 后端 has_more=false：停止翻页，不再发查询。
            expect(result.current.hasMore).toBe(false);
            act(() => result.current.loadOlder());
            await flush();
            expect(mocks.queryFeedPage).toHaveBeenCalledTimes(2);
        });

        it('pages merged rows without dropping or duplicating colliding row ids', async () => {
            seedAccounts('usr_self', 'usr_other');
            // 两个账号各自的表都有 row id 1..3（跨账号必然撞号）。
            const backend = createMergedFeedBackend({
                rowsByOwner: {
                    usr_self: ownedRows(
                        'usr_self',
                        3,
                        1,
                        '2026-05-15T02:00:00.000Z'
                    ),
                    usr_other: ownedRows(
                        'usr_other',
                        3,
                        1,
                        '2026-05-15T01:00:00.000Z'
                    )
                },
                pageSize: 2
            });
            mocks.queryFeedLatest.mockImplementation(() =>
                Promise.resolve(backend.latest())
            );
            mocks.queryFeedPage.mockImplementation(
                ({ cursor }: { cursor: FeedCursor | null }) =>
                    Promise.resolve(backend.older(cursor))
            );

            const { result } = renderFeedRows();
            await flush();

            for (let index = 0; index < 5; index += 1) {
                act(() => result.current.loadOlder());
                await flush();
            }

            const rowKeys = result.current.rows.map(
                (row) => `${row.ownerUserId}:${row.sourceRowId}`
            );
            expect(rowKeys).toHaveLength(6);
            expect(new Set(rowKeys).size).toBe(6);
            expect([...rowKeys].sort()).toEqual(
                backend.allRows
                    .map((row) => `${row.ownerUserId}:${row.sourceRowId}`)
                    .sort()
            );
            // 归并后仍按时间倒序。
            const timestamps = result.current.rows.map((row) =>
                Date.parse(row.created_at ?? '')
            );
            expect(timestamps).toEqual(
                [...timestamps].sort((left, right) => right - left)
            );
        });

        it('pages merged rows with the backend global cursor and keeps every loaded row', async () => {
            seedAccounts('usr_self', 'usr_other');
            const backend = createMergedFeedBackend({
                rowsByOwner: {
                    usr_self: ownedRows(
                        'usr_self',
                        80,
                        100,
                        '2026-05-15T02:00:00.000Z'
                    ),
                    usr_other: ownedRows(
                        'usr_other',
                        80,
                        500,
                        '2026-05-15T01:00:00.000Z'
                    )
                },
                pageSize: 80
            });
            const latestPages: ReturnType<typeof backend.latest>[] = [];
            mocks.queryFeedLatest.mockImplementation(() => {
                const page = backend.latest();
                latestPages.push(page);
                return Promise.resolve(page);
            });
            mocks.queryFeedPage.mockImplementation(
                ({ cursor }: { cursor: FeedCursor | null }) =>
                    Promise.resolve(backend.older(cursor))
            );

            const { result } = renderFeedRows();
            await flush();

            expect(result.current.rows).toHaveLength(80);

            act(() => result.current.loadOlder());
            await flush();

            // 160 行全部保留（旧的 500 条窗口在测试里 mock 成 100，会把较新的行裁掉）；
            // 游标原样回传后端给的那一份，不再按保留集尾部重算。
            expect(result.current.rows).toHaveLength(160);
            expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);
            expect(mocks.queryFeedPage.mock.calls[0]?.[0].cursor).toBe(
                latestPages[0]?.persistedCursor
            );
            expect(result.current.hasUnloadedLatest).toBe(false);
        });

        it('resets the aggregate cursor when the account set changes', async () => {
            seedAccounts('usr_self', 'usr_other');
            const backend = createMergedFeedBackend({
                rowsByOwner: {
                    usr_self: ownedRows(
                        'usr_self',
                        3,
                        1,
                        '2026-05-15T02:00:00.000Z'
                    ),
                    usr_other: ownedRows(
                        'usr_other',
                        3,
                        1,
                        '2026-05-15T01:00:00.000Z'
                    ),
                    usr_third: ownedRows(
                        'usr_third',
                        3,
                        1,
                        '2026-05-15T00:30:00.000Z'
                    )
                },
                pageSize: 2
            });
            const latestByScope = new Map<
                string,
                ReturnType<typeof backend.latest>
            >();
            mocks.queryFeedLatest.mockImplementation(
                ({ ownerUserIds }: { ownerUserIds?: string[] }) => {
                    const ownerKey = (ownerUserIds ?? []).join(',');
                    const result = backend.latest();
                    latestByScope.set(ownerKey, result);
                    return Promise.resolve(result);
                }
            );
            mocks.queryFeedPage.mockImplementation(
                ({
                    ownerUserIds,
                    cursor
                }: {
                    ownerUserIds?: string[];
                    cursor: FeedCursor | null;
                }) =>
                    Promise.resolve(
                        backend.older(
                            (ownerUserIds ?? []).length > 2 ? null : cursor
                        )
                    )
            );

            const { result } = renderFeedRows();
            await flush();
            act(() => result.current.loadOlder());
            await flush();
            const firstCursor = mocks.queryFeedPage.mock.calls[0]?.[0].cursor;

            // 账号集合变化（新增账号）：主查询重跑并重新播种首页游标。
            act(() => {
                seedAccounts('usr_self', 'usr_other', 'usr_third');
            });
            await flush();

            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(2);
            expect(
                mocks.queryFeedLatest.mock.calls[1]?.[0].ownerUserIds
            ).toEqual(['usr_self', 'usr_other', 'usr_third']);

            act(() => result.current.loadOlder());
            await flush();

            const secondCursor = mocks.queryFeedPage.mock.calls[1]?.[0].cursor;
            expect(mocks.queryFeedPage.mock.calls[1]?.[0].ownerUserIds).toEqual(
                ['usr_self', 'usr_other', 'usr_third']
            );
            // 旧游标（两个账号的编码位次）不再使用。
            expect(secondCursor).not.toBe(firstCursor);
            expect(secondCursor).toBe(
                latestByScope.get('usr_self,usr_other,usr_third')
                    ?.persistedCursor
            );
        });

        it('reports an error when the merged query fails', async () => {
            seedAccounts('usr_self', 'usr_other');
            mocks.queryFeedLatest.mockRejectedValue(new Error('boom'));

            const { result } = renderFeedRows();
            await flush();

            // 首次加载就失败：没有可保留的行，维持空态 + 错误展示。
            expect(result.current.loadStatus).toBe('error');
            expect(result.current.rows).toEqual([]);
            expect(mocks.queryFeedPage).not.toHaveBeenCalled();
        });

        it('keeps the merged rows when a re-query for the same scope fails', async () => {
            seedAccounts('usr_self', 'usr_other');
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [
                    {
                        rowId: 1,
                        sourceRank: 60,
                        type: 'GPS',
                        created_at: '2026-05-15T00:02:00.000Z',
                        userId: 'usr_friend_self',
                        ownerUserId: 'usr_self'
                    },
                    {
                        rowId: 2,
                        sourceRank: 60,
                        type: 'GPS',
                        created_at: '2026-05-15T00:01:00.000Z',
                        userId: 'usr_friend_other',
                        ownerUserId: 'usr_other'
                    }
                ],
                maxSequence: 0,
                persistedCursor: null,
                persistedHasMore: false
            });

            const { result } = renderFeedRows();
            await flush();
            const loadedRows = result.current.rows;
            expect(result.current.loadStatus).toBe('ready');
            expect(loadedRows).toHaveLength(2);

            // 温备同步落库触发同一账号集合的重查（语义没变），这次请求失败。
            mocks.queryFeedLatest.mockRejectedValue(new Error('boom'));
            act(() => {
                useAccountRegistryStore.getState().bumpWarmSyncRevision();
            });
            await flush();

            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(2);
            expect(result.current.loadStatus).toBe('error');
            expect(result.current.rows).toEqual(loadedRows);
        });

        it('keeps the merged rows when loading older rows fails', async () => {
            seedAccounts('usr_self', 'usr_other');
            const backend = createMergedFeedBackend({
                rowsByOwner: {
                    usr_self: ownedRows(
                        'usr_self',
                        3,
                        1,
                        '2026-05-15T02:00:00.000Z'
                    ),
                    usr_other: ownedRows(
                        'usr_other',
                        3,
                        1,
                        '2026-05-15T01:00:00.000Z'
                    )
                },
                pageSize: 2
            });
            mocks.queryFeedLatest.mockImplementation(() =>
                Promise.resolve(backend.latest())
            );
            mocks.queryFeedPage.mockRejectedValue(new Error('boom'));

            const { result } = renderFeedRows();
            await flush();
            const loadedRows = result.current.rows;
            expect(loadedRows).toHaveLength(2);
            expect(result.current.hasMore).toBe(true);

            act(() => result.current.loadOlder());
            await flush();

            expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);
            expect(result.current.rows).toEqual(loadedRows);
            expect(result.current.loadStatus).toBe('error');
        });

        it('clears the merged rows when the account set changes', async () => {
            seedAccounts('usr_self', 'usr_other');
            mocks.queryFeedLatest.mockResolvedValue({
                rows: [
                    {
                        rowId: 1,
                        sourceRank: 60,
                        type: 'GPS',
                        created_at: '2026-05-15T00:02:00.000Z',
                        userId: 'usr_friend_self',
                        ownerUserId: 'usr_self'
                    },
                    {
                        rowId: 2,
                        sourceRank: 60,
                        type: 'GPS',
                        created_at: '2026-05-15T00:01:00.000Z',
                        userId: 'usr_friend_other',
                        ownerUserId: 'usr_other'
                    }
                ],
                maxSequence: 0,
                persistedCursor: null,
                persistedHasMore: false
            });

            const { result } = renderFeedRows();
            await flush();
            expect(result.current.rows).toHaveLength(2);

            // 账号集合变化（新增账号）：数据语义变了，重查前清空旧账号集合的行，
            // 这次重查失败也维持空态 + 错误展示。
            let failQuery: (reason: unknown) => void = () => {};
            mocks.queryFeedLatest.mockReturnValueOnce(
                new Promise((_, reject) => {
                    failQuery = reject;
                })
            );
            act(() => {
                seedAccounts('usr_self', 'usr_other', 'usr_third');
            });
            await flush();
            expect(result.current.rows).toEqual([]);

            await act(async () => {
                failQuery(new Error('boom'));
            });
            await flush();

            expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(2);
            expect(result.current.loadStatus).toBe('error');
            expect(result.current.rows).toEqual([]);
        });
    });
});
