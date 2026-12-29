import type { SortingState } from '@tanstack/react-table';
import { useEffect, useMemo } from 'react';

import { useAppTable } from '@/components/data-table/appTable';
import type { LogFilterCommands } from '@/components/data-table/LogFilterContextMenu';
import { canExpandFeedRow, getFeedRowId } from '@/components/feed/feedRows';
import {
    FEED_FILTER_TYPES,
    getFeedFilterOptionTypes,
    isFeedFilterType
} from '@/repositories/feedRepository';

import { useFeedColumns } from './components/FeedColumns';
import { mergeFeedRowsAcrossOwners } from './feedOwnerMerge';
import {
    isFeedLastPage,
    resolveFeedPageCount,
    sliceFeedPageRows
} from './feedPaging';
import { sortFeedTableRows } from './feedTableRows';
import { resolveFeedPageSize as resolvePageSize } from './feedTableState';
import { useFeedFilters } from './useFeedFilters';
import { useFeedFriendActions } from './useFeedFriendActions';
import { useFeedPreviousInstancesDialog } from './useFeedPreviousInstancesDialog';
import { useFeedRows } from './useFeedRows';
import { useFeedTableMeta } from './useFeedTableMeta';
import { useFeedTableState } from './useFeedTableState';

const EMPTY_SORT_META = { knownUsersById: {}, friendLogNamesById: {} };
const EMPTY_SORTING: SortingState = [];

/**
 * 行右键「排除此类型」要移除的整组类型。
 *
 * 顶栏只能表达「共同好友」这一个开关项，所以共同好友的行必须整组移除：只去掉
 * 其中一类会留下开关项无法表达的隐藏筛选。非动态类型（`canFilterType` 已拦掉）
 * 退化成类型自身，行为与合并前一致。
 */
function resolveRowFilterTypeGroup(type: string): readonly string[] {
    return isFeedFilterType(type) ? getFeedFilterOptionTypes(type) : [type];
}

export function useFeedPageController({
    routeScopedUserIds,
    setRouteScopedUserIds,
    filters: externalFilters
}: {
    routeScopedUserIds: readonly string[];
    setRouteScopedUserIds(userIds: readonly string[]): void;
    /**
     * 页面级筛选（可选）：传进来时用它替代内部 hook，让表格态 / 分栏态
     * 切换时筛选不丢。hook 仍按固定顺序调用（rules of hooks），只是结果被丢弃。
     */
    filters?: ReturnType<typeof useFeedFilters>;
}) {
    const internalFilters = useFeedFilters({ routeScopedUserIds });
    const filters = externalFilters ?? internalFilters;
    const {
        activeFilters,
        commitSearch,
        scopedUserIds,
        setFeedFilters,
        setSearchDraft,
        setUserScope
    } = filters;
    const rowFilterCommands = useMemo<LogFilterCommands>(() => {
        const applyScope = (userIds: readonly string[]) => {
            setUserScope(userIds);
            setRouteScopedUserIds(userIds);
        };
        const currentTypes = activeFilters.length
            ? activeFilters
            : FEED_FILTER_TYPES;
        return {
            onlyUser: (userId) => applyScope([userId]),
            addUserToScope: scopedUserIds.length
                ? (userId) =>
                      applyScope(
                          scopedUserIds.includes(userId)
                              ? scopedUserIds
                              : [...scopedUserIds, userId]
                      )
                : undefined,
            canFilterType: isFeedFilterType,
            // 共同好友的行按整组生效：仅看 = 四个类型全开，排除 = 四个全去掉。
            onlyType: (type) => {
                if (isFeedFilterType(type)) {
                    setFeedFilters([...getFeedFilterOptionTypes(type)]);
                }
            },
            canExcludeType: (type) => {
                const group = resolveRowFilterTypeGroup(type);
                return currentTypes.some((current) => !group.includes(current));
            },
            excludeType: (type) => {
                const group = resolveRowFilterTypeGroup(type);
                setFeedFilters(
                    currentTypes.filter((current) => !group.includes(current))
                );
            },
            onlyWorld: (worldId) => {
                setSearchDraft(worldId);
                commitSearch(worldId);
            }
        };
    }, [
        activeFilters,
        commitSearch,
        scopedUserIds,
        setFeedFilters,
        setRouteScopedUserIds,
        setSearchDraft,
        setUserScope
    ]);
    const tableModel = useFeedTableState({
        activeFilters: filters.activeFilters,
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
        deferredSearchQuery: filters.deferredSearchQuery,
        favoritesOnly: filters.favoritesOnly,
        scopedUserIds: filters.deferredScopedUserIds,
        setFavoritesOnly: filters.setFavoritesOnly,
        setFeedFilters: filters.setFeedFilters
    });
    const feedRows = useFeedRows({
        activeFilters: filters.activeFilters,
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
        deferredSearchQuery: filters.deferredSearchQuery,
        favoritesOnly: filters.favoritesOnly,
        scopedUserIds: filters.deferredScopedUserIds,
        preferencesReady: tableModel.preferencesReady,
        loadAllSearchResults: tableModel.sorting.some(
            ({ id, desc }) => id !== 'created_at' || !desc
        )
    });
    // 行归属由 Rust 侧的 owner_user_id 直接给出：聚焦态只查聚焦账号、
    // 合流态每账号查询后客户端归并，这里不再做客户端过滤。
    // 合流态的跨账号重复（两个账号都加了这个好友 → 同一件事记了两行）在这一层
    // 合成一行，来源列画两枚纹章；单账号 / 无重复时原样返回同一个引用。
    const rows = useMemo(
        () => mergeFeedRowsAcrossOwners(feedRows.rows),
        [feedRows.rows]
    );
    const previousInstancesDialog = useFeedPreviousInstancesDialog();
    const friendActions = useFeedFriendActions();
    const feedTableMeta = useFeedTableMeta({
        actions: friendActions,
        filterCommands: rowFilterCommands,
        friendLogNamesById: feedRows.friendLogNamesById,
        loadingPreviousInstancesKey: previousInstancesDialog.loadingKey,
        onOpenPreviousInstances:
            previousInstancesDialog.openPreviousInstancesForLocation,
        rows
    });
    const columns = useFeedColumns(feedTableMeta, feedRows.searchMode);
    const { pagination, setPagination, sorting } = tableModel;
    const activeSorting = feedRows.searchMode ? sorting : EMPTY_SORTING;
    const { knownUsersById, friendLogNamesById } = activeSorting.some(
        ({ id }) => id === 'displayName'
    )
        ? feedTableMeta
        : EMPTY_SORT_META;
    const sortedRows = useMemo(
        () =>
            sortFeedTableRows(rows, activeSorting, {
                knownUsersById,
                friendLogNamesById
            }),
        [rows, activeSorting, knownUsersById, friendLogNamesById]
    );
    // 客户端分页：作用在已加载窗口上（窗口上限沿用 FEED_ROW_WINDOW），
    // 不碰后端游标。页数与「是否最后一页」都由窗口行数算出来，
    // 最后一页 + 后端还有游标时由页面给出「加载更多」。
    const pageCount = resolveFeedPageCount(rows.length, pagination.pageSize);
    const isLastPage = isFeedLastPage(pagination.pageIndex, pageCount);
    const pageRows = useMemo(
        () =>
            sliceFeedPageRows(
                sortedRows,
                pagination.pageIndex,
                pagination.pageSize
            ),
        [sortedRows, pagination.pageIndex, pagination.pageSize]
    );

    useEffect(() => {
        const maxPageIndex = pageCount - 1;
        if (pagination.pageIndex > maxPageIndex) {
            setPagination((current) => ({
                ...current,
                pageIndex: maxPageIndex
            }));
        }
    }, [pageCount, pagination.pageIndex, pagination.pageSize, setPagination]);

    const { hasMore, loadOlder, searchMode } = feedRows;
    const onLastSearchPage =
        (pagination.pageIndex + 1) * pagination.pageSize >=
        feedRows.rows.length;
    useEffect(() => {
        if (searchMode && hasMore && onLastSearchPage) {
            loadOlder();
        }
    }, [hasMore, loadOlder, onLastSearchPage, searchMode]);

    const table = useAppTable({
        data: pageRows,
        columns,
        manualPagination: true,
        manualSorting: true,
        rowCount: rows.length,
        state: {
            columnOrder: tableModel.columnOrder,
            columnSizing: tableModel.columnSizing,
            columnVisibility: tableModel.columnVisibility,
            expanded: tableModel.expanded,
            sorting: tableModel.sorting,
            pagination: tableModel.pagination
        },
        onColumnOrderChange: tableModel.setColumnOrder,
        onColumnSizingChange: tableModel.setColumnSizing,
        onColumnVisibilityChange: tableModel.setColumnVisibility,
        onExpandedChange: tableModel.setExpanded,
        onSortingChange: tableModel.setSorting,
        onPaginationChange: tableModel.setPagination,
        autoResetExpanded: false,
        autoResetPageIndex: false,
        enableColumnResizing: true,
        enableSorting: feedRows.searchMode,
        columnResizeMode: 'onChange',
        getRowId: (row) => getFeedRowId(row),
        getRowCanExpand: (row) => canExpandFeedRow(row.original),
        meta: {
            columnOrderLocked: tableModel.columnOrderLocked,
            feed: feedTableMeta,
            setColumnOrderLocked: tableModel.setColumnOrderLocked
        }
    });

    return {
        filters,
        rowFilterCommands,
        friendLogNamesById: feedRows.friendLogNamesById,
        hasMore: feedRows.hasMore,
        hasUnloadedLatest: feedRows.hasUnloadedLatest,
        friendActions,
        isFavoritesLoaded: feedRows.isFavoritesLoaded,
        isLastPage,
        listRows: sortedRows,
        loadOlder: feedRows.loadOlder,
        loadStatus: feedRows.loadStatus,
        loadingOlder: feedRows.loadingOlder,
        newSinceLeftCount: feedRows.newSinceLeftCount,
        normalQueryKey: feedRows.normalQueryKey,
        pageCount,
        pageRows,
        previousInstancesDialog,
        resolvePageSize,
        rows,
        reloadLatest: feedRows.reloadLatest,
        searchMode: feedRows.searchMode,
        setViewingLatest: feedRows.setViewingLatest,
        table,
        tableModel,
        totalRows: rows.length
    };
}
