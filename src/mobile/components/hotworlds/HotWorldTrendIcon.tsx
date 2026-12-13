import { TrendingDownIcon, TrendingUpIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

import type { MobileHotWorldTrend } from './hotWorldsModel';

/**
 * 趋势图标：上升 / 下降各一个形状（桌面用绿 / 蓝区分，手机端只用主题 token，
 * 形状本身就能分辨；`stable` 不出图标）。
 */
export function HotWorldTrendIcon({
    trend,
    label,
    className
}: {
    trend: MobileHotWorldTrend;
    /** 无障碍标签（上升 / 下降）。 */
    label: string;
    className?: string;
}) {
    if (trend === 'rising') {
        return (
            <TrendingUpIcon
                role="img"
                aria-label={label}
                className={cn('text-primary size-3 shrink-0', className)}
            />
        );
    }
    if (trend === 'cooling') {
        return (
            <TrendingDownIcon
                role="img"
                aria-label={label}
                className={cn(
                    'text-muted-foreground size-3 shrink-0',
                    className
                )}
            />
        );
    }
    return null;
}
