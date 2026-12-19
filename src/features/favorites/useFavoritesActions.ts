import { type Dispatch, type SetStateAction, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import type { FavoriteKind } from '@/domain/favorites/types';
import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import type { AvatarCacheOutput } from '@/platform/tauri/bindings';
import { useFavoriteStore } from '@/state/favoriteStore';
import type { CurrentUserSnapshotState } from '@/state/runtimeStore';

import type {
    FavoriteGroupView,
    FavoriteItem,
    FavoriteSource
} from './favoritesTypes';
import { useFavoritesBulkActions } from './useFavoritesBulkActions';
import { useFavoritesBulkItemActions } from './useFavoritesBulkItemActions';
import { useFavoritesCollectionActions } from './useFavoritesCollectionActions';
import { useFavoritesItemActions } from './useFavoritesItemActions';

export function useFavoritesActions({
    allItems,
    avatarHistoryLoading,
    canInviteFromCurrentLocation,
    currentEndpoint,
    currentInviteLocation,
    currentUserId,
    friendsById,
    friendsMap,
    kind,
    localGroups,
    newLocalGroupName,
    reloadLocalWorldFavorites,
    remoteGroups,
    selectedContentItems,
    selectedGroupKey,
    selectedSource,
    setAvatarHistory,
    setAvatarHistoryLoading,
    setCreatingLocalGroup,
    setExportDialogOpen,
    setNewLocalGroupName,
    setSelectedGroupKey,
    setSelectedKeys,
    setSelectedSource,
    targetUserId,
    targetUserSnapshot
}: {
    allItems: FavoriteItem[];
    avatarHistoryLoading: boolean;
    canInviteFromCurrentLocation: boolean;
    currentEndpoint: string;
    currentInviteLocation: string;
    currentUserId: string;
    friendsById: FriendRosterById;
    friendsMap: Map<string, FriendRecord>;
    kind: FavoriteKind;
    localGroups: FavoriteGroupView[];
    newLocalGroupName: string;
    reloadLocalWorldFavorites(): Promise<boolean>;
    remoteGroups: FavoriteGroupView[];
    selectedContentItems: FavoriteItem[];
    selectedGroupKey: string;
    selectedSource: FavoriteSource;
    setAvatarHistory: Dispatch<SetStateAction<AvatarCacheOutput[]>>;
    setAvatarHistoryLoading(value: boolean): void;
    setCreatingLocalGroup(value: boolean): void;
    setExportDialogOpen(value: boolean): void;
    setNewLocalGroupName(value: string): void;
    setSelectedGroupKey(value: string): void;
    setSelectedKeys(value: string[] | ((current: string[]) => string[])): void;
    setSelectedSource(value: FavoriteSource): void;
    /** 收藏页的目标账号（聚焦账号 / 会话账号）。 */
    targetUserId: string;
    /** 目标账号自己的 currentUserSnapshot。 */
    targetUserSnapshot: CurrentUserSnapshotState | null;
}) {
    const navigate = useNavigate();
    const [refreshing, setRefreshing] = useState(false);
    const [removingFavoriteKey, setRemovingFavoriteKey] = useState('');
    const removingFavoriteKeyRef = useRef('');
    const remoteFavoritesByObjectId = useFavoriteStore(
        (state) => state.remoteFavoritesByObjectId
    );
    const collectionActions = useFavoritesCollectionActions({
        allItems,
        currentEndpoint,
        targetUserId,
        targetUserSnapshot,
        kind,
        localGroups,
        reloadLocalWorldFavorites,
        refreshing,
        removingFavoriteKeyRef,
        selectedGroupKey,
        selectedSource,
        setAvatarHistory,
        setExportDialogOpen,
        setRefreshing,
        setRemovingFavoriteKey,
        setSelectedGroupKey
    });
    const itemActions = useFavoritesItemActions({
        avatarHistoryLoading,
        canInviteFromCurrentLocation,
        currentInviteLocation,
        currentUserId,
        friendsById,
        friendsMap,
        kind,
        localGroups,
        newLocalGroupName,
        refreshing,
        selectedContentItems,
        selectedSource,
        setAvatarHistory,
        setAvatarHistoryLoading,
        setCreatingLocalGroup,
        setNewLocalGroupName,
        setSelectedGroupKey,
        setSelectedSource,
        targetUserId
    });
    const bulkActions = useFavoritesBulkActions({
        currentEndpoint,
        kind,
        localGroups,
        remoteFavoritesByObjectId,
        remoteGroups,
        selectedContentItems,
        selectedGroupKey,
        selectedSource,
        setSelectedKeys
    });
    // 多选模式的批量移动 / 删除：复用单条操作的底层调用，逐条执行并汇总结果。
    const bulkItemActions = useFavoritesBulkItemActions({
        kind,
        localGroups,
        remoteGroups,
        removeLocalFavorite: collectionActions.handleRemoveLocalFavorite,
        removeRemoteFavorite: collectionActions.handleRemoveRemoteFavorite,
        selectedContentItems,
        setSelectedKeys
    });

    function importFavorites() {
        navigate(`/favorites/import/${kind}`);
    }

    return {
        ...bulkActions,
        ...bulkItemActions,
        ...collectionActions,
        ...itemActions,
        importFavorites,
        refreshing,
        removingFavoriteKey
    };
}
