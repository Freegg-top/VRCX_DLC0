import {
    ArrowLeftIcon,
    CheckIcon,
    EyeIcon,
    GlobeIcon,
    LockIcon,
    ScanFaceIcon,
    TagsIcon,
    Trash2Icon
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

import { BottomSheet } from '../feed/BottomSheet';
import { SettingsFailure } from '../settings/SettingsPrimitives';
import {
    canSelectMobileFallbackAvatar,
    resolveMobileAvatarActionDisabled,
    type MobileAvatarRecord
} from './avatarRecord';

const ACTION_BUTTON_CLASS_NAME =
    'border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-base active:bg-[var(--state-pressed-surface)] disabled:opacity-50';

type ConfirmAction = 'fallback' | 'release' | 'delete';

/**
 * 我的模型行操作面板。
 *
 * 桌面是右键菜单 / 下拉菜单（查看详情、穿戴、管理标签、编辑详情、改内容标签、换图、
 * 公开 / 私密、生成 impostor）；手机上全部收进这块底部面板：
 * - 保留：查看详情、穿戴、管理本地标签、公开 / 私密切换；
 * - 任务要求补：删除（二次确认）、设为备用模型（桌面模型对话框里的动作，二次确认）；
 * - 不做：编辑详情 / 改内容标签 / 换图 / 生成 impostor（上传与桌面文件 IO 相关）。
 *
 * 写动作都要二次确认（与桌面确认框同口径），确认期间面板内联显示失败详情。
 */
export function MyAvatarActionSheet({
    row,
    isCurrent,
    pending,
    failure,
    onClose,
    onDetails,
    onWear,
    onSelectFallback,
    onManageTags,
    onToggleRelease,
    onDelete
}: {
    row: MobileAvatarRecord | null;
    isCurrent: boolean;
    pending: boolean;
    failure: { message: string; detail: string } | null;
    onClose: () => void;
    onDetails: (row: MobileAvatarRecord) => void;
    onWear: (row: MobileAvatarRecord) => void;
    onSelectFallback: (row: MobileAvatarRecord) => void;
    onManageTags: (row: MobileAvatarRecord) => void;
    onToggleRelease: (
        row: MobileAvatarRecord,
        next: 'public' | 'private'
    ) => void;
    onDelete: (row: MobileAvatarRecord) => void;
}) {
    const { t } = useTranslation('mobile');
    // 二次确认按模型 id 记忆：换了行自动回到动作列表，不需要 effect。
    const [confirm, setConfirm] = useState<{
        avatarId: string;
        action: ConfirmAction;
    } | null>(null);
    const confirming =
        row && confirm?.avatarId === row.id ? confirm.action : null;

    const disabled = resolveMobileAvatarActionDisabled(row, pending);
    const name = row?.name || row?.id || t('avatars.untitled');
    const isPublic = row?.releaseStatus === 'public';
    const nextStatus = isPublic ? 'private' : 'public';
    const canFallback = canSelectMobileFallbackAvatar(row);

    return (
        <BottomSheet
            open={Boolean(row)}
            title={name}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-2 px-2 pt-1">
                {failure ? (
                    <SettingsFailure
                        message={failure.message}
                        detail={failure.detail}
                    />
                ) : null}

                {row && confirming ? (
                    <>
                        <p className="px-1 text-sm font-medium">
                            {confirming === 'delete'
                                ? t('avatars.confirm_delete_title')
                                : confirming === 'fallback'
                                  ? t('avatars.confirm_fallback_title')
                                  : nextStatus === 'public'
                                    ? t('avatars.confirm_public_title')
                                    : t('avatars.confirm_private_title')}
                        </p>
                        <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                            {confirming === 'delete'
                                ? t('avatars.confirm_delete_description', {
                                      name
                                  })
                                : confirming === 'fallback'
                                  ? t('avatars.confirm_fallback_description', {
                                        name
                                    })
                                  : name}
                        </p>
                        <button
                            type="button"
                            disabled={pending}
                            onClick={() => {
                                if (confirming === 'delete') {
                                    onDelete(row);
                                    return;
                                }
                                if (confirming === 'fallback') {
                                    onSelectFallback(row);
                                    return;
                                }
                                onToggleRelease(row, nextStatus);
                            }}
                            className={
                                confirming === 'delete'
                                    ? 'border-destructive/40 text-destructive flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-4 text-base font-medium active:bg-[var(--state-pressed-surface)] disabled:opacity-50'
                                    : 'bg-primary text-primary-foreground flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-medium disabled:opacity-50'
                            }
                        >
                            {pending ? <Spinner className="size-4" /> : null}
                            {confirming === 'delete'
                                ? t('avatars.action_delete')
                                : confirming === 'fallback'
                                  ? t('avatars.action_select_fallback')
                                  : nextStatus === 'public'
                                    ? t('avatars.action_make_public')
                                    : t('avatars.action_make_private')}
                        </button>
                        <button
                            type="button"
                            disabled={pending}
                            onClick={() => setConfirm(null)}
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            <ArrowLeftIcon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('common.cancel')}
                            </span>
                        </button>
                    </>
                ) : row ? (
                    <>
                        <button
                            type="button"
                            onClick={() => {
                                onClose();
                                onDetails(row);
                            }}
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            <EyeIcon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('avatars.action_details')}
                            </span>
                        </button>

                        <button
                            type="button"
                            disabled={disabled || isCurrent}
                            onClick={() => onWear(row)}
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            {pending ? (
                                <Spinner className="size-5 shrink-0" />
                            ) : (
                                <CheckIcon className="size-5 shrink-0" />
                            )}
                            <span className="min-w-0 truncate">
                                {isCurrent
                                    ? t('avatars.action_wearing')
                                    : t('avatars.action_wear')}
                            </span>
                        </button>

                        <button
                            type="button"
                            disabled={disabled || !canFallback}
                            onClick={() =>
                                setConfirm({
                                    avatarId: row.id,
                                    action: 'fallback'
                                })
                            }
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            <ScanFaceIcon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('avatars.action_select_fallback')}
                            </span>
                        </button>
                        {!canFallback ? (
                            <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                                {t('avatars.fallback_unavailable_hint')}
                            </p>
                        ) : null}

                        <button
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                                onClose();
                                onManageTags(row);
                            }}
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            <TagsIcon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('avatars.action_manage_tags')}
                            </span>
                        </button>

                        <button
                            type="button"
                            disabled={disabled}
                            onClick={() =>
                                setConfirm({
                                    avatarId: row.id,
                                    action: 'release'
                                })
                            }
                            className={ACTION_BUTTON_CLASS_NAME}
                        >
                            {isPublic ? (
                                <LockIcon className="size-5 shrink-0" />
                            ) : (
                                <GlobeIcon className="size-5 shrink-0" />
                            )}
                            <span className="min-w-0 truncate">
                                {isPublic
                                    ? t('avatars.action_make_private')
                                    : t('avatars.action_make_public')}
                            </span>
                        </button>

                        <button
                            type="button"
                            disabled={disabled}
                            onClick={() =>
                                setConfirm({
                                    avatarId: row.id,
                                    action: 'delete'
                                })
                            }
                            className={`${ACTION_BUTTON_CLASS_NAME} text-destructive`}
                        >
                            <Trash2Icon className="size-5 shrink-0" />
                            <span className="min-w-0 truncate">
                                {t('avatars.action_delete')}
                            </span>
                        </button>
                    </>
                ) : null}
            </div>
        </BottomSheet>
    );
}
