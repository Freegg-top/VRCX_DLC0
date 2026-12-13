import type { PaginationState } from '@tanstack/react-table';
import { useTranslation } from 'react-i18next';

import { DataTablePagination } from '@/components/data-table/DataTableView';
import type {
    FeedPaginationSetter,
    FeedTableInstance
} from '@/components/feed/feedTypes';
import { PageFooter } from '@/components/layout/PageScaffold';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

type FeedPagerProps = {
    canLoadMore: boolean;
    loadingOlder: boolean;
    onLoadMore(): void;
    onPaginationChange: FeedPaginationSetter;
    pageCount: number;
    pageSizes: number[];
    pagination: PaginationState;
    resolvePageSize(
        candidate: unknown,
        pageSizes?: number[],
        fallback?: number
    ): number;
    table: FeedTableInstance;
    totalRows: number;
};

/**
 * 列表态（默认动态流）的分页条。
 *
 * 客户端分页作用在已加载窗口上（窗口上限沿用 FEED_ROW_WINDOW），不改后端：
 * 页码 / 每页条数 / 上一页下一页走同一份 tableModel.pagination，与搜索态表格
 * 的分页器同源。停在最后一页且后端还有游标时给出「加载更多」，把窗口继续撑大，
 * 避免用户把最后一页误当成数据到此为止。
 */
export function FeedPager({
    canLoadMore,
    loadingOlder,
    onLoadMore,
    onPaginationChange,
    pageCount,
    pageSizes,
    pagination,
    resolvePageSize,
    table,
    totalRows
}: FeedPagerProps) {
    const { t } = useTranslation();

    if (!totalRows && !canLoadMore) {
        return null;
    }

    return (
        <PageFooter>
            <div className="text-muted-foreground text-sm">
                {t('view.feed.pager.total', { count: totalRows })}
                {canLoadMore ? ` · ${t('view.feed.pager.more_available')}` : ''}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {canLoadMore ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={loadingOlder}
                        onClick={onLoadMore}
                    >
                        {loadingOlder ? (
                            <Spinner data-icon="inline-start" />
                        ) : null}
                        {t('common.load_more')}
                    </Button>
                ) : null}
                <DataTablePagination
                    table={table}
                    pageIndex={pagination.pageIndex}
                    pageCount={pageCount}
                    pageSize={pagination.pageSize}
                    pageSizes={pageSizes}
                    pageSizeLabel={t('table.pagination.rows_per_page')}
                    onPageSizeChange={(value: string) =>
                        onPaginationChange({
                            pageIndex: 0,
                            pageSize: resolvePageSize(
                                value,
                                pageSizes,
                                pagination.pageSize
                            )
                        })
                    }
                />
            </div>
        </PageFooter>
    );
}
