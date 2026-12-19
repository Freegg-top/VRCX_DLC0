// 播放核心的本地持久化：队列、当前歌曲与播放位置、播放模式、音量、静音、音质、最近播放。
//
// 键名前缀统一是 `VRCX_0_NeteasePlayer`；读写都走 `@/lib/browserStorage`，
// 解析全部是防御式的（存储被清掉、被改坏、存了旧版本的数据都不会让页面崩）。

import { readStoredJson, writeStoredText } from '@/lib/browserStorage';

import { toTrack, toTracks } from '../client/neteaseClient';
import {
    SONG_LEVELS,
    type NeteaseTrack,
    type SongLevel
} from '../client/types';
import type { NeteaseQueueItem, PlayMode } from './playerTypes';
import { toQueueItems } from './queueUid';

const KEY_PREFIX = 'VRCX_0_NeteasePlayer';

export const PLAYER_STORAGE_KEYS = {
    queue: `${KEY_PREFIX}Queue`,
    position: `${KEY_PREFIX}Position`,
    mode: `${KEY_PREFIX}Mode`,
    volume: `${KEY_PREFIX}Volume`,
    muted: `${KEY_PREFIX}Muted`,
    level: `${KEY_PREFIX}Level`,
    recent: `${KEY_PREFIX}Recent`
} as const;

// 默认音量 50%（用户 2026-12-20 定：B站视频和网易云的默认音量都是 50%）。
export const DEFAULT_PLAYER_VOLUME = 50;
export const DEFAULT_PLAYER_LEVEL: SongLevel = 'exhigh';
export const RECENT_LIMIT = 100;
/** 队列最多存这么多首，免得一个超长歌单把本地存储撑爆。 */
const QUEUE_LIMIT = 2000;

const PLAY_MODES: readonly PlayMode[] = ['loop', 'one', 'shuffle'];

export type PersistedPlayerState = {
    queue: NeteaseQueueItem[];
    index: number;
    positionMs: number;
    mode: PlayMode;
    volume: number;
    muted: boolean;
    level: SongLevel;
    recent: NeteaseTrack[];
};

function object(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function finite(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : fallback;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

/** 同一首歌只保留最新一条，并截到上限。 */
function dedupeRecent(tracks: NeteaseTrack[]): NeteaseTrack[] {
    const seen = new Set<number>();
    const result: NeteaseTrack[] = [];
    for (const track of tracks) {
        if (seen.has(track.id)) {
            continue;
        }
        seen.add(track.id);
        result.push(track);
        if (result.length >= RECENT_LIMIT) {
            break;
        }
    }
    return result;
}

function write(key: string, value: unknown): void {
    try {
        writeStoredText(key, JSON.stringify(value));
    } catch {
        // 存储不可用（隐私模式 / 配额满）：播放照常，只是下次启动恢复不了。
    }
}

/** 读一项存储；存储整体不可用时当没有。 */
function read(key: string): unknown {
    try {
        return readStoredJson(key);
    } catch {
        return null;
    }
}

/** 一条读回来、清洗之后还留着的记录：记着它在原始数组里的位置。 */
type KeptRecord = {
    track: NeteaseTrack;
    uid: string;
    originalIndex: number;
};

/**
 * 读回队列、补齐记录 id，并把保存时的下标换算成清洗 / 截断之后的下标。
 *
 * 记录 id 存在每条记录上（`uid`）；旧版本存下来的数据没有这个字段，这里补新的。
 * 清洗时会丢掉无效条目，截断时只留一段：保存的下标不能直接拿来用，
 * 否则「当前歌曲前面有无效条目」或「下标超过保留范围」时会选到别的歌。
 * 这里按「原始下标 → 新下标」换算；截断时保留的是包含当前记录的一段连续记录。
 */
function readQueue(
    record: Record<string, unknown> | null,
    savedIndex: number
): { queue: NeteaseQueueItem[]; index: number } {
    const raw = record?.tracks;
    if (!Array.isArray(raw)) {
        return { queue: [], index: -1 };
    }
    const kept: KeptRecord[] = [];
    raw.forEach((item, originalIndex) => {
        const track = toTrack(item);
        if (!track) {
            return;
        }
        const uid = object(item)?.uid;
        kept.push({
            track,
            uid: typeof uid === 'string' ? uid : '',
            originalIndex
        });
    });
    if (kept.length === 0) {
        return { queue: [], index: -1 };
    }

    // 当前记录清洗之后的位置；保存的下标越界、或者指向的就是无效条目时是 -1
    const currentPosition = kept.findIndex(
        (entry) => entry.originalIndex === savedIndex
    );
    // 超长队列只留 QUEUE_LIMIT 条：当前记录在的话，保留包含它的一段连续记录
    // （以它为中心；贴到两头时取靠边的那一段）
    let start = 0;
    if (kept.length > QUEUE_LIMIT) {
        start =
            currentPosition < 0
                ? 0
                : clamp(
                      currentPosition - Math.floor(QUEUE_LIMIT / 2),
                      0,
                      kept.length - QUEUE_LIMIT
                  );
    }
    const keptWindow = kept.slice(start, start + QUEUE_LIMIT);
    const queue = toQueueItems(
        keptWindow.map((entry) => entry.track),
        keptWindow.map((entry) => entry.uid)
    );

    if (currentPosition >= 0) {
        return { queue, index: currentPosition - start };
    }
    // 保存的下标指向一条被丢掉的记录、或者越界：退到「它原来的位置」上现在排着的记录
    const before = keptWindow.filter(
        (entry) => entry.originalIndex < savedIndex
    ).length;
    return {
        queue,
        index: savedIndex < 0 ? 0 : clamp(before, 0, queue.length - 1)
    };
}

/** 启动时读一次；任何一项读坏了都退回默认值。 */
export function readPersistedPlayerState(): PersistedPlayerState {
    const queueRecord = object(read(PLAYER_STORAGE_KEYS.queue));
    const savedIndex = Math.trunc(finite(queueRecord?.index, -1));
    const { queue, index } = readQueue(queueRecord, savedIndex);

    const savedMode = read(PLAYER_STORAGE_KEYS.mode) as PlayMode;
    const mode = PLAY_MODES.includes(savedMode) ? savedMode : 'loop';

    const savedLevel = read(PLAYER_STORAGE_KEYS.level) as SongLevel;
    const level = SONG_LEVELS.includes(savedLevel)
        ? savedLevel
        : DEFAULT_PLAYER_LEVEL;

    return {
        queue,
        index,
        positionMs: Math.max(0, finite(read(PLAYER_STORAGE_KEYS.position), 0)),
        mode,
        volume: clamp(
            Math.round(
                finite(read(PLAYER_STORAGE_KEYS.volume), DEFAULT_PLAYER_VOLUME)
            ),
            0,
            100
        ),
        muted: read(PLAYER_STORAGE_KEYS.muted) === true,
        level,
        recent: dedupeRecent(toTracks(read(PLAYER_STORAGE_KEYS.recent)))
    };
}

export function writePersistedQueue(
    queue: readonly NeteaseQueueItem[],
    index: number
): void {
    // 记录 id 跟着每条记录一起存：重启后队列面板里的拖拽排序还是同一批记录
    write(PLAYER_STORAGE_KEYS.queue, { tracks: queue, index });
}

export function writePersistedPosition(positionMs: number): void {
    write(PLAYER_STORAGE_KEYS.position, Math.max(0, Math.round(positionMs)));
}

export function writePersistedMode(mode: PlayMode): void {
    write(PLAYER_STORAGE_KEYS.mode, mode);
}

export function writePersistedVolume(volume: number): void {
    write(PLAYER_STORAGE_KEYS.volume, volume);
}

export function writePersistedMuted(muted: boolean): void {
    write(PLAYER_STORAGE_KEYS.muted, muted);
}

export function writePersistedLevel(level: SongLevel): void {
    write(PLAYER_STORAGE_KEYS.level, level);
}

export function writePersistedRecent(recent: readonly NeteaseTrack[]): void {
    write(PLAYER_STORAGE_KEYS.recent, recent);
}
