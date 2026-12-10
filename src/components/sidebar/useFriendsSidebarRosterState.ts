import { useMemo } from 'react';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { mergeRosterFriendFacts } from '@/domain/friends/friendRosterFacts';
import { useKnownUserFacts } from '@/lib/useKnownUser';
import { useFriendRosterStore } from '@/state/friendRosterStore';

/**
 * 好友侧栏的名册数据源。
 *
 * 活跃账号的内存名册（富字段）先与已知用户事实合并，再交给合并名册选择器：
 * 多账号合流态下并入各非活跃账号的名册行；单账号 / 聚焦活跃账号时
 * 选择器原样返回同一批引用，行为与今天完全一致。
 *
 * `loadStatus` 跟随名册视角：聚焦副账号时用它的名册状态（行已在内存里 → ready），
 * 合流 / 活跃账号沿用活跃账号名册的载入状态 —— 不会因为聚焦就把活跃账号的
 * 「载入中」骨架条套在另一个账号的名册上。
 */
export function useFriendsSidebarRosterState() {
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const activeLoadStatus = useFriendRosterStore((state) => state.loadStatus);
    const currentUserId = useFriendRosterStore((state) => state.currentUserId);
    const factsById = useKnownUserFacts(orderedFriendIds);
    const activeFriendsById = useMemo(
        () => mergeRosterFriendFacts(friendsById, factsById),
        [friendsById, factsById]
    );
    const merged = useMergedFriendRoster({
        activeUserId: currentUserId,
        friendsById: activeFriendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });

    return {
        activeIds: merged.activeIds,
        friendsById: merged.friendsById,
        isMerged: merged.isMerged,
        loadStatus: merged.scope === 'focused' ? 'ready' : activeLoadStatus,
        offlineIds: merged.offlineIds,
        onlineIds: merged.onlineIds,
        orderedFriendIds: merged.orderedFriendIds,
        ownersByFriendId: merged.ownersByFriendId,
        scope: merged.scope
    };
}
