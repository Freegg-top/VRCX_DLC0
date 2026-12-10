import { useMemo, useSyncExternalStore } from 'react';

import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import type { AccountPresence } from '@/platform/tauri/bindings';
import {
    getAccountPresenceSnapshot,
    subscribeAccountPresences
} from '@/services/accountPresenceService';
import {
    isAccountOnline,
    isAccountPresenceOnline
} from '@/shared/accounts/multiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    resolveVisibleGroupInstances,
    type VisibleGroupInstances
} from './groupInstancesScope';

const EMPTY_PRESENCES: Record<string, AccountPresence> = {};

/**
 * 社交 tab「群组房间」的可见实例（按账号范围解析）。
 *
 * 纯解析在 groupInstancesScope.ts；这里只负责把 store 摆进去：
 * 多账号开关、聚焦账号、活跃账号、两个 slot 来源，以及「哪些账号在线」
 * （注册表会话态 + presence 快照，任一命中即在线）。
 *
 * presence 只**读**快照、不启动轮询：轮询由聚合自卡（useAccountPresences）
 * 负责，这里蹭它的结果 —— 单账号用户不会因为群组房间多出一次 30 秒轮询。
 */
export function useVisibleGroupInstances(): VisibleGroupInstances {
    const multiAccountUi = useMultiAccountUi();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const activeUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const activeEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const mainSlot = useRuntimeStore((state) => state.groupInstances);
    const slotsByOwner = useRuntimeStore(
        (state) => state.groupInstancesByOwner
    );
    const accounts = useAccountRegistryStore((state) => state.accounts);
    const accountOrder = useAccountRegistryStore((state) => state.order);
    const presenceSnapshot = useSyncExternalStore(
        subscribeAccountPresences,
        getAccountPresenceSnapshot,
        getAccountPresenceSnapshot
    );
    const presences = multiAccountUi ? presenceSnapshot : EMPTY_PRESENCES;

    return useMemo(
        () =>
            resolveVisibleGroupInstances({
                multiAccountUi,
                focusedUserId,
                activeUserId,
                activeEndpoint,
                mainSlot,
                slotsByOwner,
                accountOrder,
                isOwnerOnline: (ownerUserId: string) => {
                    const account = accounts.find(
                        (candidate) => candidate.userId === ownerUserId
                    );
                    return Boolean(
                        (account && isAccountOnline(account)) ||
                        isAccountPresenceOnline(presences[ownerUserId])
                    );
                }
            }),
        [
            accountOrder,
            accounts,
            activeEndpoint,
            activeUserId,
            focusedUserId,
            mainSlot,
            multiAccountUi,
            presences,
            slotsByOwner
        ]
    );
}
