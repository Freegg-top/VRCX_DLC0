import type {
    SortingState,
    ColumnVisibilityState
} from '@tanstack/react-table';

import {
    getDataTableStorageKey,
    readPersistedTableState,
    writePersistedTableState
} from '@/components/data-table/dataTablePersistence';
import { isRecord } from '@/shared/utils/record';

export const PLAYER_LIST_STORAGE_KEY = getDataTableStorageKey('playerList');

export const PLAYER_LIST_COLUMN_IDS = [
    'avatar',
    'timer',
    'displayName',
    'mutualFriends',
    'rank',
    'groupRoles',
    'status',
    'icon',
    'platform',
    'language',
    'bioLink',
    'note'
];

const PLAYER_LIST_SORTABLE_COLUMN_IDS = [
    'mutualFriends',
    'groupRoles',
    'timer',
    'displayName',
    'rank',
    'platform',
    'icon'
];

export const PLAYER_LIST_MUTUAL_FRIENDS_COLUMN_ID = 'mutualFriends';
export const PLAYER_LIST_GROUP_ROLES_COLUMN_ID = 'groupRoles';
export const PLAYER_LIST_ICON_COLUMN_ID = 'icon';

// 迁移原版：列表默认按图标权重排序（共同好友数多→少，好友优先级更高）
export const DEFAULT_PLAYER_LIST_SORTING = [{ id: 'icon', desc: true }];

/**
 * 房内玩家列表的默认排序。
 *
 * 「实例用户按字母排序」（旧版 `VRCX_instanceUsersSortAlphabetical`）打开时，
 * 默认排序改为按显示名升序；关闭时沿用图标权重排序。用户手动改过排序后以持久化为准。
 */
export function defaultPlayerListSorting(alphabetical = false): SortingState {
    return alphabetical
        ? [{ id: 'displayName', desc: false }]
        : DEFAULT_PLAYER_LIST_SORTING;
}

/**
 * 共同好友/共同群组角标对图标列排序权重的贡献
 * （迁移自 VRCX_DLC fork 的 getInstanceIconWeight：共同好友数为主权重、共同群组数为次级）。
 *
 * 分档封顶保证好友档 (51-90) 全部高于群组档 (26-45)；好友行不参与共同好友计数。
 * 角标未就绪（null：开关关闭、请求未返回或瞬态失败）时不参与权重计算，取中性值 0，
 * 配合 useRoomMutualBadges 的「保留上一轮角标 + 单次退避重试」，避免进房后行反复跳序。
 */
export function playerListMutualBadgeWeight(row: {
    isFriend?: boolean;
    mutualBadges?: { friends: number; groups: number } | null;
}): number {
    if (row.isFriend || !row.mutualBadges) {
        return 0;
    }
    const mutualFriends = row.mutualBadges.friends ?? 0;
    const mutualGroups = row.mutualBadges.groups ?? 0;
    let value = 0;
    if (mutualFriends > 0) {
        value += 50 + Math.min(mutualFriends, 40);
    }
    if (mutualGroups > 0) {
        value += 25 + Math.min(mutualGroups, 20);
    }
    return value;
}

export function readPersistedPlayerListState() {
    return readPersistedTableState(PLAYER_LIST_STORAGE_KEY);
}

export function writePersistedPlayerListState(patch: Record<string, unknown>) {
    writePersistedTableState(PLAYER_LIST_STORAGE_KEY, patch);
}

export function sanitizePlayerListSorting(
    value: unknown,
    alphabetical = false
): SortingState {
    if (!Array.isArray(value)) {
        return defaultPlayerListSorting(alphabetical);
    }

    const filtered = value.filter(
        (entry): entry is SortingState[number] =>
            entry &&
            typeof entry.id === 'string' &&
            PLAYER_LIST_SORTABLE_COLUMN_IDS.includes(entry.id)
    );

    return filtered.length ? filtered : defaultPlayerListSorting(alphabetical);
}

export function sanitizePlayerListColumnVisibility(
    value: unknown
): ColumnVisibilityState {
    const visibility: ColumnVisibilityState = {
        [PLAYER_LIST_GROUP_ROLES_COLUMN_ID]: false
    };
    if (!isRecord(value)) {
        return visibility;
    }
    for (const columnId of PLAYER_LIST_COLUMN_IDS) {
        if (
            columnId !== PLAYER_LIST_MUTUAL_FRIENDS_COLUMN_ID &&
            typeof value[columnId] === 'boolean'
        ) {
            visibility[columnId] = value[columnId];
        }
    }
    return visibility;
}

export function sanitizePlayerListColumnOrder(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [...PLAYER_LIST_COLUMN_IDS];
    }

    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const columnId of value) {
        if (!PLAYER_LIST_COLUMN_IDS.includes(columnId) || seen.has(columnId)) {
            continue;
        }
        ordered.push(columnId);
        seen.add(columnId);
    }
    PLAYER_LIST_COLUMN_IDS.forEach((columnId, index) => {
        if (seen.has(columnId)) {
            return;
        }
        const previous = PLAYER_LIST_COLUMN_IDS.slice(0, index)
            .reverse()
            .find((candidate) => seen.has(candidate));
        ordered.splice(
            previous ? ordered.indexOf(previous) + 1 : 0,
            0,
            columnId
        );
        seen.add(columnId);
    });
    return ordered;
}
