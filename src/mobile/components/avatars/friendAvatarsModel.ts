import type { FriendRosterById } from '@/domain/friends/types';
import { userImage } from '@/shared/utils/entityMedia';

import type { FriendAvatarUsageRow } from '../../bindings';
import {
    extractMobileAvatarFileId,
    type MobileAvatarRecord
} from './avatarRecord';

/**
 * 好友模型（移动端）的纯逻辑。
 *
 * 「穿过的模型」分段逐条照桌面 `features/friend-avatars/friendAvatarsModel.ts`：
 * - 聚合行键：userId + ownerId + avatarName；
 * - 当前模型置顶（好友当前封面的 fileId 与聚合行封面 fileId 匹配）；
 * - 其余按最近使用时间倒序；已删除的条目垫底（仍按最近使用倒序）；
 * - 公开 / 私模分类：穿着别人的模型（ownerId ≠ userId）必然公开；
 *   好友自己的模型默认私模（VRCX-0 无远程模型库，主信号缺失时保守处理）；
 * - 已删除标记：由懒探测结果（fileId 404）单独注入（见控制器）。
 *
 * 「公开模型」分段是任务说明要求补的（桌面好友模型页没有这段）：按好友拉
 * `avatars?userId=…&releaseStatus=public`，行就是 VRChat 的模型记录，搜索按
 * 模型名 / 作者 / 描述做子串匹配。
 */

export type MobileFriendAvatarVisibility = 'public' | 'private';

export type MobileFriendAvatarRow = {
    /** 聚合行键：userId + ownerId + avatarName（与桌面一致）。 */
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
    visibility: MobileFriendAvatarVisibility;
    isCurrent: boolean;
    /** 探测确认已删除（明确 404）。 */
    isDeleted: boolean;
    deletedProbeKey: string | null;
};

export type MobileFriendAvatarVisibilityFilter = 'all' | 'public' | 'private';

/** 好友选择器选项（按展示名排序，与桌面 `sortedFriends` 一致）。 */
export type MobileFriendAvatarOption = {
    userId: string;
    label: string;
    iconUrl: string;
};

export function mobileFriendAvatarRowKey(
    userId: string,
    ownerId: string,
    avatarName: string
): string {
    return `${userId}\n${ownerId}\n${avatarName}`;
}

function findDeletedProbeKey(
    fileId: string,
    deletedProbeKeys: ReadonlySet<string>
): string | null {
    if (!fileId) {
        return null;
    }
    return deletedProbeKeys.has(fileId) ? fileId : null;
}

/**
 * 聚合行 → 展示行：注入 fileId、分类、当前置顶与删除标记。
 *
 * @param rows 后端聚合行（feed_avatar GROUP BY user/owner/avatar_name）
 * @param currentAvatarFileId 好友当前模型封面的 fileId（无则不置顶）
 * @param deletedProbeKeys 已确认删除的探测键集合（file_…）
 */
export function buildMobileFriendAvatarRows(
    rows: readonly FriendAvatarUsageRow[],
    currentAvatarFileId: string,
    deletedProbeKeys: ReadonlySet<string>
): MobileFriendAvatarRow[] {
    const normalizedCurrent = (currentAvatarFileId || '').trim();
    const entries = (Array.isArray(rows) ? rows : []).map((row) => {
        const thumbnail = row.thumbnailUrl?.trim() ?? '';
        const image = row.imageUrl?.trim() ?? '';
        const fileId = extractMobileAvatarFileId(thumbnail || image);
        // 穿着别人的模型：别人的私模穿不了，必然公开。
        const visibility: MobileFriendAvatarVisibility =
            row.ownerId && row.ownerId !== row.userId ? 'public' : 'private';
        const isCurrent =
            Boolean(normalizedCurrent) && fileId === normalizedCurrent;
        const deletedProbeKey = findDeletedProbeKey(fileId, deletedProbeKeys);
        return {
            key: mobileFriendAvatarRowKey(
                row.userId,
                row.ownerId,
                row.avatarName
            ),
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

/** 按分类过滤（all 不筛）。 */
export function filterMobileFriendAvatarRows(
    rows: readonly MobileFriendAvatarRow[],
    filter: MobileFriendAvatarVisibilityFilter
): MobileFriendAvatarRow[] {
    if (filter === 'all') {
        return [...rows];
    }
    return rows.filter((row) => row.visibility === filter);
}

/** 按模型名 / 作者显示名子串过滤（大小写不敏感）。 */
export function searchMobileFriendAvatarRows(
    rows: readonly MobileFriendAvatarRow[],
    search: string
): MobileFriendAvatarRow[] {
    const query = (search || '').trim().toLowerCase();
    if (!query) {
        return [...rows];
    }
    return rows.filter(
        (row) =>
            row.avatarName.toLowerCase().includes(query) ||
            row.displayName.toLowerCase().includes(query)
    );
}

export function countMobileFriendAvatarVisibility(
    rows: readonly MobileFriendAvatarRow[]
): {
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

/** 校验分类筛选值（界面回传防呆）。 */
export function normalizeMobileFriendAvatarFilter(
    value: unknown
): MobileFriendAvatarVisibilityFilter {
    return value === 'public' || value === 'private' ? value : 'all';
}

/** 「公开模型」分段的搜索：模型名 / 作者 / 描述子串（大小写不敏感）。 */
export function searchMobileFriendPublicRows(
    rows: readonly MobileAvatarRecord[],
    search: string
): MobileAvatarRecord[] {
    const query = (search || '').trim().toLowerCase();
    if (!query) {
        return [...rows];
    }
    return rows.filter(
        (row) =>
            (row.name || '').toLowerCase().includes(query) ||
            (row.authorName || '').toLowerCase().includes(query) ||
            (row.description || '').toLowerCase().includes(query)
    );
}

/**
 * 好友当前模型封面的 fileId（当前置顶的匹配键）。
 *
 * 桌面优先取当前视角账号的名册行，兜底 userFacts；两边都没有就是空串（不置顶）。
 */
export function resolveMobileFriendCurrentAvatarFileId(
    rosterFriend:
        | {
              currentAvatarImageUrl?: string | null;
              currentAvatarThumbnailImageUrl?: string | null;
          }
        | null
        | undefined,
    userFact:
        | {
              currentAvatarImageUrl?: string | null;
              currentAvatarThumbnailImageUrl?: string | null;
          }
        | null
        | undefined
): string {
    const url =
        rosterFriend?.currentAvatarImageUrl ||
        rosterFriend?.currentAvatarThumbnailImageUrl ||
        userFact?.currentAvatarImageUrl ||
        userFact?.currentAvatarThumbnailImageUrl ||
        '';
    return extractMobileAvatarFileId(String(url));
}

/** 好友选择器选项（与桌面 `sortedFriends` + `userImage(friend, 64)` 同口径）。 */
export function buildMobileFriendAvatarOptions(
    friendsById: FriendRosterById
): MobileFriendAvatarOption[] {
    return Object.values(friendsById)
        .filter((friend) => friend?.id && friend?.displayName)
        .map((friend) => ({
            userId: String(friend.id),
            label: String(friend.displayName),
            iconUrl: friend.iconUrl ? userImage(friend, 64) : ''
        }))
        .sort((left, right) => left.label.localeCompare(right.label));
}
