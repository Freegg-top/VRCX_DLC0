import { MapPinIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { HotWorldTrendIcon } from './HotWorldTrendIcon';

/**
 * 榜单顶部统计：总访问次数 + 上升 / 下降世界数 + 排序口径说明。
 *
 * 与桌面 `HotWorldsStatsRow` 同一份数据（`stats.totalVisits` / `risingCount` /
 * `coolingCount`）：上升 / 下降为 0 时不显示对应胶囊。
 */
export function HotWorldsStatsRow({
    coolingCount,
    risingCount,
    totalVisits
}: {
    coolingCount: number;
    risingCount: number;
    totalVisits: number;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
                <span className="border-border bg-card inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs">
                    <MapPinIcon className="text-muted-foreground size-3.5" />
                    <span className="text-sm font-medium tabular-nums">
                        {totalVisits.toLocaleString()}
                    </span>
                    <span className="text-muted-foreground">
                        {t('hotworlds.stats.total_visits')}
                    </span>
                </span>
                {risingCount > 0 ? (
                    <span className="border-border bg-card inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs">
                        <HotWorldTrendIcon
                            trend="rising"
                            label={t('hotworlds.trend.rising')}
                            className="size-3.5"
                        />
                        <span className="text-sm font-medium tabular-nums">
                            {risingCount}
                        </span>
                        <span className="text-muted-foreground">
                            {t('hotworlds.stats.rising')}
                        </span>
                    </span>
                ) : null}
                {coolingCount > 0 ? (
                    <span className="border-border bg-card inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs">
                        <HotWorldTrendIcon
                            trend="cooling"
                            label={t('hotworlds.trend.cooling')}
                            className="size-3.5"
                        />
                        <span className="text-sm font-medium tabular-nums">
                            {coolingCount}
                        </span>
                        <span className="text-muted-foreground">
                            {t('hotworlds.stats.cooling')}
                        </span>
                    </span>
                ) : null}
            </div>
            <p className="text-muted-foreground px-1 text-xs">
                {t('hotworlds.sorted_by')}
            </p>
        </div>
    );
}
