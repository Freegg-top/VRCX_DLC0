import { useEffect, useMemo, useRef, useState } from 'react';

import {
    commands,
    type RoomMutualCountsEntry
} from '@/platform/tauri/bindings';
import { usePreferencesStore } from '@/state/preferencesStore';

import type { PlayerListRow } from './playerListTypes';

/**
 * 房内玩家共同好友/共同群组角标数据。
 *
 * 迁移自 VRCX_DLC fork 的 mutualCoordinator 语义（限速/TTL/失败不缓存由 Rust 侧承载）：
 * - 后端 15min TTL + 5 req/s 限速 + 瞬态失败不缓存，前端只负责按房间成员触发批量查询
 * - 好友与自己不查询（原版只对非好友玩家显示角标）
 * - 房间成员变化即重新查询；已缓存的用户由后端 TTL 直接命中，不产生远端请求
 * - 瞬态失败（null 计数）保留上一轮已解析的角标，并只做一次 60s 退避重试，
 *   避免角标忽有忽无带动图标列排序权重抖动（进房后行跳序）
 */
const ROOM_MUTUAL_BADGES_MAX_IDS = 128;
const NULL_COUNTS_RETRY_DELAY_MS = 60_000;

export type RoomMutualBadge = {
    friends: number;
    groups: number;
    optedOut: boolean;
};

function toBadgeMap(
    entries: RoomMutualCountsEntry[],
    previous: Map<string, RoomMutualBadge> | null
): { map: Map<string, RoomMutualBadge>; hasNullCounts: boolean } {
    const map = new Map<string, RoomMutualBadge>();
    let hasNullCounts = false;
    for (const entry of entries) {
        // 瞬态失败（null）不写新值：保留上一轮已解析的角标，权重不回落；
        // 从未解析过的行不写 map（不显示角标），由单次退避重试补齐。
        if (entry.friends === null || entry.friends === undefined) {
            hasNullCounts = true;
            const known = previous?.get(entry.userId);
            if (known) {
                map.set(entry.userId, known);
            }
            continue;
        }
        map.set(entry.userId, {
            friends: entry.friends,
            groups: entry.groups ?? 0,
            optedOut: entry.optedOut
        });
    }
    return { map, hasNullCounts };
}

/**
 * 查询当前房内非好友玩家的共同好友/共同群组计数。
 * 关闭开关（showMutualFriendsBadge=false）时完全不发请求、不返回数据。
 */
export function useRoomMutualBadges(
    location: string,
    rows: readonly PlayerListRow[]
) {
    const showMutualFriendsBadge = usePreferencesStore(
        (state) => state.showMutualFriendsBadge
    );
    const [badgesById, setBadgesById] = useState<Map<
        string,
        RoomMutualBadge
    > | null>(null);
    const inFlightRef = useRef(false);
    const badgesRef = useRef<Map<string, RoomMutualBadge> | null>(null);
    // 已做过退避重试的查询键：同一批成员只重试一次，不循环。
    const retriedKeyRef = useRef<string | null>(null);

    // 待查询的房内非好友玩家（去重、去自己/好友），顺序稳定以构成缓存键
    const targetIds = useMemo(() => {
        const seen = new Set<string>();
        const ids: string[] = [];
        for (const row of rows) {
            if (!row.userId || row.isCurrentUser || row.isFriend) {
                continue;
            }
            if (seen.has(row.userId)) {
                continue;
            }
            seen.add(row.userId);
            ids.push(row.userId);
        }
        return ids.slice(0, ROOM_MUTUAL_BADGES_MAX_IDS);
    }, [rows]);
    const targetIdsKey = targetIds.join('\n');

    // 房间/成员变化（或 15min TTL 到期后页面重新挂载）触发一次批量查询；
    // 后端命中缓存的用户不会发远端请求，因此重复查询是廉价的
    useEffect(() => {
        if (!showMutualFriendsBadge || !location || !targetIdsKey) {
            return;
        }
        let cancelled = false;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        const request = async () => {
            if (inFlightRef.current) {
                return;
            }
            inFlightRef.current = true;
            try {
                const entries = await commands.appRoomMutualCountsGet({
                    userIds: targetIdsKey.split('\n')
                });
                if (cancelled) {
                    return;
                }
                const { map, hasNullCounts } = toBadgeMap(
                    entries,
                    badgesRef.current
                );
                badgesRef.current = map;
                setBadgesById(map);
                // null 计数只做一次 60s 退避重试：补齐后不再循环请求。
                if (hasNullCounts && retriedKeyRef.current !== targetIdsKey) {
                    retriedKeyRef.current = targetIdsKey;
                    retryTimer = setTimeout(() => {
                        retryTimer = null;
                        if (!cancelled) {
                            void request();
                        }
                    }, NULL_COUNTS_RETRY_DELAY_MS);
                }
            } catch {
                // 瞬态失败：保持现有角标数据不动，房间成员下一次变化时重试
            } finally {
                inFlightRef.current = false;
            }
        };
        void request();
        return () => {
            cancelled = true;
            if (retryTimer) {
                clearTimeout(retryTimer);
            }
        };
    }, [location, showMutualFriendsBadge, targetIdsKey]);

    return useMemo(
        () => (showMutualFriendsBadge ? badgesById : null),
        [badgesById, showMutualFriendsBadge]
    );
}
