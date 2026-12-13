import { useTranslation } from 'react-i18next';

import {
    formatProfileDate,
    type ProfileAvatarRow,
    type ProfileAvatarUsageRow
} from './profileRows';
import {
    ProfileEntityRow,
    ProfileListCard,
    ProfileSectionTitle,
    ProfileTabBody
} from './ProfileTabViews';
import type { ProfileTabState } from './useProfileTabData';

/**
 * 「模型」页签。
 *
 * 两路数据各自独立（任何一路失败都只影响自己那一段）：
 * - 公开模型：远端 `app__vrchat_avatar_list_by_user_get`（对方公开的模型）；
 * - 观察到穿过的模型：本机 `app__friend_avatar_usage`（换模动态聚合）。
 */
export function ProfileAvatarsTab({
    avatars,
    usage,
    onRetryAvatars,
    onRetryUsage,
    showUsage,
    locale
}: {
    avatars: ProfileTabState<ProfileAvatarRow[]>;
    usage: ProfileTabState<ProfileAvatarUsageRow[]>;
    onRetryAvatars: () => void;
    onRetryUsage: () => void;
    /** 非好友没有本机观察数据时整段隐藏。 */
    showUsage: boolean;
    locale: string;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="flex flex-col gap-4 px-4 py-3">
            <section className="flex flex-col gap-2">
                <ProfileSectionTitle>
                    {t('friends.avatars_public_title')}
                </ProfileSectionTitle>
                <ProfileTabBody
                    state={avatars}
                    onRetry={onRetryAvatars}
                    isEmpty={(rows) => rows.length === 0}
                    emptyKey="friends.tab_empty_avatars"
                >
                    {(rows) => (
                        <ProfileListCard>
                            {rows.map((row) => (
                                <ProfileEntityRow
                                    key={row.avatarId}
                                    imageUrl={row.imageUrl}
                                    title={row.name}
                                    subtitle={row.authorName || undefined}
                                    meta={
                                        formatProfileDate(
                                            row.createdAt,
                                            locale
                                        ) || undefined
                                    }
                                />
                            ))}
                        </ProfileListCard>
                    )}
                </ProfileTabBody>
            </section>

            {showUsage ? (
                <section className="flex flex-col gap-2">
                    <ProfileSectionTitle>
                        {t('friends.avatars_usage_title')}
                    </ProfileSectionTitle>
                    <ProfileTabBody
                        state={usage}
                        onRetry={onRetryUsage}
                        isEmpty={(rows) => rows.length === 0}
                        emptyKey="friends.tab_empty_avatar_usage"
                    >
                        {(rows) => (
                            <ProfileListCard>
                                {rows.map((row) => (
                                    <ProfileEntityRow
                                        key={`${row.avatarName}::${row.lastSeenAt}`}
                                        imageUrl={row.thumbnailUrl}
                                        title={row.avatarName}
                                        subtitle={t(
                                            'friends.avatars_usage_count',
                                            { count: row.useCount }
                                        )}
                                        meta={
                                            formatProfileDate(
                                                row.lastSeenAt,
                                                locale
                                            ) || undefined
                                        }
                                    />
                                ))}
                            </ProfileListCard>
                        )}
                    </ProfileTabBody>
                </section>
            ) : null}
        </div>
    );
}
