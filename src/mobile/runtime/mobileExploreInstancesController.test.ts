// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileExploreInstancesStore } from '../state/mobileExploreInstancesStore';
import {
    loadMobileExploreCreateOptions,
    loadMobileExploreShelf,
    refreshMobileExploreShelf,
    resetMobileExploreCreateOptionsCache,
    resetMobileExploreInstances,
    selectMobileExploreShelf,
    showMoreMobileExploreShelf,
    startMobileExplore,
    toggleMobileExploreEventFollow
} from './mobileExploreInstancesController';

/**
 * 探索实例控制器：命令口径（单账号 / 聚焦副号 / 聚合态锁定）、货架懒加载、
 * 活动游标追加、客户端分页、失败保留已加载行、迟到的结果丢弃、关注态回写。
 */
const mocks = vi.hoisted(() => ({
    discover: vi.fn(),
    active: vi.fn(),
    calendarDiscover: vi.fn(),
    createOptions: vi.fn(),
    follow: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appVrchatInstancesDiscoverGet: (...args: unknown[]) =>
            mocks.discover(...args),
        appVrchatInstancesActiveGet: (...args: unknown[]) =>
            mocks.active(...args),
        appVrchatToolsCalendarDiscoverGet: (...args: unknown[]) =>
            mocks.calendarDiscover(...args),
        appVrchatInstanceCreateOptionsGet: (...args: unknown[]) =>
            mocks.createOptions(...args),
        appVrchatToolsGroupEventFollow: (...args: unknown[]) =>
            mocks.follow(...args)
    }
}));

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function hydrateScope(accounts: MobileScopeAccount[], focusedUserId = '') {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function instanceRow(id: string, name: string) {
    return {
        id,
        location: id,
        world: {
            id: `wrld_${name}`,
            name,
            thumbnailImageUrl: `thumb-${name}`
        },
        n_users: 4
    };
}

function calendarPage(results: unknown[], nextCursor = '') {
    return {
        status: 200,
        data: JSON.stringify({ results, nextCursor })
    };
}

function activeEntry() {
    const state = useMobileExploreInstancesStore.getState();
    return (
        state.entries.find((entry) => entry.shelf.id === state.activeShelfId) ??
        null
    );
}

function entryOf(shelfId: string) {
    return (
        useMobileExploreInstancesStore
            .getState()
            .entries.find((entry) => entry.shelf.id === shelfId) ?? null
    );
}

describe('mobileExploreInstancesController', () => {
    beforeEach(() => {
        mocks.discover
            .mockReset()
            .mockResolvedValue([
                instanceRow('wrld_a:1', 'World A'),
                { id: 'no-location' }
            ]);
        mocks.active
            .mockReset()
            .mockResolvedValue([instanceRow('wrld_b:2', 'World B')]);
        mocks.calendarDiscover
            .mockReset()
            .mockResolvedValue(
                calendarPage(
                    [{ id: 'evt_1', startsAt: '2026-01-01T10:00:00Z' }],
                    'cursor-2'
                )
            );
        mocks.createOptions.mockReset().mockResolvedValue({
            categories: [{ id: 'cat_1', name: 'Games' }],
            vibes: [{ id: 'vibe_1', name: 'Chill' }]
        });
        mocks.follow.mockReset();
        window.__TAURI_INTERNALS__ = {};
        resetMobileExploreInstances();
        resetMobileExploreCreateOptionsCache();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('首屏加载实例货架，丢弃拿不到位置的行', async () => {
        await loadMobileExploreShelf('discover');

        expect(mocks.discover).toHaveBeenCalledWith(null);
        const state = useMobileExploreInstancesStore.getState();
        expect(state.status).toBe('ready');
        expect(state.ownerUserId).toBe('usr_self');
        const entry = activeEntry();
        expect(entry?.hasLoaded).toBe(true);
        expect(entry?.error).toBe(false);
        expect(entry?.items).toHaveLength(1);
        expect(entry?.items[0]).toMatchObject({
            location: 'wrld_a:1',
            worldName: 'World A'
        });
    });

    it('切页签懒加载：未选中过的货架不请求，切回已加载的货架不重复请求', async () => {
        await loadMobileExploreShelf('discover');
        expect(mocks.active).not.toHaveBeenCalled();
        expect(mocks.calendarDiscover).not.toHaveBeenCalled();

        selectMobileExploreShelf('active');
        await vi.waitFor(() => expect(mocks.active).toHaveBeenCalledTimes(1));
        expect(useMobileExploreInstancesStore.getState().activeShelfId).toBe(
            'active'
        );

        selectMobileExploreShelf('discover');
        selectMobileExploreShelf('active');
        await Promise.resolve();
        expect(mocks.active).toHaveBeenCalledTimes(1);
        expect(mocks.discover).toHaveBeenCalledTimes(1);
    });

    it('活动货架按 calendar/discover 的口径取数，并按游标追加', async () => {
        await loadMobileExploreShelf('events-live');

        expect(mocks.calendarDiscover).toHaveBeenLastCalledWith(
            {
                params: {
                    scope: 'live',
                    n: 30,
                    upcomingSort: null,
                    requireLinkedInstance: null,
                    nextCursor: null
                }
            },
            null
        );
        expect(entryOf('events-live')?.nextCursor).toBe('cursor-2');

        mocks.calendarDiscover.mockResolvedValue(
            calendarPage(
                [{ id: 'evt_2', startsAt: '2026-01-02T10:00:00Z' }],
                ''
            )
        );
        await loadMobileExploreShelf('events-live', { append: true });

        expect(entryOf('events-live')?.items.map((item) => item.id)).toEqual([
            'evt_1',
            'evt_2'
        ]);
        expect(entryOf('events-live')?.nextCursor).toBe('');
        expect(mocks.calendarDiscover).toHaveBeenLastCalledWith(
            { params: expect.objectContaining({ nextCursor: 'cursor-2' }) },
            null
        );
    });

    it('即将开始的活动按开始时间升序', async () => {
        await loadMobileExploreShelf('events-upcoming');

        expect(mocks.calendarDiscover).toHaveBeenLastCalledWith(
            {
                params: expect.objectContaining({
                    scope: 'upcoming',
                    upcomingSort: 'startTime_ascending'
                })
            },
            null
        );
    });

    it('聚焦副号：以聚焦账号的隔离客户端请求', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );

        await loadMobileExploreShelf('discover');
        await loadMobileExploreShelf('events-live');

        expect(mocks.discover).toHaveBeenCalledWith('usr_other');
        expect(mocks.calendarDiscover).toHaveBeenLastCalledWith(
            expect.anything(),
            'usr_other'
        );
        expect(useMobileExploreInstancesStore.getState().ownerUserId).toBe(
            'usr_other'
        );
    });

    it('聚合态：不发任何命令（整页锁定，绝不回退到当前会话账号）', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileExploreShelf('discover');
        await loadMobileExploreCreateOptions();
        await toggleMobileExploreEventFollow({ id: 'evt_1', ownerId: 'grp_1' });

        expect(mocks.discover).not.toHaveBeenCalled();
        expect(mocks.createOptions).not.toHaveBeenCalled();
        expect(mocks.follow).not.toHaveBeenCalled();
        expect(useMobileExploreInstancesStore.getState().status).toBe('idle');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileExploreShelf('discover');

        expect(mocks.discover).not.toHaveBeenCalled();
        expect(useMobileExploreInstancesStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('命令失败：标记 error 并保留已加载的行', async () => {
        await loadMobileExploreShelf('discover');
        mocks.discover.mockRejectedValue(new Error('boom'));

        await loadMobileExploreShelf('discover');

        const state = useMobileExploreInstancesStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(activeEntry()?.items).toHaveLength(1);
    });

    it('同一个货架不并发请求（桌面 isLoading 守卫）', async () => {
        let resolveFirst: (value: unknown[]) => void = () => undefined;
        mocks.discover.mockImplementationOnce(
            () =>
                new Promise<unknown[]>((resolve) => {
                    resolveFirst = resolve;
                })
        );

        const first = loadMobileExploreShelf('discover');
        const second = loadMobileExploreShelf('discover');
        resolveFirst([instanceRow('wrld_a:1', 'World A')]);
        await Promise.all([first, second]);

        expect(mocks.discover).toHaveBeenCalledTimes(1);
        expect(activeEntry()?.items).toHaveLength(1);
        expect(activeEntry()?.isLoading).toBe(false);
    });

    it('加载更多：先展开客户端窗口，窗口到底且有游标才追加请求', async () => {
        const rows = Array.from({ length: 30 }, (_, index) =>
            instanceRow(`wrld_${index}:1`, `World ${index}`)
        );
        mocks.discover.mockResolvedValue(rows);
        await loadMobileExploreShelf('discover');

        showMoreMobileExploreShelf('discover');
        expect(entryOf('discover')?.visibleCount).toBe(24);
        expect(mocks.discover).toHaveBeenCalledTimes(1);

        await loadMobileExploreShelf('events-live');
        mocks.calendarDiscover.mockClear();
        showMoreMobileExploreShelf('events-live');
        await vi.waitFor(() =>
            expect(mocks.calendarDiscover).toHaveBeenCalledTimes(1)
        );
    });

    it('刷新：重取当前货架并复位客户端分页', async () => {
        mocks.discover.mockResolvedValue(
            Array.from({ length: 30 }, (_, index) =>
                instanceRow(`wrld_${index}:1`, `World ${index}`)
            )
        );
        await loadMobileExploreShelf('discover');
        showMoreMobileExploreShelf('discover');
        expect(entryOf('discover')?.visibleCount).toBe(24);

        await refreshMobileExploreShelf();

        expect(entryOf('discover')?.visibleCount).toBe(12);
        expect(mocks.discover).toHaveBeenCalledTimes(2);
    });

    it('关注 / 取消关注：命令成功后按 id 合并回活动货架', async () => {
        selectMobileExploreShelf('events-live');
        await vi.waitFor(() =>
            expect(entryOf('events-live')?.items).toHaveLength(1)
        );
        mocks.follow.mockResolvedValue({
            status: 200,
            data: JSON.stringify({
                id: 'evt_1',
                startsAt: '2026-01-01T10:00:00Z',
                userInterest: { isFollowing: true }
            })
        });

        await toggleMobileExploreEventFollow({
            id: 'evt_1',
            ownerId: 'grp_1',
            userInterest: { isFollowing: false }
        });

        expect(mocks.follow).toHaveBeenCalledWith({
            groupId: 'grp_1',
            eventId: 'evt_1',
            isFollowing: true
        });
        expect(entryOf('events-live')?.items[0]).toMatchObject({
            userInterest: { isFollowing: true }
        });
        expect(
            useMobileExploreInstancesStore.getState().followBusyEventIds
        ).toEqual([]);
    });

    it('关注失败：给出失败详情，不改货架内容', async () => {
        selectMobileExploreShelf('events-live');
        await vi.waitFor(() =>
            expect(entryOf('events-live')?.items).toHaveLength(1)
        );
        mocks.follow.mockRejectedValue(new Error('nope'));

        await toggleMobileExploreEventFollow({ id: 'evt_1', ownerId: 'grp_1' });

        expect(useMobileExploreInstancesStore.getState().followError).toBe(
            'nope'
        );
        expect(entryOf('events-live')?.items[0]).toMatchObject({ id: 'evt_1' });
    });

    it('缺少活动 / 群组 id：不发命令', async () => {
        selectMobileExploreShelf('events-live');
        await vi.waitFor(() =>
            expect(entryOf('events-live')?.items).toHaveLength(1)
        );

        await toggleMobileExploreEventFollow({ id: 'evt_1' });

        expect(mocks.follow).not.toHaveBeenCalled();
    });

    it('分类 / 氛围只拉一次', async () => {
        await loadMobileExploreCreateOptions();
        await loadMobileExploreCreateOptions();

        expect(mocks.createOptions).toHaveBeenCalledTimes(1);
        const state = useMobileExploreInstancesStore.getState();
        expect(state.categories).toEqual([{ id: 'cat_1', name: 'Games' }]);
        expect(state.vibes).toEqual([{ id: 'vibe_1', name: 'Chill' }]);
    });

    it('进页面：已加载过的货架不重复请求', async () => {
        await startMobileExplore();
        expect(mocks.discover).toHaveBeenCalledTimes(1);

        await startMobileExplore();
        expect(mocks.discover).toHaveBeenCalledTimes(1);
    });

    it('换账号：镜像清空，迟到的旧结果作废', async () => {
        let resolveFirst: (value: unknown[]) => void = () => undefined;
        mocks.discover.mockImplementationOnce(
            () =>
                new Promise<unknown[]>((resolve) => {
                    resolveFirst = resolve;
                })
        );
        const pending = loadMobileExploreShelf('discover');

        resetMobileExploreInstances();
        resolveFirst([instanceRow('wrld_a:1', 'World A')]);
        await pending;

        const state = useMobileExploreInstancesStore.getState();
        expect(state.entries.every((entry) => entry.items.length === 0)).toBe(
            true
        );
        expect(state.status).toBe('idle');
    });
});
