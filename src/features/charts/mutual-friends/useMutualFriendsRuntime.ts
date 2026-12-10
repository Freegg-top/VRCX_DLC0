import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { useMutualFriendLabels } from '@/lib/mutual-friends/useMutualFriendLabels';
import { getResolvedThemeMode } from '@/services/themeService';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useShellStore } from '@/state/shellStore';

export function useMutualFriendsRuntime() {
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    // 名册必须跟着「当前视角账号」走：聚焦非活跃账号时活跃账号的内存名册里
    // 没有它的好友 —— 头像、排除选择器、覆盖率都会对不上，节点名也会退化成 id。
    const activeRosterUserId = useFriendRosterStore(
        (state) => state.currentUserId
    );
    const activeFriendsById = useFriendRosterStore(
        (state) => state.friendsById
    );
    const activeOnlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeActiveIds = useFriendRosterStore((state) => state.activeIds);
    const activeOfflineIds = useFriendRosterStore((state) => state.offlineIds);
    const activeOrderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const roster = useMergedFriendRoster({
        activeUserId: activeRosterUserId,
        friendsById: activeFriendsById,
        onlineIds: activeOnlineIds,
        activeIds: activeActiveIds,
        offlineIds: activeOfflineIds,
        orderedFriendIds: activeOrderedFriendIds
    });
    const friendLabelsById = useMutualFriendLabels();
    const shellThemeMode = useShellStore((state) => state.themeMode);
    const resolvedTheme = getResolvedThemeMode(shellThemeMode);

    return {
        currentUserId: currentUserId ?? '',
        friendsById: roster.friendsById,
        friendLabelsById,
        orderedFriendIds: roster.orderedFriendIds,
        resolvedTheme
    };
}
