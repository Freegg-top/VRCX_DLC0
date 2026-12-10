import { MapPinIcon, TrendingDownIcon, TrendingUpIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { HotWorldRow } from '@/repositories/hotWorldsRepository';

/** 榜单里带排名的一行（旧版 _rank）。 */
export type RankedHotWorld = {
    world: HotWorldRow;
    rank: number;
};

function barWidth(uniqueFriends: number, maxFriends: number): string {
    return `${Math.max(4, (uniqueFriends / maxFriends) * 100)}%`;
}

function TrendIcon({ trend }: { trend: HotWorldRow['trend'] }) {
    if (trend === 'rising') {
        return <TrendingUpIcon className="size-3 shrink-0 text-green-500/50" />;
    }
    if (trend === 'cooling') {
        return (
            <TrendingDownIcon className="size-3 shrink-0 text-blue-400/50" />
        );
    }
    return null;
}

/**
 * Top 20 双列条形榜单：每行排名 + 世界名（点击开世界详情）+ 条形 +
 * 好友数/访问次数 + 趋势图标；整行点击展开好友详情 Sheet。
 */
export function HotWorldsList({
    columns,
    maxFriends,
    onOpenDetail,
    onOpenWorld
}: {
    columns: RankedHotWorld[][];
    maxFriends: number;
    onOpenDetail: (world: HotWorldRow) => void;
    onOpenWorld: (worldId: string) => void;
}) {
    const { t } = useTranslation();

    return (
        <div className="mx-auto mt-3 flex w-full max-w-[1100px] gap-x-6">
            {columns.map((column, columnIndex) => (
                <div
                    key={columnIndex === 0 ? 'left' : 'right'}
                    className="min-w-0 flex-1"
                >
                    {column.map(({ world, rank }) => (
                        <button
                            key={world.worldId}
                            type="button"
                            className={`group hover:bg-accent flex w-full cursor-pointer items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                                rank === 1 ? 'bg-primary/[0.04]' : ''
                            }`}
                            onClick={() => onOpenDetail(world)}
                        >
                            <span
                                className={`mt-0.5 w-6 shrink-0 text-right font-mono text-sm font-bold ${
                                    rank === 1
                                        ? 'text-primary'
                                        : 'text-muted-foreground'
                                }`}
                            >
                                #{rank}
                            </span>

                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                    <span
                                        className="block max-w-[380px] cursor-pointer truncate text-sm font-medium hover:underline"
                                        role="button"
                                        tabIndex={0}
                                        // 名字其实存的是世界 ID（解析不到真名）时，
                                        // title 给出可读提示；否则补全被截断的全名。
                                        title={
                                            world.worldNameIsId
                                                ? t(
                                                      'view.charts.hot_worlds.name_not_cached'
                                                  )
                                                : world.worldName
                                        }
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            onOpenWorld(world.worldId);
                                        }}
                                        onKeyDown={(event) => {
                                            if (
                                                event.key === 'Enter' ||
                                                event.key === ' '
                                            ) {
                                                event.stopPropagation();
                                                event.preventDefault();
                                                onOpenWorld(world.worldId);
                                            }
                                        }}
                                    >
                                        {world.worldName}
                                    </span>
                                    <TrendIcon trend={world.trend} />
                                </div>

                                <div className="text-muted-foreground mt-0.5 text-xs">
                                    {t(
                                        'view.charts.hot_worlds.stats_line.friends',
                                        { count: world.uniqueFriends }
                                    )}
                                    <span className="text-muted-foreground/50">
                                        {' '}
                                        (
                                        {t(
                                            'view.charts.hot_worlds.stats_line.visits',
                                            { count: world.visitCount }
                                        )}
                                        )
                                    </span>
                                </div>

                                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                                    <div
                                        className="h-full rounded-full bg-black/[0.25] transition-all duration-500 dark:bg-white/[0.45]"
                                        style={{
                                            width: barWidth(
                                                world.uniqueFriends,
                                                maxFriends
                                            )
                                        }}
                                    />
                                </div>
                            </div>
                        </button>
                    ))}
                </div>
            ))}
        </div>
    );
}

/** 顶部统计行：总访问次数 + 上升/下降世界数。 */
export function HotWorldsStatsRow({
    coolingCount,
    risingCount,
    totalVisits
}: {
    coolingCount: number;
    risingCount: number;
    totalVisits: number;
}) {
    const { t } = useTranslation();

    return (
        <div className="mx-auto mt-3 flex w-full max-w-[1100px] flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-lg border px-3 py-2">
                <MapPinIcon className="text-muted-foreground size-3.5" />
                <span className="text-sm font-medium tabular-nums">
                    {totalVisits.toLocaleString()}
                </span>
                <span className="text-muted-foreground text-xs">
                    {t('view.charts.hot_worlds.stats.total_visits')}
                </span>
            </div>
            {risingCount > 0 ? (
                <div className="flex items-center gap-2 rounded-lg border px-3 py-2">
                    <TrendingUpIcon className="size-3.5 text-green-500/50" />
                    <span className="text-sm font-medium tabular-nums">
                        {risingCount}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        {t('view.charts.hot_worlds.stats.rising')}
                    </span>
                </div>
            ) : null}
            {coolingCount > 0 ? (
                <div className="flex items-center gap-2 rounded-lg border px-3 py-2">
                    <TrendingDownIcon className="size-3.5 text-blue-400/50" />
                    <span className="text-sm font-medium tabular-nums">
                        {coolingCount}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        {t('view.charts.hot_worlds.stats.cooling')}
                    </span>
                </div>
            ) : null}
            <span className="text-muted-foreground/50 ml-auto text-xs">
                {t('view.charts.hot_worlds.sorted_by')}
            </span>
        </div>
    );
}
