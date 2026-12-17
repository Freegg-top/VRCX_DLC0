// 直播弹幕的实时缓冲：按到达顺序一条一条地排轨道，只保留还没走出画面的那些。
//
// 和点播的时间轴计划（`buildDanmakuPlan`）的区别：
// - 点播是一次性排完所有弹幕；直播是来一条排一条。轨道分配器（`createDanmakuAllocator`）
//   记着每条轨道最近一条弹幕的情况，后到的弹幕不会改动先到弹幕的轨道，
//   所以已经在画面上的弹幕不会因为新弹幕而跳动或重排。
// - 已经走出画面的弹幕直接丢掉；窗口最多保留 500 条，超出的丢最旧的，长时间观看内存不涨。

import {
    createDanmakuAllocator,
    type DanmakuAllocatorOptions,
    type DanmakuItem,
    type DanmakuKind,
    type DanmakuMetrics
} from './danmakuEngine';

/** 直播弹幕条目：比点播多一个稳定 id（位图缓存与去重都按它来）。 */
export type LiveDanmakuItem = DanmakuItem & { id: number };

/** 排好轨道、还在窗口里的弹幕。 */
export type LiveDanmakuEntry = {
    id: number;
    item: LiveDanmakuItem;
    kind: DanmakuKind;
    /** 轨道编号 */
    lane: number;
    /** 文字宽度（px） */
    width: number;
    /** 存活时长（秒） */
    duration: number;
};

/** 窗口里最多保留多少条弹幕；超出后丢最旧的。 */
export const LIVE_DANMAKU_WINDOW_MAX = 500;

export type LiveDanmakuBufferOptions = DanmakuAllocatorOptions & {
    /** 排版参数变了之后带过来的旧窗口：按新参数重新排一遍。 */
    initial?: readonly LiveDanmakuEntry[];
};

export type LiveDanmakuBuffer = {
    /** 排版参数（字号、轨道、速度、密度上限） */
    readonly metrics: DanmakuMetrics;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
    /** 窗口里的弹幕，按到达先后。 */
    readonly entries: readonly LiveDanmakuEntry[];
    /** 追加新弹幕（按到达顺序）；id 不大于已见过的会被忽略。 */
    append: (items: readonly LiveDanmakuItem[]) => void;
    /** 丢掉已经走出画面的弹幕，返回被丢掉的那些（没有就返回空列表）。 */
    prune: (now: number) => readonly LiveDanmakuEntry[];
};

const NO_ENTRIES: readonly LiveDanmakuEntry[] = Object.freeze([]);

export function createLiveDanmakuBuffer(
    options: LiveDanmakuBufferOptions
): LiveDanmakuBuffer {
    const allocator = createDanmakuAllocator(options);
    const viewportWidth = Math.max(1, options.viewportWidth);
    const viewportHeight = Math.max(1, options.viewportHeight);
    let entries: LiveDanmakuEntry[] = [];
    let lastId = Number.NEGATIVE_INFINITY;

    const place = (item: LiveDanmakuItem) => {
        if (item.id <= lastId) {
            return;
        }
        lastId = item.id;
        const placement = allocator.place(item);
        if (!placement) {
            return;
        }
        entries.push({ id: item.id, item, ...placement });
    };

    /** 超出上限时丢最旧的。 */
    const trim = () => {
        if (entries.length > LIVE_DANMAKU_WINDOW_MAX) {
            entries.splice(0, entries.length - LIVE_DANMAKU_WINDOW_MAX);
        }
    };

    for (const entry of options.initial ?? NO_ENTRIES) {
        if (entry.id > lastId) {
            lastId = entry.id;
        }
        const placement = allocator.place(entry.item);
        if (placement) {
            entries.push({ id: entry.id, item: entry.item, ...placement });
        }
    }
    trim();

    return {
        metrics: allocator.metrics,
        viewportWidth,
        viewportHeight,
        get entries() {
            return entries;
        },
        append(items) {
            for (const item of items) {
                place(item);
            }
            trim();
        },
        prune(now) {
            let expired = 0;
            for (const entry of entries) {
                if (now - entry.item.time >= entry.duration) {
                    expired++;
                }
            }
            if (expired === 0 && entries.length <= LIVE_DANMAKU_WINDOW_MAX) {
                return NO_ENTRIES;
            }
            const removed: LiveDanmakuEntry[] = [];
            const kept: LiveDanmakuEntry[] = [];
            for (const entry of entries) {
                const gone = now - entry.item.time >= entry.duration;
                (gone ? removed : kept).push(entry);
            }
            if (kept.length > LIVE_DANMAKU_WINDOW_MAX) {
                removed.push(
                    ...kept.splice(0, kept.length - LIVE_DANMAKU_WINDOW_MAX)
                );
            }
            entries = kept;
            return removed;
        }
    };
}

/** 弹幕左边缘的 x 坐标（px，相对视频区域左上角）；规则与引擎的 `danmakuX` 相同。 */
export function liveDanmakuX(
    entry: LiveDanmakuEntry,
    viewportWidth: number,
    velocity: number,
    now: number
): number {
    if (entry.kind === 'scroll') {
        return viewportWidth - velocity * (now - entry.item.time);
    }
    return (viewportWidth - entry.width) / 2;
}

/** 弹幕所在轨道顶部的 y 坐标（px，相对视频区域左上角）；规则与引擎的 `danmakuY` 相同。 */
export function liveDanmakuY(
    entry: LiveDanmakuEntry,
    viewportHeight: number,
    lineHeight: number
): number {
    if (entry.kind === 'bottom') {
        return viewportHeight - (entry.lane + 1) * lineHeight;
    }
    return entry.lane * lineHeight;
}

/** 直播时钟：以进入页面那一刻为 0 的秒数。弹幕条目的 `time` 与画布读的「现在」是同一套。 */
export type LiveClock = {
    now: () => number;
};

export function createLiveClock(origin: number = performance.now()): LiveClock {
    return { now: () => (performance.now() - origin) / 1000 };
}
