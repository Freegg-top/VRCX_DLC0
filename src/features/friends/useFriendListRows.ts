import { useEffect, useMemo, useState } from 'react';

import { buildFavoriteIdSet } from '@/domain/favorites/favoriteIdSet';
import { createRemappedFriendNumbers } from '@/domain/friends/friendNumberRemap';
import { applyFactDerivedFields } from '@/domain/friends/friendRosterFacts';
import {
    useFriendStatsById,
    useFriendStatsHydration
} from '@/lib/useFriendStats';
import { useKnownUserFacts } from '@/lib/useKnownUser';
import { commands, type ProfileBioOutput } from '@/platform/tauri/bindings';
import memoPersistenceRepository from '@/repositories/memoPersistenceRepository';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFriendNumberRemapStore } from '@/state/friendNumberRemapStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import {
    filterFriendListRows,
    type FriendListRow,
    normalizeFriendListId as normalizeId
} from './friendListRows';

function isPresent<T>(value: T | null | undefined): value is T {
    return value != null;
}

export function useFriendListRows({
    activeSearchFilterIds,
    favoritesOnly,
    searchQuery
}: {
    activeSearchFilterIds: Set<string>;
    favoritesOnly: boolean;
    searchQuery: string;
}) {
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentUserSnapshot = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot
    );
    const isFavoritesLoaded = useSessionStore(
        (state) => state.isFavoritesLoaded
    );
    const friendLoadStatus = useFriendRosterStore((state) => state.loadStatus);
    const friendDetail = useFriendRosterStore((state) => state.detail);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const remoteFavoriteFriendIds = useFavoriteStore(
        (state) => state.favoriteFriendIds
    );
    const localFriendFavorites = useFavoriteStore(
        (state) => state.localFriendFavorites
    );
    const [userMemoById, setUserMemoById] = useState(
        () => new Map<string, string>()
    );
    const [userNoteById, setUserNoteById] = useState(
        () => new Map<string, string>()
    );
    const [profileBioById, setProfileBioById] = useState(
        () => new Map<string, ProfileBioOutput>()
    );
    const favoriteFriendIds = useMemo(
        () => buildFavoriteIdSet(remoteFavoriteFriendIds, localFriendFavorites),
        [localFriendFavorites, remoteFavoriteFriendIds]
    );
    // 好友序号重编排：按账号加载持久化开关（默认关闭）。
    const friendNumberRemap = useFriendNumberRemapStore(
        (state) => state.friendNumberRemap
    );
    const loadFriendNumberRemap = useFriendNumberRemapStore(
        (state) => state.loadFriendNumberRemap
    );
    useEffect(() => {
        loadFriendNumberRemap(currentUserId);
    }, [currentUserId, loadFriendNumberRemap]);
    const factsById = useKnownUserFacts(orderedFriendIds);
    useFriendStatsHydration(true);
    const statsById = useFriendStatsById();
    const rosterRows = useMemo<FriendListRow[]>(
        () =>
            orderedFriendIds
                .map((friendId): FriendListRow | null => {
                    const rosterFriend = friendsById[friendId];
                    if (!rosterFriend) {
                        return null;
                    }
                    const stats = statsById[friendId];
                    const profileBio = profileBioById.get(friendId);
                    return {
                        ...applyFactDerivedFields(
                            rosterFriend,
                            factsById[friendId]
                        ),
                        ...(profileBio && {
                            bio: profileBio.bio,
                            bioLinks: profileBio.bioLinks
                        }),
                        $joinCount: stats?.joinCount,
                        $lastSeen: stats?.lastSeen,
                        $timeSpent: stats?.timeSpent,
                        $mutualCount: stats?.mutualCount,
                        $mutualOptedOut: stats?.mutualOptedOut
                    };
                })
                .filter(isPresent),
        [friendsById, orderedFriendIds, factsById, profileBioById, statsById]
    );
    // 压缩序号映射：按官方好友号顺序分配 1..N，纯显示层，不写回好友数据。
    const remappedFriendNumbers = useMemo(
        () =>
            friendNumberRemap ? createRemappedFriendNumbers(rosterRows) : null,
        [friendNumberRemap, rosterRows]
    );
    const filteredRows = useMemo(() => {
        return filterFriendListRows({
            rosterRows,
            favoritesOnly,
            favoriteFriendIds,
            searchQuery,
            activeSearchFilterIds,
            userMemoById,
            userNoteById
        });
    }, [
        activeSearchFilterIds,
        favoriteFriendIds,
        favoritesOnly,
        rosterRows,
        searchQuery,
        userMemoById,
        userNoteById
    ]);

    useEffect(() => {
        let active = true;
        Promise.all([
            memoPersistenceRepository.getAllUserMemos(),
            memoPersistenceRepository.getAllUserNotes(currentUserId)
        ])
            .then(([memoRows, noteRows]) => {
                if (!active) {
                    return;
                }
                const nextMemos = new Map<string, string>();
                for (const row of memoRows) {
                    const userId = normalizeId(row.userId);
                    if (userId) {
                        nextMemos.set(userId, row.memo);
                    }
                }
                const nextNotes = new Map<string, string>();
                for (const row of noteRows) {
                    const userId = normalizeId(row.userId);
                    if (userId) {
                        nextNotes.set(userId, row.note);
                    }
                }
                setUserMemoById(nextMemos);
                setUserNoteById(nextNotes);
            })
            .catch(() => {});
        return () => {
            active = false;
        };
    }, [currentUserId]);

    useEffect(() => {
        let active = true;
        if (!currentUserId) {
            setProfileBioById(new Map());
            return undefined;
        }
        commands
            .appFriendProfileBioList(currentUserId)
            .then((rows) => {
                if (active) {
                    setProfileBioById(
                        new Map(rows.map((row) => [row.userId, row]))
                    );
                }
            })
            .catch(() => {});
        return () => {
            active = false;
        };
    }, [currentUserId]);

    return {
        currentUserId,
        currentUserSnapshot,
        filteredRows,
        friendDetail,
        friendLoadStatus,
        friendNumberRemap,
        friendsById,
        isFavoritesLoaded,
        remappedFriendNumbers,
        rosterRows
    };
}
