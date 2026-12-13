import {
    CheckIcon,
    Globe2Icon,
    LockIcon,
    MonitorIcon,
    RectangleGogglesIcon,
    SmartphoneIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { formatDateFilter, timeToText } from '@/lib/dateTime';
import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    getMobileAvatarPlatforms,
    MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
    resolveMobileAvatarTagBadgeStyle,
    type MobileAvatarRecord
} from './avatarRecord';
import { AvatarThumb } from './AvatarThumb';

/** 平台徽标（与桌面 `PlatformBadges` 同一组图标）。 */
function PlatformBadges({ row }: { row: MobileAvatarRecord }) {
    const platforms = getMobileAvatarPlatforms(row);
    return (
        <span className="text-muted-foreground flex shrink-0 items-center gap-1.5">
            {platforms.isPC ? (
                <MonitorIcon aria-label="PC" className="size-3.5" />
            ) : null}
            {platforms.isQuest ? (
                <RectangleGogglesIcon
                    aria-label="Android"
                    className="size-3.5"
                />
            ) : null}
            {platforms.isIos ? (
                <SmartphoneIcon aria-label="iOS" className="size-3.5" />
            ) : null}
        </span>
    );
}

/**
 * 我的模型行（桌面网格卡 / 表格行的手机版）。
 *
 * 桌面卡片是「点卡片 = 穿戴，右键 / 菜单 = 其余动作」；手机上误触代价太高，
 * 整行点击改为打开动作面板（穿戴是面板里的第一项）。
 * 呈现照桌面行：缩略图 + 名称 + 公开标记 + 平台 + 本地标签（2 个 + 余量）+
 * 穿戴时长 + 更新时间；当前穿戴的模型带勾选标记。
 */
export function MyAvatarRow({
    row,
    isCurrent,
    pending,
    onOpen
}: {
    row: MobileAvatarRecord;
    isCurrent: boolean;
    pending: boolean;
    onOpen: (row: MobileAvatarRecord) => void;
}) {
    const { t } = useTranslation('mobile');
    const isPublic = row.releaseStatus === 'public';
    const tags = row.tags || [];
    const visibleTags = tags.slice(0, 2);
    const hiddenTagCount = Math.max(0, tags.length - visibleTags.length);
    const name = row.name || t('avatars.untitled');

    return (
        <button
            type="button"
            onClick={() => onOpen(row)}
            className={cn(
                'mobile-pressable border-border bg-card flex w-full min-w-0 items-start gap-3 rounded-xl border px-3 py-2.5 text-left',
                isCurrent && 'border-primary'
            )}
        >
            <AvatarThumb
                url={row.thumbnailImageUrl || row.imageUrl}
                alt={name}
                className="h-14 w-[72px]"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{name}</span>
                    {isPublic ? (
                        <Globe2Icon
                            aria-label={t('avatars.visibility_public')}
                            className="size-3.5 shrink-0 text-emerald-500"
                        />
                    ) : (
                        <LockIcon
                            aria-label={t('avatars.visibility_private')}
                            className="text-muted-foreground size-3.5 shrink-0"
                        />
                    )}
                    {pending ? (
                        <Spinner className="ml-auto size-4 shrink-0" />
                    ) : null}
                </span>

                <span className="flex min-w-0 items-center gap-2">
                    <PlatformBadges row={row} />
                    {visibleTags.length ? (
                        <span className="flex min-w-0 items-center gap-1 overflow-hidden">
                            {visibleTags.map((entry) => (
                                <span
                                    key={entry.tag}
                                    className={cn(
                                        MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
                                        'max-w-24 min-w-0 shrink truncate'
                                    )}
                                    style={resolveMobileAvatarTagBadgeStyle(
                                        entry
                                    )}
                                >
                                    {entry.tag}
                                </span>
                            ))}
                            {hiddenTagCount ? (
                                <span
                                    className={cn(
                                        MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
                                        'border-border text-muted-foreground shrink-0 border'
                                    )}
                                >
                                    +{hiddenTagCount}
                                </span>
                            ) : null}
                        </span>
                    ) : null}
                </span>

                <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                    {isCurrent ? (
                        <span className="text-primary inline-flex items-center gap-1 font-medium">
                            <CheckIcon className="size-3.5" />
                            {t('avatars.current_badge')}
                        </span>
                    ) : null}
                    <span className="truncate">
                        {t('avatars.time_spent')}:{' '}
                        {row.timeSpent ? timeToText(row.timeSpent) : '-'}
                    </span>
                    <span className="truncate">
                        {t('avatars.updated_at')}:{' '}
                        {row.updatedAt
                            ? formatDateFilter(row.updatedAt, 'long')
                            : '-'}
                    </span>
                </span>
            </span>
        </button>
    );
}
