import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { BottomSheet } from '../feed/BottomSheet';

/**
 * 破坏性动作的确认面板（删除拍立得 / 删除自定义表情贴纸 / 批量删除）。
 *
 * 手机端没有桌面那套模态框服务（`useModalStore.confirm`），确认落到这块底部面板：
 * 取消与确认都是 ≥ 44px 的整宽按钮，执行中禁用确认。
 */
export function InventoryConfirmSheet({
    open,
    title,
    description,
    confirmLabel,
    busy = false,
    onCancel,
    onConfirm
}: {
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    busy?: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <BottomSheet
            open={open}
            title={title}
            closeLabel={t('common.close')}
            onClose={onCancel}
        >
            <div className="flex flex-col gap-4 px-2 pb-2">
                <p className="text-muted-foreground px-2 text-sm leading-relaxed">
                    {description}
                </p>
                <div className="flex gap-2">
                    <button
                        type="button"
                        onClick={onCancel}
                        className="border-border min-h-11 flex-1 rounded-full border text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('inventory.confirm_cancel')}
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={onConfirm}
                        className={cn(
                            'bg-destructive text-destructive-foreground min-h-11 flex-1 rounded-full text-sm disabled:opacity-50'
                        )}
                    >
                        {confirmLabel}
                    </button>
                </div>
            </div>
        </BottomSheet>
    );
}
