// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import { getFeedRowId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';

import { resolveFeedColumnRowKeys } from './feedColumnRowKeys';

function liveRow(overrides: Partial<FeedRow> = {}): FeedRow {
    return {
        created_at: '2026-08-11T00:00:00Z',
        location: 'wrld_1:1234',
        type: 'Online',
        userId: 'usr_same',
        ...overrides
    };
}

describe('resolveFeedColumnRowKeys', () => {
    it('keeps persisted row keys untouched', () => {
        const rows = [
            liveRow({ rowId: 1, sourceRank: 0 }),
            liveRow({ rowId: 2, sourceRank: 0 })
        ];
        expect(resolveFeedColumnRowKeys(rows)).toEqual(rows.map(getFeedRowId));
    });

    it('disambiguates live rows that share the fallback key', () => {
        // 没有 rowId 的实时行退化为 type:created_at:userId:location：
        // 同一秒同用户同位置同类型的两条行会撞键，绝对定位的 top 会错配。
        const rows = [liveRow(), liveRow()];
        const keys = resolveFeedColumnRowKeys(rows);

        expect(new Set(keys).size).toBe(2);
        expect(keys[0]).toBe(getFeedRowId(rows[0]));
        expect(keys[1]).toBe(`${getFeedRowId(rows[1])}#1`);
    });

    it('stays stable when the same content is re-rendered with new row objects', () => {
        const first = resolveFeedColumnRowKeys([
            liveRow(),
            liveRow(),
            liveRow({ userId: 'usr_other' })
        ]);
        const second = resolveFeedColumnRowKeys([
            liveRow(),
            liveRow(),
            liveRow({ userId: 'usr_other' })
        ]);

        expect(second).toEqual(first);
    });

    it('keeps every key unique when a duplicate arrives on top', () => {
        const keys = resolveFeedColumnRowKeys([
            liveRow(),
            liveRow(),
            liveRow()
        ]);

        expect(keys).toHaveLength(3);
        expect(new Set(keys).size).toBe(3);
        expect(keys[2]).toBe(`${getFeedRowId(liveRow())}#2`);
    });
});
