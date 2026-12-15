import { getFeedRowId, normalizeFeedId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';
import type { FeedCursor } from '@/repositories/feedPersistenceRepository';
import { DEFAULT_SEARCH_LIMIT } from '@/shared/constants/settings';

export const FEED_PAGE_SIZE = 80;

/** 客户端分页的每页条数兜底：页大小非法（0 / NaN）时退到游标页大小。 */
function normalizeFeedPageSize(pageSize: number): number {
    return Number.isFinite(pageSize) && pageSize > 0
        ? Math.floor(pageSize)
        : FEED_PAGE_SIZE;
}

/** 已加载窗口的页数：空窗口也算 1 页（空态由列表自己展示）。 */
export function resolveFeedPageCount(
    totalRows: number,
    pageSize: number
): number {
    const rows =
        Number.isFinite(totalRows) && totalRows > 0 ? Math.floor(totalRows) : 0;
    return Math.max(1, Math.ceil(rows / normalizeFeedPageSize(pageSize)));
}

/** 取已加载窗口里第 pageIndex 页的行（客户端分页，不碰后端游标）。 */
export function sliceFeedPageRows<TRow>(
    rows: readonly TRow[],
    pageIndex: number,
    pageSize: number
): TRow[] {
    const size = normalizeFeedPageSize(pageSize);
    const index =
        Number.isFinite(pageIndex) && pageIndex > 0 ? Math.floor(pageIndex) : 0;
    const start = index * size;
    return rows.slice(start, start + size);
}

/** 是否停在最后一页：只有最后一页才允许「加载更多」把窗口继续撑大。 */
export function isFeedLastPage(pageIndex: number, pageCount: number): boolean {
    const index =
        Number.isFinite(pageIndex) && pageIndex > 0 ? Math.floor(pageIndex) : 0;
    const count =
        Number.isFinite(pageCount) && pageCount > 0 ? Math.floor(pageCount) : 1;
    return index >= count - 1;
}

/**
 * 已加载行数是否到了硬上限（设置里的「最大读取记录数」`searchLimit`）。
 *
 * 到顶只停自动续拉，**绝不裁剪**已加载的行：滑动裁剪会让页数原地踏步、
 * 当前页永远是末页，底部哨兵被反复触发成串行死循环（旧 500 条窗口的成因）。
 */
export function isFeedLoadedRowLimitReached(
    loadedRows: number,
    maxLoadedRows: number
): boolean {
    const rows =
        Number.isFinite(loadedRows) && loadedRows > 0
            ? Math.floor(loadedRows)
            : 0;
    const limit =
        Number.isFinite(maxLoadedRows) && maxLoadedRows > 0
            ? Math.floor(maxLoadedRows)
            : DEFAULT_SEARCH_LIMIT;
    return rows >= limit;
}

function resolveFeedCursor(row: FeedRow): FeedCursor | null {
    const createdAt = normalizeFeedId(row.created_at);
    if (
        !createdAt ||
        typeof row.sourceRank !== 'number' ||
        typeof row.rowId !== 'number'
    ) {
        return null;
    }
    return {
        createdAt,
        sourceRank: row.sourceRank,
        rowId: row.rowId
    };
}

export function resolveLastFeedCursor(rows: FeedRow[]): FeedCursor | null {
    for (let index = rows.length - 1; index >= 0; index -= 1) {
        const cursor = resolveFeedCursor(rows[index]);
        if (cursor) {
            return cursor;
        }
    }
    return null;
}

export function appendUniqueFeedRows(
    currentRows: FeedRow[],
    nextRows: FeedRow[]
): FeedRow[] {
    const seen = new Set(currentRows.map(getFeedRowId));
    const output = [...currentRows];
    for (const row of nextRows) {
        const key = getFeedRowId(row);
        if (!seen.has(key)) {
            seen.add(key);
            output.push(row);
        }
    }
    return output;
}
