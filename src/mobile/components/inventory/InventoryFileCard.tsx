import { ImageIcon, MoreHorizontalIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    buildMobileInventoryFileView,
    shortMobileAssetId,
    type MobileInventoryCategory,
    type MobileInventoryRow
} from './inventoryModel';
import { InventoryThumb } from './InventoryThumb';

/**
 * 自定义表情 / 贴纸卡片（桌面 `InventoryFileCard` 的触屏版）。
 *
 * 桌面的表情 / 贴纸卡片不显示文件名（`hideFileName`），只留图片 + 动画参数徽标；
 * 手机端照做：没有可显示的名字时只给短 id，避免一屏 `file_xxx_blob`。
 * 点卡片 = 看大图（桌面 `openImagePreview`），删除收进「更多」面板。
 */
export function InventoryFileCard({
    row,
    category,
    mutating,
    onPreview,
    onOpenActions
}: {
    row: MobileInventoryRow;
    category: MobileInventoryCategory;
    mutating: boolean;
    onPreview: () => void;
    onOpenActions: () => void;
}) {
    const { t } = useTranslation('mobile');
    const view = useMemo(
        () => buildMobileInventoryFileView(row, category),
        [row, category]
    );

    return (
        <div className="border-border bg-card flex items-center gap-3 rounded-xl border p-3">
            <button
                type="button"
                aria-label={t('inventory.action_preview')}
                onClick={onPreview}
                className="mobile-pressable flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg text-left"
            >
                <InventoryThumb
                    url={view.imageUrl}
                    alt={view.title}
                    Icon={ImageIcon}
                    fit="contain"
                    className="size-16"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                    {view.hideTitle ? null : (
                        <span className="truncate text-sm font-medium">
                            {view.title}
                        </span>
                    )}
                    <span className="text-muted-foreground truncate text-xs">
                        {shortMobileAssetId(view.id)}
                    </span>
                    {view.badges.length ? (
                        <span className="flex flex-wrap gap-1">
                            {view.badges.map((badge) => (
                                <span
                                    key={badge.key}
                                    className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-none"
                                >
                                    {badge.label}
                                    {badge.unitKey ? t(badge.unitKey) : ''}
                                </span>
                            ))}
                        </span>
                    ) : null}
                </span>
            </button>
            <button
                type="button"
                aria-label={t('inventory.action_more')}
                disabled={mutating}
                onClick={onOpenActions}
                className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
            >
                <MoreHorizontalIcon className="size-5" aria-hidden="true" />
            </button>
        </div>
    );
}
