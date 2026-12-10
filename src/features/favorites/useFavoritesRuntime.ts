import { useMemo } from 'react';

import { useCurrentInviteContext } from '@/lib/useCurrentInviteContext';
import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    resolveFavoritesTargetUserIdFrom,
    resolveFavoritesTargetUserSnapshotFrom
} from '@/state/favoriteStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

export function useFavoritesRuntime() {
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentUserSnapshot = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot
    );
    const runtimeCurrentLocation = useRuntimeStore(
        (state) => state.gameState.currentLocation
    );
    const runtimeCurrentDestination = useRuntimeStore(
        (state) => state.gameState.currentDestination
    );
    const isGameRunning = useRuntimeStore(
        (state) => state.gameState.isGameRunning
    );
    const normalizedCurrentUserId = currentUserId ?? '';
    const gameState = useMemo(
        () => ({
            currentLocation: runtimeCurrentLocation,
            currentDestination: runtimeCurrentDestination,
            isGameRunning
        }),
        [isGameRunning, runtimeCurrentDestination, runtimeCurrentLocation]
    );
    const {
        currentInviteLocation,
        canInviteFromCurrentLocation,
        canSendInvite
    } = useCurrentInviteContext();

    // 收藏页的目标账号（多账号）：聚焦态 = 聚焦账号，聚合态 / 单账号 = 会话账号。
    // 订阅的四个 store 覆盖了判据的全部输入（聚焦 / 总开关 / 账号数 / 会话镜像），
    // 任一变化都会重算 —— 页面随后按新账号重新取数。
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const multiAccountEnabled = useMultiAccountStore((state) => state.enabled);
    const accountCount = useAccountRegistryStore(
        (state) => state.accounts.length
    );
    const focusedAccount = useAccountRegistryStore((state) =>
        focusedUserId ? state.accountsById[focusedUserId] : undefined
    );
    const sessionActiveUserId = useRuntimeSessionStateStore(
        (state) => state.activeAccountUserId
    );
    const sessionHydrated = useRuntimeSessionStateStore(
        (state) => state.hydrated
    );
    const sessionSource = useRuntimeSessionStateStore((state) => state.source);
    // 会话账号：后端会话镜像已水合就用镜像（会话轮换），否则回落运行时登录态 ——
    // 与 runtimeSessionStateStore 的读取规则保持一致。
    const sessionUserId =
        sessionHydrated && sessionSource === 'command'
            ? (sessionActiveUserId ?? '')
            : normalizedCurrentUserId;
    const targetUserId = resolveFavoritesTargetUserIdFrom({
        multiAccountUi: isMultiAccountUiVisible(
            multiAccountEnabled,
            accountCount
        ),
        focusedUserId,
        sessionUserId
    });
    const targetUserSnapshot = useMemo(
        () =>
            resolveFavoritesTargetUserSnapshotFrom({
                account: focusedAccount,
                sessionSnapshot: currentUserSnapshot,
                sessionUserId,
                targetUserId
            }),
        [currentUserSnapshot, focusedAccount, sessionUserId, targetUserId]
    );

    return {
        canBoop: currentUserSnapshot?.isBoopingEnabled === true,
        canInviteFromCurrentLocation,
        canSendInvite,
        currentAvatarId: currentUserSnapshot?.currentAvatar || '',
        currentEndpoint,
        currentInviteLocation,
        currentUserId: normalizedCurrentUserId,
        currentUserSnapshot,
        gameState,
        targetUserId,
        targetUserSnapshot
    };
}
