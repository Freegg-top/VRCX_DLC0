// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    queryFeedLatest: vi.fn(),
    queryFeedPage: vi.fn(),
    runtime: { auth: { currentUserId: 'usr_self' } },
    session: { isFavoritesLoaded: true },
    favorites: {
        remoteFavoritesById: {} as Record<string, FavoriteRecord>,
        localFriendFavorites: {} as FavoriteGroupMap
    },
    preferences: {
        feedHiddenUsers: [] as string[],
        feedPersistenceDisabled: false,
        tableLimits: { maxTableSize: 100 }
    }
}));

vi.mock('@/repositories/feedRepository', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/repositories/feedRepository')>()),
    default: {
        queryFeedLatest: mocks.queryFeedLatest,
        queryFeedPage: mocks.queryFeedPage
    }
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

import type { FeedRow } from '@/components/feed/feedTypes';
import type {
    FavoriteGroupMap,
    FavoriteRecord
} from '@/domain/favorites/types';
import type { FeedReadModelResult } from '@/domain/feed/readModel';
import { useFeedLiveStore } from '@/state/feedLiveStore';

import type { FeedColumnConfig } from '../feedColumnsState';
import {
    createDeferred,
    flush,
    pushLiveEntry
} from '../feedLiveMergeTestUtils';
import {
    resolveFeedColumnInitialLiveSequence,
    useFeedColumnRows
} from './useFeedColumnRows';

function createColumn(id: string): FeedColumnConfig {
    return {
        id,
        title: id,
        width: 320,
        friendScope: { kind: 'all' },
        feedTypes: []
    };
}

describe('feed column rows', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        mocks.preferences.feedPersistenceDisabled = false;
        useFeedLiveStore.getState().resetFeedLive();
        mocks.queryFeedLatest.mockResolvedValue({ rows: [], maxSequence: 0 });
        mocks.queryFeedPage.mockResolvedValue({
            rows: [],
            cursor: null,
            hasMore: false
        });
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('normalizes the initial Rust sequence watermark', () => {
        expect(resolveFeedColumnInitialLiveSequence(7)).toBe(7);
        expect(resolveFeedColumnInitialLiveSequence(-1)).toBe(0);
        expect(resolveFeedColumnInitialLiveSequence(Number.NaN)).toBe(0);
        expect(
            resolveFeedColumnInitialLiveSequence(Number.POSITIVE_INFINITY)
        ).toBe(0);
    });

    it('bounds the latest snapshot to one column page', async () => {
        const column = createColumn('first');
        renderHook(() => useFeedColumnRows(column));
        await flush();

        expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
            expect.objectContaining({ maxRows: 80 })
        );
    });

    it('applies realtime entries locally after the latest snapshot', async () => {
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_base' }],
            maxSequence: 0
        });
        const column = createColumn('first');
        const { result } = renderHook(() => useFeedColumnRows(column));
        await flush();

        pushLiveEntry('live');
        await flush();

        expect(result.current.rows.map((row) => row.userId)).toEqual([
            'usr_live',
            'usr_base'
        ]);
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
    });

    it('uses the Rust cache snapshot and disables older paging without persistence', async () => {
        mocks.preferences.feedPersistenceDisabled = true;
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_cached' }],
            maxSequence: 0,
            persistedCursor: {
                createdAt: '2026-08-10T00:00:00Z',
                sourceRank: 50,
                rowId: 42
            },
            persistedHasMore: true
        });
        const column = createColumn('disabled');
        const { result } = renderHook(() => useFeedColumnRows(column));
        await flush();

        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
        expect(result.current.rows.map((row) => row.userId)).toEqual([
            'usr_cached'
        ]);
        expect(result.current.hasMore).toBe(false);
        act(() => result.current.loadOlder());
        await flush();
        expect(mocks.queryFeedPage).not.toHaveBeenCalled();
    });

    it('pages from the persisted cursor when live rows fill the latest result', async () => {
        const persistedCursor = {
            createdAt: '2026-08-10T00:00:00Z',
            sourceRank: 50,
            rowId: 42
        };
        mocks.queryFeedLatest.mockResolvedValue({
            rows: Array.from({ length: 80 }, (_, index) => ({
                userId: `usr_live_${index}`
            })),
            maxSequence: 80,
            persistedCursor,
            persistedHasMore: true
        });
        const column = createColumn('live-page');
        const { result } = renderHook(() => useFeedColumnRows(column));
        await flush();

        expect(result.current.hasMore).toBe(true);
        act(() => result.current.loadOlder());
        await flush();

        expect(mocks.queryFeedPage).toHaveBeenCalledWith(
            expect.objectContaining({ cursor: persistedCursor })
        );
    });

    it('discards a stale snapshot after the column changes', async () => {
        const stale = createDeferred<FeedReadModelResult<FeedRow>>();
        const fresh = createDeferred<FeedReadModelResult<FeedRow>>();
        mocks.queryFeedLatest
            .mockReturnValueOnce(stale.promise)
            .mockReturnValueOnce(fresh.promise);
        const { result, rerender } = renderHook(
            (column: FeedColumnConfig) => useFeedColumnRows(column),
            { initialProps: createColumn('first') }
        );

        rerender(createColumn('second'));
        stale.resolve({ rows: [{ userId: 'usr_stale' }], maxSequence: 0 });
        fresh.resolve({ rows: [{ userId: 'usr_fresh' }], maxSequence: 0 });
        await flush();

        expect(result.current.rows).toEqual([{ userId: 'usr_fresh' }]);
    });

    it('resets the older-page loading flag when the query identity changes', async () => {
        const pendingPage = createDeferred<{
            rows: FeedRow[];
            cursor: null;
            hasMore: boolean;
        }>();
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_base' }],
            maxSequence: 0,
            persistedCursor: {
                createdAt: '2026-08-10T00:00:00Z',
                sourceRank: 50,
                rowId: 42
            },
            persistedHasMore: true
        });
        mocks.queryFeedPage
            .mockReturnValueOnce(pendingPage.promise)
            .mockResolvedValue({ rows: [], cursor: null, hasMore: false });
        const { result, rerender } = renderHook(
            (column: FeedColumnConfig) => useFeedColumnRows(column),
            { initialProps: createColumn('first') }
        );
        await flush();

        act(() => result.current.loadOlder());
        expect(result.current.loadingOlder).toBe(true);

        // 重查会让 requestId 前进：旧翻页请求的收尾守卫全部失效，
        // 所以 in-flight 标志必须在重置 effect 里复位，否则 spinner 永久常驻。
        rerender(createColumn('second'));
        await flush();
        expect(result.current.loadingOlder).toBe(false);

        // 旧请求收尾不能把新状态写坏。
        pendingPage.resolve({
            rows: [{ userId: 'usr_stale_page' }],
            cursor: null,
            hasMore: false
        });
        await flush();
        expect(result.current.loadingOlder).toBe(false);
        expect(result.current.rows.map((row) => row.userId)).toEqual([
            'usr_base'
        ]);

        // 复位之后还能继续翻页。
        act(() => result.current.loadOlder());
        await flush();
        expect(mocks.queryFeedPage).toHaveBeenCalledTimes(2);
    });

    it('keeps the loaded rows when the column object is replaced by an equal config', async () => {
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_base' }],
            maxSequence: 0
        });
        const { result, rerender } = renderHook(
            (column: FeedColumnConfig) => useFeedColumnRows(column),
            { initialProps: createColumn('first') }
        );
        await flush();
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);

        // 配置弹窗关闭时整体替换列对象：内容没变（只改展示属性）就不该清空重查。
        rerender({ ...createColumn('first'), title: 'renamed', width: 420 });
        await flush();

        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(1);
        expect(result.current.rows.map((row) => row.userId)).toEqual([
            'usr_base'
        ]);
    });

    it('re-queries only the column whose query identity changed', async () => {
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [{ userId: 'usr_base' }],
            maxSequence: 0
        });
        const first = createColumn('first');
        const second = createColumn('second');
        const { result, rerender } = renderHook(
            ({ a, b }: { a: FeedColumnConfig; b: FeedColumnConfig }) => ({
                a: useFeedColumnRows(a),
                b: useFeedColumnRows(b)
            }),
            { initialProps: { a: first, b: second } }
        );
        await flush();
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(2);

        // 两栏都被整体替换（identity 抖动）：都不该重查。
        rerender({ a: { ...first }, b: { ...second } });
        await flush();
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(2);

        // 只改 a 的查询范围：只有 a 重查，b 已加载的行保持不变。
        rerender({ a: { ...first, feedTypes: ['GPS'] }, b: { ...second } });
        await flush();
        expect(mocks.queryFeedLatest).toHaveBeenCalledTimes(3);
        expect(result.current.b.rows.map((row) => row.userId)).toEqual([
            'usr_base'
        ]);
    });
});
