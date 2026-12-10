import { presencePlace } from '@/domain/friends/presence';
import type { FriendRosterById } from '@/domain/friends/types';
import type { FriendNetworkMetUserRow } from '@/repositories/friendNetworkRepository';
import { parseLocation, type ParsedLocation } from '@/shared/utils/location';
import { isRecord } from '@/shared/utils/record';

/** 「遇到过的玩家」池里的一行：日志聚合 + 实例房主信号。 */
export type FriendNetworkPoolUser = FriendNetworkMetUserRow & {
    /** 该玩家是好友所在 friends/friends+ 实例的房主（旧版 owner 信号）。 */
    isOwner: boolean;
};

export type FriendNetworkOwnerCandidate = {
    userId: string;
    displayName: string;
};

const OWNER_ACCESS_TYPES = new Set(['friends', 'friends+']);

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function friendLocation(friend: unknown): ParsedLocation | null {
    if (!isRecord(friend)) {
        return null;
    }
    const presence = friend.$presence;
    if (isRecord(presence)) {
        const place = presencePlace(
            presence as unknown as Parameters<typeof presencePlace>[0]
        );
        if (place?.location) {
            return place.location;
        }
    }
    const raw = friend.location ?? friend.$location;
    if (typeof raw === 'string' && raw.trim()) {
        return parseLocation(raw.trim());
    }
    return null;
}

/**
 * 实例房主信号：好友当前所在 friends / friends+ 实例的房主。
 * 房间成员列表接口不可用，房主是唯一可稳定获取的「好友的好友」新信号
 * （旧版 refreshOwnerCandidates 的语义；这里不落库，每次加载从名册重算）。
 */
export function deriveOwnerCandidates(
    friendsById: FriendRosterById,
    currentUserId: string
): FriendNetworkOwnerCandidate[] {
    const me = text(currentUserId);
    const candidates = new Map<string, FriendNetworkOwnerCandidate>();

    for (const friend of Object.values(friendsById)) {
        const friendId = text(friend?.id);
        if (!friendId) {
            continue;
        }
        const location = friendLocation(friend);
        if (!location || !OWNER_ACCESS_TYPES.has(location.accessType)) {
            continue;
        }
        const ownerId = text(location.userId);
        if (
            !ownerId ||
            ownerId === me ||
            ownerId === friendId ||
            friendsById[ownerId] ||
            candidates.has(ownerId)
        ) {
            continue;
        }
        candidates.set(ownerId, { userId: ownerId, displayName: '' });
    }

    return [...candidates.values()];
}

/**
 * 合并日志行与房主候选：同一 userId 只保留一行，房主候选补上日志里的
 * 同房次数 / 上次同房时间（房主候选本身没有日志行时保持 0 / 空）。
 * 已是好友的玩家不进入池子；按上次同房时间倒序。
 */
export function mergeMetPool({
    logRows,
    ownerRows,
    knownFriendIds
}: {
    logRows: readonly FriendNetworkMetUserRow[];
    ownerRows: readonly FriendNetworkOwnerCandidate[];
    knownFriendIds: ReadonlySet<string>;
}): FriendNetworkPoolUser[] {
    const merged = new Map<string, FriendNetworkPoolUser>();

    for (const row of ownerRows) {
        const userId = text(row.userId);
        if (!userId) {
            continue;
        }
        merged.set(userId, {
            userId,
            displayName: text(row.displayName) || userId,
            joinCount: 0,
            lastSeen: '',
            isOwner: true
        });
    }

    for (const row of logRows) {
        const userId = text(row.userId);
        if (!userId) {
            continue;
        }
        const existing = merged.get(userId);
        if (existing) {
            existing.isOwner = true;
            existing.joinCount = row.joinCount;
            existing.lastSeen = row.lastSeen;
            if (!existing.displayName || existing.displayName === userId) {
                existing.displayName = row.displayName || userId;
            }
            continue;
        }
        merged.set(userId, {
            userId,
            displayName: row.displayName || userId,
            joinCount: row.joinCount,
            lastSeen: row.lastSeen,
            isOwner: false
        });
    }

    return [...merged.values()]
        .filter((row) => !knownFriendIds.has(row.userId))
        .sort((left, right) =>
            String(right.lastSeen || '').localeCompare(
                String(left.lastSeen || '')
            )
        );
}
