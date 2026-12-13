import { LayersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import type { AccountSlot } from '@/shared/accounts/identity';

import { MobileAvatar } from '../MobileAvatar';
import { accountSlotCssVar } from './MobileAccountMark';
import { useMobileAccountScope } from './useMobileAccountScope';

/**
 * 合流标记：把参与合流的账号色熔成一道锥形渐变环。
 *
 * 刻意不用任何真实头像 —— 聚合态不露身份，头像只留色与形（与桌面
 * `AggregateAvatar` 同一取向，手机端收成 28px 的一枚环 + 层叠图标）。
 */
function AggregateScopeAvatar({ slots }: { slots: readonly number[] }) {
    const hues = slots.length ? slots.slice(0, 6) : [1];
    const stops = hues.map(
        (slot, index) =>
            `${accountSlotCssVar(slot)} ${((360 / hues.length) * index).toFixed(2)}deg`
    );
    stops.push(`${accountSlotCssVar(hues[0])} 360deg`);
    return (
        <span
            aria-hidden="true"
            className="relative flex size-7 shrink-0 items-center justify-center rounded-full"
            style={{
                backgroundImage: `conic-gradient(from -90deg, ${stops.join(', ')})`
            }}
        >
            <span className="bg-background flex size-6 items-center justify-center rounded-full">
                <LayersIcon className="text-muted-foreground size-3.5" />
            </span>
        </span>
    );
}

/**
 * 标题栏的账号入口。
 *
 * - 单账号 / 多账号总开关关：**不渲染**（不给单账号用户添噪音）；
 * - 聚合态：显示「合流」标记；
 * - 聚焦态：显示该账号头像 + 槽位色环。
 *
 * 触控目标 44px；点开底部抽屉（`MobileAccountScopeSheet`）。
 */
export function MobileAccountScopeButton({ onOpen }: { onOpen: () => void }) {
    const { t } = useTranslation('mobile');
    const { multiAccountUi, mode, focusedAccount, accounts, identitiesById } =
        useMobileAccountScope();

    if (!multiAccountUi) {
        return null;
    }

    const aggregate = mode !== 'focused';
    const identity = focusedAccount
        ? identitiesById[focusedAccount.userId]
        : undefined;
    const label = aggregate
        ? t('accounts.scope.button_aggregate')
        : t('accounts.scope.button_focused', {
              name: focusedAccount?.displayName ?? ''
          });

    return (
        <button
            type="button"
            onClick={onOpen}
            aria-label={label}
            aria-haspopup="dialog"
            data-mobile-account-scope={aggregate ? 'aggregate' : 'focused'}
            className={cn(
                'text-foreground hover:bg-[var(--state-hover-surface)] active:bg-[var(--state-pressed-surface)]',
                'flex size-11 items-center justify-center rounded-full'
            )}
        >
            {aggregate ? (
                <AggregateScopeAvatar
                    slots={accounts
                        .map((account) => identitiesById[account.userId]?.slot)
                        .filter(
                            (slot): slot is AccountSlot => slot !== undefined
                        )}
                />
            ) : (
                <span
                    className="flex size-7 items-center justify-center rounded-full"
                    style={{
                        backgroundColor: identity
                            ? accountSlotCssVar(identity.slot)
                            : 'var(--border)'
                    }}
                >
                    <MobileAvatar
                        imageUrl={focusedAccount?.iconUrl ?? ''}
                        name={focusedAccount?.displayName ?? ''}
                        className="size-6 [&>span]:border-0"
                    />
                </span>
            )}
        </button>
    );
}
