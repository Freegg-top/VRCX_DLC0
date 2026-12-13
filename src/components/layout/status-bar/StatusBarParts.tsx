import {
    useEffect,
    useRef,
    type MouseEventHandler,
    type ReactNode
} from 'react';

import { dimBlink } from '@/lib/dimBlink';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

export type StatusDotAlert = 'warn' | 'danger';

const ALERT_BLINK = { opacity: 0.15, halfCycles: 6, halfCycleMs: 600 };

export function StatusDot({
    active,
    warn = false,
    alert,
    className
}: {
    active: boolean;
    warn?: boolean;
    alert?: StatusDotAlert | null;
    className?: string;
}) {
    const dotRef = useRef<HTMLSpanElement>(null);
    const alertState = alert ?? (warn ? 'warn' : null);

    useEffect(() => {
        const dot = dotRef.current;
        if (!alertState || !dot) {
            return;
        }
        const blink = dimBlink(dot, ALERT_BLINK);
        return () => blink.cancel();
    }, [alertState]);

    let color = 'bg-muted-foreground/40';
    if (warn) {
        color = 'bg-[var(--status-active)]';
    } else if (active) {
        color = 'bg-[var(--status-online)]';
    }

    return (
        <span
            ref={dotRef}
            className={cn(
                'inline-block size-2 shrink-0 rounded-full transition-colors duration-500 ease-in-out',
                color,
                className
            )}
        />
    );
}

export function StatusSegment({
    visible = true,
    active = false,
    warn = false,
    alert,
    showDot = true,
    icon,
    label,
    value,
    children,
    className,
    dotClassName,
    labelClassName,
    onClick,
    onContextMenu,
    testId,
    tooltip,
    valueClassName
}: {
    visible?: boolean;
    active?: boolean;
    warn?: boolean;
    alert?: StatusDotAlert | null;
    showDot?: boolean;
    icon?: ReactNode;
    label: ReactNode;
    value?: ReactNode;
    children?: ReactNode;
    className?: string;
    dotClassName?: string;
    labelClassName?: string;
    onClick?: MouseEventHandler<HTMLButtonElement>;
    onContextMenu?: MouseEventHandler<HTMLButtonElement>;
    testId?: string;
    tooltip?: ReactNode;
    valueClassName?: string;
}) {
    if (!visible) {
        return null;
    }

    const content = (
        <>
            {icon}
            {!icon && showDot ? (
                <StatusDot
                    active={active}
                    alert={alert}
                    className={dotClassName}
                    warn={warn}
                />
            ) : null}
            {/* 底栏文案统一成旧版 VRCX 的观感：标签 11px、数值 10px，全部 foreground。 */}
            <span
                className={cn(
                    'text-foreground shrink-0 text-[11px] transition-colors duration-500 ease-in-out',
                    labelClassName
                )}
            >
                {label}
            </span>
            {value ? (
                <span
                    className={cn(
                        'text-foreground min-w-0 truncate text-[10px]',
                        valueClassName
                    )}
                >
                    {value}
                </span>
            ) : null}
            {children}
        </>
    );

    if (typeof onClick === 'function') {
        const segment = (
            <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid={testId}
                className={cn(
                    'h-6 min-w-0 shrink-0 justify-start gap-1.5 rounded-none px-2 text-left font-normal',
                    className
                )}
                onClick={onClick}
                onContextMenu={onContextMenu}
            >
                {content}
            </Button>
        );
        if (!tooltip) {
            return segment;
        }
        return (
            <Tooltip>
                <TooltipTrigger render={segment} />
                <TooltipContent className="max-w-xs">{tooltip}</TooltipContent>
            </Tooltip>
        );
    }

    const segment = (
        <div
            data-testid={testId}
            className={cn(
                'flex h-6 min-w-0 shrink-0 items-center gap-1.5 px-2',
                className
            )}
        >
            {content}
        </div>
    );
    if (!tooltip) {
        return segment;
    }
    return (
        <Tooltip>
            <TooltipTrigger render={segment} />
            <TooltipContent className="max-w-xs">{tooltip}</TooltipContent>
        </Tooltip>
    );
}
