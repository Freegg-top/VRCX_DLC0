// 弹幕引擎：纯逻辑，不碰 DOM、不依赖任何模块。
//
// 输入是 `commands.biliDanmaku(cid)` 返回的弹幕条目；输出分两步：
//   1. buildDanmakuPlan —— 按设置、视口尺寸给每条弹幕分配轨道（一次性）；
//   2. collectVisibleDanmaku / danmakuX / danmakuY —— 算出某一时刻该画哪些弹幕、画在哪。
//
// 位置只由视频时间决定，引擎不保存播放状态，所以暂停、继续、拖动进度都天然正确：
// 拖到哪一刻，就只画「出生时间 ≤ 此刻 < 出生时间 + 存活时长」的弹幕。
//
// 轨道分配本身在 `createDanmakuAllocator` 里：它按时间先后一条一条地排，自己记着每条轨道
// 最近一条弹幕的情况。直播弹幕是「来一条排一条」（见 `liveDanmaku`），用的是同一个分配器，
// 所以直播画面上的排布规则和点播完全一致，后到的弹幕也不会改动先到弹幕的轨道。

export const DANMAKU_FONT_SIZE_OPTIONS = [
    'small',
    'standard',
    'large',
    'xlarge'
] as const;
export const DANMAKU_SPEED_OPTIONS = ['slow', 'standard', 'fast'] as const;
export const DANMAKU_AREA_OPTIONS = ['quarter', 'half', 'full'] as const;
export const DANMAKU_DENSITY_OPTIONS = ['normal', 'less', 'least'] as const;

export type DanmakuFontSize = (typeof DANMAKU_FONT_SIZE_OPTIONS)[number];
export type DanmakuSpeed = (typeof DANMAKU_SPEED_OPTIONS)[number];
export type DanmakuArea = (typeof DANMAKU_AREA_OPTIONS)[number];
export type DanmakuDensity = (typeof DANMAKU_DENSITY_OPTIONS)[number];
export type DanmakuKind = 'scroll' | 'top' | 'bottom';

/** 程序侧 `bili__danmaku` 给出的单条弹幕。 */
export type DanmakuItem = {
    /** 出现时间（秒） */
    time: number;
    /** 1 滚动、4 底部、5 顶部；其余取值按滚动处理 */
    mode: number;
    /** B 站原始字号；网页播放器统一按设置里的字号画，这里只保留字段 */
    size: number;
    /** RGB 颜色（0xRRGGBB） */
    color: number;
    text: string;
};

export type DanmakuSettings = {
    enabled: boolean;
    /** 透明度 0–100 */
    opacity: number;
    fontSize: DanmakuFontSize;
    speed: DanmakuSpeed;
    area: DanmakuArea;
    density: DanmakuDensity;
    blockScroll: boolean;
    blockTop: boolean;
    blockBottom: boolean;
    blockColor: boolean;
    keywords: string[];
};

/** 轨道编号用的数字编码（放进 Uint8Array）。 */
export const DANMAKU_KIND_SCROLL = 0;
export const DANMAKU_KIND_TOP = 1;
export const DANMAKU_KIND_BOTTOM = 2;

/** 顶部 / 底部弹幕的停留时长（秒）。 */
export const DANMAKU_FIXED_DURATION = 4;
/** 同一条轨道上，前后两条滚动弹幕之间留的空隙（px）。 */
export const DANMAKU_LANE_GAP = 16;
/** 同屏最多绘制条数：再密也只画这么多，保证每帧开销有上限。 */
export const DANMAKU_MAX_VISIBLE = 200;
export const DANMAKU_WHITE = 0xffffff;

/** 1080p 下的字号（px）；实际字号按视频区域高度等比缩放，但不小于 MIN_FONT_SCALE。 */
const FONT_SIZE_PX: Record<DanmakuFontSize, number> = {
    small: 18,
    standard: 25,
    large: 36,
    xlarge: 45
};
const REFERENCE_HEIGHT = 1080;
const MIN_FONT_SCALE = 0.6;
const LINE_HEIGHT_RATIO = 1.25;
const AREA_RATIO: Record<DanmakuArea, number> = {
    quarter: 0.25,
    half: 0.5,
    full: 1
};
/** 滚动弹幕每秒移动的距离占视频区域宽度的比例。 */
const SPEED_RATIO: Record<DanmakuSpeed, number> = {
    slow: 0.1,
    standard: 0.14,
    fast: 0.2
};
/** 密度限制：任意 1 秒内最多放行多少条弹幕。 */
const MAX_PER_SECOND: Record<DanmakuDensity, number> = {
    normal: 30,
    less: 18,
    least: 10
};
const TIME_EPSILON = 1e-6;

export type DanmakuMetrics = {
    /** 字号（px） */
    fontPx: number;
    /** 轨道高度（px） */
    lineHeight: number;
    /** 可用轨道数（滚动 / 顶部 / 底部各自这么多） */
    laneCount: number;
    /** 滚动弹幕速度（px/s） */
    velocity: number;
    /** 显示区域高度（px） */
    areaHeight: number;
    /** 每秒最多放行条数 */
    maxPerSecond: number;
};

export type DanmakuPlan = {
    /** 排进计划的弹幕条数 */
    count: number;
    /** 参与排布的弹幕条数（过滤之后、分配轨道之前） */
    candidateCount: number;
    times: Float64Array;
    kinds: Uint8Array;
    lanes: Uint8Array;
    widths: Float32Array;
    durations: Float32Array;
    colors: Uint32Array;
    texts: string[];
    viewportWidth: number;
    viewportHeight: number;
    fontPx: number;
    lineHeight: number;
    laneCount: number;
    velocity: number;
    maxDuration: number;
};

export type DanmakuPlanOptions = {
    items: readonly DanmakuItem[];
    settings: DanmakuSettings;
    viewportWidth: number;
    viewportHeight: number;
    /** 量文字宽度（px）；由画布层提供，引擎自己不碰 DOM */
    measureText: (text: string, fontPx: number) => number;
};

function lookup<T extends string, V>(
    value: T,
    table: Record<T, V>,
    fallback: V
): V {
    return Object.hasOwn(table, value) ? table[value] : fallback;
}

function toNumber(value: unknown, fallback: number): number {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : fallback;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : fallback;
    }
    return fallback;
}

function readItemsArray(value: unknown): unknown[] {
    if (Array.isArray(value)) {
        return value;
    }
    if (typeof value === 'object' && value !== null) {
        const items = (value as { items?: unknown }).items;
        if (Array.isArray(items)) {
            return items;
        }
    }
    return [];
}

/** 把命令返回的原始 JSON 收敛成弹幕条目；缺字段、类型不对的条目直接丢掉。 */
export function normalizeDanmakuItems(value: unknown): DanmakuItem[] {
    const items: DanmakuItem[] = [];
    for (const entry of readItemsArray(value)) {
        if (typeof entry !== 'object' || entry === null) {
            continue;
        }
        const record = entry as Record<string, unknown>;
        const text = typeof record.text === 'string' ? record.text.trim() : '';
        const time = toNumber(record.time, Number.NaN);
        if (text === '' || !Number.isFinite(time) || time < 0) {
            continue;
        }
        items.push({
            time,
            mode: toNumber(record.mode, 1),
            size: toNumber(record.size, 25),
            color: toNumber(record.color, DANMAKU_WHITE) & 0xffffff,
            text
        });
    }
    return items;
}

export function danmakuKind(mode: number): DanmakuKind {
    if (mode === 4) {
        return 'bottom';
    }
    if (mode === 5) {
        return 'top';
    }
    return 'scroll';
}

function kindCode(kind: DanmakuKind): number {
    if (kind === 'top') {
        return DANMAKU_KIND_TOP;
    }
    if (kind === 'bottom') {
        return DANMAKU_KIND_BOTTOM;
    }
    return DANMAKU_KIND_SCROLL;
}

/** 透明度 0–100 → 画布 alpha 0–1。 */
export function danmakuOpacity(opacity: number): number {
    if (!Number.isFinite(opacity)) {
        return 1;
    }
    return Math.min(1, Math.max(0, opacity / 100));
}

/** 类型屏蔽、彩色屏蔽、关键词屏蔽（纯子串，不分大小写）。 */
export function isDanmakuBlocked(
    item: DanmakuItem,
    settings: DanmakuSettings
): boolean {
    const kind = danmakuKind(item.mode);
    if (kind === 'scroll' && settings.blockScroll) {
        return true;
    }
    if (kind === 'top' && settings.blockTop) {
        return true;
    }
    if (kind === 'bottom' && settings.blockBottom) {
        return true;
    }
    if (settings.blockColor && (item.color & 0xffffff) !== DANMAKU_WHITE) {
        return true;
    }
    const keywords = settings.keywords;
    if (keywords.length > 0) {
        const text = item.text.toLowerCase();
        for (let index = 0; index < keywords.length; index++) {
            const keyword = keywords[index].toLowerCase();
            if (keyword !== '' && text.includes(keyword)) {
                return true;
            }
        }
    }
    return false;
}

/** 把设置换算成实际排版参数（字号、轨道、速度、密度上限）。 */
export function resolveDanmakuMetrics(
    settings: DanmakuSettings,
    viewportWidth: number,
    viewportHeight: number
): DanmakuMetrics {
    const width = Math.max(1, viewportWidth);
    const height = Math.max(1, viewportHeight);
    const scale = Math.max(MIN_FONT_SCALE, height / REFERENCE_HEIGHT);
    const fontPx = Math.max(
        1,
        Math.round(
            lookup(settings.fontSize, FONT_SIZE_PX, FONT_SIZE_PX.standard) *
                scale
        )
    );
    const lineHeight = Math.max(1, Math.round(fontPx * LINE_HEIGHT_RATIO));
    const areaHeight =
        height * lookup(settings.area, AREA_RATIO, AREA_RATIO.half);
    return {
        fontPx,
        lineHeight,
        laneCount: Math.max(1, Math.floor(areaHeight / lineHeight)),
        velocity: Math.max(
            1,
            lookup(settings.speed, SPEED_RATIO, SPEED_RATIO.standard) * width
        ),
        areaHeight,
        maxPerSecond: lookup(
            settings.density,
            MAX_PER_SECOND,
            MAX_PER_SECOND.normal
        )
    };
}

function isSortedByTime(items: readonly DanmakuItem[]): boolean {
    for (let index = 1; index < items.length; index++) {
        if (items[index].time < items[index - 1].time) {
            return false;
        }
    }
    return true;
}

/** 第一个 >= value 的下标（范围 [0, hi)）。 */
function lowerBound(times: Float64Array, value: number, hi: number): number {
    let low = 0;
    let high = hi;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (times[middle] < value) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    return low;
}

export type DanmakuAllocatorOptions = {
    settings: DanmakuSettings;
    viewportWidth: number;
    viewportHeight: number;
    /** 量文字宽度（px）；由画布层提供，引擎自己不碰 DOM */
    measureText: (text: string, fontPx: number) => number;
};

/** 一条弹幕排好的结果。 */
export type DanmakuPlacement = {
    kind: DanmakuKind;
    /** 轨道编号（滚动 / 顶部从显示区域顶部往下数，底部从视频底部往上数） */
    lane: number;
    /** 文字宽度（px） */
    width: number;
    /** 存活时长（秒） */
    duration: number;
};

export type DanmakuAllocator = {
    /** 排版参数（字号、轨道、速度、密度上限） */
    readonly metrics: DanmakuMetrics;
    /**
     * 给一条弹幕分配轨道；被屏蔽、超出密度限制或没有空闲轨道时返回 null。
     * 调用顺序必须按时间先后：每条弹幕只看它之前那些弹幕留下的轨道占用情况。
     */
    place: (item: DanmakuItem) => DanmakuPlacement | null;
};

/** 密度窗口里已经滑出 1 秒的记录攒到这么多就清一次，免得长时间观看后一直涨。 */
const DENSITY_WINDOW_COMPACT = 64;
/** 文字宽度缓存的上限；直播看久了弹幕文字不重样，缓存满了就整个清掉重来。 */
const WIDTH_CACHE_MAX = 2000;

/**
 * 轨道分配器：过滤 → 密度限制 → 找轨道，自己记着每条轨道最近一条弹幕的情况。
 *
 * 规则：
 * - 同一条轨道里，后一条必须等前一条「让出位置」之后才能出现：
 *   滚动跟滚动要等前一条的尾巴完全进屏（间距 LANE_GAP），固定跟滚动要等前一条滑过中线。
 *   滚动弹幕同速，所以一旦满足就不会追尾。
 * - 轨道从最空的那条里挑（最早可用者），弹幕才会铺满显示区域而不是挤在顶上。
 */
export function createDanmakuAllocator(
    options: DanmakuAllocatorOptions
): DanmakuAllocator {
    const { settings, measureText } = options;
    const viewportWidth = Math.max(1, options.viewportWidth);
    const viewportHeight = Math.max(1, options.viewportHeight);
    const metrics = resolveDanmakuMetrics(
        settings,
        viewportWidth,
        viewportHeight
    );

    // 滚动 / 顶部共用一组轨道（从显示区域顶部往下排），底部弹幕单独一组（从视频底部往上排）。
    const topPool = createLanePool(metrics.laneCount);
    const bottomPool = createLanePool(metrics.laneCount);
    const widthCache = new Map<string, number>();
    // 密度限制看的是「最近 1 秒内放行了多少条」：只留窗口里的时间。
    const recentTimes: number[] = [];
    let windowStart = 0;

    const place = (item: DanmakuItem): DanmakuPlacement | null => {
        const time = item.time;
        if (
            item.text === '' ||
            !Number.isFinite(time) ||
            isDanmakuBlocked(item, settings)
        ) {
            return null;
        }
        while (
            windowStart < recentTimes.length &&
            recentTimes[windowStart] <= time - 1
        ) {
            windowStart++;
        }
        if (windowStart >= DENSITY_WINDOW_COMPACT) {
            recentTimes.splice(0, windowStart);
            windowStart = 0;
        }
        if (recentTimes.length - windowStart >= metrics.maxPerSecond) {
            return null;
        }

        let width = widthCache.get(item.text);
        if (width === undefined) {
            if (widthCache.size >= WIDTH_CACHE_MAX) {
                widthCache.clear();
            }
            width = Math.max(1, measureText(item.text, metrics.fontPx));
            widthCache.set(item.text, width);
        }

        const kind = danmakuKind(item.mode);
        const pool = kind === 'bottom' ? bottomPool : topPool;
        const lane = pickLane(kind, width, time, viewportWidth, metrics, pool);
        if (lane < 0) {
            return null;
        }
        pool.lastTime[lane] = time;
        pool.lastWidth[lane] = width;
        pool.lastKind[lane] = kindCode(kind);
        recentTimes.push(time);

        return {
            kind,
            lane,
            width,
            duration:
                kind === 'scroll'
                    ? (viewportWidth + width) / metrics.velocity
                    : DANMAKU_FIXED_DURATION
        };
    };

    return { metrics, place };
}

/**
 * 给每条弹幕分配轨道，排出整张时间轴计划。
 *
 * 先过滤（类型 / 彩色 / 关键词）并按时间排好序，再交给分配器逐条排轨道。
 */
export function buildDanmakuPlan(options: DanmakuPlanOptions): DanmakuPlan {
    const { items, settings } = options;
    const viewportWidth = Math.max(1, options.viewportWidth);
    const viewportHeight = Math.max(1, options.viewportHeight);
    const allocator = createDanmakuAllocator({
        settings,
        viewportWidth,
        viewportHeight,
        measureText: options.measureText
    });
    const metrics = allocator.metrics;

    const candidates: DanmakuItem[] = [];
    for (const item of items) {
        if (
            item.text !== '' &&
            Number.isFinite(item.time) &&
            !isDanmakuBlocked(item, settings)
        ) {
            candidates.push(item);
        }
    }
    if (!isSortedByTime(candidates)) {
        candidates.sort((left, right) => left.time - right.time);
    }

    const capacity = candidates.length;
    const times = new Float64Array(capacity);
    const kinds = new Uint8Array(capacity);
    const lanes = new Uint8Array(capacity);
    const widths = new Float32Array(capacity);
    const durations = new Float32Array(capacity);
    const colors = new Uint32Array(capacity);
    const texts: string[] = [];

    let count = 0;
    let maxDuration = 0;

    for (const item of candidates) {
        const placement = allocator.place(item);
        if (!placement) {
            continue;
        }
        times[count] = item.time;
        kinds[count] = kindCode(placement.kind);
        lanes[count] = placement.lane;
        widths[count] = placement.width;
        durations[count] = placement.duration;
        colors[count] = item.color & 0xffffff;
        texts.push(item.text);
        if (placement.duration > maxDuration) {
            maxDuration = placement.duration;
        }
        count++;
    }

    return {
        count,
        candidateCount: capacity,
        times: times.slice(0, count),
        kinds: kinds.slice(0, count),
        lanes: lanes.slice(0, count),
        widths: widths.slice(0, count),
        durations: durations.slice(0, count),
        colors: colors.slice(0, count),
        texts,
        viewportWidth,
        viewportHeight,
        fontPx: metrics.fontPx,
        lineHeight: metrics.lineHeight,
        laneCount: metrics.laneCount,
        velocity: metrics.velocity,
        maxDuration
    };
}

/** 一组轨道的占用情况：每条轨道最近一条弹幕的时间、宽度、类型。 */
type LanePool = {
    lastTime: Float64Array;
    lastWidth: Float32Array;
    lastKind: Uint8Array;
};

function createLanePool(laneCount: number): LanePool {
    return {
        lastTime: new Float64Array(laneCount).fill(Number.NEGATIVE_INFINITY),
        lastWidth: new Float32Array(laneCount),
        lastKind: new Uint8Array(laneCount)
    };
}

function pickLane(
    kind: DanmakuKind,
    width: number,
    time: number,
    viewportWidth: number,
    metrics: DanmakuMetrics,
    pool: LanePool
): number {
    const isScroll = kind === 'scroll';
    const { lastTime, lastWidth, lastKind } = pool;
    let best = -1;
    let bestAvailableAt = Number.POSITIVE_INFINITY;
    for (let lane = 0; lane < metrics.laneCount; lane++) {
        const previousKind = lastKind[lane];
        let availableAt: number;
        if (previousKind === DANMAKU_KIND_SCROLL) {
            const clearance = isScroll
                ? lastWidth[lane] + DANMAKU_LANE_GAP
                : lastWidth[lane] +
                  (viewportWidth - width) / 2 +
                  DANMAKU_LANE_GAP;
            availableAt = lastTime[lane] + clearance / metrics.velocity;
        } else {
            availableAt = lastTime[lane] + DANMAKU_FIXED_DURATION;
        }
        if (
            availableAt <= time + TIME_EPSILON &&
            availableAt < bestAvailableAt
        ) {
            best = lane;
            bestAvailableAt = availableAt;
        }
    }
    return best;
}

/**
 * 找出此刻该画的弹幕下标（按时间先后），写进 out，返回条数。
 *
 * 不分配内存：out 由调用方复用，长度即同屏上限。
 */
export function collectVisibleDanmaku(
    plan: DanmakuPlan,
    time: number,
    out: Int32Array
): number {
    const { count, times, durations } = plan;
    if (count === 0 || !Number.isFinite(time) || out.length === 0) {
        return 0;
    }
    const hi = lowerBound(times, time + TIME_EPSILON, count);
    const lo = lowerBound(times, time - plan.maxDuration, hi);
    let visible = 0;
    for (let index = lo; index < hi; index++) {
        if (time - times[index] < durations[index]) {
            if (visible >= out.length) {
                break;
            }
            out[visible++] = index;
        }
    }
    return visible;
}

/** 弹幕左边缘的 x 坐标（px，相对视频区域左上角）。 */
export function danmakuX(
    plan: DanmakuPlan,
    index: number,
    time: number
): number {
    if (plan.kinds[index] === DANMAKU_KIND_SCROLL) {
        return plan.viewportWidth - plan.velocity * (time - plan.times[index]);
    }
    return (plan.viewportWidth - plan.widths[index]) / 2;
}

/** 弹幕所在轨道顶部的 y 坐标（px，相对视频区域左上角）。 */
export function danmakuY(plan: DanmakuPlan, index: number): number {
    const lane = plan.lanes[index];
    if (plan.kinds[index] === DANMAKU_KIND_BOTTOM) {
        return plan.viewportHeight - (lane + 1) * plan.lineHeight;
    }
    return lane * plan.lineHeight;
}
