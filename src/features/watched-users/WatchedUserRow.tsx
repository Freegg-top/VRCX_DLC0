import { useQuery } from '@tanstack/react-query';
import { CloudUploadIcon, UserRoundMinusIcon } from 'lucide-react';
import { useEffect } from 'react';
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
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

/** 关注名单条目的来源: 云端 watchlist / 本地 sqlite 关注表。 */
export type WatchedUserSource = 'cloud' | 'local';

export function WatchedUserRow({
    user,
    sources = ['local'],
    removing,
    onRemove,
    onAddToCloudLookup,
    onResolvedName
}: {
    user: WatchedUser;
    sources?: readonly WatchedUserSource[];
    removing: boolean;
    onRemove: (user: WatchedUser) => void;
    onAddToCloudLookup?: (user: WatchedUser) => void;
    /** 把解析出的实时展示名回传页面, 让搜索能命中云端行 (云端行没有本地快照名)。 */
    onResolvedName?: (userId: string, displayName: string) => void;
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
    const addedAtLabel = user.addedAt
        ? formatRelativeTime(user.addedAt, { minUnit: 'minute' }) ||
          t('watchedUsers.unknown_date')
        : '';
    // 云端行没有本地快照名: 关注时间不可知, 不渲染时间块。
    const hasAddedAt = Boolean(user.addedAt);
    // 只有本地来源的移除是账号绑定动作; 纯云端行写的是全局 configs。
    const removalLocked = accountActionsLocked && sources.includes('local');
    const unwatchLabel = removalLocked
        ? lockHint
        : t('watchedUsers.actions.unwatch');

    useEffect(() => {
        if (!onResolvedName || !displayName || displayName === user.userId) {
            return;
        }
        onResolvedName(user.userId, displayName);
    }, [displayName, onResolvedName, user.userId]);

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
                className={cn(
                    'object-row__pressable flex size-full min-w-0 cursor-pointer items-center gap-3 rounded-lg p-3 text-left',
                    onAddToCloudLookup ? 'pr-24' : 'pr-12'
                )}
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
                    <span className="object-row__title flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm leading-5">
                        <span className="min-w-0 truncate">{displayName}</span>
                        {sources.map((source) => (
                            <Badge
                                key={source}
                                variant={
                                    source === 'cloud' ? 'secondary' : 'outline'
                                }
                                className="h-4 shrink-0 px-1.5 py-0 text-[10px] font-normal"
                                data-testid={`watched-source-${source}`}
                            >
                                {t(`watchedUsers.source_${source}`)}
                            </Badge>
                        ))}
                    </span>
                    <span className="object-row__meta block truncate text-[11px] leading-4">
                        {user.userId}
                    </span>
                </span>
                {hasAddedAt ? (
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
                ) : null}
            </button>
            <div className="absolute inset-y-0 right-2 z-10 flex items-center gap-1">
                {onAddToCloudLookup ? (
                    <HintTooltip
                        label={t('watchedUsers.actions.add_to_cloud_lookup', {
                            name: displayName
                        })}
                    >
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t(
                                'watchedUsers.actions.add_to_cloud_lookup',
                                { name: displayName }
                            )}
                            className="object-row__context-action text-muted-foreground hover:text-foreground"
                            onClick={() => onAddToCloudLookup(user)}
                        >
                            <CloudUploadIcon className="size-4" />
                        </Button>
                    </HintTooltip>
                ) : null}
                <AccountBoundActionTooltip locked={removalLocked}>
                    <HintTooltip label={unwatchLabel}>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('watchedUsers.actions.unwatch')}
                            title={removalLocked ? lockHint : undefined}
                            disabled={removing || removalLocked}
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
