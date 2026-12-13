import { LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { formatMobileAvatarSeenDate } from './avatarRecord';
import { AvatarThumb } from './AvatarThumb';
import type { MobileFriendAvatarRow } from './friendAvatarsModel';

const BADGE_CLASS_NAME = 'rounded-full border px-2 py-0.5 text-xs';

/**
 * 「穿过的模型」行（桌面好友模型卡片的手机版）。
 *
 * 呈现逐条照桌面卡片：缩略图、名称（已删除的弱化 + 删除线）、私模锁图标、
 * 当前 / 已删除 / 公开私密徽标、次数、首次 ~ 最近观察日期。
 */
export function FriendAvatarUsageRow({
    row,
    onOpen
}: {
    row: MobileFriendAvatarRow;
    onOpen: (row: MobileFriendAvatarRow) => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <button
            type="button"
            onClick={() => onOpen(row)}
            data-testid={
                row.isDeleted ? 'friend-avatar-row-deleted' : undefined
            }
            className="mobile-pressable border-border bg-card flex w-full min-w-0 items-start gap-3 rounded-xl border px-3 py-2.5 text-left"
        >
            <AvatarThumb
                url={row.thumbnailUrl || row.imageUrl}
                alt={row.avatarName}
                className="size-14"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-center gap-1.5">
                    <span
                        className={cn(
                            'truncate text-sm font-medium',
                            row.isDeleted &&
                                'text-muted-foreground decoration-muted-foreground/60 line-through'
                        )}
                    >
                        {row.avatarName}
                    </span>
                    {row.visibility === 'private' ? (
                        <LockIcon
                            aria-label={t('avatars.visibility_private')}
                            className="text-muted-foreground size-3.5 shrink-0"
                        />
                    ) : null}
                </span>

                <span className="flex flex-wrap items-center gap-1.5">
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
                            data-testid="deleted-avatar-badge"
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
                </span>

                <span className="text-muted-foreground text-xs">
                    {t('avatars.seen_range', {
                        first: formatMobileAvatarSeenDate(row.firstSeenAt),
                        last: formatMobileAvatarSeenDate(row.lastSeenAt)
                    })}
                </span>
            </span>
        </button>
    );
}
