// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    FavoriteKind,
    LocalFavoriteGroup
} from '@/domain/favorites/types';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';

import { useFavoritesCollectionsState } from './useFavoritesCollectionsState';

const mocks = vi.hoisted(() => ({
    localWorlds: {
        groups: [] as LocalFavoriteGroup[],
        favoritesByGroup: {} as Record<string, string[]>,
        reload: vi.fn()
    },
    details: {
        data: {} as Record<string, unknown>,
        availabilityById: {} as Record<string, string>,
        status: 'ready'
    },
    avatarFallbacks: {} as Record<string, unknown>,
    localAvailability: {
        status: 'ready',
        data: {} as Record<string, unknown>,
        availabilityById: {} as Record<string, string>,
        resolvedIds: [] as string[]
    },
    remoteDetailsInputs: [] as Record<string, unknown>[],
    localAvailabilityInputs: [] as Record<string, unknown>[],
    getAvatarHistory: vi.fn(),
    getUserProfile: vi.fn()
}));

vi.mock('@/components/favorites/useLocalWorldFavorites', () => ({
    useLocalWorldFavorites: () => mocks.localWorlds
}));
vi.mock('./useFavoriteRemoteDetails', () => ({
    useFavoriteRemoteDetails: (input: Record<string, unknown>) => {
        mocks.remoteDetailsInputs.push(input);
        return mocks.details;
    }
}));
vi.mock('./useLocalWorldAvailability', () => ({
    useLocalWorldAvailability: (input: Record<string, unknown>) => {
        mocks.localAvailabilityInputs.push(input);
        return mocks.localAvailability;
    }
}));
vi.mock('./useAvatarDetailFallbacks', () => ({
    useAvatarDetailFallbacks: () => mocks.avatarFallbacks
}));
vi.mock('@/repositories/avatarLocalRepository', () => ({
    default: { getAvatarHistory: mocks.getAvatarHistory }
}));
vi.mock('@/repositories/userProfileRepository', () => ({
    default: { getUserProfile: mocks.getUserProfile }
}));

const visibleWorldIds: string[] = [];

function renderCollections(
    kind: FavoriteKind,
    overrides: {
        loadAllRemoteDetails?: boolean;
        selectedGroupKey?: string;
        selectedSource?: 'remote' | 'local' | 'history';
        visibleWorldIds?: string[];
    } = {}
) {
    return renderHook(() =>
        useFavoritesCollectionsState({
            currentEndpoint: 'https://example.test',
            targetUserId: 'usr_self',
            kind,
            loadAllRemoteDetails: overrides.loadAllRemoteDetails ?? false,
            selectedGroupKey: overrides.selectedGroupKey ?? '',
            selectedSource: overrides.selectedSource ?? 'remote',
            visibleWorldIds: overrides.visibleWorldIds ?? visibleWorldIds
        })
    );
}

function lastInput(inputs: Record<string, unknown>[]) {
    return inputs[inputs.length - 1] ?? {};
}

beforeEach(() => {
    mocks.getAvatarHistory.mockReset().mockResolvedValue([]);
    mocks.getUserProfile.mockReset().mockResolvedValue({});
    mocks.remoteDetailsInputs.length = 0;
    mocks.localAvailabilityInputs.length = 0;
    mocks.localWorlds = { groups: [], favoritesByGroup: {}, reload: vi.fn() };
    mocks.details = { data: {}, availabilityById: {}, status: 'ready' };
    mocks.localAvailability = {
        status: 'ready',
        data: {},
        availabilityById: {},
        resolvedIds: []
    };
    useFavoriteStore.setState({
        loadStatus: 'ready',
        lastLoadedAt: '2026-12-19T00:00:00.000Z',
        localFriendFavorites: {},
        groupedFavoriteFriendIdsByGroupKey: {},
        remoteFavoritesById: {},
        favoriteWorldIds: []
    });
    useFriendRosterStore.getState().resetRoster();
    useFriendRosterStore.getState().applyFriendPatch({
        userId: 'usr_friend',
        patch: { displayName: 'Friend' }
    });
});

afterEach(cleanup);

describe('useFavoritesCollectionsState', () => {
    it('does not rerender avatar collections when friends change', async () => {
        const { result } = renderCollections('avatar');
        await act(async () => {});
        const before = result.current;

        act(() =>
            useFriendRosterStore.getState().applyFriendPatch({
                userId: 'usr_friend',
                patch: { statusDescription: 'Updated' }
            })
        );

        expect(result.current).toBe(before);
        expect(result.current.viewDataInputs.friendsById).toEqual({});
    });

    it.each<FavoriteKind>(['friend', 'world'])(
        'keeps live friends available for %s collections',
        async (kind) => {
            const { result } = renderCollections(kind);
            await act(async () => {});

            act(() =>
                useFriendRosterStore.getState().applyFriendPatch({
                    userId: 'usr_friend',
                    patch: { statusDescription: 'Updated' }
                })
            );

            expect(
                result.current.actionInputs.friendsById.usr_friend
                    .statusDescription
            ).toBe('Updated');
            expect(
                result.current.actionInputs.friendsMap.get('usr_friend')
                    ?.statusDescription
            ).toBe('Updated');
        }
    );

    it('fetches favorite non-friends once and shows the fetched profiles', async () => {
        mocks.getUserProfile.mockImplementation(({ userId }) =>
            Promise.resolve({ id: userId, displayName: `Name ${userId}` })
        );
        useFavoriteStore.setState({
            groupedFavoriteFriendIdsByGroupKey: {
                'remote:group_0': ['usr_friend', 'usr_stranger']
            },
            localFriendFavorites: { 'local:watch': ['usr_local'] }
        });

        const { result, rerender } = renderCollections('friend');
        await act(async () => {});
        rerender();
        await act(async () => {});

        expect(
            mocks.getUserProfile.mock.calls.map(([input]) => input.userId)
        ).toEqual(['usr_stranger', 'usr_local']);
        const { knownUsersById } = result.current.viewDataInputs;
        expect(knownUsersById.usr_stranger?.displayName).toBe(
            'Name usr_stranger'
        );
        expect(knownUsersById.usr_local?.displayName).toBe('Name usr_local');
    });

    it('probes visible local worlds separately from the official hydrate request', async () => {
        useFavoriteStore.setState({
            favoriteWorldIds: ['wrld_remote'],
            remoteFavoritesById: {
                fvrt_1: {
                    id: 'fvrt_1',
                    type: 'world',
                    favoriteId: 'wrld_remote',
                    $groupKey: 'world:group_0',
                    tags: ['worlds1']
                }
            }
        });
        mocks.localWorlds = {
            groups: [{ id: 1, kind: 'world', name: 'Local', shared: false }],
            favoritesByGroup: { '1': ['wrld_local', 'wrld_hidden'] },
            reload: vi.fn()
        };
        mocks.details = {
            data: { wrld_remote: { id: 'wrld_remote', name: 'Remote World' } },
            availabilityById: { wrld_remote: 'public' },
            status: 'ready'
        };
        mocks.localAvailability = {
            status: 'ready',
            data: {},
            availabilityById: { wrld_local: 'deleted' },
            resolvedIds: ['wrld_local']
        };

        const { result } = renderCollections('world', {
            selectedGroupKey: 'world:group_0',
            selectedSource: 'remote',
            visibleWorldIds: ['wrld_local']
        });
        await act(async () => {});

        // 官方请求只带官方收藏 id —— 本地 id 混进去会让后端跳过删除探测。
        expect(lastInput(mocks.remoteDetailsInputs)).toMatchObject({
            type: 'world',
            favoriteIds: ['wrld_remote'],
            requestedIds: ['wrld_remote']
        });
        expect(lastInput(mocks.localAvailabilityInputs)).toMatchObject({
            ids: ['wrld_local'],
            enabled: true
        });
        expect(result.current.viewDataInputs.worldAvailabilityById).toEqual({
            wrld_remote: 'public',
            wrld_local: 'deleted'
        });
        expect(
            result.current.viewDataInputs.worldAvailabilityResolvedIds
        ).toEqual(['wrld_local']);
        expect(result.current.viewDataInputs.worldDetailsById).toEqual({
            wrld_remote: { id: 'wrld_remote', name: 'Remote World' }
        });
    });

    it('probes every local world when all details are loaded, visible ones first', async () => {
        useFavoriteStore.setState({ favoriteWorldIds: ['wrld_remote'] });
        mocks.localWorlds = {
            groups: [{ id: 1, kind: 'world', name: 'Local', shared: false }],
            favoritesByGroup: {
                '1': ['wrld_a', 'wrld_visible'],
                '2': ['wrld_b', 'wrld_a']
            },
            reload: vi.fn()
        };

        renderCollections('world', {
            loadAllRemoteDetails: true,
            selectedSource: 'local',
            visibleWorldIds: ['wrld_visible', ' wrld_a ']
        });
        await act(async () => {});

        expect(lastInput(mocks.remoteDetailsInputs)).toMatchObject({
            requestedIds: ['wrld_remote']
        });
        expect(lastInput(mocks.localAvailabilityInputs).ids).toEqual([
            'wrld_visible',
            'wrld_a',
            'wrld_b'
        ]);
    });

    it('leaves non-world collections without a local availability probe', async () => {
        const { result } = renderCollections('avatar');
        await act(async () => {});

        expect(lastInput(mocks.localAvailabilityInputs)).toMatchObject({
            ids: [],
            enabled: false
        });
        expect(result.current.viewDataInputs.worldAvailabilityById).toBe(
            mocks.details.availabilityById
        );
    });
});
