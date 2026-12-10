import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSessionStore } from '@/state/sessionStore';

/**
 * 好友位置页的名册数据源。
 *
 * 页面是账号绑定页面（聚合态整页被 AccountBoundPageGate 挡住），这里只需要
 * 「当前视角账号」的好友：活跃账号的内存名册（富字段）交给合并名册选择器，
 * 聚焦非活跃账号时它返回该账号自己的名册行；聚焦活跃账号 / 单账号时原样
 * 返回同一批引用，行为与今天完全一致。
 */
export function useFriendsLocationsRosterState() {
    const isFavoritesLoaded = useSessionStore(
        (state) => state.isFavoritesLoaded
    );
    const rosterStatus = useFriendRosterStore((state) => state.loadStatus);
    const rosterDetail = useFriendRosterStore((state) => state.detail);
    const rosterUserId = useFriendRosterStore((state) => state.currentUserId);
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const roster = useMergedFriendRoster({
        activeUserId: rosterUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });
    const remoteFavoriteFriendIds = useFavoriteStore(
        (state) => state.favoriteFriendIds
    );
    const favoriteFriendGroups = useFavoriteStore(
        (state) => state.favoriteFriendGroups
    );
    const groupedFavoriteFriendIdsByGroupKey = useFavoriteStore(
        (state) => state.groupedFavoriteFriendIdsByGroupKey
    );
    const localFriendFavorites = useFavoriteStore(
        (state) => state.localFriendFavorites
    );
    const localFriendFavoriteGroups = useFavoriteStore(
        (state) => state.localFriendFavoriteGroups
    );

    return {
        activeIds: roster.activeIds,
        favoriteFriendGroups,
        friendsById: roster.friendsById,
        groupedFavoriteFriendIdsByGroupKey,
        isFavoritesLoaded,
        localFriendFavoriteGroups,
        localFriendFavorites,
        offlineIds: roster.offlineIds,
        onlineIds: roster.onlineIds,
        remoteFavoriteFriendIds,
        rosterDetail,
        rosterStatus
    };
}
