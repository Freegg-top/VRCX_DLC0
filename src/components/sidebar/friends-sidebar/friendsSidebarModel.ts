import type { SidebarFriendRecord } from '@/components/friends/friendStatusModel';
import { presenceOf, presenceSection } from '@/domain/friends/presence';
import {
    buildSameInstanceFriendGroups,
    type SameInstanceLastLocation
} from '@/domain/friends/sameInstanceFriends';
import { toSearchKey } from '@/services/confusables';
import { compareByLastActive } from '@/shared/utils/compare';
import {
    compareByActiveStatus,
    getFriendsSortFunction,
    type FriendSortMethod,
    type FriendSortContext
} from '@/shared/utils/friend';
import { getTrustColor, type TrustColorMap } from '@/shared/utils/trustColors';
import { computeTrustLevel } from '@/shared/utils/userTransforms';
import type { FriendLocationTimeEntry } from '@/state/friendLocationTimeStore';

export type SidebarPreferences = {
    isHideFriendsInSameInstance?: boolean;
    isSameInstanceAboveFavorites?: boolean;
    isSidebarDivideByFriendGroup?: boolean;
    sidebarFavoriteGroupOrder?: string[];
    sidebarFavoriteGroups?: string[];
    sidebarGroupByInstance?: boolean;
    sidebarCompactRows?: boolean;
    sidebarSortMethod1?: FriendSortMethod | '';
    sidebarSortMethod2?: FriendSortMethod | '';
    sidebarSortMethod3?: FriendSortMethod | '';
};

export type SameInstanceGroup = {
    location: string;
    rows: SidebarFriendRecord[];
    isCurrentInstance: boolean;
};

function isFriendSortMethod(
    value: FriendSortMethod | '' | undefined
): value is FriendSortMethod {
    return Boolean(value);
}

function resolveSortMethods(prefs: SidebarPreferences): FriendSortMethod[] {
    return [
        prefs.sidebarSortMethod1,
        prefs.sidebarSortMethod2,
        prefs.sidebarSortMethod3
    ].filter(isFriendSortMethod);
}

type SidebarSortComparator = (
    a: SidebarFriendRecord,
    b: SidebarFriendRecord
) => number;

type ActivityValue = string | number | undefined;

function activityValue(
    record: SidebarFriendRecord,
    field: string
): ActivityValue {
    const value = (record as Record<string, unknown>)[field];
    return typeof value === 'string' || typeof value === 'number'
        ? value
        : undefined;
}

/**
 * 旧版 `compareByActivityField` 的原样移植：时间降序（最近在前）；空串表示
 * 「在当前状态里待得最久」；字段缺失（undefined）时任何比较都不成立 → 0。
 */
function compareActivityField(
    a: SidebarFriendRecord,
    b: SidebarFriendRecord,
    field: string
): number {
    const aValue = activityValue(a, field);
    const bValue = activityValue(b, field);
    const comparable = aValue !== undefined && bValue !== undefined;
    if ((comparable && aValue < bValue) || (aValue !== '' && bValue === '')) {
        return 1;
    }
    if ((comparable && aValue > bValue) || (aValue === '' && bValue !== '')) {
        return -1;
    }
    return 0;
}

function isOnlineRow(record: SidebarFriendRecord): boolean {
    const presence = presenceOf(record);
    return presence ? presenceSection(presence) === 'online' : false;
}

function onlineSinceMs(record: SidebarFriendRecord): number | null {
    const presence = presenceOf(record);
    if (presence?.kind !== 'online' && presence?.kind !== 'pendingOffline') {
        return null;
    }
    return presence.onlineSinceMs ?? null;
}

/**
 * 「最后活跃」——旧版 `compareByLastActive` 的真实行为。
 *
 * 旧版两边都在线且 `$online_for` 相同时（冷启动时全员同一个值）会落到
 * `last_login`；共享实现把「未知在线起点」折叠成 0，`aSince && bSince` 判假后
 * 永远走不到这个兜底 —— 在线行上「最后活跃」因此恒等于 0，排序方式选了也等于
 * 没选（基线名册刷新的在场视图 `onlineSinceMs` 一直是 null）。
 */
function compareBySidebarLastActive(
    a: SidebarFriendRecord,
    b: SidebarFriendRecord
): number {
    if (!isOnlineRow(a) || !isOnlineRow(b)) {
        // 非在线对：沿用共享实现（比 `last_activity`）。
        return compareByLastActive(a, b);
    }
    const aSince = onlineSinceMs(a);
    const bSince = onlineSinceMs(b);
    if (aSince !== null && bSince !== null) {
        return aSince === bSince
            ? compareActivityField(a, b, 'last_login')
            : aSince < bSince
              ? 1
              : -1;
    }
    if (aSince !== bSince) {
        // 一边有在线起点、一边未知：有起点的一侧在前（与共享实现一致）。
        return aSince !== null ? -1 : 1;
    }
    // 两边都未知：旧版「全员同一个 $online_for」的情形 → 比 last_login。
    return compareActivityField(a, b, 'last_login');
}

function buildSortChain(
    methods: FriendSortMethod[],
    sortContext: FriendSortContext | undefined,
    tiebreakers: SidebarSortComparator[] = []
): SidebarSortComparator {
    const sorts: SidebarSortComparator[] = [];
    let sharedMethods: FriendSortMethod[] = [];
    const flushSharedMethods = () => {
        if (sharedMethods.length) {
            sorts.push(getFriendsSortFunction(sharedMethods, sortContext));
            sharedMethods = [];
        }
    };
    for (const method of methods) {
        if (method === 'Sort by Last Active') {
            flushSharedMethods();
            sorts.push(compareBySidebarLastActive);
            continue;
        }
        sharedMethods.push(method);
    }
    flushSharedMethods();
    sorts.push(...tiebreakers);
    // 旧版 getFriendsSortFunction 永远在链尾追加 compareByName：所有排序方式都分
    // 不出先后时按显示名定序，而不是静默退回名册原始顺序（换排序方式看着没变）。
    sorts.push(getFriendsSortFunction(['Sort Alphabetically'], sortContext));
    return (a, b) => {
        for (const sort of sorts) {
            const result = sort(a, b);
            if (result !== 0) {
                return result;
            }
        }
        return 0;
    };
}

export function normalizeSidebarFilterQuery(query: string | null | undefined) {
    return toSearchKey(String(query || '').trim());
}

export function friendMatchesSidebarFilterQuery(
    friend: SidebarFriendRecord | null | undefined,
    query: string
) {
    if (!query) {
        return true;
    }
    return [friend?.displayName, friend?.name, friend?.username].some(
        (value) =>
            typeof value === 'string' && toSearchKey(value).includes(query)
    );
}

export function resolveTrustNameColour(
    friend: SidebarFriendRecord | null | undefined,
    trustColor: TrustColorMap
) {
    if (!friend?.$trustClass && Array.isArray(friend?.tags)) {
        const trust = computeTrustLevel(
            friend.tags,
            typeof friend.developerType === 'string' ? friend.developerType : ''
        );
        return getTrustColor(
            {
                ...friend,
                $trustClass: trust.trustClass,
                $isModerator: trust.isModerator,
                $isTroll: trust.isTroll,
                $isProbableTroll: trust.isProbableTroll
            },
            trustColor
        );
    }
    return getTrustColor(friend, trustColor);
}

export function sortRows<TRow extends SidebarFriendRecord>(
    rows: readonly TRow[],
    prefs: SidebarPreferences,
    sortContext?: FriendSortContext
): readonly TRow[] {
    return [...rows].sort(
        buildSortChain(resolveSortMethods(prefs), sortContext)
    );
}

export function sortActiveRows<TRow extends SidebarFriendRecord>(
    rows: readonly TRow[],
    prefs: SidebarPreferences,
    sortContext?: FriendSortContext
): TRow[] {
    // 活跃区：用户选的排序方式优先；状态档位（join me / ask me / busy）退成同分
    // 兜底 —— 旧版该区直接沿用整体排序，没有额外重排，状态档位压过用户选择会让
    // 「换排序方式」在这一区完全看不出变化。
    return [...rows].sort(
        buildSortChain(resolveSortMethods(prefs), sortContext, [
            compareByActiveStatus
        ])
    );
}

export function buildSameInstanceGroups(
    rows: readonly SidebarFriendRecord[],
    prefs: SidebarPreferences,
    lastLocation: SameInstanceLastLocation | null | undefined,
    locationTimes?: Readonly<Record<string, FriendLocationTimeEntry>>,
    sortContext?: FriendSortContext
) {
    const groups = buildSameInstanceFriendGroups(
        sortRows(rows, prefs, sortContext),
        lastLocation,
        {
            includeCurrentUser: true,
            locationTimes
        }
    ).map(({ location, friends, isCurrentInstance }): SameInstanceGroup => ({
        location,
        rows: friends,
        isCurrentInstance
    }));
    // 「我所在的房间」这一组稳定置顶；其余组保持领域函数的人数降序。
    return groups.sort(
        (left, right) =>
            Number(right.isCurrentInstance) - Number(left.isCurrentInstance)
    );
}
