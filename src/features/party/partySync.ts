// 「一起听 / 一起看」的播放同步规则。
//
// 这里分三层：
//   1. 纯函数：收到一条房间事件后该做什么（`planRemoteEvent`），进度对齐的判定
//      （`needsPositionAlign`），共享状态的校验与体积裁剪。
//   2. 播放器端口（`PartyPlayerPort`）：把「本机播放器」抽象成读快照 / 订阅 / 应用远端
//      变化。一起听接现有的 `useNeteasePlayer`（只用它公开的动作），一起看接小B站在
//      注册表里登记的 `WatchPlayerAdapter`（端口动态解析当前适配器）。
//   3. 同步引擎（`createPartySync`）：订阅本机变化并广播、收到事件后应用到本机、
//      房主维护共享状态、周期性校准。
//
// 规则摘要：
//   - 所有成员都能控制播放；本机的播放 / 暂停 / 进度 / 切歌都会发事件。
//   - 发送者自己不重复应用（`from_user_id === selfUserId` 的事件一律忽略）。
//   - 收到 play / seek / track / video 或加入房间时，本机进度与目标相差超过 2 秒才跳转。
//   - 每 30 秒按「锚点」做一次轻微校准，避免各自越走越偏。
//   - 回声抑制不靠时间窗口：远端应用之后记下「预期快照」，本机通知与预期相符才不回传，
//     偏离预期就是新的用户操作，照常广播。
//   - 房主维护共享状态；服务端广播的 `state` 事件只带版本号，完整状态以同一次长轮询
//     返回的 `room.state` 为准（见 `handleSharedState`）。
//   - 媒体身份：一起听是「队列记录（uid）+ 位置」，一起看是 `(bvid, cid)`。

import type { NeteaseTrack } from '@/features/netease-music/client/types';
import {
    useNeteasePlayer,
    type NeteaseQueueItem
} from '@/features/netease-music/player';
import {
    createQueueUid,
    toQueueItems
} from '@/features/netease-music/player/queueUid';

import type {
    ListenSharedState,
    PartyEvent,
    PartyKind,
    PartyReactionKind,
    PartySharedState,
    WatchPlayerAdapter,
    WatchSharedState,
    WatchState
} from './partyTypes';
import { PARTY_REACTION_KINDS } from './partyTypes';
import {
    getWatchPlayerAdapter,
    subscribeWatchPlayerAdapter
} from './watchPlayerAdapter';

/** 本机进度与目标相差超过这么多毫秒才跳转。 */
export const POSITION_ALIGN_THRESHOLD_MS = 2000;

/** 周期性校准的间隔。 */
export const DRIFT_CALIBRATION_INTERVAL_MS = 30_000;

/** 本机进度一次跳变超过这么多毫秒就当成「用户拖了进度」。 */
export const SEEK_DETECT_THRESHOLD_MS = 2000;

/** 远端应用的预期快照与本机通知相差超过这么多毫秒就算偏离。 */
export const ECHO_POSITION_TOLERANCE_MS = 2000;

/** 房主合并状态推送的防抖。 */
export const STATE_PUSH_DEBOUNCE_MS = 400;

/** 房主在播放中刷新共享状态（让新成员拿到较新的进度）的最小间隔。 */
export const STATE_REFRESH_INTERVAL_MS = 30_000;

/** 房主推送失败后的退避（1 秒起，翻倍，最长 60 秒）。 */
export const STATE_PUSH_RETRY_BASE_MS = 1000;
export const STATE_PUSH_RETRY_MAX_MS = 60_000;

/** 播放失败后重新对齐共享状态：5 秒起、翻倍、最长 60 秒（避免连续失败时反复横跳）。 */
export const PLAYER_FAILURE_REALIGN_BASE_MS = 5000;
export const PLAYER_FAILURE_REALIGN_MAX_MS = 60_000;

/** 共享状态序列化后的字节上限（服务端限制 64KB，留出余量）。 */
export const SHARED_STATE_MAX_BYTES = 60_000;

/** 单条事件 payload 的字节上限（服务端限制 16KB，留出余量）。 */
export const EVENT_PAYLOAD_MAX_BYTES = 12_000;

/** 聊天消息的最大长度。 */
export const CHAT_TEXT_MAX_LENGTH = 500;

/** 共享队列最多多少条（超过就当作无效状态）。 */
const MAX_SHARED_QUEUE_ITEMS = 5000;

/** BV 号：BV + 10 位 base58。 */
const BVID_PATTERN = /^BV[0-9A-Za-z]{10}$/;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isFiniteNonNegative(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isFiniteInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value);
}

function nonEmptyString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function clampPositionMs(value: number): number {
    return Math.max(0, Math.round(value));
}

/** 曲目必填字段：歌曲 id（非负整数）与歌名。 */
function isNeteaseTrack(value: unknown): value is NeteaseTrack {
    return (
        isRecord(value) &&
        isFiniteInteger(value.id) &&
        value.id >= 0 &&
        typeof value.name === 'string'
    );
}

/**
 * 一起听的共享状态：完整运行时校验。
 * 空队列时 `index` 必须是 -1；否则 `index` 要落在队列范围内。
 */
export function isListenSharedState(
    value: unknown
): value is ListenSharedState {
    if (!isRecord(value) || !Array.isArray(value.queue)) {
        return false;
    }
    if (value.queue.length > MAX_SHARED_QUEUE_ITEMS) {
        return false;
    }
    if (!value.queue.every(isNeteaseTrack)) {
        return false;
    }
    if (typeof value.playing !== 'boolean') {
        return false;
    }
    if (!isFiniteNonNegative(value.positionMs)) {
        return false;
    }
    if (value.queue.length === 0) {
        return value.index === -1;
    }
    return (
        isFiniteInteger(value.index) &&
        value.index >= 0 &&
        value.index < value.queue.length
    );
}

/** 一起看的共享状态：BV 号格式、cid 非负整数、数值范围都要过。 */
export function isWatchSharedState(value: unknown): value is WatchSharedState {
    if (!isRecord(value)) {
        return false;
    }
    if (typeof value.bvid !== 'string' || !BVID_PATTERN.test(value.bvid)) {
        return false;
    }
    if (value.cid !== null && !(isFiniteInteger(value.cid) && value.cid >= 0)) {
        return false;
    }
    if (typeof value.title !== 'string' || typeof value.cover !== 'string') {
        return false;
    }
    if (!isFiniteNonNegative(value.durationMs)) {
        return false;
    }
    if (!isFiniteNonNegative(value.positionMs)) {
        return false;
    }
    if (typeof value.playing !== 'boolean') {
        return false;
    }
    // 进度不能明显超过总时长（留 1 秒余量给编码差异）
    return (
        value.durationMs === 0 || value.positionMs <= value.durationMs + 1000
    );
}

/** 按房间种类校验共享状态；类型对不上或字段不合法都返回 null。 */
export function normalizeSharedState(
    kind: PartyKind,
    value: unknown
): PartySharedState | null {
    if (kind === 'listen') {
        return isListenSharedState(value) ? value : null;
    }
    return isWatchSharedState(value) ? value : null;
}

/** 队列记录自己的 id（网易云队列记录带 `uid`；没有就退回歌曲 id）。 */
function entryUid(track: NeteaseTrack): string {
    const uid = (track as { uid?: unknown }).uid;
    return typeof uid === 'string' ? uid.trim() : '';
}

/**
 * 事件里用来指代一条队列记录的 id：优先用记录自己的 `uid`，没有才用歌曲 id。
 * 对端先按 `uid` 找，找不到再按歌曲 id 找（各自入队时生成的 `uid` 可能不同）。
 */
function trackEntryId(track: NeteaseTrack): string {
    return entryUid(track) || String(track.id);
}

/** 估算 UTF-8 字节数（ASCII 1 字节，其余按 3 字节算，足够保守）。 */
export function jsonByteLength(value: unknown): number {
    const text =
        typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
    let bytes = 0;
    for (let index = 0; index < text.length; index += 1) {
        bytes += text.charCodeAt(index) > 0x7f ? 3 : 1;
    }
    return bytes;
}

/** 本机进度与目标是否相差超过阈值（差 2 秒以内不动）。 */
export function needsPositionAlign(
    localMs: number | null | undefined,
    targetMs: number | null | undefined,
    thresholdMs: number = POSITION_ALIGN_THRESHOLD_MS
): boolean {
    const target = finiteNumber(targetMs);
    if (target === null) {
        return false;
    }
    const local = finiteNumber(localMs);
    if (local === null) {
        return true;
    }
    return Math.abs(local - target) > thresholdMs;
}

/** 状态事件自带的 `at` 距今多久（毫秒）；解析不了或偏差离谱就当 0。 */
export function stateAgeMs(at: unknown, nowMs: number): number {
    const text = nonEmptyString(at);
    if (!text) {
        return 0;
    }
    const parsed = Date.parse(text);
    if (!Number.isFinite(parsed)) {
        return 0;
    }
    const age = nowMs - parsed;
    if (age <= 0 || age > 120_000) {
        return 0;
    }
    return age;
}

/** 播放中的共享状态按「已经过去多久」把进度往前推。 */
export function compensateSharedState(
    state: PartySharedState,
    ageMs: number
): PartySharedState {
    if (!state.playing || ageMs <= 0) {
        return state;
    }
    const max =
        isWatchSharedState(state) && state.durationMs > 0
            ? state.durationMs
            : Number.MAX_SAFE_INTEGER;
    return {
        ...state,
        positionMs: Math.min(max, clampPositionMs(state.positionMs + ageMs))
    };
}

/** 共享状态超过体积上限时裁剪：一起听只保留当前曲目前后的窗口。 */
export function fitSharedState(
    state: PartySharedState,
    maxBytes: number = SHARED_STATE_MAX_BYTES
): PartySharedState {
    if (jsonByteLength(state) <= maxBytes) {
        return state;
    }
    if (!isListenSharedState(state)) {
        return state;
    }
    let before = 20;
    let after = 120;
    for (;;) {
        const start = Math.max(0, state.index - before);
        const end = Math.min(state.queue.length, state.index + after + 1);
        const candidate: ListenSharedState = {
            ...state,
            queue: state.queue.slice(start, end),
            index: Math.max(0, state.index - start)
        };
        if (
            jsonByteLength(candidate) <= maxBytes ||
            candidate.queue.length <= 1
        ) {
            return candidate;
        }
        before = Math.floor(before / 2);
        after = Math.floor(after / 2);
    }
}

/** 把曲目列表切成每条事件放得下的若干批（`queue_add` 用）。 */
export function chunkTracksForEvents(
    tracks: readonly NeteaseTrack[],
    maxBytes: number = EVENT_PAYLOAD_MAX_BYTES
): NeteaseTrack[][] {
    const batches: NeteaseTrack[][] = [];
    let current: NeteaseTrack[] = [];
    let currentBytes = 2;
    for (const track of tracks) {
        const bytes = jsonByteLength(track) + 1;
        if (current.length > 0 && currentBytes + bytes > maxBytes) {
            batches.push(current);
            current = [];
            currentBytes = 2;
        }
        current.push(track);
        currentBytes += bytes;
    }
    if (current.length > 0) {
        batches.push(current);
    }
    return batches;
}

/** 本机播放器的快照（同步引擎只认这个形状）。 */
export type PartyMediaSnapshot = {
    positionMs: number;
    playing: boolean;
    /**
     * 一起听：当前曲目（`queue[index]` 那条带 `uid` 的队列记录）、它在队列里的位置、
     * 整个队列。
     */
    track?: NeteaseQueueItem | null;
    index?: number;
    queue?: NeteaseQueueItem[];
    /** 一起听：正在取播放地址 / 缓冲中；取不到地址时的原因。 */
    loading?: boolean;
    error?: string | null;
    /** 一起看：当前视频。 */
    bvid?: string;
    cid?: number | null;
    title?: string;
    cover?: string;
    durationMs?: number;
};

export type RemotePlaybackChange = {
    playing?: boolean;
    positionMs?: number;
};

/**
 * 本机通知的来源：
 *   - `local`：播放器自己的变化（用户操作或播放推进）；
 *   - `remote-apply`：端口正在应用远端状态时同步触发的通知；
 *   - `adapter-change`：一起看的播放器适配器换了（重新挂载 / 打开新视频）。
 */
export type PartySnapshotSource = 'local' | 'remote-apply' | 'adapter-change';

export type PartySnapshotListener = (
    snapshot: PartyMediaSnapshot,
    source: PartySnapshotSource
) => void;

/** 本机播放器的端口：读、订阅、应用远端变化。 */
export type PartyPlayerPort = {
    kind: PartyKind;
    getSnapshot(): PartyMediaSnapshot | null;
    subscribe(listener: PartySnapshotListener): () => void;
    /** 播放 / 暂停 / 跳转（`positionMs` 不给就不动进度）。 */
    applyPlayback(change: RemotePlaybackChange): void;
    /** 整体换成共享状态（切歌 / 换视频 / 加入房间）。 */
    applyShared(state: PartySharedState): void;
    applyQueueAdd(tracks: NeteaseTrack[], position: 'next' | 'end'): void;
    applyQueueRemove(entryId: string): void;
    applyQueueReorder(order: string[]): void;
};

/** 收到一条事件后要做的动作。 */
export type PartyRemoteAction =
    | { type: 'playback'; playing?: boolean; positionMs?: number }
    | { type: 'media'; state: PartySharedState }
    | { type: 'queue_add'; tracks: NeteaseTrack[]; position: 'next' | 'end' }
    | { type: 'queue_remove'; entryId: string }
    | { type: 'queue_reorder'; order: string[] }
    | { type: 'state'; stateRev: number }
    | { type: 'chat'; text: string }
    | { type: 'reaction'; kind: PartyReactionKind };

export type PartyPlanContext = {
    selfUserId: string;
    kind: PartyKind;
    local: PartyMediaSnapshot | null;
};

/** 媒体身份：一起听是「队列记录 + 位置」，一起看是 `(bvid, cid)`。 */
function snapshotMediaKey(
    kind: PartyKind,
    snapshot: PartyMediaSnapshot | null
): string {
    if (!snapshot) {
        return '';
    }
    if (kind === 'listen') {
        const track = snapshot.track;
        if (!track) {
            return '';
        }
        const uid = entryUid(track);
        return uid ? `uid:${uid}` : `id:${track.id}@${snapshot.index ?? -1}`;
    }
    return snapshot.bvid ? `${snapshot.bvid}:${snapshot.cid ?? ''}` : '';
}

function snapshotQueueKey(snapshot: PartyMediaSnapshot | null): string {
    return snapshot?.queue ? snapshot.queue.map(trackEntryId).join(',') : '';
}

function stateMediaKey(kind: PartyKind, state: PartySharedState): string {
    if (kind === 'listen' && isListenSharedState(state)) {
        const track = state.queue[state.index];
        if (!track) {
            return '';
        }
        const uid = entryUid(track);
        return uid ? `uid:${uid}` : `id:${track.id}@${state.index}`;
    }
    return isWatchSharedState(state) ? `${state.bvid}:${state.cid ?? ''}` : '';
}

function stateQueueKey(state: PartySharedState): string {
    return isListenSharedState(state)
        ? state.queue.map(trackEntryId).join(',')
        : '';
}

/** 一起看：两个状态是不是同一个视频（媒体身份 = `(bvid, cid)`）。 */
export function sameWatchMedia(
    left: { bvid?: string; cid?: number | null } | null | undefined,
    right: { bvid?: string; cid?: number | null } | null | undefined
): boolean {
    return (
        Boolean(left?.bvid) &&
        left?.bvid === right?.bvid &&
        (left?.cid ?? null) === (right?.cid ?? null)
    );
}

/**
 * 本机的队列 / 媒体结构与共享状态是否完全一致（队列记录序列、位置、媒体身份）。
 * 一致时只需要对齐播放状态，不必重新应用队列。
 */
function isSameStructure(
    kind: PartyKind,
    local: PartyMediaSnapshot | null,
    state: PartySharedState
): boolean {
    if (!local) {
        return false;
    }
    const sameMedia =
        snapshotMediaKey(kind, local) === stateMediaKey(kind, state);
    if (kind === 'listen') {
        return sameMedia && snapshotQueueKey(local) === stateQueueKey(state);
    }
    return sameMedia && snapshotMediaKey(kind, local) !== '';
}

/** 进度该不该跳：目标不合法不跳，差 2 秒以内不跳。 */
function alignedPosition(
    local: PartyMediaSnapshot | null,
    target: number | null
): number | undefined {
    if (target === null) {
        return undefined;
    }
    return needsPositionAlign(local?.positionMs, target)
        ? clampPositionMs(target)
        : undefined;
}

/** 把曲目放进队列的第 `index` 位（原来那个位置有歌就换掉）；返回的队列都带 `uid`。 */
function withTrackAt(
    queue: readonly NeteaseTrack[],
    track: NeteaseTrack,
    index: number
): { queue: NeteaseQueueItem[]; index: number } {
    if (index >= 0 && index < queue.length) {
        const next = [...queue];
        next[index] = track;
        return { queue: toQueueItems(next), index };
    }
    return { queue: toQueueItems([...queue, track]), index: queue.length };
}

/**
 * 本机正在播的是不是事件里说的那条记录。
 *
 * 同一条记录（`uid` 相同）一定算；否则看「同一首歌 + 同一个位置」——两边各自入队时
 * 生成的 `uid` 可能不同，但队列顺序一致时它们指的是同一首。
 */
function isSameEntry(
    local: PartyMediaSnapshot | null,
    track: NeteaseTrack,
    index: number
): boolean {
    if (!local?.track) {
        return false;
    }
    const localUid = entryUid(local.track);
    const trackUid = entryUid(track);
    if (localUid !== '' && localUid === trackUid) {
        return true;
    }
    return local.track.id === track.id && (local.index ?? -1) === index;
}

function planTrack(
    payload: UnknownRecord,
    local: PartyMediaSnapshot | null
): PartyRemoteAction[] {
    const track = isNeteaseTrack(payload.track) ? payload.track : null;
    if (!track) {
        return [];
    }
    const rawPosition = finiteNumber(payload.positionMs);
    if (rawPosition === null || rawPosition < 0) {
        return [];
    }
    const positionMs = clampPositionMs(rawPosition);
    const rawIndex = finiteNumber(payload.index);
    const index = isFiniteInteger(rawIndex) && rawIndex >= 0 ? rawIndex : 0;
    if (isSameEntry(local, track, index)) {
        // 已经是这条记录（两边各自播到结尾都会发 track）：只对齐进度
        return [
            {
                type: 'playback',
                playing: true,
                positionMs: alignedPosition(local, positionMs)
            }
        ];
    }
    const placed = withTrackAt(local?.queue ?? [], track, index);
    return [
        {
            type: 'media',
            state: {
                queue: placed.queue,
                index: placed.index,
                positionMs,
                playing: true
            }
        }
    ];
}

function planVideo(
    payload: UnknownRecord,
    local: PartyMediaSnapshot | null
): PartyRemoteAction[] {
    const bvid = nonEmptyString(payload.bvid);
    if (!BVID_PATTERN.test(bvid)) {
        return [];
    }
    const rawCid = payload.cid;
    const cid =
        rawCid === null || rawCid === undefined
            ? null
            : isFiniteInteger(rawCid) && rawCid >= 0
              ? rawCid
              : undefined;
    if (cid === undefined) {
        return [];
    }
    const rawDuration = finiteNumber(payload.durationMs);
    const rawPosition = finiteNumber(payload.positionMs);
    if (
        rawDuration === null ||
        rawDuration < 0 ||
        rawPosition === null ||
        rawPosition < 0
    ) {
        return [];
    }
    const durationMs = Math.max(0, Math.round(rawDuration));
    const positionMs = clampPositionMs(rawPosition);
    if (sameWatchMedia(local, { bvid, cid })) {
        return [
            {
                type: 'playback',
                playing: true,
                positionMs: alignedPosition(local, positionMs)
            }
        ];
    }
    return [
        {
            type: 'media',
            state: {
                bvid,
                cid,
                title: typeof payload.title === 'string' ? payload.title : '',
                cover: typeof payload.cover === 'string' ? payload.cover : '',
                durationMs,
                positionMs,
                playing: true
            }
        }
    ];
}

/**
 * 收到一条房间事件后该做什么（纯函数）。
 *
 * 发送者自己的事件返回空数组 —— 本机已经处于那个状态，不重复应用。
 */
export function planRemoteEvent(
    event: PartyEvent,
    context: PartyPlanContext
): PartyRemoteAction[] {
    if (!event || event.from_user_id === context.selfUserId) {
        return [];
    }
    const payload = isRecord(event.payload) ? event.payload : {};
    const local = context.local;
    switch (event.type) {
        case 'play':
            return [
                {
                    type: 'playback',
                    playing: true,
                    positionMs: alignedPosition(
                        local,
                        finiteNumber(payload.positionMs)
                    )
                }
            ];
        case 'pause':
            // 暂停不强制跳转进度：差 2 秒以内无所谓，下次播放会带进度对齐
            return [{ type: 'playback', playing: false }];
        case 'seek':
            return [
                {
                    type: 'playback',
                    positionMs: alignedPosition(
                        local,
                        finiteNumber(payload.positionMs)
                    )
                }
            ];
        case 'track':
            return context.kind === 'listen' ? planTrack(payload, local) : [];
        case 'video':
            return context.kind === 'watch' ? planVideo(payload, local) : [];
        case 'queue_add': {
            if (context.kind !== 'listen') {
                return [];
            }
            const tracks = Array.isArray(payload.tracks)
                ? payload.tracks.filter(isNeteaseTrack)
                : [];
            if (tracks.length === 0) {
                return [];
            }
            return [
                {
                    type: 'queue_add',
                    tracks,
                    position: payload.position === 'next' ? 'next' : 'end'
                }
            ];
        }
        case 'queue_remove': {
            if (context.kind !== 'listen') {
                return [];
            }
            const entryId = nonEmptyString(payload.entryId);
            return entryId ? [{ type: 'queue_remove', entryId }] : [];
        }
        case 'queue_reorder': {
            if (context.kind !== 'listen') {
                return [];
            }
            const order = Array.isArray(payload.order)
                ? payload.order.map((id) => String(id))
                : [];
            return order.length > 0 ? [{ type: 'queue_reorder', order }] : [];
        }
        case 'chat': {
            const text = nonEmptyString(payload.text).slice(
                0,
                CHAT_TEXT_MAX_LENGTH
            );
            return text ? [{ type: 'chat', text }] : [];
        }
        case 'reaction': {
            const kind = payload.kind;
            return PARTY_REACTION_KINDS.includes(kind as PartyReactionKind)
                ? [{ type: 'reaction', kind: kind as PartyReactionKind }]
                : [];
        }
        case 'state': {
            // 服务端广播的 `state` 事件只带版本号；完整状态取同一次长轮询返回的
            // `room.state`（由上层在 `handleSharedState` 里传进来）
            const stateRev = finiteNumber(payload.state_rev) ?? 0;
            return [{ type: 'state', stateRev }];
        }
        default:
            return [];
    }
}

// ───────────────────────── 一起听端口 ─────────────────────────

/** `queueReplace`：只替换队列、当前记录没变就不换源（网易云播放核心的新动作）。 */
type QueueReplaceAction = (
    items: NeteaseQueueItem[],
    currentIndex: number
) => void;

type PlayerStateWithQueueReplace = ReturnType<
    typeof useNeteasePlayer.getState
> & {
    queueReplace?: QueueReplaceAction;
};

/** 把新记录转成队列记录：保留事件里带来的 `uid`，与现有队列撞了才重新生成。 */
function itemsWithUniqueUids(
    existing: readonly NeteaseQueueItem[],
    incoming: readonly NeteaseTrack[]
): NeteaseQueueItem[] {
    const used = new Set(existing.map(entryUid));
    return incoming.map((track) => {
        const uid = entryUid(track);
        const resolved = uid !== '' && !used.has(uid) ? uid : createQueueUid();
        used.add(resolved);
        return { ...track, uid: resolved };
    });
}

/** 一起听：本机播放器的端口（只用 `useNeteasePlayer` 公开的动作）。 */
export function createListenPlayerPort(
    player: typeof useNeteasePlayer = useNeteasePlayer
): PartyPlayerPort {
    let applying = false;

    /** 应用远端状态期间触发的同步通知标成 `remote-apply`。 */
    function runRemote(apply: () => void): void {
        applying = true;
        try {
            apply();
        } finally {
            applying = false;
        }
    }

    const snapshotOf = (state: {
        positionMs: number;
        playing: boolean;
        loading: boolean;
        error: string | null;
        current: NeteaseTrack | null;
        index: number;
        queue: NeteaseQueueItem[];
    }): PartyMediaSnapshot => ({
        positionMs: state.positionMs,
        playing: state.playing,
        // 当前曲目以队列记录为准（带 uid）；极端情况下（index 越界）才退回 current
        track: state.queue[state.index] ?? state.current,
        index: state.index,
        queue: state.queue,
        loading: state.loading,
        error: state.error
    });

    function actions(): PlayerStateWithQueueReplace {
        return player.getState() as PlayerStateWithQueueReplace;
    }

    /**
     * 把队列换成 `items`，并对齐到 `currentIndex` / `positionMs` / `playing`。
     * 有 `queueReplace` 时当前记录不变就不会重新加载；没有时退回整队重播。
     */
    function replaceQueue(
        items: NeteaseQueueItem[],
        currentIndex: number,
        positionMs: number,
        playing: boolean
    ): void {
        const state = actions();
        if (items.length === 0) {
            state.queueClear();
            return;
        }
        const nextIndex = Math.min(Math.max(0, currentIndex), items.length - 1);
        const replace = state.queueReplace;
        if (typeof replace === 'function') {
            replace.call(state, items, nextIndex);
            const after = actions();
            if (needsPositionAlign(after.positionMs, positionMs)) {
                after.seekTo(clampPositionMs(positionMs));
            }
            if (!playing) {
                actions().pause();
            }
            return;
        }
        state.playTracks(items, nextIndex);
        if (positionMs > 0) {
            actions().seekTo(clampPositionMs(positionMs));
        }
        if (!playing) {
            actions().pause();
        }
    }

    return {
        kind: 'listen',
        getSnapshot() {
            return snapshotOf(player.getState());
        },
        subscribe(listener) {
            return player.subscribe((state) =>
                listener(snapshotOf(state), applying ? 'remote-apply' : 'local')
            );
        },
        applyPlayback(change) {
            runRemote(() => {
                if (change.positionMs !== undefined) {
                    actions().seekTo(change.positionMs);
                }
                if (change.playing === true) {
                    actions().play();
                } else if (change.playing === false) {
                    actions().pause();
                }
            });
        },
        applyShared(state) {
            if (!isListenSharedState(state)) {
                return;
            }
            runRemote(() => {
                replaceQueue(
                    toQueueItems(state.queue),
                    state.index,
                    state.positionMs,
                    state.playing
                );
            });
        },
        applyQueueAdd(tracks, position) {
            runRemote(() => {
                const state = actions();
                const incoming = itemsWithUniqueUids(state.queue, tracks);
                if (incoming.length === 0) {
                    return;
                }
                if (
                    state.index < 0 ||
                    typeof state.queueReplace !== 'function'
                ) {
                    // 没有当前曲目 / 播放核心还没有 queueReplace：退回原有动作
                    // （uid 不保留）
                    if (position === 'next') {
                        state.queueAddNext(tracks);
                    } else {
                        state.queueAppend(tracks);
                    }
                    return;
                }
                const insertAt =
                    position === 'next' ? state.index + 1 : state.queue.length;
                replaceQueue(
                    [
                        ...state.queue.slice(0, insertAt),
                        ...incoming,
                        ...state.queue.slice(insertAt)
                    ],
                    state.index,
                    state.positionMs,
                    state.playing
                );
            });
        },
        applyQueueRemove(entryId) {
            runRemote(() => {
                const { queue, queueRemove } = actions();
                let position = queue.findIndex(
                    (track) => entryUid(track) === entryId
                );
                if (position < 0) {
                    position = queue.findIndex(
                        (track) => String(track.id) === entryId
                    );
                }
                if (position >= 0) {
                    queueRemove(position);
                }
            });
        },
        applyQueueReorder(order) {
            runRemote(() => {
                const state = actions();
                const queue = state.queue;
                const used = new Set<number>();
                const next: NeteaseQueueItem[] = [];
                for (let position = 0; position < order.length; position += 1) {
                    const id = order[position];
                    let found = queue.findIndex(
                        (track, index) =>
                            !used.has(index) && entryUid(track) === id
                    );
                    if (found < 0) {
                        // 退一步：同一个位置上的记录是不是这首歌
                        const candidate = queue[position];
                        if (
                            candidate &&
                            !used.has(position) &&
                            String(candidate.id) === id
                        ) {
                            found = position;
                        }
                    }
                    if (found < 0) {
                        // 集合对不上（中间漏了事件）：不乱动，等房主的共享状态来对齐
                        return;
                    }
                    used.add(found);
                    next.push(queue[found]);
                }
                if (used.size !== queue.length) {
                    return;
                }
                const currentUid =
                    state.index >= 0 ? entryUid(queue[state.index]) : '';
                const nextIndex = Math.max(
                    0,
                    next.findIndex((track) => entryUid(track) === currentUid)
                );
                replaceQueue(next, nextIndex, state.positionMs, state.playing);
            });
        }
    };
}

// ───────────────────────── 一起看端口 ─────────────────────────

/** 一起看：动态解析注册表里当前的适配器（注册 / 注销 / 更换时重新绑定）。 */
export function createWatchPlayerPort(): PartyPlayerPort {
    let bound: WatchPlayerAdapter | null = null;
    let listener: PartySnapshotListener | null = null;
    let unsubscribeAdapter: (() => void) | null = null;
    let unsubscribeRegistry: (() => void) | null = null;
    let applying = false;

    const snapshotOf = (state: WatchState): PartyMediaSnapshot => ({
        positionMs: state.positionMs,
        playing: state.playing,
        bvid: state.bvid,
        cid: state.cid,
        title: state.title,
        cover: state.cover,
        durationMs: state.durationMs
    });

    function currentAdapter(): WatchPlayerAdapter | null {
        return bound ?? getWatchPlayerAdapter();
    }

    function bind(adapter: WatchPlayerAdapter | null): void {
        if (bound === adapter) {
            return;
        }
        unsubscribeAdapter?.();
        unsubscribeAdapter = null;
        bound = adapter;
        if (!adapter || !listener) {
            return;
        }
        unsubscribeAdapter = adapter.subscribe((state) => {
            listener?.(snapshotOf(state), applying ? 'remote-apply' : 'local');
        });
        // 新适配器当前的状态先作为「换了适配器」告诉引擎（不广播，由上层决定怎么处理）
        const state = adapter.getState();
        if (state) {
            listener(snapshotOf(state), 'adapter-change');
        }
    }

    function runRemote(apply: (adapter: WatchPlayerAdapter) => void): void {
        const adapter = currentAdapter();
        if (!adapter) {
            return;
        }
        applying = true;
        try {
            apply(adapter);
        } finally {
            applying = false;
        }
    }

    return {
        kind: 'watch',
        getSnapshot() {
            const state = currentAdapter()?.getState() ?? null;
            return state ? snapshotOf(state) : null;
        },
        subscribe(next) {
            listener = next;
            unsubscribeRegistry?.();
            unsubscribeRegistry = subscribeWatchPlayerAdapter(() => {
                bind(getWatchPlayerAdapter());
            });
            bind(getWatchPlayerAdapter());
            return () => {
                listener = null;
                unsubscribeAdapter?.();
                unsubscribeAdapter = null;
                unsubscribeRegistry?.();
                unsubscribeRegistry = null;
                bound = null;
            };
        },
        applyPlayback(change) {
            runRemote((adapter) => {
                const state = adapter.getState();
                if (!state) {
                    return;
                }
                adapter.applyState({
                    ...state,
                    ...(change.positionMs !== undefined
                        ? { positionMs: change.positionMs }
                        : {}),
                    ...(change.playing !== undefined
                        ? { playing: change.playing }
                        : {})
                });
            });
        },
        applyShared(state) {
            if (!isWatchSharedState(state)) {
                return;
            }
            runRemote((adapter) => {
                adapter.applyState(state);
            });
        },
        applyQueueAdd() {
            // 一起看没有播放列表
        },
        applyQueueRemove() {
            // 一起看没有播放列表
        },
        applyQueueReorder() {
            // 一起看没有播放列表
        }
    };
}

/** 没有播放器可用时的空端口（一起听没在播 / 测试用）。 */
export function createNullPlayerPort(kind: PartyKind): PartyPlayerPort {
    return {
        kind,
        getSnapshot() {
            return null;
        },
        subscribe() {
            return () => undefined;
        },
        applyPlayback() {
            // 没有播放器
        },
        applyShared() {
            // 没有播放器
        },
        applyQueueAdd() {
            // 没有播放器
        },
        applyQueueRemove() {
            // 没有播放器
        },
        applyQueueReorder() {
            // 没有播放器
        }
    };
}

/**
 * 本机当前状态 → 共享状态（房主推送 / 创建房间时用）。
 * 一起听的队列被清空时发布空状态；一起看没有视频时没有可共享的状态（null）。
 */
export function sharedStateFromPort(
    port: PartyPlayerPort
): PartySharedState | null {
    const snapshot = port.getSnapshot();
    if (port.kind === 'listen') {
        const queue = snapshot?.queue ?? [];
        if (queue.length === 0 || !snapshot?.track) {
            return { queue: [], index: -1, positionMs: 0, playing: false };
        }
        const state: ListenSharedState = {
            // 队列记录都带唯一 uid：对端按 uid 增删改队列
            queue: toQueueItems(queue),
            index: Math.min(Math.max(0, snapshot.index ?? 0), queue.length - 1),
            positionMs: clampPositionMs(snapshot.positionMs),
            playing: snapshot.playing
        };
        return state;
    }
    if (!snapshot?.bvid) {
        return null;
    }
    const state: WatchSharedState = {
        bvid: snapshot.bvid,
        cid: snapshot.cid ?? null,
        title: snapshot.title ?? '',
        cover: snapshot.cover ?? '',
        durationMs: Math.max(0, snapshot.durationMs ?? 0),
        positionMs: clampPositionMs(snapshot.positionMs),
        playing: snapshot.playing
    };
    return state;
}

// ───────────────────────── 同步引擎 ─────────────────────────

type Anchor = {
    positionMs: number;
    at: number;
    playing: boolean;
};

/** 远端应用之后「预期本机变成什么样」；本机通知与它相符才不回传。 */
type Expected = {
    mediaKey: string;
    queueKey: string;
    positionMs: number;
    playing: boolean;
    at: number;
};

export type PartySyncClock = {
    now(): number;
    setTimeout(handler: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
};

export type PartySyncDeps = {
    kind: PartyKind;
    selfUserId: string;
    port: PartyPlayerPort;
    /** 发送一条房间事件（失败由上层处理）。 */
    sendEvent(type: string, payload: unknown): void;
    /** 房主推送共享状态；`done(ok)` 在服务端确认 / 失败后回调。 */
    pushSharedState(
        state: PartySharedState | null,
        done: (ok: boolean) => void
    ): void;
    isHost(): boolean;
    clock: PartySyncClock;
    /** 房间当前的共享状态（播放失败后重新对齐用）。 */
    getSharedState?: () => unknown;
};

export type PartySync = {
    start(): void;
    stop(): void;
    /** 处理一条远端事件；返回需要上层落库的聊天 / 表情动作。 */
    handleEvent(event: PartyEvent): PartyRemoteAction[];
    /**
     * 共享状态更新了（长轮询返回的 `room.state_rev` 比本地新）。
     * `state` 取同一次响应的 `room.state`，`at` 是该批事件的服务端时间。
     */
    handleSharedState(
        stateRev: number,
        state: unknown,
        at?: string | null
    ): void;
    /** 按共享状态对齐；`force` 时即使结构一致也完整应用共享队列（加入房间用）。 */
    applySharedState(
        state: unknown,
        at?: string | null,
        options?: { force?: boolean }
    ): void;
    /** 房主换人了：轮到自己的话，在下一次状态变化时接管。 */
    notifyHostChanged(): void;
    /** 周期性校准 + 房主按需刷新共享状态。 */
    calibrate(): void;
    /** 房主立即推送一次当前状态（有新成员进来时用）。 */
    forcePush(): boolean;
    /** 房主立即把本机播放列表同步到房间；`done(ok)` 在服务端确认后回调。 */
    pushNow(done?: (ok: boolean) => void): boolean;
    /** 新适配器打开的是房间之外的视频：作为本机的「换视频」广播出去。 */
    announceCurrentMedia(): void;
    currentSharedState(): PartySharedState | null;
};

function countById(ids: readonly string[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const id of ids) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
}

/** 新增的曲目是不是紧跟在当前曲目后面（是的话按「下一首播放」发给对方）。 */
function isInsertedNext(
    next: readonly NeteaseTrack[],
    addedIds: ReadonlySet<string>,
    currentIndex: number
): boolean {
    if (currentIndex < 0) {
        return false;
    }
    const start = currentIndex + 1;
    if (start >= next.length || !addedIds.has(trackEntryId(next[start]))) {
        return false;
    }
    for (let position = start; position < next.length; position += 1) {
        if (addedIds.has(trackEntryId(next[position]))) {
            continue;
        }
        // 第一首不是新增的之后，后面必须全是新增的才算「插在当前曲目后面」
        return next
            .slice(position)
            .every((track) => addedIds.has(trackEntryId(track)));
    }
    return true;
}

export function createPartySync(deps: PartySyncDeps): PartySync {
    const { port, clock, kind } = deps;
    let stopped = true;
    let unsubscribe: (() => void) | null = null;
    let last: PartyMediaSnapshot | null = null;
    let expected: Expected | null = null;
    let anchor: Anchor | null = null;
    let lastKnownRev = 0;
    /** 已经确认推送成功的结构键。 */
    let lastPushedKey = '';
    /** 在途（还没确认）的推送的结构键。 */
    let inFlightKey: string | null = null;
    let lastPushAt = 0;
    let pushFailures = 0;
    let needsTakeover = false;
    let pushTimer: unknown = null;
    let pushRetryTimer: unknown = null;
    let lastFailureRealignAt = 0;
    let failureRealignStreak = 0;

    function send(type: string, payload: unknown): void {
        deps.sendEvent(type, payload);
    }

    function setAnchor(positionMs: number, playing: boolean): void {
        anchor = {
            positionMs: clampPositionMs(positionMs),
            at: clock.now(),
            playing
        };
    }

    function setExpected(
        target: {
            mediaKey: string;
            queueKey: string;
            positionMs: number;
            playing: boolean;
        } | null
    ): void {
        expected = target ? { ...target, at: clock.now() } : null;
    }

    /** 本机通知是否就是「远端应用的结果」：同一媒体、同一队列、播放状态与进度都对得上。 */
    function matchesExpected(
        next: PartyMediaSnapshot,
        value: Expected,
        now: number
    ): boolean {
        if (snapshotMediaKey(kind, next) !== value.mediaKey) {
            return false;
        }
        if (
            value.queueKey !== '' &&
            snapshotQueueKey(next) !== value.queueKey
        ) {
            return false;
        }
        if (next.playing !== value.playing) {
            return false;
        }
        const expectedPosition =
            value.positionMs +
            (value.playing ? Math.max(0, now - value.at) : 0);
        return (
            Math.abs(next.positionMs - expectedPosition) <=
            ECHO_POSITION_TOLERANCE_MS
        );
    }

    /** 加载中 / 刚报错：播放器的中间状态，不代表用户操作。 */
    function isTransient(
        previous: PartyMediaSnapshot,
        next: PartyMediaSnapshot
    ): boolean {
        return (
            next.loading === true ||
            (typeof next.error === 'string' && next.error !== previous.error)
        );
    }

    // ───────────── 房主：共享状态推送 ─────────────

    function structuralKey(state: PartySharedState | null): string {
        if (!state) {
            return 'none';
        }
        if (isListenSharedState(state)) {
            return `listen:${state.index}:${state.playing ? 1 : 0}:${state.queue
                .map(trackEntryId)
                .join(',')}`;
        }
        return `watch:${stateMediaKey('watch', state)}:${state.playing ? 1 : 0}`;
    }

    function schedulePushRetry(): void {
        if (stopped || pushRetryTimer !== null) {
            return;
        }
        const delayMs = Math.min(
            STATE_PUSH_RETRY_BASE_MS * 2 ** Math.max(0, pushFailures - 1),
            STATE_PUSH_RETRY_MAX_MS
        );
        pushRetryTimer = clock.setTimeout(() => {
            pushRetryTimer = null;
            pushState(true);
        }, delayMs);
    }

    function pushState(force: boolean, done?: (ok: boolean) => void): boolean {
        if (stopped || !deps.isHost()) {
            done?.(false);
            return false;
        }
        const state = sharedStateFromPort(port);
        const fitted = state ? fitSharedState(state) : null;
        const key = structuralKey(fitted);
        if (!force && key === lastPushedKey) {
            done?.(true);
            return false;
        }
        if (key === inFlightKey) {
            // 同一份已经在途，等它确认
            done?.(false);
            return false;
        }
        if (pushTimer !== null) {
            clock.clearTimeout(pushTimer);
            pushTimer = null;
        }
        inFlightKey = key;
        deps.pushSharedState(fitted, (ok) => {
            if (stopped) {
                done?.(ok);
                return;
            }
            if (inFlightKey === key) {
                inFlightKey = null;
            }
            if (ok) {
                // 服务端确认之后才提交，否则失败时会把「其实没推上去」的状态当成已同步
                lastPushedKey = key;
                lastPushAt = clock.now();
                pushFailures = 0;
                needsTakeover = false;
                done?.(true);
                return;
            }
            pushFailures += 1;
            done?.(false);
            schedulePushRetry();
        });
        return true;
    }

    function schedulePush(force: boolean): void {
        if (stopped || !deps.isHost()) {
            return;
        }
        if (pushTimer !== null) {
            clock.clearTimeout(pushTimer);
        }
        pushTimer = clock.setTimeout(
            () => {
                pushTimer = null;
                pushState(force);
            },
            force ? 0 : STATE_PUSH_DEBOUNCE_MS
        );
    }

    // ───────────── 本机变化 → 事件 ─────────────

    function emitQueueDiff(
        previous: readonly NeteaseTrack[],
        next: readonly NeteaseTrack[],
        currentIndex: number
    ): void {
        const previousIds = previous.map(trackEntryId);
        const nextIds = next.map(trackEntryId);
        const previousCounts = countById(previousIds);
        const nextCounts = countById(nextIds);
        const addedIds = new Set<string>();
        const removedIds: string[] = [];
        for (const [id, count] of nextCounts) {
            if (count > (previousCounts.get(id) ?? 0)) {
                addedIds.add(id);
            }
        }
        for (const [id, count] of previousCounts) {
            for (
                let extra = count - (nextCounts.get(id) ?? 0);
                extra > 0;
                extra -= 1
            ) {
                removedIds.push(id);
            }
        }
        if (addedIds.size > 0) {
            const added = toQueueItems(
                next.filter((track) => addedIds.has(trackEntryId(track)))
            );
            const position = isInsertedNext(next, addedIds, currentIndex)
                ? 'next'
                : 'end';
            for (const batch of chunkTracksForEvents(added)) {
                send('queue_add', { tracks: batch, position });
            }
        }
        for (const entryId of removedIds) {
            send('queue_remove', { entryId });
        }
        if (
            addedIds.size === 0 &&
            removedIds.length === 0 &&
            previousIds.join(',') !== nextIds.join(',')
        ) {
            send('queue_reorder', { order: nextIds });
        }
    }

    function emitVideo(next: PartyMediaSnapshot): void {
        const positionMs = clampPositionMs(next.positionMs);
        send('video', {
            bvid: next.bvid,
            cid: next.cid ?? null,
            title: next.title ?? '',
            cover: next.cover ?? '',
            durationMs: Math.max(0, next.durationMs ?? 0),
            positionMs
        });
        setAnchor(positionMs, next.playing);
    }

    /**
     * 播放器的自动错误恢复：取不到播放地址时播放器会自己跳到下一首，这不是用户操作，
     * 不能广播给房间。先暂停（自动跳到的歌不是房间在播的那首），显示原因（面板读
     * 播放器的 `error`），再按退避重新对齐到共享状态。
     */
    function handlePlayerFailure(now: number): void {
        port.applyPlayback({ playing: false });
        const shared = normalizeSharedState(kind, deps.getSharedState?.());
        if (!shared) {
            return;
        }
        const delayMs = Math.min(
            PLAYER_FAILURE_REALIGN_BASE_MS * 2 ** failureRealignStreak,
            PLAYER_FAILURE_REALIGN_MAX_MS
        );
        if (now - lastFailureRealignAt < delayMs) {
            return;
        }
        lastFailureRealignAt = now;
        failureRealignStreak += 1;
        applySharedState(shared, null, { force: true });
    }

    function emitLocalChange(
        previous: PartyMediaSnapshot,
        next: PartyMediaSnapshot,
        now: number
    ): void {
        const positionMs = clampPositionMs(next.positionMs);
        if (kind === 'listen') {
            const nextTrack = next.track ?? null;
            const trackChanged =
                nextTrack !== null &&
                !isSameEntry(previous, nextTrack, next.index ?? -1);
            const errorAppeared =
                typeof next.error === 'string' && next.error !== previous.error;
            if (trackChanged && next.error) {
                // 自动跳歌
                handlePlayerFailure(now);
                return;
            }
            if (errorAppeared && next.playing !== previous.playing) {
                // 取不到地址 / 自动播放被拦：播放器的自我保护，不是用户暂停
                handlePlayerFailure(now);
                return;
            }
            if (trackChanged) {
                send('track', {
                    track: nextTrack,
                    index: next.index ?? 0,
                    positionMs
                });
                setAnchor(positionMs, true);
            } else if (next.playing !== previous.playing) {
                send(next.playing ? 'play' : 'pause', { positionMs });
                setAnchor(positionMs, next.playing);
            } else if (
                Math.abs(next.positionMs - previous.positionMs) >
                SEEK_DETECT_THRESHOLD_MS
            ) {
                send('seek', { positionMs });
                setAnchor(positionMs, next.playing);
            }
            if (next.queue && previous.queue && next.queue !== previous.queue) {
                emitQueueDiff(previous.queue, next.queue, next.index ?? -1);
            }
        } else if (next.bvid && !sameWatchMedia(previous, next)) {
            emitVideo(next);
        } else if (next.playing !== previous.playing) {
            send(next.playing ? 'play' : 'pause', { positionMs });
            setAnchor(positionMs, next.playing);
        } else if (
            Math.abs(next.positionMs - previous.positionMs) >
            SEEK_DETECT_THRESHOLD_MS
        ) {
            send('seek', { positionMs });
            setAnchor(positionMs, next.playing);
        }
        if (deps.isHost()) {
            schedulePush(false);
        }
    }

    function onLocal(
        next: PartyMediaSnapshot,
        source: PartySnapshotSource
    ): void {
        if (source === 'adapter-change') {
            // 换了适配器：基线换成新适配器的状态，不广播（由上层决定怎么处理）
            last = next;
            expected = null;
            return;
        }
        const previous = last;
        last = next;
        if (stopped || source === 'remote-apply' || !previous) {
            return;
        }
        const now = clock.now();
        if (expected) {
            if (matchesExpected(next, expected, now)) {
                return;
            }
            const sameMedia =
                snapshotMediaKey(kind, next) === expected.mediaKey &&
                (expected.queueKey === '' ||
                    snapshotQueueKey(next) === expected.queueKey);
            if (sameMedia && isTransient(previous, next)) {
                // 同一个媒体加载中 / 刚报错：等稳定下来再判断
                return;
            }
            // 偏离预期：新的用户操作
            expected = null;
        }
        emitLocalChange(previous, next, now);
    }

    // ───────────── 远端事件 / 共享状态 → 本机 ─────────────

    function applyPlayback(action: RemotePlaybackChange): void {
        const local = port.getSnapshot();
        port.applyPlayback(action);
        setExpected({
            mediaKey: snapshotMediaKey(kind, local),
            queueKey: snapshotQueueKey(local),
            positionMs: action.positionMs ?? local?.positionMs ?? 0,
            playing: action.playing ?? local?.playing ?? false
        });
        setAnchor(
            action.positionMs ?? local?.positionMs ?? 0,
            action.playing ?? local?.playing ?? false
        );
        // 房主应用了别人的 play / pause / seek 之后，共享状态也要跟着更新
        if (deps.isHost()) {
            schedulePush(false);
        }
    }

    function applyMedia(state: PartySharedState): void {
        port.applyShared(state);
        setExpected({
            mediaKey: stateMediaKey(kind, state),
            queueKey: stateQueueKey(state),
            positionMs: state.positionMs,
            playing: state.playing
        });
        setAnchor(state.positionMs, state.playing);
        // 房主应用了别人的切歌 / 换视频：共享状态要跟着更新，新成员才能拿到最新状态
        if (deps.isHost()) {
            schedulePush(false);
        }
    }

    function noteQueueApplied(): void {
        const local = port.getSnapshot();
        setExpected(
            local
                ? {
                      mediaKey: snapshotMediaKey(kind, local),
                      queueKey: snapshotQueueKey(local),
                      positionMs: local.positionMs,
                      playing: local.playing
                  }
                : null
        );
        // 房主应用了别人的队列变化：共享状态要跟着更新
        if (deps.isHost()) {
            schedulePush(false);
        }
    }

    function applySharedState(
        rawState: unknown,
        at?: string | null,
        options: { force?: boolean } = {}
    ): void {
        if (stopped) {
            return;
        }
        const state = normalizeSharedState(kind, rawState);
        if (!state) {
            return;
        }
        const local = port.getSnapshot();
        const target = compensateSharedState(
            state,
            stateAgeMs(at, clock.now())
        );
        if (!options.force && isSameStructure(kind, local, target)) {
            // 队列 / 媒体都一致：只对齐播放状态
            port.applyPlayback({
                playing: target.playing,
                positionMs: needsPositionAlign(
                    local?.positionMs,
                    target.positionMs
                )
                    ? target.positionMs
                    : undefined
            });
        } else {
            port.applyShared(target);
        }
        setExpected({
            mediaKey: stateMediaKey(kind, target),
            queueKey: stateQueueKey(target),
            positionMs: target.positionMs,
            playing: target.playing
        });
        setAnchor(target.positionMs, target.playing);
    }

    function handleSharedState(
        stateRev: number,
        rawState: unknown,
        at?: string | null
    ): void {
        if (stopped || stateRev <= lastKnownRev) {
            return;
        }
        lastKnownRev = stateRev;
        failureRealignStreak = 0;
        if (deps.isHost()) {
            // 房主以自己的本机状态为准。看到的版本比自己上次推送的结构新（上一任房主
            // 留下的状态）时，才在下一次状态变化 / 校准时接管。
            const state = normalizeSharedState(kind, rawState);
            const key = structuralKey(state);
            if (key !== (inFlightKey ?? lastPushedKey)) {
                needsTakeover = true;
            }
            return;
        }
        applySharedState(rawState, at);
    }

    function handleEvent(event: PartyEvent): PartyRemoteAction[] {
        if (stopped) {
            return [];
        }
        // 房间有动静了：播放失败的重试退避重新从头算
        failureRealignStreak = 0;
        const actions = planRemoteEvent(event, {
            selfUserId: deps.selfUserId,
            kind,
            local: port.getSnapshot()
        });
        const passthrough: PartyRemoteAction[] = [];
        for (const action of actions) {
            switch (action.type) {
                case 'playback':
                    applyPlayback({
                        playing: action.playing,
                        positionMs: action.positionMs
                    });
                    break;
                case 'media':
                    applyMedia(action.state);
                    break;
                case 'queue_add':
                    port.applyQueueAdd(action.tracks, action.position);
                    noteQueueApplied();
                    break;
                case 'queue_remove':
                    port.applyQueueRemove(action.entryId);
                    noteQueueApplied();
                    break;
                case 'queue_reorder':
                    port.applyQueueReorder(action.order);
                    noteQueueApplied();
                    break;
                case 'state':
                    // 版本号只是「状态变了」的信号：完整状态由上层通过
                    // `handleSharedState`（长轮询返回的 `room.state`）传进来
                    break;
                case 'chat':
                case 'reaction':
                    passthrough.push(action);
                    break;
            }
        }
        return passthrough;
    }

    function calibrate(): void {
        if (stopped) {
            return;
        }
        const local = port.getSnapshot();
        const now = clock.now();
        if (anchor && anchor.playing && local?.playing) {
            const expectedPosition = anchor.positionMs + (now - anchor.at);
            if (needsPositionAlign(local.positionMs, expectedPosition)) {
                port.applyPlayback({
                    positionMs: clampPositionMs(expectedPosition)
                });
            }
        }
        if (
            deps.isHost() &&
            (needsTakeover ||
                (local?.playing &&
                    now - lastPushAt >= STATE_REFRESH_INTERVAL_MS))
        ) {
            schedulePush(true);
        }
    }

    function clearTimers(): void {
        if (pushTimer !== null) {
            clock.clearTimeout(pushTimer);
            pushTimer = null;
        }
        if (pushRetryTimer !== null) {
            clock.clearTimeout(pushRetryTimer);
            pushRetryTimer = null;
        }
    }

    return {
        start() {
            if (!stopped) {
                return;
            }
            stopped = false;
            last = port.getSnapshot();
            expected = null;
            anchor = null;
            failureRealignStreak = 0;
            unsubscribe = port.subscribe(onLocal);
        },
        stop() {
            stopped = true;
            unsubscribe?.();
            unsubscribe = null;
            clearTimers();
        },
        handleEvent,
        handleSharedState,
        applySharedState,
        notifyHostChanged() {
            if (deps.isHost()) {
                needsTakeover = true;
            }
        },
        calibrate,
        forcePush() {
            return pushState(true);
        },
        pushNow(done) {
            return pushState(true, done);
        },
        announceCurrentMedia() {
            if (stopped || kind !== 'watch') {
                return;
            }
            const snapshot = port.getSnapshot();
            if (!snapshot?.bvid) {
                return;
            }
            expected = null;
            emitVideo(snapshot);
            if (deps.isHost()) {
                schedulePush(false);
            }
        },
        currentSharedState() {
            return sharedStateFromPort(port);
        }
    };
}
