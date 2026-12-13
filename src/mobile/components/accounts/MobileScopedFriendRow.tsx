import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { userStatusDotClassName } from '@/domain/friends/presence';
import type { FriendRecord } from '@/domain/friends/types';
import { cn } from '@/lib/utils';
import type { AccountIdentity } from '@/shared/accounts/identity';

import { isOfflineFriend, resolveFriendStatusLabelKey } from '../FriendRow';
import { FriendLocationLabel } from '../friends/FriendLocationLabel';
import { MobileAvatar } from '../MobileAvatar';
import { MobileAccountMarkGroup } from './MobileAccountMark';

/**
 * 合流态好友行：与 `FriendRow` 同一版式，只在名称后多一枚账号标识组。
 *
 * 账号标识是行里最不吵的东西（槽位色淡彩 + 剪影 + 缩写），放在名称后面、不可被
 * 截断；名称过长时先截断名称，标识始终可见。超过两个账号折叠成「+N」。
 */
export function MobileScopedFriendRow({
    friend,
    ownerIdentities,
    ownerLabel
}: {
    friend: FriendRecord;
    ownerIdentities: readonly AccountIdentity[];
    /** 标识的无障碍标签（账号显示名）。 */
    ownerLabel?: (identity: AccountIdentity) => string;
}) {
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
                <span className="flex min-w-0 items-center gap-1.5">
                    <span
                        className={cn(
                            'truncate text-base font-medium',
                            offline && 'text-muted-foreground'
                        )}
                    >
                        {friend.displayName}
                    </span>
                    <MobileAccountMarkGroup
                        identities={ownerIdentities}
                        labelFor={ownerLabel}
                    />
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
