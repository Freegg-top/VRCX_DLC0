import { AccountSigil } from '@/components/accounts/AccountSigil';
import { useAccountIdentity } from '@/components/accounts/useAccounts';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    resolveNotificationOwnerUserId,
    useVrcNotificationStore
} from '@/state/vrcNotificationStore';

/**
 * 通知行的账号纹章（聚合态）。
 *
 * 通知动作按「行所属账号」执行（不需要先聚焦），所以聚合视图里必须让用户
 * 一眼看到「回信会用哪个账号」—— 与 Feed 的来源列同一套纹章。
 *
 * 只在聚合态（多账号 UI 可见且未聚焦）显示：聚焦态整页只有一个账号、
 * 单账号 / 总开关关时纹章没有意义，两种情况都不渲染任何 DOM。
 */
export function NotificationOwnerSigil({
    notificationId,
    size = 14
}: {
    notificationId: string | null | undefined;
    size?: 14 | 16 | 18;
}) {
    const multiAccountUi = useMultiAccountUi();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const ownerUserId = useVrcNotificationStore((state) =>
        resolveNotificationOwnerUserId(state, notificationId)
    );
    const identity = useAccountIdentity(ownerUserId);
    const account = useAccountRegistryStore((state) =>
        ownerUserId ? (state.accountsById[ownerUserId] ?? null) : null
    );

    if (!multiAccountUi || focusedUserId || !ownerUserId || !identity) {
        return null;
    }

    return (
        <AccountSigil
            identity={identity}
            size={size}
            label={account?.displayName || account?.username || ownerUserId}
        />
    );
}
