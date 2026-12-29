import {
    presenceOf,
    presencePlace,
    presenceSection
} from '@/domain/friends/presence';

import { sortStatus } from './friendStatus';

type ComparableFieldValue = string | number | undefined;

type ComparableRecord = Record<string, unknown> & {
    $friendNumber?: number;
    created_at?: string;
    displayName?: string;
    id?: string;
    last_activity?: ComparableFieldValue;
    last_login?: ComparableFieldValue;
    memberCount?: number;
    name?: string | null;
    status?: string | null;
    updated_at?: string;
};
type Comparator = (a: ComparableRecord, b: ComparableRecord) => number;

// Mirrors JS `<` semantics for possibly-undefined operands: any comparison
// involving `undefined` is false, so it ranks the value as "not lower".
function isLessThan(a: ComparableFieldValue, b: ComparableFieldValue): boolean {
    if (a === undefined || b === undefined) {
        return false;
    }
    return a < b;
}

function isGreaterThan(
    a: ComparableFieldValue,
    b: ComparableFieldValue
): boolean {
    if (a === undefined || b === undefined) {
        return false;
    }
    return a > b;
}

function isOnlineRecord(record: ComparableRecord): boolean {
    const presence = presenceOf(record);
    return presence ? presenceSection(presence) === 'online' : false;
}

function recordPlace(record: ComparableRecord) {
    const presence = presenceOf(record);
    return presence ? presencePlace(presence)?.location : null;
}

function activityValue(
    record: ComparableRecord,
    field: string
): ComparableFieldValue {
    const value = record[field];
    return typeof value === 'string' || typeof value === 'number'
        ? value
        : undefined;
}

function compareByName(a: ComparableRecord, b: ComparableRecord): number {
    if (typeof a.name !== 'string' || typeof b.name !== 'string') {
        return 0;
    }
    return a.name.localeCompare(b.name);
}

function compareByDisplayName(
    a: ComparableRecord,
    b: ComparableRecord
): number {
    if (
        typeof a.displayName !== 'string' ||
        typeof b.displayName !== 'string'
    ) {
        return 0;
    }
    return a.displayName.localeCompare(b.displayName);
}

function compareByMemberCount(
    a: ComparableRecord,
    b: ComparableRecord
): number {
    if (
        typeof a.memberCount !== 'number' ||
        typeof b.memberCount !== 'number'
    ) {
        return 0;
    }
    return a.memberCount - b.memberCount;
}

function compareByPrivate(a: ComparableRecord, b: ComparableRecord): number {
    const aPrivate = recordPlace(a)?.isPrivate === true;
    const bPrivate = recordPlace(b)?.isPrivate === true;
    if (aPrivate === bPrivate) {
        return 0;
    }
    return aPrivate ? 1 : -1;
}

function compareByStatus(a: ComparableRecord, b: ComparableRecord): number {
    const aOffline = presenceOf(a)?.kind === 'offline';
    const bOffline = presenceOf(b)?.kind === 'offline';
    if (aOffline !== bOffline) {
        return aOffline ? 1 : -1;
    }
    if (aOffline || a.status === b.status) {
        return 0;
    }
    return sortStatus(a.status ?? '', b.status ?? '');
}

/** 在线起点；`null` = 未知（基线名册刷新的在场视图、聚合态合成行都是 null）。 */
function onlineSinceMs(record: ComparableRecord): number | null {
    const presence = presenceOf(record);
    const since =
        presence?.kind === 'online' || presence?.kind === 'pendingOffline'
            ? presence.onlineSinceMs
            : null;
    return since ?? null;
}

function lastActiveValue(record: ComparableRecord): ComparableFieldValue {
    const presence = presenceOf(record);
    return presence?.kind === 'offline' && presence.sinceMs !== null
        ? new Date(presence.sinceMs).toISOString()
        : activityValue(record, 'last_activity');
}

function compareByLastActive(a: ComparableRecord, b: ComparableRecord): number {
    if (isOnlineRecord(a) && isOnlineRecord(b)) {
        const aSince = onlineSinceMs(a);
        const bSince = onlineSinceMs(b);
        if (aSince !== null && bSince !== null) {
            return aSince === bSince
                ? compareActivityValues(
                      activityValue(a, 'last_login'),
                      activityValue(b, 'last_login')
                  )
                : compareActivityValues(aSince, bSince);
        }
        if (aSince !== bSince) {
            // 一边有在线起点、一边未知：有起点的一侧在前。
            return aSince !== null ? -1 : 1;
        }
        // 两边都未知 = 旧版「冷启动时全员同一个 $online_for」的情形 → 比 last_login。
        // （旧实现把未知折叠成 0，`aSince && bSince` 判假后永远走不到这个兜底，
        //   在线行上「最后活跃」因此恒等于 0 —— 选了排序方式也等于没选。）
        return compareActivityValues(
            activityValue(a, 'last_login'),
            activityValue(b, 'last_login')
        );
    }

    return compareActivityValues(lastActiveValue(a), lastActiveValue(b));
}

function compareByLastSeen(aLastSeen?: string, bLastSeen?: string): number {
    if (!aLastSeen || !bLastSeen) {
        return Number(!aLastSeen) - Number(!bLastSeen);
    }
    return compareActivityValues(aLastSeen, bLastSeen);
}

function compareActivityValues(
    aValue: ComparableFieldValue,
    bValue: ComparableFieldValue
): number {
    // When the field is just and empty string, it means they've been
    // in whatever active state for the longest
    if (isLessThan(aValue, bValue) || (aValue !== '' && bValue === '')) {
        return 1;
    }
    if (isGreaterThan(aValue, bValue) || (aValue === '' && bValue !== '')) {
        return -1;
    }
    return 0;
}

function compareByLocationAt(
    a: ComparableRecord,
    b: ComparableRecord,
    aStaySinceMs?: number,
    bStaySinceMs?: number
): number {
    const aTraveling = recordPlace(a)?.isTraveling === true;
    const bTraveling = recordPlace(b)?.isTraveling === true;
    if (aTraveling !== bTraveling) {
        return aTraveling ? 1 : -1;
    }
    if (aTraveling) {
        return 0;
    }
    if (isLessThan(aStaySinceMs, bStaySinceMs)) {
        return -1;
    }
    if (isGreaterThan(aStaySinceMs, bStaySinceMs)) {
        return 1;
    }
    return 0;
}

/**
 * 「位置起点」数值的比较：新的在前（降序）—— 老版
 * `compareByTimeInInstance` 的 `b.ref.$location_at - a.ref.$location_at`
 * （compare.js:245）。任一侧未知（undefined）时老版相减得 NaN，排序按 0
 * 处理，这里直接返回 0；两侧都已知时只返回 -1 / 0 / 1。
 */
function compareByLocationAtValues(
    aLocationAtMs?: number,
    bLocationAtMs?: number
): number {
    if (aLocationAtMs === undefined || bLocationAtMs === undefined) {
        return 0;
    }
    if (aLocationAtMs > bLocationAtMs) {
        return -1;
    }
    if (aLocationAtMs < bLocationAtMs) {
        return 1;
    }
    return 0;
}

function compareByLocation(a: ComparableRecord, b: ComparableRecord): number {
    if (!isOnlineRecord(a) || !isOnlineRecord(b)) {
        return 0;
    }

    return (recordPlace(a)?.tag ?? '').localeCompare(recordPlace(b)?.tag ?? '');
}

function compareByFriendOrder(
    a: ComparableRecord,
    b: ComparableRecord
): number {
    if (typeof a === 'undefined' || typeof b === 'undefined') {
        return 0;
    }
    return (b.$friendNumber ?? NaN) - (a.$friendNumber ?? NaN);
}

export {
    compareByName,
    compareByDisplayName,
    compareByMemberCount,
    compareByPrivate,
    compareByStatus,
    compareByLastActive,
    compareByLastSeen,
    compareByLocationAt,
    compareByLocationAtValues,
    compareByLocation,
    compareByFriendOrder
};
export type { ComparableRecord, Comparator };
