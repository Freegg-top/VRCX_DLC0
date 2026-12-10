import { describe, expect, it } from 'vitest';

import {
    AGGREGATE_STREAM_ALPHABET,
    AGGREGATE_STREAM_PERIOD,
    aggregateStreamFrame,
    aggregateStreamGroups,
    aggregateStreamSeedFromIds,
    hashAggregateStreamSeed
} from './aggregateStreamFrame';

describe('aggregateStreamFrame', () => {
    it('is a pure function of (seed, tick, length)', () => {
        const first = aggregateStreamFrame('agg-1', 7, 12);
        const second = aggregateStreamFrame('agg-1', 7, 12);
        expect(second).toEqual(first);
    });

    it('only ever emits characters from the alphabet', () => {
        const { chars } = aggregateStreamFrame('agg-1', 3, 24);
        for (const char of chars) {
            expect(AGGREGATE_STREAM_ALPHABET).toContain(char);
        }
    });

    it('refreshes only one period-th of the characters per tick', () => {
        const length = 12;
        for (let tick = 0; tick < 8; tick += 1) {
            const { fresh } = aggregateStreamFrame('agg-1', tick, length);
            expect(fresh.filter(Boolean)).toHaveLength(
                Math.ceil(length / AGGREGATE_STREAM_PERIOD)
            );
        }
    });

    it('keeps unrefreshed characters stable and moves the wave one step per tick', () => {
        const length = 12;
        let previous = aggregateStreamFrame('agg-1', 0, length);
        for (let tick = 1; tick <= 6; tick += 1) {
            const current = aggregateStreamFrame('agg-1', tick, length);
            const changed = current.chars.filter(
                (char, index) => char !== previous.chars[index]
            );
            // 未刷新的位置逐字不变：读起来是扫描波，不是整串重排。
            expect(changed.length).toBeLessThanOrEqual(
                Math.ceil(length / AGGREGATE_STREAM_PERIOD)
            );
            // 波峰按位置错开推进（相邻 tick 的刷新位置不重合）。
            expect(current.fresh).not.toEqual(previous.fresh);
            previous = current;
        }
    });

    it('gives different seeds different streams', () => {
        const a = aggregateStreamFrame('agg-a', 0, 12).chars.join('');
        const b = aggregateStreamFrame('agg-b', 0, 12).chars.join('');
        expect(a).not.toBe(b);
    });

    it('tolerates a zero or negative length', () => {
        expect(aggregateStreamFrame('agg-1', 0, 0).chars).toEqual([]);
        expect(aggregateStreamFrame('agg-1', 0, -3).chars).toEqual([]);
    });

    it('handles negative ticks (frozen first frame) without throwing', () => {
        expect(aggregateStreamFrame('agg-1', -5, 12).chars).toHaveLength(12);
    });
});

describe('aggregateStreamGroups', () => {
    it('splits characters into equal groups', () => {
        expect(aggregateStreamGroups(['A', 'B', 'C', 'D', 'E'], 2)).toEqual([
            ['A', 'B'],
            ['C', 'D'],
            ['E']
        ]);
    });

    it('clamps a non-positive size to one character per group', () => {
        // 组件层在「不分组」时传的是字符总数，这里只保证不会出现 0 长度分组。
        expect(aggregateStreamGroups(['A', 'B'], 0)).toEqual([['A'], ['B']]);
        expect(aggregateStreamGroups(['A', 'B'], 8)).toEqual([['A', 'B']]);
    });
});

describe('aggregateStreamSeedFromIds', () => {
    it('never leaks the raw ids', () => {
        const seed = aggregateStreamSeedFromIds([
            'usr_secret_a',
            'usr_secret_b'
        ]);
        expect(seed).not.toContain('usr_secret_a');
        expect(seed).not.toContain('usr_secret_b');
        expect(seed.startsWith('agg-')).toBe(true);
    });

    it('is stable per id set and differs across sets', () => {
        expect(aggregateStreamSeedFromIds(['a', 'b'])).toBe(
            aggregateStreamSeedFromIds(['a', 'b'])
        );
        expect(aggregateStreamSeedFromIds(['a', 'b'])).not.toBe(
            aggregateStreamSeedFromIds(['a', 'c'])
        );
    });

    it('hashes deterministically', () => {
        expect(hashAggregateStreamSeed('abc')).toBe(
            hashAggregateStreamSeed('abc')
        );
        expect(hashAggregateStreamSeed('abc')).not.toBe(
            hashAggregateStreamSeed('abd')
        );
    });
});
