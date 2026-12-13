import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { BottomSheet } from '../feed/BottomSheet';

export type MobileInventoryRowAction = {
    key: string;
    label: string;
    Icon: LucideIcon;
    destructive?: boolean;
    disabled?: boolean;
    onSelect: () => void;
};

/**
 * 行操作面板（桌面卡片右上角菜单的触屏版）。
 *
 * 手机端没有悬浮菜单：次要动作（归档 / 删除 / 看大图…）统一落到这块底部面板，
 * 每项都是 ≥ 44px 的整宽按钮；破坏性动作用 `text-destructive` 标红。
 */
export function InventoryRowActionSheet({
    open,
    title,
    actions,
    onClose
}: {
    open: boolean;
    title: string;
    actions: readonly MobileInventoryRowAction[];
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <BottomSheet
            open={open}
            title={title}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-1 px-2 pb-2">
                {actions.map((action) => (
                    <button
                        key={action.key}
                        type="button"
                        disabled={action.disabled}
                        onClick={() => {
                            onClose();
                            action.onSelect();
                        }}
                        className={cn(
                            'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm',
                            'active:bg-[var(--state-pressed-surface)] disabled:opacity-50',
                            action.destructive && 'text-destructive'
                        )}
                    >
                        <action.Icon
                            className="size-4 shrink-0"
                            aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate">
                            {action.label}
                        </span>
                    </button>
                ))}
            </div>
        </BottomSheet>
    );
}
