// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FeedRow, FeedTableInstance } from '@/components/feed/feedTypes';

// 只保留壳组件自己的分支逻辑：数据表骨架按真实 DOM 结构做最轻替身。
vi.mock('@/components/data-table/DataTableView', () => ({
    DataTableColumnDndProvider: ({ children }: { children: ReactNode }) => (
        <>{children}</>
    ),
    DataTableColumnSizeColGroup: () => null,
    DataTableColumnSortableContext: ({ children }: { children: ReactNode }) => (
        <>{children}</>
    ),
    DataTableCell: ({ children, ...props }: ComponentProps<'td'>) => (
        <td {...props}>{children}</td>
    ),
    DataTableEmptyRow: ({
        children,
        colSpan
    }: {
        children: ReactNode;
        colSpan?: number;
    }) => (
        <tr>
            <td colSpan={colSpan}>{children}</td>
        </tr>
    ),
    DataTableHeader: () => null,
    DataTablePagination: () => null,
    DataTableRow: ({ children, ...props }: ComponentProps<'tr'>) => (
        <tr {...props}>{children}</tr>
    ),
    DataTableScrollArea: ({ children }: { children: ReactNode }) => (
        <div>{children}</div>
    ),
    DataTableSurface: ({ children }: { children: ReactNode }) => (
        <div>{children}</div>
    ),
    getDataTableSizingStyle: () => ({})
}));

vi.mock('@/components/data-table/ResizableTableParts', () => ({
    ResizableTableCell: ({ cell }: { cell: { getValue?: () => unknown } }) => (
        <td>{String(cell.getValue?.() ?? '')}</td>
    )
}));

vi.mock('@/components/data-table/LogFilterContextMenu', () => ({
    LogFilterContextMenu: ({ children }: { children: ReactNode }) => (
        <>{children}</>
    ),
    getLogFilterRowAttributes: () => ({ 'data-log-filter-row': '' })
}));

vi.mock('./FeedTableParts', () => ({
    FeedExpandedRow: () => <div>expanded detail</div>
}));

import { FeedTableShell } from './FeedTableShell';

const CREATED_AT = '2026-09-04T00:00:00.000Z';

const row: FeedRow = {
    created_at: CREATED_AT,
    rowId: 1,
    sourceRank: 40,
    statusDescription: 'new',
    previousStatusDescription: 'old',
    type: 'Status',
    userId: 'usr_test'
};

/** `renderedRows` = 当前页实际渲染的行（空页时为 []）。 */
function createTable(renderedRows: FeedRow[]) {
    return {
        getRowModel: () => ({
            rows: renderedRows.map((original) => ({
                id: String(original.rowId),
                original,
                getCanExpand: () => false,
                getIsExpanded: () => false,
                getVisibleCells: () => [
                    {
                        id: 'created_at',
                        getValue: () => original.created_at
                    }
                ],
                toggleExpanded: () => undefined
            }))
        }),
        getVisibleLeafColumns: () => [{ id: 'created_at' }],
        state: { pagination: { pageIndex: 0, pageSize: 25 } },
        getPageCount: () => 1
    } as unknown as FeedTableInstance;
}

const props = {
    emptyFilterModel: {
        hasActiveFilters: false,
        onClearFilters: () => undefined
    },
    favoritesOnly: false,
    filterCommands: {},
    hasMore: false,
    isFavoritesLoaded: true,
    loadStatus: 'ready',
    loadingPreviousInstancesKey: '',
    onNewInstance: () => undefined,
    onOpenPreviousInstances: () => undefined,
    onPaginationChange: () => undefined,
    pageSizes: [25, 50],
    pagination: { pageIndex: 0, pageSize: 25 },
    resolvePageSize: (
        _candidate: unknown,
        _pageSizes?: number[],
        fallback?: number
    ) => fallback ?? 25,
    rows: [row],
    table: createTable([row])
} satisfies ComponentProps<typeof FeedTableShell>;

const ERROR_TEXT = 'view.feed.error.feed_query_failed';

describe('FeedTableShell', () => {
    afterEach(cleanup);

    it('warns that the feed query failed while keeping the loaded rows', () => {
        render(
            <FeedTableShell
                {...props}
                loadStatus="error"
                table={createTable([row])}
            />
        );

        expect(screen.getByRole('alert').textContent).toContain(ERROR_TEXT);
        expect(screen.getByText(CREATED_AT)).not.toBeNull();
    });

    it('keeps a single message when there are no rows to keep', () => {
        render(
            <FeedTableShell
                {...props}
                loadStatus="error"
                rows={[]}
                table={createTable([])}
            />
        );

        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getAllByText(ERROR_TEXT)).toHaveLength(1);
    });

    it('keeps a single message when the current page renders no rows', () => {
        render(
            <FeedTableShell
                {...props}
                loadStatus="error"
                rows={[row]}
                table={createTable([])}
            />
        );

        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getAllByText(ERROR_TEXT)).toHaveLength(1);
    });

    it('shows no failure notice while rows load fine', () => {
        render(<FeedTableShell {...props} table={createTable([row])} />);

        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText(ERROR_TEXT)).toBeNull();
    });
});
