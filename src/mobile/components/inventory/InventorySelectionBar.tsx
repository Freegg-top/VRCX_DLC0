import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import type { MobileInventoryBulkProgress } from '../../state/mobileInventoryStore';

/**
 * 拍立得选择模式的底部操作条（桌面 `GallerySelectionBar` 的触屏版）。
 *
 * - 全选 / 取消选择、批量收藏 / 取消收藏、批量删除（已收藏的不可删，桌面同口径）；
 * - 批量删除进行中显示进度与「取消删除」（桌面是带取消的进度 toast）。
 */
export function InventorySelectionBar({
    selectedCount,
    deletableCount,
    isAllSelected,
    busy,
    progress,
    onSelectAll,
    onClearSelection,
    onFavorite,
    onUnfavorite,
    onDelete,
    onCancel
}: {
    selectedCount: number;
    deletableCount: number;
    isAllSelected: boolean;
    busy: boolean;
    progress: MobileInventoryBulkProgress | null;
    onSelectAll: () => void;
    onClearSelection: () => void;
    onFavorite: () => void;
    onUnfavorite: () => void;
    onDelete: () => void;
    onCancel: () => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div
            className="border-border bg-background fixed inset-x-0 bottom-0 z-40 flex flex-col gap-2 border-t px-3 pt-2"
            style={{ paddingBottom: 'var(--mobile-safe-bottom)' }}
        >
            <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium tabular-nums">
                    {t('inventory.selection_selected', {
                        count: selectedCount
                    })}
                </span>
                <button
                    type="button"
                    disabled={busy}
                    onClick={isAllSelected ? onClearSelection : onSelectAll}
                    className="border-border min-h-11 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {isAllSelected
                        ? t('inventory.selection_clear')
                        : t('inventory.selection_select_all')}
                </button>
            </div>

            {progress ? (
                <div className="flex min-h-11 items-center gap-2">
                    <Spinner className="size-4" />
                    <span className="text-muted-foreground text-xs tabular-nums">
                        {t('inventory.selection_deleting', {
                            done: progress.done,
                            total: progress.total
                        })}
                    </span>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="border-border ml-auto min-h-11 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('inventory.selection_cancel')}
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-3 gap-2 pb-2">
                    <button
                        type="button"
                        disabled={busy || selectedCount === 0}
                        onClick={onFavorite}
                        className="border-border min-h-11 rounded-full border text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {t('inventory.selection_favorite')}
                    </button>
                    <button
                        type="button"
                        disabled={busy || selectedCount === 0}
                        onClick={onUnfavorite}
                        className="border-border min-h-11 rounded-full border text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {t('inventory.selection_unfavorite')}
                    </button>
                    <button
                        type="button"
                        disabled={busy || deletableCount === 0}
                        onClick={onDelete}
                        className={cn(
                            'bg-destructive text-destructive-foreground min-h-11 rounded-full text-sm disabled:opacity-50'
                        )}
                    >
                        {t('inventory.selection_delete')}
                    </button>
                </div>
            )}
        </div>
    );
}
