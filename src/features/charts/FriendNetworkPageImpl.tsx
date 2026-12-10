import { XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { FriendPicker } from '@/components/friends/FriendPicker';
import {
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { Button } from '@/ui/shadcn/button';

import { FriendNetworkPoolCard } from './components/friend-network/FriendNetworkPoolCard';
import { FriendNetworkResults } from './components/friend-network/FriendNetworkResults';
import { useFriendNetworkPageState } from './friend-network/useFriendNetworkPageState';

export function FriendNetworkPage() {
    const { t } = useTranslation();
    const state = useFriendNetworkPageState();

    return (
        <PageScaffold id="friend-network">
            <PageHeader>
                <PageTitle className="flex flex-wrap items-baseline gap-x-2">
                    <span>{t('friend_network.header')}</span>
                    {state.currentUserDisplayName ? (
                        <span className="text-muted-foreground text-xs font-normal">
                            {state.currentUserDisplayName}
                        </span>
                    ) : null}
                </PageTitle>
                <PageDescription>
                    {t('friend_network.description')}
                </PageDescription>
            </PageHeader>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
                <FriendNetworkPoolCard
                    analysis={state.analysis}
                    isFriendsLoaded={state.isFriendsLoaded}
                    loadError={state.loadError}
                    metLoaded={state.metLoaded}
                    metLoading={state.metLoading}
                    onLoad={() => void state.actions.loadMetUsers()}
                    onRefresh={() => void state.actions.refreshMetUsers()}
                    poolCount={state.pool.length}
                />

                <section className="flex flex-col gap-3 rounded-lg border p-4">
                    <div className="flex min-w-0 items-center gap-2">
                        <FriendPicker
                            options={state.friendOptions}
                            value={state.selectedFriendId}
                            onValueChange={(userId) =>
                                // 再次点击同一位好友 = 取消选择（旧版
                                // deselect-on-reselect）。
                                state.actions.selectFriend(
                                    userId === state.selectedFriendId
                                        ? ''
                                        : userId
                                )
                            }
                            placeholder={t('friend_network.search_friend')}
                            emptyText={t('friend_network.no_matches')}
                            className="w-full max-w-96"
                        />
                        {state.selectedFriendId ? (
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t('friend_network.clear')}
                                title={t('friend_network.clear')}
                                onClick={() => state.actions.selectFriend('')}
                            >
                                <XIcon />
                            </Button>
                        ) : null}
                    </div>

                    <FriendNetworkResults
                        metLoaded={state.metLoaded}
                        onPageChange={state.actions.setPageNum}
                        onPageSizeChange={state.actions.changePageSize}
                        page={state.page}
                        rows={state.pagedResult}
                        selectedFriendId={state.selectedFriendId}
                        selectedFriendName={state.selectedFriendName}
                        totalCount={state.queryResultCount}
                    />
                </section>
            </div>
        </PageScaffold>
    );
}
