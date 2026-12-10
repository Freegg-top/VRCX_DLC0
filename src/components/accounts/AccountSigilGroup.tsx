import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import type { AccountIdentity } from '@/shared/accounts/identity';

import { AccountSigil } from './AccountSigil';

export const ACCOUNT_SIGIL_GROUP_MAX = 3;

/**
 * 行尾纹章组：最多 3 枚 14px 纹章，其余折叠成 +N。
 * 展示层组件，数据由调用方给出。
 */
export function AccountSigilGroup({
    identities,
    max = ACCOUNT_SIGIL_GROUP_MAX,
    className
}: {
    identities: readonly AccountIdentity[];
    max?: number;
    className?: string;
}) {
    const { t } = useTranslation();

    if (identities.length === 0) {
        return null;
    }

    const visible = identities.slice(0, max);
    const overflow = identities.length - visible.length;
    const groupLabel = t('accounts.shared_accounts', {
        count: identities.length
    });

    return (
        <span
            data-account-sigil-group=""
            aria-label={groupLabel}
            className={cn('flex shrink-0 items-center gap-0.5', className)}
        >
            {visible.map((identity) => (
                <AccountSigil
                    key={identity.userId}
                    identity={identity}
                    size={14}
                    label={identity.abbreviation}
                />
            ))}
            {overflow > 0 ? (
                <span
                    data-account-sigil-overflow=""
                    className="text-muted-foreground text-[10px] leading-none font-medium tabular-nums"
                >
                    +{overflow}
                </span>
            ) : null}
        </span>
    );
}
