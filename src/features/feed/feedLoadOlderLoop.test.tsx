// @vitest-environment jsdom

/**
 * 好友动态「续拉更早」死循环的集成回归。
 *
 * 组合真实的三段：useFeedRows（游标续拉）+ feedPaging（页数 / 是否末页）
 * + VirtualHistoryList（底部哨兵的 IntersectionObserver），并复刻 FeedPage
 * 的 `canLoadMore = hasMore && isLastPage`。每次 `triggerSentinel()` 都让哨兵
 * 上报「在视口内」，即死循环的最坏条件：用户停在最后一页、后端永远还有游标。
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FavoriteGroup, FavoriteGroupMap } from '@/domain/favorites/types';

const mocks = vi.hoisted(() => ({
    queryFeedLatest: vi.fn(),
    queryFeedPage: vi.fn(),
    queryFeed: vi.fn(),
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
        queryFeed: mocks.queryFeed
    }
}));

vi.mock('@/repositories/friendLogRepository', () => ({
    default: { getFriendLogCurrent: mocks.getFriendLogCurrent }
}));

vi.mock('@/repositories/gameLogRepository', () => ({
    default: { getAllUserStats: mocks.getAllUserStats }
}));

vi.mock('@/state/runtimeStore', () => {
    function useRuntimeStore<T>(
        selector: (state: typeof mocks.runtime) => T
    ): T {
        return selector(mocks.runtime);
    }
    return { useRuntimeStore };
});

vi.mock('@/state/sessionStore', () => {
    function useSessionStore<T>(
        selector: (state: typeof mocks.session) => T
    ): T {
        return selector(mocks.session);
    }
    return { useSessionStore };
});

vi.mock('@/state/favoriteStore', () => {
    function useFavoriteStore<T>(
        selector: (state: typeof mocks.favorites) => T
    ): T {
        return selector(mocks.favorites);
    }
    return { useFavoriteStore };
});

vi.mock('@/state/preferencesStore', () => {
    function usePreferencesStore<T>(
        selector: (state: typeof mocks.preferences) => T
    ): T {
        return selector(mocks.preferences);
    }
    return {
        usePreferencesStore: Object.assign(usePreferencesStore, {
            getState: () => mocks.preferences
        })
    };
});

vi.mock('@/state/friendLogStore', () => {
    function useFriendLogStore<T>(
        selector: (state: typeof mocks.friendLog) => T
    ): T {
        return selector(mocks.friendLog);
    }
    return { useFriendLogStore };
});

import { VirtualHistoryList } from '@/components/data-table/VirtualHistoryList';
import { getFeedRowId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';
import type { FeedCursor } from '@/repositories/feedPersistenceRepository';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFeedLiveStore } from '@/state/feedLiveStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

import { createDeferred, flush } from './feedLiveMergeTestUtils';
import {
    FEED_PAGE_SIZE,
    isFeedLastPage,
    resolveFeedPageCount,
    sliceFeedPageRows
} from './feedPaging';
import { useFeedRows } from './useFeedRows';

const PAGE_SIZE = 20;
const INITIAL_ROWS = 480;

/** 稳定 props：useFeedRows 的查询 effect 以这些字段为依赖，引用一变就整页重查。 */
const FEED_VIEW: Parameters<typeof useFeedRows>[0] = {
    activeFilters: [],
    dateFrom: '',
    dateTo: '',
    deferredSearchQuery: '',
    favoritesOnly: false,
    loadAllSearchResults: false,
    scopedUserIds: [],
    preferencesReady: true
};

/**
 * 哨兵桩：真实 IntersectionObserver 是**异步**派发交叉回调的，所以这里只记录
 * 回调，由 `triggerSentinel()` 手动派发一次「哨兵在视口内」。同步派发会让
 * loadingOlder 的 true→false 被 React 合批吃掉，重入保护形同虚设。
 */
const observers: {
    callback: IntersectionObserverCallback;
    targets: Element[];
    disconnected: boolean;
}[] = [];

class IntersectionObserverStub {
    #record: (typeof observers)[number];

    constructor(callback: IntersectionObserverCallback) {
        this.#record = { callback, targets: [], disconnected: false };
        observers.push(this.#record);
    }

    observe(target: Element) {
        this.#record.targets.push(target);
    }

    unobserve(target: Element) {
        this.#record.targets = this.#record.targets.filter(
            (entry) => entry !== target
        );
    }

    disconnect() {
        this.#record.disconnected = true;
        this.#record.targets = [];
    }

    takeRecords(): IntersectionObserverEntry[] {
        return [];
    }
}

/** 还活着（未被 effect 清理）的哨兵观察器数量。 */
function liveObserverCount(): number {
    return observers.filter(
        (record) => !record.disconnected && record.targets.length > 0
    ).length;
}

/** 哨兵进入视口：给所有还活着的观察器派发一次交叉回调。 */
async function triggerSentinel(): Promise<number> {
    const live = observers.filter(
        (record) => !record.disconnected && record.targets.length > 0
    );
    await act(async () => {
        for (const record of live) {
            record.callback(
                [
                    {
                        target: record.targets[0],
                        isIntersecting: true
                    } as IntersectionObserverEntry
                ],
                {} as IntersectionObserver
            );
        }
    });
    return live.length;
}

type Snapshot = {
    rowCount: number;
    firstUserId: string;
    lastUserId: string;
    pageCount: number;
    pageIndex: number;
    isLastPage: boolean;
    hasMore: boolean;
    canLoadMore: boolean;
    loadingOlder: boolean;
};

let snapshot: Snapshot | null = null;

/**
 * 页面替身：useFeedRows + 客户端分页 + 真实列表（哨兵）。
 * `followLastPage` 模拟「用户一直停在最后一页」——旧实现下这会无限续拉。
 */
function FeedListHarness({
    pageIndex,
    followLastPage
}: {
    pageIndex: number;
    followLastPage: boolean;
}) {
    const feed = useFeedRows(FEED_VIEW);
    const pageCount = resolveFeedPageCount(feed.rows.length, PAGE_SIZE);
    const effectivePageIndex = followLastPage
        ? Math.max(0, pageCount - 1)
        : Math.min(pageIndex, Math.max(0, pageCount - 1));
    const isLastPage = isFeedLastPage(effectivePageIndex, pageCount);
    // 与 FeedPage.tsx 的 canLoadMore 保持同一表达式。
    const canLoadMore = feed.hasMore && isLastPage;
    snapshot = {
        rowCount: feed.rows.length,
        firstUserId: feed.rows[0]?.userId ?? '',
        lastUserId: feed.rows.at(-1)?.userId ?? '',
        pageCount,
        pageIndex: effectivePageIndex,
        isLastPage,
        hasMore: feed.hasMore,
        canLoadMore,
        loadingOlder: feed.loadingOlder
    };
    const pageRows = sliceFeedPageRows(
        feed.rows,
        effectivePageIndex,
        PAGE_SIZE
    );

    return (
        <VirtualHistoryList
            rows={pageRows.map((row) => ({ key: getFeedRowId(row), row }))}
            estimatedRowHeight={40}
            resetKey={`${feed.normalQueryKey}:${effectivePageIndex}`}
            minWidth={600}
            header={<div>header</div>}
            renderRow={({ row }) => <div>{row.userId}</div>}
            footer={<span>footer</span>}
            hasMore={canLoadMore}
            loadingOlder={feed.loadingOlder}
            onLoadOlder={feed.loadOlder}
            latestLabel="latest"
        />
    );
}

function latestRows(count = INITIAL_ROWS): FeedRow[] {
    return Array.from({ length: count }, (_, index) => ({
        created_at: `2026-05-15T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
        rowId: index + 1,
        sourceRank: 60,
        type: 'GPS' as const,
        userId: `usr_base_${index}`
    }));
}

function olderRows(callIndex: number): FeedRow[] {
    return Array.from({ length: FEED_PAGE_SIZE }, (_, index) => ({
        created_at: `2026-05-14T00:${String(59 - (index % 60)).padStart(2, '0')}:00.000Z`,
        rowId: 1_000_000 + callIndex * 1000 + index,
        sourceRank: 60,
        type: 'GPS' as const,
        userId: `usr_older_${callIndex}_${index}`
    }));
}

function seedLatest(persistedHasMore: boolean) {
    const rows = latestRows();
    const last = rows.at(-1);
    mocks.queryFeedLatest.mockResolvedValue({
        rows,
        maxSequence: 0,
        persistedCursor: {
            createdAt: last?.created_at ?? '',
            sourceRank: 60,
            rowId: last?.rowId ?? 0
        },
        persistedHasMore
    });
}

/** 后端永远还有游标：每次续拉都返回满满一页 + hasMore=true。 */
function seedInfiniteOlderPages() {
    mocks.queryFeedPage.mockImplementation(() => {
        const callIndex = mocks.queryFeedPage.mock.calls.length;
        const rows = olderRows(callIndex);
        const last = rows.at(-1);
        return Promise.resolve({
            rows,
            cursor: {
                createdAt: last?.created_at ?? '',
                sourceRank: 60,
                rowId: last?.rowId ?? 0
            },
            hasMore: true
        });
    });
}

/** 让在途的请求 / 归并 / 重渲染全部落地（fake timers 下只跑微任务）。 */
async function settle(times = 8): Promise<void> {
    await flush(times);
}

describe('feed load-older continuation loop', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        observers.length = 0;
        snapshot = null;
        mocks.preferences.feedPersistenceDisabled = false;
        mocks.preferences.tableLimits.searchLimit = 50000;
        mocks.getFriendLogCurrent.mockResolvedValue([]);
        mocks.getAllUserStats.mockResolvedValue([]);
        mocks.queryFeed.mockResolvedValue([]);
        useFeedLiveStore.getState().resetFeedLive();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        vi.stubGlobal(
            'IntersectionObserver',
            IntersectionObserverStub as unknown as typeof IntersectionObserver
        );
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('stops continuing once the loaded rows push the current page off the last page', async () => {
        seedLatest(true);
        seedInfiniteOlderPages();
        // 480 行 = 24 页，用户停在最后一页（index 23）。
        render(<FeedListHarness pageIndex={23} followLastPage={false} />);
        await settle();

        expect(snapshot?.rowCount).toBe(480);
        expect(snapshot?.canLoadMore).toBe(true);
        expect(liveObserverCount()).toBe(1);

        await triggerSentinel();
        await settle();

        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);
        // 560 行全部保留：既没有被裁回 500，也没有丢掉较新的行。
        expect(snapshot?.rowCount).toBe(560);
        expect(snapshot?.firstUserId).toBe('usr_base_0');
        expect(snapshot?.lastUserId).toBe('usr_older_1_79');
        // 页数真的增长 → 当前页不再是末页 → 哨兵观察器被撤掉。
        expect(snapshot?.pageCount).toBe(28);
        expect(snapshot?.isLastPage).toBe(false);
        expect(snapshot?.canLoadMore).toBe(false);
        expect(liveObserverCount()).toBe(0);

        // 哨兵再「进入视口」多少次都不该再有请求。
        for (let index = 0; index < 3; index += 1) {
            await triggerSentinel();
            await settle();
        }
        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);
        expect(snapshot?.rowCount).toBe(560);
    });

    it('stops at the configured row limit even when the reader stays on the last page', async () => {
        mocks.preferences.tableLimits.searchLimit = 700;
        seedLatest(true);
        seedInfiniteOlderPages();
        // 页码一直跟着末页走：只有硬上限能让它停下来。
        render(<FeedListHarness pageIndex={0} followLastPage />);
        await settle();
        expect(snapshot?.canLoadMore).toBe(true);

        for (let index = 0; index < 8; index += 1) {
            await triggerSentinel();
            await settle();
        }

        // 480 → 560 → 640 → 720：到 700 的硬上限即停，共 3 次续拉。
        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(3);
        expect(snapshot?.rowCount).toBe(720);
        expect(snapshot?.hasMore).toBe(false);
        expect(snapshot?.canLoadMore).toBe(false);
        expect(liveObserverCount()).toBe(0);

        for (let index = 0; index < 4; index += 1) {
            await triggerSentinel();
            await settle();
        }
        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(3);
        expect(snapshot?.rowCount).toBe(720);
        expect(snapshot?.firstUserId).toBe('usr_base_0');
    });

    it('issues one request per loadingOlder round trip while a page is in flight', async () => {
        seedLatest(true);
        const firstPage = createDeferred<{
            rows: FeedRow[];
            cursor: FeedCursor | null;
            hasMore: boolean;
        }>();
        const secondPage = createDeferred<{
            rows: FeedRow[];
            cursor: FeedCursor | null;
            hasMore: boolean;
        }>();
        const pendingPages = [firstPage, secondPage];
        mocks.queryFeedPage.mockImplementation(() => {
            const pending = pendingPages.shift();
            return pending
                ? pending.promise
                : Promise.resolve({
                      rows: olderRows(99),
                      cursor: null,
                      hasMore: true
                  });
        });

        render(<FeedListHarness pageIndex={0} followLastPage />);
        await settle();

        await triggerSentinel();
        await settle();

        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);
        expect(snapshot?.loadingOlder).toBe(true);
        // 请求在途期间哨兵观察器被 loadingOlder 撤掉。
        expect(liveObserverCount()).toBe(0);

        for (let index = 0; index < 3; index += 1) {
            await triggerSentinel();
            await settle();
        }
        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);

        const rows = olderRows(1);
        const last = rows.at(-1);
        firstPage.resolve({
            rows,
            cursor: {
                createdAt: last?.created_at ?? '',
                sourceRank: 60,
                rowId: last?.rowId ?? 0
            },
            hasMore: true
        });
        await settle();

        // 一次完整往返（loadingOlder true → false → 哨兵重建）之后，
        // 下一次哨兵触发才允许发出第二个请求。
        expect(snapshot?.rowCount).toBe(560);
        expect(snapshot?.loadingOlder).toBe(false);
        expect(liveObserverCount()).toBe(1);
        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(1);

        await triggerSentinel();
        await settle();
        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(2);
    });
});
