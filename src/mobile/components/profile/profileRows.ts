/**
 * 资料页各页签的行模型（纯函数，无 React / 无 IPC）。
 *
 * 后端给的形状不统一：共同好友 / 模型 / 收藏世界是 VRChat 的原始 JSON，
 * 群组 / 去过的世界是后端聚合好的强类型行。这里统一收敛成手机端要画的最小字段，
 * 字段缺失一律留空串 / null，由界面决定「没有就不显示」。
 */

import type {
    FriendAvatarUsageRow,
    FriendWorldRow,
    UserGroupsOverviewGroup
} from '../../bindings';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function numberOrNull(value: unknown): number | null {
    // `Number(null)` 是 0：后端「没给这个数」必须留 null，不能被当成 0。
    if (value === null || value === undefined || value === '') {
        return null;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function stringList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.map((entry) => text(entry)).filter(Boolean)
        : [];
}

/** 头像 / 封面：VRChat 给的字段名在不同接口里不一样，按候选顺序取第一个。 */
function imageUrlOf(record: Record<string, unknown>, keys: string[]): string {
    for (const key of keys) {
        const value = text(record[key]);
        if (value) {
            return value;
        }
    }
    return '';
}

export type ProfileUserRow = {
    userId: string;
    displayName: string;
    username: string;
    iconUrl: string;
    /** VRChat 的 `status` 原值（界面按词表本地化）。 */
    status: string;
    statusDescription: string;
};

/** 共同好友行（`app__user_mutual_friends_list_get` 的原始用户 JSON）。 */
export function normalizeProfileUserRow(value: unknown): ProfileUserRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const userId = text(value.id);
    if (!userId) {
        return null;
    }
    return {
        userId,
        displayName: text(value.displayName) || text(value.username) || userId,
        username: text(value.username),
        iconUrl: imageUrlOf(value, [
            'iconUrl',
            'currentAvatarThumbnailImageUrl',
            'thumbnailImageUrl'
        ]),
        status: text(value.status),
        statusDescription: text(value.statusDescription)
    };
}

export type ProfileGroupRow = {
    groupId: string;
    name: string;
    shortCode: string;
    iconUrl: string;
    memberCount: number | null;
    permissions: string[];
};

/** 群组行（`app__user_groups_overview_get` 的强类型输出）。 */
export function normalizeProfileGroupRow(
    value: UserGroupsOverviewGroup | unknown
): ProfileGroupRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const groupId = text(value.groupId);
    if (!groupId) {
        return null;
    }
    return {
        groupId,
        name: text(value.name) || groupId,
        shortCode: text(value.shortCode),
        iconUrl: text(value.iconUrl),
        memberCount: numberOrNull(value.memberCount),
        permissions: stringList(value.permissions)
    };
}

export type ProfileWorldRow = {
    worldId: string;
    worldName: string;
    imageUrl: string;
    visitCount: number;
    totalTimeMs: number;
    firstSeenAt: string;
    lastSeenAt: string;
    /** 收藏世界所在的收藏分组（去过的世界为空串）。 */
    favoriteGroup: string;
};

function worldRowBase(worldId: string, worldName: string): ProfileWorldRow {
    return {
        worldId,
        worldName,
        imageUrl: '',
        visitCount: 0,
        totalTimeMs: 0,
        firstSeenAt: '',
        lastSeenAt: '',
        favoriteGroup: ''
    };
}

/** 去过的世界（`app__friend_worlds`，本机观察聚合）。 */
export function normalizeVisitedWorldRow(
    row: FriendWorldRow | unknown
): ProfileWorldRow | null {
    if (!isRecord(row)) {
        return null;
    }
    const worldId = text(row.worldId);
    if (!worldId) {
        return null;
    }
    return {
        ...worldRowBase(worldId, text(row.worldName) || worldId),
        visitCount: numberOrNull(row.visitCount) ?? 0,
        totalTimeMs: numberOrNull(row.totalTimeMs) ?? 0,
        firstSeenAt: text(row.firstSeenAt),
        lastSeenAt: text(row.lastSeenAt)
    };
}

/** 收藏的世界（`app__vrchat_favorite_worlds_get` 的原始世界 JSON）。 */
export function normalizeFavoriteWorldRow(
    value: unknown,
    favoriteGroup: string
): ProfileWorldRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const worldId = text(value.id);
    if (!worldId) {
        return null;
    }
    return {
        ...worldRowBase(worldId, text(value.name) || worldId),
        imageUrl: imageUrlOf(value, [
            'thumbnailImageUrl',
            'imageUrl',
            'unityPackageUrl'
        ]),
        favoriteGroup
    };
}

export type ProfileAvatarRow = {
    avatarId: string;
    name: string;
    imageUrl: string;
    authorId: string;
    authorName: string;
    createdAt: string;
};

/** 模型行（`app__vrchat_avatar_list_by_user_get` 的原始模型 JSON）。 */
export function normalizeProfileAvatarRow(
    value: unknown
): ProfileAvatarRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const avatarId = text(value.id);
    if (!avatarId) {
        return null;
    }
    return {
        avatarId,
        name: text(value.name) || avatarId,
        imageUrl: imageUrlOf(value, ['thumbnailImageUrl', 'imageUrl']),
        authorId: text(value.authorId),
        authorName: text(value.authorName),
        createdAt: text(value.created_at) || text(value.createdAt)
    };
}

export type ProfileAvatarUsageRow = {
    avatarName: string;
    thumbnailUrl: string;
    useCount: number;
    firstSeenAt: string;
    lastSeenAt: string;
};

/** 观察到穿过的模型（`app__friend_avatar_usage`，本机换模动态聚合）。 */
export function normalizeProfileAvatarUsageRow(
    row: FriendAvatarUsageRow | unknown
): ProfileAvatarUsageRow | null {
    if (!isRecord(row)) {
        return null;
    }
    const avatarName = text(row.avatarName);
    if (!avatarName) {
        return null;
    }
    return {
        avatarName,
        thumbnailUrl: text(row.thumbnailUrl) || text(row.imageUrl),
        useCount: numberOrNull(row.useCount) ?? 0,
        firstSeenAt: text(row.firstSeenAt),
        lastSeenAt: text(row.lastSeenAt)
    };
}

export type ProfileMemoData = {
    memo: string;
    editedAt: string;
    /** 好友分组名（本地好友分组快照里这个人的分组）。 */
    friendGroups: string[];
};

export function emptyProfileMemoData(): ProfileMemoData {
    return { memo: '', editedAt: '', friendGroups: [] };
}

export function isProfileMemoEmpty(data: ProfileMemoData | null): boolean {
    return !data || (!data.memo && !data.friendGroups.length);
}

/**
 * 列表右侧用的紧凑日期（只有日期、没有时间；非法值返回空串）。
 *
 * 行右侧的列很窄，带时间的完整时间戳会被截断成「2026年12月10日 08:…」。
 */
export function formatProfileDate(
    value: unknown,
    locale: string | undefined
): string {
    const raw = String(value ?? '').trim();
    if (!raw) {
        return '';
    }
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    try {
        return date.toLocaleDateString(locale || undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
    } catch {
        return date.toISOString().slice(0, 10);
    }
}
