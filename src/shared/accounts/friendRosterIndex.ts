/**
 * 好友归属索引（多账号好友行尾纹章的真实数据源）。
 *
 * 纯派生：把「账号 → 好友 id 列表」翻转成「好友 id → 归属账号列表」。
 * 不依赖上层模块；IO（`app__account_friend_rosters`）由
 * services/accountRegistryService 负责。
 */

/** 单个账号的名册快照（与 Rust `AccountFriendRoster` 结构兼容）。 */
export type FriendRosterOwnerEntry = {
    ownerUserId: string;
    friendUserIds: readonly string[];
};

/** 好友 id → 拥有该好友的账号 id 列表。 */
export type FriendRosterIndex = Map<string, string[]>;

/** store 里的可序列化镜像（Map 不能直接给 zustand 订阅用）。 */
export type FriendOwnersByUserId = Record<string, string[]>;

/** 名册行：合流视图渲染非活跃账号好友所需的最小字段。 */
export type FriendRosterFriendEntry = {
    userId: string;
    displayName: string;
    /** 好友头像缩略图 URL（Rust 契约加列后带出；旧数据可能缺失）。 */
    avatarUrl?: string | null;
};

/** 带名册行的账号快照（与 Rust `AccountFriendRoster` 的 `friends` 字段兼容）。 */
export type FriendRosterEntriesOwner = {
    ownerUserId: string;
    friends?: readonly FriendRosterFriendEntry[] | null;
};

/** ownerUserId → 该账号的名册行（userId + 显示名）。 */
export type FriendEntriesByOwner = Record<string, FriendRosterFriendEntry[]>;

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 构建索引：一次遍历全部账号名册，得到 friendId → ownerUserId[]。
 *
 * 同一账号对同一好友只记一次；空 owner / 空好友 id 一律丢弃，
 * 避免脏数据污染归属关系（宁可不显示，也不显示错误归属）。
 */
export function buildFriendRosterIndex(
    rosters: readonly FriendRosterOwnerEntry[] | null | undefined
): FriendRosterIndex {
    const index: FriendRosterIndex = new Map();
    if (!Array.isArray(rosters)) {
        return index;
    }
    for (const roster of rosters) {
        const ownerUserId = normalizeId(roster?.ownerUserId);
        if (!ownerUserId || !Array.isArray(roster?.friendUserIds)) {
            continue;
        }
        for (const rawFriendId of roster.friendUserIds) {
            const friendId = normalizeId(rawFriendId);
            if (!friendId) {
                continue;
            }
            const owners = index.get(friendId);
            if (!owners) {
                index.set(friendId, [ownerUserId]);
                continue;
            }
            if (!owners.includes(ownerUserId)) {
                owners.push(ownerUserId);
            }
        }
    }
    return index;
}

/** Map → Record（写入 store 供渲染订阅）。 */
export function friendRosterIndexToRecord(
    index: FriendRosterIndex
): FriendOwnersByUserId {
    const record: FriendOwnersByUserId = {};
    for (const [friendId, owners] of index) {
        record[friendId] = owners;
    }
    return record;
}

/**
 * 两个归属镜像是否等价。
 *
 * 轮询重拉名册后内容多半不变，保持同一个引用可避免好友行整列重渲染。
 */
export function isSameFriendOwnersRecord(
    left: FriendOwnersByUserId,
    right: FriendOwnersByUserId
): boolean {
    const leftKeys = Object.keys(left);
    if (leftKeys.length !== Object.keys(right).length) {
        return false;
    }
    for (const friendId of leftKeys) {
        const leftOwners = left[friendId];
        const rightOwners = right[friendId];
        if (!rightOwners || leftOwners.length !== rightOwners.length) {
            return false;
        }
        for (let index = 0; index < leftOwners.length; index += 1) {
            if (leftOwners[index] !== rightOwners[index]) {
                return false;
            }
        }
    }
    return true;
}

/**
 * 构建「账号 → 名册行」镜像（合流视图渲染非活跃账号好友的数据源）。
 *
 * 同一账号对同一好友只保留第一条（重复快照不产生重复行）；
 * 空 owner / 空好友 id 一律丢弃，避免脏数据污染合流列表。
 * `excludeOwnerUserId` 用于排除活跃账号：它的实时名册在内存里，
 * 落库快照可能滞后，混进来会多出已删除的「幽灵好友」。
 */
export function buildFriendEntriesByOwner(
    rosters: readonly FriendRosterEntriesOwner[] | null | undefined,
    { excludeOwnerUserId = null }: { excludeOwnerUserId?: string | null } = {}
): FriendEntriesByOwner {
    const entriesByOwner: FriendEntriesByOwner = {};
    if (!Array.isArray(rosters)) {
        return entriesByOwner;
    }
    const excluded = normalizeId(excludeOwnerUserId);
    for (const roster of rosters) {
        const ownerUserId = normalizeId(roster?.ownerUserId);
        if (!ownerUserId || ownerUserId === excluded) {
            continue;
        }
        if (!Array.isArray(roster?.friends)) {
            continue;
        }
        const entries = entriesByOwner[ownerUserId] ?? [];
        const seen = new Set(entries.map((entry) => entry.userId));
        for (const rawEntry of roster.friends) {
            const userId = normalizeId(rawEntry?.userId);
            if (!userId || seen.has(userId)) {
                continue;
            }
            seen.add(userId);
            entries.push({
                userId,
                displayName: normalizeId(rawEntry?.displayName),
                // 头像 URL 必须随行带出（合流简行的头像全靠它；此前被丢弃，
                // 非活跃账号的好友在合流视图里永远是黑占位）。空串归一为 null。
                avatarUrl: normalizeId(rawEntry?.avatarUrl) || null
            });
        }
        entriesByOwner[ownerUserId] = entries;
    }
    return entriesByOwner;
}

/**
 * 两个「账号 → 名册行」镜像是否等价。
 *
 * 与归属索引同理：温备轮询重拉后内容多半不变，
 * 保持同一引用可避免合流好友列表整列重渲染。
 */
export function isSameFriendEntriesByOwner(
    left: FriendEntriesByOwner,
    right: FriendEntriesByOwner
): boolean {
    const leftOwners = Object.keys(left);
    if (leftOwners.length !== Object.keys(right).length) {
        return false;
    }
    for (const ownerUserId of leftOwners) {
        const leftEntries = left[ownerUserId];
        const rightEntries = right[ownerUserId];
        if (!rightEntries || leftEntries.length !== rightEntries.length) {
            return false;
        }
        for (let index = 0; index < leftEntries.length; index += 1) {
            if (
                leftEntries[index].userId !== rightEntries[index].userId ||
                leftEntries[index].displayName !==
                    rightEntries[index].displayName ||
                (leftEntries[index].avatarUrl ?? null) !==
                    (rightEntries[index].avatarUrl ?? null)
            ) {
                return false;
            }
        }
    }
    return true;
}
