import { useTranslation } from 'react-i18next';

import { BottomSheet } from '../feed/BottomSheet';

/**
 * 强制重新查询的二次确认（桌面用 `useModalStore.confirm`，手机端落到底部面板）。
 *
 * 桌面文案带条数与预计时长（1 人/秒），手机端保留同一口径：
 * 候选对象越多越要提醒用户「会跑一会儿，可以先去别的页面」。
 */
export function FriendNetworkConfirmSheet({
    description,
    onClose,
    onConfirm,
    open
}: {
    description: string;
    onClose: () => void;
    onConfirm: () => void;
    open: boolean;
}) {
    const { t } = useTranslation('mobile');

    return (
        <BottomSheet
            open={open}
            title={t('friendnetwork.refresh')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pt-1">
                <p className="text-sm leading-relaxed">{description}</p>
                <div className="flex items-center justify-end gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            onConfirm();
                            onClose();
                        }}
                        className="bg-primary text-primary-foreground min-h-11 rounded-full px-5 text-sm"
                    >
                        {t('common.confirm')}
                    </button>
                </div>
            </div>
        </BottomSheet>
    );
}
