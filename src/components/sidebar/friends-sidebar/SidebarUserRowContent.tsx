import type { CSSProperties, ReactNode } from 'react';

import { UserStatusAvatar } from '@/components/UserStatusAvatar';
import { cn } from '@/lib/utils';

export function sidebarFriendRowHeight(compact: boolean) {
    return compact ? 41 : 53;
}

export function sidebarAvatarSkeletonClassName(compact: boolean) {
    return compact ? 'size-8' : 'size-10';
}

export function SidebarUserRowContent({
    compact = false,
    imageUrl = '',
    statusDotClassName = '',
    avatarFrame,
    displayName,
    nameStyle,
    subline,
    trailing
}: {
    compact?: boolean;
    imageUrl?: string;
    statusDotClassName?: string;
    avatarFrame?: ReactNode;
    displayName: ReactNode;
    nameStyle?: CSSProperties;
    subline?: ReactNode;
    /** 名称行尾的附加内容（如房间人数）；缺省时名称行结构保持原样。 */
    trailing?: ReactNode;
}) {
    return (
        <>
            <UserStatusAvatar
                imageUrl={imageUrl}
                statusDotClassName={statusDotClassName}
                size={compact ? 'sm' : 'lg'}
                frame={avatarFrame}
            />
            <span className="min-w-0 flex-1 overflow-hidden">
                {trailing ? (
                    // 名称与尾标同行：名称仍可截断，尾标不参与压缩。
                    <span className="flex min-w-0 items-center gap-1">
                        <span
                            className={cn(
                                'min-w-0 flex-1 truncate font-medium',
                                compact
                                    ? 'text-[13px] leading-[18px]'
                                    : 'leading-5'
                            )}
                            style={nameStyle}
                        >
                            {displayName}
                        </span>
                        {trailing}
                    </span>
                ) : (
                    <span
                        className={cn(
                            'block truncate font-medium',
                            compact ? 'text-[13px] leading-[18px]' : 'leading-5'
                        )}
                        style={nameStyle}
                    >
                        {displayName}
                    </span>
                )}
                {subline ? (
                    <span
                        className={cn(
                            'text-content-secondary block truncate',
                            compact ? 'text-[11px] leading-[14px]' : 'text-xs'
                        )}
                    >
                        {subline}
                    </span>
                ) : null}
            </span>
        </>
    );
}
