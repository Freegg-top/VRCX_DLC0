import { presencePlace } from '@/domain/friends/presence';
import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';

import type { FriendWorldRow, FriendWorldsSort } from '../../bindings';

/**
 * 好友的世界（移动端）的纯逻辑：行重排、当前世界、好友选项。
 *
 * 口径逐条照桌面 `features/friend-worlds/friendWorldsModel.ts`：
 * - 当前所在世界始终置顶（原版 `isCurrent` 优先级最高）；
 * - `time` 排序：总时长 → 次数 → worldId；`count` 排序：次数 → 总时长 → worldId；
 * - 世界名回退到 worldId（后端没给名字时不留空）；
 * - 好友选项按展示名排序。
 */

/** 可见行：好友世界统计 + 当前世界标注。 */
export type MobileFriendWorldsRow = FriendWorldRow & {
    /** 该世界是否是该好友当前所在世界（实时 roster）。 */
    isCurrent: boolean;
};

/** 好友下拉选项。 */
export type MobileFriendWorldsOption = {
    userId: string;
    label: string;
    iconUrl: string;
};

/** 将原始行按「当前世界置顶 + 排序键」重排，并附世界名回退。 */
export function buildMobileFriendWorldsRows(
    worlds: readonly FriendWorldRow[],
    currentWorldId: string,
    sort: FriendWorldsSort
): MobileFriendWorldsRow[] {
    const rows: MobileFriendWorldsRow[] = worlds.map((row) => ({
        ...row,
        worldName: row.worldName || row.worldId,
        isCurrent:
            Boolean(currentWorldId) &&
            row.worldId === currentWorldId &&
            row.worldId !== ''
    }));
    rows.sort((a, b) => {
        if (a.isCurrent !== b.isCurrent) {
            return a.isCurrent ? -1 : 1;
        }
        if (sort === 'count') {
            return (
                b.visitCount - a.visitCount ||
                b.totalTimeMs - a.totalTimeMs ||
                a.worldId.localeCompare(b.worldId)
            );
        }
        return (
            b.totalTimeMs - a.totalTimeMs ||
            b.visitCount - a.visitCount ||
            a.worldId.localeCompare(b.worldId)
        );
    });
    return rows;
}

/** 好友当前所在世界的 worldId（traveling / private / offline 返回空）。 */
export function mobileFriendCurrentWorldId(
    friend: FriendRecord | null | undefined
): string {
    const place = friend ? presencePlace(friend.$presence) : null;
    const location = place?.location ?? null;
    if (!location || !location.isRealInstance) {
        return '';
    }
    return location.worldId || '';
}

/** 按展示名构建好友选项（与桌面 `buildFriendOptions` 一致）。 */
export function buildMobileFriendWorldsOptions(
    friendsById: FriendRosterById
): MobileFriendWorldsOption[] {
    return Object.values(friendsById)
        .filter((friend) => friend?.id && friend.displayName)
        .map((friend) => ({
            userId: friend.id,
            label: friend.displayName,
            iconUrl: String(friend.iconUrl ?? '')
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
}

/** 校验排序值（界面回传防呆）。 */
export function normalizeMobileFriendWorldsSort(
    value: unknown
): FriendWorldsSort {
    return value === 'count' ? 'count' : 'time';
}

/** 需要补世界名 / 缩略图的 worldId（只取当前渲染窗口，桌面同口径）。 */
export function mobileFriendWorldsSummaryIds(
    rows: readonly MobileFriendWorldsRow[],
    visibleCount: number
): string[] {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const row of rows.slice(0, Math.max(0, visibleCount))) {
        if (!row.worldId || seen.has(row.worldId)) {
            continue;
        }
        seen.add(row.worldId);
        ids.push(row.worldId);
    }
    return ids;
}
