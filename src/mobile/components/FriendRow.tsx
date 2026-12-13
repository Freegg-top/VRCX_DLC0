import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import {
    presenceOf,
    presenceStatusKey,
    userStatusDotClassName
} from '@/domain/friends/presence';
import type { FriendRecord } from '@/domain/friends/types';
import { cn } from '@/lib/utils';

import { FriendLocationLabel } from './friends/FriendLocationLabel';
import { MobileAvatar } from './MobileAvatar';

/** 好友行高度（px）：头像 44 + 两行文字 + 上下留白，≥ 44px 触控目标。 */
export const FRIEND_ROW_HEIGHT = 72;
/** 分组标题高度（px）。 */
export const FRIEND_SECTION_HEADER_HEIGHT = 40;

const STATUS_LABEL_KEYS: Record<string, string> = {
    offline: 'friends.status_offline',
    active: 'friends.status_active',
    'state-active': 'friends.status_state_active',
    'join me': 'friends.status_join_me',
    'ask me': 'friends.status_ask_me',
    busy: 'friends.status_busy'
};

export function resolveFriendStatusLabelKey(friend: FriendRecord): string {
    const presence = presenceOf(friend);
    if (!presence) {
        return STATUS_LABEL_KEYS.offline;
    }
    const statusKey = presenceStatusKey(presence, friend.status);
    return STATUS_LABEL_KEYS[statusKey] ?? STATUS_LABEL_KEYS.active;
}

export function isOfflineFriend(friend: FriendRecord): boolean {
    return presenceOf(friend)?.kind === 'offline';
}

/**
 * 好友行。
 *
 * 桌面好友列表是 TanStack Table（列宽拖拽、排序、悬停卡片、右键菜单），
 * 触屏上全部不成立；手机端固定为「头像 + 名称 + 状态文字 + 位置」的单行卡片：
 * - 副标题：有状态签名就显示签名，否则显示状态；
 * - 右侧一列：状态（有签名时才另起，避免同一行出现两次）+ 位置
 *   （世界名 / 私人世界 / 传送中；解析不到世界名就不显示，不回退到原始实例 tag）。
 */
export function FriendRow({ friend }: { friend: FriendRecord }) {
    const { t } = useTranslation('mobile');
    const statusLabel = t(resolveFriendStatusLabelKey(friend));
    const description = String(friend.statusDescription ?? '').trim();
    const offline = isOfflineFriend(friend);

    return (
        <Link
            to={`/friend/${encodeURIComponent(friend.id)}`}
            className="mobile-pressable flex h-full w-full items-center gap-3 px-4"
        >
            <MobileAvatar
                imageUrl={String(friend.iconUrl ?? '')}
                name={friend.displayName}
                statusDotClassName={userStatusDotClassName(friend)}
            />
            <span className="flex min-w-0 flex-1 flex-col">
                <span
                    className={cn(
                        'truncate text-base font-medium',
                        offline && 'text-muted-foreground'
                    )}
                >
                    {friend.displayName}
                </span>
                <span className="text-muted-foreground truncate text-sm">
                    {description || statusLabel}
                </span>
            </span>
            <span className="flex max-w-[42%] shrink-0 flex-col items-end gap-0.5">
                {description ? (
                    <span
                        className={cn(
                            'max-w-full truncate text-xs',
                            offline
                                ? 'text-muted-foreground'
                                : 'text-foreground'
                        )}
                    >
                        {statusLabel}
                    </span>
                ) : null}
                <span className="text-muted-foreground max-w-full truncate text-xs">
                    <FriendLocationLabel friend={friend} />
                </span>
            </span>
        </Link>
    );
}
