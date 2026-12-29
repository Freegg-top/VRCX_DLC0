import {
    collectFavoriteGroupFriendIds,
    resolveSelectedFavoriteGroupKeys
} from '@/domain/favorites/favoriteGroupSelection';
import type { FavoriteGroupMap } from '@/domain/favorites/types';
import type { FriendRecordInput } from '@/domain/friends/types';
import i18n from '@/services/i18nService';
import { isUserId } from '@/shared/constants/vrchatIds';
import {
    SOLID_USER_STATUS_DOT_CLASS_NAMES,
    userStatusFromValue
} from '@/shared/utils/friendStatus';
import { isRecord } from '@/shared/utils/record';

import type { FeedRow } from './feedTypes';

/** 数据里的未知显示名哨兵（后端 / 日志原样带出），逻辑判断用，不要翻译。 */
export const UNKNOWN_FEED_USER_DISPLAY_NAME = 'Unknown';

/** 界面显示用的未知显示名（走 t()，非 React 模块用 i18n 实例）。 */
export function unknownFeedUserDisplayName() {
    return String(i18n.t('view.feed.label.unknown_display_name'));
}

/** 显示名是否是「未知」兜底（英文哨兵与本地化文案都算）。 */
export function isUnknownFeedUserDisplayName(value: unknown) {
    const normalized = normalizeFeedId(value);
    return (
        normalized === UNKNOWN_FEED_USER_DISPLAY_NAME ||
        normalized === unknownFeedUserDisplayName()
    );
}

/**
 * 共同好友事件的四个类型（名字与后端契约 / 老项目保持一致）。
 *
 * 行字段：A = `userId` / `displayName`，B = `friendId` / `friendDisplayName`
 * （`MutualOptOut` 没有 B）。用户列只显示 A，B 只出现在详情列。
 */
export const FEED_MUTUAL_TYPES = Object.freeze([
    'MutualFriend',
    'MutualFriendshipStart',
    'MutualFriendshipEnd',
    'MutualOptOut'
] as const);

export type FeedMutualType = (typeof FEED_MUTUAL_TYPES)[number];

export function isFeedMutualType(value: unknown): value is FeedMutualType {
    return FEED_MUTUAL_TYPES.some((type) => type === value);
}

type FeedRecord = Record<string, unknown>;
type FriendLike = FriendRecordInput | FeedRecord | null | undefined;
function recordValue(value: unknown, key: string): unknown {
    return isRecord(value) ? value[key] : undefined;
}

export function normalizeFeedId(value: unknown) {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

export function isUserIdLike(value: unknown) {
    return isUserId(normalizeFeedId(value));
}

export function resolveDisplayNameCandidate(value: unknown, userId: string) {
    const normalized = normalizeFeedId(value);
    if (
        !normalized ||
        normalized === normalizeFeedId(userId) ||
        normalized === UNKNOWN_FEED_USER_DISPLAY_NAME ||
        isUserIdLike(normalized)
    ) {
        return '';
    }
    return normalized;
}

export function resolveFeedUserId(row: FeedRow | null | undefined) {
    const directUserId = normalizeFeedId(row?.userId);
    if (directUserId) {
        return directUserId;
    }

    const displayName = normalizeFeedId(row?.displayName);
    return isUserIdLike(displayName) ? displayName : '';
}

export function resolveFeedUserDisplayName(
    row: FeedRow | null | undefined,
    friend: FriendLike,
    cachedDisplayName: string = ''
) {
    const userId = resolveFeedUserId(row);
    const rowDisplayName = resolveDisplayNameCandidate(
        row?.displayName,
        userId
    );
    const friendDisplayName = resolveDisplayNameCandidate(
        recordValue(friend, 'displayName') || recordValue(friend, 'username'),
        userId
    );
    const logDisplayName = resolveDisplayNameCandidate(
        cachedDisplayName,
        userId
    );
    if (rowDisplayName) {
        return rowDisplayName;
    }
    if (friendDisplayName) {
        return friendDisplayName;
    }
    return logDisplayName || unknownFeedUserDisplayName();
}

function normalizePresenceState(value: unknown) {
    const state = normalizeFeedId(value).toLowerCase();
    if (state === 'offline:offline' || state.startsWith('offline ')) {
        return 'offline';
    }
    if (state === 'private:private') {
        return 'private';
    }
    if (state === 'traveling:traveling') {
        return 'traveling';
    }
    return state;
}

export function resolveFeedLocationForDisplay(row: FeedRow | null | undefined) {
    const type = normalizeFeedId(row?.type);
    const location = normalizeFeedId(row?.location);
    if (type === 'Online' && normalizePresenceState(location) === 'offline') {
        return '';
    }
    return location;
}

const feedRowCreatedAtMsCache = new WeakMap<FeedRow, number>();

export function getFeedRowCreatedAtMs(row: FeedRow | null | undefined): number {
    if (!row) {
        return 0;
    }
    const cached = feedRowCreatedAtMsCache.get(row);
    if (cached !== undefined) {
        return cached;
    }
    const parsed = new Date(row.created_at || 0).valueOf() || 0;
    feedRowCreatedAtMsCache.set(row, parsed);
    return parsed;
}

export function canExpandFeedRow(row: FeedRow): boolean {
    const type = normalizeFeedId(row.type);
    switch (type) {
        case 'GPS':
            return Boolean(row.previousLocation);
        case 'Online':
        case 'Offline':
            return false;
        case 'Status':
            return (
                (row.statusDescription || '') !==
                (row.previousStatusDescription || '')
            );
        case 'Avatar':
            return Boolean(
                row.previousCurrentAvatarThumbnailImageUrl ||
                row.previousCurrentAvatarImageUrl ||
                row.currentAvatarThumbnailImageUrl ||
                row.currentAvatarImageUrl
            );
        case 'Bio':
            return Boolean(row.bio || row.previousBio);
        default:
            return false;
    }
}

export function buildFeedFavoriteIdSet({
    remoteGroupKeys,
    remoteIdsByGroupKey,
    localGroupIds,
    localFriendFavorites,
    selectedGroupKeys
}: {
    remoteGroupKeys: readonly string[];
    remoteIdsByGroupKey: Readonly<Record<string, readonly string[]>>;
    localGroupIds: readonly number[];
    localFriendFavorites: FavoriteGroupMap;
    selectedGroupKeys: readonly string[];
}) {
    const allGroupKeys = [
        ...remoteGroupKeys,
        ...localGroupIds.map((groupId) => `local:${groupId}`)
    ];
    return collectFavoriteGroupFriendIds(
        resolveSelectedFavoriteGroupKeys(selectedGroupKeys, allGroupKeys),
        remoteIdsByGroupKey,
        localFriendFavorites
    );
}

export function getFeedRowId(row: FeedRow | null | undefined) {
    const type = row?.type ?? '';
    // 合流查询的行 id / sourceRank 来自各自账号的表，跨账号必然撞号：
    // 带上 owner 前缀才能让行主键（表格 getRowId、翻页去重）在合流态保持唯一。
    // 单账号查询的行没有 ownerUserId，键格式与原来完全一致。
    const owner = normalizeFeedId(row?.ownerUserId);
    const ownerPrefix = owner ? `owner:${owner}:` : '';
    if (row?.rowId != null) {
        return `${ownerPrefix}row:${type}:${row.sourceRank ?? ''}:${row.rowId}`;
    }
    return `${ownerPrefix}${type}:${row?.created_at ?? ''}:${row?.userId ?? ''}:${row?.location ?? ''}`;
}

export function resolveFeedStatusMeta(status: string | null | undefined) {
    const normalizedStatus = userStatusFromValue(status);
    switch (normalizedStatus) {
        case 'active':
            return {
                label: 'Online',
                className: SOLID_USER_STATUS_DOT_CLASS_NAMES.active
            };
        case 'join me':
            return {
                label: 'Join Me',
                className: SOLID_USER_STATUS_DOT_CLASS_NAMES['join me']
            };
        case 'ask me':
            return {
                label: 'Ask Me',
                className: SOLID_USER_STATUS_DOT_CLASS_NAMES['ask me']
            };
        case 'busy':
            return {
                label: 'Busy',
                className: SOLID_USER_STATUS_DOT_CLASS_NAMES.busy
            };
        default:
            return { label: normalizedStatus || 'Offline', className: '' };
    }
}
