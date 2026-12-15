import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { PageScaffold } from '@/components/layout/PageScaffold';
import { useFriendNumberRemapStore } from '@/state/friendNumberRemapStore';

import { FriendListTable } from './components/FriendListTable';
import { FriendListToolbar } from './components/FriendListToolbar';
import { FriendListSelectedIdsContext } from './friendListSelectionContext';
import { useFriendListPageController } from './useFriendListPageController';

/**
 * 好友列表页（账号绑定页面）。
 *
 * 聚合模式整页不可用（门挡住，页面主体的 hooks 全部不跑）；聚焦某个账号后
 * 显示**该账号**的好友列表。路由与导航项保持可见可点。
 */
export function FriendListPage({
    embedded = false
}: { embedded?: boolean } = {}) {
    return (
        <AccountBoundPageGate>
            <FriendListPageContent embedded={embedded} />
        </AccountBoundPageGate>
    );
}

function FriendListPageContent({ embedded }: { embedded: boolean }) {
    const {
        actions,
        filters,
        isError,
        isLoading,
        isMutualOptOut,
        mutualProgress,
        pageCount,
        rows,
        selection,
        table,
        tableState
    } = useFriendListPageController();
    const friendNumberRemap = rows.friendNumberRemap;
    const setFriendNumberRemap = useFriendNumberRemapStore(
        (state) => state.setFriendNumberRemap
    );

    return (
        <PageScaffold embedded={embedded}>
            <FriendListToolbar
                bulkModel={{
                    bulkUnfriendMode: selection.bulkUnfriendMode,
                    isBulkDeleting: selection.isBulkDeleting,
                    selectedFriendCount: selection.selectedFriendIds.size
                }}
                filterModel={{
                    activeSearchFilterIds: filters.activeSearchFilterIds,
                    favoritesOnly: filters.favoritesOnly,
                    isFavoritesLoaded: filters.isFavoritesLoaded,
                    searchQuery: filters.searchQuery
                }}
                loadModel={{
                    currentUserId: rows.currentUserId,
                    isLoadingUserDetails: actions.isLoadingUserDetails,
                    isMutualFetching: actions.isMutualFetching,
                    isMutualOptOut,
                    mutualProgress
                }}
                table={table}
                friendNumberRemap={friendNumberRemap}
                toolbarCommands={{
                    onBulkUnfriend: () => {
                        actions.bulkUnfriendSelected();
                    },
                    onBulkUnfriendModeChange: selection.setBulkUnfriendMode,
                    onLoadFriendUserDetails: () => {
                        actions.loadFriendUserDetails();
                    },
                    onLoadMutualFriends: () => {
                        actions.loadMutualFriends();
                    },
                    onResetTableLayout: actions.resetFriendListTableLayout,
                    onSearchChange: filters.setSearchQuery,
                    onSearchFilterChange: filters.setActiveSearchFilterIds,
                    onToggleFavoritesOnly: () =>
                        filters.setFavoritesOnly(
                            (current: boolean) => !current
                        ),
                    // 开关按**当前视角账号**写：聚焦副号时列表是它的名册，
                    // 不能把开关写到另一个账号的配置键上。
                    onToggleFriendNumberRemap: (value: boolean) =>
                        setFriendNumberRemap(
                            rows.friendNumberOwnerUserId,
                            value
                        )
                }}
            />

            <FriendListSelectedIdsContext value={selection.selectedFriendIds}>
                <FriendListTable
                    table={table}
                    pageCount={pageCount}
                    pageSizes={tableState.pageSizes}
                    pagination={tableState.pagination}
                    filteredRowsLength={rows.filteredRows.length}
                    friendDetail={rows.friendDetail}
                    favoritesOnly={filters.favoritesOnly}
                    isLoading={isLoading}
                    isError={isError}
                    hasRows={rows.filteredRows.length > 0}
                    onResetTableLayout={actions.resetFriendListTableLayout}
                    onPageSizeChange={tableState.setPageSize}
                    onOpenUser={actions.openFriendDetails}
                />
            </FriendListSelectedIdsContext>
        </PageScaffold>
    );
}
