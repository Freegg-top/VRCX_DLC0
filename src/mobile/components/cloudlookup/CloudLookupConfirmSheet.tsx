import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { BottomSheet } from '../feed/BottomSheet';

/**
 * 二次确认面板（底部弹出）。
 *
 * 桌面用模态 confirm 服务（`useModalStore().confirm`）；手机端落到这块面板：
 * 取消与确认都是 ≥ 44px 的整宽按钮。回溯 / 全量回溯 / 移除目标在执行前都要过这里，
 * 确认之前一条云端命令都不会发。
 */
export function CloudLookupConfirmSheet({
    open,
    title,
    description,
    confirmLabel,
    destructive = false,
    busy = false,
    onCancel,
    onConfirm
}: {
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    destructive?: boolean;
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
                        {t('common.cancel')}
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={onConfirm}
                        data-testid="cloud-lookup-confirm"
                        className={cn(
                            'min-h-11 flex-1 rounded-full text-sm disabled:opacity-50',
                            destructive
                                ? 'bg-destructive text-destructive-foreground'
                                : 'bg-primary text-primary-foreground'
                        )}
                    >
                        {confirmLabel}
                    </button>
                </div>
            </div>
        </BottomSheet>
    );
}
