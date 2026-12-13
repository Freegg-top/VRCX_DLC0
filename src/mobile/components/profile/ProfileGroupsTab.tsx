import { useTranslation } from 'react-i18next';

import type { ProfileGroupRow } from './profileRows';
import {
    ProfileEntityRow,
    ProfileListCard,
    ProfileTabBody
} from './ProfileTabViews';
import type { ProfileTabState } from './useProfileTabData';

/**
 * 「群组」页签。
 *
 * 数据来自 `app__user_groups_overview_get`（后端已折算成强类型行：群组名 / 短码 /
 * 成员数 / 当前账号在该群里的权限）。权限读不到时后端给 `permissionsDegraded`，
 * 界面照常显示群组本身，不因为权限缺失隐藏整页。
 */
export function ProfileGroupsTab({
    state,
    onRetry
}: {
    state: ProfileTabState<ProfileGroupRow[]>;
    onRetry: () => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <ProfileTabBody
            state={state}
            onRetry={onRetry}
            isEmpty={(rows) => rows.length === 0}
            emptyKey="friends.tab_empty_groups"
        >
            {(rows) => (
                <div className="px-4 py-3">
                    <ProfileListCard>
                        {rows.map((row) => (
                            <ProfileEntityRow
                                key={row.groupId}
                                imageUrl={row.iconUrl}
                                title={row.name}
                                subtitle={
                                    row.shortCode
                                        ? row.shortCode
                                        : row.permissions.length
                                          ? row.permissions.join(' · ')
                                          : undefined
                                }
                                meta={
                                    row.memberCount === null
                                        ? undefined
                                        : t('friends.groups_members', {
                                              count: row.memberCount
                                          })
                                }
                            />
                        ))}
                    </ProfileListCard>
                </div>
            )}
        </ProfileTabBody>
    );
}
