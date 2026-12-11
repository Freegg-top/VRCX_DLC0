// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getFeedRowId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';

import {
    resolveFeedRowKeys,
    useFeedNewTopRowKeys
} from './useFeedNewTopRowKeys';

vi.mock('@/components/feed/feedRows', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/components/feed/feedRows')>();
    return { ...actual, getFeedRowId: vi.fn(actual.getFeedRowId) };
});

const rowIdSpy = vi.mocked(getFeedRowId);

const FEED_TYPES = ['GPS', 'Online', 'Offline', 'Status', 'Bio', 'Avatar'];

function naiveRowKeys(rows: readonly FeedRow[]) {
    return rows.map(getFeedRowId).filter(Boolean);
}

function sortedKeys(keys: Iterable<string>) {
    return [...new Set(keys)].sort();
}

function createRng(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

function createRow(index: number, random: () => number): FeedRow {
    // 键入参取值空间刻意收窄，让「只差一个入参」的近似行大量出现 ——
    // 增量复用判错一个字段就会把旧键套到新行上，等价性测试必须能抓到。
    const row: FeedRow = {
        created_at: `2025-06-07T08:0${index % 4}:10.000Z`,
        location: `wrld_${index % 4}`,
        type: FEED_TYPES[Math.floor(random() * FEED_TYPES.length)],
        userId: `usr_${index % 3}`
    };
    if (random() < 0.5) {
        row.ownerUserId = `usr_owner_${index % 2}`;
    }
    if (random() < 0.4) {
        row.rowId = index % 5;
        row.sourceRank = index % 3;
    }
    return row;
}

function createRows(count: number, random: () => number, offset = 0) {
    return Array.from({ length: count }, (_, index) =>
        createRow(offset + index, random)
    );
}

function applyRandomMutation(
    rows: FeedRow[],
    random: () => number,
    nextIndex: () => number
): FeedRow[] {
    const roll = Math.floor(random() * 10);
    switch (roll) {
        case 0:
            return rows;
        case 1:
            return [
                ...createRows(
                    1 + Math.floor(random() * 3),
                    random,
                    nextIndex()
                ),
                ...rows
            ];
        case 2:
            return [
                ...rows,
                ...createRows(1 + Math.floor(random() * 3), random, nextIndex())
            ];
        case 3:
            return rows.slice(
                0,
                Math.max(0, rows.length - 1 - Math.floor(random() * 5))
            );
        case 4: {
            const index = Math.floor(random() * rows.length);
            return rows.filter((_, position) => position !== index);
        }
        case 5:
            // 归一 owner 的显示层克隆：行对象全换、键入参不变。
            return rows.map((row) => ({ ...row }));
        case 6: {
            // 实时 patch：只改非键字段，键入参不变。
            const index = Math.floor(random() * rows.length);
            return rows.map((row, position) =>
                position === index
                    ? { ...row, displayName: `patched_${position}` }
                    : row
            );
        }
        case 7: {
            // 行键入参变化：rowId 分支与无 rowId 分支互切。
            const index = Math.floor(random() * rows.length);
            return rows.map((row, position) =>
                position === index
                    ? { ...row, type: 'GroupChange', rowId: null }
                    : row
            );
        }
        case 8: {
            // 只改一个键入参：复用判据漏掉任一字段都会在这里露馅。
            const index = Math.floor(random() * rows.length);
            const field = Math.floor(random() * 6);
            return rows.map((row, position) => {
                if (position !== index) {
                    return row;
                }
                switch (field) {
                    case 0:
                        return { ...row, location: `wrld_x${position}` };
                    case 1:
                        return { ...row, userId: `usr_x${position}` };
                    case 2:
                        return {
                            ...row,
                            created_at: `2025-06-07T09:0${position % 4}:10.000Z`
                        };
                    case 3:
                        return { ...row, type: `Type${position}` };
                    case 4:
                        return {
                            ...row,
                            ownerUserId:
                                position % 2 ? ' usr_owner_1 ' : 'usr_owner_9'
                        };
                    default:
                        return { ...row, sourceRank: (position % 3) + 1 };
                }
            });
        }
        default: {
            const start = Math.floor(random() * rows.length);
            const end = Math.min(rows.length, start + 3);
            const window = rows.slice(start, end).reverse();
            return [...rows.slice(0, start), ...window, ...rows.slice(end)];
        }
    }
}

beforeEach(() => {
    rowIdSpy.mockClear();
});

afterEach(() => {
    cleanup();
});

describe('resolveFeedRowKeys', () => {
    it('matches a full recompute for scripted feed mutations', () => {
        const random = createRng(20250607);
        let index = 0;
        const nextIndex = () => {
            index += 1;
            return index;
        };
        const base = createRows(12, random, nextIndex());
        const scenarios: Array<[string, FeedRow[], FeedRow[]]> = [
            ['same reference', base, base],
            ['cloned rows', base, base.map((row) => ({ ...row }))],
            [
                'prepended rows',
                base,
                [...createRows(3, random, nextIndex()), ...base]
            ],
            [
                'appended rows',
                base,
                [...base, ...createRows(2, random, nextIndex())]
            ],
            ['truncated tail', base, base.slice(0, base.length - 4)],
            [
                'replaced middle row',
                base,
                base.map((row, position) =>
                    position === 5 ? createRow(999, random) : row
                )
            ],
            ['reordered rows', base, [...base].reverse()],
            [
                'single key input changed: location',
                base,
                base.map((row, position) =>
                    position === 2 ? { ...row, location: 'wrld_only' } : row
                )
            ],
            [
                'single key input changed: sourceRank',
                base,
                base.map((row, position) =>
                    position === 2 ? { ...row, sourceRank: 99 } : row
                )
            ],
            [
                'owner padded with whitespace',
                base,
                base.map((row, position) =>
                    position === 2 && row.ownerUserId
                        ? { ...row, ownerUserId: ` ${row.ownerUserId} ` }
                        : row
                )
            ],
            ['cleared rows', base, []],
            ['refilled rows', [], createRows(4, random, nextIndex())],
            [
                'null row entry',
                base,
                [base[0], null as unknown as FeedRow, ...base.slice(1)]
            ]
        ];

        for (const [label, previousRows, nextRows] of scenarios) {
            const previousKeys = naiveRowKeys(previousRows);
            expect(
                resolveFeedRowKeys(nextRows, previousRows, previousKeys),
                label
            ).toEqual(naiveRowKeys(nextRows));
        }
    });

    it('reuses a previous key only when every key input matches', () => {
        const baseRow: FeedRow = {
            created_at: '2025-06-07T08:00:10.000Z',
            location: 'wrld_a',
            type: 'GPS',
            userId: 'usr_a'
        };
        const rowWithId: FeedRow = { ...baseRow, rowId: 7, sourceRank: 2 };
        const head: FeedRow = { ...baseRow, rowId: 1, sourceRank: 1 };
        const tail: FeedRow = { ...baseRow, rowId: 2, sourceRank: 1 };
        const pairs: Array<[string, FeedRow, FeedRow]> = [
            [
                'owner changed',
                { ...baseRow, ownerUserId: 'usr_o1' },
                { ...baseRow, ownerUserId: 'usr_o2' }
            ],
            ['owner added', baseRow, { ...baseRow, ownerUserId: 'usr_o1' }],
            ['owner removed', { ...baseRow, ownerUserId: 'usr_o1' }, baseRow],
            [
                'owner padded with whitespace',
                { ...baseRow, ownerUserId: 'usr_o1' },
                { ...baseRow, ownerUserId: ' usr_o1 ' }
            ],
            ['type changed', baseRow, { ...baseRow, type: 'Status' }],
            [
                'created_at changed',
                baseRow,
                { ...baseRow, created_at: '2025-06-07T08:00:11.000Z' }
            ],
            ['userId changed', baseRow, { ...baseRow, userId: 'usr_b' }],
            ['location changed', baseRow, { ...baseRow, location: 'wrld_b' }],
            ['rowId changed', rowWithId, { ...rowWithId, rowId: 8 }],
            ['sourceRank changed', rowWithId, { ...rowWithId, sourceRank: 3 }],
            [
                'rowId branch dropped',
                rowWithId,
                { ...rowWithId, rowId: null, sourceRank: null }
            ],
            [
                'rowId branch added',
                baseRow,
                { ...baseRow, rowId: 7, sourceRank: 2 }
            ],
            [
                'rowId null vs undefined',
                { ...rowWithId, rowId: null },
                { ...rowWithId, rowId: undefined }
            ],
            [
                'non-key field changed',
                baseRow,
                { ...baseRow, displayName: 'Maple' }
            ]
        ];

        for (const [label, previousRow, nextRow] of pairs) {
            const previousRows = [head, previousRow, tail];
            const nextRows = [head, nextRow, tail];
            const expected = naiveRowKeys(nextRows);
            expect(
                resolveFeedRowKeys(
                    nextRows,
                    previousRows,
                    naiveRowKeys(previousRows)
                ),
                label
            ).toEqual(expected);
        }
    });

    it('stays identical to a full recompute across randomized frame sequences', () => {
        const random = createRng(987654321);
        let index = 0;
        const nextIndex = () => {
            index += 1;
            return index;
        };
        let rows = createRows(20, random, nextIndex());
        let keys = naiveRowKeys(rows);

        for (let step = 0; step < 200; step += 1) {
            const nextRows = applyRandomMutation(rows, random, nextIndex);
            const nextKeys = resolveFeedRowKeys(nextRows, rows, keys);
            expect(nextKeys).toEqual(naiveRowKeys(nextRows));
            rows = nextRows;
            keys = nextKeys;
        }
    });

    it('only builds keys for the rows that actually changed', () => {
        const random = createRng(42);
        const previousRows = createRows(50, random, 0);
        const previousKeys = naiveRowKeys(previousRows);
        rowIdSpy.mockClear();

        const prepended = [...createRows(2, random, 100), ...previousRows];
        const expectedPrepended = naiveRowKeys(prepended);
        rowIdSpy.mockClear();
        const prependedKeys = resolveFeedRowKeys(
            prepended,
            previousRows,
            previousKeys
        );

        expect(rowIdSpy).toHaveBeenCalledTimes(2);
        expect(prependedKeys).toEqual(expectedPrepended);
        expect(prependedKeys.slice(2)).toEqual(previousKeys);

        const cloned = prepended.map((row) => ({ ...row }));
        const expectedCloned = naiveRowKeys(cloned);
        rowIdSpy.mockClear();
        expect(resolveFeedRowKeys(cloned, prepended, prependedKeys)).toEqual(
            expectedCloned
        );
        expect(rowIdSpy).not.toHaveBeenCalled();
    });

    it('falls back to a full recompute when previous keys are misaligned', () => {
        const random = createRng(7);
        const rows = createRows(4, random, 0);
        const expected = naiveRowKeys(rows);
        rowIdSpy.mockClear();

        expect(resolveFeedRowKeys(rows, rows, [])).toEqual(expected);
        expect(rowIdSpy).toHaveBeenCalledTimes(4);
    });
});

describe('useFeedNewTopRowKeys', () => {
    function arrivedKeysFor(previousRows: FeedRow[], nextRows: FeedRow[]) {
        const previousKeys = naiveRowKeys(previousRows);
        const nextKeys = naiveRowKeys(nextRows);
        if (!previousKeys.length || !nextKeys.length) {
            return [];
        }
        const previousFirstIndex = nextKeys.indexOf(previousKeys[0]);
        if (previousFirstIndex <= 0) {
            return [];
        }
        return nextKeys.slice(0, Math.min(previousFirstIndex, 6));
    }

    it('marks only newly arrived top rows and clears them on reset', () => {
        const random = createRng(11);
        const first = createRows(5, random, 0);
        const view = renderHook(
            ({ rows, resetKey }: { rows: FeedRow[]; resetKey: string }) =>
                useFeedNewTopRowKeys(rows, resetKey),
            { initialProps: { rows: first, resetKey: 'scope-a' } }
        );

        expect([...view.result.current]).toEqual([]);

        const expected = new Set<string>();
        const second = [...createRows(2, random, 100), ...first];
        view.rerender({ rows: second, resetKey: 'scope-a' });
        for (const key of arrivedKeysFor(first, second)) {
            expected.add(key);
        }
        expect(sortedKeys(view.result.current)).toEqual(sortedKeys(expected));
        expect(expected.size).toBe(2);

        // 同一批行再渲染一次不产生新键。
        view.rerender({ rows: second, resetKey: 'scope-a' });
        expect(sortedKeys(view.result.current)).toEqual(sortedKeys(expected));

        const third = [...createRows(1, random, 200), ...second];
        view.rerender({ rows: third, resetKey: 'scope-a' });
        for (const key of arrivedKeysFor(second, third)) {
            expected.add(key);
        }
        expect(sortedKeys(view.result.current)).toEqual(sortedKeys(expected));

        view.rerender({ rows: third, resetKey: 'scope-b' });
        expect([...view.result.current]).toEqual([]);
    });

    it('caps the highlighted keys at six rows', () => {
        const random = createRng(13);
        const first = createRows(3, random, 0);
        const view = renderHook(
            ({ rows }: { rows: FeedRow[] }) =>
                useFeedNewTopRowKeys(rows, 'scope-a'),
            { initialProps: { rows: first } }
        );

        const second = [...createRows(9, random, 100), ...first];
        view.rerender({ rows: second });
        const arrived = arrivedKeysFor(first, second);
        expect(arrived).toHaveLength(6);
        expect(sortedKeys(view.result.current)).toEqual(sortedKeys(arrived));
    });
});
