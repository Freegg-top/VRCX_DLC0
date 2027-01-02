import { CheckCheckIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { accountPresenceLine } from '@/components/accounts/accountPresenceLine';
import {
    AccountMark,
    accountSlotCssVar
} from '@/components/accounts/AccountSigil';
import { AggregateAvatar } from '@/components/accounts/AggregateAvatar';
import { useAggregateIdentityPanelStore } from '@/components/accounts/aggregateIdentityPanelStore';
import { hashAggregateStreamSeed } from '@/components/accounts/aggregateStreamFrame';
import { DemoAccountBadge } from '@/components/accounts/DemoAccountBadge';
import { useAccountPresences } from '@/components/accounts/useAccountPresences';
import { useAccounts } from '@/components/accounts/useAccounts';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { cn } from '@/lib/utils';
import { markAllNotificationsSeenWithFeedback } from '@/services/notificationMarkAllSeenService';
import { openVrcNotificationCenter } from '@/services/vrcNotificationService';
import {
    DEMO_ACCOUNT_BUILD_ENABLED,
    isDemoAccountUserId
} from '@/shared/accounts/demoAccount';
import {
    isAccountOnline,
    isAccountPresenceOnline
} from '@/shared/accounts/multiAccountMode';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Spinner } from '@/ui/shadcn/spinner';

function formatCount(value: number): string {
    return value.toLocaleString('en-US');
}

type AggregateStatCell = {
    labelKey: string;
    value: number;
    /** 统计格可点时（未读 → 打开通知中心）的动作与可读名。 */
    action?: { label: string; onClick: () => void };
};

/**
 * 成员行的 DOM 标记键（测试 / 调试用）。
 *
 * 只放哈希：面板是合流视图，data 属性不把真实 ID 漏进 DOM。
 */
export function aggregateMemberKey(userId: string): string {
    return hashAggregateStreamSeed(`member|${userId}`).toString(36);
}

/** 账号的可见名：显示名 → 用户名 → userId（注册表记录可能只有 ID）。 */
function accountName(account: {
    displayName?: string | null;
    username?: string | null;
    userId: string;
}): string {
    return account.displayName || account.username || account.userId;
}

/**
 * 「聚合身份」面板：聚合卡头像 / 标题点开的合流视图。
 *
 * 面板只回答三件事：现在合流了哪些身份、它们各自的在场状态、合流后的数据量。
 * 账号以「标识 + 真实显示名」出现 —— 合流后要能一眼认出是谁，
 * 真实 ID 仍不外泄（data 属性只放哈希）。
 */
export function AggregateIdentityPanel() {
    const { t } = useTranslation();
    const open = useAggregateIdentityPanelStore((state) => state.open);
    const setOpen = useAggregateIdentityPanelStore((state) => state.setOpen);
    const multiAccountUi = useMultiAccountUi();
    const { accounts: registeredAccounts, identitiesById } = useAccounts();
    const presences = useAccountPresences();
    const setFocusedUserId = useAccountScopeStore(
        (state) => state.setFocusedUserId
    );
    // 示例账号只在内部测试构建里提供：官方构建不出现在聚合视图与成员列表里。
    const accounts = useMemo(
        () =>
            DEMO_ACCOUNT_BUILD_ENABLED
                ? registeredAccounts
                : registeredAccounts.filter(
                      (account) => !isDemoAccountUserId(account.userId)
                  ),
        [registeredAccounts]
    );

    const onlineAccounts = useMemo(
        () =>
            accounts.filter(
                (account) =>
                    isAccountOnline(account) ||
                    isAccountPresenceOnline(presences[account.userId])
            ),
        [accounts, presences]
    );
    const slots = useMemo(
        () =>
            onlineAccounts.map(
                (account) => identitiesById[account.userId]?.slot ?? 1
            ),
        [identitiesById, onlineAccounts]
    );
    const stats = useMemo(
        () => ({
            accounts: accounts.length,
            feed: accounts.reduce(
                (total, account) => total + (account.feedCount ?? 0),
                0
            ),
            unread: accounts.reduce(
                (total, account) =>
                    total + (account.unreadNotificationCount ?? 0),
                0
            )
        }),
        [accounts]
    );
    const isMarkingAllRead = useVrcNotificationStore(
        (state) => state.markAllSeenProgress !== null
    );
    const statCells: AggregateStatCell[] = [
        {
            labelKey: 'accounts.aggregate.panel.stat.accounts',
            value: stats.accounts
        },
        { labelKey: 'accounts.aggregate.panel.stat.feed', value: stats.feed },
        {
            labelKey: 'accounts.aggregate.panel.stat.unread',
            value: stats.unread,
            // 数字出现的地方就要有入口：未读格点开通知中心。
            action: {
                label: t('accounts.aggregate.panel.open_notifications', {
                    count: stats.unread
                }),
                onClick: openVrcNotificationCenter
            }
        }
    ];
    const markAllReadLabel = isMarkingAllRead
        ? t('side_panel.notification_center.marking_all_read')
        : t('accounts.aggregate.panel.mark_all_read');

    function markAllRead() {
        void markAllNotificationsSeenWithFeedback(
            t(
                'host.vrc_notification_center.toast.failed_to_mark_notifications_as_seen'
            )
        );
    }

    // 总开关关 / 没有账号时面板没有内容可看（也进不来：聚合卡不渲染）。
    if (!multiAccountUi || accounts.length === 0) {
        return null;
    }

    const hairlineStops = (slots.length > 0 ? slots : [1])
        .map(accountSlotCssVar)
        .join(', ');

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent
                data-aggregate-identity-panel=""
                className="gap-3 p-4 sm:max-w-md"
            >
                <div className="flex items-center gap-3 pr-6">
                    <AggregateAvatar slots={slots} size={56} />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <DialogTitle>
                            {t('accounts.aggregate.panel.title')}
                        </DialogTitle>
                        <DialogDescription className="text-xs">
                            {t('accounts.aggregate.panel.subtitle', {
                                count: accounts.length
                            })}
                        </DialogDescription>
                        <div className="text-content-primary pt-0.5 text-xs">
                            {accounts.map(accountName).join(' · ')}
                        </div>
                    </div>
                </div>
                {/* 合流光谱：把参与合流的账号色首尾相接成一道发丝线 */}
                <span
                    aria-hidden="true"
                    className="h-px w-full shrink-0 rounded-full"
                    style={{
                        backgroundImage: `linear-gradient(90deg, ${hairlineStops})`
                    }}
                />
                <div className="flex flex-col gap-1">
                    <span className="text-muted-foreground px-1.5 text-[11px] leading-4 font-medium">
                        {t('accounts.aggregate.panel.members')}
                    </span>
                    {accounts.map((account) => {
                        const identity = identitiesById[account.userId];
                        const presence = presences[account.userId] ?? null;
                        const online =
                            isAccountOnline(account) ||
                            isAccountPresenceOnline(presence);
                        // 在场文案优先；契约还没给这一行时按注册表的在线态兜底
                        // （不能因为没有 presence 快照就把在线账号写成「离线」）。
                        const stateText =
                            accountPresenceLine(t, presence) ??
                            t(
                                online
                                    ? 'accounts.aggregate.presence.online'
                                    : 'accounts.aggregate.presence.offline'
                            );
                        return (
                            <div
                                key={account.userId}
                                data-aggregate-member={aggregateMemberKey(
                                    account.userId
                                )}
                                className={cn(
                                    'flex items-center gap-2.5 rounded-md px-1.5 py-1.5',
                                    online ? '' : 'opacity-60'
                                )}
                            >
                                {identity ? (
                                    <AccountMark
                                        identity={identity}
                                        size={16}
                                        label={identity.abbreviation}
                                    />
                                ) : (
                                    <span className="size-4 shrink-0" />
                                )}
                                <span className="text-content-primary flex min-w-0 shrink-0 items-center gap-1 truncate text-xs">
                                    {accountName(account)}
                                    {isDemoAccountUserId(account.userId) ? (
                                        <DemoAccountBadge />
                                    ) : null}
                                </span>
                                <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                                    {stateText}
                                </span>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    data-aggregate-member-focus={aggregateMemberKey(
                                        account.userId
                                    )}
                                    className="text-muted-foreground hover:text-foreground shrink-0"
                                    onClick={() => {
                                        setFocusedUserId(account.userId);
                                        setOpen(false);
                                    }}
                                >
                                    {t('accounts.aggregate.panel.focus')}
                                </Button>
                            </div>
                        );
                    })}
                </div>
                <div className="grid grid-cols-3 gap-2">
                    {statCells.map(({ labelKey, value, action }) =>
                        action ? (
                            <button
                                key={labelKey}
                                type="button"
                                data-aggregate-stat-unread=""
                                aria-label={action.label}
                                title={action.label}
                                className="border-border-subtle focus-visible:ring-ring flex flex-col gap-0.5 rounded-md border px-2.5 py-1.5 text-left outline-none hover:bg-(--state-hover-surface) focus-visible:ring-2"
                                onClick={action.onClick}
                            >
                                <span className="text-muted-foreground text-[11px] leading-4">
                                    {t(labelKey)}
                                </span>
                                <span className="text-sm leading-5 font-medium tabular-nums">
                                    {formatCount(value)}
                                </span>
                            </button>
                        ) : (
                            <div
                                key={labelKey}
                                className="border-border-subtle flex flex-col gap-0.5 rounded-md border px-2.5 py-1.5"
                            >
                                <span className="text-muted-foreground text-[11px] leading-4">
                                    {t(labelKey)}
                                </span>
                                <span className="text-sm leading-5 font-medium tabular-nums">
                                    {formatCount(value)}
                                </span>
                            </div>
                        )
                    )}
                </div>
                {/* 可见的「全部已读」：聚合态 = 跨全部账号，与上面的未读合计同范围 */}
                <div className="flex items-center justify-end gap-2">
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        data-aggregate-mark-all-read=""
                        disabled={isMarkingAllRead || stats.unread === 0}
                        onClick={markAllRead}
                    >
                        {isMarkingAllRead ? (
                            <Spinner className="size-3.5" />
                        ) : (
                            <CheckCheckIcon className="size-3.5" />
                        )}
                        {markAllReadLabel}
                    </Button>
                </div>
                <p className="text-muted-foreground px-1.5 text-[11px] leading-4">
                    {t('accounts.aggregate.panel.hidden_hint')}
                </p>
            </DialogContent>
        </Dialog>
    );
}
