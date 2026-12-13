import type { FriendRosterById } from '@/domain/friends/types';
import {
    isValidMutualFriendId,
    normalizeMutualFriendId
} from '@/lib/mutual-friends/mutualFriendsSettings';

import type {
    MutualGraphFetchState,
    MutualGraphSnapshotOutput
} from '../../bindings';

/**
 * 共同好友（移动端）的纯逻辑：缓存图谱快照 → 列表口径。
 *
 * 数据与桌面同一批命令（`app__mutual_graph_snapshot_get`），去重 / 合并规则照桌面
 * `mutualGraphPersistenceRepository.getSnapshot` + `buildMutualFriendsBaseGraph`：
 *
 * - `friendIds` 先给每个人开一个空列表（抓过但没有共同好友的人也在缓存里）；
 * - `links` 是一条「A 的共同好友里有 B」的记录，桌面图谱把它当**无向边**并按
 *   `[source, target].sort().join('__')` 去重 —— 手机列表同样按无向边合并
 *   （A 出现在 B 的列表里时，B 也算 A 的共同好友），并且丢弃自环与非法 id
 *   （空串 / `MUTUAL_GRAPH_EMPTY_USER_ID`）；
 * - `meta` 给出每个人的 `lastFetchedAt` / `optedOut` / `totalCount`；
 * - 数量口径照桌面节点：`totalCount`（远端给的总数）优先，缺失才数边数。
 *
 * 与桌面的有意差异：桌面图谱可以把「不在名册里的人」排除掉（localStorage 里的
 * 排除名单），手机端没有这个设置入口，这里不做排除。
 */
export type MobileMutualFriendMeta = {
    lastFetchedAt: string | null;
    optedOut: boolean;
    totalCount: number | null;
};

export type MobileMutualFriendsSnapshot = {
    /** 缓存里出现过的好友 id（抓取目标）。 */
    friendIds: string[];
    /** friendId → 共同好友 id（无向、去重、已去掉自环 / 非法 id）。 */
    neighborsById: Map<string, string[]>;
    metaById: Map<string, MobileMutualFriendMeta>;
};

export type MobileMutualFriendsCoverage = {
    friendCount: number;
    fetchedCount: number;
    unavailableCount: number;
    lastFetchedAt: string | null;
};

export type MobileMutualFriendRow = {
    userId: string;
    label: string;
    iconUrl: string;
};

function emptySnapshot(): MobileMutualFriendsSnapshot {
    return {
        friendIds: [],
        neighborsById: new Map(),
        metaById: new Map()
    };
}

/** 原始快照输出 → 列表口径（桌面仓储 + 图谱构建的合并规则）。 */
export function buildMobileMutualFriendsSnapshot(
    output: MutualGraphSnapshotOutput | null | undefined
): MobileMutualFriendsSnapshot {
    const snapshot = emptySnapshot();
    if (!output) {
        return snapshot;
    }

    const friendIds: string[] = [];
    const seenFriendIds = new Set<string>();
    for (const rawId of output.friendIds ?? []) {
        const friendId = normalizeMutualFriendId(rawId);
        if (!friendId || seenFriendIds.has(friendId)) {
            continue;
        }
        seenFriendIds.add(friendId);
        friendIds.push(friendId);
    }
    snapshot.friendIds = friendIds;

    const neighborSets = new Map<string, Set<string>>();
    const addNeighbor = (from: string, to: string) => {
        const existing = neighborSets.get(from);
        if (existing) {
            existing.add(to);
            return;
        }
        neighborSets.set(from, new Set([to]));
    };
    const seenEdges = new Set<string>();
    for (const link of output.links ?? []) {
        const friendId = normalizeMutualFriendId(link?.friendId);
        const mutualId = normalizeMutualFriendId(link?.mutualId);
        if (!friendId || !mutualId) {
            continue;
        }
        if (
            !isValidMutualFriendId(friendId) ||
            !isValidMutualFriendId(mutualId)
        ) {
            continue;
        }
        if (friendId === mutualId) {
            // 自环：桌面 `target.id === source.id` 时直接跳过。
            continue;
        }
        const edgeKey = [friendId, mutualId].sort().join('__');
        if (seenEdges.has(edgeKey)) {
            continue;
        }
        seenEdges.add(edgeKey);
        addNeighbor(friendId, mutualId);
        addNeighbor(mutualId, friendId);
    }
    for (const [friendId, ids] of neighborSets) {
        snapshot.neighborsById.set(friendId, [...ids]);
    }

    for (const row of output.meta ?? []) {
        const friendId = normalizeMutualFriendId(row?.friendId);
        if (!friendId) {
            continue;
        }
        snapshot.metaById.set(friendId, {
            lastFetchedAt: String(row.lastFetchedAt ?? '') || null,
            optedOut: Boolean(row.optedOut),
            totalCount:
                typeof row.totalCount === 'number' &&
                Number.isFinite(row.totalCount)
                    ? row.totalCount
                    : null
        });
    }

    return snapshot;
}

/** 某个好友的共同好友数量（桌面节点 `mutualCount` 口径）。 */
export function mobileMutualFriendCount(
    snapshot: MobileMutualFriendsSnapshot,
    friendId: string
): number {
    const id = normalizeMutualFriendId(friendId);
    if (!id) {
        return 0;
    }
    const totalCount = snapshot.metaById.get(id)?.totalCount;
    if (typeof totalCount === 'number' && Number.isFinite(totalCount)) {
        return totalCount;
    }
    return snapshot.neighborsById.get(id)?.length ?? 0;
}

/** 某个好友的 meta（没有就是「没抓过」）。 */
export function mobileMutualFriendMeta(
    snapshot: MobileMutualFriendsSnapshot,
    friendId: string
): MobileMutualFriendMeta | null {
    const id = normalizeMutualFriendId(friendId);
    return id ? (snapshot.metaById.get(id) ?? null) : null;
}

/**
 * 某个好友的共同好友列表（按展示名排序，名字缺失回退 id）。
 *
 * 标签表来自**当前视角账号**的名册（聚焦副号时是副号自己的名册）——
 * 拿活跃账号的名册会让整张列表退化成 `usr_xxxx`（桌面同口径）。
 */
export function mobileMutualFriendRows(
    snapshot: MobileMutualFriendsSnapshot,
    friendId: string,
    friendsById: FriendRosterById
): MobileMutualFriendRow[] {
    const id = normalizeMutualFriendId(friendId);
    const neighborIds = id ? (snapshot.neighborsById.get(id) ?? []) : [];
    return neighborIds
        .map((userId) => {
            const friend = friendsById[userId];
            return {
                userId,
                label:
                    String(friend?.displayName ?? '').trim() ||
                    String(friend?.username ?? '').trim() ||
                    userId,
                iconUrl: String(friend?.iconUrl ?? '')
            };
        })
        .sort(
            (left, right) =>
                left.label.localeCompare(right.label) ||
                left.userId.localeCompare(right.userId)
        );
}

/** 覆盖率（桌面 `buildMutualFriendsCoverage` 口径，按当前名册逐个好友统计）。 */
export function buildMobileMutualFriendsCoverage(
    snapshot: MobileMutualFriendsSnapshot,
    rosterFriendIds: readonly string[]
): MobileMutualFriendsCoverage {
    const coverage: MobileMutualFriendsCoverage = {
        friendCount: 0,
        fetchedCount: 0,
        unavailableCount: 0,
        lastFetchedAt: null
    };
    let latestFetchedTime = Number.NEGATIVE_INFINITY;

    for (const rawId of rosterFriendIds) {
        const friendId = normalizeMutualFriendId(rawId);
        if (!isValidMutualFriendId(friendId)) {
            continue;
        }
        coverage.friendCount += 1;

        const meta = snapshot.metaById.get(friendId);
        if (!meta) {
            continue;
        }
        if (meta.optedOut) {
            coverage.unavailableCount += 1;
        }
        if (!meta.lastFetchedAt) {
            continue;
        }
        coverage.fetchedCount += 1;
        const fetchedTime = Date.parse(meta.lastFetchedAt);
        if (Number.isFinite(fetchedTime) && fetchedTime > latestFetchedTime) {
            latestFetchedTime = fetchedTime;
            coverage.lastFetchedAt = meta.lastFetchedAt;
        }
    }

    return coverage;
}

/** 抓取是否仍在跑（running / cancelling）。 */
export function isMobileMutualGraphFetchActive(
    status: MutualGraphFetchState | null | undefined
): boolean {
    return status === 'running' || status === 'cancelling';
}
