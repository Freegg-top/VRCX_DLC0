import { ChevronRightIcon, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';

/**
 * 「更多」页的入口行：图标 + 标题 + 可选提示 / 标记 + 右侧箭头。
 *
 * 整行可点（≥ 52px），`to` 是真实落点（功能页 / 设置页），不会出现「点了没反应」。
 */
export function MoreEntryRow({
    to,
    icon: Icon,
    label,
    hint,
    chip
}: {
    to: string;
    icon: LucideIcon;
    label: string;
    hint?: string;
    chip?: string;
}) {
    return (
        <Link
            to={to}
            className="mobile-pressable border-border flex min-h-13 items-center gap-3 border-b px-4 last:border-b-0"
        >
            <Icon className="text-muted-foreground size-5 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-base">{label}</span>
            {hint ? (
                <span className="text-muted-foreground shrink-0 text-xs">
                    {hint}
                </span>
            ) : null}
            {chip ? (
                <span className="border-border text-muted-foreground shrink-0 rounded-full border px-2 py-0.5 text-xs">
                    {chip}
                </span>
            ) : null}
            <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
        </Link>
    );
}
