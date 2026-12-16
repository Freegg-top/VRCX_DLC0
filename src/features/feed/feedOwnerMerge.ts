import {
    getFeedRowCreatedAtMs,
    isFeedMutualType,
    normalizeFeedId,
    resolveFeedUserId
} from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';
import { extractFileId } from '@/shared/utils/fileUtils';

/**
 * 合流态跨账号归并：同一件事被两个账号各记了一行时，只留一行。
 *
 * 窗口分两档，取实测落库时差的余量（同一事件的 `created_at` 两端相差 0.02s–24s）：
 * - WS 驱动（GPS / Online / Offline / Status）两端几乎同时到，实测秒级 → 120s；
 * - 轮询驱动（Avatar / Bio / GroupChange）两端各按自己的轮询节奏发现，实测可差
 *   几分钟 → 30min。
 * 窗口只用来区分「同一次变化」与「先后两次变化」，所以按采集方式分档而不是按类型
 * 重要性分档。
 */
const REALTIME_MERGE_WINDOW_MS = 120_000;
const POLLED_MERGE_WINDOW_MS = 30 * 60_000;

type MergeCandidate = {
    index: number;
    key: string;
    owner: string;
    row: FeedRow;
    timeMs: number;
};

type CandidatePair = {
    a: MergeCandidate;
    b: MergeCandidate;
    distance: number;
};

type MergeGroup = {
    members: MergeCandidate[];
    owners: Set<string>;
};

/** 头像图按 file id 归一：两端记下的地址形态可能不同（缩略图 / 原图 / 版本段）。 */
function avatarImageKey(row: FeedRow) {
    const url = normalizeFeedId(
        row?.currentAvatarThumbnailImageUrl || row?.currentAvatarImageUrl
    );
    return extractFileId(url) || url;
}

/**
 * 「同一件事」的语义键（类型 + 用户 + 变化后的值）。
 *
 * 空串 = 不可归并：共同好友四类按账号各自解释（同一个 A 在两个账号里的关系不同），
 * 未知类型没有可比的「变化后的值」，用户 id 解析不出来也无从证明是同一个人。
 */
function feedRowEventKey(row: FeedRow): string {
    const type = normalizeFeedId(row?.type);
    if (isFeedMutualType(type)) {
        return '';
    }
    const userId = resolveFeedUserId(row);
    if (!userId) {
        return '';
    }

    switch (type) {
        case 'GPS':
        case 'Online':
        case 'Offline':
            // 两端都拿不到位置（都为空）也算同一件事。
            return `${type}|${userId}|${normalizeFeedId(row?.location)}`;
        case 'Status':
            return `${type}|${userId}|${normalizeFeedId(row?.status)}|${normalizeFeedId(row?.statusDescription)}`;
        case 'Avatar':
            return `${type}|${userId}|${avatarImageKey(row)}`;
        case 'Bio':
            return `${type}|${userId}|${normalizeFeedId(row?.bio)}`;
        case 'GroupChange':
            // location 列承载 groupId；joined / left 必须一致。
            return `${type}|${userId}|${normalizeFeedId(row?.location)}|${normalizeFeedId(row?.changeType)}`;
        default:
            return '';
    }
}

function resolveMergeWindowMs(row: FeedRow) {
    const type = normalizeFeedId(row?.type);
    return type === 'Avatar' || type === 'Bio' || type === 'GroupChange'
        ? POLLED_MERGE_WINDOW_MS
        : REALTIME_MERGE_WINDOW_MS;
}

/** 同一语义键、跨账号、落在窗口内的候选配对，按时间距离升序（贪心从最近的开始）。 */
function collectCandidatePairs(candidates: MergeCandidate[]): CandidatePair[] {
    const byKey = new Map<string, MergeCandidate[]>();
    for (const candidate of candidates) {
        const bucket = byKey.get(candidate.key);
        if (bucket) {
            bucket.push(candidate);
        } else {
            byKey.set(candidate.key, [candidate]);
        }
    }

    const pairs: CandidatePair[] = [];
    for (const bucket of byKey.values()) {
        if (bucket.length < 2) {
            continue;
        }
        const ordered = [...bucket].sort(
            (left, right) =>
                left.timeMs - right.timeMs || left.index - right.index
        );
        const windowMs = resolveMergeWindowMs(ordered[0].row);
        for (let left = 0; left < ordered.length; left += 1) {
            for (let right = left + 1; right < ordered.length; right += 1) {
                const distance = ordered[right].timeMs - ordered[left].timeMs;
                // 按时间升序排过：再往后只会更远，超窗即可收手。
                if (distance > windowMs) {
                    break;
                }
                // 同账号的两行是先后两件事，永远不归并。
                if (ordered[left].owner === ordered[right].owner) {
                    continue;
                }
                pairs.push({
                    a: ordered[left],
                    b: ordered[right],
                    distance
                });
            }
        }
    }

    // 同距离按输入顺序决胜，保证结果稳定可复现。
    return pairs.sort(
        (left, right) =>
            left.distance - right.distance ||
            left.a.index - right.a.index ||
            left.b.index - right.b.index
    );
}

/** 贪心成组：每行只进一组，组内账号不重复（三个账号记下同一件事时合成一行）。 */
function groupCandidates(pairs: CandidatePair[]): MergeGroup[] {
    const groups: MergeGroup[] = [];
    const groupOf = new Map<MergeCandidate, MergeGroup>();

    for (const { a, b } of pairs) {
        const groupA = groupOf.get(a);
        const groupB = groupOf.get(b);

        if (groupA && groupB) {
            if (groupA === groupB) {
                continue;
            }
            // 两组账号有重叠时并组会违反「组内账号不重复」，保持各自独立。
            if ([...groupB.owners].some((owner) => groupA.owners.has(owner))) {
                continue;
            }
            for (const member of groupB.members) {
                groupA.members.push(member);
                groupA.owners.add(member.owner);
                groupOf.set(member, groupA);
            }
            groupB.members = [];
            continue;
        }

        const group = groupA ?? groupB;
        if (!group) {
            const created: MergeGroup = {
                members: [a, b],
                owners: new Set([a.owner, b.owner])
            };
            groups.push(created);
            groupOf.set(a, created);
            groupOf.set(b, created);
            continue;
        }

        const free = groupA ? b : a;
        if (group.owners.has(free.owner)) {
            continue;
        }
        group.members.push(free);
        group.owners.add(free.owner);
        groupOf.set(free, group);
    }

    return groups.filter((group) => group.members.length > 1);
}

/**
 * 把两个账号各自记下的同一件事合成一行（纯函数，无 React / IO）。
 *
 * - 代表行取组内**最早**的那行：行操作仍以它的 `ownerUserId` 执行，行内容（时间、
 *   rowId 等）也不变，所以输出仍与输入一样按时间倒序。
 * - `ownerUserIds` = 代表账号在前，其余账号按时间升序，来源列据此画多枚纹章。
 * - 没有可归并的行时原样返回入参（同一个引用），单账号 / 旧数据零开销。
 */
export function mergeFeedRowsAcrossOwners(rows: readonly FeedRow[]): FeedRow[] {
    const owners = new Set<string>();
    const candidates: MergeCandidate[] = [];

    rows.forEach((row, index) => {
        const owner = normalizeFeedId(row?.ownerUserId);
        if (owner) {
            owners.add(owner);
        }
        // 没有账号归属的行（单账号 / 旧数据）不参与归并，否则会凭空少一行。
        const key = owner ? feedRowEventKey(row) : '';
        if (!key) {
            return;
        }
        candidates.push({
            index,
            key,
            owner,
            row,
            timeMs: getFeedRowCreatedAtMs(row)
        });
    });

    // 只有一个账号（或全是旧数据）时不存在跨账号重复：原样返回，引用都不换。
    if (owners.size < 2) {
        return rows as FeedRow[];
    }

    const groups = groupCandidates(collectCandidatePairs(candidates));
    if (!groups.length) {
        return rows as FeedRow[];
    }

    const replaced = new Map<number, FeedRow>();
    const dropped = new Set<number>();
    for (const group of groups) {
        const ordered = [...group.members].sort(
            (left, right) =>
                left.timeMs - right.timeMs || left.index - right.index
        );
        const [representative, ...others] = ordered;
        replaced.set(representative.index, {
            ...representative.row,
            ownerUserIds: [
                representative.owner,
                ...others.map((member) => member.owner)
            ]
        });
        for (const member of others) {
            dropped.add(member.index);
        }
    }

    const merged: FeedRow[] = [];
    rows.forEach((row, index) => {
        if (dropped.has(index)) {
            return;
        }
        merged.push(replaced.get(index) ?? row);
    });
    return merged;
}
