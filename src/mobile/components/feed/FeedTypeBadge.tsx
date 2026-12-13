import {
    EyeOffIcon,
    FileTextIcon,
    HandshakeIcon,
    LogInIcon,
    LogOutIcon,
    MapPinIcon,
    PencilLineIcon,
    PersonStandingIcon,
    UserMinusIcon,
    UserPlusIcon,
    UsersIcon,
    type LucideIcon
} from 'lucide-react';

import { cn } from '@/lib/utils';

import { normalizeFeedText } from './feedRowModel';

/**
 * 行类型图标（与桌面 `FeedTypeIndicator` 同一套图标与取色）。
 *
 * 桌面是「图标 + 文案」的表格列；手机端把它压成时间行右侧的一枚小徽标。
 */
const TYPE_ICONS: Record<string, { Icon: LucideIcon; className: string }> = {
    GPS: { Icon: MapPinIcon, className: 'text-sky-500' },
    Online: { Icon: LogInIcon, className: 'text-[var(--status-online)]' },
    Offline: { Icon: LogOutIcon, className: 'text-slate-400' },
    Status: {
        Icon: PencilLineIcon,
        className: 'text-muted-foreground opacity-70'
    },
    Avatar: {
        Icon: PersonStandingIcon,
        className: 'text-muted-foreground opacity-70'
    },
    Bio: { Icon: FileTextIcon, className: 'text-muted-foreground opacity-70' },
    GroupChange: {
        Icon: UsersIcon,
        className: 'text-muted-foreground opacity-70'
    },
    MutualFriend: {
        Icon: HandshakeIcon,
        className: 'text-muted-foreground opacity-70'
    },
    MutualFriendshipStart: {
        Icon: UserPlusIcon,
        className: 'text-[var(--status-online)]'
    },
    MutualFriendshipEnd: {
        Icon: UserMinusIcon,
        className: 'text-slate-400'
    },
    MutualOptOut: {
        Icon: EyeOffIcon,
        className: 'text-muted-foreground opacity-70'
    }
};

export function FeedTypeBadge({
    type,
    label
}: {
    type: string | null | undefined;
    label: string;
}) {
    const meta = TYPE_ICONS[normalizeFeedText(type)];
    return (
        <span className="flex min-w-0 items-center gap-1">
            {meta ? (
                <meta.Icon
                    aria-hidden="true"
                    className={cn('size-3.5 shrink-0', meta.className)}
                />
            ) : null}
            <span className="truncate">{label}</span>
        </span>
    );
}
