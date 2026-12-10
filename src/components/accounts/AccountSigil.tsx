import { cn } from '@/lib/utils';
import type {
    AccountAbbreviationKind,
    AccountIdentity
} from '@/shared/accounts/identity';

/** 设计稿三档：14（列表/行内）、16（菜单/视角条）、18（预留）。 */
export type AccountSigilSize = 14 | 16 | 18;

/** 槽位 → CSS 变量（globals.css 的 --account-slot-1..6）。 */
export function accountSlotCssVar(slot: number): string {
    const clamped = Math.min(6, Math.max(1, Math.trunc(slot) || 1));
    return `var(--account-slot-${clamped})`;
}

const SIGIL_SIZE_CLASS_NAME: Record<AccountSigilSize, string> = {
    14: 'size-3.5',
    16: 'size-4',
    18: 'size-[18px]'
};

/** CJK 1 字 11px；拉丁 2 字母 9.5px，均为粗体。 */
const SIGIL_FONT_SIZE: Record<AccountAbbreviationKind, string> = {
    cjk: '11px',
    latin: '9.5px'
};

export type AccountSigilProps = {
    identity: Pick<
        AccountIdentity,
        'slot' | 'abbreviation' | 'abbreviationKind'
    >;
    size?: AccountSigilSize;
    /** 无障碍标签；缺省时退回缩写文本。 */
    label?: string;
    className?: string;
};

/**
 * 账号纹章：4px 圆角实心底 + 反色墨字。
 * 底色取账号槽位色，墨字取 --account-sigil-ink（暗色 #0e0e0e / 亮色 #fff）。
 */
export function AccountSigil({
    identity,
    size = 16,
    label,
    className
}: AccountSigilProps) {
    const kind = identity.abbreviationKind === 'cjk' ? 'cjk' : 'latin';
    return (
        <span
            role="img"
            aria-label={label || identity.abbreviation}
            data-account-slot={identity.slot}
            data-account-sigil-size={size}
            className={cn(
                'inline-flex shrink-0 items-center justify-center rounded-[4px] leading-none font-bold select-none',
                SIGIL_SIZE_CLASS_NAME[size],
                className
            )}
            style={{
                backgroundColor: accountSlotCssVar(identity.slot),
                color: 'var(--account-sigil-ink)',
                fontSize: SIGIL_FONT_SIZE[kind]
            }}
        >
            {identity.abbreviation}
        </span>
    );
}
