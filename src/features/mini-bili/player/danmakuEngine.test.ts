import { describe, expect, it } from 'vitest';

import {
    DANMAKU_FIXED_DURATION,
    DANMAKU_KIND_BOTTOM,
    DANMAKU_KIND_SCROLL,
    DANMAKU_KIND_TOP,
    DANMAKU_LANE_GAP,
    DANMAKU_WHITE,
    buildDanmakuPlan,
    collectVisibleDanmaku,
    danmakuKind,
    danmakuOpacity,
    danmakuX,
    danmakuY,
    isDanmakuBlocked,
    normalizeDanmakuItems,
    resolveDanmakuMetrics,
    type DanmakuItem,
    type DanmakuPlan,
    type DanmakuSettings
} from './danmakuEngine';
import { DEFAULT_DANMAKU_SETTINGS } from './playerSettings';

const WIDTH = 1280;
const HEIGHT = 720;

/** 假字体：每个字符宽 = 字号（方块字），结果稳定可算。 */
const measureText = (text: string, fontPx: number) => text.length * fontPx;

function settings(overrides: Partial<DanmakuSettings> = {}): DanmakuSettings {
    return { ...DEFAULT_DANMAKU_SETTINGS, keywords: [], ...overrides };
}

function item(
    time: number,
    text: string,
    mode = 1,
    color = DANMAKU_WHITE
): DanmakuItem {
    return { time, mode, size: 25, color, text };
}

function build(
    items: readonly DanmakuItem[],
    overrides: Partial<DanmakuSettings> = {},
    width = WIDTH,
    height = HEIGHT
): DanmakuPlan {
    return buildDanmakuPlan({
        items,
        settings: settings(overrides),
        viewportWidth: width,
        viewportHeight: height,
        measureText
    });
}

/** 固定种子的伪随机，保证用例可复现。 */
function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

function visibleTexts(plan: DanmakuPlan, time: number): string[] {
    const out = new Int32Array(plan.count);
    const count = collectVisibleDanmaku(plan, time, out);
    return Array.from(out.subarray(0, count), (index) => plan.texts[index]);
}

describe('normalizeDanmakuItems', () => {
    it('reads the items array of the command result', () => {
        const items = normalizeDanmakuItems({
            count: 2,
            items: [
                {
                    time: 1.5,
                    mode: 1,
                    size: 25,
                    color: 16777215,
                    text: '  哈哈 '
                },
                { time: '2', mode: '5', size: '18', color: '255', text: '顶部' }
            ]
        });
        expect(items).toEqual([
            { time: 1.5, mode: 1, size: 25, color: 16777215, text: '哈哈' },
            { time: 2, mode: 5, size: 18, color: 255, text: '顶部' }
        ]);
    });

    it('accepts a bare array and fills defaults', () => {
        expect(normalizeDanmakuItems([{ time: 0, text: 'a' }])).toEqual([
            { time: 0, mode: 1, size: 25, color: DANMAKU_WHITE, text: 'a' }
        ]);
    });

    it('drops entries without usable time or text', () => {
        const items = normalizeDanmakuItems({
            items: [
                { time: 1, text: 'ok' },
                { time: Number.NaN, text: 'bad time' },
                { time: -1, text: 'negative' },
                { time: 2, text: '   ' },
                { time: 3 },
                { text: 'no time' },
                null,
                'string',
                42
            ]
        });
        expect(items.map((entry) => entry.text)).toEqual(['ok']);
    });

    it('returns an empty list for undecoded or missing payloads', () => {
        expect(
            normalizeDanmakuItems({ count: 0, items: [], raw: '<xml>' })
        ).toEqual([]);
        expect(normalizeDanmakuItems(null)).toEqual([]);
        expect(normalizeDanmakuItems({ items: 'nope' })).toEqual([]);
    });

    it('masks colors to 24 bits', () => {
        const [entry] = normalizeDanmakuItems([
            { time: 0, text: 'x', color: 0x1ffffffff }
        ]);
        expect(entry.color).toBe(0xffffff);
    });
});

describe('kind and filtering', () => {
    it('maps modes to kinds', () => {
        expect(danmakuKind(1)).toBe('scroll');
        expect(danmakuKind(4)).toBe('bottom');
        expect(danmakuKind(5)).toBe('top');
        // 逆向 / 高级 / 未知模式一律按滚动处理。
        expect(danmakuKind(6)).toBe('scroll');
        expect(danmakuKind(7)).toBe('scroll');
    });

    it('blocks by type', () => {
        const scroll = item(0, 'a', 1);
        const top = item(0, 'b', 5);
        const bottom = item(0, 'c', 4);
        expect(isDanmakuBlocked(scroll, settings({ blockScroll: true }))).toBe(
            true
        );
        expect(isDanmakuBlocked(top, settings({ blockScroll: true }))).toBe(
            false
        );
        expect(isDanmakuBlocked(top, settings({ blockTop: true }))).toBe(true);
        expect(isDanmakuBlocked(bottom, settings({ blockTop: true }))).toBe(
            false
        );
        expect(isDanmakuBlocked(bottom, settings({ blockBottom: true }))).toBe(
            true
        );
        expect(isDanmakuBlocked(scroll, settings())).toBe(false);
    });

    it('blocks colored comments only when the color filter is on', () => {
        const colored = item(0, 'a', 1, 0xff0000);
        const white = item(0, 'b', 1, DANMAKU_WHITE);
        expect(isDanmakuBlocked(colored, settings({ blockColor: true }))).toBe(
            true
        );
        expect(isDanmakuBlocked(white, settings({ blockColor: true }))).toBe(
            false
        );
        expect(isDanmakuBlocked(colored, settings())).toBe(false);
    });

    it('blocks by plain substring, ignoring case', () => {
        const entry = item(0, '前方高能 FanQie');
        expect(isDanmakuBlocked(entry, settings({ keywords: ['高能'] }))).toBe(
            true
        );
        expect(
            isDanmakuBlocked(entry, settings({ keywords: ['fanqie'] }))
        ).toBe(true);
        expect(
            isDanmakuBlocked(entry, settings({ keywords: ['前方.*高能'] }))
        ).toBe(false);
        expect(
            isDanmakuBlocked(entry, settings({ keywords: ['高', '能'] }))
        ).toBe(true);
        expect(isDanmakuBlocked(entry, settings({ keywords: [''] }))).toBe(
            false
        );
    });

    it('keeps blocked comments out of the plan', () => {
        const items = [
            item(0, '滚动'),
            item(1, '顶部', 5),
            item(2, '底部', 4),
            item(3, '彩色', 1, 0x00ff00),
            item(4, '关键词命中')
        ];
        const plan = build(items, {
            blockScroll: true,
            blockTop: true,
            blockBottom: true,
            blockColor: true,
            keywords: ['关键词']
        });
        expect(plan.count).toBe(0);
        expect(plan.candidateCount).toBe(0);
        expect(visibleTexts(plan, 1)).toEqual([]);
    });
});

describe('settings mapping', () => {
    it('maps opacity to alpha', () => {
        expect(danmakuOpacity(0)).toBe(0);
        expect(danmakuOpacity(50)).toBe(0.5);
        expect(danmakuOpacity(100)).toBe(1);
        expect(danmakuOpacity(140)).toBe(1);
        expect(danmakuOpacity(-5)).toBe(0);
        expect(danmakuOpacity(Number.NaN)).toBe(1);
    });

    it('orders font sizes and scales them with the video height', () => {
        const at = (fontSize: DanmakuSettings['fontSize'], height: number) =>
            resolveDanmakuMetrics(settings({ fontSize }), WIDTH, height).fontPx;
        expect(at('small', 1080)).toBeLessThan(at('standard', 1080));
        expect(at('standard', 1080)).toBeLessThan(at('large', 1080));
        expect(at('large', 1080)).toBeLessThan(at('xlarge', 1080));
        expect(at('standard', 1080)).toBe(25);
        expect(at('standard', 2160)).toBe(50);
        // 小播放器不按比例缩到看不清：字号有下限。
        expect(at('standard', 360)).toBe(15);
        expect(at('small', 360)).toBeLessThan(at('standard', 360));
    });

    it('orders speeds and scales velocity with the width', () => {
        const at = (speed: DanmakuSettings['speed'], width: number) =>
            resolveDanmakuMetrics(settings({ speed }), width, HEIGHT).velocity;
        expect(at('slow', WIDTH)).toBeLessThan(at('standard', WIDTH));
        expect(at('standard', WIDTH)).toBeLessThan(at('fast', WIDTH));
        expect(at('standard', WIDTH * 2)).toBeCloseTo(
            at('standard', WIDTH) * 2
        );
    });

    it('limits lanes by display area', () => {
        const at = (area: DanmakuSettings['area']) =>
            resolveDanmakuMetrics(settings({ area }), WIDTH, HEIGHT);
        const quarter = at('quarter');
        const half = at('half');
        const full = at('full');
        expect(quarter.laneCount).toBeLessThan(half.laneCount);
        expect(half.laneCount).toBeLessThan(full.laneCount);
        expect(full.laneCount).toBe(Math.floor(HEIGHT / full.lineHeight));
        expect(half.laneCount).toBe(Math.floor(HEIGHT / 2 / half.lineHeight));
    });

    it('falls back to defaults for unknown option values', () => {
        const metrics = resolveDanmakuMetrics(
            {
                ...DEFAULT_DANMAKU_SETTINGS,
                fontSize: 'huge',
                speed: 'warp',
                area: 'third',
                density: 'insane'
            } as unknown as DanmakuSettings,
            WIDTH,
            HEIGHT
        );
        const standard = resolveDanmakuMetrics(settings(), WIDTH, HEIGHT);
        expect(metrics).toEqual(standard);
    });

    it('orders density limits', () => {
        const at = (density: DanmakuSettings['density']) =>
            resolveDanmakuMetrics(settings({ density }), WIDTH, HEIGHT)
                .maxPerSecond;
        expect(at('least')).toBeLessThan(at('less'));
        expect(at('less')).toBeLessThan(at('normal'));
    });
});

describe('lane allocation', () => {
    it('spreads simultaneous comments over different lanes', () => {
        const items = Array.from({ length: 4 }, (_, index) =>
            item(1, `弹幕${index}`)
        );
        const plan = build(items, { area: 'full' });
        expect(plan.count).toBe(4);
        expect(new Set(Array.from(plan.lanes.subarray(0, 4)))).toEqual(
            new Set([0, 1, 2, 3])
        );
    });

    it('drops comments when every lane is busy', () => {
        const items = Array.from({ length: 50 }, (_, index) =>
            item(1, `弹幕${index}`)
        );
        const plan = build(items, { area: 'quarter' });
        expect(plan.candidateCount).toBe(50);
        expect(plan.count).toBe(plan.laneCount);
    });

    it('never lets a scrolling comment catch up with the previous one in its lane', () => {
        const random = seededRandom(7);
        const items = Array.from({ length: 600 }, () =>
            item(random() * 120, `弹幕${Math.floor(random() * 12)}`)
        );
        const plan = build(items, { area: 'full', density: 'normal' });
        expect(plan.count).toBeGreaterThan(100);

        const byLane = new Map<number, number[]>();
        for (let index = 0; index < plan.count; index++) {
            const lane = plan.lanes[index];
            const bucket = byLane.get(lane) ?? [];
            bucket.push(index);
            byLane.set(lane, bucket);
        }
        let checkedPairs = 0;
        for (const bucket of byLane.values()) {
            for (let position = 1; position < bucket.length; position++) {
                const previous = bucket[position - 1];
                const current = bucket[position];
                const start = plan.times[current];
                const end = Math.min(
                    plan.times[previous] + plan.durations[previous],
                    plan.times[current] + plan.durations[current]
                );
                for (let time = start; time <= end; time += 0.05) {
                    const previousRight =
                        danmakuX(plan, previous, time) + plan.widths[previous];
                    expect(
                        danmakuX(plan, current, time)
                    ).toBeGreaterThanOrEqual(
                        previousRight + DANMAKU_LANE_GAP - 1e-3
                    );
                }
                checkedPairs++;
            }
        }
        expect(checkedPairs).toBeGreaterThan(50);
    });

    it('keeps fixed comments in one lane from overlapping in time', () => {
        const items = [
            item(0, '顶1', 5),
            item(1, '顶2', 5),
            item(3.9, '顶3', 5),
            item(0, '底1', 4),
            item(2, '底2', 4)
        ];
        const plan = build(items, { area: 'full' });
        const tops = Array.from(plan.kinds.subarray(0, plan.count))
            .map((kind, index) => ({ kind, index }))
            .filter((entry) => entry.kind === DANMAKU_KIND_TOP);
        expect(tops).toHaveLength(3);
        // 第 3 条在 3.9 秒出现时，第 1 条（4 秒后消失）还没走，所以只能去别的轨道。
        const lanes = tops.map((entry) => plan.lanes[entry.index]);
        expect(new Set(lanes).size).toBe(3);
        for (let index = 0; index < plan.count; index++) {
            if (plan.kinds[index] !== DANMAKU_KIND_SCROLL) {
                expect(plan.durations[index]).toBe(DANMAKU_FIXED_DURATION);
            }
        }
    });

    it('gives top and bottom comments separate lane pools', () => {
        const plan = build([item(1, '顶', 5), item(1, '底', 4)], {
            area: 'full'
        });
        expect(plan.count).toBe(2);
        const top = plan.texts.indexOf('顶');
        const bottom = plan.texts.indexOf('底');
        expect(plan.lanes[top]).toBe(0);
        expect(plan.lanes[bottom]).toBe(0);
        expect(danmakuY(plan, top)).toBe(0);
        expect(danmakuY(plan, bottom)).toBe(HEIGHT - plan.lineHeight);
        expect(danmakuY(plan, bottom)).toBeGreaterThan(danmakuY(plan, top));
    });

    it('keeps a scroll comment from entering a lane while a fixed one is still there', () => {
        const plan = build([item(0, '顶', 5), item(2, '滚')], {
            area: 'quarter'
        });
        // ¼ 屏只有几条轨道；2 秒时顶部弹幕还在（停留 4 秒），滚动弹幕只能换轨道或被丢弃。
        const top = plan.texts.indexOf('顶');
        if (plan.count === 2) {
            const scroll = plan.texts.indexOf('滚');
            expect(plan.lanes[scroll]).not.toBe(plan.lanes[top]);
        } else {
            expect(plan.count).toBe(1);
        }
    });

    it('cycles through lanes, reusing the one that has been idle the longest', () => {
        const probe = build([item(0, '探')], { area: 'quarter' });
        const laneCount = probe.laneCount;
        const spaced = Array.from({ length: laneCount * 2 }, (_, index) =>
            item(index * 60, `弹幕${index}`)
        );
        const plan = build(spaced, { area: 'quarter' });
        expect(plan.count).toBe(laneCount * 2);
        expect(Array.from(plan.lanes.subarray(0, plan.count))).toEqual(
            Array.from(
                { length: laneCount * 2 },
                (_, index) => index % laneCount
            )
        );
    });

    it('sorts unsorted input by time', () => {
        const plan = build([item(5, 'c'), item(1, 'a'), item(3, 'b')]);
        expect(Array.from(plan.times.subarray(0, plan.count))).toEqual([
            1, 3, 5
        ]);
        expect(plan.texts).toEqual(['a', 'b', 'c']);
    });

    it('measures each distinct text only once', () => {
        let calls = 0;
        buildDanmakuPlan({
            items: Array.from({ length: 20 }, (_, index) =>
                item(index, index % 2 === 0 ? '重复' : '另一条')
            ),
            settings: settings(),
            viewportWidth: WIDTH,
            viewportHeight: HEIGHT,
            measureText: (text, fontPx) => {
                calls++;
                return measureText(text, fontPx);
            }
        });
        expect(calls).toBe(2);
    });
});

describe('positioning over time', () => {
    it('moves a scrolling comment linearly from the right edge to past the left edge', () => {
        const plan = build([item(10, '一二三四五')]);
        const width = plan.widths[0];
        expect(danmakuX(plan, 0, 10)).toBeCloseTo(WIDTH);
        const halfway = 10 + plan.durations[0] / 2;
        expect(danmakuX(plan, 0, halfway)).toBeCloseTo(WIDTH / 2 - width / 2);
        expect(danmakuX(plan, 0, 10 + plan.durations[0])).toBeCloseTo(-width);
        expect(plan.durations[0]).toBeCloseTo((WIDTH + width) / plan.velocity);
        // 暂停再继续：同一时刻的位置不变。
        expect(danmakuX(plan, 0, halfway)).toBe(danmakuX(plan, 0, halfway));
    });

    it('moves faster with the fast speed setting', () => {
        const slow = build([item(0, '一二三四五')], { speed: 'slow' });
        const fast = build([item(0, '一二三四五')], { speed: 'fast' });
        expect(fast.durations[0]).toBeLessThan(slow.durations[0]);
        expect(danmakuX(fast, 0, 1)).toBeLessThan(danmakuX(slow, 0, 1));
    });

    it('centers fixed comments and keeps them still', () => {
        const plan = build([item(2, '顶部', 5), item(2, '底部', 4)]);
        const top = plan.texts.indexOf('顶部');
        expect(danmakuX(plan, top, 2)).toBeCloseTo(
            (WIDTH - plan.widths[top]) / 2
        );
        expect(danmakuX(plan, top, 5)).toBe(danmakuX(plan, top, 2));
    });

    it('keeps every comment inside the display area', () => {
        const plan = build(
            Array.from({ length: 40 }, (_, index) => item(index * 0.3, '弹幕')),
            { area: 'half' }
        );
        for (let index = 0; index < plan.count; index++) {
            if (plan.kinds[index] === DANMAKU_KIND_BOTTOM) {
                continue;
            }
            expect(plan.lanes[index]).toBeLessThan(plan.laneCount);
            expect(danmakuY(plan, index) + plan.lineHeight).toBeLessThanOrEqual(
                HEIGHT / 2 + 1e-6
            );
        }
    });
});

describe('visibility and seeking', () => {
    const items = Array.from({ length: 400 }, (_, index) =>
        item(index * 0.37, `弹幕${index % 7}`, index % 5 === 0 ? 5 : 1)
    );
    const plan = build(items, { area: 'full' });

    function bruteForce(time: number): string[] {
        const expected: string[] = [];
        for (let index = 0; index < plan.count; index++) {
            if (
                time >= plan.times[index] &&
                time - plan.times[index] < plan.durations[index]
            ) {
                expected.push(plan.texts[index]);
            }
        }
        return expected;
    }

    it('shows exactly the comments whose time window covers the current time', () => {
        for (const time of [0, 0.5, 12.3, 60, 100, 147.9]) {
            expect(visibleTexts(plan, time)).toEqual(bruteForce(time));
        }
    });

    it('shows only overlapping comments after a seek, independent of the previous time', () => {
        // 先在片尾，再拖回片头，再拖到中段：每次都只画时间窗覆盖新位置的弹幕。
        const late = visibleTexts(plan, 140);
        const early = visibleTexts(plan, 3);
        const middle = visibleTexts(plan, 50);
        expect(early).toEqual(bruteForce(3));
        expect(middle).toEqual(bruteForce(50));
        expect(late).not.toEqual(early);
        for (const text of early) {
            const index = plan.texts.indexOf(text);
            expect(plan.times[index]).toBeLessThanOrEqual(3);
            expect(3 - plan.times[index]).toBeLessThan(plan.durations[index]);
        }
        // 同一时刻重复采样结果一致（没有隐藏的播放状态）。
        expect(visibleTexts(plan, 50)).toEqual(middle);
    });

    it('shows a comment from its spawn time until it has left the screen', () => {
        const single = build([item(5, '单独一条')]);
        const duration = single.durations[0];
        expect(visibleTexts(single, 4.99)).toEqual([]);
        expect(visibleTexts(single, 5)).toEqual(['单独一条']);
        expect(visibleTexts(single, 5 + duration - 0.01)).toEqual(['单独一条']);
        expect(visibleTexts(single, 5 + duration)).toEqual([]);
    });

    it('returns nothing for an empty plan or an invalid time', () => {
        const empty = build([]);
        expect(collectVisibleDanmaku(empty, 1, new Int32Array(8))).toBe(0);
        expect(collectVisibleDanmaku(plan, Number.NaN, new Int32Array(8))).toBe(
            0
        );
        expect(collectVisibleDanmaku(plan, 10, new Int32Array(0))).toBe(0);
    });

    it('caps the number of simultaneously drawn comments, oldest first', () => {
        const dense = build(
            Array.from({ length: 500 }, (_, index) =>
                item(index * 0.01, `弹幕${index}`)
            ),
            { area: 'full', density: 'normal' }
        );
        const all = visibleTexts(dense, 4);
        expect(all.length).toBeGreaterThan(100);
        const out = new Int32Array(10);
        const count = collectVisibleDanmaku(dense, 4, out);
        expect(count).toBe(10);
        expect(Array.from(out.subarray(0, count))).toEqual(
            Array.from({ length: 10 }, (_, index) => index)
        );
    });
});

describe('density limit', () => {
    const burst = Array.from({ length: 200 }, (_, index) =>
        item(index * 0.01, `弹幕${index}`)
    );

    function maxWithinOneSecond(plan: DanmakuPlan): number {
        let worst = 0;
        for (let index = 0; index < plan.count; index++) {
            let within = 0;
            for (let other = index; other < plan.count; other++) {
                if (plan.times[other] - plan.times[index] >= 1) {
                    break;
                }
                within++;
            }
            worst = Math.max(worst, within);
        }
        return worst;
    }

    it('limits how many comments may start within any one second', () => {
        const normal = resolveDanmakuMetrics(settings(), WIDTH, HEIGHT);
        for (const density of ['normal', 'less', 'least'] as const) {
            const plan = build(burst, { area: 'full', density });
            const limit = resolveDanmakuMetrics(
                settings({ density }),
                WIDTH,
                HEIGHT
            ).maxPerSecond;
            expect(maxWithinOneSecond(plan)).toBeLessThanOrEqual(limit);
        }
        expect(maxWithinOneSecond(build(burst, { area: 'full' }))).toBe(
            normal.maxPerSecond
        );
    });

    it('lets fewer comments through at lower densities', () => {
        const normal = build(burst, { area: 'full', density: 'normal' });
        const less = build(burst, { area: 'full', density: 'less' });
        const least = build(burst, { area: 'full', density: 'least' });
        expect(least.count).toBeLessThan(less.count);
        expect(less.count).toBeLessThan(normal.count);
        expect(normal.candidateCount).toBe(burst.length);
    });

    it('does not throttle comments that are spread out', () => {
        const spaced = Array.from({ length: 20 }, (_, index) =>
            item(index * 2, `弹幕${index}`)
        );
        expect(build(spaced, { density: 'least' }).count).toBe(20);
    });
});
