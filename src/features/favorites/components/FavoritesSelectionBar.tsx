import {
    ArrowDownToLineIcon,
    ArrowUpToLineIcon,
    CopyIcon,
    MoveRightIcon,
    Trash2Icon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import { SelectionActionBar } from '@/components/layout/SelectionActionBar';
import { Button } from '@/ui/shadcn/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';

import type { FavoriteGroupView } from '../favoritesTypes';
import { isFavoriteMoveTargetOverCapacity } from '../favoriteTransfer';
import { useActingUnsupportedWriteLock } from '../useActingUnsupportedWriteLock';

type FavoritesSelectionBarProps = {
    selectedCount: number;
    isAllSelected: boolean;
    moveTargets: FavoriteGroupView[];
    copyTargets: FavoriteGroupView[];
    showCopyIdsButton: boolean;
    actionsDisabled: boolean;
    onSelectAll(): void;
    onClearSelection(): void;
    onCopyIds(): void;
    onCopySelection(target: FavoriteGroupView): void;
    onMoveSelection(target: FavoriteGroupView): void;
    onBulkRemove(): void;
    onMoveToTop?(): void;
    onMoveToBottom?(): void;
};

function favoriteMoveTargetLabel(target: FavoriteGroupView): string {
    if (typeof target.capacity === 'number' && target.capacity > 0) {
        return `${target.label} (${target.count ?? 0}/${target.capacity})`;
    }
    if (typeof target.count === 'number') {
        return `${target.label} (${target.count})`;
    }
    return target.label;
}

function FavoriteTransferTargetsMenu({
    icon,
    triggerLabel,
    triggerTitle,
    listLabel,
    targets,
    selectedCount,
    actionsDisabled,
    onSelect
}: {
    icon: ReactNode;
    triggerLabel: string;
    triggerTitle?: string;
    listLabel: string;
    targets: FavoriteGroupView[];
    selectedCount: number;
    actionsDisabled: boolean;
    onSelect(target: FavoriteGroupView): void;
}) {
    const remoteTargets = targets.filter(
        (target) => target.source === 'remote'
    );
    const localTargets = targets.filter((target) => target.source === 'local');
    const showSeparator = remoteTargets.length > 0 && localTargets.length > 0;

    function renderTargetItems(items: FavoriteGroupView[], prefix: string) {
        return items.map((target) => (
            <DropdownMenuItem
                key={`${prefix}:${target.key}`}
                disabled={isFavoriteMoveTargetOverCapacity(
                    target,
                    selectedCount
                )}
                onClick={() => onSelect(target)}
            >
                {favoriteMoveTargetLabel(target)}
            </DropdownMenuItem>
        ));
    }

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={actionsDisabled || targets.length === 0}
                        title={triggerTitle}
                    >
                        {icon}
                        {triggerLabel}
                    </Button>
                }
            />
            <DropdownMenuContent align="center" className="w-64">
                <DropdownMenuGroup>
                    <DropdownMenuLabel>{listLabel}</DropdownMenuLabel>
                    {renderTargetItems(remoteTargets, 'remote')}
                    {showSeparator ? <DropdownMenuSeparator /> : null}
                    {renderTargetItems(localTargets, 'local')}
                </DropdownMenuGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function FavoritesSelectionBar({
    selectedCount,
    isAllSelected,
    moveTargets,
    copyTargets,
    showCopyIdsButton,
    actionsDisabled,
    onSelectAll,
    onClearSelection,
    onCopyIds,
    onCopySelection,
    onMoveSelection,
    onBulkRemove,
    onMoveToTop,
    onMoveToBottom
}: FavoritesSelectionBarProps) {
    const { t } = useTranslation();
    // 聚合态只读：移动 / 复制到分组 / 批量取消收藏 / 调整顺序都是写操作。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    // 安全锁（临时）：聚焦到别的账号时，批量删除 / 移动 / 复制还没接 acting，
    // 必须禁用 —— 否则会静默写到会话账号。本地排序（appLocalFavoriteReorder）
    // 已接 acting，不在锁内。
    const { locked: actingWriteLocked, lockHint: actingWriteLockHint } =
        useActingUnsupportedWriteLock();
    const lockedTitle = lockHint || actingWriteLockHint || undefined;
    const writeActionsDisabled = actionsDisabled || accountActionsLocked;
    const transferActionsDisabled = writeActionsDisabled || actingWriteLocked;

    if (selectedCount === 0) {
        return null;
    }

    return (
        <SelectionActionBar
            status={t('view.favorite.selection.count', {
                count: selectedCount
            })}
            selectAllLabel={
                isAllSelected
                    ? t('view.favorite.deselect_all')
                    : t('view.favorite.select_all')
            }
            clearLabel={t('common.actions.clear')}
            onSelectAll={onSelectAll}
            onClearSelection={onClearSelection}
        >
            {accountActionsLocked ? (
                <span
                    data-account-bound-actions-hint=""
                    className="text-muted-foreground px-1.5 text-xs"
                >
                    {lockHint}
                </span>
            ) : null}
            {actingWriteLocked ? (
                <span
                    data-acting-unsupported-write-hint=""
                    className="text-muted-foreground px-1.5 text-xs"
                >
                    {actingWriteLockHint}
                </span>
            ) : null}
            {onMoveToTop ? (
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title={lockedTitle}
                    disabled={writeActionsDisabled}
                    onClick={onMoveToTop}
                >
                    <ArrowUpToLineIcon data-icon="inline-start" />
                    {t('view.favorite.order.move_to_top')}
                </Button>
            ) : null}
            {onMoveToBottom ? (
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title={lockedTitle}
                    disabled={writeActionsDisabled}
                    onClick={onMoveToBottom}
                >
                    <ArrowDownToLineIcon data-icon="inline-start" />
                    {t('view.favorite.order.move_to_bottom')}
                </Button>
            ) : null}
            {showCopyIdsButton ? (
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={actionsDisabled}
                    onClick={onCopyIds}
                >
                    <CopyIcon data-icon="inline-start" />
                    {t('view.favorite.action.copy_ids')}
                </Button>
            ) : null}
            <FavoriteTransferTargetsMenu
                icon={<CopyIcon data-icon="inline-start" />}
                triggerLabel={t('view.favorite.action.copy_to')}
                triggerTitle={lockedTitle}
                listLabel={t('view.favorite.action.copy_to')}
                targets={copyTargets}
                selectedCount={selectedCount}
                actionsDisabled={transferActionsDisabled}
                onSelect={onCopySelection}
            />
            <FavoriteTransferTargetsMenu
                icon={<MoveRightIcon data-icon="inline-start" />}
                triggerLabel={t('view.favorite.action.move')}
                triggerTitle={lockedTitle}
                listLabel={t('view.favorite.action.move_to')}
                targets={moveTargets}
                selectedCount={selectedCount}
                actionsDisabled={transferActionsDisabled}
                onSelect={onMoveSelection}
            />
            <Button
                type="button"
                size="sm"
                variant="ghost"
                title={lockedTitle}
                disabled={transferActionsDisabled}
                onClick={onBulkRemove}
            >
                <Trash2Icon data-icon="inline-start" />
                {t('view.favorite.bulk_unfavorite')}
            </Button>
        </SelectionActionBar>
    );
}

export { FavoritesSelectionBar };
