import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { accountPresenceLine } from '@/components/accounts/accountPresenceLine';
import {
    AccountMark,
    accountSlotCssVar
} from '@/components/accounts/AccountSigil';
import { AggregateAvatar } from '@/components/accounts/AggregateAvatar';
import { useAggregateIdentityPanelStore } from '@/components/accounts/aggregateIdentityPanelStore';
import { AggregateStream } from '@/components/accounts/AggregateStream';
import {
    aggregateStreamSeedFromIds,
    hashAggregateStreamSeed
} from '@/components/accounts/aggregateStreamFrame';
import { useAccountPresences } from '@/components/accounts/useAccountPresences';
import { useAccounts } from '@/components/accounts/useAccounts';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { cn } from '@/lib/utils';
import {
    isAccountOnline,
    isAccountPresenceOnline
} from '@/shared/accounts/multiAccountMode';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle
} from '@/ui/shadcn/dialog';

function formatCount(value: number): string {
    return value.toLocaleString('en-US');
}

/** 一行成员的流种子：与聚合卡同一套哈希，不把真实 ID 写进 DOM。 */
function memberSeed(userId: string): string {
    return `mem-${hashAggregateStreamSeed(userId).toString(36)}`;
}

/**
 * 成员行的 DOM 标记键（测试 / 调试用）。
 *
 * 同样只放哈希：面板是「不展示真实 ID」的地方，data 属性也不能把 ID 漏出去。
 */
export function aggregateMemberKey(userId: string): string {
    return hashAggregateStreamSeed(`member|${userId}`).toString(36);
}

/**
 * 「聚合身份」面板：聚合卡头像 / 标题点开的合流视图。
 *
 * 面板只回答三件事：现在合流了哪些身份、它们各自的在场状态、合流后的数据量。
 * 账号一律以「标识 + 变动字符流」出现 —— 不展示显示名 / 用户名 / 真实 ID，
 * 聚合态的匿名感从卡片一直延续到这里。
 */
export function AggregateIdentityPanel() {
    const { t } = useTranslation();
    const open = useAggregateIdentityPanelStore((state) => state.open);
    const setOpen = useAggregateIdentityPanelStore((state) => state.setOpen);
    const multiAccountUi = useMultiAccountUi();
    const { accounts, identitiesById } = useAccounts();
    const presences = useAccountPresences();
    const setFocusedUserId = useAccountScopeStore(
        (state) => state.setFocusedUserId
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
    const seed = useMemo(
        () => aggregateStreamSeedFromIds(accounts.map((a) => a.userId)),
        [accounts]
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
                            <AggregateStream seed={seed} length={16} />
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
                                <span className="text-content-primary shrink-0 text-xs">
                                    <AggregateStream
                                        seed={memberSeed(account.userId)}
                                        length={8}
                                        groupSize={4}
                                    />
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
                    {(
                        [
                            [
                                'accounts.aggregate.panel.stat.accounts',
                                stats.accounts
                            ],
                            ['accounts.aggregate.panel.stat.feed', stats.feed],
                            [
                                'accounts.aggregate.panel.stat.unread',
                                stats.unread
                            ]
                        ] as const
                    ).map(([labelKey, value]) => (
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
                    ))}
                </div>
                <p className="text-muted-foreground px-1.5 text-[11px] leading-4">
                    {t('accounts.aggregate.panel.hidden_hint')}
                </p>
            </DialogContent>
        </Dialog>
    );
}
