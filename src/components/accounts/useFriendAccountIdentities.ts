import { useMemo } from 'react';

import type { FriendOwnersByUserId } from '@/shared/accounts/friendRosterIndex';
import type { AccountIdentity } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';

import { useMultiAccountUi } from './useMultiAccountMode';

/** 空结果常量：保持引用稳定，避免下游 memo 失效。 */
const EMPTY_IDENTITIES: AccountIdentity[] = [];
const EMPTY_OWNERS: readonly string[] = [];

export type FriendAccountIdentitiesInput = {
    friendId: string | null | undefined;
    /** 账号显示顺序（决定纹章顺序）。 */
    order: readonly string[];
    identitiesById: Record<string, AccountIdentity>;
    /** 好友归属索引镜像：friendId → 归属账号 userId 列表。 */
    ownersByUserId: FriendOwnersByUserId;
    /**
     * 内存名册已就绪时的活跃账号 id；未就绪为 null。
     * 活跃账号的归属以内存名册为准（增删好友立即生效），不回退到索引快照。
     */
    liveActiveUserId: string | null;
    /** 该好友是否在活跃账号的内存名册里。 */
    isLiveActiveFriend: boolean;
};

/**
 * 某个好友的真实归属账号身份（按账号 order 保序、去重）。
 *
 * 数据源：accountRegistryStore 的好友归属索引（各账号 `friend_log_current` 快照）
 * + 活跃账号的内存名册。索引缺失该好友时返回空数组（不显示纹章）。
 */
export function resolveFriendAccountIdentities({
    friendId,
    order,
    identitiesById,
    ownersByUserId,
    liveActiveUserId,
    isLiveActiveFriend
}: FriendAccountIdentitiesInput): AccountIdentity[] {
    const normalizedFriendId =
        typeof friendId === 'string' ? friendId.trim() : '';
    if (!normalizedFriendId) {
        return EMPTY_IDENTITIES;
    }
    const owners = ownersByUserId[normalizedFriendId] ?? EMPTY_OWNERS;
    const identities: AccountIdentity[] = [];
    for (const userId of order) {
        const identity = identitiesById[userId];
        if (!identity) {
            continue;
        }
        if (liveActiveUserId && userId === liveActiveUserId) {
            // 活跃账号：内存名册是权威来源，索引里的快照可能滞后。
            if (isLiveActiveFriend) {
                identities.push(identity);
            }
            continue;
        }
        if (owners.includes(userId)) {
            identities.push(identity);
        }
    }
    return identities;
}

/**
 * 好友行尾/好友列表「账号」列共用的纹章组数据（真实归属）。
 *
 * 只在合流态显示：聚焦态下该列没有意义（当前只看一个账号），
 * 单账号 / 「多账号模式」总开关关时更不可能存在共友 ——
 * 这些情况都返回空数组，避免误导。
 */
export function useFriendAccountIdentities(
    friendId: string | null | undefined
): AccountIdentity[] {
    const order = useAccountRegistryStore((state) => state.order);
    const identitiesById = useAccountRegistryStore(
        (state) => state.identitiesById
    );
    const multiAccountUi = useMultiAccountUi();
    const ownersByUserId = useAccountRegistryStore(
        (state) => state.friendOwnersByUserId
    );
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    // 活跃账号名册在内存里：loadStatus 就绪后才是可信的实时归属。
    const liveActiveUserId = useFriendRosterStore((state) =>
        state.loadStatus === 'ready' ? state.currentUserId : null
    );
    const isLiveActiveFriend = useFriendRosterStore((state) =>
        friendId ? Boolean(state.friendsById[friendId]) : false
    );

    return useMemo(() => {
        if (!multiAccountUi || focusedUserId) {
            return EMPTY_IDENTITIES;
        }
        return resolveFriendAccountIdentities({
            friendId,
            order,
            identitiesById,
            ownersByUserId,
            liveActiveUserId,
            isLiveActiveFriend
        });
    }, [
        focusedUserId,
        friendId,
        identitiesById,
        isLiveActiveFriend,
        liveActiveUserId,
        multiAccountUi,
        order,
        ownersByUserId
    ]);
}

/**
 * 由「归属账号 id 列表」直接解析纹章身份（合并名册的行尾纹章数据源）。
 *
 * 与 useFriendAccountIdentities 的差别只在归属来源：这里的 owners 来自
 * 合并名册本身（与实际渲染的行同源），不必再回查归属索引快照。
 * 同样只在合流态给出身份：聚焦态 / 单账号 / 总开关关返回空数组。
 */
export function useAccountIdentitiesByOwners(
    owners: readonly string[] | null | undefined
): AccountIdentity[] {
    const order = useAccountRegistryStore((state) => state.order);
    const identitiesById = useAccountRegistryStore(
        (state) => state.identitiesById
    );
    const multiAccountUi = useMultiAccountUi();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);

    return useMemo(() => {
        if (
            !owners ||
            owners.length === 0 ||
            !multiAccountUi ||
            focusedUserId
        ) {
            return EMPTY_IDENTITIES;
        }
        const identities: AccountIdentity[] = [];
        for (const userId of order) {
            const identity = identitiesById[userId];
            if (identity && owners.includes(userId)) {
                identities.push(identity);
            }
        }
        return identities;
    }, [focusedUserId, identitiesById, multiAccountUi, order, owners]);
}
