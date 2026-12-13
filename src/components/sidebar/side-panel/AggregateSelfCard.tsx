import { CheckCheckIcon, ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { accountSlotCssVar } from '@/components/accounts/AccountSigil';
import { AggregateAvatar } from '@/components/accounts/AggregateAvatar';
import { openAggregateIdentityPanel } from '@/components/accounts/aggregateIdentityPanelStore';
import {
    AggregateStream,
    useAggregateReducedMotion
} from '@/components/accounts/AggregateStream';
import { aggregateStreamSeedFromIds } from '@/components/accounts/aggregateStreamFrame';
import { useDecorationHover } from '@/components/ProfileDecorations';
import { cn } from '@/lib/utils';
import { markAllNotificationsSeenWithFeedback } from '@/services/notificationMarkAllSeenService';
import { openVrcNotificationCenter } from '@/services/vrcNotificationService';
import type {
    AccountIdentity,
    AccountRecord
} from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

/**
 * 装饰色浓度（槽位色压到半透明的百分比）。
 *
 * 两个值都不是「看着调」的：harness 里按最坏情况（光斑中心 + 铭牌最浓处
 * 同时压在文字下）逐槽位算过对比度，18% / 24% 时亮暗两套主题、悬停与否
 * 标题与副行都 ≥ 4.5:1（副行色见 globals.css 的聚合卡副行规则）。
 */
const BACKDROP_BLOB_STRENGTH = 18;
const NAMEPLATE_STRENGTH = 24;

/** 铭牌底色：槽位色压到半透明，铺在卡片右侧底层时不抢文字。 */
function nameplateStops(slots: readonly number[]): string {
    const hues = slots.length > 0 ? slots : [1];
    return hues
        .map(
            (slot) =>
                `color-mix(in oklab, ${accountSlotCssVar(slot)} ${NAMEPLATE_STRENGTH}%, transparent)`
        )
        .join(', ');
}

/**
 * 背景光斑的几何（卡片自身的百分比）。
 *
 * 三块椭圆错开铺满整张卡，各自用参与合流的账号色；尺寸远超卡高，
 * `closest-side` 的径向渐变只在卡片可视区里露出最亮的那一段 ——
 * 看上去是几团缓慢游走的色光，而不是一条硬边渐变。
 */
const BACKDROP_BLOBS = [
    { left: -12, top: -80, width: 66, height: 250, duration: 15000, delay: 0 },
    {
        left: 30,
        top: -98,
        width: 74,
        height: 270,
        duration: 19000,
        delay: -6000
    },
    {
        left: 60,
        top: -54,
        width: 62,
        height: 230,
        duration: 23000,
        delay: -11000
    }
] as const;

export type AggregateSelfCardProps = {
    /** 参与合流的在线账号（≥2）。 */
    accounts: readonly AccountRecord[];
    identitiesById: Record<string, AccountIdentity>;
    /** 侧栏装扮开关：关掉后不出头像框 / 铭牌（与聚焦态自卡同一组开关）。 */
    showAvatarFrame: boolean;
    showNameplate: boolean;
    /** 背景光斑（纯装饰）：简洁模式下关掉。默认开启。 */
    showBackdrop?: boolean;
};

/**
 * 合流态聚合卡：与聚焦态自账号卡同构的单张卡（头像 + 标题行 + 副行）。
 *
 * 盒模型与聚焦卡**逐层同构**（外层 / 卡片 / 头像按钮 / 文本列 / 标题行 /
 * 副行的类名与尺寸完全一致），因此切换聚焦 ↔ 聚合时下方好友列表不会上下跳。
 *
 * 全部内容都是「聚合」视觉，不露任何真实身份：
 * - 头像：N 个账号色叠成的合流花结 + N 色熔成的锥形渐变环（头像框），带克制的循环动效；
 * - 标题：变动字符流（真实 ID 的占位，高光带连续扫过整串）；
 * - 背景：N 个账号色熔成的低对比光斑，缓慢漂移；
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
    showNameplate,
    showBackdrop = true
}: AggregateSelfCardProps) {
    const { t } = useTranslation();
    const decorationHover = useDecorationHover();
    const reducedMotion = useAggregateReducedMotion();

    const slots = accounts.map(
        (account) => identitiesById[account.userId]?.slot ?? 1
    );
    const seed = aggregateStreamSeedFromIds(
        accounts.map((account) => account.userId)
    );
    // 未读合计取**全部注册表账号**（与聚合面板、与这张卡上「全部已读」实际
    // 标记的范围同源）。聚合态的批量已读跨全部账号，若这里只算在线账号，
    // 离线账号没标掉时卡片会显示 0 而面板仍有数字 —— 两处数字必须一致。
    const unreadTotal = useAccountRegistryStore((state) =>
        state.accounts.reduce(
            (total, account) => total + (account.unreadNotificationCount ?? 0),
            0
        )
    );
    const isMarkingAllRead = useVrcNotificationStore(
        (state) => state.markAllSeenProgress !== null
    );
    const onlineLine = t('accounts.aggregate.card.online', {
        count: accounts.length
    });
    const openLabel = t('accounts.aggregate.card.open');
    const unreadLabel = t('accounts.summary.unread', { count: unreadTotal });
    const openNotificationsLabel = t(
        'accounts.aggregate.card.open_notifications',
        { count: unreadTotal }
    );
    const markAllReadLabel = isMarkingAllRead
        ? t('side_panel.notification_center.marking_all_read')
        : t('accounts.aggregate.card.mark_all_read');
    const blobSlots = slots.length > 0 ? slots : [1];

    function markAllRead() {
        void markAllNotificationsSeenWithFeedback(
            t(
                'host.vrc_notification_center.toast.failed_to_mark_notifications_as_seen'
            )
        );
    }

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
                className="relative isolate mr-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 select-none"
            >
                {/* 背景：账号色光斑缓慢漂移（绝对定位，不参与布局） */}
                {showBackdrop ? (
                    <span
                        aria-hidden="true"
                        data-aggregate-backdrop=""
                        className="aggregate-backdrop pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]"
                    >
                        {BACKDROP_BLOBS.map((blob, index) => (
                            <span
                                key={index}
                                className={cn(
                                    'absolute rounded-full',
                                    !reducedMotion &&
                                        'aggregate-backdrop-blob-drift'
                                )}
                                style={{
                                    left: `${blob.left}%`,
                                    top: `${blob.top}%`,
                                    width: `${blob.width}%`,
                                    height: `${blob.height}%`,
                                    backgroundImage: `radial-gradient(closest-side, color-mix(in oklab, ${accountSlotCssVar(
                                        blobSlots[index % blobSlots.length]
                                    )} ${BACKDROP_BLOB_STRENGTH}%, transparent), transparent)`,
                                    animationDuration: `${blob.duration}ms`,
                                    animationDelay: `${blob.delay}ms`
                                }}
                            />
                        ))}
                    </span>
                ) : null}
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
                    <div className="flex min-w-0 items-center gap-1.5">
                        <button
                            type="button"
                            data-self-aggregate-title=""
                            aria-label={openLabel}
                            className="focus-visible:ring-ring text-content-tertiary flex min-w-0 cursor-pointer items-center gap-0.5 rounded-md text-left outline-none focus-visible:ring-2"
                            onClick={openAggregateIdentityPanel}
                        >
                            <span className="min-w-0 truncate text-sm leading-5 font-medium">
                                <AggregateStream seed={seed} length={12} />
                            </span>
                            <ChevronRightIcon className="size-3.5 shrink-0" />
                        </button>
                    </div>
                    <div className="text-content-secondary flex h-4 min-w-0 items-center text-xs leading-4">
                        <span className="min-w-0 truncate">{onlineLine}</span>
                        {unreadTotal > 0 ? (
                            <>
                                <span
                                    aria-hidden="true"
                                    className="shrink-0 px-1"
                                >
                                    ·
                                </span>
                                {/* 未读数可点：直接打开通知中心（数字出现的地方就要有入口） */}
                                <button
                                    type="button"
                                    data-self-aggregate-unread=""
                                    aria-label={openNotificationsLabel}
                                    title={openNotificationsLabel}
                                    className="focus-visible:ring-ring shrink-0 cursor-pointer rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2"
                                    onClick={openVrcNotificationCenter}
                                >
                                    {unreadLabel}
                                </button>
                            </>
                        ) : null}
                    </div>
                </div>
                {/* 可见的「全部已读」：聚合态 = 跨全部账号（与副行数字同范围） */}
                {unreadTotal > 0 || isMarkingAllRead ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        data-self-aggregate-mark-all-read=""
                        aria-label={markAllReadLabel}
                        title={markAllReadLabel}
                        disabled={isMarkingAllRead}
                        className="text-content-secondary hover:text-content-primary shrink-0"
                        onClick={markAllRead}
                    >
                        {isMarkingAllRead ? (
                            <Spinner className="size-3.5" />
                        ) : (
                            <CheckCheckIcon className="size-3.5" />
                        )}
                    </Button>
                ) : null}
            </div>
        </div>
    );
}
