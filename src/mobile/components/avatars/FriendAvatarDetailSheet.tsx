import { LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import { BottomSheet } from '../feed/BottomSheet';
import { SettingsFailure } from '../settings/SettingsPrimitives';
import { AvatarFacts } from './AvatarFacts';
import { AvatarMemoField } from './AvatarMemoField';
import {
    formatMobileAvatarSeenDate,
    type MobileAvatarRecord
} from './avatarRecord';
import { AvatarThumb } from './AvatarThumb';
import type { MobileFriendAvatarRow } from './friendAvatarsModel';
import type { AvatarDetailState, AvatarMemoState } from './useAvatarMemo';

const BADGE_CLASS_NAME = 'rounded-full border px-2 py-0.5 text-xs';

/**
 * 好友模型详情抽屉。
 *
 * 「穿过的模型」：桌面只有卡片，这里把卡片内容原样放大（封面、名称、私模锁、
 * 当前 / 已删除 / 公开私密徽标、次数、首次 ~ 最近观察日期）。聚合行没有模型 id，
 * 所以不拉远端详情、也没有本地备注。
 *
 * 「公开模型」：远端模型记录（列表行）+ 按需补的完整快照（`app__avatar_get`，
 * 失败回落本地缓存）+ 本地备注（`app__memo_get_avatar` / `app__memo_save_avatar`）。
 */
export function FriendAvatarDetailSheet({
    usageRow,
    publicRow,
    detail,
    memo,
    onClose
}: {
    usageRow: MobileFriendAvatarRow | null;
    publicRow: MobileAvatarRecord | null;
    detail: AvatarDetailState;
    memo: AvatarMemoState;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');

    const title =
        usageRow?.avatarName || publicRow?.name || t('avatars.untitled');

    return (
        <BottomSheet
            open={Boolean(usageRow || publicRow)}
            title={title}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pb-2">
                {usageRow ? <UsageDetail row={usageRow} /> : null}

                {publicRow ? (
                    <>
                        {detail.status === 'loading' ? (
                            <p className="text-muted-foreground flex items-center gap-2 px-1 text-xs">
                                <Spinner className="size-3.5" />
                                {t('avatars.detail_loading')}
                            </p>
                        ) : null}
                        {detail.status === 'error' ? (
                            <SettingsFailure
                                message={t('avatars.detail_failed')}
                                detail={detail.error}
                            />
                        ) : null}
                        <AvatarFacts
                            record={detail.record ?? publicRow}
                            showTimeSpent={false}
                        />
                        <AvatarMemoField memo={memo} />
                    </>
                ) : null}
            </div>
        </BottomSheet>
    );
}

function UsageDetail({ row }: { row: MobileFriendAvatarRow }) {
    const { t } = useTranslation('mobile');

    return (
        <div className="flex flex-col gap-3">
            <AvatarThumb
                url={row.imageUrl || row.thumbnailUrl}
                alt={row.avatarName}
                className="aspect-[4/3] w-full"
            />
            <div className="flex min-w-0 items-center gap-1.5">
                <h3
                    className={cn(
                        'min-w-0 truncate text-base font-semibold',
                        row.isDeleted &&
                            'text-muted-foreground decoration-muted-foreground/60 line-through'
                    )}
                >
                    {row.avatarName}
                </h3>
                {row.visibility === 'private' ? (
                    <LockIcon
                        aria-label={t('avatars.visibility_private')}
                        className="text-muted-foreground size-4 shrink-0"
                    />
                ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
                {row.isCurrent ? (
                    <span
                        className={cn(
                            BADGE_CLASS_NAME,
                            'bg-primary text-primary-foreground border-primary'
                        )}
                    >
                        {t('avatars.current_badge')}
                    </span>
                ) : null}
                {row.isDeleted ? (
                    <span
                        className={cn(
                            BADGE_CLASS_NAME,
                            'text-muted-foreground border-dashed'
                        )}
                    >
                        {t('avatars.deleted_badge')}
                    </span>
                ) : null}
                <span
                    className={cn(
                        BADGE_CLASS_NAME,
                        row.visibility === 'public'
                            ? 'border-border'
                            : 'bg-muted border-border'
                    )}
                >
                    {row.visibility === 'public'
                        ? t('avatars.visibility_public')
                        : t('avatars.visibility_private')}
                </span>
                {row.useCount > 1 ? (
                    <span
                        className={cn(
                            BADGE_CLASS_NAME,
                            'bg-muted border-border'
                        )}
                    >
                        ×{row.useCount}
                    </span>
                ) : null}
            </div>

            <p className="text-muted-foreground px-1 text-xs">
                {t('avatars.seen_range', {
                    first: formatMobileAvatarSeenDate(row.firstSeenAt),
                    last: formatMobileAvatarSeenDate(row.lastSeenAt)
                })}
            </p>
        </div>
    );
}
