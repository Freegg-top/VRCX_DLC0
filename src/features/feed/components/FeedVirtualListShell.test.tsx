// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
    FeedFriendActions,
    FeedRow,
    FeedTableInstance
} from '@/components/feed/feedTypes';
import { formatDateFilter } from '@/lib/dateTime';

vi.mock('@/components/feed/FeedDetailCell', () => ({
    FeedDetailCell: () => <span>detail</span>
}));

vi.mock('@/components/feed/FeedTypeIndicator', () => ({
    FeedTypeIndicator: () => <span>type</span>
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: (
        selector: (state: { tableDensity: 'compact' }) => unknown
    ) => selector({ tableDensity: 'compact' })
}));

vi.mock('./FeedTableParts', () => ({
    FeedExpandedRow: () => <div>expanded detail</div>,
    FeedUserLink: () => <button type="button">user</button>
}));

import { FeedVirtualListShell } from './FeedVirtualListShell';

const actions: FeedFriendActions = {
    canSendInviteFromFeed: false,
    canBoopFromFeed: false,
    isFeedUserHidden: () => false,
    addFeedHiddenUser: async () => undefined,
    removeFeedHiddenUser: async () => undefined,
    canUseFeedFriendLocation: () => false,
    selfInviteFeedFriendLocation: async () => undefined,
    sendFeedFriendInvite: async () => undefined,
    requestFeedFriendInvite: async () => undefined,
    sendFeedFriendBoop: async () => undefined,
    openFeedNewInstance: () => undefined
};

const row: FeedRow = {
    created_at: '2026-09-04T00:00:00.000Z',
    rowId: 1,
    sourceRank: 40,
    statusDescription: 'new',
    previousStatusDescription: 'old',
    type: 'Status',
    userId: 'usr_test'
};

const FEED_COLUMN_IDS = [
    'expander',
    'created_at',
    'displayName',
    'type',
    'detail'
];

function createTable(
    columnIds = FEED_COLUMN_IDS,
    pagination = { pageIndex: 0, pageSize: 20 }
) {
    const columns = columnIds.map((id) => ({
        id,
        getSize: () => 120,
        columnDef: {
            maxSize: id === 'expander' ? 40 : undefined,
            meta: {
                label: id === 'expander' ? '' : `table.feed.${id}`,
                stretch: id === 'detail'
            }
        }
    }));
    return {
        getVisibleLeafColumns: () => columns,
        getHeaderGroups: () => [{ headers: [] }],
        state: { pagination },
        options: { meta: {} }
    } as unknown as FeedTableInstance;
}

const table = createTable();

const onlyType = vi.fn();

const props = {
    actions,
    emptyFilterModel: {
        hasActiveFilters: false,
        onClearFilters: () => undefined
    },
    filterCommands: { onlyType },
    favoritesOnly: false,
    friendLogNamesById: {},
    hasMore: false,
    hasUnloadedLatest: false,
    isFavoritesLoaded: true,
    loadStatus: 'ready',
    loadingOlder: false,
    loadingPreviousInstancesKey: '',
    onLoadOlder: () => undefined,
    onReloadLatest: () => undefined,
    onOpenPreviousInstances: () => undefined,
    onViewingLatestChange: () => undefined,
    resetKey: 'normal',
    rows: [row],
    sourceRows: [row],
    table
} satisfies ComponentProps<typeof FeedVirtualListShell>;

describe('FeedVirtualListShell', () => {
    afterEach(cleanup);

    it('renders the compact summary in time, user, type, detail order', () => {
        const view = render(<FeedVirtualListShell {...props} />);

        const summary = view.container.querySelector(
            '[data-feed-list-summary]'
        );
        expect(summary?.textContent).toMatch(/:\d{2}usertypedetail$/);
    });

    it('renders row cells in the visible column order', () => {
        const view = render(
            <FeedVirtualListShell
                {...props}
                table={createTable([
                    'expander',
                    'type',
                    'detail',
                    'created_at'
                ])}
            />
        );

        const summary = view.container.querySelector(
            '[data-feed-list-summary]'
        );
        expect(summary?.textContent).toMatch(/^typedetail\d{1,2}:\d{2}/);
        expect(screen.queryByRole('button', { name: 'user' })).toBeNull();
    });

    it('marks only earlier days with a heading and shows the clock per row', () => {
        const now = new Date();
        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        const todayRow: FeedRow = {
            ...row,
            created_at: now.toISOString()
        };
        const yesterdayRow: FeedRow = {
            ...row,
            rowId: 2,
            created_at: yesterday.toISOString()
        };
        const view = render(
            <FeedVirtualListShell
                {...props}
                rows={[todayRow, yesterdayRow]}
                sourceRows={[todayRow, yesterdayRow]}
            />
        );

        const todayLabel = formatDateFilter(now.toISOString(), 'weekdayDate');
        const yesterdayLabel = formatDateFilter(
            yesterday.toISOString(),
            'weekdayDate'
        );
        expect(screen.queryByText(todayLabel)).toBeNull();
        const text = view.container.textContent ?? '';
        expect(text.indexOf(yesterdayLabel)).toBeGreaterThan(
            text.indexOf('user')
        );
        const summaries = view.container.querySelectorAll(
            '[data-feed-list-summary]'
        );
        expect(summaries).toHaveLength(2);
        expect(summaries[0]?.textContent).toMatch(
            /^\d{1,2}:\d{2}(\s?[AP]M)?user/
        );
    });

    it('renders static labels instead of sortable headers', () => {
        const tableWithSortableDateHeader = {
            ...table,
            getHeaderGroups: () => [
                {
                    headers: [
                        {
                            id: 'created_at',
                            column: {
                                id: 'created_at',
                                columnDef: {
                                    header: () => (
                                        <button type="button">sort date</button>
                                    ),
                                    meta: { label: 'table.feed.date' }
                                },
                                getCanResize: () => true,
                                getIsResizing: () => false,
                                getSize: () => 120
                            },
                            getContext: () => ({
                                table: { setColumnSizing: vi.fn() }
                            })
                        }
                    ]
                }
            ]
        } as unknown as FeedTableInstance;

        render(
            <FeedVirtualListShell
                {...props}
                table={tableWithSortableDateHeader}
            />
        );

        expect(screen.queryByRole('button', { name: 'sort date' })).toBeNull();
        expect(screen.getByText('table.feed.date')).not.toBeNull();
    });

    it('keeps expansion controlled by the row key and ignores nested actions', () => {
        const view = render(<FeedVirtualListShell {...props} />);

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.feed.actions.expand_entry'
            })
        );
        expect(screen.getByText('expanded detail')).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'user' }));
        expect(screen.getByText('expanded detail')).not.toBeNull();

        view.rerender(
            <FeedVirtualListShell {...props} rows={[]} sourceRows={[]} />
        );
        view.rerender(<FeedVirtualListShell {...props} />);
        expect(screen.queryByText('expanded detail')).toBeNull();
    });

    it('expands an expandable row when its blank area is clicked', () => {
        const view = render(<FeedVirtualListShell {...props} />);
        const summary = view.container.querySelector(
            '[data-feed-list-summary]'
        );
        if (!summary) {
            throw new Error('missing summary row');
        }

        fireEvent.click(summary);
        expect(screen.getByText('expanded detail')).not.toBeNull();
    });

    it('reloads the latest window after newer rows were discarded', () => {
        const onReloadLatest = vi.fn();
        render(
            <FeedVirtualListShell
                {...props}
                hasUnloadedLatest
                onReloadLatest={onReloadLatest}
            />
        );

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.feed.columns.latest'
            })
        );
        expect(onReloadLatest).toHaveBeenCalledOnce();
    });

    it('tells a feed with no history apart from one emptied by filters', () => {
        const onClearFilters = vi.fn();
        const view = render(
            <FeedVirtualListShell {...props} rows={[]} sourceRows={[]} />
        );
        expect(screen.getByText('empty_state.feed_title')).not.toBeNull();
        expect(screen.queryByRole('button')).toBeNull();

        view.rerender(
            <FeedVirtualListShell
                {...props}
                emptyFilterModel={{ hasActiveFilters: true, onClearFilters }}
                rows={[]}
                sourceRows={[]}
            />
        );
        expect(
            screen.getByText(
                'view.feed.empty.no_feed_rows_match_the_current_filters'
            )
        ).not.toBeNull();
        fireEvent.click(
            screen.getByRole('button', {
                name: 'empty_state.clear_search_and_filters'
            })
        );
        expect(onClearFilters).toHaveBeenCalledOnce();
    });

    it('offers type filters from the row context menu', async () => {
        const view = render(<FeedVirtualListShell {...props} />);
        const summary = view.container.querySelector(
            '[data-feed-list-summary]'
        );
        if (!summary) {
            throw new Error('missing summary row');
        }

        fireEvent.contextMenu(summary);
        fireEvent.click(
            await screen.findByRole('menuitem', {
                name: 'table.filter_action.only_type'
            })
        );

        expect(onlyType).toHaveBeenCalledWith('Status');
    });

    it('warns that the feed query failed while keeping the loaded rows', () => {
        const view = render(
            <FeedVirtualListShell {...props} loadStatus="error" />
        );

        expect(screen.getByRole('alert').textContent).toContain(
            'view.feed.error.feed_query_failed'
        );
        expect(
            view.container.querySelectorAll('[data-feed-list-summary]')
        ).toHaveLength(1);
    });

    it('keeps a single message when there are no rows to keep', () => {
        render(
            <FeedVirtualListShell
                {...props}
                loadStatus="error"
                rows={[]}
                sourceRows={[]}
            />
        );

        expect(screen.queryByRole('alert')).toBeNull();
        expect(
            screen.getAllByText('view.feed.error.feed_query_failed')
        ).toHaveLength(1);
    });

    it('claims no more entries only when the current page is the last one', () => {
        const windowRows: FeedRow[] = [
            row,
            { ...row, rowId: 2 },
            { ...row, rowId: 3 }
        ];
        // 后端游标已耗尽（hasMore=false），但窗口还有第 2 页：非末页不许说「没有更多了」。
        const view = render(
            <FeedVirtualListShell
                {...props}
                rows={windowRows.slice(0, 2)}
                sourceRows={windowRows}
                table={createTable(FEED_COLUMN_IDS, {
                    pageIndex: 0,
                    pageSize: 2
                })}
            />
        );

        expect(
            screen.getByText('view.feed.label.rows_this_page')
        ).not.toBeNull();
        expect(screen.queryByText(/common\.no_more/)).toBeNull();

        // 末页：恢复「N 条 · 没有更多了」。
        view.rerender(
            <FeedVirtualListShell
                {...props}
                rows={windowRows.slice(2)}
                sourceRows={windowRows}
                table={createTable(FEED_COLUMN_IDS, {
                    pageIndex: 1,
                    pageSize: 2
                })}
            />
        );

        expect(screen.queryByText('view.feed.label.rows_this_page')).toBeNull();
        expect(screen.getByText(/common\.no_more/)).not.toBeNull();
    });

    it('claims no more entries on a single-page window', () => {
        render(
            <FeedVirtualListShell
                {...props}
                rows={[row]}
                sourceRows={[row]}
                table={createTable(FEED_COLUMN_IDS, {
                    pageIndex: 0,
                    pageSize: 20
                })}
            />
        );

        expect(screen.getByText(/common\.no_more/)).not.toBeNull();
        expect(screen.queryByText('view.feed.label.rows_this_page')).toBeNull();
    });

    it('keeps the load-more prompt while the backend still has older rows', () => {
        render(
            <FeedVirtualListShell
                {...props}
                hasMore
                rows={[row]}
                sourceRows={[row]}
                table={createTable(FEED_COLUMN_IDS, {
                    pageIndex: 0,
                    pageSize: 2
                })}
            />
        );

        expect(screen.getByText('common.load_more')).not.toBeNull();
        expect(screen.queryByText(/common\.no_more/)).toBeNull();
        expect(screen.queryByText('view.feed.label.rows_this_page')).toBeNull();
    });
});
