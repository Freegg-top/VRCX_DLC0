import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { AccountIdentity } from '@/shared/accounts/identity';
import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../../state/mobileAccountScopeStore';
import {
    normalizeScopeUserId,
    resolveMobileAccountScopeMode,
    type MobileAccountScopeMode
} from './mobileAccountScopeModel';

/**
 * 账号范围的读取入口（聚合 / 聚焦 / 单账号）。
 *
 * 只读 store 镜像，不触发 IO：水合与轮询由外壳（`MobileShell`）常驻负责。
 */
export type MobileAccountScope = {
    mode: MobileAccountScopeMode;
    /** 多账号 UI 是否可见（总开关开 + 账号数 ≥ 2）。 */
    multiAccountUi: boolean;
    accounts: MobileScopeAccount[];
    order: string[];
    identitiesById: Record<string, AccountIdentity>;
    focusedUserId: string | null;
    focusedAccount: MobileScopeAccount | null;
    /** 正在提供会话的账号（聚焦它 = 走主会话原路径）。 */
    activeAccount: MobileScopeAccount | null;
    activeUserId: string;
    /** 账号是否在线（决定「没有在场数据」的行归哪一桶）。 */
    isOwnerOnline(ownerUserId: string): boolean;
    /** 账号是否被显式停用（同步档位 `off`；它的行一律降级为离线）。 */
    isOwnerExplicitlyOffline(ownerUserId: string): boolean;
};

export function useMobileAccountScope(): MobileAccountScope {
    const {
        accounts,
        order,
        identitiesById,
        multiAccountEnabled,
        focusedUserId
    } = useMobileAccountScopeStore(
        useShallow((state) => ({
            accounts: state.accounts,
            order: state.order,
            identitiesById: state.identitiesById,
            multiAccountEnabled: state.multiAccountEnabled,
            focusedUserId: state.focusedUserId
        }))
    );
    const sessionUserId = useRuntimeStore((state) => state.auth.currentUserId);

    return useMemo(() => {
        const multiAccountUi = isMultiAccountUiVisible(
            multiAccountEnabled,
            accounts.length
        );
        const mode = resolveMobileAccountScopeMode({
            multiAccountEnabled,
            accountCount: accounts.length,
            focusedUserId
        });
        const byId = new Map(
            accounts.map((account) => [account.userId, account] as const)
        );
        const activeAccount =
            accounts.find((account) => account.isCurrent) ?? null;
        const activeUserId =
            activeAccount?.userId ?? normalizeScopeUserId(sessionUserId);
        const effectiveFocused = multiAccountUi ? focusedUserId : null;

        const isOwnerOnline = (ownerUserId: string): boolean => {
            const account = byId.get(ownerUserId);
            if (!account) {
                return false;
            }
            // 显式停用的账号：同步全停，行上留着的是旧值（桌面同口径）。
            if (account.syncMode === 'off') {
                return false;
            }
            if (ownerUserId === activeUserId) {
                return true;
            }
            // 实时 / 省电（仅定时轮询）两档都在同步：快照里的在场是 API 的权威值，
            // 按它显示，不因为「没有常驻连接」降级成离线。
            if (
                account.syncMode === 'realtime' ||
                account.syncMode === 'polling'
            ) {
                return true;
            }
            // 档位没读到（未知）：在场快照（`app__account_presence_list`）非 offline
            // 说明通道确实连着。
            return (
                account.presenceState !== 'offline' ||
                account.syncStatus === 'realtime'
            );
        };
        const isOwnerExplicitlyOffline = (ownerUserId: string): boolean =>
            byId.get(ownerUserId)?.syncMode === 'off';

        return {
            mode,
            multiAccountUi,
            accounts,
            order,
            identitiesById,
            focusedUserId: effectiveFocused,
            focusedAccount: effectiveFocused
                ? (byId.get(effectiveFocused) ?? null)
                : null,
            activeAccount,
            activeUserId,
            isOwnerOnline,
            isOwnerExplicitlyOffline
        };
    }, [
        accounts,
        focusedUserId,
        identitiesById,
        multiAccountEnabled,
        order,
        sessionUserId
    ]);
}

/** 只需要三态与「多账号 UI 是否可见」时的轻量读取（外壳的门 / 标题栏入口）。 */
export function useMobileAccountScopeMode(): {
    mode: MobileAccountScopeMode;
    multiAccountUi: boolean;
    focusedUserId: string | null;
    activeUserId: string;
    accounts: MobileScopeAccount[];
} {
    const { accounts, multiAccountEnabled, focusedUserId } =
        useMobileAccountScopeStore(
            useShallow((state) => ({
                accounts: state.accounts,
                multiAccountEnabled: state.multiAccountEnabled,
                focusedUserId: state.focusedUserId
            }))
        );
    const sessionUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const multiAccountUi = isMultiAccountUiVisible(
        multiAccountEnabled,
        accounts.length
    );
    const activeUserId =
        accounts.find((account) => account.isCurrent)?.userId ??
        normalizeScopeUserId(sessionUserId);
    return {
        mode: resolveMobileAccountScopeMode({
            multiAccountEnabled,
            accountCount: accounts.length,
            focusedUserId
        }),
        multiAccountUi,
        focusedUserId: multiAccountUi ? focusedUserId : null,
        activeUserId,
        accounts
    };
}
