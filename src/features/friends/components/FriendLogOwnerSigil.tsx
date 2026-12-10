import { AccountSigil } from '@/components/accounts/AccountSigil';
import { useAccountIdentity } from '@/components/accounts/useAccounts';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';

/**
 * 好友日志行的账号纹章（聚合态）。
 *
 * 聚合态下每行来自某个账号自己的分表，行尾纹章让用户一眼看出「这条日志是哪个
 * 账号的」—— 与通知页 / Feed 的来源纹章同一套视觉。
 *
 * 只在聚合态（多账号 UI 可见且未聚焦）显示：聚焦态整页只有一个账号、
 * 单账号 / 总开关关时纹章没有意义，两种情况都不渲染任何 DOM。
 */
export function FriendLogOwnerSigil({
    ownerUserId,
    size = 14
}: {
    ownerUserId: string | null | undefined;
    size?: 14 | 16 | 18;
}) {
    const multiAccountUi = useMultiAccountUi();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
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
