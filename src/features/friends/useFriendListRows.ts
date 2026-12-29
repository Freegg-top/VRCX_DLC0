import { useEffect, useMemo, useState } from 'react';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { buildFavoriteIdSet } from '@/domain/favorites/favoriteIdSet';
import { applyFactDerivedFields } from '@/domain/friends/friendRosterFacts';
import {
    useFriendStatsById,
    useFriendStatsHydration
} from '@/lib/useFriendStats';
import { useKnownUserFacts } from '@/lib/useKnownUser';
import { useFriendNumberRemap } from '@/lib/useRemappedFriendNumbers';
import { commands, type ProfileBioOutput } from '@/platform/tauri/bindings';
import memoPersistenceRepository from '@/repositories/memoPersistenceRepository';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFavoriteStore } from '@/state/favoriteStore';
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

/** 聚焦非活跃账号时用的空统计表（引用稳定，避免 memo 失效）。 */
const NO_FRIEND_STATS: Record<string, never> = {};

/**
 * 好友列表的行数据源。
 *
 * 页面是账号绑定页面（聚合态整页被 AccountBoundPageGate 挡住），这里只需要
 * 「当前视角账号」的好友：活跃账号的内存名册交给合并名册选择器，聚焦非活跃
 * 账号时它返回该账号自己的名册行；聚焦活跃账号 / 单账号时原样返回同一批引用。
 *
 * 备注 / 签名按账号维度读（`appMemoListUserNotes` / `appFriendProfileBioList`）：
 * 聚焦时传聚焦账号，单账号 / 聚焦活跃账号时传活跃会话账号。
 */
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
    const isFriendProfileLoadActive = useRuntimeStore(
        (state) =>
            state.friendProfileLoad.status === 'running' ||
            state.friendProfileLoad.status === 'cancelling'
    );
    const friendLoadStatus = useFriendRosterStore((state) => state.loadStatus);
    const friendDetail = useFriendRosterStore((state) => state.detail);
    const rosterUserId = useFriendRosterStore((state) => state.currentUserId);
    const activeOrderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const activeFriendsById = useFriendRosterStore(
        (state) => state.friendsById
    );
    const activeOnlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeActiveIds = useFriendRosterStore((state) => state.activeIds);
    const activeOfflineIds = useFriendRosterStore((state) => state.offlineIds);
    const roster = useMergedFriendRoster({
        activeUserId: rosterUserId,
        friendsById: activeFriendsById,
        onlineIds: activeOnlineIds,
        activeIds: activeActiveIds,
        offlineIds: activeOfflineIds,
        orderedFriendIds: activeOrderedFriendIds
    });
    const orderedFriendIds = roster.orderedFriendIds;
    const friendsById = roster.friendsById;
    // 备注 / 签名的账号维度：聚焦账号优先（多账号 UI 不可见时聚焦态忽略）。
    const multiAccountUi = useMultiAccountUi();
    const scopeFocusedUserId = useAccountScopeStore(
        (state) => state.focusedUserId
    );
    const notesOwnerUserId =
        (multiAccountUi ? scopeFocusedUserId : null) || currentUserId;
    // 「重编序号」开关与映射都按**当前视角账号**（名册归属者）取：
    // 聚焦副号时看的是它自己的名册，开关也必须是它自己的（按账号存的那个键）。
    const friendNumberOwnerUserId =
        roster.scope === 'focused' ? scopeFocusedUserId : rosterUserId;
    const { enabled: friendNumberRemap, remappedFriendNumbers } =
        useFriendNumberRemap(friendNumberOwnerUserId, roster.friendsById);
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
    const factsById = useKnownUserFacts(orderedFriendIds);
    // 好友统计（加入次数 / 同玩时长 / 最后见到 / 共同好友）只有活跃账号这一份：
    // 聚焦非活跃账号时不水合、不展示，避免把另一个账号的数字挂到当前行上。
    const rosterIsActiveAccount = notesOwnerUserId === currentUserId;
    useFriendStatsHydration(rosterIsActiveAccount);
    const activeStatsById = useFriendStatsById();
    const statsById = rosterIsActiveAccount ? activeStatsById : NO_FRIEND_STATS;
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
            memoPersistenceRepository.getAllUserNotes(notesOwnerUserId)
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
            .catch((error) => {
                console.debug(
                    '[friends] load friend memos and notes failed:',
                    error
                );
            });
        return () => {
            active = false;
        };
    }, [notesOwnerUserId]);

    useEffect(() => {
        let active = true;
        if (!notesOwnerUserId) {
            setProfileBioById(new Map());
            return undefined;
        }
        commands
            .appFriendProfileBioList(notesOwnerUserId)
            .then((rows) => {
                if (active) {
                    setProfileBioById(
                        new Map(rows.map((row) => [row.userId, row]))
                    );
                }
            })
            .catch((error) => {
                console.debug(
                    '[friends] load friend profile bios failed:',
                    error
                );
            });
        return () => {
            active = false;
        };
        // 账号维度用 notesOwnerUserId（聚焦账号优先）；上游新增：好友资料批量
        // 加载进行中 / 取消中时重拉一次签名，批量加载结束后签名才会补齐。
    }, [notesOwnerUserId, isFriendProfileLoadActive]);

    return {
        currentUserId,
        currentUserSnapshot,
        filteredRows,
        friendDetail,
        friendLoadStatus,
        friendNumberOwnerUserId,
        friendNumberRemap,
        friendsById,
        isFavoritesLoaded,
        remappedFriendNumbers,
        rosterRows
    };
}
