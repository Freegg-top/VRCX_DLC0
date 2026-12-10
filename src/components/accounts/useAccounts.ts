import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';

import {
    ensureAccountRegistryLoaded,
    reloadAccountRegistry,
    startAccountSyncStatusWatch
} from '@/services/accountRegistryService';
import { ensureMultiAccountSettingsLoaded } from '@/services/multiAccountSettingsService';
import { ensureRuntimeSessionStateLoaded } from '@/services/runtimeSessionStateService';
import type {
    AccountIdentity,
    AccountRecord
} from '@/shared/accounts/identity';
import {
    selectOrderedAccounts,
    useAccountRegistryStore
} from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useRuntimeStore } from '@/state/runtimeStore';

export type UseAccountsResult = {
    accounts: AccountRecord[];
    identitiesById: Record<string, AccountIdentity>;
    focusedUserId: string | null;
    hydrated: boolean;
};

/**
 * 账号注册表的读取入口：首帧幂等载入，会话/凭据变化后重载。
 * 数据源见 services/accountRegistryService（`app__account_overview_list` + 当前会话）。
 *
 * 温备同步状态（头像图标 / tooltip 的数据源）走轻量轮询：
 * 只要有账号就订阅同一个 5 分钟定时器，全部订阅者退出后自动停表。
 *
 * 「多账号模式」总开关也在首帧幂等水合一次（shell 的 AccountRegistryHydrator
 * 常驻挂载，其余消费方只读 store 镜像）。
 */
export function useAccounts(): UseAccountsResult {
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const savedCredentialCount = useRuntimeStore(
        (state) => state.auth.savedCredentialCount
    );
    const accounts = useAccountRegistryStore(useShallow(selectOrderedAccounts));
    const identitiesById = useAccountRegistryStore(
        (state) => state.identitiesById
    );
    const hydrated = useAccountRegistryStore((state) => state.hydrated);
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const loadedRef = useRef(false);

    useEffect(() => {
        if (!loadedRef.current) {
            loadedRef.current = true;
            void ensureAccountRegistryLoaded();
            void ensureMultiAccountSettingsLoaded();
            // 运行时会话态（正在提供会话的账号 / 在线集合）同样首帧幂等水合；
            // 命令未生成时它自动回落到 store 数据，不发任何 IPC。
            void ensureRuntimeSessionStateLoaded();
            return;
        }
        void reloadAccountRegistry();
    }, [currentUserId, savedCredentialCount]);

    const hasAccounts = accounts.length > 0;
    useEffect(() => {
        if (!hydrated || !hasAccounts) {
            return undefined;
        }
        return startAccountSyncStatusWatch();
    }, [hydrated, hasAccounts]);

    return { accounts, identitiesById, focusedUserId, hydrated };
}

/** 单个账号的身份（槽位/缩写）；账号不在注册表时返回 null。 */
export function useAccountIdentity(
    userId: string | null | undefined
): AccountIdentity | null {
    return useAccountRegistryStore((state) =>
        userId ? (state.identitiesById[userId] ?? null) : null
    );
}
