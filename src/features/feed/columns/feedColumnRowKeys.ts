import { useMemo } from 'react';

import { getFeedRowId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';

/**
 * 分栏行的 React key（与行数组一一对应）。
 *
 * `getFeedRowId` 对没有 rowId 的实时行退化为 `type:created_at:userId:location`，
 * 同一秒、同用户、同位置、同类型的两条实时行会撞键 —— 分栏行是绝对定位的
 * （`top` 由下标算），撞键会让 React 复用错 DOM、top 与内容错配。
 *
 * 这里按「同一个基础键在当前列表里的出现序号」补后缀：
 * - 列表内唯一（序号单调递增）；
 * - 只由内容 + 相对顺序决定，多次渲染之间稳定 —— 不会每次渲染都换 key，
 *   滚动位置与行内展开状态不丢。
 */
export function resolveFeedColumnRowKeys(rows: readonly FeedRow[]): string[] {
    const used = new Map<string, number>();
    return rows.map((row) => {
        const baseKey = getFeedRowId(row);
        const occurrence = used.get(baseKey) ?? 0;
        used.set(baseKey, occurrence + 1);
        return occurrence === 0 ? baseKey : `${baseKey}#${occurrence}`;
    });
}

export function useFeedColumnRowKeys(rows: readonly FeedRow[]): string[] {
    return useMemo(() => resolveFeedColumnRowKeys(rows), [rows]);
}
