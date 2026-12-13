import {
    ArrowLeftIcon,
    UserIcon,
    UserRoundMinusIcon,
    UsersIcon
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { Spinner } from '@/ui/shadcn/spinner';

import { BottomSheet } from '../feed/BottomSheet';
import { SettingsFailure } from '../settings/SettingsPrimitives';
import type { MobileWatchedRow } from './watchedModel';

const ACTION_BUTTON_CLASS_NAME =
    'border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-base active:bg-[var(--state-pressed-surface)] disabled:opacity-50';

/**
 * 关注行操作面板。
 *
 * 桌面是行内图标按钮（悬浮提示），手机端没有右键 / 悬停：全部收进这块底部面板 ——
 * 查看资料、共同好友、取消关注。取消关注带二次确认（写的是某个账号的关注名单，
 * 误触会丢关注记录）。
 */
export function WatchedRowActionSheet({
    row,
    displayName,
    pending,
    canReadMutual,
    mutualHint,
    failure,
    onClose,
    onOpenMutual,
    onRemove
}: {
    row: MobileWatchedRow | null;
    displayName: string;
    pending: boolean;
    /** 共同好友快照能否读取（后端命令固定按活跃会话取 owner）。 */
    canReadMutual: boolean;
    mutualHint: string;
    failure: { message: string; detail: string } | null;
    onClose: () => void;
    onOpenMutual: (row: MobileWatchedRow) => void;
    onRemove: (row: MobileWatchedRow) => void;
}) {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    // 二次确认按 userId 记忆：换了行自动回到动作列表，不需要 effect。
    const [confirmUserId, setConfirmUserId] = useState<string | null>(null);
    const confirming = Boolean(row) && confirmUserId === row?.userId;

    return (
        <BottomSheet
            open={Boolean(row)}
            title={
                displayName
                    ? `${t('watched.row_actions.title')} · ${displayName}`
                    : t('watched.row_actions.title')
            }
            closeLabel={t('watched.row_actions.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-2 px-2 pt-1">
                {failure ? (
                    <SettingsFailure
                        message={failure.message}
                        detail={failure.detail}
                    />
                ) : null}

                {confirming && row ? (
                    <>
                        <p className="px-1 text-sm font-medium">
                            {t('watched.row_actions.unwatch_confirm_title', {
                                name: displayName
                            })}
                        </p>
                        <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                            {t(
                                'watched.row_actions.unwatch_confirm_description'
                            )}
                        </p>
                        <button
                            type="button"
                            disabled={pending}
                            onClick={() => onRemove(row)}
                            className="border-destructive/40 text-destructive flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-4 text-base font-medium active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                        >
                            {pending ? (
                                <Spinner className="size-4" />
                            ) : (
                                <UserRoundMinusIcon className="size-5" />
                            )}
                            {t('watched.row_actions.unwatch_confirm')}
                        </button>
                        <button
                            type="button"
                            disabled={pending}
                            onClick={() => setConfirmUserId(null)}
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            <ArrowLeftIcon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('watched.row_actions.unwatch_cancel')}
                            </span>
                        </button>
                    </>
                ) : (
                    <>
                        <button
                            type="button"
                            disabled={!row}
                            onClick={() => {
                                if (!row) {
                                    return;
                                }
                                onClose();
                                navigate(
                                    `/friend/${encodeURIComponent(row.userId)}`
                                );
                            }}
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            <UserIcon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('watched.row_actions.open_profile')}
                            </span>
                        </button>
                        <button
                            type="button"
                            disabled={!row || !canReadMutual}
                            onClick={() => {
                                if (row) {
                                    onOpenMutual(row);
                                }
                            }}
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            <UsersIcon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('watched.row_actions.mutual')}
                            </span>
                        </button>
                        {!canReadMutual ? (
                            <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                                {mutualHint}
                            </p>
                        ) : null}
                        <button
                            type="button"
                            disabled={!row || pending}
                            onClick={() => {
                                if (row) {
                                    setConfirmUserId(row.userId);
                                }
                            }}
                            className={`${ACTION_BUTTON_CLASS_NAME} text-destructive`}
                        >
                            <UserRoundMinusIcon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('watched.row_actions.unwatch')}
                            </span>
                        </button>
                    </>
                )}
            </div>
        </BottomSheet>
    );
}
