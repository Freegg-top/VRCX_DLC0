import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * 主题页各区块共用的卡片外壳。
 *
 * 桌面每个区块是 `border-border/70 bg-card/60 rounded-lg border`；手机端统一成
 * 圆角更大的卡片，标题 / 说明 / 右侧动作的结构保持一致。
 */
export function ThemesCard({
    title,
    description,
    badge,
    headerAction,
    children,
    className
}: {
    title?: string;
    description?: string;
    badge?: ReactNode;
    headerAction?: ReactNode;
    children?: ReactNode;
    className?: string;
}) {
    return (
        <section
            className={cn(
                'border-border bg-card flex flex-col gap-3 rounded-xl border px-4 py-3',
                className
            )}
        >
            {title || description || badge || headerAction ? (
                <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                        {title ? (
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <h2 className="text-base font-medium">
                                    {title}
                                </h2>
                                {badge}
                            </div>
                        ) : null}
                        {description ? (
                            <p className="text-muted-foreground text-xs leading-relaxed">
                                {description}
                            </p>
                        ) : null}
                    </div>
                    {headerAction ? (
                        <div className="shrink-0">{headerAction}</div>
                    ) : null}
                </div>
            ) : null}
            {children}
        </section>
    );
}
