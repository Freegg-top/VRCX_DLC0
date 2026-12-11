import { HistoryIcon, SearchXIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    EmptyState,
    LoadingState,
    PageBody,
    PageScaffold
} from '@/components/layout/PageScaffold';
import { Button } from '@/ui/shadcn/button';

import { FriendLogPageTable } from './components/FriendLogPageTable';
import { FriendLogPageToolbar } from './components/FriendLogPageToolbar';
import { FriendLogVirtualList } from './components/FriendLogVirtualList';
import { useFriendLogPageController } from './useFriendLogPageController';

/**
 * 好友日志页（聚合 / 聚焦双态）。
 *
 * 聚合态合并各账号的好友日志（行尾挂账号纹章）；聚焦某个账号后只显示该账号的
 * 好友日志。行级操作按行所属账号执行，聚合态下不会回退到活跃账号。
 */
export function FriendLogPage({
    embedded = false
}: { embedded?: boolean } = {}) {
    return <FriendLogPageBody embedded={embedded} />;
}

function FriendLogPageBody({ embedded }: { embedded: boolean }) {
    const { t } = useTranslation();
    const {
        filters,
        isError,
        isLoading,
        rowFilterCommands,
        rows,
        rowActions,
        shiftHeld,
        table,
        tableState
    } = useFriendLogPageController();
    const hasRows = rows.orderedRows.length > 0;
    const hasHistory =
        rows.rows.length > 0 ||
        rows.searchMode ||
        filters.selectedTypes.length > 0 ||
        Boolean(filters.targetUser);
    const hiddenNewRows = rows.hiddenNewRows ?? null;
    const hasPageFilters =
        filters.selectedTypes.length > 0 ||
        Boolean(filters.targetUser) ||
        Boolean(filters.searchQuery) ||
        Boolean(filters.dateFrom) ||
        Boolean(filters.dateTo);
    // 「清除筛选」只会让被页面筛选挡住的行露出来；仅被「隐藏删除好友」偏好挡住的行
    // 只提示、不替用户改偏好。
    const hiddenByPageFilters = hiddenNewRows
        ? hiddenNewRows.total - hiddenNewRows.hiddenByHideUnfriends
        : 0;
    const canClearFilters = hasPageFilters && hiddenByPageFilters > 0;

    function clearFilters() {
        filters.setSelectedTypes([]);
        filters.setTargetUser(null);
        filters.clearSearch();
        filters.setDateRange('', '');
    }

    return (
        <PageScaffold embedded={embedded}>
            <FriendLogPageToolbar
                selectedTypes={filters.selectedTypes}
                onSelectedTypesChange={filters.setSelectedTypes}
                targetUser={filters.targetUser}
                onClearTargetUser={() => filters.setTargetUser(null)}
                searchDraft={filters.searchDraft}
                onSearchDraftChange={filters.setSearchDraft}
                onCommitSearch={filters.commitSearch}
                onClearSearch={filters.clearSearch}
                dateFrom={filters.dateFrom}
                dateTo={filters.dateTo}
                onDateRangeChange={filters.setDateRange}
                detail={
                    rows.detail ||
                    (rows.loadStatus === 'error'
                        ? t(
                              'view.friend_log.error.friend_history_failed_to_load'
                          )
                        : '')
                }
                currentUserId={rows.currentUserId}
                loadStatus={rows.loadStatus}
                onRefresh={filters.refreshFriendLog}
                table={table}
            />

            {hiddenNewRows ? (
                <div
                    className="text-content-tertiary flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs"
                    data-testid="friend-log-hidden-rows-hint"
                >
                    <span>
                        {t('view.friend_log.hidden_new_rows.title', {
                            count: hiddenNewRows.total
                        })}
                    </span>
                    {hiddenNewRows.hiddenByHideUnfriends > 0 ? (
                        <span>
                            {t('view.friend_log.hidden_new_rows.unfriend', {
                                count: hiddenNewRows.hiddenByHideUnfriends
                            })}
                        </span>
                    ) : null}
                    {canClearFilters ? (
                        <Button
                            type="button"
                            variant="link"
                            size="sm"
                            className="h-auto px-0 text-xs"
                            onClick={clearFilters}
                        >
                            {t('common.actions.clear')}
                        </Button>
                    ) : null}
                </div>
            ) : null}

            <PageBody>
                {isLoading ? (
                    <LoadingState
                        label={t(
                            'view.friend_log.loading.loading_the_friend_history_snapshot'
                        )}
                    />
                ) : isError ? (
                    <EmptyState
                        title={t(
                            'view.friend_log.error.friend_history_failed_to_load'
                        )}
                        description={
                            rows.detail || t('common.error.failed_to_load_data')
                        }
                    />
                ) : (hasRows || rows.hasMore) && !rows.searchMode ? (
                    <FriendLogVirtualList
                        rows={rows.orderedRows}
                        table={table}
                        filterCommands={rowFilterCommands}
                        resolveDisplayName={rows.resolveDisplayName}
                        resetKey={rows.normalQueryKey}
                        hasMore={rows.hasMore}
                        loadingOlder={rows.loadingOlder}
                        loadOlderFailed={rows.loadOlderFailed}
                        hasUnloadedLatest={rows.hasUnloadedLatest}
                        onLoadOlder={rows.loadOlder}
                        onReloadLatest={rows.reloadLatest}
                        onViewingLatestChange={rows.setViewingLatest}
                        deleteAction={{
                            currentUserId: rows.currentUserId,
                            rowsOwnerUserId: rows.rowsOwnerUserId,
                            loadStatus: rows.loadStatus,
                            deletingRowKey: rowActions.deletingRowKey,
                            handleDeleteRow: rowActions.handleDeleteRow,
                            shiftHeld
                        }}
                    />
                ) : hasRows ? (
                    <FriendLogPageTable
                        table={table}
                        filterCommands={rowFilterCommands}
                        orderedRowsLength={rows.orderedRows.length}
                        pagination={tableState.pagination}
                        pageSizes={tableState.pageSizes}
                        onPageSizeChange={tableState.setPageSize}
                    />
                ) : (
                    <EmptyState
                        icon={hasHistory ? SearchXIcon : HistoryIcon}
                        title={t(
                            hasHistory
                                ? 'view.friend_log.empty.no_friend_history_rows_match_the_current_filters'
                                : 'empty_state.friend_history_title'
                        )}
                        description={t(
                            hasHistory
                                ? 'view.friend_log.label.broaden_the_type_filters_or_search_query_to_see_more_history'
                                : 'empty_state.friend_history_description'
                        )}
                    >
                        {hasHistory ? (
                            <Button
                                type="button"
                                variant="link"
                                onClick={clearFilters}
                            >
                                {t('common.actions.clear')}
                            </Button>
                        ) : null}
                    </EmptyState>
                )}
            </PageBody>
        </PageScaffold>
    );
}
