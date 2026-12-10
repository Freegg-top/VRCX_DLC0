import { presencePlace } from '@/domain/friends/presence';
import type { FriendRecord } from '@/domain/friends/types';
import type {
    FriendWorldRow,
    FriendWorldsSort
} from '@/platform/tauri/bindings';

/** 可见行类型：好友世界统计 + 当前世界标注。 */
export type FriendWorldsRow = FriendWorldRow & {
    /** 该世界是否是该好友当前所在世界（实时 roster）。
     *  当前世界置顶显示，与原版 FriendWorlds 的 isCurrent 口径一致。 */
    isCurrent: boolean;
};

/** 将原始行按「当前世界置顶 + 排序键」重排，并附世界名回退。 */
export function buildFriendWorldsRows(
    worlds: readonly FriendWorldRow[],
    currentWorldId: string,
    sort: FriendWorldsSort
): FriendWorldsRow[] {
    const rows: FriendWorldsRow[] = worlds.map((row) => ({
        ...row,
        worldName: row.worldName || row.worldId,
        isCurrent:
            Boolean(currentWorldId) &&
            row.worldId === currentWorldId &&
            row.worldId !== ''
    }));
    rows.sort((a, b) => {
        // 当前所在世界始终置顶（原版 isCurrent 优先级最高）。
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

/** 好友当前所在世界的 worldId（traveling/private/offline 返回空）。 */
export function friendCurrentWorldId(friend: FriendRecord | null): string {
    const place = friend ? presencePlace(friend.$presence) : null;
    const location = place?.location ?? null;
    if (!location || !location.isRealInstance) {
        return '';
    }
    return location.worldId || '';
}

/** 好友下拉选项。 */
export type FriendWorldsFriendOption = {
    userId: string;
    label: string;
    friend: FriendRecord;
};

/** 按展示名构建好友下拉选项（与原版 allFriends 排序一致）。 */
export function buildFriendOptions(
    friendsById: Record<string, FriendRecord>
): FriendWorldsFriendOption[] {
    return Object.values(friendsById)
        .filter((friend) => friend?.id && friend.displayName)
        .map((friend) => ({
            userId: friend.id,
            label: friend.displayName,
            friend
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
}

/** 校验排序值（localStorage 回读防呆）。 */
export function normalizeFriendWorldsSort(
    value: string | null | undefined
): FriendWorldsSort {
    return value === 'count' ? 'count' : 'time';
}
