import { ChevronRightIcon } from 'lucide-react';
import { Link } from 'react-router';

import { MobileAvatar } from '../MobileAvatar';
import type { MobileMutualFriendRow } from './mutualFriendsModel';

/** 行高（px）：头像 40 + 上下留白，≥ 44px 触控目标。 */
export const MUTUAL_FRIEND_ROW_HEIGHT = 64;

/**
 * 共同好友列表的一行：头像 + 名字，点进好友资料页（手机端已有的推入页）。
 *
 * 名字取不到（对方不在当前视角账号的名册里）时显示 id —— 与桌面图谱节点
 * 「拿不到名字才回退 id」同一口径，不合成假名字。
 */
export function MutualFriendRow({ row }: { row: MobileMutualFriendRow }) {
    return (
        <Link
            to={`/friend/${encodeURIComponent(row.userId)}`}
            className="mobile-pressable flex h-full w-full items-center gap-3 px-4"
        >
            <MobileAvatar
                imageUrl={row.iconUrl}
                name={row.label}
                className="size-10 [&_img]:size-full"
            />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {row.label}
            </span>
            <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
        </Link>
    );
}
