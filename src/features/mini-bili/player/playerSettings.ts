// 播放器偏好（音量、弹幕设置）的持久化。
//
// 键名沿用本应用的 localStorage 约定（VRCX_0_ 前缀），读写走 `@/lib/browserStorage`。

import {
    readStoredJson,
    readStoredText,
    writeStoredText
} from '@/lib/browserStorage';

import {
    DANMAKU_AREA_OPTIONS,
    DANMAKU_DENSITY_OPTIONS,
    DANMAKU_FONT_SIZE_OPTIONS,
    DANMAKU_SPEED_OPTIONS,
    type DanmakuArea,
    type DanmakuDensity,
    type DanmakuFontSize,
    type DanmakuSettings,
    type DanmakuSpeed
} from './danmakuEngine';

export const PLAYER_STORAGE_KEYS = {
    danmaku: 'VRCX_0_MiniBiliPlayerDanmaku',
    muted: 'VRCX_0_MiniBiliPlayerMuted',
    volume: 'VRCX_0_MiniBiliPlayerVolume'
} as const;

// 默认音量 50%（用户 2026-12-20 定：B站视频和网易云的默认音量都是 50%）。
export const DEFAULT_PLAYER_VOLUME = 50;
export const MAX_DANMAKU_KEYWORDS = 200;

export const DEFAULT_DANMAKU_SETTINGS: DanmakuSettings = {
    enabled: true,
    opacity: 100,
    fontSize: 'standard',
    speed: 'standard',
    area: 'half',
    density: 'normal',
    blockScroll: false,
    blockTop: false,
    blockBottom: false,
    blockColor: false,
    keywords: []
};

function readText(key: string): string | null {
    try {
        return readStoredText(key);
    } catch {
        return null;
    }
}

function readJson(key: string): unknown {
    try {
        return readStoredJson(key);
    } catch {
        return null;
    }
}

function writeText(key: string, value: string): void {
    try {
        writeStoredText(key, value);
    } catch {
        // 存不了就算了：偏好设置不值得打断播放。
    }
}

function oneOf<T extends string>(
    value: unknown,
    options: readonly T[],
    fallback: T
): T {
    return typeof value === 'string' &&
        (options as readonly string[]).includes(value)
        ? (value as T)
        : fallback;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

function clampPercent(value: unknown, fallback: number): number {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : Number.NaN;
    if (!Number.isFinite(parsed)) {
        return fallback;
    }
    return Math.min(100, Math.max(0, Math.round(parsed)));
}

/** 关键词：去掉首尾空白、丢掉空的、忽略大小写去重，并限制总条数。 */
export function normalizeDanmakuKeywords(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const keywords: string[] = [];
    const seen = new Set<string>();
    for (const entry of value) {
        if (typeof entry !== 'string') {
            continue;
        }
        const keyword = entry.trim();
        const key = keyword.toLowerCase();
        if (keyword === '' || seen.has(key)) {
            continue;
        }
        seen.add(key);
        keywords.push(keyword);
        if (keywords.length >= MAX_DANMAKU_KEYWORDS) {
            break;
        }
    }
    return keywords;
}

/** 把任意来源（localStorage、手写对象）的设置收敛成合法值。 */
export function normalizeDanmakuSettings(value: unknown): DanmakuSettings {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { ...DEFAULT_DANMAKU_SETTINGS, keywords: [] };
    }
    const record = value as Record<string, unknown>;
    const defaults = DEFAULT_DANMAKU_SETTINGS;
    return {
        enabled: booleanOr(record.enabled, defaults.enabled),
        opacity: clampPercent(record.opacity, defaults.opacity),
        fontSize: oneOf<DanmakuFontSize>(
            record.fontSize,
            DANMAKU_FONT_SIZE_OPTIONS,
            defaults.fontSize
        ),
        speed: oneOf<DanmakuSpeed>(
            record.speed,
            DANMAKU_SPEED_OPTIONS,
            defaults.speed
        ),
        area: oneOf<DanmakuArea>(
            record.area,
            DANMAKU_AREA_OPTIONS,
            defaults.area
        ),
        density: oneOf<DanmakuDensity>(
            record.density,
            DANMAKU_DENSITY_OPTIONS,
            defaults.density
        ),
        blockScroll: booleanOr(record.blockScroll, defaults.blockScroll),
        blockTop: booleanOr(record.blockTop, defaults.blockTop),
        blockBottom: booleanOr(record.blockBottom, defaults.blockBottom),
        blockColor: booleanOr(record.blockColor, defaults.blockColor),
        keywords: normalizeDanmakuKeywords(record.keywords)
    };
}

export function readDanmakuSettings(): DanmakuSettings {
    return normalizeDanmakuSettings(readJson(PLAYER_STORAGE_KEYS.danmaku));
}

export function writeDanmakuSettings(settings: DanmakuSettings): void {
    writeText(PLAYER_STORAGE_KEYS.danmaku, JSON.stringify(settings));
}

/** 音量 0–100 的整数；非法值回落到 fallback。 */
export function clampPlayerVolume(
    value: unknown,
    fallback = DEFAULT_PLAYER_VOLUME
): number {
    return clampPercent(value, fallback);
}

export function readPlayerVolume(): number {
    const stored = readText(PLAYER_STORAGE_KEYS.volume);
    return stored === null ? DEFAULT_PLAYER_VOLUME : clampPlayerVolume(stored);
}

export function writePlayerVolume(volume: number): void {
    writeText(PLAYER_STORAGE_KEYS.volume, String(clampPlayerVolume(volume)));
}

export function readPlayerMuted(): boolean {
    return readText(PLAYER_STORAGE_KEYS.muted) === 'true';
}

export function writePlayerMuted(muted: boolean): void {
    writeText(PLAYER_STORAGE_KEYS.muted, muted ? 'true' : 'false');
}
