import { useTranslation } from 'react-i18next';

import { BottomSheet } from '../feed/BottomSheet';

/**
 * 刷新确认面板。
 *
 * 桌面是模态确认框（提示要重新拉取多少位好友、预计几分钟）；手机端用同一块
 * 底部面板，确认后后台 1 人/秒重拉，界面显示进度。
 */
export function FriendGroupsRefreshSheet({
    open,
    friendCount,
    pending,
    onCancel,
    onConfirm
}: {
    open: boolean;
    friendCount: number;
    pending: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    const { t } = useTranslation('mobile');
    const minutes = Math.max(1, Math.ceil(friendCount / 60));
    return (
        <BottomSheet
            open={open}
            title={t('friendgroups.refresh_confirm_title')}
            closeLabel={t('friendgroups.refresh_confirm_cancel')}
            onClose={onCancel}
        >
            <div className="flex flex-col gap-3 px-2 pt-1 pb-2">
                <p className="text-muted-foreground px-1 text-sm leading-relaxed">
                    {t('friendgroups.refresh_confirm', {
                        count: friendCount,
                        minutes
                    })}
                </p>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        disabled={pending}
                        onClick={onCancel}
                        className="border-border min-h-12 flex-1 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {t('friendgroups.refresh_confirm_cancel')}
                    </button>
                    <button
                        type="button"
                        disabled={pending}
                        onClick={onConfirm}
                        className="bg-primary text-primary-foreground min-h-12 flex-1 rounded-full px-4 text-sm font-medium disabled:opacity-50"
                    >
                        {t('friendgroups.refresh_confirm_ok')}
                    </button>
                </div>
            </div>
        </BottomSheet>
    );
}
