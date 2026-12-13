import { LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { focusMobileAccountScope } from '../../runtime/mobileAccountScopeController';
import { MobileAvatar } from '../MobileAvatar';
import type { MobileAccountBoundLockReason } from './mobileAccountBoundRoutes';
import { MobileAccountMark } from './MobileAccountMark';
import { useMobileAccountScope } from './useMobileAccountScope';

/**
 * 账号绑定页面的锁定态（聚合态 / 聚焦副号）。
 *
 * 与桌面 `AccountBoundPageGate` 同一分工：锁定时外壳**不渲染页面**，
 * 页面主体的 hooks 全部不跑，改渲染这里 —— 不给假按钮，也不显示别的账号的数据。
 *
 * 快捷选择：列出账号（头像 + 名字 + 当前标记），点一下就聚焦该账号；
 * 聚焦当前会话账号后页面立刻可用。
 */
export function MobileAccountBoundLockedState({
    reason,
    className
}: {
    reason: MobileAccountBoundLockReason;
    className?: string;
}) {
    const { t } = useTranslation('mobile');
    const { accounts, identitiesById, focusedUserId } = useMobileAccountScope();

    return (
        <div
            data-mobile-account-bound-locked={reason}
            className={cn(
                'mobile-scroll flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-6 py-8',
                className
            )}
        >
            <span className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full">
                <LockIcon className="size-6" />
            </span>
            <div className="flex max-w-sm flex-col items-center gap-1.5 text-center">
                <h2 className="text-base font-semibold">
                    {t(`accounts.bound.${reason}_title`)}
                </h2>
                <p className="text-muted-foreground text-sm leading-relaxed">
                    {t(`accounts.bound.${reason}_hint`)}
                </p>
            </div>
            <div className="flex w-full max-w-sm flex-col gap-2">
                {accounts.map((account) => {
                    const identity = identitiesById[account.userId];
                    return (
                        <button
                            key={account.userId}
                            type="button"
                            onClick={() =>
                                focusMobileAccountScope(account.userId)
                            }
                            aria-pressed={focusedUserId === account.userId}
                            className={cn(
                                'border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left',
                                'active:bg-[var(--state-pressed-surface)]',
                                focusedUserId === account.userId &&
                                    'bg-[var(--state-selected-surface)]'
                            )}
                        >
                            <MobileAvatar
                                imageUrl={account.iconUrl}
                                name={account.displayName}
                                className="size-8"
                            />
                            <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                <span className="truncate text-sm font-medium">
                                    {account.displayName}
                                </span>
                                {identity ? (
                                    <MobileAccountMark
                                        identity={identity}
                                        size={14}
                                        label={account.displayName}
                                    />
                                ) : null}
                            </span>
                            {account.isCurrent ? (
                                <span className="border-border text-muted-foreground shrink-0 rounded-full border px-2 py-0.5 text-[10px] leading-none">
                                    {t('accounts.scope.current')}
                                </span>
                            ) : null}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
