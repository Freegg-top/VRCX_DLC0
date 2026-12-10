import { useQuery } from '@tanstack/react-query';
import { UserRoundMinusIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { UserStatusAvatar } from '@/components/UserStatusAvatar';
import { formatCompactDateTime, formatRelativeTime } from '@/lib/dateTime';
import { entityQueryPolicies, queryKeys } from '@/lib/entityQueryCache';
import { useKnownUserFact } from '@/lib/useKnownUser';
import { cn } from '@/lib/utils';
import type { WatchedUser } from '@/platform/tauri/bindings';
import userProfileRepository from '@/repositories/userProfileRepository';
import { openUserDialog } from '@/services/dialogService';
import { userImage } from '@/services/entityMediaService';
import { useRuntimeStore } from '@/state/runtimeStore';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

export function WatchedUserRow({
    user,
    removing,
    onRemove
}: {
    user: WatchedUser;
    removing: boolean;
    onRemove: (user: WatchedUser) => void;
}) {
    const { t } = useTranslation();
    // 聚合态只读：取消关注要落到某个账号的关注名单上。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const currentUserEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const knownUser = useKnownUserFact(user.userId);
    const knownImageUrl = userImage(knownUser, 96);
    const profileQuery = useQuery({
        queryKey: queryKeys.user(user.userId, currentUserEndpoint),
        queryFn: () =>
            userProfileRepository.getUserProfile({
                userId: user.userId,
                isFriend: Boolean(knownUser?.isFriend)
            }),
        // 已有好友资料时直接使用其头像，避免为了列表重复请求完整档案。
        enabled: Boolean(user.userId) && !knownImageUrl,
        staleTime: entityQueryPolicies.userAvatarLookup.staleTime,
        gcTime: entityQueryPolicies.userAvatarLookup.gcTime,
        retry: entityQueryPolicies.userAvatarLookup.retry,
        refetchOnWindowFocus:
            entityQueryPolicies.userAvatarLookup.refetchOnWindowFocus
    });
    const profile = profileQuery.data || knownUser;
    // 实时档案优先：玩家改名后列表立即跟随，关注时的快照名称仅作兜底。
    const displayName =
        profile?.displayName?.trim() ||
        (user.displayName ?? '').trim() ||
        user.userId;
    const imageUrl = knownImageUrl || userImage(profileQuery.data, 96);
    const addedAtLabel =
        formatRelativeTime(user.addedAt, { minUnit: 'minute' }) ||
        t('watchedUsers.unknown_date');

    return (
        <div
            role="listitem"
            className={cn(
                'object-row min-h-20',
                removing && 'pointer-events-none opacity-50'
            )}
        >
            <button
                type="button"
                aria-label={t('watchedUsers.actions.open_profile', {
                    name: displayName
                })}
                className="object-row__pressable flex size-full min-w-0 cursor-pointer items-center gap-3 rounded-lg p-3 pr-12 text-left"
                onClick={() =>
                    openUserDialog({
                        userId: user.userId,
                        title: displayName,
                        seedData: {
                            ...profile,
                            id: user.userId,
                            displayName
                        }
                    })
                }
            >
                <UserStatusAvatar imageUrl={imageUrl} />
                <span className="min-w-0 flex-1">
                    <span className="object-row__title block truncate text-sm leading-5">
                        {displayName}
                    </span>
                    <span className="object-row__meta block truncate text-[11px] leading-4">
                        {user.userId}
                    </span>
                </span>
                <span className="shrink-0 text-right">
                    <span className="text-content-tertiary block text-[11px] leading-4">
                        {t('watchedUsers.added_at')}
                    </span>
                    <time
                        className="text-content-secondary block text-xs leading-5 tabular-nums"
                        dateTime={user.addedAt}
                        title={formatCompactDateTime(user.addedAt)}
                    >
                        {addedAtLabel}
                    </time>
                </span>
            </button>
            <div className="absolute inset-y-0 right-2 z-10 flex items-center">
                <AccountBoundActionTooltip locked={accountActionsLocked}>
                    <HintTooltip
                        label={
                            accountActionsLocked
                                ? lockHint
                                : t('watchedUsers.actions.unwatch')
                        }
                    >
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('watchedUsers.actions.unwatch')}
                            title={lockHint || undefined}
                            disabled={removing || accountActionsLocked}
                            className="object-row__context-action text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive"
                            onClick={() => onRemove(user)}
                        >
                            {removing ? (
                                <Spinner className="size-3.5" />
                            ) : (
                                <UserRoundMinusIcon className="size-4" />
                            )}
                        </Button>
                    </HintTooltip>
                </AccountBoundActionTooltip>
            </div>
        </div>
    );
}
