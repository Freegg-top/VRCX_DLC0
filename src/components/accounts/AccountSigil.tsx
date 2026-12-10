import { cn } from '@/lib/utils';
import type {
    AccountAbbreviationKind,
    AccountIdentity
} from '@/shared/accounts/identity';

/** 设计稿三档：14（列表/行内）、16（菜单/视角条）、18（预留）+ 12（头像角标）。 */
export type AccountSigilSize = 12 | 14 | 16 | 18;

/** 槽位 → CSS 变量（globals.css 的 --account-slot-1..6）。 */
export function accountSlotCssVar(slot: number): string {
    const clamped = Math.min(6, Math.max(1, Math.trunc(slot) || 1));
    return `var(--account-slot-${clamped})`;
}

/**
 * 槽位轮廓（第二通道）。
 *
 * 账号色只对多数人有效；色觉障碍用户靠「形状 + 缩写」分辨账号：
 * 六个槽位各有一种剪影，全部用圆角组合实现（边框、底色、字都不会被裁），
 * 在 12–18px 上仍然能看出差异。
 *
 * 1 圆 · 2 方 · 3 左上切角 · 4 右下切角 · 5 拱（上方圆） · 6 杯（下方圆）
 */
const SLOT_SHAPE_CLASS_NAME: Record<number, string> = {
    1: 'rounded-full',
    2: 'rounded-[4px]',
    3: 'rounded-[5px] rounded-tl-none',
    4: 'rounded-[5px] rounded-br-none',
    5: 'rounded-t-full rounded-b-[3px]',
    6: 'rounded-b-full rounded-t-[3px]'
};

/** 槽位 → 轮廓类名（未知槽位回退到圆形）。 */
export function accountSlotShapeClassName(slot: number): string {
    const clamped = Math.min(6, Math.max(1, Math.trunc(slot) || 1));
    return SLOT_SHAPE_CLASS_NAME[clamped];
}

const SIGIL_SIZE_CLASS_NAME: Record<AccountSigilSize, string> = {
    12: 'size-3',
    14: 'size-3.5',
    16: 'size-4',
    18: 'size-[18px]'
};

/** CJK 1 字 / 拉丁 2 字母：字号随尺寸收放（12px 角标上再收一档）。 */
const SIGIL_FONT_SIZE: Record<
    AccountSigilSize,
    Record<AccountAbbreviationKind, string>
> = {
    12: { cjk: '9px', latin: '7.5px' },
    14: { cjk: '10.5px', latin: '9px' },
    16: { cjk: '11.5px', latin: '10px' },
    18: { cjk: '12.5px', latin: '11px' }
};

export type AccountSigilProps = {
    identity: Pick<
        AccountIdentity,
        'slot' | 'abbreviation' | 'abbreviationKind'
    >;
    size?: AccountSigilSize;
    /** 无障碍标签；缺省时退回缩写文本。 */
    label?: string;
    /**
     * `tint`（缺省）：槽位色淡底 + 同色细描边 + 同色墨字，铺在界面底色上
     * （好友行 / 来源列 / 菜单 / 自账号卡）。
     * `solid`：槽位色实底 + 反色墨字，压在头像图片上时用（账号簇角标）。
     */
    variant?: 'tint' | 'solid';
    className?: string;
};

/**
 * 账号标识（v2）：槽位色 + 槽位剪影 + 缩写，三条通道。
 *
 * - 底：`tint` 用槽位色 18% 的淡彩，`solid` 用槽位色实底；
 * - 边：1px 槽位色细线（`solid` 无描边，靠外圈留白与头像分开）；
 * - 字：同色墨字（`tint`）或反色墨字（`solid`），`--account-sigil-ink`。
 *
 * 与旧版「实心色块 + 反色白字」的差别：标识不再是行里最吵的东西，
 * 而是一枚带剪影的淡彩印记 —— 颜色、形状、缩写三条通道各自独立可读。
 */
export function AccountMark({
    identity,
    size = 16,
    label,
    variant = 'tint',
    className
}: AccountSigilProps) {
    const kind = identity.abbreviationKind === 'cjk' ? 'cjk' : 'latin';
    const slotColor = accountSlotCssVar(identity.slot);
    const solid = variant === 'solid';
    return (
        <span
            role="img"
            aria-label={label || identity.abbreviation}
            data-account-slot={identity.slot}
            data-account-sigil-size={size}
            data-account-mark-variant={variant}
            className={cn(
                'inline-flex shrink-0 items-center justify-center leading-none font-semibold select-none',
                solid ? 'border border-transparent' : 'border',
                SIGIL_SIZE_CLASS_NAME[size],
                accountSlotShapeClassName(identity.slot),
                className
            )}
            style={{
                backgroundColor: solid
                    ? slotColor
                    : `color-mix(in oklab, ${slotColor} 18%, transparent)`,
                borderColor: solid
                    ? 'transparent'
                    : `color-mix(in oklab, ${slotColor} 62%, transparent)`,
                color: solid
                    ? 'var(--account-sigil-ink)'
                    : `color-mix(in oklab, ${slotColor} 86%, var(--foreground))`,
                fontSize: SIGIL_FONT_SIZE[size][kind]
            }}
        >
            {identity.abbreviation}
        </span>
    );
}

/**
 * 兼容别名：标识的旧调用方（Feed / 通知 / 好友日志 / 实例历史 / 添加账号对话框）
 * 仍然按 `AccountSigil` 引入，行为与 `AccountMark` 完全一致。
 */
export const AccountSigil = AccountMark;
