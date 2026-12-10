/**
 * 聚合身份的「变动字符流」纯函数。
 *
 * 聚合态不展示真实 ID，用一串持续刷新的字符占位。刷新必须是**可控**的：
 * 每 tick 只换 1/period 的字符（而不是整串重排），并且被刷新的字符按位置
 * 错开 —— 视觉上是一道从左往右扫的波，读起来仍是一串字符而不是乱码。
 *
 * 全部是 (seed, tick, length) 的纯函数：首帧（tick 0）与
 * `prefers-reduced-motion` 下的静止态完全确定，SSR / 快照测试可复现。
 */

/** 字符池：十六进制 —— 等宽、无歧义、读起来就是「被遮蔽的标识」。 */
export const AGGREGATE_STREAM_ALPHABET = '0123456789ABCDEF';

/** 每 tick 刷新 1/4 的字符：12 个字符里每次换 3 个。 */
export const AGGREGATE_STREAM_PERIOD = 4;

/** 默认换字间隔（毫秒）。落在 80–150ms 的可读区间中段。 */
export const AGGREGATE_STREAM_INTERVAL_MS = 120;

/** FNV-1a 32 位：把任意种子字符串折成稳定的无符号整数。 */
export function hashAggregateStreamSeed(value: string): number {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
}

function positiveModulo(value: number, modulus: number): number {
    return ((value % modulus) + modulus) % modulus;
}

export type AggregateStreamFrame = {
    /** 当前帧的字符。 */
    chars: string[];
    /** 该字符是否在本 tick 被刷新（用于提亮扫过的波峰）。 */
    fresh: boolean[];
};

/**
 * 某一 tick 的字符帧。
 *
 * 位置 i 每 `period` 个 tick 刷新一次，相邻位置错开一个 tick ——
 * 同一 tick 内被刷新的位置是 `i ≡ -tick (mod period)`，形成一道斜向推进的波。
 */
export function aggregateStreamFrame(
    seed: string,
    tick: number,
    length: number,
    period: number = AGGREGATE_STREAM_PERIOD
): AggregateStreamFrame {
    const chars: string[] = [];
    const fresh: boolean[] = [];
    const safePeriod = Math.max(1, Math.trunc(period) || 1);
    const safeLength = Math.max(0, Math.trunc(length) || 0);
    for (let index = 0; index < safeLength; index += 1) {
        const sinceRefresh = positiveModulo(
            tick + positiveModulo(index, safePeriod),
            safePeriod
        );
        const refreshedAt = tick - sinceRefresh;
        const hash = hashAggregateStreamSeed(`${seed}|${index}|${refreshedAt}`);
        chars.push(
            AGGREGATE_STREAM_ALPHABET[hash % AGGREGATE_STREAM_ALPHABET.length]
        );
        fresh.push(sinceRefresh === 0);
    }
    return { chars, fresh };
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
