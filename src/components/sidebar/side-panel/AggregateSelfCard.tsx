import { ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { accountSlotCssVar } from '@/components/accounts/AccountSigil';
import { AggregateAvatar } from '@/components/accounts/AggregateAvatar';
import { openAggregateIdentityPanel } from '@/components/accounts/aggregateIdentityPanelStore';
import { AggregateStream } from '@/components/accounts/AggregateStream';
import { aggregateStreamSeedFromIds } from '@/components/accounts/aggregateStreamFrame';
import { useDecorationHover } from '@/components/ProfileDecorations';
import { cn } from '@/lib/utils';
import type {
    AccountIdentity,
    AccountRecord
} from '@/shared/accounts/identity';

/** 铭牌底色：槽位色压到半透明，铺在卡片右侧底层时不抢文字。 */
function nameplateStops(slots: readonly number[]): string {
    const hues = slots.length > 0 ? slots : [1];
    return hues
        .map(
            (slot) =>
                `color-mix(in oklab, ${accountSlotCssVar(slot)} 42%, transparent)`
        )
        .join(', ');
}

export type AggregateSelfCardProps = {
    /** 参与合流的在线账号（≥2）。 */
    accounts: readonly AccountRecord[];
    identitiesById: Record<string, AccountIdentity>;
    /** 侧栏装扮开关：关掉后不出头像框 / 铭牌（与聚焦态自卡同一组开关）。 */
    showAvatarFrame: boolean;
    showNameplate: boolean;
};

/**
 * 合流态聚合卡：与聚焦态自账号卡同构的单张卡（头像 + 标题行 + 副行）。
 *
 * 全部内容都是「聚合」视觉，不露任何真实身份：
 * - 头像：N 个账号色叠成的合流花结 + N 色熔成的锥形渐变环（头像框）；
 * - 标题：变动字符流（真实 ID 的占位，每 120ms 换 1/4 字符）；
 * - 铭牌：N 个账号色熔成的横向渐变带（与 ProfileNameplate 同款蒙版）；
 * - 副行：在线账号数 + 未读合计（真实数据，可加总）。
 *
 * 头像与标题都打开「聚合身份」面板；聚合态的自账号动作本来就不可用
 * （动作要绑定账号身份），所以这里没有聚焦态那样的状态下拉。
 */
export function AggregateSelfCard({
    accounts,
    identitiesById,
    showAvatarFrame,
    showNameplate
}: AggregateSelfCardProps) {
    const { t } = useTranslation();
    const decorationHover = useDecorationHover();

    const slots = accounts.map(
        (account) => identitiesById[account.userId]?.slot ?? 1
    );
    const seed = aggregateStreamSeedFromIds(
        accounts.map((account) => account.userId)
    );
    const unreadTotal = accounts.reduce(
        (total, account) => total + (account.unreadNotificationCount ?? 0),
        0
    );
    const onlineLine = t('accounts.aggregate.card.online', {
        count: accounts.length
    });
    const subline =
        unreadTotal > 0
            ? `${onlineLine} · ${t('accounts.summary.unread', { count: unreadTotal })}`
            : onlineLine;
    const openLabel = t('accounts.aggregate.card.open');

    return (
        <div
            className="vrcx-0-side-panel-self flex shrink-0 items-center pt-4 pr-1.5 pb-2 pl-0.5"
            {...decorationHover.hoverProps}
        >
            <div
                role="group"
                aria-label={t('accounts.aggregate.label')}
                data-self-aggregate=""
                data-self-aggregate-count={accounts.length}
                className="relative isolate mr-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5"
            >
                {showNameplate ? (
                    <span
                        aria-hidden="true"
                        className="aggregate-nameplate pointer-events-none absolute inset-y-0.5 right-0 -z-10 w-2/3 overflow-hidden rounded-[inherit]"
                    >
                        <span
                            className={cn(
                                'absolute inset-0 transition-opacity duration-200 motion-reduce:transition-none',
                                decorationHover.active
                                    ? 'opacity-100'
                                    : 'opacity-50'
                            )}
                            style={{
                                backgroundImage: `linear-gradient(90deg, ${nameplateStops(slots)})`
                            }}
                        />
                    </span>
                ) : null}
                <button
                    type="button"
                    data-self-aggregate-avatar=""
                    aria-label={openLabel}
                    className="focus-visible:ring-ring shrink-0 cursor-pointer rounded-full outline-none focus-visible:ring-2"
                    onClick={openAggregateIdentityPanel}
                >
                    <AggregateAvatar
                        slots={slots}
                        size={40}
                        frame={showAvatarFrame}
                    />
                </button>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <button
                        type="button"
                        data-self-aggregate-title=""
                        aria-label={openLabel}
                        className="focus-visible:ring-ring text-content-tertiary flex min-w-0 cursor-pointer items-center gap-0.5 rounded-md text-left outline-none focus-visible:ring-2"
                        onClick={openAggregateIdentityPanel}
                    >
                        <span className="text-content-primary min-w-0 truncate text-sm leading-5 font-medium">
                            <AggregateStream seed={seed} length={12} />
                        </span>
                        <ChevronRightIcon className="size-3.5 shrink-0" />
                    </button>
                    <div className="text-content-secondary flex h-4 min-w-0 items-center text-xs leading-4">
                        <span className="min-w-0 truncate">{subline}</span>
                    </div>
                </div>
            </div>
        </div>
    );
}
