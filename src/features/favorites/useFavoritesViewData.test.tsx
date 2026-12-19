// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type {
    FavoriteGroup,
    LocalFavoriteGroup
} from '@/domain/favorites/types';

import { useFavoritesViewData } from './useFavoritesViewData';

const localGroups: LocalFavoriteGroup[] = [
    { id: 1, kind: 'world', name: 'Local', shared: false }
];

const remoteGroups: FavoriteGroup[] = [
    { key: 'world:group_0', name: 'Worlds', displayName: 'Worlds' }
];

function renderViewData({
    worldAvailabilityById = {},
    worldAvailabilityResolvedIds = [],
    worldDetailsById = {}
}: {
    worldAvailabilityById?: Record<string, string>;
    worldAvailabilityResolvedIds?: string[];
    worldDetailsById?: Record<string, Record<string, unknown>>;
} = {}) {
    return renderHook(() =>
        useFavoritesViewData({
            avatarHistory: [],
            favoriteAvatarGroups: [],
            favoriteFriendGroups: [],
            favoriteWorldGroups: remoteGroups,
            favoritesSortOrder: [],
            friendsById: {},
            groupedFavoriteFriendIdsByGroupKey: {},
            knownUsersById: {},
            localAvatarFavoriteGroups: [],
            localAvatarFavorites: {},
            localFriendFavoriteGroups: [],
            localFriendFavorites: {},
            localWorldFavoriteGroups: localGroups,
            localWorldFavorites: {
                '1': ['wrld_deleted', 'wrld_private', 'wrld_ok']
            },
            remoteEntityDetails: {
                requestKey: '',
                status: 'ready',
                detail: '',
                data: {
                    wrld_remote_deleted: {
                        id: 'wrld_remote_deleted',
                        name: 'Remote Deleted World',
                        authorName: 'Birch'
                    }
                },
                availabilityById: { wrld_remote_deleted: 'deleted' },
                lastLoadedAt: null
            },
            remoteFavoritesById: {
                fvrt_1: {
                    id: 'fvrt_1',
                    type: 'world',
                    favoriteId: 'wrld_remote_deleted',
                    $groupKey: 'world:group_0'
                }
            },
            worldDetailsById,
            avatarDetailFallbacksById: {},
            worldAvailabilityById: {
                wrld_remote_deleted: 'deleted',
                ...worldAvailabilityById
            },
            worldAvailabilityResolvedIds,
            kind: 'world',
            searchMode: 'name',
            searchQuery: '',
            selectedGroupKey: '1',
            selectedSource: 'local',
            sortValue: 'date'
        })
    );
}

describe('useFavoritesViewData local world availability', () => {
    it('marks a deleted local world and keeps the official deleted world unchanged', () => {
        const { result } = renderViewData({
            worldAvailabilityById: {
                wrld_deleted: 'deleted',
                wrld_private: 'private'
            },
            worldAvailabilityResolvedIds: [
                'wrld_deleted',
                'wrld_private',
                'wrld_ok'
            ],
            worldDetailsById: {
                wrld_private: {
                    id: 'wrld_private',
                    name: 'Private Local World',
                    authorName: 'Aspen'
                },
                wrld_ok: {
                    id: 'wrld_ok',
                    name: 'Local World',
                    authorName: 'Birch'
                }
            }
        });

        const itemsById = Object.fromEntries(
            result.current.localItemsByGroup['1'].map((item) => [item.id, item])
        );

        expect(itemsById.wrld_deleted).toMatchObject({
            isDeleted: true,
            isUnavailable: true,
            isLoadingDetail: false,
            subtitle: 'view.favorites.error.world_deleted'
        });
        expect(itemsById.wrld_private).toMatchObject({
            isDeleted: false,
            isPrivate: true,
            isUnavailable: false,
            title: 'Private Local World'
        });
        expect(itemsById.wrld_ok).toMatchObject({
            isDeleted: false,
            isPrivate: false,
            isUnavailable: false,
            isLoadingDetail: false,
            title: 'Local World',
            subtitle: 'Birch'
        });

        const official = result.current.remoteItemsByGroup['world:group_0'];
        expect(official[0]).toMatchObject({
            id: 'wrld_remote_deleted',
            isDeleted: true,
            isUnavailable: false,
            title: 'Remote Deleted World'
        });
    });

    it('keeps local worlds loading until their availability probe finishes', () => {
        const { result } = renderViewData({
            worldDetailsById: {}
        });

        expect(
            result.current.localItemsByGroup['1'].map((item) => [
                item.id,
                item.isLoadingDetail
            ])
        ).toEqual([
            ['wrld_deleted', true],
            ['wrld_private', true],
            ['wrld_ok', true]
        ]);
    });
});
