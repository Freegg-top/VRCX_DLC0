import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { useFriendRosterStore } from '@/state/friendRosterStore';

/**
 * 仪表板的好友名册数据源（当前视角账号）。
 *
 * 仪表板是账号绑定页面（聚合态整页被 AccountBoundPageGate 挡住）：活跃账号的
 * 内存名册交给合并名册选择器，聚焦非活跃账号时它返回该账号自己的名册行；
 * 聚焦活跃账号 / 单账号时原样返回同一批引用，行为与今天完全一致。
 */
export function useDashboardFriendRoster() {
    const activeUserId = useFriendRosterStore((state) => state.currentUserId);
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    return useMergedFriendRoster({
        activeUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });
}
