import type {
    FavoriteGroupMap,
    LocalFavoriteGroup
} from '@/domain/favorites/types';
import { commands } from '@/platform/tauri/bindings';
import { callWithOptionalOwnerScope } from '@/shared/accounts/ownerDataScope';
import { getOwnerDataScope } from '@/state/ownerDataScope';

export interface LocalWorldFavoritesSnapshot {
    favoritesByGroup: FavoriteGroupMap;
    groups: LocalFavoriteGroup[];
}

export async function loadLocalWorldFavoritesSnapshot(): Promise<LocalWorldFavoritesSnapshot> {
    // 多账号（第二波）：聚焦 = 该账号的本地世界收藏、聚合 = 各账号合并。
    const snapshot = await callWithOptionalOwnerScope(
        commands.appFavoriteLocalSnapshot,
        getOwnerDataScope(),
        'world'
    );
    const favoritesByGroup: FavoriteGroupMap = {};
    for (const group of snapshot.groups) {
        favoritesByGroup[String(group.id)] = [];
    }
    for (const row of snapshot.favorites) {
        const worldId = (row.worldId ?? '').trim();
        const ids = favoritesByGroup[String(row.groupId)];
        if (worldId && ids && !ids.includes(worldId)) {
            ids.unshift(worldId);
        }
    }
    return {
        favoritesByGroup,
        groups: snapshot.groups
    };
}
