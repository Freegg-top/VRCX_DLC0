import { useTranslation } from 'react-i18next';

import { formatTimestamp } from '../friends/friendFormatters';
import type { ProfileMemoData } from './profileRows';
import {
    ProfileListCard,
    ProfileSectionTitle,
    ProfileTabBody
} from './ProfileTabViews';
import type { ProfileTabState } from './useProfileTabData';

/**
 * 「备注」页签：本地备注 + 好友分组（都是只读）。
 *
 * 数据来自 `app__memo_get_user` 与 `app__friend_groups_snapshot_get`；
 * 写备注 / 改分组在后续波次接入，这里不画假输入框。
 */
export function ProfileMemoTab({
    state,
    onRetry,
    locale
}: {
    state: ProfileTabState<ProfileMemoData>;
    onRetry: () => void;
    locale: string;
}) {
    const { t } = useTranslation('mobile');

    return (
        <ProfileTabBody
            state={state}
            onRetry={onRetry}
            isEmpty={(data) => !data.memo && !data.friendGroups.length}
            emptyKey="friends.tab_empty_memo"
        >
            {(data) => (
                <div className="flex flex-col gap-4 px-4 py-3">
                    {data.memo ? (
                        <section className="flex flex-col gap-2">
                            <ProfileSectionTitle>
                                {t('friends.memo_title')}
                            </ProfileSectionTitle>
                            <ProfileListCard>
                                <p className="px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap">
                                    {data.memo}
                                </p>
                                {data.editedAt ? (
                                    <p className="text-muted-foreground border-border border-t px-4 py-2 text-xs">
                                        {t('friends.memo_edited_at', {
                                            time: formatTimestamp(
                                                data.editedAt,
                                                locale
                                            )
                                        })}
                                    </p>
                                ) : null}
                            </ProfileListCard>
                        </section>
                    ) : null}

                    {data.friendGroups.length ? (
                        <section className="flex flex-col gap-2">
                            <ProfileSectionTitle>
                                {t('friends.memo_friend_groups')}
                            </ProfileSectionTitle>
                            <ProfileListCard>
                                <div className="flex flex-wrap gap-2 px-4 py-3">
                                    {data.friendGroups.map((group) => (
                                        <span
                                            key={group}
                                            className="border-border rounded-full border px-3 py-1 text-sm"
                                        >
                                            {group}
                                        </span>
                                    ))}
                                </div>
                            </ProfileListCard>
                        </section>
                    ) : null}

                    <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                        {t('friends.memo_readonly_note')}
                    </p>
                </div>
            )}
        </ProfileTabBody>
    );
}
