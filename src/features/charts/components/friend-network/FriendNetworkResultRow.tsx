import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { UserStatusAvatar } from '@/components/UserStatusAvatar';
import type { FriendNetworkResultUser } from '@/features/charts/friend-network/friendNetworkCloud';
import { formatDateTime } from '@/lib/dateTime';
import { entityQueryPolicies, queryKeys } from '@/lib/entityQueryCache';
import { useKnownUserFact } from '@/lib/useKnownUser';
import { cn } from '@/lib/utils';
import userProfileRepository from '@/repositories/userProfileRepository';
import { openUserDialog } from '@/services/dialogService';
import { userImage } from '@/services/entityMediaService';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Badge } from '@/ui/shadcn/badge';

export function FriendNetworkResultRow({
    user
}: {
    user: FriendNetworkResultUser;
}) {
    const { t } = useTranslation();
    const currentUserEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const knownUser = useKnownUserFact(user.userId);
    const knownImageUrl = userImage(knownUser, 96);
    const profileQuery = useQuery({
        queryKey: queryKeys.user(user.userId, currentUserEndpoint),
        queryFn: () =>
            userProfileRepository.getUserProfile({ userId: user.userId }),
        // 已有缓存资料时直接用其头像，避免为了列表重复请求完整档案。
        enabled: Boolean(user.userId) && !knownImageUrl,
        staleTime: entityQueryPolicies.userAvatarLookup.staleTime,
        gcTime: entityQueryPolicies.userAvatarLookup.gcTime,
        retry: entityQueryPolicies.userAvatarLookup.retry,
        refetchOnWindowFocus:
            entityQueryPolicies.userAvatarLookup.refetchOnWindowFocus
    });
    const profile = profileQuery.data || knownUser;
    const displayName =
        profile?.displayName?.trim() || user.displayName || user.userId;
    const imageUrl = knownImageUrl || userImage(profileQuery.data, 96);
    // 来源必须显式标注：云端预测行没有官方反查结论，不能混进官方行里不说明。
    const isCloudPrediction = user.source === 'cloud';
    const cloudPrediction = user.cloudPrediction;
    const lastMet = user.lastSeen
        ? t('friend_network.last_met', {
              time: formatDateTime(user.lastSeen, {
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit'
              })
          })
        : '';
    const cloudLastSeen = cloudPrediction?.lastSeen
        ? t('friend_network.cloud_predict_last', {
              time: formatDateTime(cloudPrediction.lastSeen, {
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit'
              })
          })
        : '';
    // 云端行只说云端依据（同处次数 / 上次同处），官方行保持同房日志的原有口径。
    const subline = isCloudPrediction
        ? [
              t('friend_network.cloud_seen', {
                  count: cloudPrediction?.count ?? 0
              }),
              cloudLastSeen
          ]
              .filter(Boolean)
              .join(' · ')
        : [
              lastMet,
              t('friend_network.met_instances', { count: user.joinCount })
          ]
              .filter(Boolean)
              .join(' · ');

    return (
        <div role="listitem" className="object-row min-h-20">
            <button
                type="button"
                className={cn(
                    'object-row__pressable flex size-full min-w-0 cursor-pointer items-center gap-3 rounded-lg p-3 text-left'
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
                    <span className="object-row__title flex min-w-0 items-center gap-1.5 text-sm leading-5">
                        <span className="truncate">{displayName}</span>
                        {isCloudPrediction ? (
                            <Badge
                                variant="secondary"
                                className="shrink-0 text-[10px]"
                            >
                                {t('friend_network.cloud_predict_badge')}
                            </Badge>
                        ) : null}
                        {!isCloudPrediction && user.isOwner ? (
                            <Badge
                                variant="outline"
                                className="shrink-0 border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400"
                            >
                                {t('friend_network.owner_signal')}
                            </Badge>
                        ) : null}
                    </span>
                    <span className="object-row__meta block truncate text-[11px] leading-4">
                        {subline}
                    </span>
                </span>
            </button>
        </div>
    );
}
