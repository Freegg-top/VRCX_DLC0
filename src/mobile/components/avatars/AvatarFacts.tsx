import {
    Globe2Icon,
    LockIcon,
    MonitorIcon,
    RectangleGogglesIcon,
    SmartphoneIcon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { formatDateFilter, timeToText } from '@/lib/dateTime';
import { cn } from '@/lib/utils';

import {
    getMobileAvatarPlatformInfo,
    MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
    resolveMobileAvatarPerformanceLabel,
    resolveMobileAvatarTagBadgeStyle,
    type MobileAvatarRecord
} from './avatarRecord';
import { AvatarThumb } from './AvatarThumb';

function FactRow({ label, value }: { label: string; value: string }) {
    return (
        <div className="border-border flex min-h-11 items-center justify-between gap-4 border-b px-1 last:border-b-0">
            <span className="text-muted-foreground shrink-0 text-sm">
                {label}
            </span>
            <span className="min-w-0 truncate text-right text-sm">{value}</span>
        </div>
    );
}

/**
 * 模型详情的事实块（两个详情抽屉共用）。
 *
 * 字段照桌面模型行 / 模型对话框里「读」的那部分：封面、名称、描述、作者、
 * 平台与性能评级、可见性、版本、穿戴时长、更新时间 / 创建时间、本地标签。
 * 桌面对话框里的画廊 / 缓存 / 审核 / impostor 等写操作不移植。
 */
export function AvatarFacts({
    record,
    showTimeSpent = true
}: {
    record: MobileAvatarRecord;
    showTimeSpent?: boolean;
}) {
    const { t } = useTranslation('mobile');
    const platformInfo = getMobileAvatarPlatformInfo(record);
    const isPublic = record.releaseStatus === 'public';
    const name = record.name || t('avatars.untitled');

    return (
        <div className="flex flex-col gap-3">
            <AvatarThumb
                url={record.imageUrl || record.thumbnailImageUrl}
                alt={name}
                className="aspect-[4/3] w-full"
            />

            <div className="flex flex-col gap-1">
                <div className="flex min-w-0 items-center gap-1.5">
                    <h3 className="min-w-0 truncate text-base font-semibold">
                        {name}
                    </h3>
                    {isPublic ? (
                        <Globe2Icon
                            aria-label={t('avatars.visibility_public')}
                            className="size-4 shrink-0 text-emerald-500"
                        />
                    ) : (
                        <LockIcon
                            aria-label={t('avatars.visibility_private')}
                            className="text-muted-foreground size-4 shrink-0"
                        />
                    )}
                </div>
                {record.description ? (
                    <p className="text-muted-foreground text-sm leading-relaxed break-words">
                        {record.description}
                    </p>
                ) : null}
            </div>

            <div className="border-border flex flex-col rounded-xl border px-3">
                <FactRow
                    label={t('avatars.author')}
                    value={record.authorName || record.authorId || '-'}
                />
                <FactRow
                    label={t('avatars.visibility')}
                    value={
                        isPublic
                            ? t('avatars.visibility_public')
                            : t('avatars.visibility_private')
                    }
                />
                <FactRow
                    label={t('avatars.version')}
                    value={
                        record.version === null ? '-' : String(record.version)
                    }
                />
                {showTimeSpent ? (
                    <FactRow
                        label={t('avatars.time_spent')}
                        value={
                            record.timeSpent
                                ? timeToText(record.timeSpent)
                                : '-'
                        }
                    />
                ) : null}
                <FactRow
                    label={t('avatars.updated_at')}
                    value={
                        record.updatedAt
                            ? formatDateFilter(record.updatedAt, 'long')
                            : '-'
                    }
                />
                <FactRow
                    label={t('avatars.created_at')}
                    value={
                        record.createdAt
                            ? formatDateFilter(record.createdAt, 'long')
                            : '-'
                    }
                />
            </div>

            <section className="flex flex-col gap-2">
                <h4 className="text-muted-foreground px-1 text-xs font-medium">
                    {t('avatars.platform')}
                </h4>
                <div className="flex flex-col gap-1">
                    {platformInfo.pc?.platform ||
                    platformInfo.pc?.performanceRating ? (
                        <PlatformRow
                            icon={<MonitorIcon className="size-4" />}
                            label="PC"
                            rating={platformInfo.pc?.performanceRating}
                        />
                    ) : null}
                    {platformInfo.android?.platform ||
                    platformInfo.android?.performanceRating ? (
                        <PlatformRow
                            icon={<RectangleGogglesIcon className="size-4" />}
                            label="Android"
                            rating={platformInfo.android?.performanceRating}
                        />
                    ) : null}
                    {platformInfo.ios?.platform ||
                    platformInfo.ios?.performanceRating ? (
                        <PlatformRow
                            icon={<SmartphoneIcon className="size-4" />}
                            label="iOS"
                            rating={platformInfo.ios?.performanceRating}
                        />
                    ) : null}
                </div>
            </section>

            {record.tags.length ? (
                <section className="flex flex-col gap-2">
                    <h4 className="text-muted-foreground px-1 text-xs font-medium">
                        {t('avatars.tags')}
                    </h4>
                    <div className="flex flex-wrap gap-1.5">
                        {record.tags.map((entry) => (
                            <span
                                key={entry.tag}
                                className={cn(
                                    MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
                                    'max-w-full truncate'
                                )}
                                style={resolveMobileAvatarTagBadgeStyle(entry)}
                            >
                                {entry.tag}
                            </span>
                        ))}
                    </div>
                </section>
            ) : null}
        </div>
    );
}

function PlatformRow({
    icon,
    label,
    rating
}: {
    icon: ReactNode;
    label: string;
    rating?: string;
}) {
    return (
        <div className="flex min-h-11 items-center justify-between gap-3 px-1">
            <span className="text-muted-foreground flex items-center gap-2 text-sm">
                {icon}
                {label}
            </span>
            <span className="min-w-0 truncate text-sm">
                {resolveMobileAvatarPerformanceLabel(rating)}
            </span>
        </div>
    );
}
