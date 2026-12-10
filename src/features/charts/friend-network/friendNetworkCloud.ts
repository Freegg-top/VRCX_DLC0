// 「好友的好友」云端预测行（移植自旧版 VRCX-src\src\views\FriendNetwork\friendNetworkCloud.js）。
//
// 官方反查（`users/{id}/mutuals/friends`）只能回答「TA 是我哪些好友的好友」，
// 目标关闭共同好友显示（403/404）时永远拿不到结果。云端同处关系
// （`/v1/connections/{friendId}`）给出的是「谁和这位好友同房过」——同处次数越多，
// 越可能是 TA 的好友，所以作为**预测行**并入查询结果，并明确标注来源。
//
// 云端行永远不与官方行混在一起：官方行在前、云端行在后，各自挂来源徽标。

import type { CloudMutualFallbackRow } from '@/services/dlcxMutualFallback';

import type { FriendNetworkPoolUser } from './friendNetworkPool';

/** 云端预测依据：同处次数 + 最后一次同处时间。 */
export type FriendNetworkCloudPrediction = {
    count: number;
    lastSeen: string;
};

/** 查询结果行：来源必须是 `official` 或 `cloud` 之一，界面据此挂徽标。 */
export type FriendNetworkResultUser = FriendNetworkPoolUser & {
    source: 'official' | 'cloud';
    cloudPrediction?: FriendNetworkCloudPrediction;
};

function normalizeId(value: unknown): string {
    return String(value ?? '')
        .trim()
        .toLowerCase();
}

/**
 * 把官方查询结果标成 `official` 来源（保持池子里的 joinCount / lastSeen / isOwner）。
 */
export function markOfficialRows(
    rows: readonly FriendNetworkPoolUser[]
): FriendNetworkResultUser[] {
    return rows.map((row) => ({ ...row, source: 'official' }));
}

/**
 * 构建云端预测行。
 *
 * 排除：已是好友的玩家、官方结果里已经出现的玩家、被选中的好友本人、隔离名单里的玩家。
 * 隔离名单不可知时（调用方传 null / 不传）返回空数组 —— fail-closed，
 * 绝不因为名单读不到就把隔离玩家放出来。
 */
export function buildCloudPredictionRows(
    cloudRows: readonly CloudMutualFallbackRow[] | null | undefined,
    {
        isolatedIds,
        knownFriendIds = new Set<string>(),
        officialRows = [],
        selectedFriendId = ''
    }: {
        isolatedIds: Set<string> | null;
        knownFriendIds?: ReadonlySet<string>;
        officialRows?: readonly FriendNetworkPoolUser[];
        selectedFriendId?: string;
    }
): FriendNetworkResultUser[] {
    if (!cloudRows || !isolatedIds) {
        return [];
    }
    const excludedIds = new Set(
        [...knownFriendIds, ...officialRows.map((row) => row.userId)].map(
            normalizeId
        )
    );
    const selectedId = normalizeId(selectedFriendId);
    if (selectedId) {
        excludedIds.add(selectedId);
    }
    const seenIds = new Set<string>();
    const rows: FriendNetworkResultUser[] = [];
    for (const row of cloudRows) {
        const userId = normalizeId(row?.id);
        if (
            !userId ||
            seenIds.has(userId) ||
            excludedIds.has(userId) ||
            isolatedIds.has(userId) ||
            isolatedIds.has(String(row?.id || ''))
        ) {
            continue;
        }
        seenIds.add(userId);
        const count = Number(row?.coSeenCount);
        rows.push({
            userId,
            displayName: String(row?.displayName || userId),
            joinCount: 0,
            lastSeen: '',
            isOwner: false,
            source: 'cloud',
            cloudPrediction: {
                count: Number.isFinite(count) ? Math.max(0, count) : 0,
                lastSeen: String(row?.lastSeen || '')
            }
        });
    }
    return rows.sort(
        (left, right) =>
            (right.cloudPrediction?.count ?? 0) -
                (left.cloudPrediction?.count ?? 0) ||
            (right.cloudPrediction?.lastSeen || '').localeCompare(
                left.cloudPrediction?.lastSeen || ''
            )
    );
}
