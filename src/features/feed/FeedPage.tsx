import { useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';

import { InstanceHistoryDialog } from '@/components/dialogs/InstanceHistoryDialog';
import { BackToTopButton } from '@/components/layout/BackToTopButton';
import { PageBody, PageScaffold } from '@/components/layout/PageScaffold';
import { cn } from '@/lib/utils';
import {
    readFeedRouteUserIds,
    withFeedRouteUserIds
} from '@/shared/utils/feedRouteScope';
import { Spinner } from '@/ui/shadcn/spinner';

import { FeedColumnsMode } from './columns/FeedColumnsMode';
import { FeedFirstRunTip } from './components/FeedFirstRunTip';
import { FeedPager } from './components/FeedPager';
import { FeedTableShell } from './components/FeedTableShell';
import { FeedToolbar } from './components/FeedToolbar';
import { FeedVirtualListShell } from './components/FeedVirtualListShell';
import type { FeedViewMode } from './feedColumnsState';
import { useFeedFilters } from './useFeedFilters';
import { useFeedPageController } from './useFeedPageController';
import { useFeedViewModeState } from './useFeedViewModeState';

type FeedPageProps = {
    embedded?: boolean;
};

export function FeedPage({ embedded = false }: FeedPageProps = {}) {
    const pageRef = useRef<HTMLDivElement | null>(null);
    const [searchParams, setSearchParams] = useSearchParams();
    const routeScopedUserIds = useMemo(
        () => (embedded ? [] : readFeedRouteUserIds(searchParams)),
        [embedded, searchParams]
    );
    // 筛选（搜索 / 日期 / 类型 / 仅分组好友 / 好友范围）提升到页面级：
    // 表格态 ↔ 分栏态切换会卸载 FeedTableMode，页面级筛选不会跟着丢。
    const filters = useFeedFilters({ routeScopedUserIds });
    const {
        columns,
        density,
        ready,
        setColumns,
        setDensity,
        setViewMode,
        viewMode
    } = useFeedViewModeState();
    const effectiveViewMode =
        !embedded && searchParams.get('feedView') === 'table'
            ? 'table'
            : viewMode;
    const setEffectiveViewMode = useCallback(
        (value: FeedViewMode) => {
            if (!embedded && searchParams.has('feedView')) {
                const nextSearchParams = new URLSearchParams(searchParams);
                nextSearchParams.delete('feedView');
                setSearchParams(nextSearchParams, { replace: true });
            }
            setViewMode(value);
        },
        [embedded, searchParams, setSearchParams, setViewMode]
    );
    const setRouteScopedUserIds = useCallback(
        (userIds: readonly string[]) => {
            if (embedded) {
                return;
            }
            setSearchParams(withFeedRouteUserIds(searchParams, userIds), {
                replace: true
            });
        },
        [embedded, searchParams, setSearchParams]
    );

    if (!ready) {
        return (
            <PageScaffold
                embedded={embedded}
                className={embedded ? '' : 'feed'}
            >
                <PageBody className="items-center justify-center">
                    <Spinner />
                </PageBody>
            </PageScaffold>
        );
    }

    return (
        <PageScaffold
            ref={pageRef}
            embedded={embedded}
            className={cn('relative', embedded ? '' : 'feed')}
        >
            {embedded ? null : <FeedFirstRunTip />}
            {effectiveViewMode === 'columns' ? (
                <PageBody className="gap-2">
                    <FeedColumnsMode
                        columns={columns}
                        density={density}
                        onViewModeChange={setEffectiveViewMode}
                        onColumnsChange={setColumns}
                        onDensityChange={setDensity}
                    />
                </PageBody>
            ) : (
                <FeedTableMode
                    filters={filters}
                    onViewModeChange={setEffectiveViewMode}
                    routeScopedUserIds={routeScopedUserIds}
                    setRouteScopedUserIds={setRouteScopedUserIds}
                />
            )}
            <BackToTopButton containerRef={pageRef} />
        </PageScaffold>
    );
}

function FeedTableMode({
    filters,
    onViewModeChange,
    routeScopedUserIds,
    setRouteScopedUserIds
}: {
    filters: ReturnType<typeof useFeedFilters>;
    onViewModeChange(value: FeedViewMode): void;
    routeScopedUserIds: readonly string[];
    setRouteScopedUserIds(userIds: readonly string[]): void;
}) {
    const {
        friendLogNamesById,
        friendActions,
        hasMore,
        hasUnloadedLatest,
        isFavoritesLoaded,
        isLastPage,
        loadOlder,
        loadStatus,
        loadingOlder,
        newSinceLeftCount,
        normalQueryKey,
        pageCount,
        pageRows,
        previousInstancesDialog,
        resolvePageSize,
        rows,
        reloadLatest,
        rowFilterCommands,
        searchMode,
        setViewingLatest,
        table,
        tableModel,
        totalRows
    } = useFeedPageController({
        routeScopedUserIds,
        setRouteScopedUserIds,
        filters
    });
    const {
        activeFilters,
        clearSearch,
        commitSearch,
        dateFrom,
        dateTo,
        favoritesOnly,
        feedFilterTypes,
        scopedUserIds,
        searchDraft,
        setFavoritesOnly,
        setFeedFilters,
        setSearchDraft,
        setDateRange,
        setUserScope
    } = filters;
    const isSearching =
        loadStatus === 'running' &&
        Boolean(
            filters.deferredSearchQuery.trim() ||
            filters.deferredScopedUserIds.length
        );
    const filterModel = useMemo(
        () => ({
            activeFilters,
            dateFrom,
            dateTo,
            favoritesOnly,
            feedFilterTypes,
            scopedUserIds,
            searchDraft
        }),
        [
            activeFilters,
            dateFrom,
            dateTo,
            favoritesOnly,
            feedFilterTypes,
            scopedUserIds,
            searchDraft
        ]
    );
    const filterCommands = useMemo(
        () => ({
            onDateRangeChange: setDateRange,
            onClearSearch: clearSearch,
            onCommitSearch: () => commitSearch(),
            onScopeChange: (userIds: readonly string[]) => {
                setUserScope(userIds);
                setRouteScopedUserIds(userIds);
            },
            onSearchDraftChange: setSearchDraft,
            onFeedFiltersChange: setFeedFilters,
            onToggleFavoritesOnly: () => setFavoritesOnly((current) => !current)
        }),
        [
            clearSearch,
            commitSearch,
            setFavoritesOnly,
            setFeedFilters,
            setDateRange,
            setRouteScopedUserIds,
            setSearchDraft,
            setUserScope
        ]
    );

    const { columnOrderLocked, columnVisibility, ownerColumnMode } = tableModel;
    const columnLayout = useMemo(
        () => ({
            columnOrderLocked,
            columnVisibility,
            table,
            ownerColumnMode,
            onOwnerColumnModeChange: tableModel.setOwnerColumnMode
        }),
        [
            columnOrderLocked,
            columnVisibility,
            ownerColumnMode,
            table,
            tableModel.setOwnerColumnMode
        ]
    );

    const emptyFilterModel = useMemo(
        () => ({
            hasActiveFilters: Boolean(
                filters.deferredSearchQuery.trim() ||
                scopedUserIds.length ||
                dateFrom ||
                dateTo ||
                activeFilters.length ||
                favoritesOnly
            ),
            onClearFilters: () => {
                setFeedFilters([]);
                clearSearch();
                setDateRange('', '');
                setFavoritesOnly(false);
                setUserScope([]);
                setRouteScopedUserIds([]);
            }
        }),
        [
            activeFilters.length,
            clearSearch,
            dateFrom,
            dateTo,
            favoritesOnly,
            filters.deferredSearchQuery,
            scopedUserIds.length,
            setDateRange,
            setFavoritesOnly,
            setFeedFilters,
            setRouteScopedUserIds,
            setUserScope
        ]
    );

    // 翻页时列表回到顶部：把页码并进 resetKey（虚拟列表据此重置滚动位置，
    // 展开态与「新行」高亮也一并清掉）。后端续拉只加行、不改页码，不会误触发。
    const listResetKey = `${normalQueryKey}:${tableModel.pagination.pageIndex}`;
    // 哨兵 / 「加载更多」只在最后一页生效：翻到中间页时列表再短，
    // 也不能让哨兵把已加载窗口继续撑大（页码与行数会一起漂移）。
    const canLoadMore = hasMore && isLastPage;
    const handleViewingLatestChange = useCallback(
        (value: boolean) => {
            // 只有停在第一页才算「在看最新」：翻到后面的页时实时新行不该把
            // 正在读的这一页顶走 —— 走既有的「离开最新」通路（新行计数 + Latest 按钮）。
            setViewingLatest(value && tableModel.pagination.pageIndex === 0);
        },
        [setViewingLatest, tableModel.pagination.pageIndex]
    );

    return (
        <>
            <FeedToolbar
                columnLayout={columnLayout}
                onViewModeChange={onViewModeChange}
                filterModel={filterModel}
                filterCommands={filterCommands}
                isSearching={isSearching}
            />
            <PageBody>
                {searchMode ? (
                    <FeedTableShell
                        emptyFilterModel={emptyFilterModel}
                        filterCommands={rowFilterCommands}
                        favoritesOnly={filters.favoritesOnly}
                        hasMore={hasMore}
                        isFavoritesLoaded={isFavoritesLoaded}
                        loadStatus={loadStatus}
                        loadingPreviousInstancesKey={
                            previousInstancesDialog.loadingKey
                        }
                        onNewInstance={friendActions.openFeedNewInstance}
                        onOpenPreviousInstances={
                            previousInstancesDialog.openPreviousInstancesForLocation
                        }
                        onPaginationChange={tableModel.setPagination}
                        pageSizes={tableModel.pageSizes}
                        pagination={tableModel.pagination}
                        resolvePageSize={resolvePageSize}
                        rows={rows}
                        table={table}
                    />
                ) : (
                    <>
                        <FeedVirtualListShell
                            actions={friendActions}
                            emptyFilterModel={emptyFilterModel}
                            filterCommands={rowFilterCommands}
                            favoritesOnly={filters.favoritesOnly}
                            friendLogNamesById={friendLogNamesById}
                            hasMore={canLoadMore}
                            hasUnloadedLatest={hasUnloadedLatest}
                            isFavoritesLoaded={isFavoritesLoaded}
                            loadStatus={loadStatus}
                            loadingOlder={loadingOlder}
                            loadingPreviousInstancesKey={
                                previousInstancesDialog.loadingKey
                            }
                            newCount={newSinceLeftCount}
                            onLoadOlder={loadOlder}
                            onReloadLatest={reloadLatest}
                            onOpenPreviousInstances={
                                previousInstancesDialog.openPreviousInstancesForLocation
                            }
                            resetKey={listResetKey}
                            rows={pageRows}
                            sourceRows={rows}
                            table={table}
                            onViewingLatestChange={handleViewingLatestChange}
                        />
                        <FeedPager
                            canLoadMore={canLoadMore}
                            loadingOlder={loadingOlder}
                            onLoadMore={loadOlder}
                            onPaginationChange={tableModel.setPagination}
                            pageCount={pageCount}
                            pageSizes={tableModel.pageSizes}
                            pagination={tableModel.pagination}
                            resolvePageSize={resolvePageSize}
                            table={table}
                            totalRows={totalRows}
                        />
                    </>
                )}
            </PageBody>
            <InstanceHistoryDialog
                open={previousInstancesDialog.open}
                onOpenChange={previousInstancesDialog.setOpen}
                title={previousInstancesDialog.title}
                instances={previousInstancesDialog.rows}
                onRowsChange={previousInstancesDialog.setRows}
            />
        </>
    );
}
