import { describe, expect, it } from 'vitest';

import {
    AGGREGATE_STREAM_ALPHABET,
    AGGREGATE_STREAM_BAND_RATIO,
    AGGREGATE_STREAM_INTERVAL_MS,
    AGGREGATE_STREAM_SWEEP_RATIO,
    aggregateStreamCycleMs,
    aggregateStreamFrame,
    aggregateStreamGroups,
    aggregateStreamSeedFromIds,
    aggregateStreamSweep,
    hashAggregateStreamSeed
} from './aggregateStreamFrame';

const LENGTH = 12;
/** 一圈扫过的字符距离（串宽 + 带宽）。 */
const PERIOD = AGGREGATE_STREAM_SWEEP_RATIO * LENGTH;

/** 独立于实现重算「位置 i 在第 passes 代」的字符，避开 1/16 的碰撞概率。 */
function expectedChar(seed: string, index: number, passes: number): string {
    const hash = hashAggregateStreamSeed(`${seed}|${index}|${passes}`);
    return AGGREGATE_STREAM_ALPHABET[hash % AGGREGATE_STREAM_ALPHABET.length];
}

/** 带心扫到 sweep 时，位置 i 已经被压过几次。 */
function passesAt(sweep: number, index: number): number {
    const center = index + 0.5;
    return sweep >= center ? Math.floor((sweep - center) / PERIOD) + 1 : 0;
}

describe('aggregateStreamFrame', () => {
    it('is a pure function of (seed, sweep, length)', () => {
        const first = aggregateStreamFrame('agg-1', 7.25, LENGTH);
        const second = aggregateStreamFrame('agg-1', 7.25, LENGTH);
        expect(second).toEqual(first);
    });

    it('only ever emits characters from the alphabet', () => {
        const { chars } = aggregateStreamFrame('agg-1', 33.3, 24);
        for (const char of chars) {
            expect(AGGREGATE_STREAM_ALPHABET).toContain(char);
        }
    });

    it('holds the first frame until the band reaches the first character', () => {
        const first = aggregateStreamFrame('agg-1', 0, LENGTH);
        expect(aggregateStreamFrame('agg-1', 0.49, LENGTH)).toEqual(first);
        // 带心压过第 0 个字符的中心（0.5）那一刻才换字。
        expect(aggregateStreamFrame('agg-1', 0.5, LENGTH).chars[0]).toBe(
            expectedChar('agg-1', 0, 1)
        );
    });

    it('swaps a character only while the band is on top of it', () => {
        for (let index = 0; index < LENGTH; index += 1) {
            const center = index + 0.5;
            // 带心还没到：仍是上一代。
            expect(
                aggregateStreamFrame('agg-1', center - 0.001, LENGTH).chars[
                    index
                ]
            ).toBe(
                expectedChar('agg-1', index, passesAt(center - 0.001, index))
            );
            // 带心正好压上：换代。
            expect(
                aggregateStreamFrame('agg-1', center, LENGTH).chars[index]
            ).toBe(expectedChar('agg-1', index, passesAt(center, index)));
        }
    });

    it('never reshuffles: only the character just crossed can change', () => {
        let previous = aggregateStreamFrame('agg-1', 0, LENGTH);
        for (let step = 1; step <= LENGTH * 3; step += 1) {
            const current = aggregateStreamFrame('agg-1', step, LENGTH);
            const changed = current.chars
                .map((char, index) =>
                    char === previous.chars[index] ? -1 : index
                )
                .filter((index) => index >= 0);
            // 每前进一个字符位最多换一个字（哈希撞车时看起来没换）。
            expect(changed.length).toBeLessThanOrEqual(1);
            for (const index of changed) {
                // 换了字的，一定是带心刚刚压过的那个。
                expect(passesAt(step, index)).toBe(
                    passesAt(step - 1, index) + 1
                );
            }
            previous = current;
        }
    });

    it('refreshes every character exactly once per cycle', () => {
        const sweep = 3.2;
        for (let index = 0; index < LENGTH; index += 1) {
            const before = passesAt(sweep, index);
            const after = passesAt(sweep + PERIOD, index);
            expect(after).toBe(before + 1);
            expect(
                aggregateStreamFrame('agg-1', sweep + PERIOD, LENGTH).chars[
                    index
                ]
            ).toBe(expectedChar('agg-1', index, before + 1));
        }
    });

    it('gives different seeds different streams', () => {
        const a = aggregateStreamFrame('agg-a', 0, LENGTH).chars.join('');
        const b = aggregateStreamFrame('agg-b', 0, LENGTH).chars.join('');
        expect(a).not.toBe(b);
    });

    it('tolerates a zero or negative length', () => {
        expect(aggregateStreamFrame('agg-1', 0, 0).chars).toEqual([]);
        expect(aggregateStreamFrame('agg-1', 0, -3).chars).toEqual([]);
    });

    it('handles negative / non-finite sweeps (frozen first frame)', () => {
        const first = aggregateStreamFrame('agg-1', 0, LENGTH);
        expect(aggregateStreamFrame('agg-1', -5, LENGTH)).toEqual(first);
        expect(aggregateStreamFrame('agg-1', Number.NaN, LENGTH)).toEqual(
            first
        );
    });
});

describe('aggregateStreamSweep', () => {
    it('advances one character position per step', () => {
        expect(aggregateStreamSweep(0)).toBe(0);
        expect(aggregateStreamSweep(AGGREGATE_STREAM_INTERVAL_MS)).toBe(1);
        expect(aggregateStreamSweep(AGGREGATE_STREAM_INTERVAL_MS * 12)).toBe(
            12
        );
    });

    it('clamps negative / non-finite time to the first frame', () => {
        expect(aggregateStreamSweep(-500)).toBe(0);
        expect(aggregateStreamSweep(Number.NaN)).toBe(0);
    });

    it('scales with a custom step', () => {
        expect(aggregateStreamSweep(240, 60)).toBe(4);
    });
});

describe('aggregateStreamCycleMs', () => {
    it('covers the string plus the band width at one step per character', () => {
        expect(AGGREGATE_STREAM_SWEEP_RATIO).toBe(
            1 + AGGREGATE_STREAM_BAND_RATIO
        );
        // 12 个字符：1.4 × 12 × 120ms = 2016ms 一圈。
        expect(aggregateStreamCycleMs(12)).toBe(2016);
    });

    it('scales with length and step, and never degenerates', () => {
        expect(aggregateStreamCycleMs(8, 60)).toBe(Math.round(8 * 1.4 * 60));
        expect(aggregateStreamCycleMs(0)).toBe(
            Math.round(AGGREGATE_STREAM_SWEEP_RATIO * 120)
        );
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
