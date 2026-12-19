import { ListChecksIcon, MoveRightIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import type { FavoriteGroupView } from '../favoritesTypes';
import { FavoriteTransferTargetsMenu } from './FavoritesSelectionBar';

type FavoritesBulkActionBarProps = {
    selectedCount: number;
    /** 当前分组可选的移动目标（已排除当前分组 / 超出容量的目标在菜单里禁用）。 */
    moveTargets: FavoriteGroupView[];
    /** 选中的条目里有不支持批量写操作的（例如模型历史）时为 true。 */
    actionsDisabled: boolean;
    /** 逐条执行中：所有写按钮禁用。 */
    pending: boolean;
    onSelectAll(): void;
    onClearSelection(): void;
    onMoveSelection(target: FavoriteGroupView): void;
    onDeleteSelection(): void;
    onExit(): void;
};

/**
 * 多选模式顶部的操作栏：已选数量 / 全选 / 取消选择 / 移动到分组… / 删除 / 退出。
 *
 * 账号守卫与单条操作一致：聚合态只读时写按钮禁用并给出同样的提示（`lockHint`）。
 */
function FavoritesBulkActionBar({
    selectedCount,
    moveTargets,
    actionsDisabled,
    pending,
    onSelectAll,
    onClearSelection,
    onMoveSelection,
    onDeleteSelection,
    onExit
}: FavoritesBulkActionBarProps) {
    const { t } = useTranslation();
    // 聚合态只读：移动 / 删除都是写操作。聚焦态不在锁内（命令按聚焦账号身份执行）。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const lockedTitle = lockHint || undefined;
    const nothingSelected = selectedCount === 0;
    const writeActionsDisabled =
        actionsDisabled || accountActionsLocked || pending || nothingSelected;

    return (
        <div
            role="toolbar"
            aria-label={t('view.favorite.bulk.enter')}
            data-testid="favorites-bulk-bar"
            className="bg-muted/40 mb-3 flex min-w-0 flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1.5"
        >
            <ListChecksIcon
                className="text-muted-foreground size-4 shrink-0"
                strokeWidth={1.75}
            />
            <span className="text-muted-foreground px-1 text-sm font-medium whitespace-nowrap tabular-nums">
                {t('view.favorite.selection.count', { count: selectedCount })}
            </span>
            {pending ? <Spinner className="size-4" /> : null}
            {accountActionsLocked ? (
                <span
                    data-account-bound-actions-hint=""
                    className="text-muted-foreground px-1.5 text-xs"
                >
                    {lockHint}
                </span>
            ) : null}
            <div className="ms-auto flex min-w-0 flex-wrap items-center gap-1.5">
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={onSelectAll}
                >
                    {t('view.favorite.select_all')}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending || nothingSelected}
                    onClick={onClearSelection}
                >
                    {t('view.favorite.bulk.clear_selection')}
                </Button>
                <FavoriteTransferTargetsMenu
                    icon={
                        <MoveRightIcon
                            data-icon="inline-start"
                            strokeWidth={1.75}
                        />
                    }
                    triggerLabel={t('view.favorite.bulk.move_to_group')}
                    triggerTitle={lockedTitle}
                    listLabel={t('view.favorite.action.move_to')}
                    targets={moveTargets}
                    selectedCount={selectedCount}
                    actionsDisabled={writeActionsDisabled}
                    onSelect={onMoveSelection}
                />
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive"
                    title={lockedTitle}
                    disabled={writeActionsDisabled}
                    onClick={onDeleteSelection}
                >
                    <Trash2Icon data-icon="inline-start" strokeWidth={1.75} />
                    {t('common.actions.delete')}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={onExit}
                >
                    <XIcon data-icon="inline-start" strokeWidth={1.75} />
                    {t('view.favorite.bulk.exit')}
                </Button>
            </div>
        </div>
    );
}

export { FavoritesBulkActionBar };
