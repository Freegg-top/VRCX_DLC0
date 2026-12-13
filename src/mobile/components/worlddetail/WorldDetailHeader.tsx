import type { TFunction } from 'i18next';
import { GlobeIcon, LockIcon, RefreshCwIcon, UserIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { WorldProfileRecord } from '@/domain/entities/world';
import { Spinner } from '@/ui/shadcn/spinner';

import { FavoriteToggleButton } from '../favorites/FavoriteToggleButton';
import {
    mobileWorldTagGroups,
    type MobileWorldTagChip
} from './worldDetailModel';
import {
    WorldActionRow,
    WorldChip,
    WorldMeter,
    WorldStat
} from './WorldDetailParts';

/** 桌面 `RAIL_CHIP_LIMIT`：头部最多铺 5 个标签，其余折叠成「+N」。 */
const RAIL_CHIP_LIMIT = 5;

function chipLabel(chip: MobileWorldTagChip, t: TFunction<'mobile'>) {
    return chip.labelKey ? t(chip.labelKey) : chip.fallbackLabel;
}

function presentNumber(value: unknown): string {
    return typeof value === 'number' && value > 0 ? value.toLocaleString() : '';
}

/**
 * 世界详情页头部（桌面 `WorldDialogOverviewSection` 的手机版）。
 *
 * 展示：图片 / 名称 / 作者 / 标签（实验室 · 内容警告 · 功能限制）/ 四个统计
 * （在线 / 收藏 / 游玩 / 人数上限）/ 热度与知名度 / 描述 / 世界 ID 与 VRChat 链接。
 *
 * 收藏入口：世界名下方一行放收藏代理交付的可复用件
 * （`FavoriteToggleButton`，自带分组面板 / 乐观更新 / 失败回滚 / 身份处理），
 * 这里只读引用、不自己写收藏逻辑。桌面把它放在概览卡的操作区（名称右侧）。
 *
 * 与桌面的差异：桌面「我上次游玩 / 游玩次数 / 停留时长 / 好友到访 / 缓存大小 /
 * 持久化数据」来自本机游戏日志与桌面文件能力，手机端这一波不做（报告里列明）。
 */
export function WorldDetailHeader({
    world,
    imageUrl,
    worldUrl,
    refreshing,
    onRefresh,
    onCopyWorldName,
    onCopyWorldId,
    onCopyWorldUrl,
    onOpenWorldPage,
    onOpenAuthor
}: {
    world: WorldProfileRecord;
    imageUrl: string;
    worldUrl: string;
    refreshing: boolean;
    onRefresh: () => void;
    onCopyWorldName: () => void;
    onCopyWorldId: () => void;
    onCopyWorldUrl: () => void;
    onOpenWorldPage: () => void;
    onOpenAuthor: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [chipsExpanded, setChipsExpanded] = useState(false);
    const tagGroups = mobileWorldTagGroups(world);

    const railChips: MobileWorldTagChip[] = [
        ...(world.isLabs
            ? [
                  {
                      key: 'labs',
                      labelKey: 'worlddetail.tag_labs',
                      fallbackLabel: 'Labs'
                  }
              ]
            : []),
        ...tagGroups.warnings,
        ...tagGroups.restrictions
    ];
    const visibleChips = chipsExpanded
        ? railChips
        : railChips.slice(0, RAIL_CHIP_LIMIT);
    const hiddenChipCount = railChips.length - visibleChips.length;

    const favoriteRate =
        Number(world.visits) > 0 && Number(world.favorites) > 0
            ? Math.round((Number(world.favorites) / Number(world.visits)) * 100)
            : 0;
    const capacityText =
        world.recommendedCapacity && world.capacity
            ? `${world.recommendedCapacity}/${world.capacity}`
            : presentNumber(world.recommendedCapacity || world.capacity);
    const occupantSplit =
        world.occupants && (world.publicOccupants || world.privateOccupants)
            ? t('worlddetail.occupants_split', {
                  public: world.publicOccupants ?? 0,
                  private: world.privateOccupants ?? 0
              })
            : undefined;
    const isPrivateWorld = !world.isLabs && world.releaseStatus === 'private';

    return (
        <div className="flex flex-col gap-3 px-4 py-3">
            <div className="bg-muted border-border flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl border">
                {imageUrl ? (
                    <img
                        src={imageUrl}
                        alt={t('worlddetail.world_image')}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover"
                    />
                ) : (
                    <GlobeIcon className="text-muted-foreground size-10" />
                )}
            </div>

            <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex min-w-0 items-start gap-1.5">
                        {isPrivateWorld ? (
                            <LockIcon
                                aria-label={t('worlddetail.tag_private')}
                                className="mt-1 size-4 shrink-0"
                            />
                        ) : null}
                        <button
                            type="button"
                            aria-label={t('worlddetail.copy_world_name')}
                            onClick={onCopyWorldName}
                            className="mobile-pressable min-w-0 text-left text-lg leading-tight font-semibold break-words"
                        >
                            {world.name || t('worlddetail.untitled_world')}
                        </button>
                    </div>
                    {world.authorName ? (
                        <button
                            type="button"
                            aria-label={t('worlddetail.open_author')}
                            disabled={!world.authorId}
                            onClick={onOpenAuthor}
                            className="text-muted-foreground mobile-pressable flex min-h-11 max-w-full items-center gap-1.5 self-start text-left text-sm disabled:pointer-events-none"
                        >
                            <UserIcon className="size-3.5 shrink-0" />
                            <span className="truncate">{world.authorName}</span>
                        </button>
                    ) : null}
                </div>
                <button
                    type="button"
                    aria-label={t('worlddetail.refresh')}
                    disabled={refreshing}
                    onClick={onRefresh}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {refreshing ? (
                        <Spinner className="size-5" />
                    ) : (
                        <RefreshCwIcon className="size-5" />
                    )}
                </button>
            </div>

            {world.id ? (
                <div className="flex flex-wrap items-center gap-2">
                    <FavoriteToggleButton
                        kind="world"
                        targetId={world.id}
                        entity={world}
                    />
                </div>
            ) : null}

            {railChips.length ? (
                <div className="flex flex-wrap items-center gap-1.5">
                    {visibleChips.map((chip) => (
                        <WorldChip key={chip.key}>
                            {chipLabel(chip, t)}
                        </WorldChip>
                    ))}
                    {hiddenChipCount > 0 ? (
                        <button
                            type="button"
                            onClick={() => setChipsExpanded(true)}
                            className="border-border text-muted-foreground min-h-8 rounded-full border px-2 text-xs"
                        >
                            +{hiddenChipCount}
                        </button>
                    ) : null}
                    {chipsExpanded && railChips.length > RAIL_CHIP_LIMIT ? (
                        <button
                            type="button"
                            onClick={() => setChipsExpanded(false)}
                            className="border-border text-muted-foreground min-h-8 rounded-full border px-2 text-xs"
                        >
                            {t('common.close')}
                        </button>
                    ) : null}
                </div>
            ) : null}

            <div className="border-border bg-card grid grid-cols-2 gap-3 rounded-xl border px-4 py-3">
                <WorldStat
                    label={t('worlddetail.stat_online')}
                    value={presentNumber(world.occupants)}
                    detail={occupantSplit}
                />
                <WorldStat
                    label={t('worlddetail.stat_favorites')}
                    value={presentNumber(world.favorites)}
                    detail={
                        world.favorites && favoriteRate
                            ? t('worlddetail.favorite_rate', {
                                  rate: favoriteRate
                              })
                            : undefined
                    }
                />
                <WorldStat
                    label={t('worlddetail.stat_visits')}
                    value={presentNumber(world.visits)}
                />
                <WorldStat
                    label={t('worlddetail.stat_capacity')}
                    value={capacityText}
                />
            </div>

            {world.heat || world.popularity ? (
                <div className="flex flex-col gap-1.5 px-1">
                    <WorldMeter
                        label={t('worlddetail.heat')}
                        value={world.heat}
                    />
                    <WorldMeter
                        label={t('worlddetail.popularity')}
                        value={world.popularity}
                    />
                </div>
            ) : null}

            <div className="border-border bg-card overflow-hidden rounded-xl border">
                <div className="flex flex-col gap-1 px-4 py-3">
                    <span className="text-muted-foreground text-xs font-medium">
                        {t('worlddetail.description')}
                    </span>
                    {world.description ? (
                        <p className="max-h-40 overflow-auto text-sm leading-relaxed whitespace-pre-wrap">
                            {world.description}
                        </p>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            {t('worlddetail.no_description')}
                        </p>
                    )}
                </div>
                {world.id ? (
                    <WorldActionRow
                        label={t('worlddetail.world_id')}
                        value={world.id}
                        actionLabel={t('worlddetail.copy_world_id')}
                        onAction={onCopyWorldId}
                    />
                ) : null}
                {worldUrl ? (
                    <div className="border-border flex min-h-12 flex-col gap-2 border-b px-4 py-2.5 last:border-b-0">
                        <span className="text-muted-foreground text-sm">
                            {t('worlddetail.world_url')}
                        </span>
                        <span className="min-w-0 text-sm break-all">
                            {worldUrl}
                        </span>
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                onClick={onOpenWorldPage}
                                className="border-border mobile-pressable min-h-11 rounded-full border px-4 text-sm"
                            >
                                {t('worlddetail.open_world_page')}
                            </button>
                            <button
                                type="button"
                                onClick={onCopyWorldUrl}
                                className="border-border mobile-pressable min-h-11 rounded-full border px-4 text-sm"
                            >
                                {t('worlddetail.copy_world_url')}
                            </button>
                        </div>
                    </div>
                ) : null}
            </div>
        </div>
    );
}
