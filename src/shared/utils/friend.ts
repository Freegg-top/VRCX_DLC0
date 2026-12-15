import { presenceOf } from '@/domain/friends/presence';

import {
    compareByLastActive,
    compareByLastSeen,
    compareByLocation,
    compareByLocationAtValues,
    compareByPrivate,
    compareByStatus,
    type ComparableRecord
} from './compare';
import { sortStatus, userStatusFromValue } from './friendStatus';

type FriendSortMethod =
    | 'Sort Alphabetically'
    | 'Sort Private to Bottom'
    | 'Sort by Status'
    | 'Sort by Last Active'
    | 'Sort by Last Seen'
    | 'Sort by Time in Instance'
    | 'Sort by Location'
    | 'None';

type FriendSortItem = ComparableRecord;
type FriendComparator = (a: FriendSortItem, b: FriendSortItem) => number;
type FriendSortContext = {
    staySinceMs?: (friendId: string) => number | null | undefined;
    lastSeen?: (friendId: string) => string | undefined;
};

/** 老版 `friendSortMethods` 清单（friend.js:11-20）里我们认得的方法名。 */
const FRIEND_SORT_METHODS: readonly FriendSortMethod[] = [
    'Sort Alphabetically',
    'Sort Private to Bottom',
    'Sort by Status',
    'Sort by Last Active',
    'Sort by Last Seen',
    'Sort by Time in Instance',
    'Sort by Location',
    'None'
];

/** 认不出的值（老版没有的方法名 / 脏数据）一律归一成「这一档不排序」。 */
function toFriendSortMethod(value: unknown): FriendSortMethod | '' {
    return typeof value === 'string' &&
        (FRIEND_SORT_METHODS as readonly string[]).includes(value)
        ? (value as FriendSortMethod)
        : '';
}

/**
 * 行上的「位置起点」时间戳（老版 `$location_at` 的等价物）。
 *
 * 老版把 `$location_at` 直接写在好友 ref 上并随缓存落库，所以离线行也有值；
 * 我们的等价数据只有三处，按可信度依次取：
 * 1. 排序上下文给的 `staySinceMs`（在场时长表：进入当前位置的起点）；
 * 2. 行上的 `$location_at`（老版字段，实例名册行会带）；
 * 3. `presence.onlineSinceMs`（上线起点）—— 老版在上线那一刻把 `$location_at`
 *    和 `$online_for` 写成同一个 `now()`（friendPresenceCoordinator.js:82-83），
 *    好友换位置之前两者相等。
 * 都没有 → `undefined`，比较时视为相等。
 */
function locationAtMs(
    item: FriendSortItem,
    stayStartMs: number | undefined
): number | undefined {
    if (typeof stayStartMs === 'number' && Number.isFinite(stayStartMs)) {
        return stayStartMs;
    }
    const rowLocationAt = item.$location_at;
    if (typeof rowLocationAt === 'number' && Number.isFinite(rowLocationAt)) {
        return rowLocationAt;
    }
    const presence = presenceOf(item);
    const onlineSinceMs =
        presence?.kind === 'online' || presence?.kind === 'pendingOffline'
            ? presence.onlineSinceMs
            : null;
    return typeof onlineSinceMs === 'number' && Number.isFinite(onlineSinceMs)
        ? onlineSinceMs
        : undefined;
}

function getFriendsSortFunction(
    sortMethods: FriendSortMethod[],
    { staySinceMs, lastSeen }: FriendSortContext = {}
): FriendComparator {
    const friendId = (item: FriendSortItem) => String(item.id ?? '');
    const friendName = (item: FriendSortItem) =>
        // 老版按 `ctx.name`（= displayName）排字母序；`name` 是位置行上的世界 /
        // 分组名，不能压在 displayName 前面（取值顺序与 userIdentityService 一致）。
        String(item.displayName || item.username || item.name || item.id || '');
    const stayStart = (item: FriendSortItem) =>
        staySinceMs?.(friendId(item)) ?? undefined;
    const sorts: FriendComparator[] = [];
    for (const sortMethod of sortMethods) {
        switch (sortMethod) {
            case 'Sort Alphabetically':
                sorts.push((a, b) =>
                    friendName(a).localeCompare(friendName(b))
                );
                break;
            case 'Sort Private to Bottom':
                sorts.push(compareByPrivate);
                break;
            case 'Sort by Status':
                sorts.push(compareByStatus);
                break;
            case 'Sort by Last Active':
                sorts.push(compareByLastActive);
                break;
            case 'Sort by Last Seen':
                sorts.push((a, b) =>
                    compareByLastSeen(
                        lastSeen?.(friendId(a)),
                        lastSeen?.(friendId(b))
                    )
                );
                break;
            case 'Sort by Time in Instance':
                sorts.push((a: FriendSortItem, b: FriendSortItem) => {
                    // 老版 compareByTimeInInstance（compare.js:232-246）：
                    // pendingOffline 沉底，其余一律按 `$location_at` 降序（新的在前），
                    // 不要求双方在线，也没有 traveling 单独沉底的规则。
                    const aPending = presenceOf(a)?.kind === 'pendingOffline';
                    const bPending = presenceOf(b)?.kind === 'pendingOffline';
                    if (aPending !== bPending) {
                        return aPending ? 1 : -1;
                    }
                    return compareByLocationAtValues(
                        locationAtMs(a, stayStart(a)),
                        locationAtMs(b, stayStart(b))
                    );
                });
                break;
            case 'Sort by Location':
                sorts.push(compareByLocation);
                break;
            case 'None':
                sorts.push(() => 0);
                break;
        }
    }

    return (a: FriendSortItem, b: FriendSortItem) => {
        let res = 0;
        for (const sort of sorts) {
            res = sort(a, b);
            if (res !== 0) {
                return res;
            }
        }
        return res;
    };
}

function activeStatusRank(item: FriendSortItem) {
    const status = userStatusFromValue(item.status);
    return status === 'join me' || status === 'ask me' || status === 'busy'
        ? status
        : 'active';
}

function compareByActiveStatus(a: FriendSortItem, b: FriendSortItem) {
    return sortStatus(activeStatusRank(a), activeStatusRank(b));
}

export {
    compareByActiveStatus,
    getFriendsSortFunction,
    sortStatus,
    toFriendSortMethod
};
export type { FriendSortContext, FriendSortItem, FriendSortMethod };
