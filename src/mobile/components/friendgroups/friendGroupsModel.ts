import { isRecord } from '@/shared/utils/record';

import type { FriendGroupSnapshotOutput } from '../../bindings';

/**
 * 「好友分组」纯函数层：快照 → 群组列表、排序、搜索、分页切片。
 *
 * 与桌面 `src/features/friend-groups/friendGroupsModel.ts` 同一口径（桌面特性
 * 模块不得被移动端 import，这里按同一语义重写移动端需要的部分）：
 *
 * - 只统计**当前视角账号名册里还在的好友**（快照里有、但已不是好友的用户跳过）；
 * - 一位好友的最新群组并入列表时先摘后加（退群能正确反映，摘空的群组直接移除）；
 * - 排序：好友数倒序（默认）/ 群组总成员数倒序，成员数是后台 1 群/秒补拉的；
 * - 展开后的成员分页固定 50（避免大群一次铺开上千行 DOM）。
 */

/** 群组里的一位好友成员。 */
export type FriendGroupMember = {
    userId: string;
    displayName: string;
};

/** 一个群组 + 加入该群组的好友。 */
export type FriendGroupEntry = {
    id: string;
    name: string;
    friends: FriendGroupMember[];
};

/** 排序口径：好友数 / 群组总成员数。 */
export type FriendGroupsSort = 'friends' | 'members';

/** 展开后的成员分页大小。 */
export const MEMBER_PAGE_SIZE = 50;

/** 快照里的一个群组：id 必填，name 允许为空（读侧用 id 兜底显示）。 */
export type FriendGroupRef = {
    id: string;
    name: string;
};

/** 某位好友的群组快照（一位好友一行）。 */
export type FriendGroupSnapshotRow = {
    userId: string;
    groups: FriendGroupRef[];
    /** 后端写入的 ISO-8601 时间戳。 */
    updatedAt: string;
};

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** 群组显示名：快照里没存名字时用 id 兜底（成员数补拉会带回真实名字）。 */
export function resolveGroupName(entry: FriendGroupEntry): string {
    return entry.name || entry.id;
}

/**
 * 兼容两种落库形态：对象数组 `[{id, name}]`，以及只有 id 的字符串数组。
 * 按 id 去重、去空白。
 */
export function normalizeFriendGroupRefs(value: unknown): FriendGroupRef[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const seen = new Set<string>();
    const groups: FriendGroupRef[] = [];
    for (const entry of value) {
        let ref: FriendGroupRef | null = null;
        if (typeof entry === 'string') {
            const id = entry.trim();
            ref = id ? { id, name: '' } : null;
        } else if (isRecord(entry)) {
            const id = text(entry.id) || text(entry.groupId);
            ref = id ? { id, name: text(entry.name) } : null;
        }
        if (!ref || seen.has(ref.id)) {
            continue;
        }
        seen.add(ref.id);
        groups.push(ref);
    }
    return groups;
}

/** 后端快照行 → 移动端快照行（没有 userId 的行丢弃）。 */
export function normalizeFriendGroupSnapshotRows(
    rows: readonly FriendGroupSnapshotOutput[] | null | undefined
): FriendGroupSnapshotRow[] {
    const next: FriendGroupSnapshotRow[] = [];
    for (const row of rows ?? []) {
        const userId = text(row?.userId);
        if (!userId) {
            continue;
        }
        next.push({
            userId,
            groups: normalizeFriendGroupRefs(row?.groups),
            updatedAt: text(row?.updatedAt)
        });
    }
    return next;
}

/**
 * 从快照重建 groupId → {name, friends[]}。
 *
 * 只统计当前好友名册里还在的好友（旧版 `loadFriendGroups` 的口径）。
 */
export function buildFriendGroups({
    snapshots,
    friendNames
}: {
    snapshots: readonly FriendGroupSnapshotRow[];
    friendNames: ReadonlyMap<string, string>;
}): Map<string, FriendGroupEntry> {
    const groupsById = new Map<string, FriendGroupEntry>();

    for (const snapshot of snapshots) {
        const userId = text(snapshot.userId);
        const displayName = userId ? friendNames.get(userId) : '';
        if (!userId || !displayName) {
            continue;
        }
        for (const group of snapshot.groups) {
            const groupId = text(group.id);
            if (!groupId) {
                continue;
            }
            let entry = groupsById.get(groupId);
            if (!entry) {
                entry = {
                    id: groupId,
                    // 名字留空，后续快照补上；显示时由 resolveGroupName 兜底成 id。
                    name: text(group.name),
                    friends: []
                };
                groupsById.set(groupId, entry);
            } else if (!entry.name && group.name) {
                entry.name = text(group.name);
            }
            if (entry.friends.some((friend) => friend.userId === userId)) {
                continue;
            }
            entry.friends.push({ userId, displayName });
        }
    }

    return groupsById;
}

/**
 * 把一位好友的最新群组并入现有列表（后台逐个补拉时增量刷新界面）。
 *
 * 先把该好友从所有群组里摘掉再加回去，这样「退群」也能正确反映；
 * 摘空了的群组直接移除，避免留下没有好友的幽灵行。
 */
export function applyFriendSnapshot(
    groupsById: Map<string, FriendGroupEntry>,
    {
        userId,
        displayName,
        groups
    }: {
        userId: string;
        displayName: string;
        groups: readonly FriendGroupRef[];
    }
): void {
    const friendId = text(userId);
    if (!friendId) {
        return;
    }

    // 边遍历边删当前条目是安全的：Map 迭代器不会重复访问已删除的键。
    for (const [groupId, entry] of groupsById) {
        const next = entry.friends.filter(
            (friend) => friend.userId !== friendId
        );
        if (next.length === entry.friends.length) {
            continue;
        }
        if (next.length) {
            entry.friends = next;
            continue;
        }
        groupsById.delete(groupId);
    }

    for (const group of groups) {
        const groupId = text(group.id);
        if (!groupId) {
            continue;
        }
        let entry = groupsById.get(groupId);
        if (!entry) {
            entry = { id: groupId, name: text(group.name), friends: [] };
            groupsById.set(groupId, entry);
        } else if (!entry.name && group.name) {
            entry.name = text(group.name);
        }
        entry.friends.push({ userId: friendId, displayName });
    }
}

/** 按名字模糊搜索（空查询返回全部）。 */
export function filterFriendGroups(
    entries: readonly FriendGroupEntry[],
    query: string
): FriendGroupEntry[] {
    const needle = query.trim().toLowerCase();
    if (!needle) {
        return [...entries];
    }
    return entries.filter((entry) =>
        resolveGroupName(entry).toLowerCase().includes(needle)
    );
}

/**
 * 排序：好友数倒序（默认）/ 群组总成员数倒序。
 *
 * 成员数是后台 1 群/秒补拉的，排序会随补拉进度变化。
 */
export function sortFriendGroups(
    entries: readonly FriendGroupEntry[],
    sort: FriendGroupsSort,
    memberCounts: ReadonlyMap<string, number>
): FriendGroupEntry[] {
    return [...entries].sort((left, right) => {
        if (sort === 'members') {
            const memberDiff =
                (memberCounts.get(right.id) ?? 0) -
                (memberCounts.get(left.id) ?? 0);
            if (memberDiff !== 0) {
                return memberDiff;
            }
        }
        const friendDiff = right.friends.length - left.friends.length;
        if (friendDiff !== 0) {
            return friendDiff;
        }
        const nameDiff = resolveGroupName(left).localeCompare(
            resolveGroupName(right)
        );
        return nameDiff !== 0 ? nameDiff : left.id.localeCompare(right.id);
    });
}

export function totalPages(count: number, pageSize: number): number {
    return Math.max(1, Math.ceil(count / Math.max(1, pageSize)));
}

export function clampPage(page: number, pages: number): number {
    return Math.min(Math.max(1, page), Math.max(1, pages));
}

export function pageSlice<T>(
    items: readonly T[],
    page: number,
    pageSize: number
): T[] {
    const start = (Math.max(1, page) - 1) * pageSize;
    return items.slice(start, start + pageSize);
}

/** 展开群组的成员总页数。 */
export function memberTotalPages(entry: FriendGroupEntry): number {
    return totalPages(entry.friends.length, MEMBER_PAGE_SIZE);
}

/** 展开群组当前页的成员切片。 */
export function memberPageSlice(
    entry: FriendGroupEntry,
    page: number
): FriendGroupMember[] {
    return pageSlice(entry.friends, page, MEMBER_PAGE_SIZE);
}
