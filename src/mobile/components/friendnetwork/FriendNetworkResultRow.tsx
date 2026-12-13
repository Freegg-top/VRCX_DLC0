import { ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { formatTimestamp } from '../friends/friendFormatters';
import { MobileAvatar } from '../MobileAvatar';
import type { MobileFriendNetworkResultUser } from './friendNetworkModel';
import { useFriendNetworkRowProfile } from './useFriendNetworkRowProfile';

/** 行高（px）：头像 40 + 上下留白，≥ 44px 触控目标。 */
export const FRIEND_NETWORK_ROW_HEIGHT = 72;

/**
 * 好友网络结果行：头像 + 名字 + 来源徽标 + 依据小字，点进好友资料页（手机端已有的推入页）。
 *
 * 来源必须显式标注（桌面同口径）：云端预测行没有官方反查结论，不能混进官方行里不说明。
 * 官方行在手机端只有「实例房主」这一种来源，所以挂房主徽标、依据写房主信号；
 * 云端行只说云端依据（同处次数 / 最后同处）。
 */
export function FriendNetworkResultRow({
    user
}: {
    user: MobileFriendNetworkResultUser;
}) {
    const { t, i18n } = useTranslation('mobile');
    const profile = useFriendNetworkRowProfile(user.userId);
    const displayName =
        profile?.displayName?.trim() || user.displayName || user.userId;
    const isCloudPrediction = user.source === 'cloud';
    const cloudPrediction = user.cloudPrediction;
    const cloudLastSeen = cloudPrediction?.lastSeen
        ? t('friendnetwork.cloud_predict_last', {
              time: formatTimestamp(cloudPrediction.lastSeen, i18n.language)
          })
        : '';
    const subline = isCloudPrediction
        ? [
              t('friendnetwork.cloud_seen', {
                  count: cloudPrediction?.count ?? 0
              }),
              cloudLastSeen
          ]
              .filter(Boolean)
              .join(' · ')
        : t('friendnetwork.owner_source');

    return (
        <Link
            to={`/friend/${encodeURIComponent(user.userId)}`}
            className="mobile-pressable flex h-full w-full items-center gap-3 px-4"
        >
            <MobileAvatar
                imageUrl={profile?.iconUrl || ''}
                name={displayName}
                className="size-10 [&_img]:size-full"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium">
                        {displayName}
                    </span>
                    {isCloudPrediction ? (
                        <span className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 text-[10px] leading-4">
                            {t('friendnetwork.cloud_predict_badge')}
                        </span>
                    ) : user.isOwner ? (
                        <span className="shrink-0 rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 text-[10px] leading-4 text-sky-600 dark:text-sky-400">
                            {t('friendnetwork.owner_signal')}
                        </span>
                    ) : null}
                </span>
                <span className="text-muted-foreground truncate text-xs leading-4">
                    {subline}
                </span>
            </span>
            <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
        </Link>
    );
}
