import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { FriendRecord } from '@/domain/friends/types';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import { useMobileAccountScopeStore } from '../../state/mobileAccountScopeStore';
import { buildMobileMergedRoster } from '../accounts/mobileAccountScopeModel';
import { useMobileAccountScope } from '../accounts/useMobileAccountScope';
import {
    resolveProfileDataIdentity,
    resolveProfileRowOwner,
    type ProfileDataIdentity
} from './profileRowScope';

/** 多账号 UI 不可见时用的空账号顺序（引用稳定，避免 memo 失效）。 */
const EMPTY_ACCOUNT_ORDER: readonly string[] = [];

/**
 * 资料页要用的「这一行属于哪个账号」。
 *
 * 列表页（好友页）用 `buildMobileMergedRoster` 合流；资料页必须用**同一份合流结果**
 * 才能拿到与列表一致的那一行（副账号的行不在活跃账号的内存名册里），
 * 所以这里按同样的输入再算一次（纯函数、已 memo），再解析 owner 与取数身份。
 *
 * - 单账号 / 聚焦活跃账号：合流退化成活跃名册（与今天逐字节一致）；
 * - 聚焦副号：只看该账号的切片；
 * - 聚合态：显示行 + 行归属账号；owner 缺失时 `identity.ok === false`，页面拒绝。
 */
export function useProfileRowScope(userId: string): {
    friend: FriendRecord | undefined;
    identity: ProfileDataIdentity;
    /** 账号范围是否已经水合完（没水合完不猜身份）。 */
    scopeHydrated: boolean;
} {
    const { onlineIds, activeIds, offlineIds, friendsById, rosterUserId } =
        useFriendRosterStore(
            useShallow((state) => ({
                onlineIds: state.onlineIds,
                activeIds: state.activeIds,
                offlineIds: state.offlineIds,
                friendsById: state.friendsById,
                rosterUserId: state.currentUserId
            }))
        );
    const scope = useMobileAccountScope();
    const rostersByOwner = useMobileAccountScopeStore(
        (state) => state.rostersByOwner
    );
    const liveRowsByOwner = useSecondaryFriendRosterStore(
        (state) => state.rostersByOwner
    );
    const scopeHydrated = useMobileAccountScopeStore((state) => state.hydrated);

    const accountOrder = scope.multiAccountUi
        ? scope.order
        : EMPTY_ACCOUNT_ORDER;
    const activeUserId = rosterUserId || scope.activeUserId;

    const merged = useMemo(
        () =>
            buildMobileMergedRoster({
                activeUserId,
                friendsById,
                onlineIds,
                activeIds,
                offlineIds,
                orderedFriendIds: [...onlineIds, ...activeIds, ...offlineIds],
                accountOrder,
                rostersByOwner,
                liveRowsByOwner,
                isOwnerOnline: scope.isOwnerOnline,
                isOwnerExplicitlyOffline: scope.isOwnerExplicitlyOffline,
                focusedUserId: scope.focusedUserId
            }),
        [
            accountOrder,
            activeIds,
            activeUserId,
            friendsById,
            liveRowsByOwner,
            offlineIds,
            onlineIds,
            rostersByOwner,
            scope.focusedUserId,
            scope.isOwnerExplicitlyOffline,
            scope.isOwnerOnline
        ]
    );

    const friend = userId ? merged.friendsById[userId] : undefined;

    const rowOwnerUserId = useMemo(
        () =>
            resolveProfileRowOwner({
                friendId: userId,
                displayRow: friend,
                activeUserId,
                order: accountOrder,
                rostersByOwner,
                liveRowsByOwner
            }),
        [
            accountOrder,
            activeUserId,
            friend,
            liveRowsByOwner,
            rostersByOwner,
            userId
        ]
    );

    const identity = useMemo(
        () =>
            resolveProfileDataIdentity({
                mode: scope.mode,
                focusedUserId: scope.focusedUserId,
                activeUserId,
                rowOwnerUserId
            }),
        [activeUserId, rowOwnerUserId, scope.focusedUserId, scope.mode]
    );

    return { friend, identity, scopeHydrated };
}
