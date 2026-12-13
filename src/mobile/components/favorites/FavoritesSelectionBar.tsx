import {
    ArrowDownToLineIcon,
    ArrowUpToLineIcon,
    CopyIcon,
    MoveRightIcon,
    Trash2Icon,
    XIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

/**
 * 多选批量条（桌面 `FavoritesSelectionBar` 的触屏版）。
 *
 * 桌面是浮在列表底部的选择条 + 下拉子菜单；手机端：
 * - 第一行：已选数量 + 全选 / 取消全选 + 退出多选；
 * - 第二行：移动 / 复制 / 批量移出（+ 自定义顺序时的置顶 / 置底），都是 ≥ 44px 的按钮；
 * - 复制 / 移动的目标分组由 `FavoriteTransferSheet` 选。
 */
export function FavoritesSelectionBar({
    active,
    selectedCount,
    isAllSelected,
    canMove,
    canCopy,
    canReorder,
    busy = false,
    onSelectAll,
    onClearSelection,
    onMove,
    onCopy,
    onBulkRemove,
    onMoveToEdge
}: {
    /** 多选模式是否打开（打开但还没选中也显示，方便退出）。 */
    active: boolean;
    selectedCount: number;
    isAllSelected: boolean;
    canMove: boolean;
    canCopy: boolean;
    canReorder: boolean;
    busy?: boolean;
    onSelectAll: () => void;
    onClearSelection: () => void;
    onMove: () => void;
    onCopy: () => void;
    onBulkRemove: () => void;
    onMoveToEdge: (edge: 'top' | 'bottom') => void;
}) {
    const { t } = useTranslation('mobile');
    if (!active) {
        return null;
    }

    const actionClassName =
        'flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-40';

    return (
        <div
            className="border-border bg-background shrink-0 border-t px-3 pt-2 pb-2"
            style={{ paddingBottom: 'var(--mobile-safe-bottom)' }}
        >
            <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium tabular-nums">
                    {t('favorites.selection.count', { count: selectedCount })}
                </span>
                <button
                    type="button"
                    onClick={onSelectAll}
                    className="text-muted-foreground min-h-11 rounded-full px-3 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t(
                        isAllSelected
                            ? 'favorites.selection.deselect_all'
                            : 'favorites.selection.select_all'
                    )}
                </button>
                <button
                    type="button"
                    aria-label={t('favorites.selection.exit')}
                    onClick={onClearSelection}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                >
                    <XIcon className="size-5" />
                </button>
            </div>
            <div className="mobile-scroll mt-1 flex items-center gap-2 overflow-x-auto">
                <button
                    type="button"
                    disabled={busy || !canMove || !selectedCount}
                    onClick={onMove}
                    className={cn(actionClassName, 'shrink-0')}
                >
                    <MoveRightIcon className="size-4" />
                    {t('favorites.selection.move')}
                </button>
                <button
                    type="button"
                    disabled={busy || !canCopy || !selectedCount}
                    onClick={onCopy}
                    className={cn(actionClassName, 'shrink-0')}
                >
                    <CopyIcon className="size-4" />
                    {t('favorites.selection.copy')}
                </button>
                {canReorder ? (
                    <>
                        <button
                            type="button"
                            disabled={busy || !selectedCount}
                            onClick={() => onMoveToEdge('top')}
                            className={cn(actionClassName, 'shrink-0')}
                        >
                            <ArrowUpToLineIcon className="size-4" />
                            {t('favorites.item.move_to_top')}
                        </button>
                        <button
                            type="button"
                            disabled={busy || !selectedCount}
                            onClick={() => onMoveToEdge('bottom')}
                            className={cn(actionClassName, 'shrink-0')}
                        >
                            <ArrowDownToLineIcon className="size-4" />
                            {t('favorites.item.move_to_bottom')}
                        </button>
                    </>
                ) : null}
                <button
                    type="button"
                    disabled={busy || !selectedCount}
                    onClick={onBulkRemove}
                    className={cn(actionClassName, 'text-destructive shrink-0')}
                >
                    <Trash2Icon className="size-4" />
                    {t('favorites.selection.bulk_remove')}
                </button>
            </div>
        </div>
    );
}
