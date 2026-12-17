import { describe, expect, it } from 'vitest';

import {
    buildDanmakuPlan,
    danmakuX,
    danmakuY,
    type DanmakuSettings
} from './danmakuEngine';
import {
    LIVE_DANMAKU_WINDOW_MAX,
    createLiveClock,
    createLiveDanmakuBuffer,
    liveDanmakuX,
    liveDanmakuY,
    type LiveDanmakuItem
} from './liveDanmaku';
import { DEFAULT_DANMAKU_SETTINGS } from './playerSettings';

const WIDTH = 1280;
const HEIGHT = 720;

/** 假字体：每个字符宽 = 字号（方块字），结果稳定可算。 */
const measureText = (text: string, fontPx: number) => text.length * fontPx;

function settings(overrides: Partial<DanmakuSettings> = {}): DanmakuSettings {
    return { ...DEFAULT_DANMAKU_SETTINGS, keywords: [], ...overrides };
}

let nextId = 1;

function liveItem(
    time: number,
    text: string,
    mode = 1,
    color = 0xffffff
): LiveDanmakuItem {
    return { id: nextId++, time, mode, size: 25, color, text };
}

function buffer(
    overrides: Partial<DanmakuSettings> = {},
    width = WIDTH,
    height = HEIGHT
) {
    return createLiveDanmakuBuffer({
        settings: settings(overrides),
        viewportWidth: width,
        viewportHeight: height,
        measureText
    });
}

function snapshot(entries: readonly { id: number }[]) {
    return entries.map((entry) => ({ ...entry }));
}

describe('createLiveDanmakuBuffer', () => {
    it('keeps the lanes of earlier comments when later ones arrive', () => {
        const random = (() => {
            let state = 99;
            return () => {
                state = (state * 1664525 + 1013904223) >>> 0;
                return state / 0x100000000;
            };
        })();
        const items = Array.from({ length: 120 }, (_, index) =>
            liveItem(
                index * 0.11,
                `弹幕${Math.floor(random() * 9)}`,
                index % 7 === 0 ? 5 : index % 11 === 0 ? 4 : 1
            )
        );

        // 一条一条地到：每到一条就记下当时窗口里的排布。
        const incremental = buffer({ area: 'full' });
        const steps: ReturnType<typeof snapshot>[] = [];
        for (const item of items) {
            incremental.append([item]);
            steps.push(snapshot(incremental.entries));
        }
        // 后到的弹幕不会改动先到弹幕的轨道、宽度与存活时长。
        for (let step = 1; step < steps.length; step++) {
            const before = steps[step - 1];
            const after = steps[step];
            expect(after.slice(0, before.length)).toEqual(before);
        }

        // 一次全到与一条一条到，排布完全一样。
        const atOnce = buffer({ area: 'full' });
        atOnce.append(items);
        expect(snapshot(atOnce.entries)).toEqual(
            steps[steps.length - 1].slice(0, atOnce.entries.length)
        );
        expect(atOnce.entries.length).toBeGreaterThan(30);
    });

    it('lays comments out exactly like the timeline plan for the same sequence', () => {
        const items = Array.from({ length: 80 }, (_, index) =>
            liveItem(
                index * 0.23,
                `弹幕${index % 5}`,
                index % 6 === 0 ? 5 : index % 9 === 0 ? 4 : 1,
                index % 4 === 0 ? 0xff0000 : 0xffffff
            )
        );
        const live = buffer({ area: 'full' });
        live.append(items);

        const plan = buildDanmakuPlan({
            items,
            settings: settings({ area: 'full' }),
            viewportWidth: WIDTH,
            viewportHeight: HEIGHT,
            measureText
        });

        expect(live.entries).toHaveLength(plan.count);
        for (let index = 0; index < plan.count; index++) {
            const entry = live.entries[index];
            expect(entry.item.text).toBe(plan.texts[index]);
            expect(entry.lane).toBe(plan.lanes[index]);
            expect(entry.width).toBe(plan.widths[index]);
            // 计划里的时长存在 Float32Array 里：只比到 float32 的精度。
            expect(entry.duration).toBeCloseTo(plan.durations[index], 5);
            for (const time of [
                entry.item.time,
                entry.item.time + entry.duration / 2
            ]) {
                expect(
                    liveDanmakuX(entry, WIDTH, live.metrics.velocity, time)
                ).toBeCloseTo(danmakuX(plan, index, time), 6);
                expect(
                    liveDanmakuY(entry, HEIGHT, live.metrics.lineHeight)
                ).toBe(danmakuY(plan, index));
            }
        }
    });

    it('ignores comments it has already seen and drops the blocked ones', () => {
        const first = liveItem(0, '第一条');
        const blocked = liveItem(0.1, '屏蔽词命中');
        const colored = liveItem(0.2, '彩色', 1, 0x00ff00);
        const live = buffer({ keywords: ['屏蔽词'], blockColor: true });

        live.append([first, blocked, colored]);
        live.append([first]);

        expect(live.entries.map((entry) => entry.id)).toEqual([first.id]);
    });

    it('drops comments that have left the screen and keeps the rest', () => {
        const items = Array.from({ length: 12 }, (_, index) =>
            liveItem(index * 0.5, `弹幕${index}`)
        );
        const live = buffer();
        live.append(items);
        const oldest = live.entries[0];

        // 还没走出画面：什么都不丢。
        expect(live.prune(oldest.item.time + oldest.duration - 0.01)).toEqual(
            []
        );
        expect(live.entries).toHaveLength(12);

        // 最旧的那条走完了：只丢它。
        const removed = live.prune(oldest.item.time + oldest.duration);
        expect(removed.map((entry) => entry.id)).toEqual([oldest.id]);
        expect(live.entries).toHaveLength(11);
        expect(live.entries[0].id).toBe(items[1].id);
    });

    it('keeps at most the newest 500 comments in the window', () => {
        // 两条之间隔得够开，密度限制不会拦；一次塞进 600 条。
        const items = Array.from({ length: 600 }, (_, index) =>
            liveItem(index * 2, `弹幕${index}`)
        );
        const live = buffer({ area: 'full' });
        live.append(items);

        expect(live.entries).toHaveLength(LIVE_DANMAKU_WINDOW_MAX);
        expect(live.entries[0].id).toBe(
            items[600 - LIVE_DANMAKU_WINDOW_MAX].id
        );
        expect(live.entries.at(-1)?.id).toBe(items[599].id);

        // 窗口里的弹幕都还没走出画面：裁剪不丢东西。
        expect(live.prune(items[600 - LIVE_DANMAKU_WINDOW_MAX].time)).toEqual(
            []
        );
        expect(live.entries).toHaveLength(LIVE_DANMAKU_WINDOW_MAX);
    });

    it('re-lays the window out with the new metrics after a settings change', () => {
        const items = Array.from({ length: 6 }, (_, index) =>
            liveItem(index * 0.2, `弹幕${index}`)
        );
        const small = buffer({ area: 'quarter' });
        small.append(items);

        const large = createLiveDanmakuBuffer({
            settings: settings({ area: 'full' }),
            viewportWidth: WIDTH,
            viewportHeight: HEIGHT,
            measureText,
            initial: small.entries
        });

        expect(large.entries.map((entry) => entry.id)).toEqual(
            small.entries.map((entry) => entry.id)
        );
        expect(large.metrics.laneCount).toBeGreaterThan(
            small.metrics.laneCount
        );
        // 旧窗口带过来的 id 不会被当成新弹幕再排一遍。
        large.append(items);
        expect(large.entries).toHaveLength(small.entries.length);
    });

    it('follows the density limit like the timeline plan', () => {
        const burst = Array.from({ length: 100 }, (_, index) =>
            liveItem(index * 0.01, `弹幕${index}`)
        );
        const live = buffer({ area: 'full', density: 'least' });
        live.append(burst);
        expect(live.entries.length).toBe(live.metrics.maxPerSecond);
    });
});

describe('createLiveClock', () => {
    it('counts seconds from the moment the page was entered', () => {
        const origin = performance.now();
        const clock = createLiveClock(origin);
        const elapsed = (performance.now() - origin) / 1000;
        expect(clock.now()).toBeGreaterThanOrEqual(elapsed);
        expect(clock.now()).toBeLessThan(elapsed + 1);
        // 原点可以指定：页面进入 3 秒之后建的时钟从 3 秒左右开始走。
        expect(createLiveClock(performance.now() - 3000).now()).toBeGreaterThan(
            3
        );
    });
});
