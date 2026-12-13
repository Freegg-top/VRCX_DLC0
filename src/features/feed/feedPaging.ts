import { getFeedRowId, normalizeFeedId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';
import type { FeedCursor } from '@/repositories/feedPersistenceRepository';
import { FEED_ROW_WINDOW } from '@/shared/constants/pagination';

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

export function retainFeedRowWindow(
    rows: FeedRow[],
    edge: 'latest' | 'oldest'
): FeedRow[] {
    if (rows.length <= FEED_ROW_WINDOW) {
        return rows;
    }
    return edge === 'latest'
        ? rows.slice(0, FEED_ROW_WINDOW)
        : rows.slice(-FEED_ROW_WINDOW);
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
