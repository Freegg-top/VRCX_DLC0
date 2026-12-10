import type { FriendAvatarUsageRow } from '@/platform/tauri/bindings';

/**
 * 好友的模型页：聚合行 → 展示行的派生模型（纯函数，便于测试）。
 *
 * 迁移自 VRCX_DLC fork 的 FriendAvatars 页语义：
 * - 当前模型置顶（好友 currentAvatar 封面的 fileId 与聚合行的封面 fileId 匹配）
 * - 其余按最近使用时间倒序
 * - 公开/私模分类：穿着别人的模型（ownerId ≠ userId）必然公开；
 *   好友自己的模型默认私模（VRCX-0 无远程模型库，主信号缺失时保守处理）
 * - 已删除标记：由懒探测结果（avatarId / fileId 404）单独注入，见 useFriendAvatars
 */

export type FriendAvatarVisibility = 'public' | 'private';

export type FriendAvatarDisplayRow = {
    /** 聚合行键：userId + ownerId + avatarName（与原版一致）。 */
    key: string;
    userId: string;
    displayName: string;
    ownerId: string;
    avatarName: string;
    thumbnailUrl: string;
    imageUrl: string;
    firstSeenAt: string;
    lastSeenAt: string;
    useCount: number;
    /** 封面 fileId（探测兜底信号 & 当前模型匹配键）。 */
    fileId: string;
    visibility: FriendAvatarVisibility;
    isCurrent: boolean;
    /** 探测确认已删除（明确 404）。 */
    isDeleted: boolean;
    /** 已删除条目的弱化排序权重：排到最后。 */
    deletedProbeKey: string | null;
};

/** 从 URL 提取 file_xxx…（与 Rust 侧 extract_file_id 同一张用例表）。 */
export function extractFriendAvatarFileId(value: string): string {
    const match = value.match(/file_[0-9A-Za-z-]+/);
    return match?.[0] ?? '';
}

export function friendAvatarRowKey(
    userId: string,
    ownerId: string,
    avatarName: string
): string {
    return `${userId}\n${ownerId}\n${avatarName}`;
}

/**
 * 把聚合行转成展示行：注入 fileId、分类、当前置顶与删除标记。
 *
 * @param rows 后端聚合行（feed_avatar GROUP BY user/owner/avatar_name）
 * @param currentAvatarFileId 好友当前模型封面的 fileId（无则不置顶）
 * @param deletedProbeKeys 已确认删除的探测键集合（avtr_… / file_…）
 */
export function buildFriendAvatarRows(
    rows: FriendAvatarUsageRow[],
    currentAvatarFileId: string,
    deletedProbeKeys: ReadonlySet<string>
): FriendAvatarDisplayRow[] {
    const normalizedCurrent = currentAvatarFileId.trim();
    const entries = rows.map((row) => {
        const thumbnail = row.thumbnailUrl?.trim() ?? '';
        const image = row.imageUrl?.trim() ?? '';
        const fileId = extractFriendAvatarFileId(thumbnail || image);
        // 穿着别人的模型：别人的私模穿不了，必然公开。
        const visibility: FriendAvatarVisibility =
            row.ownerId && row.ownerId !== row.userId ? 'public' : 'private';
        const isCurrent =
            Boolean(normalizedCurrent) && fileId === normalizedCurrent;
        // 删除探测：优先 avatarId 键，其次封面 fileId 键。
        const deletedProbeKey = findDeletedProbeKey(fileId, deletedProbeKeys);
        return {
            key: friendAvatarRowKey(row.userId, row.ownerId, row.avatarName),
            userId: row.userId,
            displayName: row.displayName,
            ownerId: row.ownerId,
            avatarName: row.avatarName,
            thumbnailUrl: thumbnail,
            imageUrl: image,
            firstSeenAt: row.firstSeenAt,
            lastSeenAt: row.lastSeenAt,
            useCount: row.useCount,
            fileId,
            visibility,
            isCurrent,
            isDeleted: deletedProbeKey !== null,
            deletedProbeKey
        };
    });
    // 当前置顶 → 未删除按最近使用倒序 → 已删除垫底（仍按最近使用倒序）。
    entries.sort((left, right) => {
        if (left.isCurrent !== right.isCurrent) {
            return left.isCurrent ? -1 : 1;
        }
        if (left.isDeleted !== right.isDeleted) {
            return left.isDeleted ? 1 : -1;
        }
        return String(right.lastSeenAt).localeCompare(String(left.lastSeenAt));
    });
    return entries;
}

function findDeletedProbeKey(
    fileId: string,
    deletedProbeKeys: ReadonlySet<string>
): string | null {
    if (!fileId) {
        return null;
    }
    if (deletedProbeKeys.has(fileId)) {
        return fileId;
    }
    return null;
}

export type FriendAvatarVisibilityFilter = 'all' | 'public' | 'private';

/** 按分类过滤（all 不筛）。 */
export function filterFriendAvatarRows(
    rows: FriendAvatarDisplayRow[],
    filter: FriendAvatarVisibilityFilter
): FriendAvatarDisplayRow[] {
    if (filter === 'all') {
        return rows;
    }
    return rows.filter((row) => row.visibility === filter);
}

/** 按模型名/作者显示名子串过滤（大小写不敏感）。 */
export function searchFriendAvatarRows(
    rows: FriendAvatarDisplayRow[],
    search: string
): FriendAvatarDisplayRow[] {
    const query = search.trim().toLowerCase();
    if (!query) {
        return rows;
    }
    return rows.filter(
        (row) =>
            row.avatarName.toLowerCase().includes(query) ||
            row.displayName.toLowerCase().includes(query)
    );
}

export function countFriendAvatarVisibility(rows: FriendAvatarDisplayRow[]): {
    publicCount: number;
    privateCount: number;
    deletedCount: number;
} {
    let publicCount = 0;
    let privateCount = 0;
    let deletedCount = 0;
    for (const row of rows) {
        if (row.isDeleted) {
            deletedCount += 1;
        }
        if (row.visibility === 'public') {
            publicCount += 1;
        } else {
            privateCount += 1;
        }
    }
    return { publicCount, privateCount, deletedCount };
}
