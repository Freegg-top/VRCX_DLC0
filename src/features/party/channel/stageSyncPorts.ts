// 同步引擎的播放器适配器：把「一起听」（网易云播放核心）与「放映厅」（放映厅
// 播放器注册表）两种播放器包装成同一种端口形状。
//
// 引擎只认这里的 `StageSyncAdapter`：
//   - `readLocal`：读本机当前状态（没有播放器 / 没有媒体时返回 null）；
//   - `subscribeLocal`：播放器状态或注册变化时回调（`'state'` / `'player'`）；
//   - `applyRemote`：把远端的完整状态写回播放器；
//   - `snapBackPaused`：一起听遇到无法播放的歌时拉回当前曲目（选中但暂停、保留错误）。

import { useNeteasePlayer } from '@/features/netease-music/player/neteasePlayerStore';
import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';
import { toQueueItems } from '@/features/netease-music/player/queueUid';

import type {
    ChannelStageKind,
    CinemaPlayerHandle,
    CinemaPlayerState,
    WatchItem
} from './channelProtocol';
import { getCinemaPlayer, subscribeCinemaPlayer } from './cinemaPlayerRegistry';

export type StageQueueItem = NeteaseQueueItem | WatchItem;

export type StagePortState = {
    queue: StageQueueItem[];
    currentUid: string | null;
    positionMs: number;
    playing: boolean;
    /** 加载中 / 被浏览器拦截 / 出错等中间状态：引擎据此推迟发布。 */
    loading: boolean;
    error: string | null;
    /** 当前曲目只有试听片段时的可播范围；能完整播放或没有地址时为 null。 */
    trial: { startMs: number; endMs: number } | null;
};

export type StageRemoteTarget = {
    queue: StageQueueItem[];
    currentUid: string | null;
    positionMs: number;
    playing: boolean;
};

/** 本机播放器因当前曲目取不到播放地址而失败 / 自动跳歌的同步标记。 */
export type StageUnplayable = {
    uid: string | null;
    error: string;
};

/** 本机播放器把试听片段播完、自动换到下一首（或重播 / 停下）的同步标记。 */
export type StageTrialEnded = {
    uid: string | null;
};

export type StageSyncAdapter = {
    kind: ChannelStageKind;
    /** 当前是否有可用的播放器（放映厅页面没打开时为 false）。 */
    hasPlayer(): boolean;
    readLocal(
        remoteQueue: readonly StageQueueItem[],
        myUserId: string
    ): StagePortState | null;
    subscribeLocal(listener: (reason: 'state' | 'player') => void): () => void;
    applyRemote(target: StageRemoteTarget): void;
    snapBackPaused?(target: StageRemoteTarget, errorText?: string | null): void;
    /** 取走自上次消费以来在订阅回调里同步观察到的不可播放标记。 */
    consumeUnplayable?(): StageUnplayable | null;
    /** 取走自上次消费以来在订阅回调里同步观察到的「试听播完自动换歌」标记。 */
    consumeTrialEnded?(): StageTrialEnded | null;
};

export type ListenPlayerLike = typeof useNeteasePlayer;

function clampPositionMs(value: number): number {
    if (!Number.isFinite(value)) {
        return 0;
    }
    return Math.max(0, Math.round(value));
}

/** 试听片段播完时进度可能落在 endMs 前面一点（timeupdate 有间隔），给一点容差。 */
const TRIAL_END_TOLERANCE_MS = 1000;

/**
 * 一起听：直接对接全局播放核心 `useNeteasePlayer`。
 * 端口只使用公开状态与公开动作（无法播放时的拉回额外用 store 的 `setState`，
 * 因为公开动作会清掉错误提示）。
 */
export function createListenStageAdapter(
    player: ListenPlayerLike = useNeteasePlayer
): StageSyncAdapter {
    type PlayerState = ReturnType<ListenPlayerLike['getState']>;
    let pendingUnplayable: StageUnplayable | null = null;
    let pendingTrialEnded: StageTrialEnded | null = null;
    let suppressTracking = false;
    let lastObserved: PlayerState | null = player.getState();

    function uidFromState(state: PlayerState): string | null {
        if (state.index < 0) {
            return null;
        }
        return state.queue[state.index]?.uid ?? null;
    }

    /**
     * 在同步订阅里跟踪「不可播放 → 自动跳歌」：播放器随后取到下一首地址时
     * 会把 error 清空，引擎的微任务那时才跑，必须提前把这个事件记下来。
     */
    function trackUnplayable(
        next: PlayerState,
        previous: PlayerState | undefined
    ): void {
        if (suppressTracking) {
            return;
        }
        const nextError = next.error ?? null;
        const prevError = previous?.error ?? null;
        const nextUid = uidFromState(next);
        const prevUid = previous ? uidFromState(previous) : null;
        if (nextError === null) {
            return;
        }
        if (nextError !== prevError) {
            pendingUnplayable = { uid: nextUid, error: nextError };
            return;
        }
        if (previous && nextUid !== prevUid && pendingUnplayable === null) {
            pendingUnplayable = { uid: prevUid, error: nextError };
        }
    }

    /**
     * 跟踪「试听片段播完 → 播放器自动换到下一首 / 重播 / 停下」。
     * 只在上一状态已经播到试听范围末尾、且下一状态不再继续这首试听时才记，
     * 用户中途点下一首（或播到结尾前主动切歌）不会被误判成试听播完。
     */
    function trackTrialEnded(
        next: PlayerState,
        previous: PlayerState | undefined
    ): void {
        if (suppressTracking || !previous) {
            return;
        }
        const prevTrial = previous.trial ?? null;
        if (!prevTrial) {
            return;
        }
        if (previous.positionMs < prevTrial.endMs - TRIAL_END_TOLERANCE_MS) {
            return;
        }
        const prevUid = uidFromState(previous);
        const nextUid = uidFromState(next);
        const nextTrial = next.trial ?? null;
        const restarted =
            prevUid !== nextUid ||
            nextTrial === null ||
            next.loading === true ||
            (!next.playing &&
                next.positionMs <= prevTrial.startMs + TRIAL_END_TOLERANCE_MS);
        if (restarted) {
            pendingTrialEnded = { uid: prevUid };
        }
    }

    function observeTransition(
        next: PlayerState,
        previous: PlayerState | undefined
    ): void {
        if (suppressTracking) {
            return;
        }
        trackUnplayable(next, previous);
        trackTrialEnded(next, previous);
    }

    return {
        kind: 'listen',
        hasPlayer() {
            return true;
        },
        readLocal() {
            const state = player.getState();
            const queue = state.queue;
            const current = state.index >= 0 ? queue[state.index] : undefined;
            return {
                queue,
                currentUid: current?.uid ?? null,
                positionMs: clampPositionMs(state.positionMs),
                playing: state.playing,
                loading: state.loading === true,
                error: state.error ?? null,
                trial: state.trial ?? null
            };
        },
        subscribeLocal(listener) {
            pendingUnplayable = null;
            pendingTrialEnded = null;
            suppressTracking = false;
            lastObserved = player.getState();
            return player.subscribe((nextState, prevState) => {
                const current = nextState ?? player.getState();
                const previous = prevState ?? lastObserved ?? undefined;
                observeTransition(current, previous);
                lastObserved = current;
                listener('state');
            });
        },
        consumeUnplayable() {
            const value = pendingUnplayable;
            pendingUnplayable = null;
            return value;
        },
        consumeTrialEnded() {
            const value = pendingTrialEnded;
            pendingTrialEnded = null;
            return value;
        },
        applyRemote(target) {
            suppressTracking = true;
            pendingUnplayable = null;
            pendingTrialEnded = null;
            try {
                const state = player.getState();
                if (target.queue.length === 0) {
                    state.queueClear();
                    return;
                }
                const items = toQueueItems(
                    target.queue as NeteaseQueueItem[]
                ) as NeteaseQueueItem[];
                let index = target.currentUid
                    ? items.findIndex((item) => item.uid === target.currentUid)
                    : -1;
                if (index < 0) {
                    index = 0;
                }
                state.queueReplace(items, index);
                const after = player.getState();
                const positionMs = clampPositionMs(target.positionMs);
                if (Math.abs(after.positionMs - positionMs) > 500) {
                    after.seekTo(positionMs);
                }
                if (target.playing) {
                    if (!player.getState().playing) {
                        player.getState().play();
                    }
                } else {
                    player.getState().pause();
                }
            } finally {
                suppressTracking = false;
                lastObserved = player.getState();
            }
        },
        snapBackPaused(target, errorText) {
            const previous = player.getState();
            const error = errorText ?? previous.error ?? null;
            const items = toQueueItems(
                target.queue as NeteaseQueueItem[]
            ) as NeteaseQueueItem[];
            suppressTracking = true;
            try {
                previous.pause();
                if (items.length === 0) {
                    previous.queueClear();
                    pendingUnplayable = null;
                    pendingTrialEnded = null;
                    return;
                }
                let index = target.currentUid
                    ? items.findIndex((item) => item.uid === target.currentUid)
                    : -1;
                if (index < 0) {
                    index = Math.min(
                        Math.max(0, previous.index),
                        items.length - 1
                    );
                }
                const current = items[index];
                // `queueClear` 作废在途的取地址（loadToken +1）并摘掉地址；
                // 否则刚自动跳到下一首的加载结果晚到，会盖掉「拉回当前曲目并暂停」。
                previous.queueClear();
                pendingUnplayable = null;
                pendingTrialEnded = null;
                player.setState({
                    queue: items,
                    index,
                    current,
                    playing: false,
                    loading: false,
                    positionMs: clampPositionMs(target.positionMs),
                    durationMs: current.durationMs,
                    error,
                    trial: null,
                    lyrics: previous.lyrics,
                    lyricsLoading: previous.lyricsLoading
                });
            } finally {
                suppressTracking = false;
                lastObserved = player.getState();
            }
        }
    };
}

function watchHasMedia(state: CinemaPlayerState | null): boolean {
    return Boolean(state && (state.uid || state.bvid));
}

function findWatchItem(
    queue: readonly StageQueueItem[],
    state: CinemaPlayerState
): WatchItem | null {
    const items = queue as WatchItem[];
    if (state.uid) {
        const byUid = items.find((item) => item.uid === state.uid);
        if (byUid) {
            return byUid;
        }
    }
    if (state.bvid) {
        const byBvid = items.find(
            (item) =>
                item.bvid === state.bvid &&
                (state.cid === null ||
                    item.cid === null ||
                    item.cid === state.cid)
        );
        if (byBvid) {
            return byBvid;
        }
    }
    return null;
}

let syntheticUidSeed = 0;

function syntheticWatchUid(bvid: string, used: Set<string>): string {
    const base = `watch-${bvid || 'video'}`;
    if (!used.has(base)) {
        return base;
    }
    syntheticUidSeed += 1;
    return `${base}-${syntheticUidSeed}`;
}

/**
 * 放映厅：动态解析 `getCinemaPlayer()` 返回的播放器。
 *
 * 没有播放器时由引擎记住远端状态；播放器注册后监听器会以 `'player'` 通知引擎。
 * 本机播放器换了一个不在清单里的视频时，合成一条 `WatchItem` 接在清单末尾并设为当前。
 */
export function createWatchStageAdapter(
    getPlayer: () => CinemaPlayerHandle | null = getCinemaPlayer,
    subscribeRegistry: (
        listener: () => void
    ) => () => void = subscribeCinemaPlayer
): StageSyncAdapter {
    return {
        kind: 'watch',
        hasPlayer() {
            return getPlayer() !== null;
        },
        readLocal(remoteQueue, myUserId) {
            const handle = getPlayer();
            if (!handle) {
                return null;
            }
            const state = handle.getState();
            if (!state || !watchHasMedia(state)) {
                return null;
            }
            let queue = remoteQueue.slice() as StageQueueItem[];
            const matched = findWatchItem(queue, state);
            let currentUid: string;
            if (matched) {
                currentUid = matched.uid;
            } else {
                const used = new Set(queue.map((item) => item.uid));
                const uid = state.uid || syntheticWatchUid(state.bvid, used);
                currentUid = used.has(uid)
                    ? syntheticWatchUid(state.bvid, used)
                    : uid;
                const item: WatchItem = {
                    uid: currentUid,
                    bvid: state.bvid,
                    cid: state.cid,
                    title: '',
                    cover: '',
                    durationMs: Math.max(0, state.durationMs || 0),
                    live: state.durationMs <= 0,
                    addedBy: myUserId
                };
                queue = [...queue, item];
            }
            const transient =
                state.status === 'loading' ||
                state.status === 'blocked' ||
                state.status === 'error';
            return {
                queue,
                currentUid,
                positionMs: clampPositionMs(state.positionMs),
                playing: state.playing,
                loading: transient,
                error: state.status === 'error' ? 'error' : null,
                trial: null
            };
        },
        subscribeLocal(listener) {
            let bound: CinemaPlayerHandle | null = null;
            let unsubscribeHandle: (() => void) | null = null;

            const bind = (handle: CinemaPlayerHandle | null) => {
                if (bound === handle) {
                    return;
                }
                unsubscribeHandle?.();
                unsubscribeHandle = null;
                bound = handle;
                if (handle) {
                    unsubscribeHandle = handle.subscribe(() => {
                        listener('state');
                    });
                }
            };

            const unsubscribeRegistry = subscribeRegistry(() => {
                bind(getPlayer());
                listener('player');
            });
            bind(getPlayer());

            return () => {
                unsubscribeRegistry();
                unsubscribeHandle?.();
                unsubscribeHandle = null;
                bound = null;
            };
        },
        applyRemote(target) {
            const handle = getPlayer();
            if (!handle) {
                return;
            }
            const item = target.currentUid
                ? ((target.queue as WatchItem[]).find(
                      (entry) => entry.uid === target.currentUid
                  ) ?? null)
                : null;
            handle.applyState({
                item,
                positionMs: clampPositionMs(target.positionMs),
                playing: target.playing
            });
        }
    };
}
