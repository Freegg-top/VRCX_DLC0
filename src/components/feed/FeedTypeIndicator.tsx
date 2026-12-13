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
    UsersIcon
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

import { normalizeFeedId } from './feedRows';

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
    // 共同好友四类：建立 / 解除按「加好友 / 删好友」取色（与上下线同一套语义），
    // 关注玩家共同好友与关闭显示保持中性。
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

function FeedTypeIndicator({
    label,
    type
}: {
    label: string;
    type: string | null | undefined;
}) {
    const meta = TYPE_ICONS[normalizeFeedId(type)];
    return (
        <span className="inline-flex min-w-0 items-center gap-1.5">
            {meta ? (
                <meta.Icon
                    aria-hidden="true"
                    className={cn('size-3.5 shrink-0', meta.className)}
                />
            ) : null}
            <span className="text-muted-foreground min-w-0 truncate text-sm font-normal">
                {label}
            </span>
        </span>
    );
}

export { FeedTypeIndicator };
