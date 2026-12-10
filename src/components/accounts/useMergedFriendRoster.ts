import { useMemo } from 'react';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import type {
    FriendEntriesByOwner,
    FriendRosterFriendEntry
} from '@/shared/accounts/friendRosterIndex';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';

import { useMultiAccountUi } from './useMultiAccountMode';

/** 多账号 UI 不可见时使用的空账号顺序（引用稳定，避免 memo 失效）。 */
const EMPTY_ACCOUNT_ORDER: readonly string[] = [];

/** 活跃账号的内存名册（friendRosterStore）：字段最全的权威来源。 */
export type MergedRosterActiveSource = {
    /** 活跃账号 id（名册归属者）；未登录 / 名册未载入时为 null。 */
    activeUserId: string | null;
    friendsById: FriendRosterById;
    onlineIds: readonly string[];
    activeIds: readonly string[];
    offlineIds: readonly string[];
    orderedFriendIds: readonly string[];
};

export type MergedFriendRoster = {
    friendsById: FriendRosterById;
    onlineIds: readonly string[];
    activeIds: readonly string[];
    offlineIds: readonly string[];
    orderedFriendIds: readonly string[];
    /**
     * friendId → 归属账号 userId 列表（按账号显示顺序）。
     * 仅合流态给出：行尾纹章直接吃这份归属，不再逐行回查索引。
     * 其余路径为 null —— 行继续走 useFriendAccountIdentities（行为与今天一致）。
     */
    ownersByFriendId: Record<string, readonly string[]> | null;
    /** 合流态：多账号且未聚焦。 */
    isMerged: boolean;
};

export type BuildMergedFriendRosterInput = MergedRosterActiveSource & {
    /** 账号显示顺序（决定纹章与合成的遍历顺序）。 */
    accountOrder: readonly string[];
    /** 各账号的名册行（仅非活跃账号，活跃账号以内存名册为准）。 */
    friendEntriesByOwner: FriendEntriesByOwner;
    /** 聚焦账号；null 为合流。 */
    focusedUserId: string | null;
};

const EMPTY_OWNERS: readonly string[] = [];

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 非活跃账号独有的好友：只有显示名的「简行」。
 *
 * 没有头像 / 在线状态 / 位置 —— 一律按离线处理（进 OFFLINE 组），
 * 头像走现有组件的缺图兜底，避免把别的账号的实时状态误当成当前视角的状态。
 */
function createSimpleFriendRow(
    userId: string,
    displayName: string,
    avatarUrl?: string | null
): FriendRecord {
    return {
        id: userId,
        displayName: displayName || userId,
        username: '',
        tags: [],
        developerType: '',
        last_platform: '',
        // 名册头像（Rust 契约带出；头像渲染走 userImage(iconUrl) 同款链路）
        iconUrl: avatarUrl || undefined,
        $presence: { kind: 'offline' },
        $trustLevel: '',
        $friendNumber: 0,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: ''
    };
}

/** 合成行按显示名排序（与名册 store 的兜底排序思路一致），保证顺序稳定。 */
function compareSimpleRows(
    leftId: string,
    rightId: string,
    rowsById: FriendRosterById
): number {
    const leftName = String(rowsById[leftId]?.displayName || '').toLowerCase();
    const rightName = String(
        rowsById[rightId]?.displayName || ''
    ).toLowerCase();
    const nameComparison = leftName.localeCompare(rightName);
    if (nameComparison !== 0) {
        return nameComparison;
    }
    return leftId.localeCompare(rightId);
}

function filterIds(
    ids: readonly string[],
    kept: ReadonlySet<string>
): string[] {
    return ids.filter((id) => kept.has(id));
}

function pickFriends(
    friendsById: FriendRosterById,
    kept: ReadonlySet<string>
): FriendRosterById {
    const next: FriendRosterById = {};
    for (const [friendId, friend] of Object.entries(friendsById)) {
        if (kept.has(friendId)) {
            next[friendId] = friend;
        }
    }
    return next;
}

/**
 * 合并名册：活跃账号的内存名册（富字段）+ 各非活跃账号的名册行（简行）。
 *
 * - 去重：同一人被多账号共同好友时只出一行，活跃账号行优先（字段最全）。
 * - 简行没有实时状态 → 归入 OFFLINE 组。
 * - 聚焦态：只保留归属含聚焦账号的行；聚焦活跃账号时原样返回（零改动）。
 * - 单账号：原样返回同一批引用，不触发任何额外重渲染。
 */
export function buildMergedFriendRoster({
    activeUserId: rawActiveUserId,
    friendsById,
    onlineIds,
    activeIds,
    offlineIds,
    orderedFriendIds,
    accountOrder,
    friendEntriesByOwner,
    focusedUserId
}: BuildMergedFriendRosterInput): MergedFriendRoster {
    const activeUserId = normalizeId(rawActiveUserId);
    const focused = normalizeId(focusedUserId);
    const isMultiAccount = accountOrder.length >= 2;

    // 零改动路径：单账号，或聚焦的正是活跃账号（它本来只看自己的名册）。
    if (!isMultiAccount || (focused && focused === activeUserId)) {
        return {
            friendsById,
            onlineIds,
            activeIds,
            offlineIds,
            orderedFriendIds,
            ownersByFriendId: null,
            isMerged: false
        };
    }

    // 活跃账号不在注册表顺序里（凭据尚未落库等）时补到最前，保证它的归属不丢。
    const ownerOrder =
        activeUserId && !accountOrder.includes(activeUserId)
            ? [activeUserId, ...accountOrder]
            : accountOrder;

    // 各非活跃账号的好友 id 集合（用于归属判定）与合成行。
    const ownerFriendIds = new Map<string, Set<string>>();
    const synthesizedById: FriendRosterById = {};
    const synthesizedIds: string[] = [];
    for (const ownerUserId of ownerOrder) {
        if (ownerUserId === activeUserId) {
            continue;
        }
        const entries: readonly FriendRosterFriendEntry[] =
            friendEntriesByOwner[ownerUserId] ?? [];
        if (!entries.length) {
            continue;
        }
        const friendIds = new Set<string>();
        for (const entry of entries) {
            const friendId = normalizeId(entry?.userId);
            if (!friendId) {
                continue;
            }
            friendIds.add(friendId);
            // 活跃账号行优先；已被别的账号合成过也不重复建行。
            if (friendsById[friendId] || synthesizedById[friendId]) {
                continue;
            }
            synthesizedById[friendId] = createSimpleFriendRow(
                friendId,
                normalizeId(entry?.displayName),
                entry?.avatarUrl
            );
            synthesizedIds.push(friendId);
        }
        ownerFriendIds.set(ownerUserId, friendIds);
    }

    const mergedFriendsById: FriendRosterById = synthesizedIds.length
        ? { ...friendsById, ...synthesizedById }
        : friendsById;
    synthesizedIds.sort((leftId, rightId) =>
        compareSimpleRows(leftId, rightId, synthesizedById)
    );
    const mergedOnlineIds = [...onlineIds];
    const mergedActiveIds = [...activeIds];
    const mergedOfflineIds = [...offlineIds, ...synthesizedIds];
    const mergedOrderedIds = [
        ...mergedOnlineIds,
        ...mergedActiveIds,
        ...mergedOfflineIds
    ];

    // 归属：按账号顺序列出真正拥有该好友的账号（活跃账号以内存名册为准）。
    const ownersByFriendId: Record<string, readonly string[]> = {};
    for (const friendId of mergedOrderedIds) {
        const owners: string[] = [];
        for (const ownerUserId of ownerOrder) {
            if (ownerUserId === activeUserId) {
                if (friendsById[friendId]) {
                    owners.push(ownerUserId);
                }
                continue;
            }
            if (ownerFriendIds.get(ownerUserId)?.has(friendId)) {
                owners.push(ownerUserId);
            }
        }
        ownersByFriendId[friendId] = owners.length ? owners : EMPTY_OWNERS;
    }

    if (!focused) {
        return {
            friendsById: mergedFriendsById,
            onlineIds: mergedOnlineIds,
            activeIds: mergedActiveIds,
            offlineIds: mergedOfflineIds,
            orderedFriendIds: mergedOrderedIds,
            ownersByFriendId,
            isMerged: true
        };
    }

    // 聚焦非活跃账号：只看该账号名册里的好友（纹章在聚焦态无意义，不下发归属）。
    const kept = new Set(
        mergedOrderedIds.filter((friendId) =>
            ownersByFriendId[friendId].includes(focused)
        )
    );
    return {
        friendsById: pickFriends(mergedFriendsById, kept),
        onlineIds: filterIds(mergedOnlineIds, kept),
        activeIds: filterIds(mergedActiveIds, kept),
        offlineIds: filterIds(mergedOfflineIds, kept),
        orderedFriendIds: filterIds(mergedOrderedIds, kept),
        ownersByFriendId: null,
        isMerged: false
    };
}

/**
 * 合并名册选择器（好友侧栏的数据源）。
 *
 * 输入是活跃账号的现有名册（引用稳定），输出按账号视角合并后的统一形状；
 * 全部输入引用不变时返回同一个对象，避免实时事件引发整列表重渲染。
 */
export function useMergedFriendRoster(
    active: MergedRosterActiveSource
): MergedFriendRoster {
    const registryOrder = useAccountRegistryStore((state) => state.order);
    const friendEntriesByOwner = useAccountRegistryStore(
        (state) => state.friendEntriesByOwner
    );
    const scopeFocusedUserId = useAccountScopeStore(
        (state) => state.focusedUserId
    );
    // 多账号 UI 不可见（单账号 / 总开关关）时按单账号处理：
    // 不合并名册、不下发归属、聚焦态忽略 —— 行为与今天完全一致。
    const multiAccountUi = useMultiAccountUi();
    const accountOrder = multiAccountUi ? registryOrder : EMPTY_ACCOUNT_ORDER;
    const focusedUserId = multiAccountUi ? scopeFocusedUserId : null;
    const {
        activeUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    } = active;

    return useMemo(
        () =>
            buildMergedFriendRoster({
                activeUserId,
                friendsById,
                onlineIds,
                activeIds,
                offlineIds,
                orderedFriendIds,
                accountOrder,
                friendEntriesByOwner,
                focusedUserId
            }),
        [
            accountOrder,
            activeIds,
            activeUserId,
            focusedUserId,
            friendEntriesByOwner,
            friendsById,
            offlineIds,
            onlineIds,
            orderedFriendIds
        ]
    );
}
