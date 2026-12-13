import { useTranslation } from 'react-i18next';

import { BottomSheet } from '../feed/BottomSheet';
import type { MobileFriendLogRow } from './friendLogRowModel';

/**
 * 行动作面板：查看资料 / 只看这个用户 / 删除这条记录。
 *
 * 桌面是右键筛选菜单（只看此人 / 只看此类型 / 排除此类型）+ 行内删除按钮；
 * 手机端没有右键，全部落到这块面板上，按钮整行高度（≥ 48px）。
 */
export function FriendLogActionSheet({
    row,
    displayName,
    pending,
    onClose,
    onOpenProfile,
    onOnlyUser,
    onRequestDelete
}: {
    row: MobileFriendLogRow | null;
    displayName: string;
    pending: boolean;
    onClose: () => void;
    onOpenProfile: (row: MobileFriendLogRow) => void;
    onOnlyUser: (row: MobileFriendLogRow) => void;
    onRequestDelete: (row: MobileFriendLogRow) => void;
}) {
    const { t } = useTranslation('mobile');
    return (
        <BottomSheet
            open={Boolean(row)}
            title={
                displayName
                    ? `${t('friendlog.row_actions.title')} · ${displayName}`
                    : t('friendlog.row_actions.title')
            }
            closeLabel={t('friendlog.row_actions.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-2 px-2 pt-1">
                <button
                    type="button"
                    disabled={!row?.userId}
                    onClick={() => {
                        if (row) {
                            onOpenProfile(row);
                        }
                    }}
                    className="border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-base active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    <span className="min-w-0 truncate">
                        {t('friendlog.row_actions.open_profile')}
                    </span>
                </button>
                <button
                    type="button"
                    disabled={!row?.userId}
                    onClick={() => {
                        if (row) {
                            onOnlyUser(row);
                        }
                    }}
                    className="border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-base active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    <span className="min-w-0 truncate">
                        {t('friendlog.row_actions.only_user')}
                    </span>
                </button>
                <button
                    type="button"
                    disabled={pending || !row}
                    onClick={() => {
                        if (row) {
                            onRequestDelete(row);
                        }
                    }}
                    className="border-border text-destructive flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-base active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    <span className="min-w-0 truncate">
                        {t('friendlog.row_actions.delete')}
                    </span>
                </button>
            </div>
        </BottomSheet>
    );
}

/** 删除确认面板（桌面是模态确认框；手机端用同一块底部面板）。 */
export function FriendLogDeleteConfirmSheet({
    row,
    pending,
    onCancel,
    onConfirm
}: {
    row: MobileFriendLogRow | null;
    pending: boolean;
    onCancel: () => void;
    onConfirm: (row: MobileFriendLogRow) => void;
}) {
    const { t } = useTranslation('mobile');
    return (
        <BottomSheet
            open={Boolean(row)}
            title={t('friendlog.delete.confirm_title')}
            closeLabel={t('friendlog.delete.cancel')}
            onClose={onCancel}
        >
            <div className="flex flex-col gap-3 px-2 pt-1 pb-2">
                <p className="text-muted-foreground px-1 text-sm leading-relaxed">
                    {t('friendlog.delete.confirm_description')}
                </p>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        disabled={pending}
                        onClick={onCancel}
                        className="border-border min-h-12 flex-1 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {t('friendlog.delete.cancel')}
                    </button>
                    <button
                        type="button"
                        disabled={pending || !row}
                        onClick={() => {
                            if (row) {
                                onConfirm(row);
                            }
                        }}
                        className="bg-destructive text-destructive-foreground min-h-12 flex-1 rounded-full px-4 text-sm font-medium disabled:opacity-50"
                    >
                        {t('friendlog.delete.confirm')}
                    </button>
                </div>
            </div>
        </BottomSheet>
    );
}
