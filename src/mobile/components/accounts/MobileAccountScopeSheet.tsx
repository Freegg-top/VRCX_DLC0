import { CheckIcon, PlusIcon, XIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { cn } from '@/lib/utils';
import { SOLID_USER_STATUS_DOT_CLASS_NAMES } from '@/shared/utils/friendStatus';

import { enterMobileAccountAddMode } from '../../runtime/mobileAccountAddController';
import {
    focusMobileAccountScope,
    hydrateMobileAccountScope,
    restoreMobileMergedScope
} from '../../runtime/mobileAccountScopeController';
import type { MobileScopeAccount } from '../../state/mobileAccountScopeStore';
import { MobileAvatar } from '../MobileAvatar';
import { accountSlotCssVar, MobileAccountMark } from './MobileAccountMark';
import { useMobileAccountScope } from './useMobileAccountScope';

/** 账号在场 → 状态点类名（`app__account_presence_list` 的三态）。 */
function presenceDotClassName(
    state: MobileScopeAccount['presenceState']
): string {
    return state === 'offline'
        ? SOLID_USER_STATUS_DOT_CLASS_NAMES.offline
        : SOLID_USER_STATUS_DOT_CLASS_NAMES.active;
}

function presenceLabelKey(state: MobileScopeAccount['presenceState']): string {
    return `accounts.scope.presence_${state}`;
}

function UnreadBadge({ count }: { count: number | null }) {
    if (!count || count <= 0) {
        return null;
    }
    return (
        <span className="bg-primary text-primary-foreground inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] leading-none font-semibold">
            {count > 99 ? '99+' : count}
        </span>
    );
}

function AggregateRow({
    count,
    selected,
    onSelect
}: {
    count: number;
    selected: boolean;
    onSelect: () => void;
}) {
    const { t } = useTranslation('mobile');
    return (
        <button
            type="button"
            onClick={onSelect}
            aria-pressed={selected}
            data-mobile-scope-row="aggregate"
            className={cn(
                'flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left',
                'active:bg-[var(--state-pressed-surface)]',
                selected && 'bg-[var(--state-selected-surface)]'
            )}
        >
            <span className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                {count}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-base font-medium">
                    {t('accounts.scope.aggregate_title')}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                    {t('accounts.scope.aggregate_subtitle', { count })}
                </span>
            </span>
            {selected ? (
                <CheckIcon className="text-foreground size-5 shrink-0" />
            ) : null}
        </button>
    );
}

function AccountRow({
    account,
    focused,
    onSelect
}: {
    account: MobileScopeAccount;
    focused: boolean;
    onSelect: () => void;
}) {
    const { t } = useTranslation('mobile');
    const { identitiesById } = useMobileAccountScope();
    const identity = identitiesById[account.userId];
    // 没有常驻连接的账号在场恒为「离线」；把同步档位一并写出来，避免把
    // 「省电轮询中」误读成「账号掉线」。
    const modeHint =
        account.isCurrent ||
        account.syncMode === 'realtime' ||
        account.syncMode === null
            ? ''
            : t(`accounts.scope.mode_${account.syncMode}`);
    const details = [
        t(presenceLabelKey(account.presenceState)),
        modeHint
    ].filter(Boolean);

    return (
        <button
            type="button"
            onClick={onSelect}
            aria-pressed={focused}
            data-mobile-scope-row={account.userId}
            className={cn(
                'flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left',
                'active:bg-[var(--state-pressed-surface)]',
                focused && 'bg-[var(--state-selected-surface)]'
            )}
        >
            <span
                className="flex shrink-0 rounded-full p-0.5"
                style={{
                    backgroundColor: identity
                        ? accountSlotCssVar(identity.slot)
                        : 'transparent'
                }}
            >
                <MobileAvatar
                    imageUrl={account.iconUrl}
                    name={account.displayName}
                    statusDotClassName={presenceDotClassName(
                        account.presenceState
                    )}
                    className="size-10 [&>span]:border-0"
                />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-base font-medium">
                        {account.displayName}
                    </span>
                    {identity ? (
                        <MobileAccountMark
                            identity={identity}
                            size={14}
                            label={account.displayName}
                        />
                    ) : null}
                    {account.isCurrent ? (
                        <span className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                            {t('accounts.scope.current')}
                        </span>
                    ) : null}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                    {details.join(' · ')}
                </span>
            </span>
            <UnreadBadge count={account.unreadNotificationCount} />
            {focused ? (
                <CheckIcon className="text-foreground size-5 shrink-0" />
            ) : null}
        </button>
    );
}

/**
 * 账号切换抽屉（底部）。
 *
 * 最上面是「聚合（全部账号）」，下面列各账号（头像、名称、在线状态、未读数、
 * 当前账号标记）。点账号 = 聚焦该账号；再点一次已聚焦的账号 = 回到合流
 * （与桌面 `toggleFocus` 同口径）。
 *
 * 切换是**会话内**的：聚焦不落库，冷启动回到默认（活跃账号）。
 * 打开时重新水合一次账号列表（未读数 / 在线状态 / 新增账号）。
 */
export function MobileAccountScopeSheet({
    open,
    onClose
}: {
    open: boolean;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const { accounts, mode, focusedUserId } = useMobileAccountScope();
    const navigate = useNavigate();

    useEffect(() => {
        if (open) {
            void hydrateMobileAccountScope();
        }
    }, [open]);

    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, onClose]);

    if (!open) {
        return null;
    }

    return (
        <div className="fixed inset-0 z-50 flex flex-col justify-end">
            <button
                type="button"
                aria-label={t('common.close')}
                onClick={onClose}
                className="absolute inset-0 bg-black/50"
            />
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('accounts.scope.sheet_title')}
                data-mobile-account-scope-sheet=""
                className="bg-background border-border relative z-10 flex max-h-[82%] min-h-0 flex-col rounded-t-2xl border-t shadow-lg"
                style={{ paddingBottom: 'var(--mobile-safe-bottom)' }}
            >
                <span
                    aria-hidden="true"
                    className="bg-muted-foreground/30 mx-auto mt-2 h-1 w-10 shrink-0 rounded-full"
                />
                <header className="flex shrink-0 items-center justify-between gap-2 px-4 py-2">
                    <h2 className="text-base font-semibold">
                        {t('accounts.scope.sheet_title')}
                    </h2>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={t('common.close')}
                        className="text-foreground flex size-11 items-center justify-center rounded-full hover:bg-[var(--state-hover-surface)] active:bg-[var(--state-pressed-surface)]"
                    >
                        <XIcon className="size-5" />
                    </button>
                </header>
                <div className="mobile-scroll min-h-0 flex-1 px-2 pb-2">
                    <AggregateRow
                        count={accounts.length}
                        selected={mode !== 'focused'}
                        onSelect={() => {
                            restoreMobileMergedScope();
                            onClose();
                        }}
                    />
                    <p className="text-muted-foreground px-3 pt-3 pb-1 text-xs font-medium">
                        {t('accounts.scope.accounts_title', {
                            count: accounts.length
                        })}
                    </p>
                    {accounts.map((account) => (
                        <AccountRow
                            key={account.userId}
                            account={account}
                            focused={focusedUserId === account.userId}
                            onSelect={() => {
                                if (focusedUserId === account.userId) {
                                    restoreMobileMergedScope();
                                } else {
                                    focusMobileAccountScope(account.userId);
                                }
                                onClose();
                            }}
                        />
                    ))}
                    <div className="border-border mt-2 border-t pt-2">
                        <button
                            type="button"
                            data-mobile-scope-add=""
                            onClick={() => {
                                onClose();
                                enterMobileAccountAddMode();
                                navigate('/login');
                            }}
                            className="text-foreground flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left active:bg-[var(--state-pressed-surface)]"
                        >
                            <span className="border-border text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-full border border-dashed">
                                <PlusIcon className="size-5" />
                            </span>
                            <span className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate text-base font-medium">
                                    {t('accounts.add.entry')}
                                </span>
                                <span className="text-muted-foreground truncate text-xs">
                                    {t('accounts.add.entry_hint')}
                                </span>
                            </span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
