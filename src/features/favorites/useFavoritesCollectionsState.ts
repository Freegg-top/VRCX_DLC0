import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { useLocalWorldFavorites } from '@/components/favorites/useLocalWorldFavorites';
import type { UserProfileRecord } from '@/domain/entities/user';
import type { FavoriteKind } from '@/domain/favorites/types';
import type { FriendRosterById } from '@/domain/friends/types';
import type { UserFact } from '@/domain/users/userFacts';
import { useKnownUserFacts } from '@/lib/useKnownUser';
import type { AvatarCacheOutput } from '@/platform/tauri/bindings';
import avatarLocalRepository from '@/repositories/avatarLocalRepository';
import userProfileRepository from '@/repositories/userProfileRepository';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';

import {
    buildFavoriteAvatarDetailIds,
    buildFavoriteAvatarTags,
    buildFavoriteFriendFactIds,
    buildFavoriteRemoteGroupEntityIds,
    buildFavoriteWorldGroupTags,
    selectFavoritesCollectionsState
} from './favoritesCollectionsState';
import type { FavoriteSource } from './favoritesTypes';
import { useAvatarDetailFallbacks } from './useAvatarDetailFallbacks';
import { useFavoriteRemoteDetails } from './useFavoriteRemoteDetails';
import { useLocalWorldAvailability } from './useLocalWorldAvailability';

const EMPTY_WORLD_DETAILS: Record<string, unknown> = {};
const EMPTY_WORLD_IDS: string[] = [];
const EMPTY_FRIENDS: FriendRosterById = {};

function selectRequestedRemoteEntityIds({
    favoriteAvatarIds,
    favoriteWorldIds,
    kind,
    loadAllRemoteDetails,
    selectedRemoteEntityIds,
    selectedSource
}: {
    favoriteAvatarIds: string[];
    favoriteWorldIds: string[];
    kind: FavoriteKind;
    loadAllRemoteDetails: boolean;
    selectedRemoteEntityIds: string[];
    selectedSource: FavoriteSource;
}): string[] {
    if (kind === 'avatar') {
        return favoriteAvatarIds;
    }
    if (kind !== 'world') {
        return [];
    }
    if (loadAllRemoteDetails) {
        return favoriteWorldIds;
    }
    if (selectedSource === 'remote') {
        return selectedRemoteEntityIds;
    }
    return [];
}

export function useFavoritesCollectionsState({
    currentEndpoint,
    targetUserId,
    kind,
    loadAllRemoteDetails,
    selectedGroupKey,
    selectedSource,
    visibleWorldIds
}: {
    currentEndpoint: string;
    /** 收藏页的目标账号：聚焦账号（聚焦态）或会话账号（聚合态 / 单账号）。 */
    targetUserId: string;
    kind: FavoriteKind;
    loadAllRemoteDetails: boolean;
    selectedGroupKey: string;
    selectedSource: FavoriteSource;
    visibleWorldIds: readonly string[];
}) {
    const favoriteSelector = useMemo(
        () => selectFavoritesCollectionsState(kind),
        [kind]
    );
    const favoriteState = useFavoriteStore(useShallow(favoriteSelector));
    const localWorldFavorites = useLocalWorldFavorites(kind === 'world');
    const friendsById = useFriendRosterStore((state) =>
        kind === 'avatar' ? EMPTY_FRIENDS : state.friendsById
    );
    const [avatarHistoryLoading, setAvatarHistoryLoading] = useState(false);
    const [avatarHistory, setAvatarHistory] = useState<AvatarCacheOutput[]>([]);
    const friendsMap = useMemo(
        () => new Map(Object.entries(friendsById || {})),
        [friendsById]
    );
    const favoriteFriendFactIds = useMemo(
        () =>
            buildFavoriteFriendFactIds({
                groupedFavoriteFriendIdsByGroupKey:
                    favoriteState.groupedFavoriteFriendIdsByGroupKey,
                kind,
                localFriendFavorites: favoriteState.localFriendFavorites
            }),
        [
            favoriteState.groupedFavoriteFriendIdsByGroupKey,
            favoriteState.localFriendFavorites,
            kind
        ]
    );
    const knownFavoriteUsersById = useKnownUserFacts(favoriteFriendFactIds, {
        endpoint: currentEndpoint
    });
    const [fetchedFavoriteUsersById, setFetchedFavoriteUsersById] = useState<
        Record<string, UserProfileRecord>
    >({});
    const unknownFavoriteUserIdsKey = favoriteFriendFactIds
        .filter(
            (userId) =>
                userId !== targetUserId &&
                !friendsById[userId]?.displayName &&
                !knownFavoriteUsersById[userId]?.displayName &&
                !fetchedFavoriteUsersById[userId]
        )
        .join(',');
    const [requestedFavoriteUserIds] = useState(() => new Set<string>());
    useEffect(() => {
        for (const userId of unknownFavoriteUserIdsKey.split(',')) {
            if (!userId || requestedFavoriteUserIds.has(userId)) {
                continue;
            }
            requestedFavoriteUserIds.add(userId);
            userProfileRepository
                .getUserProfile({ userId })
                .then((profile) => {
                    if (profile.displayName) {
                        setFetchedFavoriteUsersById((previous) => ({
                            ...previous,
                            [userId]: profile
                        }));
                    }
                })
                .catch((error) => {
                    console.debug(
                        '[favorites] resolve favorite user profiles failed:',
                        error
                    );
                });
        }
    }, [requestedFavoriteUserIds, unknownFavoriteUserIdsKey]);
    const favoriteUsersById = useMemo(() => {
        const usersById: Record<string, UserProfileRecord | UserFact> = {
            ...knownFavoriteUsersById
        };
        for (const [userId, profile] of Object.entries(
            fetchedFavoriteUsersById
        )) {
            if (!usersById[userId]?.displayName) {
                usersById[userId] = profile;
            }
        }
        return usersById;
    }, [fetchedFavoriteUsersById, knownFavoriteUsersById]);
    const avatarTags = useMemo(
        () =>
            buildFavoriteAvatarTags({
                kind,
                remoteFavoritesById: favoriteState.remoteFavoritesById
            }),
        [favoriteState.remoteFavoritesById, kind]
    );
    const selectedRemoteEntityIds = useMemo(
        () =>
            buildFavoriteRemoteGroupEntityIds({
                groupKey: selectedGroupKey,
                kind,
                remoteFavoritesById: favoriteState.remoteFavoritesById
            }),
        [favoriteState.remoteFavoritesById, kind, selectedGroupKey]
    );
    const worldGroupTags = useMemo(
        () =>
            buildFavoriteWorldGroupTags({
                kind,
                remoteFavoritesById: favoriteState.remoteFavoritesById,
                selectedGroupKey
            }),
        [favoriteState.remoteFavoritesById, kind, selectedGroupKey]
    );
    const requestedRemoteEntityIds = selectRequestedRemoteEntityIds({
        favoriteAvatarIds: favoriteState.favoriteAvatarIds,
        favoriteWorldIds: favoriteState.favoriteWorldIds,
        kind,
        loadAllRemoteDetails,
        selectedRemoteEntityIds,
        selectedSource
    });
    // 本地世界收藏的可用性（是否被删除 / 私有）单独走分块探测，不再混进官方 hydrate 的
    // requestedIds：后端对不在 favoriteIds 里的 id 只查本地世界缓存、不做探测，命中缓存的
    // 已删除世界就永远查不出来。官方收藏的请求范围保持原样。
    const localWorldAvailabilityIds = useMemo(() => {
        if (kind !== 'world') {
            return EMPTY_WORLD_IDS;
        }
        const ids: string[] = [];
        const seen = new Set<string>();
        const addWorldId = (worldId: string) => {
            const normalizedWorldId = worldId.trim();
            if (normalizedWorldId && !seen.has(normalizedWorldId)) {
                seen.add(normalizedWorldId);
                ids.push(normalizedWorldId);
            }
        };
        // 可见的排在前面：先补齐屏幕上的卡片，再补其余的。
        for (const worldId of visibleWorldIds) {
            addWorldId(worldId);
        }
        if (loadAllRemoteDetails) {
            for (const groupIds of Object.values(
                localWorldFavorites.favoritesByGroup
            )) {
                for (const worldId of groupIds) {
                    addWorldId(worldId);
                }
            }
        }
        return ids;
    }, [
        kind,
        loadAllRemoteDetails,
        localWorldFavorites.favoritesByGroup,
        visibleWorldIds
    ]);
    const remoteEntityDetails = useFavoriteRemoteDetails({
        type: kind === 'avatar' ? 'avatar' : 'world',
        favoriteIds:
            kind === 'world'
                ? favoriteState.favoriteWorldIds
                : kind === 'avatar'
                  ? favoriteState.favoriteAvatarIds
                  : [],
        requestedIds: requestedRemoteEntityIds,
        avatarTags,
        groupTags: worldGroupTags,
        cacheKey: favoriteState.favoriteLastLoadedAt || '',
        enabled:
            kind !== 'friend' &&
            favoriteState.favoriteLoadStatus === 'ready' &&
            requestedRemoteEntityIds.length > 0
    });
    const localWorldAvailability = useLocalWorldAvailability({
        ids: localWorldAvailabilityIds,
        groupTags: worldGroupTags,
        cacheKey: favoriteState.favoriteLastLoadedAt || '',
        enabled: kind === 'world' && localWorldAvailabilityIds.length > 0
    });
    const worldDetailsById = useMemo(
        () =>
            kind === 'world'
                ? {
                      ...remoteEntityDetails.data,
                      ...localWorldAvailability.data
                  }
                : EMPTY_WORLD_DETAILS,
        [kind, localWorldAvailability.data, remoteEntityDetails.data]
    );
    const requestedAvatarIds = useMemo(() => {
        return buildFavoriteAvatarDetailIds({
            favoriteAvatarIds: favoriteState.favoriteAvatarIds,
            kind,
            localAvatarFavorites: favoriteState.localAvatarFavorites
        });
    }, [
        favoriteState.favoriteAvatarIds,
        favoriteState.localAvatarFavorites,
        kind
    ]);
    const avatarDetailFallbacksById = useAvatarDetailFallbacks({
        avatarIds: requestedAvatarIds,
        kind,
        remoteEntityDetailsData: remoteEntityDetails.data,
        remoteEntityDetailsStatus:
            favoriteState.favoriteAvatarIds.length === 0
                ? 'ready'
                : remoteEntityDetails.status
    });
    const worldAvailabilityById = useMemo(
        () =>
            kind === 'world'
                ? {
                      ...remoteEntityDetails.availabilityById,
                      ...localWorldAvailability.availabilityById
                  }
                : remoteEntityDetails.availabilityById,
        [
            kind,
            localWorldAvailability.availabilityById,
            remoteEntityDetails.availabilityById
        ]
    );

    useEffect(() => {
        let active = true;
        if (kind !== 'avatar' || !targetUserId) {
            setAvatarHistory([]);
            return () => {
                active = false;
            };
        }
        setAvatarHistoryLoading(true);
        avatarLocalRepository
            .getAvatarHistory(targetUserId)
            .then((rows) => {
                if (active) {
                    setAvatarHistory(rows);
                }
            })
            .catch(() => {
                if (active) {
                    setAvatarHistory([]);
                }
            })
            .finally(() => {
                if (active) {
                    setAvatarHistoryLoading(false);
                }
            });
        return () => {
            active = false;
        };
    }, [targetUserId, kind]);

    return {
        avatarHistory,
        avatarHistoryLoading,
        favoriteDetail: favoriteState.favoriteDetail,
        favoriteLoadStatus: favoriteState.favoriteLoadStatus,
        remoteEntityDetails,
        setAvatarHistory,
        setAvatarHistoryLoading,
        actionInputs: {
            avatarHistoryLoading,
            friendsById,
            friendsMap,
            reloadLocalWorldFavorites: localWorldFavorites.reload,
            setAvatarHistory,
            setAvatarHistoryLoading
        },
        viewDataInputs: {
            avatarHistory,
            favoriteAvatarGroups: favoriteState.favoriteAvatarGroups,
            favoriteFriendGroups: favoriteState.favoriteFriendGroups,
            favoriteWorldGroups: favoriteState.favoriteWorldGroups,
            favoritesSortOrder: favoriteState.favoritesSortOrder,
            friendsById,
            groupedFavoriteFriendIdsByGroupKey:
                favoriteState.groupedFavoriteFriendIdsByGroupKey,
            knownUsersById: favoriteUsersById,
            localAvatarFavoriteGroups: favoriteState.localAvatarFavoriteGroups,
            localAvatarFavorites: favoriteState.localAvatarFavorites,
            localFriendFavoriteGroups: favoriteState.localFriendFavoriteGroups,
            localFriendFavorites: favoriteState.localFriendFavorites,
            localWorldFavoriteGroups: localWorldFavorites.groups,
            localWorldFavorites: localWorldFavorites.favoritesByGroup,
            remoteEntityDetails,
            remoteFavoritesById: favoriteState.remoteFavoritesById,
            worldDetailsById,
            avatarDetailFallbacksById,
            worldAvailabilityById,
            worldAvailabilityResolvedIds: localWorldAvailability.resolvedIds
        }
    };
}
