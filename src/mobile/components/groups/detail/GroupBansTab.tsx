import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import {
    loadMobileGroupModeration,
    loadMoreMobileGroupModeration,
    unbanMobileGroupMember
} from '../../../runtime/mobileGroupDetailController';
import { useMobileGroupDetailStore } from '../../../state/mobileGroupDetailStore';
import {
    GroupListStateView,
    GroupLoadMore,
    GroupSecondaryButton,
    GroupUserRow
} from './GroupDetailParts';

/**
 * 封禁页签：封禁列表（分页）+ 解封。
 *
 * 解封不是破坏性操作（桌面动作表里也没有 `destructive`），直接执行；
 * 失败时行保持原样并显示后端错误。
 */
export function GroupBansTab({
    groupId,
    busy
}: {
    groupId: string;
    busy: boolean;
}) {
    const { t } = useTranslation('mobile');
    const bans = useMobileGroupDetailStore((state) => state.bans);

    useEffect(() => {
        if (bans.status !== 'idle') {
            return;
        }
        void loadMobileGroupModeration('bans');
    }, [bans.status, groupId]);

    return (
        <div className="flex flex-col">
            <GroupListStateView
                status={bans.status}
                error={bans.error}
                errorKind={bans.errorKind}
                failureKey="groupdetail.bans_load_failed"
                emptyKey="groupdetail.bans_empty"
                isEmpty={bans.rows.length === 0}
                onRetry={() => void loadMobileGroupModeration('bans')}
            >
                <div className="border-border bg-card mx-4 mt-3 overflow-hidden rounded-xl border">
                    {bans.rows.map((row) => (
                        <GroupUserRow
                            key={row.userId}
                            displayName={row.displayName}
                            iconUrl={row.iconUrl}
                            meta={
                                row.reason ? (
                                    <span className="truncate">
                                        {t('groupdetail.ban_reason')}:{' '}
                                        {row.reason}
                                    </span>
                                ) : null
                            }
                            trailing={
                                <GroupSecondaryButton
                                    disabled={busy}
                                    onClick={() => {
                                        void unbanMobileGroupMember(row.userId);
                                    }}
                                >
                                    {t('groupdetail.ban_unban')}
                                </GroupSecondaryButton>
                            }
                        />
                    ))}
                </div>
                <GroupLoadMore
                    hasMore={bans.hasMore}
                    loadingMore={bans.loadingMore}
                    error={bans.error}
                    onLoadMore={() =>
                        void loadMoreMobileGroupModeration('bans')
                    }
                />
            </GroupListStateView>
        </div>
    );
}
