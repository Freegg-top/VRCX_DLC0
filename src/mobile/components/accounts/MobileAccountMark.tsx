import { cn } from '@/lib/utils';
import type { AccountIdentity } from '@/shared/accounts/identity';

/** 槽位 → CSS 变量（`globals.css` 的 `--account-slot-1..6`，手机端同样有）。 */
export function accountSlotCssVar(slot: number): string {
    const clamped = Math.min(6, Math.max(1, Math.trunc(slot) || 1));
    return `var(--account-slot-${clamped})`;
}

/**
 * 槽位剪影（第二通道）：色觉障碍用户靠「形状 + 缩写」分辨账号。
 * 与桌面账号标识 v2 的六档剪影同款（全部用圆角组合，12–16px 上仍可分辨）。
 */
const SLOT_SHAPE_CLASS_NAME: Record<number, string> = {
    1: 'rounded-full',
    2: 'rounded-[4px]',
    3: 'rounded-[5px] rounded-tl-none',
    4: 'rounded-[5px] rounded-br-none',
    5: 'rounded-t-full rounded-b-[3px]',
    6: 'rounded-b-full rounded-t-[3px]'
};

export type MobileAccountMarkProps = {
    identity: Pick<
        AccountIdentity,
        'slot' | 'abbreviation' | 'abbreviationKind'
    >;
    /** 14（行内）/ 16（抽屉 / 标题栏）。 */
    size?: 14 | 16;
    /** 无障碍标签；缺省退回缩写文本。 */
    label?: string;
    className?: string;
};

/**
 * 账号标识（手机端轻量版）。
 *
 * 桌面账号标识 v2 的三条通道（槽位色 + 槽位剪影 + 缩写）全部保留，只把体量收小：
 * 行内 14px、抽屉 16px；底色用槽位色 18% 淡彩 + 同色细描边，**不抢内容** ——
 * 标识是行里最不吵的东西，账号归属靠颜色 / 形状 / 缩写各自独立可读。
 */
export function MobileAccountMark({
    identity,
    size = 14,
    label,
    className
}: MobileAccountMarkProps) {
    const kind = identity.abbreviationKind === 'cjk' ? 'cjk' : 'latin';
    const slotColor = accountSlotCssVar(identity.slot);
    return (
        <span
            role="img"
            aria-label={label || identity.abbreviation}
            data-account-slot={identity.slot}
            className={cn(
                'inline-flex shrink-0 items-center justify-center border leading-none font-semibold select-none',
                size === 14 ? 'size-3.5' : 'size-4',
                SLOT_SHAPE_CLASS_NAME[identity.slot] ?? 'rounded-full',
                className
            )}
            style={{
                backgroundColor: `color-mix(in oklab, ${slotColor} 18%, transparent)`,
                borderColor: `color-mix(in oklab, ${slotColor} 62%, transparent)`,
                color: `color-mix(in oklab, ${slotColor} 86%, var(--foreground))`,
                fontSize:
                    size === 14
                        ? kind === 'cjk'
                            ? '9.5px'
                            : '8px'
                        : kind === 'cjk'
                          ? '10.5px'
                          : '9px'
            }}
        >
            {identity.abbreviation}
        </span>
    );
}

/** 账号标识组：超过 `max` 个时折叠成「+N」，不撑破行。 */
export function MobileAccountMarkGroup({
    identities,
    max = 2,
    labelFor
}: {
    identities: readonly AccountIdentity[];
    max?: number;
    labelFor?: (identity: AccountIdentity) => string;
}) {
    if (!identities.length) {
        return null;
    }
    const shown = identities.slice(0, max);
    const overflow = identities.length - shown.length;
    return (
        <span className="inline-flex shrink-0 items-center gap-1">
            {shown.map((identity) => (
                <MobileAccountMark
                    key={identity.userId}
                    identity={identity}
                    label={labelFor?.(identity)}
                />
            ))}
            {overflow > 0 ? (
                <span className="text-muted-foreground shrink-0 text-[10px] leading-none">
                    +{overflow}
                </span>
            ) : null}
        </span>
    );
}
