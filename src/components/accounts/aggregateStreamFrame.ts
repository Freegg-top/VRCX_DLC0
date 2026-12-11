/**
 * 聚合身份的「变动字符流」纯函数。
 *
 * 聚合态不展示真实 ID，用一串持续刷新的字符占位。刷新必须是**可控**的：
 * 一条高光带从左到右连续扫过整串（`.aggregate-stream-shimmer`），字符只在
 * **带心压过自己**的那一刻换字 —— 变化藏进高光里，读起来是「身份被遮蔽」的
 * 流动高光，而不是逐字硬切。
 *
 * 全部是 (seed, sweep, length) 的纯函数：首帧（sweep 0）与
 * `prefers-reduced-motion` 下的静止态完全确定，SSR / 快照测试可复现。
 */

/** 字符池：十六进制 —— 等宽、无歧义、读起来就是「被遮蔽的标识」。 */
export const AGGREGATE_STREAM_ALPHABET = '0123456789ABCDEF';

/** 高光带每前进一个字符位的时间（毫秒）：沿用原来的 120ms 节拍。 */
export const AGGREGATE_STREAM_INTERVAL_MS = 120;

/** 高光带宽（占整串宽度的比例）：12 个字符里约 4.8 个字符宽。 */
export const AGGREGATE_STREAM_BAND_RATIO = 0.4;

/**
 * 一个循环扫过的距离（占整串宽度的比例）= 串宽 + 带宽。
 *
 * 带尾出右缘的那一刻，带首正好进左缘 —— 循环的首尾状态逐像素一致，
 * 既没有「扫完停一下」的空档，也没有重置时的跳帧。
 */
export const AGGREGATE_STREAM_SWEEP_RATIO = 1 + AGGREGATE_STREAM_BAND_RATIO;

/** FNV-1a 32 位：把任意种子字符串折成稳定的无符号整数。 */
export function hashAggregateStreamSeed(value: string): number {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
}

/**
 * 一个完整循环的时长（毫秒）：高光带扫过「串宽 + 带宽」的距离。
 *
 * 组件把它写成 CSS 动画时长，JS 侧再用同一个时钟反推带心位置 ——
 * 字符与高光因此永远同相，不会各自漂移。
 */
export function aggregateStreamCycleMs(
    length: number,
    stepMs: number = AGGREGATE_STREAM_INTERVAL_MS
): number {
    const safeLength = Math.max(1, Math.trunc(length) || 1);
    const safeStep = Math.max(1, stepMs);
    return Math.round(safeLength * AGGREGATE_STREAM_SWEEP_RATIO * safeStep);
}

/**
 * 高光带中心已扫过的字符位数（不取模）。
 *
 * 每 `stepMs` 前进一个字符位；带心在整串上的位置是它对
 * `SWEEP_RATIO × length` 取模的结果（循环一圈 = 串宽 + 带宽）。
 */
export function aggregateStreamSweep(
    timeMs: number,
    stepMs: number = AGGREGATE_STREAM_INTERVAL_MS
): number {
    if (!Number.isFinite(timeMs) || timeMs <= 0) {
        return 0;
    }
    return timeMs / Math.max(1, stepMs);
}

export type AggregateStreamFrame = {
    /** 当前帧的字符。 */
    chars: string[];
};

/**
 * 高光带扫到 `sweep`（字符位）时的那一帧字符。
 *
 * 位置 i 只在带心压过它的中心（`i + 0.5`）时换字，每圈一次；
 * 「被压过几次」就是它的代数，字符内容由 (seed, 位置, 代数) 哈希决定 ——
 * 同一 seed 下任意时刻可复现，不同账号 / 不同面板互不串味。
 */
export function aggregateStreamFrame(
    seed: string,
    sweep: number,
    length: number
): AggregateStreamFrame {
    const chars: string[] = [];
    const safeLength = Math.max(0, Math.trunc(length) || 0);
    const safeSweep = Number.isFinite(sweep) && sweep > 0 ? sweep : 0;
    // 一圈扫过的字符距离（串宽 + 带宽）。
    const period = AGGREGATE_STREAM_SWEEP_RATIO * safeLength;
    for (let index = 0; index < safeLength; index += 1) {
        const center = index + 0.5;
        const passes =
            safeSweep >= center
                ? Math.floor((safeSweep - center) / period) + 1
                : 0;
        const hash = hashAggregateStreamSeed(`${seed}|${index}|${passes}`);
        chars.push(
            AGGREGATE_STREAM_ALPHABET[hash % AGGREGATE_STREAM_ALPHABET.length]
        );
    }
    return { chars };
}

/** 把字符切成等长分组（组间插分隔符，形状像一段被遮蔽的 ID）。 */
export function aggregateStreamGroups(
    chars: readonly string[],
    groupSize: number
): string[][] {
    const size = Math.max(1, Math.trunc(groupSize) || 1);
    const groups: string[][] = [];
    for (let index = 0; index < chars.length; index += size) {
        groups.push(chars.slice(index, index + size));
    }
    return groups;
}

/**
 * 由一组账号 ID 派生流种子。
 *
 * 种子只以哈希形式外泄（DOM 属性 / 调试用），真实 ID 不进 DOM ——
 * 聚合态的「不展示真实 ID」不能被 data 属性绕过去。
 */
export function aggregateStreamSeedFromIds(userIds: readonly string[]): string {
    return `agg-${hashAggregateStreamSeed(userIds.join('|')).toString(36)}`;
}
