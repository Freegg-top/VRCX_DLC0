import { useEffect, useMemo, useState } from 'react';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { commands } from '@/platform/tauri/bindings';
import { getResolvedThemeMode } from '@/services/themeService';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useOwnerDataScope } from '@/state/ownerDataScope';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useShellStore } from '@/state/shellStore';

const NO_FAVORITE_IDS: string[] = [];

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 按日活动图表的运行时上下文（好友 / 收藏高亮 + 主题）。
 *
 * 高亮名单按当前 owner scope 派生：
 * - 好友：走合并名册选择器 —— 聚合态是各账号好友合并去重，聚焦态是聚焦账号名册，
 *   单账号 / 总开关关时原样返回活跃账号名册（零回归）。
 * - 收藏：多账号下 store 里只有活跃账号那份，聚焦到别的账号时不能拿它高亮；
 *   scope 非空时改查 `appFavoriteList('friend', ownerUserIds)`（各账号本地收藏合并）。
 */
export function useInstanceActivityRuntime(userIdOverride = '') {
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const activeRosterUserId = useFriendRosterStore(
        (state) => state.currentUserId
    );
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const roster = useMergedFriendRoster({
        activeUserId: activeRosterUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });
    const favoriteFriendIds = useFavoriteStore(
        (state) => state.favoriteFriendIds
    );
    const localFriendFavoritesList = useFavoriteStore(
        (state) => state.localFriendFavoritesList
    );
    const ownerScope = useOwnerDataScope();
    const [scopedFavoriteIds, setScopedFavoriteIds] =
        useState<string[]>(NO_FAVORITE_IDS);

    useEffect(() => {
        if (!ownerScope) {
            // 单账号：store 里的收藏就是当前账号的，不需要额外查询。
            setScopedFavoriteIds(NO_FAVORITE_IDS);
            return undefined;
        }
        let active = true;
        commands
            .appFavoriteList('friend', ownerScope)
            .then((rows) => {
                if (!active) {
                    return;
                }
                setScopedFavoriteIds(
                    rows.map((row) => normalizeId(row?.userId)).filter(Boolean)
                );
            })
            .catch(() => {
                if (active) {
                    setScopedFavoriteIds(NO_FAVORITE_IDS);
                }
            });
        return () => {
            active = false;
        };
    }, [ownerScope]);

    const friendIdSet = useMemo(
        () => new Set(Object.keys(roster.friendsById)),
        [roster.friendsById]
    );
    const favoriteIdSet = useMemo(() => {
        const ids = new Set<string>(scopedFavoriteIds);
        // 活跃账号的收藏（远程 + 本地）只在它属于当前 scope 时参与高亮。
        if (!ownerScope || ownerScope.includes(normalizeId(authUserId))) {
            for (const id of favoriteFriendIds ?? []) {
                const normalized = normalizeId(id);
                if (normalized) {
                    ids.add(normalized);
                }
            }
            for (const id of localFriendFavoritesList ?? []) {
                const normalized = normalizeId(id);
                if (normalized) {
                    ids.add(normalized);
                }
            }
        }
        return ids;
    }, [
        authUserId,
        favoriteFriendIds,
        localFriendFavoritesList,
        ownerScope,
        scopedFavoriteIds
    ]);

    const shellThemeMode = useShellStore((state) => state.themeMode);
    const hour12 = usePreferencesStore((state) => state.dtHour12);
    const resolvedTheme = getResolvedThemeMode(shellThemeMode);

    return {
        currentEndpoint,
        currentUserId: userIdOverride || authUserId,
        favoriteIdSet,
        friendIdSet,
        hour12,
        resolvedTheme
    };
}
