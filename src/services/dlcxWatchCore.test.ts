// DLCX SSE 核心纯函数单测 (移植自旧版 dlcxWatchCore 行为):
// 解析 (粘包/半行/换行/注释/多行 data)、命中分类、id 去重、
// toast 去重 TTL、同房窗口聚合。

import { describe, expect, test, vi } from 'vitest';

import {
    BeaconIdDeduper,
    BeaconWindowAggregator,
    PresenceToastDeduper,
    SSE_DATA_EVENTS,
    classifyBeacon,
    parseSseChunk
} from './dlcxWatchCore';

describe('parseSseChunk', () => {
    test('parses a single closed event and returns an empty rest', () => {
        const { events, rest } = parseSseChunk(
            'event: beacon\ndata: {"id":"1"}\n\n'
        );

        expect(events).toEqual([{ event: 'beacon', data: '{"id":"1"}' }]);
        expect(rest).toBe('');
    });

    test('parses several events glued into one chunk', () => {
        const { events, rest } = parseSseChunk(
            'data: a\n\ndata: b\n\nevent: beacon\ndata: c\n\n'
        );

        expect(events).toEqual([
            { event: 'message', data: 'a' },
            { event: 'message', data: 'b' },
            { event: 'beacon', data: 'c' }
        ]);
        expect(rest).toBe('');
    });

    test('keeps a half event in rest and completes it on the next chunk', () => {
        const first = parseSseChunk('event: beacon\ndata: {"id"');
        expect(first.events).toEqual([]);
        expect(first.rest).toBe('event: beacon\ndata: {"id"');

        const second = parseSseChunk(first.rest + ':"1"}\n\n');
        expect(second.events).toEqual([
            { event: 'beacon', data: '{"id":"1"}' }
        ]);
        expect(second.rest).toBe('');
    });

    test('keeps a trailing blank-line-less block in rest', () => {
        const { events, rest } = parseSseChunk('data: a\n\ndata: b\n');

        expect(events).toEqual([{ event: 'message', data: 'a' }]);
        expect(rest).toBe('data: b\n');
    });

    test('normalizes CRLF and lone CR line endings', () => {
        const { events, rest } = parseSseChunk(
            'event: beacon\r\ndata: one\r\n\r\ndata: two\rdata: three\r\n\r\n'
        );

        expect(events).toEqual([
            { event: 'beacon', data: 'one' },
            { event: 'message', data: 'two\nthree' }
        ]);
        expect(rest).toBe('');
    });

    test('treats a double CR as an event separator', () => {
        const { events } = parseSseChunk('data: a\r\rdata: b\r\r');

        expect(events).toEqual([
            { event: 'message', data: 'a' },
            { event: 'message', data: 'b' }
        ]);
    });

    test('drops keepalive comments and blocks without a data field', () => {
        const { events, rest } = parseSseChunk(
            ': keepalive\n\n: ping\n: pong\n\nevent: beacon\n\ndata: ok\n\n'
        );

        expect(events).toEqual([{ event: 'message', data: 'ok' }]);
        expect(rest).toBe('');
    });

    test('joins multi-line data with newlines and strips one leading space', () => {
        const { events } = parseSseChunk(
            'event: beacon\ndata:  {"a":1}\ndata:{"b":2}\ndata\n\n'
        );

        expect(events).toEqual([
            { event: 'beacon', data: ' {"a":1}\n{"b":2}\n' }
        ]);
    });

    test('treats a bare data line as an empty data line', () => {
        const { events } = parseSseChunk('data\n\n');

        expect(events).toEqual([{ event: 'message', data: '' }]);
    });

    test('trims leading whitespace of the event name', () => {
        const { events } = parseSseChunk('event:   beacon\ndata: x\n\n');

        expect(events[0].event).toBe('beacon');
    });

    test('returns no events for empty, blank and non-string buffers', () => {
        expect(parseSseChunk('')).toEqual({ events: [], rest: '' });
        expect(parseSseChunk('\n\n')).toEqual({ events: [], rest: '' });
        expect(parseSseChunk(undefined as unknown as string)).toEqual({
            events: [],
            rest: ''
        });
    });
});

describe('classifyBeacon', () => {
    const watchSet = new Set(['usr_watch']);
    const blockSet = new Set(['usr_block']);

    test('returns null when the user is in neither list', () => {
        expect(
            classifyBeacon({
                userId: 'usr_other',
                watchSet,
                blockSet,
                enableWatchPush: true,
                enableBlockAlerts: true
            })
        ).toBeNull();
    });

    test('classifies watch, block and both', () => {
        const base = {
            watchSet,
            blockSet,
            enableWatchPush: true,
            enableBlockAlerts: true
        };

        expect(classifyBeacon({ ...base, userId: 'usr_watch' })).toBe('watch');
        expect(classifyBeacon({ ...base, userId: 'usr_block' })).toBe('block');
        expect(
            classifyBeacon({
                ...base,
                userId: 'usr_watch',
                blockSet: new Set(['usr_watch'])
            })
        ).toBe('both');
    });

    test('honours the feature switches', () => {
        expect(
            classifyBeacon({
                userId: 'usr_watch',
                watchSet,
                blockSet,
                enableWatchPush: false,
                enableBlockAlerts: true
            })
        ).toBeNull();
        expect(
            classifyBeacon({
                userId: 'usr_block',
                watchSet,
                blockSet,
                enableWatchPush: true,
                enableBlockAlerts: false
            })
        ).toBeNull();
        expect(
            classifyBeacon({
                userId: 'usr_watch',
                watchSet,
                blockSet: new Set(['usr_watch']),
                enableWatchPush: false,
                enableBlockAlerts: true
            })
        ).toBe('block');
    });
});

describe('BeaconIdDeduper', () => {
    test('passes a new id once and rejects the replay', () => {
        const deduper = new BeaconIdDeduper();

        expect(deduper.isNew('beacon-1')).toBe(true);
        expect(deduper.isNew('beacon-1')).toBe(false);
        expect(deduper.isNew('beacon-2')).toBe(true);
    });

    test('passes beacons without an id instead of dropping them', () => {
        const deduper = new BeaconIdDeduper();

        expect(deduper.isNew(undefined)).toBe(true);
        expect(deduper.isNew(null)).toBe(true);
        expect(deduper.isNew('')).toBe(true);
        expect(deduper.isNew(0)).toBe(true);
    });

    test('normalizes ids to strings', () => {
        const deduper = new BeaconIdDeduper();

        expect(deduper.isNew(42)).toBe(true);
        expect(deduper.isNew('42')).toBe(false);
    });

    test('evicts the oldest id beyond capacity', () => {
        const deduper = new BeaconIdDeduper(2);

        expect(deduper.isNew('a')).toBe(true);
        expect(deduper.isNew('b')).toBe(true);
        // 第三条超出容量, 淘汰最早的 a → 剩余 {b, c}
        expect(deduper.isNew('c')).toBe(true);
        expect(deduper.isNew('b')).toBe(false);
        expect(deduper.isNew('c')).toBe(false);

        // a 已被淘汰, 重新放行并淘汰最早的 b → 剩余 {c, a}
        expect(deduper.isNew('a')).toBe(true);
        expect(deduper.isNew('c')).toBe(false);
        expect(deduper.isNew('a')).toBe(false);
        expect(deduper.isNew('b')).toBe(true);
    });

    test('clear forgets every id', () => {
        const deduper = new BeaconIdDeduper();

        expect(deduper.isNew('a')).toBe(true);
        deduper.clear();
        expect(deduper.isNew('a')).toBe(true);
    });
});

describe('PresenceToastDeduper', () => {
    test('suppresses the same user and location inside the TTL', () => {
        const deduper = new PresenceToastDeduper(10 * 60 * 1000);

        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 0)).toBe(true);
        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 60_000)).toBe(false);
        expect(
            deduper.shouldNotify('usr_a', 'wrld_a:1', 10 * 60 * 1000 - 1)
        ).toBe(false);
        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 10 * 60 * 1000)).toBe(
            true
        );
    });

    test('keys on user and location independently', () => {
        const deduper = new PresenceToastDeduper(1000);

        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 0)).toBe(true);
        expect(deduper.shouldNotify('usr_a', 'wrld_a:2', 0)).toBe(true);
        expect(deduper.shouldNotify('usr_b', 'wrld_a:1', 0)).toBe(true);
        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 500)).toBe(false);
    });

    test('prunes expired entries while accepting a new one', () => {
        const deduper = new PresenceToastDeduper(1000);

        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 0)).toBe(true);
        expect(deduper.shouldNotify('usr_b', 'wrld_b:1', 0)).toBe(true);
        expect(deduper.shouldNotify('usr_c', 'wrld_c:1', 5000)).toBe(true);

        // usr_a / usr_b 已过期被清理, 重新放行; usr_c 仍在 TTL 内
        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 5000)).toBe(true);
        expect(deduper.shouldNotify('usr_c', 'wrld_c:1', 5001)).toBe(false);
    });

    test('clear forgets every entry', () => {
        const deduper = new PresenceToastDeduper(1000);

        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 0)).toBe(true);
        deduper.clear();
        expect(deduper.shouldNotify('usr_a', 'wrld_a:1', 0)).toBe(true);
    });
});

type TestBeacon = { id: string; location?: string };

function createAggregator(windowMs = 2500) {
    const flushed: Array<{ location: string; beacons: TestBeacon[] }> = [];
    const aggregator = new BeaconWindowAggregator<TestBeacon>({
        windowMs,
        onFlush: (location, beacons) => {
            flushed.push({ location, beacons });
        }
    });
    return { aggregator, flushed };
}

describe('BeaconWindowAggregator', () => {
    test('groups beacons by location and flushes after the window', () => {
        vi.useFakeTimers();
        try {
            const { aggregator, flushed } = createAggregator(2500);

            expect(aggregator.add({ id: '1', location: 'wrld_a:1' })).toBe(
                true
            );
            expect(aggregator.add({ id: '2', location: 'wrld_a:1' })).toBe(
                true
            );
            expect(aggregator.add({ id: '3', location: 'wrld_b:1' })).toBe(
                true
            );
            expect(flushed).toEqual([]);

            vi.advanceTimersByTime(2499);
            expect(flushed).toEqual([]);

            vi.advanceTimersByTime(1);
            expect(flushed).toEqual([
                {
                    location: 'wrld_a:1',
                    beacons: [
                        { id: '1', location: 'wrld_a:1' },
                        { id: '2', location: 'wrld_a:1' }
                    ]
                },
                {
                    location: 'wrld_b:1',
                    beacons: [{ id: '3', location: 'wrld_b:1' }]
                }
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    test('starts a fresh window for beacons arriving after a flush', () => {
        vi.useFakeTimers();
        try {
            const { aggregator, flushed } = createAggregator(1000);

            aggregator.add({ id: '1', location: 'wrld_a:1' });
            vi.advanceTimersByTime(1000);
            expect(flushed).toHaveLength(1);

            aggregator.add({ id: '2', location: 'wrld_a:1' });
            expect(flushed).toHaveLength(1);
            vi.advanceTimersByTime(1000);
            expect(flushed).toHaveLength(2);
            expect(flushed[1].beacons).toEqual([
                { id: '2', location: 'wrld_a:1' }
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    test('drops beacons without a location', () => {
        const { aggregator, flushed } = createAggregator();

        expect(aggregator.add({ id: '1' })).toBe(false);
        expect(aggregator.add({ id: '2', location: '' })).toBe(false);
        expect(aggregator.add({ id: '3', location: undefined })).toBe(false);
        expect(flushed).toEqual([]);
    });

    test('flush returns the group and cancels its pending timer', () => {
        vi.useFakeTimers();
        try {
            const { aggregator, flushed } = createAggregator(1000);

            aggregator.add({ id: '1', location: 'wrld_a:1' });
            const beacons = aggregator.flush('wrld_a:1');

            expect(beacons).toEqual([{ id: '1', location: 'wrld_a:1' }]);
            expect(flushed).toHaveLength(1);

            vi.advanceTimersByTime(5000);
            expect(flushed).toHaveLength(1);
            expect(aggregator.flush('wrld_a:1')).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });

    test('reset cancels every window and drops unconsumed beacons', () => {
        vi.useFakeTimers();
        try {
            const { aggregator, flushed } = createAggregator(1000);

            aggregator.add({ id: '1', location: 'wrld_a:1' });
            aggregator.add({ id: '2', location: 'wrld_b:1' });
            aggregator.reset();

            vi.advanceTimersByTime(5000);
            expect(flushed).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });

    test('uses the injected scheduler and canceller', () => {
        const scheduled: Array<{ fn: () => void; ms: number }> = [];
        const cancelled: unknown[] = [];
        const flushed: string[] = [];
        const aggregator = new BeaconWindowAggregator<TestBeacon>({
            windowMs: 2500,
            onFlush: (location) => {
                flushed.push(location);
            },
            schedule: (fn, ms) => {
                scheduled.push({ fn, ms });
                return `handle-${scheduled.length}`;
            },
            cancel: (handle) => {
                cancelled.push(handle);
            }
        });

        aggregator.add({ id: '1', location: 'wrld_a:1' });
        aggregator.add({ id: '2', location: 'wrld_a:1' });

        expect(scheduled).toHaveLength(1);
        expect(scheduled[0].ms).toBe(2500);

        scheduled[0].fn();
        expect(flushed).toEqual(['wrld_a:1']);
        expect(cancelled).toEqual(['handle-1']);
    });
});

describe('SSE_DATA_EVENTS', () => {
    test('accepts the beacon event and the default message event', () => {
        expect(SSE_DATA_EVENTS.has('beacon')).toBe(true);
        expect(SSE_DATA_EVENTS.has('message')).toBe(true);
        expect(SSE_DATA_EVENTS.has('keepalive')).toBe(false);
    });
});
