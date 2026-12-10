import { useShallow } from 'zustand/react/shallow';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import type { FriendRosterById } from '@/domain/friends/types';
import { useFriendRosterStore } from '@/state/friendRosterStore';

import { mutualFriendUsername } from './mutualFriendsGraphData';

/**
 * 图谱节点的名字来源。
 *
 * 必须用「当前视角账号」的名册：聚焦非活跃账号时活跃账号的内存名册里
 * 根本没有该账号的好友，拿它做标签会让整张图的节点都退化成 `usr_xxxx`。
 * 合并名册选择器在聚焦态返回该账号自己的名册行，单账号 / 聚焦活跃账号时
 * 原样返回同一批引用（零回归）。
 *
 * `useShallow` 保持标签表的引用稳定：在场 / 位置这类高频变化不该重建整张图谱
 * （与旧实现 `useFriendRosterStore(useShallow(...))` 的语义一致）。
 */
export function useMutualFriendLabels(): Record<string, string> {
    const activeUserId = useFriendRosterStore((state) => state.currentUserId);
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const roster = useMergedFriendRoster({
        activeUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });
    const selectLabels = useShallow((byId: FriendRosterById) =>
        Object.fromEntries(
            Object.entries(byId).map(([id, friend]) => [
                id,
                friend.displayName || mutualFriendUsername(friend) || id
            ])
        )
    );
    return selectLabels(roster.friendsById);
}
