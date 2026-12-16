import { AccountSigil } from '@/components/accounts/AccountSigil';
import { normalizeFeedId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';
import type {
    AccountIdentity,
    AccountRecord
} from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';

type OwnerSigilEntry = {
    ownerUserId: string;
    identity: AccountIdentity;
};

function resolveOwnerLabel(
    account: AccountRecord | undefined,
    ownerUserId: string
) {
    return account?.displayName || account?.username || ownerUserId;
}

/**
 * 归并行的纹章列表：每个**有身份**的账号一枚，去重后按槽位升序。
 *
 * 按槽位排而不是按 `ownerUserIds` 的顺序排：纹章的左右次序只跟账号色轮走，
 * 不随「哪一行是代表行」变化，用户看到的排列才稳定。
 */
function resolveOwnerSigils(
    ownerUserIds: readonly string[],
    identitiesById: Record<string, AccountIdentity>
): OwnerSigilEntry[] {
    const seen = new Set<string>();
    const entries: OwnerSigilEntry[] = [];

    for (const rawOwnerUserId of ownerUserIds) {
        const ownerUserId = normalizeFeedId(rawOwnerUserId);
        if (!ownerUserId || seen.has(ownerUserId)) {
            continue;
        }
        seen.add(ownerUserId);
        const identity = identitiesById[ownerUserId];
        if (identity) {
            entries.push({ ownerUserId, identity });
        }
    }

    return entries.sort(
        (left, right) => left.identity.slot - right.identity.slot
    );
}

/**
 * 来源列单元格：按行的 `ownerUserId` 渲染 14px 账号纹章。
 * 旧数据（无 ownerUserId）或账号不在注册表时留空。
 *
 * 跨账号归并出来的行（`ownerUserIds` ≥ 2）并排画每个账号的纹章。
 */
export function FeedRowOwnerSigil({ row }: { row: FeedRow }) {
    const identitiesById = useAccountRegistryStore(
        (state) => state.identitiesById
    );
    const accountsById = useAccountRegistryStore((state) => state.accountsById);
    const ownerUserId = normalizeFeedId(row?.ownerUserId);
    const mergedOwnerUserIds = row?.ownerUserIds ?? [];

    if (mergedOwnerUserIds.length >= 2) {
        const sigils = resolveOwnerSigils(mergedOwnerUserIds, identitiesById);
        if (!sigils.length) {
            return null;
        }

        return (
            <div className="flex items-center gap-0.5">
                {sigils.map((sigil) => (
                    <AccountSigil
                        key={sigil.ownerUserId}
                        identity={sigil.identity}
                        size={14}
                        label={resolveOwnerLabel(
                            accountsById[sigil.ownerUserId],
                            sigil.ownerUserId
                        )}
                    />
                ))}
            </div>
        );
    }

    const identity = ownerUserId ? (identitiesById[ownerUserId] ?? null) : null;
    if (!ownerUserId || !identity) {
        return null;
    }

    return (
        <AccountSigil
            identity={identity}
            size={14}
            label={resolveOwnerLabel(accountsById[ownerUserId], ownerUserId)}
        />
    );
}
