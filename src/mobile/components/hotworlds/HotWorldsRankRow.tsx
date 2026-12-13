import { GlobeIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import {
    mobileHotWorldBarWidth,
    type MobileHotWorldRow
} from './hotWorldsModel';
import { HotWorldTrendIcon } from './HotWorldTrendIcon';

/**
 * 榜单里带排名的一行（桌面 `HotWorldsList` 的单列触屏版）。
 *
 * 桌面一行里塞了两个点击目标（整行开好友详情、名字开世界详情）；手机上按触控目标
 * 拆成两个并排的按钮（不嵌套）：
 * - 主体（排名 + 世界名 + 好友数 / 访问次数 + 条形）→ 打开好友详情面板；
 * - 右侧 44px 的地球钮 → 打开世界详情页。
 *
 * 名字其实存的是世界 ID（解析不到真名）时，桌面用 `title` 提示；手机上没有悬停，
 * 改成行内一行「名称未缓存」小字。
 */
export function HotWorldsRankRow({
    maxFriends,
    onOpenDetail,
    onOpenWorld,
    rank,
    world
}: {
    maxFriends: number;
    onOpenDetail: (world: MobileHotWorldRow) => void;
    onOpenWorld: (worldId: string) => void;
    rank: number;
    world: MobileHotWorldRow;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="border-border bg-card flex items-stretch gap-1 rounded-xl border">
            <button
                type="button"
                onClick={() => onOpenDetail(world)}
                className="mobile-pressable flex min-h-12 min-w-0 flex-1 items-start gap-3 rounded-xl px-3 py-2.5 text-left"
            >
                <span
                    className={cn(
                        'mt-0.5 w-7 shrink-0 text-right font-mono text-sm font-bold',
                        rank === 1 ? 'text-primary' : 'text-muted-foreground'
                    )}
                >
                    #{rank}
                </span>

                <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-medium">
                            {world.worldName}
                        </span>
                        <HotWorldTrendIcon
                            trend={world.trend}
                            label={t(
                                world.trend === 'cooling'
                                    ? 'hotworlds.trend.cooling'
                                    : 'hotworlds.trend.rising'
                            )}
                        />
                    </span>

                    {world.worldNameIsId ? (
                        <span className="text-muted-foreground text-[11px]">
                            {t('hotworlds.name_not_cached')}
                        </span>
                    ) : null}

                    <span className="text-muted-foreground text-xs">
                        {t('hotworlds.stats_line.friends', {
                            count: world.uniqueFriends
                        })}
                        <span className="text-muted-foreground/50">
                            {' '}
                            (
                            {t('hotworlds.stats_line.visits', {
                                count: world.visitCount
                            })}
                            )
                        </span>
                    </span>

                    <span className="bg-muted mt-0.5 block h-2 w-full overflow-hidden rounded-full">
                        <span
                            className="bg-primary/60 block h-full rounded-full transition-all duration-500"
                            style={{
                                width: mobileHotWorldBarWidth(
                                    world.uniqueFriends,
                                    maxFriends
                                )
                            }}
                        />
                    </span>
                </span>
            </button>

            <button
                type="button"
                aria-label={t('hotworlds.open_world')}
                onClick={() => onOpenWorld(world.worldId)}
                className="text-muted-foreground my-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
            >
                <GlobeIcon className="size-4" />
            </button>
        </div>
    );
}
