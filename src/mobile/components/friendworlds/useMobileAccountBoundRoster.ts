import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { FriendRosterById } from '@/domain/friends/types';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import { useMobileAccountScopeStore } from '../../state/mobileAccountScopeStore';
import { buildMobileMergedRoster } from '../accounts/mobileAccountScopeModel';
import { useMobileAccountScope } from '../accounts/useMobileAccountScope';
import {
    resolveMobileAccountBoundOwner,
    type MobileAccountBoundOwner
} from './accountBoundScope';

/**
 * 账号绑定页面的「聚焦账号名册 + 取数账号」。
 *
 * 第 3 波的两个页面（好友的世界 / 共同好友）都要回答同一个问题：
 * **当前视角账号**（聚焦账号，单账号时就是活跃账号）的好友是谁。
 *
 * 名册取法与好友页 / 资料页完全一致（同一套 `buildMobileMergedRoster` 输入）：
 * - 单账号 / 聚焦活跃账号：原样返回活跃账号的内存名册；
 * - 聚焦副号：只看它自己的落库切片 + 第二通道实时行（切片缺失 = 空名册，绝不回退合流）；
 * - 聚合态：这两页被外壳锁住，控制器不会发命令（`owner.locked`）。
 */
export type MobileAccountBoundRoster = {
    owner: MobileAccountBoundOwner;
    /** 当前视角账号的好友（id → 行）。 */
    friendsById: FriendRosterById;
    /** 名册顺序（在线 / 活跃 / 离线）。 */
    orderedFriendIds: string[];
    /** 名册归属账号（活跃名册的 currentUserId，兜底用 scope 的活跃账号）。 */
    activeUserId: string;
    /** 活跃账号名册的载入状态。 */
    loadStatus: string;
    /** 账号范围是否已经水合完。 */
    scopeHydrated: boolean;
};

/** 多账号 UI 不可见时用的空账号顺序（引用稳定，避免 memo 失效）。 */
const EMPTY_ACCOUNT_ORDER: readonly string[] = [];

export function useMobileAccountBoundRoster(): MobileAccountBoundRoster {
    const {
        onlineIds,
        activeIds,
        offlineIds,
        friendsById,
        loadStatus,
        rosterUserId
    } = useFriendRosterStore(
        useShallow((state) => ({
            onlineIds: state.onlineIds,
            activeIds: state.activeIds,
            offlineIds: state.offlineIds,
            friendsById: state.friendsById,
            loadStatus: state.loadStatus,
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

    const owner = useMemo(
        () =>
            resolveMobileAccountBoundOwner({
                mode: scope.mode,
                focusedUserId: scope.focusedUserId,
                activeUserId
            }),
        [activeUserId, scope.focusedUserId, scope.mode]
    );

    return {
        owner,
        friendsById: merged.friendsById,
        orderedFriendIds: merged.orderedFriendIds,
        activeUserId,
        loadStatus,
        scopeHydrated
    };
}
