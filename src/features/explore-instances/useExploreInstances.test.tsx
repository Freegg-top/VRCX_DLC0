// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    discover: vi.fn(),
    active: vi.fn(),
    calendarDiscover: vi.fn(),
    getInstanceCreateOptions: vi.fn(),
    resolveActingUserId: vi.fn(),
    roster: {
        friendsById: {} as Record<string, unknown>
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appVrchatInstancesDiscoverGet: mocks.discover,
        appVrchatInstancesActiveGet: mocks.active,
        appVrchatToolsCalendarDiscoverGet: mocks.calendarDiscover
    }
}));

vi.mock('@/repositories/vrchatInstanceRepository', () => ({
    default: { getInstanceCreateOptions: mocks.getInstanceCreateOptions }
}));

vi.mock('@/services/actingIdentityService', () => ({
    resolveActingUserId: mocks.resolveActingUserId
}));

vi.mock('@/state/ownerDataScope', () => ({
    useOwnerDataScopeKey: () => 'scope-1'
}));

vi.mock('@/components/accounts/useMergedFriendRoster', () => ({
    useMergedFriendRoster: () => mocks.roster
}));

vi.mock('@/state/friendRosterStore', () => ({
    useFriendRosterStore: (
        selector: (state: Record<string, unknown>) => unknown
    ) =>
        selector({
            currentUserId: 'usr_self',
            friendsById: {},
            onlineIds: [],
            activeIds: [],
            offlineIds: [],
            orderedFriendIds: []
        })
}));

import { onlinePresence } from '@/test/presenceFixtures';

import { useExploreInstances } from './useExploreInstances';

function instanceRow(id: string, name: string) {
    return {
        id,
        location: id,
        world: { id: `wrld_${name}`, name, thumbnailImageUrl: `thumb-${name}` },
        n_users: 4
    };
}

function calendarPage(results: unknown[], nextCursor = '') {
    return {
        status: 200,
        data: JSON.stringify({ results, nextCursor })
    };
}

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
    mocks.getInstanceCreateOptions.mockReset().mockResolvedValue({
        categories: [{ id: 'cat_1', name: 'Games' }],
        vibes: [{ id: 'vibe_1', name: 'Chill' }]
    });
    mocks.resolveActingUserId.mockReset().mockReturnValue(undefined);
    mocks.roster.friendsById = {};
});

afterEach(cleanup);

describe('useExploreInstances', () => {
    it('loads the first instance shelf on mount and drops unusable rows', async () => {
        const { result } = renderHook(() => useExploreInstances());

        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });
        expect(mocks.discover).toHaveBeenCalledWith(null);
        expect(result.current.activeShelfId).toBe('discover');
        expect(result.current.activeShelf?.hasLoaded).toBe(true);
        expect(result.current.activeShelf?.error).toBe(false);
        expect(result.current.activeShelf?.items[0]).toMatchObject({
            location: 'wrld_a:1',
            worldName: 'World A'
        });
    });

    it('lazily loads the other shelves only when selected', async () => {
        const { result } = renderHook(() => useExploreInstances());
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });
        expect(mocks.active).not.toHaveBeenCalled();
        expect(mocks.calendarDiscover).not.toHaveBeenCalled();

        await act(async () => {
            result.current.selectShelf('active');
        });
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });
        expect(mocks.active).toHaveBeenCalledTimes(1);
        expect(result.current.activeShelfId).toBe('active');

        // 已加载过的货架再次选中不会重复请求（旧版 selectShelf 的守卫）。
        await act(async () => {
            result.current.selectShelf('discover');
            result.current.selectShelf('active');
        });
        expect(mocks.active).toHaveBeenCalledTimes(1);
    });

    it('appends the next event page when the shelf has a cursor', async () => {
        const { result } = renderHook(() => useExploreInstances());
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });

        await act(async () => {
            result.current.selectShelf('events-live');
        });
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });
        expect(result.current.activeShelf?.nextCursor).toBe('cursor-2');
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

        mocks.calendarDiscover.mockResolvedValue(
            calendarPage(
                [{ id: 'evt_2', startsAt: '2026-01-02T10:00:00Z' }],
                ''
            )
        );
        await act(async () => {
            await result.current.loadShelfContent('events-live', {
                append: true
            });
        });

        expect(
            result.current.activeShelf?.items.map((item) => item.id)
        ).toEqual(['evt_1', 'evt_2']);
        expect(result.current.activeShelf?.nextCursor).toBe('');
        expect(mocks.calendarDiscover).toHaveBeenLastCalledWith(
            { params: expect.objectContaining({ nextCursor: 'cursor-2' }) },
            null
        );
    });

    it('requests the event shelf as the focused inactive account', async () => {
        mocks.resolveActingUserId.mockReturnValue('usr_focused');
        const { result } = renderHook(() => useExploreInstances());
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });
        // 实例货架本来就是位置参数 acting（保持不变）。
        expect(mocks.discover).toHaveBeenCalledWith('usr_focused');

        await act(async () => {
            result.current.selectShelf('events-upcoming');
        });
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });

        expect(mocks.calendarDiscover).toHaveBeenCalledTimes(1);
        expect(mocks.calendarDiscover).toHaveBeenLastCalledWith(
            {
                params: {
                    scope: 'upcoming',
                    n: 30,
                    upcomingSort: 'startTime_ascending',
                    requireLinkedInstance: null,
                    nextCursor: null
                }
            },
            'usr_focused'
        );
    });

    it('flags a failed shelf and keeps the rows it already had', async () => {
        const { result } = renderHook(() => useExploreInstances());
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });

        mocks.discover.mockRejectedValue(new Error('boom'));
        await act(async () => {
            await result.current.loadShelfContent('discover');
        });

        expect(result.current.activeShelf?.error).toBe(true);
        expect(result.current.activeShelf?.isLoading).toBe(false);
        expect(result.current.activeShelf?.items).toHaveLength(1);
    });

    it('merges a follow update back into the shelf rows', async () => {
        const { result } = renderHook(() => useExploreInstances());
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });
        await act(async () => {
            result.current.selectShelf('events-live');
        });
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });

        act(() => {
            result.current.updateEvent(
                'events-live',
                { id: 'evt_1', userInterest: { isFollowing: true } },
                'evt_1'
            );
        });

        expect(result.current.activeShelf?.items[0]).toMatchObject({
            userInterest: { isFollowing: true }
        });
    });

    it('groups friend names by the instance they are in', async () => {
        mocks.roster.friendsById = {
            usr_a: {
                id: 'usr_a',
                displayName: 'Alice',
                $presence: onlinePresence('wrld_a:1')
            },
            usr_b: {
                id: 'usr_b',
                displayName: 'Bob',
                $presence: onlinePresence('wrld_a:1')
            },
            usr_c: {
                id: 'usr_c',
                displayName: 'Carol',
                $presence: onlinePresence('wrld_z:9')
            }
        };

        const { result } = renderHook(() => useExploreInstances());
        await waitFor(() => {
            expect(result.current.activeShelf?.items.length).toBe(1);
        });

        expect(result.current.friendNamesByLocation.get('wrld_a:1')).toEqual([
            'Alice',
            'Bob'
        ]);
        expect(result.current.friendNamesByLocation.get('wrld_z:9')).toEqual([
            'Carol'
        ]);
    });

    it('loads the instance categories and vibes', async () => {
        const { result } = renderHook(() => useExploreInstances());

        await waitFor(() => {
            expect(result.current.categories).toEqual([
                { id: 'cat_1', name: 'Games' }
            ]);
        });
        expect(result.current.vibes).toEqual([{ id: 'vibe_1', name: 'Chill' }]);
    });
});
