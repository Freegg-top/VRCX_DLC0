import { cn } from '@/lib/utils';
import type {
    AccountIdentity,
    AccountRecord
} from '@/shared/accounts/identity';

import { AccountMark, accountSlotCssVar } from './AccountSigil';

export type AccountAvatarProps = {
    account: Pick<
        AccountRecord,
        'avatarUrl' | 'displayName' | 'session' | 'syncStatus'
    >;
    identity?: Pick<
        AccountIdentity,
        'slot' | 'abbreviation' | 'abbreviationKind'
    > | null;
    /** 头像像素尺寸：侧栏账号区 28px，聚合卡 20px。 */
    size?: number;
    /** 单账号时不上色环，只留 1px 中性描边。 */
    ringless?: boolean;
    /**
     * 右下角挂账号标识角标（12px 实底）。
     *
     * 色环只有色相一条通道；角标把「形状 + 缩写」也带上头像，
     * 色觉障碍用户与 6 个以上账号（色相必然重复）时仍然能分辨。
     */
    showMark?: boolean;
    className?: string;
};

/**
 * 账号头像 + 色环。
 *
 * 环用 box-shadow 实现「1px 间隙 + 2px 实线」：
 * - 活跃：环全彩
 * - 温备（idle / syncing）：环全彩
 * - 离线（stale_credentials / 未知）：1px 环 + 头像去饱和、55% 不透明度
 *
 * 角标（`showMark`）压在头像右下角：实底槽位色 + 反色缩写，
 * 外圈 1.5px 界面底色描边与色环分开；离线态跟着头像一起弱化。
 */
export function AccountAvatar({
    account,
    identity,
    size = 20,
    ringless = false,
    showMark = false,
    className
}: AccountAvatarProps) {
    const slotColor = identity
        ? accountSlotCssVar(identity.slot)
        : 'var(--stroke-strong)';
    const isOffline = account.session === 'offline';
    // 新规格（2026-12-09）：在线即活跃——温备/同步中不再是独立视觉态，
    // 头像不挂同步图标；仅离线态有去饱和+单环的弱化。
    const boxShadow = ringless
        ? '0 0 0 1px var(--stroke-default)'
        : isOffline
          ? `0 0 0 1px ${slotColor}`
          : `0 0 0 1px var(--vrcx-0-app-surface), 0 0 0 3px ${slotColor}`;

    return (
        <span
            data-account-avatar=""
            data-account-session={account.session}
            data-account-sync={account.syncStatus ?? undefined}
            className={cn(
                'relative inline-flex shrink-0 items-center justify-center rounded-full',
                className
            )}
            style={{ width: size, height: size, boxShadow }}
        >
            {account.avatarUrl ? (
                <img
                    src={account.avatarUrl}
                    alt=""
                    loading="lazy"
                    className={cn(
                        'size-full rounded-full object-cover',
                        isOffline && 'opacity-55 saturate-0'
                    )}
                />
            ) : (
                <span
                    aria-hidden="true"
                    className={cn(
                        'text-muted-foreground flex size-full items-center justify-center rounded-full leading-none font-semibold uppercase',
                        isOffline && 'opacity-55'
                    )}
                    style={{
                        backgroundColor: 'var(--surface-raised)',
                        // 无头像图时的缩写字号随尺寸缩放（20px → 9px，与历史一致）。
                        fontSize: Math.max(9, Math.round(size * 0.45))
                    }}
                >
                    {identity?.abbreviation ||
                        account.displayName.slice(0, 1) ||
                        '?'}
                </span>
            )}
            {showMark && identity ? (
                <AccountMark
                    identity={identity}
                    size={12}
                    variant="solid"
                    className={cn(
                        'absolute -right-1 -bottom-1 shadow-[0_0_0_1.5px_var(--vrcx-0-app-surface)]',
                        isOffline && 'opacity-55'
                    )}
                />
            ) : null}
        </span>
    );
}
