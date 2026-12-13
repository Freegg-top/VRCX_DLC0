import {
    GiftIcon,
    MoreHorizontalIcon,
    PackageIcon,
    SparklesIcon
} from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { formatDateFilter } from '@/lib/dateTime';
import { cn } from '@/lib/utils';

import {
    buildMobileInventoryItemView,
    type MobileInventoryRow
} from './inventoryModel';
import { InventoryThumb } from './InventoryThumb';

/** 卡片里的小徽标（已装备 / 已归档 / 类型）。 */
function InventoryBadge({
    children,
    tone = 'muted'
}: {
    children: string;
    tone?: 'muted' | 'primary';
}) {
    return (
        <span
            className={cn(
                'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none',
                tone === 'primary'
                    ? 'bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground border'
            )}
        >
            {children}
        </span>
    );
}

/**
 * 库存物品卡片（桌面 `InventoryItemCard` 的触屏版）。
 *
 * - 整块可点 = 打开详情抽屉（桌面点开的是图片预览；手机上详情里再给大图）；
 * - 主动作按桌面口径：礼包 = 拆开，可装备的资料装饰 = 装备 / 卸下；
 * - 归档 / 取消归档等次要动作收进「更多」面板，不在卡片上堆按钮。
 */
export function InventoryItemCard({
    row,
    ownerUserId,
    mutating,
    onOpen,
    onOpenActions,
    onPrimaryAction
}: {
    row: MobileInventoryRow;
    ownerUserId: string;
    mutating: boolean;
    onOpen: () => void;
    onOpenActions: () => void;
    onPrimaryAction: (action: 'consume-bundle' | 'equip' | 'unequip') => void;
}) {
    const { t } = useTranslation('mobile');
    const view = useMemo(
        () => buildMobileInventoryItemView(row, ownerUserId),
        [row, ownerUserId]
    );
    const timestamp = view.createdAt
        ? formatDateFilter(view.createdAt, 'long')
        : '';
    const typeLabel = view.typeLabelKey ? t(view.typeLabelKey) : view.typeLabel;

    return (
        <div className="border-border bg-card flex flex-col gap-2 rounded-xl border p-3">
            <button
                type="button"
                onClick={onOpen}
                className="mobile-pressable flex min-h-12 w-full items-start gap-3 rounded-lg text-left"
            >
                <InventoryThumb
                    url={view.imageUrl}
                    alt={view.title}
                    Icon={PackageIcon}
                    fit="contain"
                    className="size-16"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium">
                            {view.title}
                        </span>
                        {view.equipped ? (
                            <InventoryBadge tone="primary">
                                {t('inventory.badge_equipped')}
                            </InventoryBadge>
                        ) : null}
                        {view.archived ? (
                            <InventoryBadge>
                                {t('inventory.badge_archived')}
                            </InventoryBadge>
                        ) : null}
                        {typeLabel ? (
                            <InventoryBadge>{typeLabel}</InventoryBadge>
                        ) : null}
                    </span>
                    {view.description ? (
                        <span className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">
                            {view.description}
                        </span>
                    ) : null}
                    {timestamp ? (
                        <span className="text-muted-foreground truncate text-xs tabular-nums">
                            {timestamp}
                        </span>
                    ) : null}
                </span>
            </button>

            <div className="flex items-center gap-2">
                {view.primaryAction ? (
                    <button
                        type="button"
                        disabled={mutating}
                        onClick={() => onPrimaryAction(view.primaryAction!)}
                        className={cn(
                            'flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm disabled:opacity-50',
                            view.primaryAction === 'unequip'
                                ? 'border-border text-foreground active:bg-[var(--state-pressed-surface)]'
                                : 'border-primary bg-primary text-primary-foreground'
                        )}
                    >
                        {view.primaryAction === 'consume-bundle' ? (
                            <GiftIcon className="size-4" aria-hidden="true" />
                        ) : (
                            <SparklesIcon
                                className="size-4"
                                aria-hidden="true"
                            />
                        )}
                        {t(
                            view.primaryAction === 'consume-bundle'
                                ? 'inventory.action_consume_bundle'
                                : view.primaryAction === 'unequip'
                                  ? 'inventory.action_unequip'
                                  : 'inventory.action_equip'
                        )}
                    </button>
                ) : null}
                <button
                    type="button"
                    aria-label={t('inventory.action_more')}
                    disabled={mutating}
                    onClick={onOpenActions}
                    className="text-muted-foreground ml-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    <MoreHorizontalIcon className="size-5" aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}
