// 频道活动的同步引擎：一起听（listen）与放映厅（watch）各一个实例。
//
// 职责：
//   - 本机变化 → 控制事件（清单变化发整份 `queue_replace`；只有当前项变发 `track`；
//     只有播放/暂停变发 `play`/`pause`；用户拖动进度发 `seek`；自然流逝不发）。
//   - 远端事件 / 快照 → 本机播放器（自己的回声不重复应用，`clientSeq` 乱序丢弃，
//     本机操作后的 3 秒「本机优先窗口」内先不应用别人的控制事件）。
//   - 计时员：排在参加者第一位的人每 10 秒发一次 `tick`（进度按云端时间外推）。
//   - 每 5 秒做一次进度对齐；每次应用远端状态后与之后每 10 秒发一次 `report`。
//
// 播放器的差异都收在 `stageSyncPorts.ts` 的 `StageSyncAdapter` 里。

import type {
    ChannelEvent,
    ChannelReportBody,
    ChannelStageKind,
    ChannelVipSongPolicy,
    QueueReplacePayload,
    StageSnapshot,
    StageState
} from './channelProtocol';
import { projectStagePositionMs } from './channelSelectors';
import { CHANNEL_MAX_QUEUE } from './channelStore';
import type { ChannelConnection, ChannelStageSyncView } from './channelStore';
import {
    createListenStageAdapter,
    createWatchStageAdapter,
    type ListenPlayerLike,
    type StageQueueItem,
    type StageRemoteTarget,
    type StageSyncAdapter
} from './stageSyncPorts';

export const STAGE_STATUS_TOLERANCE_MS = 2500;
export const STAGE_DRIFT_CORRECT_MS = 2500;
export const STAGE_DRIFT_INTERVAL_MS = 5000;
export const STAGE_TICK_INTERVAL_MS = 10_000;
export const STAGE_REPORT_INTERVAL_MS = 10_000;
export const STAGE_LOCAL_PRIORITY_MS = 3000;
export const STAGE_SEEK_THRESHOLD_MS = 2000;
/** 服务端单个活动状态上限：262144 字节（JSON UTF-8）。 */
export const STAGE_STATE_MAX_BYTES = 256 * 1024;
/** VIP 歌曲自动跳过的连续次数窗口：同一个客户端 30 秒内最多连续自动跳过 5 次。 */
export const STAGE_VIP_SKIP_WINDOW_MS = 30_000;
export const STAGE_VIP_SKIP_MAX = 5;

/** 快照里的 VIP 歌曲处理方式缺失 / 非法时按默认的 `skip` 处理。 */
export function normalizeVipSongPolicy(value: unknown): ChannelVipSongPolicy {
    return value === 'trial' ? 'trial' : 'skip';
}

/** 与服务端 `_json_size` 一致：压缩 JSON 的 UTF-8 字节数。 */
export function stageStateJsonBytes(state: {
    kind: ChannelStageKind;
    queue: readonly StageQueueItem[];
    currentUid: string | null;
    positionMs: number;
    playing: boolean;
}): number {
    const json = JSON.stringify({
        kind: state.kind,
        queue: state.queue,
        currentUid: state.currentUid,
        positionMs: state.positionMs,
        playing: state.playing
    });
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(json).length;
    }
    return json.length * 2;
}

export const STAGE_CONTROL_EVENT_TYPES: readonly string[] = [
    'queue_replace',
    'track',
    'play',
    'pause',
    'seek',
    'tick'
];

export type StageControlEventType =
    | 'queue_replace'
    | 'track'
    | 'play'
    | 'pause'
    | 'seek'
    | 'tick';

export type StageSyncEngineDeps = {
    /** 发一条控制事件（控制器负责排队 / 合并）。 */
    sendEvent(type: string, payload: unknown): void;
    /** 发同步上报（控制器负责调 `POST /report`）。 */
    sendReport(body: ChannelReportBody): void;
    /** 本机时间（默认 Date.now）。 */
    now?: () => number;
    /** 云端时间（默认同本机时间）。 */
    getServerNowMs?: () => number;
    /** 一起听用的播放器（默认全局 `useNeteasePlayer`）。 */
    player?: ListenPlayerLike;
    /** 测试可直接注入适配器。 */
    adapter?: StageSyncAdapter;
    /** 一起听：当前频道设置（VIP 歌曲处理方式、仅房主可控制、房主）。每次现场读取。 */
    getChannelSettings?: () => StageChannelSettings | null;
    /** 翻译文案键（提示与播放器里的错误文字用）。 */
    translate?: (key: string, values?: Record<string, unknown>) => string;
    /** 给本机用户弹提示（控制器转给 `deps.notifier.toast`）。 */
    toast?: (key: string, values?: Record<string, unknown>) => void;
};

/** 引擎需要的频道设置子集；缺失 / 非法字段按默认处理。 */
export type StageChannelSettings = {
    vipSongPolicy?: unknown;
    hostOnlyControls?: unknown;
    hostUserId?: unknown;
};

export type StageSnapshotOptions = {
    reset?: boolean;
    serverNowMs?: number;
};

export type StageSyncEngine = {
    attach(myUserId: string): void;
    detach(): void;
    /** 快照更新；首次 / `reset` / `apply` 时直接应用到本机。 */
    onSnapshot(
        stage: StageSnapshot | null,
        options?: StageSnapshotOptions
    ): void;
    onEvent(event: ChannelEvent): void;
    /** 控制器每秒调用一次；`nowMs` 是云端时间。 */
    tick(nowMs: number): void;
    /** 控制器根据当前快照算出的新状态（放映厅清单操作 / 分享本机队列）发出去。 */
    publishState(
        state: StageState,
        options?: { forceQueueReplace?: boolean; applyLocal?: boolean }
    ): boolean;
    /** 本机播放器当前状态（分享本机队列用）。 */
    readLocalState(): StageState | null;
    /** 引擎当前掌握的活动状态（控制器在乐观操作后继续算下一次操作的基础）。 */
    getCurrentState(): StageState | null;
    getSyncView(
        nowServerMs: number,
        connection: ChannelConnection
    ): ChannelStageSyncView;
    getAppliedRev(): number | null;
    isAttached(): boolean;
};

type LocalBaseline = {
    queue: StageQueueItem[];
    queueUids: string[];
    currentUid: string | null;
    positionMs: number;
    playing: boolean;
    error: string | null;
    trial: { startMs: number; endMs: number } | null;
    atMs: number;
};

type DesiredRemote = StageRemoteTarget & { atServerMs: number };

function clampPositionMs(value: number): number {
    if (!Number.isFinite(value)) {
        return 0;
    }
    return Math.max(0, Math.round(value));
}

function uidOf(item: StageQueueItem): string {
    return String((item as { uid?: unknown })?.uid ?? '');
}

function queueUids(queue: readonly StageQueueItem[]): string[] {
    return queue.map(uidOf);
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
    if (a.length !== b.length) {
        return false;
    }
    for (let index = 0; index < a.length; index += 1) {
        if (a[index] !== b[index]) {
            return false;
        }
    }
    return true;
}

function sameQueueUids(
    a: readonly StageQueueItem[],
    b: readonly StageQueueItem[]
): boolean {
    return sameStringArray(queueUids(a), queueUids(b));
}

function baselineFromState(
    state: {
        queue: StageQueueItem[];
        currentUid: string | null;
        positionMs: number;
        playing: boolean;
        error: string | null;
        trial?: { startMs: number; endMs: number } | null;
    },
    atMs: number
): LocalBaseline {
    return {
        queue: state.queue.slice(),
        queueUids: queueUids(state.queue),
        currentUid: state.currentUid,
        positionMs: clampPositionMs(state.positionMs),
        playing: state.playing,
        error: state.error,
        trial: state.trial ?? null,
        atMs
    };
}

function targetFromStage(
    stage: StageSnapshot,
    nowServerMs: number
): StageRemoteTarget | null {
    const state = stage.state;
    if (!state) {
        return null;
    }
    return {
        queue: (state.queue ?? []).slice() as StageQueueItem[],
        currentUid: state.currentUid ?? null,
        positionMs: projectStagePositionMs(stage, nowServerMs),
        playing: state.playing === true
    };
}

function projectDesired(
    desired: DesiredRemote,
    nowServerMs: number
): StageRemoteTarget {
    const elapsed = desired.playing
        ? Math.max(0, nowServerMs - desired.atServerMs)
        : 0;
    return {
        queue: desired.queue,
        currentUid: desired.currentUid,
        positionMs: desired.positionMs + elapsed,
        playing: desired.playing
    };
}

function sameTargetStructure(
    a: {
        queue: readonly StageQueueItem[];
        currentUid: string | null;
        playing: boolean;
    },
    b: {
        queue: readonly StageQueueItem[];
        currentUid: string | null;
        playing: boolean;
    }
): boolean {
    return (
        sameQueueUids(a.queue, b.queue) &&
        a.currentUid === b.currentUid &&
        a.playing === b.playing
    );
}

function isControlEventType(type: string): type is StageControlEventType {
    return STAGE_CONTROL_EVENT_TYPES.includes(type);
}

function payloadRecord(payload: unknown): Record<string, unknown> {
    return payload !== null && typeof payload === 'object'
        ? (payload as Record<string, unknown>)
        : {};
}

function finitePosition(value: unknown): number {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 0;
}

export function createStageSyncEngine(
    kind: ChannelStageKind,
    deps: StageSyncEngineDeps,
    adapter?: StageSyncAdapter
): StageSyncEngine {
    const resolvedAdapter =
        adapter ??
        (kind === 'listen'
            ? createListenStageAdapter(deps.player)
            : createWatchStageAdapter());
    const now = deps.now ?? (() => Date.now());
    const getServerNow = deps.getServerNowMs ?? now;

    let attached = false;
    let myUserId = '';
    let stage: StageSnapshot | null = null;
    let knownQueue: StageQueueItem[] = [];
    let knownCurrentUid: string | null = null;
    let baseline: LocalBaseline | null = null;
    let desiredRemote: DesiredRemote | null = null;
    let pendingPlayerApply = false;
    let appliedRev: number | null = null;
    let applyingRemote = false;
    let unsubscribe: (() => void) | null = null;
    let flushScheduled = false;
    let localPriorityUntil = 0;
    let skippedControlEvents: ChannelEvent[] = [];
    let pendingPriorityReconcile = false;
    let lastTickAt: number | null = null;
    let lastReportAt: number | null = null;
    let lastDriftCorrectionAt: number | null = null;
    let lastAppliedClientSeq = new Map<string, number>();
    /** 本机自动跳过的时刻（用于「30 秒内最多连续自动跳过 5 次」的保护）。 */
    let vipSkipTimes: number[] = [];
    /** 已经提示过「仅房主可控制」的那一首，避免每次状态变化重复弹。 */
    let hostOnlyNotifiedUid: string | null = null;

    function resetState(): void {
        stage = null;
        knownQueue = [];
        knownCurrentUid = null;
        baseline = null;
        desiredRemote = null;
        pendingPlayerApply = false;
        appliedRev = null;
        applyingRemote = false;
        flushScheduled = false;
        localPriorityUntil = 0;
        skippedControlEvents = [];
        pendingPriorityReconcile = false;
        lastTickAt = null;
        lastReportAt = null;
        lastDriftCorrectionAt = null;
        lastAppliedClientSeq = new Map();
        vipSkipTimes = [];
        hostOnlyNotifiedUid = null;
    }

    function isPriorityActive(nowLocal: number): boolean {
        return localPriorityUntil > 0 && nowLocal < localPriorityUntil;
    }

    function markLocalPriority(nowLocal: number): void {
        localPriorityUntil = nowLocal + STAGE_LOCAL_PRIORITY_MS;
    }

    function scheduleFlush(): void {
        if (!attached || flushScheduled) {
            return;
        }
        flushScheduled = true;
        const run = () => {
            flushScheduled = false;
            try {
                flushLocal();
            } catch (error: unknown) {
                console.error('[channel] stage flush failed:', error);
            }
        };
        if (typeof queueMicrotask === 'function') {
            queueMicrotask(run);
        } else {
            void Promise.resolve().then(run);
        }
    }

    function localMatchesTarget(
        target: StageRemoteTarget,
        nowServerMs: number
    ): boolean {
        const local = resolvedAdapter.readLocal(knownQueue, myUserId);
        if (!local) {
            if (!desiredRemote) {
                return false;
            }
            const desired = projectDesired(desiredRemote, nowServerMs);
            return (
                sameTargetStructure(desired, target) &&
                Math.abs(desired.positionMs - target.positionMs) <=
                    STAGE_STATUS_TOLERANCE_MS
            );
        }
        if (!sameQueueUids(local.queue, target.queue)) {
            return false;
        }
        if (local.currentUid !== target.currentUid) {
            return false;
        }
        if (local.playing !== target.playing) {
            return false;
        }
        return (
            Math.abs(local.positionMs - target.positionMs) <=
            STAGE_STATUS_TOLERANCE_MS
        );
    }

    function queueReplaceBytes(
        queue: readonly StageQueueItem[],
        currentUid: string | null,
        positionMs: number,
        playing: boolean
    ): number {
        return stageStateJsonBytes({
            kind,
            queue,
            currentUid,
            positionMs: clampPositionMs(positionMs),
            playing
        });
    }

    function applyToPlayer(
        target: StageRemoteTarget,
        nowLocal: number
    ): boolean {
        const normalized: StageRemoteTarget = {
            queue: target.queue.slice(),
            currentUid: target.currentUid,
            positionMs: clampPositionMs(target.positionMs),
            playing: target.playing
        };
        knownQueue = normalized.queue;
        knownCurrentUid = normalized.currentUid;
        desiredRemote = { ...normalized, atServerMs: getServerNow() };
        baseline = baselineFromState(
            {
                queue: normalized.queue,
                currentUid: normalized.currentUid,
                positionMs: normalized.positionMs,
                playing: normalized.playing,
                error: null,
                trial: null
            },
            nowLocal
        );
        if (!resolvedAdapter.hasPlayer()) {
            pendingPlayerApply = true;
            return false;
        }
        pendingPlayerApply = false;
        applyingRemote = true;
        try {
            resolvedAdapter.applyRemote(normalized);
        } finally {
            applyingRemote = false;
        }
        // 基线以播放器实际到达的位置为准（例如 seek 到 0 / 被加载器夹紧）
        const after = resolvedAdapter.readLocal(knownQueue, myUserId);
        if (after) {
            baseline = baselineFromState(
                {
                    queue: after.queue,
                    currentUid: after.currentUid,
                    positionMs: after.positionMs,
                    playing: normalized.playing,
                    error: after.error,
                    trial: after.trial
                },
                nowLocal
            );
        }
        return true;
    }

    function emitReport(nowServerMs: number): void {
        if (appliedRev === null) {
            return;
        }
        // 没有真实播放器 / 远端状态还没应用完成时不能上报，否则服务端会误判已同步
        if (!resolvedAdapter.hasPlayer() || pendingPlayerApply) {
            return;
        }
        const local = resolvedAdapter.readLocal(knownQueue, myUserId);
        if (!local) {
            return;
        }
        lastReportAt = nowServerMs;
        deps.sendReport({
            stage: kind,
            rev: appliedRev,
            positionMs: clampPositionMs(local.positionMs),
            playing: local.playing
        });
    }

    function publishControl(
        type: StageControlEventType,
        payload: unknown,
        nowLocal: number
    ): void {
        deps.sendEvent(type, payload);
        markLocalPriority(nowLocal);
    }

    function translateText(
        key: string,
        values?: Record<string, unknown>
    ): string {
        if (deps.translate) {
            return String(deps.translate(key, values));
        }
        return key;
    }

    function showToast(key: string, values?: Record<string, unknown>): void {
        deps.toast?.(key, values);
    }

    function readChannelSettings(): {
        vipSongPolicy: ChannelVipSongPolicy;
        hostOnlyControls: boolean;
        hostUserId: string;
    } {
        const raw = deps.getChannelSettings?.() ?? null;
        return {
            vipSongPolicy: normalizeVipSongPolicy(raw?.vipSongPolicy),
            hostOnlyControls: raw?.hostOnlyControls === true,
            hostUserId:
                typeof raw?.hostUserId === 'string' ? raw.hostUserId : ''
        };
    }

    function canSendControl(settings: {
        hostOnlyControls: boolean;
        hostUserId: string;
    }): boolean {
        return (
            !settings.hostOnlyControls ||
            (settings.hostUserId !== '' && settings.hostUserId === myUserId)
        );
    }

    function trackTitle(
        queue: readonly StageQueueItem[],
        uid: string | null
    ): string {
        if (!uid) {
            return '';
        }
        const item = queue.find((entry) => uidOf(entry) === uid);
        if (!item) {
            return '';
        }
        const record = item as { title?: unknown; name?: unknown };
        if (typeof record.title === 'string' && record.title !== '') {
            return record.title;
        }
        return typeof record.name === 'string' ? record.name : '';
    }

    /** 频道当前曲目：本机优先窗口里最近应用的目标比可能滞后的快照新。 */
    function currentBaseTarget(
        nowLocal: number,
        nowServerMs: number
    ): StageRemoteTarget | null {
        const stageTarget = stage ? targetFromStage(stage, nowServerMs) : null;
        const desired = desiredRemote
            ? projectDesired(desiredRemote, nowServerMs)
            : null;
        return isPriorityActive(nowLocal)
            ? (desired ?? stageTarget)
            : (stageTarget ?? desired);
    }

    function pruneVipSkipTimes(nowLocal: number): void {
        vipSkipTimes = vipSkipTimes.filter(
            (atMs) => nowLocal - atMs < STAGE_VIP_SKIP_WINDOW_MS
        );
    }

    function notifyHostOnly(uid: string): void {
        if (hostOnlyNotifiedUid === uid) {
            return;
        }
        hostOnlyNotifiedUid = uid;
        showToast('view.channel.core.vip_skip_host_only');
    }

    function snapBackPausedTo(
        queue: StageQueueItem[],
        currentUid: string,
        positionMs: number,
        errorText: string | null,
        nowLocal: number,
        nowServerMs: number
    ): void {
        const snap: StageRemoteTarget = {
            queue,
            currentUid,
            positionMs,
            playing: false
        };
        knownQueue = queue.slice();
        knownCurrentUid = currentUid;
        desiredRemote = { ...snap, atServerMs: getServerNow() };
        baseline = baselineFromState(
            {
                queue,
                currentUid,
                positionMs,
                playing: false,
                error: errorText,
                trial: null
            },
            nowLocal
        );
        applyingRemote = true;
        try {
            if (resolvedAdapter.snapBackPaused) {
                resolvedAdapter.snapBackPaused(snap, errorText);
            } else {
                resolvedAdapter.applyRemote(snap);
            }
        } finally {
            applyingRemote = false;
        }
        emitReport(nowServerMs);
    }

    /**
     * `skip`（默认）：本机无法完整播放频道当前曲目时，发布 `track` 跳到频道
     * 清单里当前曲目的下一条（到末尾回到第一条）；清单只有这一首时发布
     * `pause`。同一个客户端 30 秒内最多连续自动跳过 5 次。
     */
    function autoSkipUnplayable(
        nowLocal: number,
        nowServerMs: number,
        errorText: string | null
    ): void {
        const base = currentBaseTarget(nowLocal, nowServerMs);
        const queue = base?.queue ?? baseline?.queue ?? [];
        const currentUid = base?.currentUid ?? baseline?.currentUid ?? null;
        if (!currentUid) {
            return;
        }
        const positionMs = base ? base.positionMs : (baseline?.positionMs ?? 0);
        const title = trackTitle(queue, currentUid);
        pruneVipSkipTimes(nowLocal);
        if (vipSkipTimes.length >= STAGE_VIP_SKIP_MAX) {
            snapBackPausedTo(
                queue,
                currentUid,
                positionMs,
                errorText,
                nowLocal,
                nowServerMs
            );
            showToast('view.channel.core.vip_skip_stopped');
            return;
        }
        if (queue.length <= 1) {
            const pausePositionMs = clampPositionMs(positionMs);
            publishControl('pause', { positionMs: pausePositionMs }, nowLocal);
            snapBackPausedTo(
                queue,
                currentUid,
                pausePositionMs,
                errorText,
                nowLocal,
                nowServerMs
            );
            showToast('view.channel.core.vip_trial_unavailable', { title });
            return;
        }
        const currentIndex = queue.findIndex(
            (item) => uidOf(item) === currentUid
        );
        const nextIndex =
            currentIndex >= 0 ? (currentIndex + 1) % queue.length : 0;
        const nextUid = uidOf(queue[nextIndex]);
        vipSkipTimes.push(nowLocal);
        publishControl('track', { uid: nextUid, positionMs: 0 }, nowLocal);
        const nextTarget: StageRemoteTarget = {
            queue: queue.slice(),
            currentUid: nextUid,
            positionMs: 0,
            playing: base?.playing === true
        };
        applyToPlayer(nextTarget, nowLocal);
        emitReport(nowServerMs);
        showToast('view.channel.core.vip_skipped', { title });
    }

    function handleTrialEnded(
        ended: { uid: string | null },
        nowLocal: number,
        nowServerMs: number
    ): boolean {
        const base = currentBaseTarget(nowLocal, nowServerMs);
        const queue = base?.queue ?? baseline?.queue ?? [];
        const currentUid = base?.currentUid ?? baseline?.currentUid ?? null;
        if (!currentUid) {
            return false;
        }
        if (ended.uid && ended.uid !== currentUid) {
            // 频道已经切到别的曲目：这是过期通知，交给正常同步流程
            return false;
        }
        const title = trackTitle(queue, currentUid);
        const settings = readChannelSettings();
        if (settings.vipSongPolicy === 'skip') {
            if (canSendControl(settings)) {
                autoSkipUnplayable(
                    nowLocal,
                    nowServerMs,
                    baseline?.error ?? null
                );
                return true;
            }
            notifyHostOnly(currentUid);
        }
        const positionMs = base ? base.positionMs : (baseline?.positionMs ?? 0);
        const messageKey = 'view.channel.core.vip_trial_paused';
        const errorText = translateText(messageKey, { title });
        snapBackPausedTo(
            queue,
            currentUid,
            positionMs,
            errorText,
            nowLocal,
            nowServerMs
        );
        showToast(messageKey, { title });
        return true;
    }

    function handleUnplayable(
        nowLocal: number,
        nowServerMs: number,
        errorOverride?: string | null
    ): void {
        const base = currentBaseTarget(nowLocal, nowServerMs);
        const queue = base?.queue ?? baseline?.queue ?? [];
        const currentUid = base?.currentUid ?? baseline?.currentUid ?? null;
        if (!currentUid) {
            return;
        }
        const positionMs = base ? base.positionMs : (baseline?.positionMs ?? 0);
        const errorText =
            errorOverride ??
            resolvedAdapter.readLocal(knownQueue, myUserId)?.error ??
            baseline?.error ??
            null;
        const title = trackTitle(queue, currentUid);
        const settings = readChannelSettings();
        if (settings.vipSongPolicy === 'skip') {
            if (!canSendControl(settings)) {
                // 发不出控制事件：退回「试听后暂停」行为并提示原因
                notifyHostOnly(currentUid);
                snapBackPausedTo(
                    queue,
                    currentUid,
                    positionMs,
                    errorText,
                    nowLocal,
                    nowServerMs
                );
                return;
            }
            autoSkipUnplayable(nowLocal, nowServerMs, errorText);
            return;
        }
        // `trial`：完全没有播放地址时和原来一样立即拉回当前曲目并暂停、显示原因
        showToast('view.channel.core.vip_trial_unavailable', { title });
        snapBackPausedTo(
            queue,
            currentUid,
            positionMs,
            errorText,
            nowLocal,
            nowServerMs
        );
    }

    function flushLocal(): void {
        if (!attached) {
            return;
        }
        const nowLocal = now();
        const nowServerMs = getServerNow();
        const local = resolvedAdapter.readLocal(knownQueue, myUserId);
        if (!local) {
            return;
        }
        if (applyingRemote) {
            return;
        }
        if (!baseline) {
            baseline = baselineFromState(local, nowLocal);
        }
        if (kind === 'listen') {
            const trialEnded = resolvedAdapter.consumeTrialEnded?.() ?? null;
            if (
                trialEnded &&
                handleTrialEnded(trialEnded, nowLocal, nowServerMs)
            ) {
                return;
            }
        }
        const unplayable = resolvedAdapter.consumeUnplayable?.() ?? null;
        if (unplayable) {
            handleUnplayable(nowLocal, nowServerMs, unplayable.error);
            return;
        }
        if (local.loading) {
            // 加载 / 缓冲中的中间状态不发布，等最终状态的通知
            return;
        }
        if (kind === 'listen' && local.error) {
            const errorChanged = local.error !== baseline.error;
            const skippedWithError =
                local.currentUid !== baseline.currentUid &&
                local.currentUid !== null;
            if (errorChanged || skippedWithError) {
                handleUnplayable(nowLocal, nowServerMs, local.error);
                return;
            }
        }
        // 本机状态已经等于远端目标（例如放映厅页面挂载时自己 applyState 产生的
        // 播放 / 暂停 / 进度回声）：刷新基线但不发布任何控制事件。
        const remoteTruth = desiredRemote
            ? projectDesired(desiredRemote, nowServerMs)
            : stage?.state
              ? targetFromStage(stage, nowServerMs)
              : null;
        const channelCurrentUid =
            remoteTruth?.currentUid ??
            stage?.state?.currentUid ??
            knownCurrentUid;
        if (
            kind === 'listen' &&
            local.trial &&
            local.currentUid !== null &&
            local.currentUid === channelCurrentUid
        ) {
            const settings = readChannelSettings();
            // 已经在播的试听不因设置从 trial 改成 skip 而回溯改动（以之后的新情况为准）
            const alreadyPlayingTrial = baseline?.trial != null;
            if (settings.vipSongPolicy === 'skip' && !alreadyPlayingTrial) {
                if (!canSendControl(settings)) {
                    // 房主开了「仅房主可控制」：本机发不出跳过事件，
                    // 退回试听后暂停行为（允许先播试听片段）并提示。
                    notifyHostOnly(local.currentUid);
                    baseline = baselineFromState(local, nowLocal);
                    return;
                }
                autoSkipUnplayable(nowLocal, nowServerMs, null);
                return;
            }
            // `trial`（或已经在播的试听）：允许本机播放试听片段，
            // 等它播完自动换歌时再拉回暂停
        }
        if (
            remoteTruth &&
            local.currentUid === remoteTruth.currentUid &&
            local.playing === remoteTruth.playing &&
            sameQueueUids(local.queue, remoteTruth.queue) &&
            (local.trial ||
                Math.abs(local.positionMs - remoteTruth.positionMs) <=
                    STAGE_STATUS_TOLERANCE_MS)
        ) {
            baseline = baselineFromState(local, nowLocal);
            return;
        }
        const prev = baseline;
        const nextUids = queueUids(local.queue);
        if (!sameStringArray(prev.queueUids, nextUids)) {
            if (
                local.queue.length > CHANNEL_MAX_QUEUE ||
                queueReplaceBytes(
                    local.queue,
                    local.currentUid,
                    local.positionMs,
                    local.playing
                ) > STAGE_STATE_MAX_BYTES
            ) {
                // 清单太大：不发送也不推进基线，等用户调整后重试
                return;
            }
            publishControl(
                'queue_replace',
                {
                    queue: local.queue,
                    currentUid: local.currentUid,
                    positionMs: clampPositionMs(local.positionMs),
                    playing: local.playing
                },
                nowLocal
            );
            baseline = baselineFromState(local, nowLocal);
            return;
        }
        if (local.currentUid !== prev.currentUid) {
            if (local.playing !== prev.playing) {
                if (
                    local.queue.length <= CHANNEL_MAX_QUEUE &&
                    queueReplaceBytes(
                        local.queue,
                        local.currentUid,
                        local.positionMs,
                        local.playing
                    ) <= STAGE_STATE_MAX_BYTES
                ) {
                    publishControl(
                        'queue_replace',
                        {
                            queue: local.queue,
                            currentUid: local.currentUid,
                            positionMs: clampPositionMs(local.positionMs),
                            playing: local.playing
                        },
                        nowLocal
                    );
                    baseline = baselineFromState(local, nowLocal);
                    return;
                }
                return;
            }
            if (local.currentUid) {
                publishControl(
                    'track',
                    {
                        uid: local.currentUid,
                        positionMs: clampPositionMs(local.positionMs)
                    },
                    nowLocal
                );
            }
            baseline = baselineFromState(local, nowLocal);
            return;
        }
        if (local.playing !== prev.playing) {
            publishControl(
                local.playing ? 'play' : 'pause',
                { positionMs: clampPositionMs(local.positionMs) },
                nowLocal
            );
            baseline = baselineFromState(local, nowLocal);
            return;
        }
        if (
            kind === 'listen' &&
            local.trial &&
            local.currentUid === prev.currentUid &&
            local.playing === prev.playing &&
            sameStringArray(prev.queueUids, nextUids)
        ) {
            // 试听从试听起点开始播，进度本来就会和频道里的完整版有偏差：
            // 不能当成用户拖动进度发给所有人。
            baseline = baselineFromState(local, nowLocal);
            return;
        }
        const expectedPosition =
            prev.positionMs +
            (prev.playing ? Math.max(0, nowLocal - prev.atMs) : 0);
        if (
            Math.abs(local.positionMs - expectedPosition) >
            STAGE_SEEK_THRESHOLD_MS
        ) {
            publishControl(
                'seek',
                { positionMs: clampPositionMs(local.positionMs) },
                nowLocal
            );
            baseline = baselineFromState(local, nowLocal);
            return;
        }
        baseline = baselineFromState(local, nowLocal);
    }

    function handlePlayerRegistration(): void {
        if (!attached) {
            return;
        }
        const nowLocal = now();
        const nowServerMs = getServerNow();
        if (!resolvedAdapter.hasPlayer()) {
            pendingPlayerApply = desiredRemote !== null;
            return;
        }
        // 注册后的第一次处理必须优先把已保存的远端状态应用到播放器；
        // 播放器里残留的旧内容不能覆盖频道状态。只有注册完成之后的明确变化
        // 才会走 flushLocal 当作本机换视频发布。
        if (desiredRemote) {
            const desired = projectDesired(desiredRemote, nowServerMs);
            applyToPlayer(desired, nowLocal);
            pendingPlayerApply = false;
            emitReport(nowServerMs);
            return;
        }
        const local = resolvedAdapter.readLocal(knownQueue, myUserId);
        pendingPlayerApply = false;
        if (local) {
            baseline = baselineFromState(local, nowLocal);
        }
    }

    function applyRemoteEvent(
        event: ChannelEvent,
        nowServerMs: number
    ): boolean {
        const type = event.type;
        if (type === 'tick') {
            return false;
        }
        const payload = payloadRecord(event.payload);
        const elapsed = (playing: boolean): number =>
            playing ? Math.max(0, nowServerMs - Number(event.atMs || 0)) : 0;
        // 同一批事件里前一条已经改过状态：以最近应用的远端状态为基准，
        // 不要退回还没更新快照的旧状态。
        let queue = (
            desiredRemote?.queue ??
            stage?.state?.queue ??
            knownQueue
        ).slice() as StageQueueItem[];
        let currentUid =
            desiredRemote?.currentUid ??
            stage?.state?.currentUid ??
            knownCurrentUid;
        let playing = desiredRemote?.playing ?? stage?.state?.playing ?? false;
        let positionMs = 0;

        if (type === 'queue_replace') {
            const replace = payload as Partial<QueueReplacePayload>;
            queue = Array.isArray(replace.queue)
                ? (replace.queue.slice() as StageQueueItem[])
                : [];
            currentUid = replace.currentUid ?? null;
            playing = replace.playing === true;
            positionMs = finitePosition(replace.positionMs) + elapsed(playing);
        } else if (type === 'track') {
            const uid = String(payload.uid ?? '');
            if (!uid || !queue.some((item) => uidOf(item) === uid)) {
                return false;
            }
            currentUid = uid;
            positionMs = finitePosition(payload.positionMs) + elapsed(playing);
        } else if (type === 'play') {
            playing = true;
            positionMs = finitePosition(payload.positionMs) + elapsed(true);
        } else if (type === 'pause') {
            playing = false;
            positionMs = finitePosition(payload.positionMs);
        } else if (type === 'seek') {
            positionMs = finitePosition(payload.positionMs) + elapsed(playing);
        } else {
            return false;
        }

        const target: StageRemoteTarget = {
            queue,
            currentUid,
            positionMs,
            playing
        };
        applyToPlayer(target, now());
        return true;
    }

    function hasDeferredRemote(): boolean {
        return pendingPriorityReconcile || skippedControlEvents.length > 0;
    }

    function reconcileAfterPriority(
        nowLocal: number,
        nowServerMs: number
    ): void {
        const skipped = skippedControlEvents;
        skippedControlEvents = [];
        pendingPriorityReconcile = false;
        const hadDeferred = skipped.length > 0;
        skipped.sort((left, right) => left.seq - right.seq);
        for (const event of skipped) {
            if (event.clientSeq !== null && event.clientSeq !== undefined) {
                const previous =
                    lastAppliedClientSeq.get(event.fromUserId) ?? 0;
                if (event.clientSeq > previous) {
                    lastAppliedClientSeq.set(event.fromUserId, event.clientSeq);
                }
            }
        }
        if (stage?.state) {
            const target = targetFromStage(stage, nowServerMs);
            if (!target) {
                return;
            }
            if (!localMatchesTarget(target, nowServerMs)) {
                applyToPlayer(target, nowLocal);
            } else {
                desiredRemote = { ...target, atServerMs: nowServerMs };
            }
            appliedRev = stage.rev;
            emitReport(nowServerMs);
            return;
        }
        if (!hadDeferred) {
            return;
        }
        for (const event of skipped) {
            applyRemoteEvent(event, nowServerMs);
        }
        emitReport(nowServerMs);
    }

    function performDriftCorrection(
        nowLocal: number,
        nowServerMs: number
    ): boolean {
        if (!stage?.state) {
            return false;
        }
        const local = resolvedAdapter.readLocal(knownQueue, myUserId);
        if (!local || local.loading) {
            return false;
        }
        if (kind === 'listen' && (local.error || local.trial)) {
            return false;
        }
        if (local.currentUid !== stage.state.currentUid) {
            return false;
        }
        if (
            !sameQueueUids(local.queue, stage.state.queue as StageQueueItem[])
        ) {
            return false;
        }
        const projected = projectStagePositionMs(stage, nowServerMs);
        if (Math.abs(local.positionMs - projected) <= STAGE_DRIFT_CORRECT_MS) {
            return false;
        }
        const target: StageRemoteTarget = {
            queue: local.queue,
            currentUid: local.currentUid,
            positionMs: projected,
            playing: local.playing
        };
        const positionMs = clampPositionMs(projected);
        baseline = baselineFromState(
            {
                queue: local.queue,
                currentUid: local.currentUid,
                positionMs,
                playing: local.playing,
                error: local.error,
                trial: null
            },
            nowLocal
        );
        applyingRemote = true;
        try {
            resolvedAdapter.applyRemote({
                ...target,
                positionMs
            });
        } finally {
            applyingRemote = false;
        }
        const after = resolvedAdapter.readLocal(knownQueue, myUserId);
        if (after) {
            baseline = baselineFromState(
                {
                    queue: after.queue,
                    currentUid: after.currentUid,
                    positionMs: after.positionMs,
                    playing: local.playing,
                    error: after.error,
                    trial: after.trial
                },
                nowLocal
            );
        }
        return true;
    }

    function publishState(
        state: StageState,
        options: { forceQueueReplace?: boolean; applyLocal?: boolean } = {}
    ): boolean {
        if (!attached) {
            return false;
        }
        const nowLocal = now();
        const nowServerMs = getServerNow();
        const target: StageRemoteTarget = {
            queue: (state.queue ?? []).slice() as StageQueueItem[],
            currentUid: state.currentUid ?? null,
            positionMs: clampPositionMs(state.positionMs),
            playing: state.playing === true
        };
        const prev = baseline;
        const uids = queueUids(target.queue);
        let type: StageControlEventType | null = null;
        if (
            options.forceQueueReplace ||
            !prev ||
            !sameStringArray(prev.queueUids, uids)
        ) {
            type = 'queue_replace';
        } else if (target.currentUid !== prev.currentUid) {
            if (target.playing !== prev.playing) {
                type = 'queue_replace';
            } else {
                type = 'track';
            }
        } else if (target.playing !== prev.playing) {
            type = target.playing ? 'play' : 'pause';
        } else {
            const expectedPosition =
                prev.positionMs +
                (prev.playing ? Math.max(0, nowLocal - prev.atMs) : 0);
            if (
                Math.abs(target.positionMs - expectedPosition) >
                STAGE_SEEK_THRESHOLD_MS
            ) {
                type = 'seek';
            }
        }
        if (
            type === 'queue_replace' &&
            (target.queue.length > CHANNEL_MAX_QUEUE ||
                queueReplaceBytes(
                    target.queue,
                    target.currentUid,
                    target.positionMs,
                    target.playing
                ) > STAGE_STATE_MAX_BYTES)
        ) {
            return false;
        }
        if (type) {
            let payload: unknown;
            if (type === 'queue_replace') {
                payload = {
                    queue: target.queue,
                    currentUid: target.currentUid,
                    positionMs: target.positionMs,
                    playing: target.playing
                };
            } else if (type === 'track') {
                payload = {
                    uid: target.currentUid,
                    positionMs: target.positionMs
                };
            } else {
                payload = { positionMs: target.positionMs };
            }
            publishControl(type, payload, nowLocal);
        }
        knownQueue = target.queue.slice();
        knownCurrentUid = target.currentUid;
        desiredRemote = { ...target, atServerMs: nowServerMs };
        baseline = baselineFromState(
            {
                queue: target.queue,
                currentUid: target.currentUid,
                positionMs: target.positionMs,
                playing: target.playing,
                error: null,
                trial: null
            },
            nowLocal
        );
        if (options.applyLocal !== false) {
            const local = resolvedAdapter.readLocal(knownQueue, myUserId);
            const localMatches =
                local !== null &&
                sameQueueUids(local.queue, target.queue) &&
                local.currentUid === target.currentUid &&
                local.playing === target.playing &&
                Math.abs(local.positionMs - target.positionMs) <= 500;
            if (!resolvedAdapter.hasPlayer()) {
                pendingPlayerApply = true;
            } else if (!localMatches) {
                applyingRemote = true;
                try {
                    resolvedAdapter.applyRemote(target);
                } finally {
                    applyingRemote = false;
                }
            }
        }
        return type !== null;
    }

    return {
        attach(userId: string) {
            unsubscribe?.();
            resetState();
            attached = true;
            myUserId = String(userId ?? '');
            unsubscribe = resolvedAdapter.subscribeLocal((reason) => {
                if (!attached) {
                    return;
                }
                if (reason === 'player') {
                    handlePlayerRegistration();
                } else {
                    scheduleFlush();
                }
            });
        },
        detach() {
            attached = false;
            unsubscribe?.();
            unsubscribe = null;
            resetState();
        },
        onSnapshot(stageSnapshot: StageSnapshot | null, options = {}) {
            if (!attached) {
                return;
            }
            const nowLocal = now();
            const nowServerMs = options.serverNowMs ?? getServerNow();
            if (!stageSnapshot) {
                stage = null;
                return;
            }
            const reset = options.reset === true;
            if (
                !reset &&
                appliedRev !== null &&
                stageSnapshot.rev < appliedRev
            ) {
                return;
            }
            stage = stageSnapshot;
            const force = reset || appliedRev === null;
            const target = targetFromStage(stageSnapshot, nowServerMs);
            if (force) {
                if (target) {
                    applyToPlayer(target, nowLocal);
                    appliedRev = stageSnapshot.rev;
                    emitReport(nowServerMs);
                } else {
                    knownQueue = [];
                    knownCurrentUid = null;
                    appliedRev = stageSnapshot.rev;
                    const local = resolvedAdapter.readLocal(
                        knownQueue,
                        myUserId
                    );
                    baseline = local
                        ? baselineFromState(local, nowLocal)
                        : baseline;
                }
                return;
            }
            if (stageSnapshot.rev === appliedRev) {
                if (target && !isPriorityActive(nowLocal)) {
                    knownQueue = target.queue.slice();
                    knownCurrentUid = target.currentUid;
                    desiredRemote = {
                        ...target,
                        atServerMs: nowServerMs
                    };
                }
                return;
            }
            // rev 增大了
            if (!target) {
                appliedRev = stageSnapshot.rev;
                knownQueue = [];
                knownCurrentUid = null;
                return;
            }
            if (localMatchesTarget(target, nowServerMs)) {
                desiredRemote = { ...target, atServerMs: nowServerMs };
                knownQueue = target.queue.slice();
                knownCurrentUid = target.currentUid;
                appliedRev = stageSnapshot.rev;
                emitReport(nowServerMs);
                return;
            }
            if (isPriorityActive(nowLocal)) {
                pendingPriorityReconcile = true;
                return;
            }
            applyToPlayer(target, nowLocal);
            appliedRev = stageSnapshot.rev;
            emitReport(nowServerMs);
        },
        onEvent(event: ChannelEvent) {
            if (!attached) {
                return;
            }
            if (event.stage !== kind) {
                return;
            }
            if (!isControlEventType(event.type)) {
                return;
            }
            // 自己的回声不重复应用
            if (event.fromUserId === myUserId) {
                return;
            }
            const clientSeq = event.clientSeq;
            if (clientSeq !== null && clientSeq !== undefined) {
                const previous =
                    lastAppliedClientSeq.get(event.fromUserId) ?? 0;
                if (clientSeq <= previous) {
                    return;
                }
            }
            const nowLocal = now();
            const nowServerMs = getServerNow();
            if (isPriorityActive(nowLocal)) {
                if (
                    !skippedControlEvents.some(
                        (entry) => entry.seq === event.seq
                    )
                ) {
                    skippedControlEvents.push(event);
                }
                return;
            }
            const applied = applyRemoteEvent(event, nowServerMs);
            if (applied) {
                if (clientSeq !== null && clientSeq !== undefined) {
                    lastAppliedClientSeq.set(event.fromUserId, clientSeq);
                }
                emitReport(nowServerMs);
            }
        },
        tick(nowMs: number) {
            if (!attached) {
                return;
            }
            const nowLocal = now();
            const nowServerMs = Number.isFinite(nowMs) ? nowMs : getServerNow();
            if (localPriorityUntil > 0 && nowLocal >= localPriorityUntil) {
                localPriorityUntil = 0;
                if (hasDeferredRemote()) {
                    reconcileAfterPriority(nowLocal, nowServerMs);
                }
            }
            if (
                lastDriftCorrectionAt === null ||
                nowServerMs - lastDriftCorrectionAt >= STAGE_DRIFT_INTERVAL_MS
            ) {
                if (!isPriorityActive(nowLocal) && stage?.state) {
                    performDriftCorrection(nowLocal, nowServerMs);
                    lastDriftCorrectionAt = nowServerMs;
                }
            }
            if (lastTickAt === null) {
                lastTickAt = nowServerMs;
            } else if (nowServerMs - lastTickAt >= STAGE_TICK_INTERVAL_MS) {
                lastTickAt = nowServerMs;
                if (
                    stage?.state?.playing &&
                    stage.participants[0] === myUserId
                ) {
                    deps.sendEvent('tick', {
                        positionMs: clampPositionMs(
                            projectStagePositionMs(stage, nowServerMs)
                        )
                    });
                }
            }
            if (stage?.state && appliedRev !== null) {
                if (lastReportAt === null) {
                    emitReport(nowServerMs);
                } else if (
                    nowServerMs - lastReportAt >=
                    STAGE_REPORT_INTERVAL_MS
                ) {
                    emitReport(nowServerMs);
                }
            }
        },
        publishState,
        readLocalState() {
            const local = resolvedAdapter.readLocal(knownQueue, myUserId);
            if (!local) {
                return null;
            }
            return {
                kind,
                queue: local.queue.slice() as StageState['queue'],
                currentUid: local.currentUid,
                positionMs: clampPositionMs(local.positionMs),
                playing: local.playing
            };
        },
        getCurrentState() {
            if (!attached) {
                return null;
            }
            const nowServerMs = getServerNow();
            if (desiredRemote) {
                const projected = projectDesired(desiredRemote, nowServerMs);
                return {
                    kind,
                    queue: projected.queue.slice() as StageState['queue'],
                    currentUid: projected.currentUid,
                    positionMs: clampPositionMs(projected.positionMs),
                    playing: projected.playing
                };
            }
            if (stage?.state) {
                const target = targetFromStage(stage, nowServerMs);
                if (target) {
                    return {
                        kind,
                        queue: target.queue.slice() as StageState['queue'],
                        currentUid: target.currentUid,
                        positionMs: clampPositionMs(target.positionMs),
                        playing: target.playing
                    };
                }
                return {
                    kind,
                    queue: (stage.state.queue ?? []) as StageState['queue'],
                    currentUid: stage.state.currentUid ?? null,
                    positionMs: clampPositionMs(stage.state.positionMs),
                    playing: stage.state.playing === true
                };
            }
            return null;
        },
        getSyncView(
            nowServerMs: number,
            connection: ChannelConnection
        ): ChannelStageSyncView {
            if (!attached || !stage?.state) {
                return {
                    status: connection === 'online' ? 'synced' : 'reconnecting',
                    driftMs: null
                };
            }
            if (pendingPlayerApply || !resolvedAdapter.hasPlayer()) {
                return {
                    status:
                        connection === 'online' ? 'syncing' : 'reconnecting',
                    driftMs: null
                };
            }
            const local = resolvedAdapter.readLocal(knownQueue, myUserId);
            const stageState = stage.state;
            const projected = projectStagePositionMs(stage, nowServerMs);
            let driftMs: number | null = null;
            let structurallyComparable = false;
            let playingMatches = false;
            if (local) {
                const sameQueue = sameQueueUids(
                    local.queue,
                    stageState.queue as StageQueueItem[]
                );
                const sameCurrent = local.currentUid === stageState.currentUid;
                playingMatches = local.playing === stageState.playing;
                if (sameQueue && sameCurrent) {
                    driftMs = Math.round(local.positionMs - projected);
                    structurallyComparable = true;
                }
            }
            const versionMatch =
                appliedRev !== null && appliedRev === stage.rev;
            if (connection !== 'online') {
                return { status: 'reconnecting', driftMs };
            }
            const synced =
                Boolean(local) &&
                versionMatch &&
                structurallyComparable &&
                playingMatches &&
                driftMs !== null &&
                Math.abs(driftMs) <= STAGE_STATUS_TOLERANCE_MS;
            return {
                status: synced ? 'synced' : 'syncing',
                driftMs
            };
        },
        getAppliedRev() {
            return appliedRev;
        },
        isAttached() {
            return attached;
        }
    };
}

export function createListenStageSync(
    deps: StageSyncEngineDeps
): StageSyncEngine {
    return createStageSyncEngine(
        'listen',
        deps,
        deps.adapter ?? createListenStageAdapter(deps.player)
    );
}

export function createWatchStageSync(
    deps: StageSyncEngineDeps
): StageSyncEngine {
    return createStageSyncEngine(
        'watch',
        deps,
        deps.adapter ?? createWatchStageAdapter()
    );
}

export function createStageSync(
    kind: ChannelStageKind,
    deps: StageSyncEngineDeps
): StageSyncEngine {
    return kind === 'listen'
        ? createListenStageSync(deps)
        : createWatchStageSync(deps);
}
