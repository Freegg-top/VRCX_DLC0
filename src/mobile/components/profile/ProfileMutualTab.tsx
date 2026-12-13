import { useTranslation } from 'react-i18next';

import { resolveProfileStatusLabelKey } from '../friends/friendFormatters';
import type { ProfileUserRow } from './profileRows';
import {
    ProfileEntityRow,
    ProfileListCard,
    ProfileTabBody
} from './ProfileTabViews';
import type { ProfileTabState } from './useProfileTabData';

/**
 * 「共同好友」页签。
 *
 * 数据来自 `app__user_mutual_friends_list_get`（远端）；对方关闭了共同好友展示时
 * 后端直接报错，这里只在页签内提示，不影响资料页其他部分。
 */
export function ProfileMutualTab({
    state,
    onRetry
}: {
    state: ProfileTabState<ProfileUserRow[]>;
    onRetry: () => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <ProfileTabBody
            state={state}
            onRetry={onRetry}
            isEmpty={(rows) => rows.length === 0}
            emptyKey="friends.tab_empty_mutual"
        >
            {(rows) => (
                <div className="px-4 py-3">
                    <ProfileListCard>
                        {rows.map((row) => (
                            <ProfileEntityRow
                                key={row.userId}
                                imageUrl={row.iconUrl}
                                title={row.displayName}
                                subtitle={
                                    row.username
                                        ? `@${row.username}`
                                        : undefined
                                }
                                meta={t(
                                    resolveProfileStatusLabelKey(row.status)
                                )}
                                to={`/friend/${encodeURIComponent(row.userId)}`}
                            />
                        ))}
                    </ProfileListCard>
                </div>
            )}
        </ProfileTabBody>
    );
}
