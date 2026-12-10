import { ChevronDown } from 'lucide-react';
import { type ReactNode, useId } from 'react';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';

type CloudLookupSectionShellProps = {
    icon: ReactNode;
    title: string;
    expanded: boolean;
    onToggle: () => void;
    children: ReactNode;
    trailing?: ReactNode;
    testId: string;
};

/**
 * 云端查询卡片里的可折叠区块外壳: 标题行 + 边框分隔 + 旋转箭头,
 * 对应旧版 TargetCard 中历史/同行区块共用的折叠头样式。
 */
export function CloudLookupSectionShell({
    icon,
    title,
    expanded,
    onToggle,
    children,
    trailing,
    testId
}: CloudLookupSectionShellProps) {
    const contentId = useId();

    return (
        <div className="border-t" data-testid={testId}>
            <div
                className="x-hover-list hover:bg-muted flex min-w-0 cursor-pointer items-center gap-2 px-3 py-2.5"
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                aria-controls={contentId}
                aria-label={title}
                data-testid={`${testId}-toggle`}
                onClick={onToggle}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onToggle();
                    }
                }}
            >
                <span
                    className="text-muted-foreground size-4 shrink-0"
                    aria-hidden="true"
                >
                    {icon}
                </span>
                <h3 className="min-w-0 flex-1 truncate text-sm font-medium">
                    {title}
                </h3>
                {trailing}
                <ChevronDown
                    className={cn(
                        'text-muted-foreground size-4 shrink-0 transition-transform duration-200',
                        expanded && 'rotate-180'
                    )}
                    aria-hidden="true"
                />
            </div>
            {expanded ? (
                <div id={contentId} className="min-w-0 px-3 pb-3">
                    {children}
                </div>
            ) : null}
        </div>
    );
}

/** 区块内的错误条 (destructive 边框 + 可选重试按钮)。 */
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
            className="border-destructive/40 mt-3 flex flex-col items-start gap-2 rounded-md border p-3"
            role="alert"
            data-testid={testId}
        >
            <p className="text-sm">{message}</p>
            {onRetry ? (
                <Button
                    variant="outline"
                    size="sm"
                    onClick={onRetry}
                    disabled={retryDisabled}
                >
                    {retryLabel}
                </Button>
            ) : null}
        </div>
    );
}
