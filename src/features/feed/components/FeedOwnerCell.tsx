import { AccountSigil } from '@/components/accounts/AccountSigil';
import { useAccountIdentity } from '@/components/accounts/useAccounts';
import { normalizeFeedId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';

/**
 * 来源列单元格：按行的 `ownerUserId` 渲染 14px 账号纹章。
 * 旧数据（无 ownerUserId）或账号不在注册表时留空。
 */
export function FeedRowOwnerSigil({ row }: { row: FeedRow }) {
    const ownerUserId = normalizeFeedId(row?.ownerUserId);
    const identity = useAccountIdentity(ownerUserId);
    const accountName = useAccountRegistryStore((state) =>
        ownerUserId ? (state.accountsById[ownerUserId] ?? null) : null
    );

    if (!ownerUserId || !identity) {
        return null;
    }

    return (
        <AccountSigil
            identity={identity}
            size={14}
            label={
                accountName?.displayName || accountName?.username || ownerUserId
            }
        />
    );
}
