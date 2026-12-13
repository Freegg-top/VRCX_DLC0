import {
    CheckIcon,
    ImageIcon,
    MoreHorizontalIcon,
    StarIcon
} from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { formatDateFilter } from '@/lib/dateTime';
import { cn } from '@/lib/utils';

import { buildMobilePrintView, type MobilePrintRow } from './inventoryModel';
import { InventoryThumb } from './InventoryThumb';

/**
 * 拍立得卡片（桌面 `GalleryPrintsTab` 瓦片的触屏版）。
 *
 * - 收藏星标直接放在卡片上（桌面在瓦片菜单里），删除仍然收进「更多」面板；
 * - 选择模式下整块变成选择开关（桌面 `useTileSelectionState` 的触屏版，不做框选）；
 * - 图片比例照桌面 `aspect-[2048/1440]` + `contain`。
 */
export function PrintCard({
    print,
    endpointDomain,
    favorite,
    selectionMode,
    selected,
    mutating,
    onOpen,
    onToggleFavorite,
    onOpenActions,
    onToggleSelected
}: {
    print: MobilePrintRow;
    endpointDomain: string | null;
    favorite: boolean;
    selectionMode: boolean;
    selected: boolean;
    mutating: boolean;
    onOpen: () => void;
    onToggleFavorite: () => void;
    onOpenActions: () => void;
    onToggleSelected: () => void;
}) {
    const { t } = useTranslation('mobile');
    const view = useMemo(
        () => buildMobilePrintView(print, endpointDomain),
        [print, endpointDomain]
    );
    const timestamp = view.timestamp
        ? formatDateFilter(view.timestamp, 'long')
        : '';

    const body = (
        <>
            <span className="relative block w-full">
                <InventoryThumb
                    url={view.imageUrl}
                    alt={view.title}
                    Icon={ImageIcon}
                    fit="contain"
                    className="aspect-[2048/1440] w-full rounded-lg"
                />
                {favorite ? (
                    <span className="bg-background/80 border-border absolute top-2 left-2 flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] leading-none">
                        <StarIcon
                            className="size-3 fill-current text-amber-400"
                            aria-hidden="true"
                        />
                        {t('inventory.badge_favorite')}
                    </span>
                ) : null}
                {selectionMode ? (
                    <span
                        aria-hidden="true"
                        className={cn(
                            'absolute top-2 right-2 flex size-6 items-center justify-center rounded-full border',
                            selected
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-background/80'
                        )}
                    >
                        {selected ? <CheckIcon className="size-4" /> : null}
                    </span>
                ) : null}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">
                    {view.note || t('inventory.category_prints')}
                </span>
                {view.worldName || timestamp ? (
                    <span className="text-muted-foreground truncate text-xs tabular-nums">
                        {[view.worldName, timestamp]
                            .filter(Boolean)
                            .join(' · ')}
                    </span>
                ) : null}
            </span>
        </>
    );

    return (
        <div
            className={cn(
                'border-border bg-card flex flex-col gap-2 rounded-xl border p-3',
                selected && 'ring-primary ring-2'
            )}
        >
            {selectionMode ? (
                <button
                    type="button"
                    aria-pressed={selected}
                    onClick={onToggleSelected}
                    className="mobile-pressable flex w-full flex-col gap-2 rounded-lg text-left"
                >
                    {body}
                </button>
            ) : (
                <button
                    type="button"
                    onClick={onOpen}
                    className="mobile-pressable flex w-full flex-col gap-2 rounded-lg text-left"
                >
                    {body}
                </button>
            )}

            {selectionMode ? null : (
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        aria-pressed={favorite}
                        aria-label={t(
                            favorite
                                ? 'inventory.action_unfavorite'
                                : 'inventory.action_favorite'
                        )}
                        disabled={mutating}
                        onClick={onToggleFavorite}
                        className="border-border flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        <StarIcon
                            className={cn(
                                'size-4',
                                favorite && 'fill-current text-amber-400'
                            )}
                            aria-hidden="true"
                        />
                        {t(
                            favorite
                                ? 'inventory.action_unfavorite'
                                : 'inventory.action_favorite'
                        )}
                    </button>
                    <button
                        type="button"
                        aria-label={t('inventory.action_more')}
                        disabled={mutating}
                        onClick={onOpenActions}
                        className="text-muted-foreground ml-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        <MoreHorizontalIcon
                            className="size-5"
                            aria-hidden="true"
                        />
                    </button>
                </div>
            )}
        </div>
    );
}
