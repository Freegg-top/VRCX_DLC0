import {
    MonitorIcon,
    RectangleGogglesIcon,
    SmartphoneIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { formatDateFilter } from '@/lib/dateTime';

import {
    getMobileAvatarPlatforms,
    type MobileAvatarRecord
} from './avatarRecord';
import { AvatarThumb } from './AvatarThumb';

/**
 * 「公开模型」行（该好友在 VRChat 上公开的模型）。
 *
 * 与「我的模型」行同一套呈现：缩略图 + 名称 + 平台 + 作者 + 更新时间；
 * 点击打开详情抽屉（完整快照 + 本地备注）。
 */
export function FriendAvatarPublicRow({
    row,
    onOpen
}: {
    row: MobileAvatarRecord;
    onOpen: (row: MobileAvatarRecord) => void;
}) {
    const { t } = useTranslation('mobile');
    const platforms = getMobileAvatarPlatforms(row);
    const name = row.name || t('avatars.untitled');

    return (
        <button
            type="button"
            onClick={() => onOpen(row)}
            className="mobile-pressable border-border bg-card flex w-full min-w-0 items-start gap-3 rounded-xl border px-3 py-2.5 text-left"
        >
            <AvatarThumb
                url={row.thumbnailImageUrl || row.imageUrl}
                alt={name}
                className="h-14 w-[72px]"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm font-medium">{name}</span>
                <span className="text-muted-foreground flex min-w-0 items-center gap-2">
                    <span className="flex shrink-0 items-center gap-1.5">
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
                            <SmartphoneIcon
                                aria-label="iOS"
                                className="size-3.5"
                            />
                        ) : null}
                    </span>
                    <span className="min-w-0 truncate text-xs">
                        {row.authorName || row.authorId || '-'}
                    </span>
                </span>
                <span className="text-muted-foreground truncate text-xs">
                    {t('avatars.updated_at')}:{' '}
                    {row.updatedAt
                        ? formatDateFilter(row.updatedAt, 'long')
                        : '-'}
                </span>
            </span>
        </button>
    );
}
