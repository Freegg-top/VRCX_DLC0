import { useMemo } from 'react';

import type { PresenceView } from '@/domain/friends/presence';
import {
    SECONDARY_ROSTER_ROW_FLAG,
    type FriendRecord,
    type FriendRosterById
} from '@/domain/friends/types';
import { parseLocation } from '@/shared/utils/location';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    useSecondaryFriendRosterStore,
    type SecondaryFriendPresence,
    type SecondaryFriendRow,
    type SecondaryRosterSlice
} from '@/state/secondaryFriendRosterStore';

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
    /** 账号显示顺序（决定纹章与合并的遍历顺序）。 */
    accountOrder: readonly string[];
    /** 各副账号的实时名册切片（活跃账号不在其中）。 */
    secondaryRosters: Record<string, SecondaryRosterSlice>;
    /** 账号是否在线（活跃会话 / 独立实时通道已连接）。 */
    isOwnerOnline(ownerUserId: string): boolean;
    /** 聚焦账号；null 为合流。 */
    focusedUserId: string | null;
};

const EMPTY_OWNERS: readonly string[] = [];

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 副账号行的精简在场 → 主名册的 PresenceView。
 *
 * 没有在场数据（离线账号的水合行）一律按离线归桶，但仍保留显示名 / 头像，
 * 这样合流视图里看到的是「上一次的记录」而不是一条恒离线的空行。
 */
function presenceViewOf(
    presence: SecondaryFriendPresence | null
): PresenceView {
    if (!presence || presence.kind === 'offline') {
        return { kind: 'offline' };
    }
    if (presence.kind === 'active') {
        return { kind: 'active', platform: '' };
    }
    return {
        kind: 'online',
        place: {
            location: parseLocation(presence.location ?? ''),
            travelingTo: null
        },
        platform: '',
        onlineSinceMs: null
    };
}

/**
 * 副账号行 → 合流列表可渲染的 FriendRecord。
 *
 * 档案字段组（签名 / 装扮 / 横幅 / 徽章）原样铺到合成行上：行内小字、头像框 /
 * 铭牌直接读它，资料卡也拿它当初始值（按需拉取仍会覆盖）。字段缺失就不铺，
 * 消费方按缺省展示 —— 不合成「空签名」「无装扮」这类假值。
 */
function createSecondaryFriendRow(row: SecondaryFriendRow): FriendRecord {
    return {
        id: row.userId,
        displayName: row.displayName || row.userId,
        username: '',
        tags: [],
        developerType: '',
        last_platform: '',
        ...row.profile,
        // 名册头像（Rust 契约带出；头像渲染走 userImage(iconUrl) 同款链路）。
        // 头像优先用名册缩略图，档案里的 iconUrl 只做兜底，避免行头像换成全尺寸图。
        iconUrl: row.avatarUrl || row.profile?.iconUrl || undefined,
        [SECONDARY_ROSTER_ROW_FLAG]: true,
        $presence: presenceViewOf(row.presence),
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

/** 副账号行按显示名排序（与名册 store 的兜底排序思路一致），保证顺序稳定。 */
function compareSecondaryRows(left: FriendRecord, right: FriendRecord): number {
    const nameComparison = String(left.displayName || '')
        .toLowerCase()
        .localeCompare(String(right.displayName || '').toLowerCase());
    if (nameComparison !== 0) {
        return nameComparison;
    }
    return left.id.localeCompare(right.id);
}

function bucketOf(row: FriendRecord): 'online' | 'active' | 'offline' {
    switch (row.$presence.kind) {
        case 'online':
        case 'pendingOffline':
            return 'online';
        case 'active':
            return 'active';
        default:
            return 'offline';
    }
}

function filterIds(
    ids: readonly string[],
    kept: ReadonlySet<string>
): string[] {
    return ids.filter((id) => kept.has(id));
}

/**
 * 合并名册：活跃账号的内存名册（富字段）+ 各副账号的实时名册行。
 *
 * - 同一好友被多账号共有时只出一行：在线账号 > 离线账号，同优先级内活跃账号优先、
 *   其余按账号顺序；显示行取优先 owner 的那一行（含它的 presence）。
 * - 行按真实 presence 分桶；没有在场数据的行归 OFFLINE 组。
 * - 聚焦态：直接取该账号自己的行（保留 presence），不再回退「合成简行」。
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
    secondaryRosters,
    isOwnerOnline,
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

    // 聚焦非活跃账号：只看它自己的名册行（保留实时 presence），不下发纹章。
    if (focused) {
        return buildFocusedRoster(secondaryRosters[focused]);
    }

    // friendId → 归属账号（按账号显示顺序）。
    const ownersByFriend = new Map<string, string[]>();
    for (const ownerUserId of ownerOrder) {
        const friendIds =
            ownerUserId === activeUserId
                ? Object.keys(friendsById)
                : Object.keys(secondaryRosters[ownerUserId]?.rowsById ?? {});
        for (const friendId of friendIds) {
            const owners = ownersByFriend.get(friendId);
            if (owners) {
                owners.push(ownerUserId);
            } else {
                ownersByFriend.set(friendId, [ownerUserId]);
            }
        }
    }

    // 显示行归属优先级：在线账号 > 离线账号；同优先级内活跃账号优先，其余按账号顺序。
    const priorityOrder = [...ownerOrder].sort((left, right) => {
        const leftOnline = isOwnerOnline(left) ? 0 : 1;
        const rightOnline = isOwnerOnline(right) ? 0 : 1;
        if (leftOnline !== rightOnline) {
            return leftOnline - rightOnline;
        }
        if (left === activeUserId) {
            return -1;
        }
        if (right === activeUserId) {
            return 1;
        }
        return ownerOrder.indexOf(left) - ownerOrder.indexOf(right);
    });

    const mergedFriendsById: FriendRosterById = {};
    const secondaryRows: FriendRecord[] = [];
    const activeKept = new Set<string>();
    for (const [friendId, owners] of ownersByFriend) {
        const displayOwner = priorityOrder.find((ownerUserId) =>
            owners.includes(ownerUserId)
        );
        if (!displayOwner) {
            continue;
        }
        if (displayOwner === activeUserId && friendsById[friendId]) {
            mergedFriendsById[friendId] = friendsById[friendId];
            activeKept.add(friendId);
            continue;
        }
        const row = secondaryRosters[displayOwner]?.rowsById[friendId];
        if (!row) {
            continue;
        }
        const synthesized = createSecondaryFriendRow(row);
        mergedFriendsById[friendId] = synthesized;
        secondaryRows.push(synthesized);
    }
    secondaryRows.sort(compareSecondaryRows);

    // 活跃账号的行沿用它自己名册的桶顺序（已按好友编号 / 名字排好），
    // 副账号行按显示名追加在各自桶的后面。
    const mergedOnlineIds = filterIds(onlineIds, activeKept);
    const mergedActiveIds = filterIds(activeIds, activeKept);
    const mergedOfflineIds = filterIds(offlineIds, activeKept);
    for (const row of secondaryRows) {
        const bucket = bucketOf(row);
        if (bucket === 'online') {
            mergedOnlineIds.push(row.id);
        } else if (bucket === 'active') {
            mergedActiveIds.push(row.id);
        } else {
            mergedOfflineIds.push(row.id);
        }
    }
    const mergedOrderedIds = [
        ...mergedOnlineIds,
        ...mergedActiveIds,
        ...mergedOfflineIds
    ];

    // 归属：按账号顺序列出真正拥有该好友的账号（活跃账号以内存名册为准）。
    const ownersByFriendId: Record<string, readonly string[]> = {};
    for (const friendId of mergedOrderedIds) {
        const owners = ownersByFriend.get(friendId) ?? EMPTY_OWNERS;
        ownersByFriendId[friendId] = owners.length ? owners : EMPTY_OWNERS;
    }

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

/** 聚焦某个副账号：整份名册按真实 presence 分桶（没有在场数据的归离线）。 */
function buildFocusedRoster(
    slice: SecondaryRosterSlice | undefined
): MergedFriendRoster {
    const friendsById: FriendRosterById = {};
    const onlineIds: string[] = [];
    const activeIds: string[] = [];
    const offlineIds: string[] = [];
    const rows = Object.values(slice?.rowsById ?? {})
        .map(createSecondaryFriendRow)
        .sort(compareSecondaryRows);
    for (const row of rows) {
        friendsById[row.id] = row;
        const bucket = bucketOf(row);
        if (bucket === 'online') {
            onlineIds.push(row.id);
        } else if (bucket === 'active') {
            activeIds.push(row.id);
        } else {
            offlineIds.push(row.id);
        }
    }
    return {
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds: [...onlineIds, ...activeIds, ...offlineIds],
        ownersByFriendId: null,
        isMerged: false
    };
}

/**
 * 合并名册选择器（好友侧栏的数据源）。
 *
 * 输入是活跃账号的现有名册（引用稳定）+ 副账号的实时名册切片，
 * 输出按账号视角合并后的统一形状；全部输入引用不变时返回同一个对象，
 * 避免实时事件引发整列表重渲染。
 */
export function useMergedFriendRoster(
    active: MergedRosterActiveSource
): MergedFriendRoster {
    const registryOrder = useAccountRegistryStore((state) => state.order);
    const accountsById = useAccountRegistryStore((state) => state.accountsById);
    const secondaryRosters = useSecondaryFriendRosterStore(
        (state) => state.rostersByOwner
    );
    const realtimeEnabledByUserId = useAccountRealtimeStore(
        (state) => state.enabledByUserId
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

    /**
     * 账号是否在线（决定同一好友多账号共有时显示谁的那一行）。
     *
     * - 活跃会话账号：主通道在线，恒 true；
     * - 副账号：显式写过的开关优先（false = 离线）；镜像未水合时以注册表的
     *   通道状态为准（`syncStatus === 'realtime'` = 独立实时通道在线）。
     */
    const isOwnerOnline = useMemo(
        () =>
            (ownerUserId: string): boolean => {
                if (ownerUserId === activeUserId) {
                    return true;
                }
                const enabled = realtimeEnabledByUserId[ownerUserId];
                if (enabled === false) {
                    return false;
                }
                if (enabled === true) {
                    return true;
                }
                return accountsById[ownerUserId]?.syncStatus === 'realtime';
            },
        [accountsById, activeUserId, realtimeEnabledByUserId]
    );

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
                secondaryRosters,
                isOwnerOnline,
                focusedUserId
            }),
        [
            accountOrder,
            activeIds,
            activeUserId,
            focusedUserId,
            friendsById,
            isOwnerOnline,
            offlineIds,
            onlineIds,
            orderedFriendIds,
            secondaryRosters
        ]
    );
}
