import { ChevronDownIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * 查询目标卡片里的可折叠区块外壳（触屏版）。
 *
 * 桌面 `CloudLookupSectionShell` 是 `div role=button` + 键盘事件；手机端改成整行
 * ≥ 48px 的真按钮（触控目标），箭头按展开状态旋转。
 */
export function CloudLookupSectionShell({
    icon,
    title,
    expanded,
    onToggle,
    children,
    trailing,
    testId
}: {
    icon: ReactNode;
    title: string;
    expanded: boolean;
    onToggle: () => void;
    children: ReactNode;
    trailing?: ReactNode;
    testId: string;
}) {
    const contentId = useId();

    return (
        <div className="border-border border-t" data-testid={testId}>
            <button
                type="button"
                aria-expanded={expanded}
                aria-controls={contentId}
                onClick={onToggle}
                data-testid={`${testId}-toggle`}
                className="mobile-pressable flex min-h-12 w-full items-center gap-2 px-3 text-left"
            >
                <span
                    className="text-muted-foreground size-4 shrink-0"
                    aria-hidden="true"
                >
                    {icon}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {title}
                </span>
                {trailing}
                <ChevronDownIcon
                    className={cn(
                        'text-muted-foreground size-4 shrink-0 transition-transform duration-200',
                        expanded && 'rotate-180'
                    )}
                    aria-hidden="true"
                />
            </button>
            {expanded ? (
                <div
                    id={contentId}
                    className="flex min-w-0 flex-col gap-2 px-3 pb-3"
                >
                    {children}
                </div>
            ) : null}
        </div>
    );
}

/** 区块内的错误条（destructive 边框 + 可选重试按钮）。 */
export function CloudLookupSectionError({
    message,
    retryLabel,
    onRetry,
    retryDisabled = false,
    testId
}: {
    message: string;
    retryLabel?: string;
    onRetry?: () => void;
    retryDisabled?: boolean;
    testId: string;
}) {
    return (
        <div
            className="border-destructive/40 flex flex-col items-start gap-2 rounded-lg border p-3"
            role="alert"
            data-testid={testId}
        >
            <p className="text-sm leading-relaxed">{message}</p>
            {onRetry ? (
                <button
                    type="button"
                    onClick={onRetry}
                    disabled={retryDisabled}
                    className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {retryLabel}
                </button>
            ) : null}
        </div>
    );
}
