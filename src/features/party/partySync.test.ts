// 同步规则测试：纯函数（事件计划 / 进度对齐 / 状态校验）+ 用假端口驱动的同步引擎
// + 一起听端口对忠实模拟的 `useNeteasePlayer`（含 `queueReplace` 契约）的适配。

import { describe, expect, it, vi } from 'vitest';

import type { NeteaseTrack } from '@/features/netease-music/client/types';
import {
    useNeteasePlayer,
    type NeteaseQueueItem
} from '@/features/netease-music/player';
import {
    newQueueItems,
    toQueueItems
} from '@/features/netease-music/player/queueUid';

import {
    compensateSharedState,
    createListenPlayerPort,
    createNullPlayerPort,
    createPartySync,
    createWatchPlayerPort,
    fitSharedState,
    isListenSharedState,
    isWatchSharedState,
    jsonByteLength,
    needsPositionAlign,
    normalizeSharedState,
    planRemoteEvent,
    sameWatchMedia,
    sharedStateFromPort,
    stateAgeMs,
    type PartyMediaSnapshot,
    type PartyPlayerPort,
    type PartySnapshotListener,
    type PartySnapshotSource,
    type PartySyncClock
} from './partySync';
import type {
    ListenSharedState,
    PartyEvent,
    PartyKind,
    WatchState
} from './partyTypes';
import { registerWatchPlayerAdapter } from './watchPlayerAdapter';

const SELF = 'usr_me';
const FRIEND = 'usr_friend';

function track(id: number, uid: string = `u${id}`): NeteaseQueueItem {
    return {
        id,
        name: `歌曲 ${id}`,
        alias: [],
        artists: [{ id: id * 10, name: `歌手 ${id}` }],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: '',
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0,
        uid
    };
}

function event(
    type: string,
    payload: unknown,
    from: string = FRIEND,
    seq = 1
): PartyEvent {
    return {
        seq,
        from_user_id: from,
        type,
        payload,
        at: '2026-12-18T00:00:00Z'
    };
}

function listenSnapshot(
    overrides: Partial<PartyMediaSnapshot> = {}
): PartyMediaSnapshot {
    return {
        positionMs: 10_000,
        playing: true,
        track: track(1, 'u1'),
        index: 0,
        queue: [track(1, 'u1'), track(2, 'u2')],
        loading: false,
        error: null,
        ...overrides
    };
}

function watchSnapshot(
    overrides: Partial<PartyMediaSnapshot> = {}
): PartyMediaSnapshot {
    return {
        positionMs: 10_000,
        playing: true,
        bvid: 'BV1aaaaaaaaa',
        cid: 11,
        title: '视频 1',
        cover: '',
        durationMs: 60_000,
        ...overrides
    };
}

function watchState(overrides: Partial<WatchState> = {}): WatchState {
    return {
        bvid: 'BV1aaaaaaaaa',
        cid: 11,
        title: '视频 1',
        cover: '',
        durationMs: 60_000,
        positionMs: 10_000,
        playing: true,
        ...overrides
    };
}

function createFakePort(kind: PartyKind = 'listen') {
    let snapshot: PartyMediaSnapshot | null = null;
    const listeners = new Set<PartySnapshotListener>();
    const applied: string[] = [];
    const notify = (source: PartySnapshotSource) => {
        if (snapshot) {
            for (const listener of listeners) {
                listener(snapshot, source);
            }
        }
    };
    const port: PartyPlayerPort = {
        kind,
        getSnapshot: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        applyPlayback(change) {
            applied.push(`playback:${JSON.stringify(change)}`);
            if (!snapshot) {
                return;
            }
            snapshot = {
                ...snapshot,
                ...(change.positionMs !== undefined
                    ? { positionMs: change.positionMs }
                    : {}),
                ...(change.playing !== undefined
                    ? { playing: change.playing }
                    : {})
            };
            notify('remote-apply');
        },
        applyShared(state) {
            applied.push(`shared:${JSON.stringify(state)}`);
            if (isListenSharedState(state)) {
                const queue = state.queue as NeteaseQueueItem[];
                snapshot = {
                    positionMs: state.positionMs,
                    playing: state.playing,
                    queue,
                    index: state.index,
                    track: queue[state.index] ?? null,
                    loading: false,
                    error: null
                };
            } else if (isWatchSharedState(state)) {
                snapshot = {
                    positionMs: state.positionMs,
                    playing: state.playing,
                    bvid: state.bvid,
                    cid: state.cid,
                    title: state.title,
                    cover: state.cover,
                    durationMs: state.durationMs
                };
            }
            notify('remote-apply');
        },
        applyQueueAdd(tracks, position) {
            applied.push(`queue_add:${position}:${tracks.map((t) => t.id)}`);
        },
        applyQueueRemove(entryId) {
            applied.push(`queue_remove:${entryId}`);
        },
        applyQueueReorder(order) {
            applied.push(`queue_reorder:${order.join('>')}`);
        }
    };
    return {
        port,
        applied,
        get snapshot() {
            return snapshot;
        },
        /** 本机状态变化（用户操作 / 播放推进）。 */
        set(next: PartyMediaSnapshot | null) {
            snapshot = next;
            notify('local');
        },
        /** 不通知订阅者地改状态（模拟播放进度自己越走越偏）。 */
        drift(next: Partial<PartyMediaSnapshot>) {
            snapshot = snapshot ? { ...snapshot, ...next } : null;
        },
        listenerCount: () => listeners.size
    };
}

function createFakeClock(): PartySyncClock & {
    advance: (ms: number) => void;
    pending: () => number;
} {
    let now = 1_000_000;
    let nextId = 1;
    const timers = new Map<number, { at: number; handler: () => void }>();
    return {
        now: () => now,
        setTimeout(handler, ms) {
            const id = nextId;
            nextId += 1;
            timers.set(id, { at: now + Math.max(0, ms), handler });
            return id;
        },
        clearTimeout(handle) {
            timers.delete(handle as number);
        },
        advance(ms) {
            const target = now + ms;
            for (;;) {
                let dueId: number | null = null;
                let dueAt = Number.POSITIVE_INFINITY;
                for (const [id, timer] of timers) {
                    if (timer.at <= target && timer.at < dueAt) {
                        dueId = id;
                        dueAt = timer.at;
                    }
                }
                if (dueId === null) {
                    break;
                }
                const timer = timers.get(dueId);
                timers.delete(dueId);
                now = Math.max(now, dueAt);
                timer?.handler();
            }
            now = target;
        },
        pending: () => timers.size
    };
}

type EngineOptions = {
    host?: boolean | (() => boolean);
    kind?: PartyKind;
    push?: (state: unknown, done: (ok: boolean) => void) => void;
    getSharedState?: () => unknown;
};

function createEngine(
    fake: { port: PartyPlayerPort },
    options: EngineOptions = {}
) {
    const clock = createFakeClock();
    const sendEvent = vi.fn();
    const pushSharedState = vi.fn(
        options.push ??
            ((_state: unknown, done: (ok: boolean) => void) => {
                done(true);
            })
    );
    const hostOption = options.host;
    const isHost =
        typeof hostOption === 'function'
            ? hostOption
            : () => hostOption ?? false;
    const sync = createPartySync({
        kind: options.kind ?? fake.port.kind,
        selfUserId: SELF,
        port: fake.port,
        sendEvent,
        pushSharedState: pushSharedState as never,
        isHost,
        clock,
        getSharedState: options.getSharedState
    });
    return { sync, clock, sendEvent, pushSharedState };
}

/** 按真实 store 的语义模拟 `useNeteasePlayer`（含 `queueReplace` 契约）。 */
function createFaithfulPlayer(options: { queueReplace?: boolean } = {}) {
    const calls: string[] = [];
    const listeners = new Set<(state: unknown) => void>();
    let state = {
        queue: [] as NeteaseQueueItem[],
        index: -1,
        current: null as NeteaseQueueItem | null,
        positionMs: 0,
        playing: false,
        loading: false,
        error: null as string | null
    };
    const emit = () => {
        for (const listener of listeners) {
            listener(state);
        }
    };
    const actions = {
        playTracks(tracks: NeteaseTrack[], index: number) {
            calls.push('playTracks');
            const queue = toQueueItems(tracks);
            if (queue.length === 0) {
                actions.queueClear();
                return;
            }
            const next = Math.min(
                Math.max(0, Math.trunc(index)),
                queue.length - 1
            );
            state = {
                ...state,
                queue,
                index: next,
                current: queue[next],
                positionMs: 0,
                playing: true,
                loading: false,
                error: null
            };
            emit();
        },
        play() {
            calls.push('play');
            state = { ...state, playing: true, error: null };
            emit();
        },
        pause() {
            calls.push('pause');
            state = { ...state, playing: false };
            emit();
        },
        seekTo(positionMs: number) {
            calls.push('seekTo');
            state = { ...state, positionMs };
            emit();
        },
        queueAddNext(tracks: NeteaseTrack[]) {
            calls.push('queueAddNext');
            const insertAt =
                state.index < 0 ? state.queue.length : state.index + 1;
            state = {
                ...state,
                queue: [
                    ...state.queue.slice(0, insertAt),
                    ...newQueueItems(tracks),
                    ...state.queue.slice(insertAt)
                ]
            };
            emit();
        },
        queueAppend(tracks: NeteaseTrack[]) {
            calls.push('queueAppend');
            state = {
                ...state,
                queue: [...state.queue, ...newQueueItems(tracks)]
            };
            emit();
        },
        queueRemove(removeIndex: number) {
            calls.push('queueRemove');
            const next = state.queue.filter(
                (_, position) => position !== removeIndex
            );
            if (next.length === 0) {
                actions.queueClear();
                return;
            }
            const nextIndex =
                removeIndex === state.index
                    ? Math.min(removeIndex, next.length - 1)
                    : removeIndex < state.index
                      ? state.index - 1
                      : state.index;
            state = {
                ...state,
                queue: next,
                index: nextIndex,
                current: next[nextIndex]
            };
            emit();
        },
        queueReplace(items: NeteaseQueueItem[], currentIndex: number) {
            calls.push('queueReplace');
            const queue = toQueueItems(items);
            if (queue.length === 0) {
                actions.queueClear();
                return;
            }
            const nextIndex = Math.min(
                Math.max(0, Math.trunc(currentIndex)),
                queue.length - 1
            );
            const previous =
                state.index >= 0 ? state.queue[state.index] : undefined;
            if (previous && previous.uid === queue[nextIndex].uid) {
                // 同一条记录：只换队列和下标，不换源、不暂停、不动位置
                state = {
                    ...state,
                    queue,
                    index: nextIndex,
                    current: queue[nextIndex]
                };
                emit();
                return;
            }
            state = {
                ...state,
                queue,
                index: nextIndex,
                current: queue[nextIndex],
                positionMs: 0,
                playing: true,
                error: null
            };
            emit();
        },
        queueClear() {
            calls.push('queueClear');
            state = {
                queue: [],
                index: -1,
                current: null,
                positionMs: 0,
                playing: false,
                loading: false,
                error: null
            };
            emit();
        }
    };
    if (options.queueReplace === false) {
        delete (actions as { queueReplace?: unknown }).queueReplace;
    }
    return {
        player: {
            getState: () => ({ ...state, ...actions }),
            subscribe(listener: (state: unknown) => void) {
                listeners.add(listener);
                return () => {
                    listeners.delete(listener);
                };
            }
        } as unknown as typeof useNeteasePlayer,
        calls,
        get state() {
            return state;
        },
        actions,
        setState(next: Partial<typeof state>) {
            state = { ...state, ...next };
            emit();
        }
    };
}

function createFakeAdapter(initial: WatchState) {
    let state: WatchState | null = initial;
    const applied: WatchState[] = [];
    const listeners = new Set<(value: WatchState) => void>();
    return {
        applied,
        adapter: {
            getState: () => state,
            applyState(next: WatchState) {
                applied.push(next);
                state = next;
                for (const listener of listeners) {
                    listener(next);
                }
            },
            subscribe(listener: (value: WatchState) => void) {
                listeners.add(listener);
                return () => {
                    listeners.delete(listener);
                };
            }
        }
    };
}

describe('needsPositionAlign', () => {
    it('相差 2 秒以内不动，超过才跳', () => {
        expect(needsPositionAlign(10_000, 12_000)).toBe(false);
        expect(needsPositionAlign(10_000, 8_000)).toBe(false);
        expect(needsPositionAlign(10_000, 12_001)).toBe(true);
        expect(needsPositionAlign(10_000, 7_999)).toBe(true);
    });

    it('本机进度未知时按需要跳转处理；目标不合法时不跳', () => {
        expect(needsPositionAlign(null, 5_000)).toBe(true);
        expect(needsPositionAlign(1_000, Number.NaN)).toBe(false);
        expect(needsPositionAlign(1_000, undefined)).toBe(false);
    });
});

describe('共享状态校验', () => {
    it('一起听：队列、索引、数值范围都要过', () => {
        const valid = {
            queue: [track(1)],
            index: 0,
            positionMs: 0,
            playing: false
        };
        expect(isListenSharedState(valid)).toBe(true);
        // 空队列必须是 index -1
        expect(
            isListenSharedState({
                queue: [],
                index: -1,
                positionMs: 0,
                playing: false
            })
        ).toBe(true);
        expect(
            isListenSharedState({
                queue: [],
                index: 0,
                positionMs: 0,
                playing: false
            })
        ).toBe(false);
        // 索引越界 / 非整数
        expect(isListenSharedState({ ...valid, index: 1 })).toBe(false);
        expect(isListenSharedState({ ...valid, index: 0.5 })).toBe(false);
        // 曲目必填字段
        expect(isListenSharedState({ ...valid, queue: [{ id: 1 }] })).toBe(
            false
        );
        expect(
            isListenSharedState({ ...valid, queue: [{ id: -1, name: 'x' }] })
        ).toBe(false);
        expect(
            isListenSharedState({ ...valid, queue: [{ id: 1.5, name: 'x' }] })
        ).toBe(false);
        // 数值
        expect(isListenSharedState({ ...valid, positionMs: Number.NaN })).toBe(
            false
        );
        expect(isListenSharedState({ ...valid, positionMs: -1 })).toBe(false);
        expect(
            isListenSharedState({ ...valid, playing: 'yes' as unknown })
        ).toBe(false);
    });

    it('一起看：BV 号格式、cid、数值范围都要过', () => {
        const valid = {
            bvid: 'BV1aaaaaaaaa',
            cid: 11,
            title: '',
            cover: '',
            durationMs: 1000,
            positionMs: 100,
            playing: true
        };
        expect(isWatchSharedState(valid)).toBe(true);
        expect(isWatchSharedState({ ...valid, cid: null })).toBe(true);
        expect(isWatchSharedState({ ...valid, bvid: 'av123' })).toBe(false);
        expect(isWatchSharedState({ ...valid, bvid: 'BV1aaa' })).toBe(false);
        expect(isWatchSharedState({ ...valid, cid: -3 })).toBe(false);
        expect(isWatchSharedState({ ...valid, cid: 1.5 })).toBe(false);
        expect(isWatchSharedState({ ...valid, positionMs: 5000 })).toBe(false);
        expect(isWatchSharedState({ ...valid, durationMs: Number.NaN })).toBe(
            false
        );
    });

    it('normalizeSharedState：类型与房间种类不一致时拒绝', () => {
        const listen = {
            queue: [track(1)],
            index: 0,
            positionMs: 0,
            playing: false
        };
        const watch = {
            bvid: 'BV1aaaaaaaaa',
            cid: 1,
            title: '',
            cover: '',
            durationMs: 0,
            positionMs: 0,
            playing: false
        };
        expect(normalizeSharedState('listen', listen)).toBe(listen);
        expect(normalizeSharedState('watch', watch)).toBe(watch);
        expect(normalizeSharedState('watch', listen)).toBeNull();
        expect(normalizeSharedState('listen', watch)).toBeNull();
        expect(normalizeSharedState('listen', null)).toBeNull();
    });
});

describe('planRemoteEvent', () => {
    const listen = { selfUserId: SELF, kind: 'listen' as const };
    const watch = { selfUserId: SELF, kind: 'watch' as const };

    it('发送者自己的事件不重复应用', () => {
        expect(
            planRemoteEvent(event('play', { positionMs: 0 }, SELF), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([]);
        expect(
            planRemoteEvent(event('chat', { text: 'hi' }, SELF), {
                ...listen,
                local: null
            })
        ).toEqual([]);
    });

    it('play / seek：差 2 秒以内只改播放状态，超过才带目标进度', () => {
        expect(
            planRemoteEvent(event('play', { positionMs: 11_500 }), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([{ type: 'playback', playing: true, positionMs: undefined }]);
        expect(
            planRemoteEvent(event('play', { positionMs: 30_000 }), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([{ type: 'playback', playing: true, positionMs: 30_000 }]);
        expect(
            planRemoteEvent(event('seek', { positionMs: 11_000 }), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([{ type: 'playback', positionMs: undefined }]);
        expect(
            planRemoteEvent(event('seek', { positionMs: 40_000 }), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([{ type: 'playback', positionMs: 40_000 }]);
    });

    it('pause 只暂停，不强制跳转进度', () => {
        expect(
            planRemoteEvent(event('pause', { positionMs: 90_000 }), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([{ type: 'playback', playing: false }]);
    });

    it('track：不是同一条记录就整体切过去；同一条只对齐进度', () => {
        const actions = planRemoteEvent(
            event('track', { track: track(2, 'u2'), index: 1, positionMs: 0 }),
            { ...listen, local: listenSnapshot() }
        );
        expect(actions).toEqual([
            {
                type: 'media',
                state: {
                    queue: [track(1, 'u1'), track(2, 'u2')],
                    index: 1,
                    positionMs: 0,
                    playing: true
                }
            }
        ]);
        expect(
            planRemoteEvent(
                event('track', {
                    track: track(1, 'u1'),
                    index: 0,
                    positionMs: 11_000
                }),
                { ...listen, local: listenSnapshot() }
            )
        ).toEqual([{ type: 'playback', playing: true, positionMs: undefined }]);
    });

    it('track 在队列里找不到时补到队尾', () => {
        const actions = planRemoteEvent(
            event('track', { track: track(9), index: 7, positionMs: 0 }),
            { ...listen, local: listenSnapshot() }
        );
        expect(actions[0]).toMatchObject({
            type: 'media',
            state: { index: 2 }
        });
    });

    it('track：同一首歌的重复记录按记录 / 位置区分', () => {
        const local = listenSnapshot({
            queue: [track(1, 'a1'), track(1, 'b1')],
            index: 0
        });
        expect(
            planRemoteEvent(
                event('track', {
                    track: track(1, 'a1'),
                    index: 0,
                    positionMs: 11_000
                }),
                { ...listen, local }
            )
        ).toEqual([{ type: 'playback', playing: true, positionMs: undefined }]);
        expect(
            planRemoteEvent(
                event('track', {
                    track: track(1, 'b1'),
                    index: 1,
                    positionMs: 0
                }),
                { ...listen, local }
            )[0]
        ).toMatchObject({ type: 'media', state: { index: 1 } });
        // 对方没带 uid 时按「同一首歌 + 同一个位置」判断
        expect(
            planRemoteEvent(
                event('track', {
                    track: { ...track(1, 'x') },
                    index: 0,
                    positionMs: 10_500
                }),
                { ...listen, local }
            )
        ).toEqual([{ type: 'playback', playing: true, positionMs: undefined }]);
    });

    it('track：字段不合法的事件不执行', () => {
        expect(
            planRemoteEvent(
                event('track', { track: { id: 1 }, index: 0, positionMs: 0 }),
                { ...listen, local: listenSnapshot() }
            )
        ).toEqual([]);
        expect(
            planRemoteEvent(
                event('track', {
                    track: track(2),
                    index: 0,
                    positionMs: Number.NaN
                }),
                { ...listen, local: listenSnapshot() }
            )
        ).toEqual([]);
    });

    it('video：媒体身份是 (bvid, cid)；同一个视频只对齐进度', () => {
        const payload = {
            bvid: 'BV2bbbbbbbbb',
            cid: 22,
            title: '视频 2',
            cover: 'c',
            durationMs: 30_000,
            positionMs: 1_000
        };
        expect(
            planRemoteEvent(event('video', payload), {
                ...watch,
                local: watchSnapshot()
            })
        ).toEqual([{ type: 'media', state: { ...payload, playing: true } }]);
        expect(
            planRemoteEvent(
                event('video', {
                    ...payload,
                    bvid: 'BV1aaaaaaaaa',
                    cid: 11,
                    positionMs: 10_500
                }),
                { ...watch, local: watchSnapshot() }
            )
        ).toEqual([{ type: 'playback', playing: true, positionMs: undefined }]);
        // bvid 相同但 cid 不同：不是同一个视频
        expect(
            planRemoteEvent(
                event('video', { ...payload, bvid: 'BV1aaaaaaaaa', cid: 99 }),
                { ...watch, local: watchSnapshot() }
            )[0]
        ).toMatchObject({ type: 'media' });
    });

    it('video：字段不合法的事件不执行', () => {
        const base = {
            bvid: 'BV2bbbbbbbbb',
            cid: 22,
            title: '',
            cover: '',
            durationMs: 30_000,
            positionMs: 1_000
        };
        expect(
            planRemoteEvent(event('video', { ...base, bvid: 'not-a-bvid' }), {
                ...watch,
                local: watchSnapshot()
            })
        ).toEqual([]);
        expect(
            planRemoteEvent(event('video', { ...base, cid: -1 }), {
                ...watch,
                local: watchSnapshot()
            })
        ).toEqual([]);
        expect(
            planRemoteEvent(
                event('video', {
                    ...base,
                    positionMs: Number.POSITIVE_INFINITY
                }),
                { ...watch, local: watchSnapshot() }
            )
        ).toEqual([]);
    });

    it('队列事件只对一起听生效', () => {
        const payload = { tracks: [track(3)], position: 'next' };
        expect(
            planRemoteEvent(event('queue_add', payload), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([
            { type: 'queue_add', tracks: [track(3)], position: 'next' }
        ]);
        expect(
            planRemoteEvent(event('queue_add', payload), {
                ...watch,
                local: watchSnapshot()
            })
        ).toEqual([]);
        expect(
            planRemoteEvent(event('queue_remove', { entryId: 'u1' }), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([{ type: 'queue_remove', entryId: 'u1' }]);
        expect(
            planRemoteEvent(event('queue_reorder', { order: ['u2', 'u1'] }), {
                ...listen,
                local: listenSnapshot()
            })
        ).toEqual([{ type: 'queue_reorder', order: ['u2', 'u1'] }]);
    });

    it('聊天文字去空白并限长；表情只认约定好的种类', () => {
        expect(
            planRemoteEvent(event('chat', { text: '  你好  ' }), {
                ...listen,
                local: null
            })
        ).toEqual([{ type: 'chat', text: '你好' }]);
        expect(
            planRemoteEvent(event('chat', { text: '   ' }), {
                ...listen,
                local: null
            })
        ).toEqual([]);
        const long = 'a'.repeat(600);
        expect(
            planRemoteEvent(event('chat', { text: long }), {
                ...listen,
                local: null
            })
        ).toEqual([{ type: 'chat', text: 'a'.repeat(500) }]);
        expect(
            planRemoteEvent(event('reaction', { kind: 'heart' }), {
                ...listen,
                local: null
            })
        ).toEqual([{ type: 'reaction', kind: 'heart' }]);
        expect(
            planRemoteEvent(event('reaction', { kind: 'rocket' }), {
                ...listen,
                local: null
            })
        ).toEqual([]);
    });

    it('state 事件只当信号：只取版本号，不读 payload 里的状态', () => {
        expect(
            planRemoteEvent(
                event('state', {
                    state_rev: 9,
                    state: { queue: [], index: 0, positionMs: 0, playing: true }
                }),
                { ...listen, local: listenSnapshot() }
            )
        ).toEqual([{ type: 'state', stateRev: 9 }]);
    });

    it('未知事件类型忽略', () => {
        expect(
            planRemoteEvent(event('explode', {}), { ...listen, local: null })
        ).toEqual([]);
    });
});

describe('共享状态的辅助函数', () => {
    it('按事件时间补偿播放中的进度', () => {
        const state: WatchState = {
            bvid: 'BV1aaaaaaaaa',
            cid: 1,
            title: '',
            cover: '',
            durationMs: 100_000,
            positionMs: 1_000,
            playing: true
        };
        expect(compensateSharedState(state, 5_000).positionMs).toBe(6_000);
        expect(
            compensateSharedState({ ...state, playing: false }, 5_000)
                .positionMs
        ).toBe(1_000);
        expect(compensateSharedState(state, 0).positionMs).toBe(1_000);
        // 不超过总时长
        expect(compensateSharedState(state, 120_000).positionMs).toBe(100_000);
    });

    it('stateAgeMs：解析不了、偏差离谱都当 0', () => {
        const now = Date.parse('2026-12-18T00:00:00Z');
        expect(stateAgeMs('2026-12-17T23:59:55Z', now)).toBe(5_000);
        expect(stateAgeMs('not a date', now)).toBe(0);
        expect(stateAgeMs('', now)).toBe(0);
        expect(stateAgeMs('2026-12-17T23:00:00Z', now)).toBe(0);
        expect(stateAgeMs('2026-12-18T00:00:05Z', now)).toBe(0);
    });

    it('体积超过上限时裁剪队列（保留当前曲目）', () => {
        const queue = Array.from({ length: 2000 }, (_, index) => track(index));
        const state: ListenSharedState = {
            queue,
            index: 1000,
            positionMs: 0,
            playing: false
        };
        const fitted = fitSharedState(state, 20_000);
        expect(jsonByteLength(fitted)).toBeLessThanOrEqual(20_000);
        expect(isListenSharedState(fitted)).toBe(true);
        if (!isListenSharedState(fitted)) {
            return;
        }
        expect(fitted.queue.length).toBeLessThan(queue.length);
        expect(fitted.queue[fitted.index].id).toBe(1000);
    });

    it('sameWatchMedia：按 (bvid, cid) 判断', () => {
        expect(
            sameWatchMedia(
                { bvid: 'BV1aaaaaaaaa', cid: 1 },
                { bvid: 'BV1aaaaaaaaa', cid: 1 }
            )
        ).toBe(true);
        expect(
            sameWatchMedia(
                { bvid: 'BV1aaaaaaaaa', cid: 1 },
                { bvid: 'BV1aaaaaaaaa', cid: 2 }
            )
        ).toBe(false);
        expect(sameWatchMedia(null, { bvid: 'BV1aaaaaaaaa', cid: 1 })).toBe(
            false
        );
    });
});

describe('同步引擎：本机变化 → 事件', () => {
    it('本机的播放 / 暂停 / 进度 / 切歌会发事件', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: false }));
        const { sync, sendEvent } = createEngine(fake);
        sync.start();

        fake.set(listenSnapshot({ playing: true }));
        expect(sendEvent).toHaveBeenLastCalledWith('play', {
            positionMs: 10_000
        });

        fake.set(listenSnapshot({ playing: false, positionMs: 11_000 }));
        expect(sendEvent).toHaveBeenLastCalledWith('pause', {
            positionMs: 11_000
        });

        fake.set(listenSnapshot({ playing: false, positionMs: 60_000 }));
        expect(sendEvent).toHaveBeenLastCalledWith('seek', {
            positionMs: 60_000
        });

        fake.set(
            listenSnapshot({
                playing: false,
                positionMs: 0,
                track: track(2, 'u2'),
                index: 1
            })
        );
        expect(sendEvent).toHaveBeenLastCalledWith('track', {
            track: track(2, 'u2'),
            index: 1,
            positionMs: 0
        });
        sync.stop();
    });

    it('进度的小幅推进（timeupdate）不发事件', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync, sendEvent } = createEngine(fake);
        sync.start();
        fake.set(listenSnapshot({ positionMs: 10_250 }));
        fake.set(listenSnapshot({ positionMs: 10_500 }));
        expect(sendEvent).not.toHaveBeenCalled();
        sync.stop();
    });

    it('远端事件是聊天 / 表情时原样交给上层', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync } = createEngine(fake);
        sync.start();
        expect(sync.handleEvent(event('chat', { text: '嗨' }))).toEqual([
            { type: 'chat', text: '嗨' }
        ]);
        expect(sync.handleEvent(event('reaction', { kind: 'thumb' }))).toEqual([
            { type: 'reaction', kind: 'thumb' }
        ]);
        sync.stop();
    });

    it('stop 之后：不再订阅、不再回传，清掉待发的推送定时器', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync, clock, sendEvent, pushSharedState } = createEngine(fake, {
            host: true
        });
        sync.start();
        fake.set(listenSnapshot({ queue: [track(1, 'u1'), track(3, 'u3')] }));
        sync.stop();

        expect(fake.listenerCount()).toBe(0);
        expect(clock.pending()).toBe(0);
        fake.set(listenSnapshot({ playing: false }));
        clock.advance(1_000);
        expect(sendEvent).not.toHaveBeenCalledWith('pause', expect.anything());
        expect(pushSharedState).not.toHaveBeenCalled();
        expect(sync.handleEvent(event('play', { positionMs: 0 }))).toEqual([]);
    });
});

describe('同步引擎：回声抑制', () => {
    it('端口在应用远端状态时同步触发的通知不回传', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: false }));
        const { sync, sendEvent } = createEngine(fake);
        sync.start();

        sync.handleEvent(event('play', { positionMs: 40_000 }));
        expect(fake.applied).toEqual([
            'playback:{"playing":true,"positionMs":40000}'
        ]);
        expect(fake.snapshot?.playing).toBe(true);
        expect(fake.snapshot?.positionMs).toBe(40_000);
        expect(sendEvent).not.toHaveBeenCalled();
        sync.stop();
    });

    it('应用之后播放器跟上来的通知（与预期相符）不回传', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: false, positionMs: 5_000 }));
        const { sync, clock, sendEvent } = createEngine(fake);
        sync.start();

        sync.handleEvent(event('play', { positionMs: 40_000 }));
        clock.advance(3_000);
        fake.set(listenSnapshot({ playing: true, positionMs: 42_500 }));
        clock.advance(2_000);
        fake.set(listenSnapshot({ playing: true, positionMs: 44_800 }));
        expect(sendEvent).not.toHaveBeenCalled();
        sync.stop();
    });

    it('偏离预期就是新的用户操作：照常广播', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: false, positionMs: 5_000 }));
        const { sync, clock, sendEvent } = createEngine(fake);
        sync.start();

        sync.handleEvent(event('play', { positionMs: 40_000 }));
        clock.advance(1_000);
        // 远端让播，但用户在本机点了暂停
        fake.set(listenSnapshot({ playing: false, positionMs: 41_000 }));
        expect(sendEvent).toHaveBeenLastCalledWith('pause', {
            positionMs: 41_000
        });

        // 之后的状态变化同样照常广播
        fake.set(listenSnapshot({ playing: false, positionMs: 90_000 }));
        expect(sendEvent).toHaveBeenLastCalledWith('seek', {
            positionMs: 90_000
        });
        sync.stop();
    });

    it('同一个媒体加载中的中间状态不算用户操作；稳定后的偏离才广播', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: false, positionMs: 5_000 }));
        const { sync, sendEvent } = createEngine(fake);
        sync.start();

        sync.handleEvent(event('play', { positionMs: 40_000 }));
        // 远端让播之后缓冲中：进度还停在旧位置
        fake.set(
            listenSnapshot({
                playing: true,
                positionMs: 5_000,
                loading: true
            })
        );
        expect(sendEvent).not.toHaveBeenCalled();
        // 缓冲完成、进度到位：与预期相符
        fake.set(listenSnapshot({ playing: true, positionMs: 40_100 }));
        expect(sendEvent).not.toHaveBeenCalled();
        // 稳定之后用户拖了进度：偏离预期，广播
        fake.set(listenSnapshot({ playing: true, positionMs: 80_000 }));
        expect(sendEvent).toHaveBeenLastCalledWith('seek', {
            positionMs: 80_000
        });
        sync.stop();
    });

    it('远端让播、本机自动播放被拦（刚报错）：不是用户暂停，不广播', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: false }));
        const { sync, sendEvent } = createEngine(fake);
        sync.start();

        sync.handleEvent(event('play', { positionMs: 10_000 }));
        fake.set(listenSnapshot({ playing: false, error: '点一下播放' }));
        expect(sendEvent).not.toHaveBeenCalled();
        sync.stop();
    });
});

describe('同步引擎：共享状态', () => {
    it('加入房间（force）：完整应用共享队列', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync } = createEngine(fake);
        sync.start();

        sync.applySharedState(
            {
                queue: [track(5, 'h5'), track(6, 'h6')],
                index: 1,
                positionMs: 3_000,
                playing: true
            },
            null,
            { force: true }
        );
        expect(fake.applied[0]).toContain('shared:');
        expect(fake.snapshot?.track?.id).toBe(6);
        expect(fake.snapshot?.positionMs).toBe(3_000);
        sync.stop();
    });

    it('结构一致时只对齐播放状态（差 2 秒以内不动）', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: false }));
        const { sync } = createEngine(fake);
        sync.start();

        sync.applySharedState(
            {
                queue: [track(1, 'u1'), track(2, 'u2')],
                index: 0,
                positionMs: 11_000,
                playing: true
            },
            null
        );
        expect(fake.applied).toEqual(['playback:{"playing":true}']);
        sync.stop();
    });

    it('同一首歌的重复记录：共享状态指向另一条记录时完整应用', () => {
        const fake = createFakePort('listen');
        fake.set(
            listenSnapshot({
                queue: [track(1, 'a1'), track(1, 'b1')],
                index: 0,
                track: track(1, 'a1')
            })
        );
        const { sync } = createEngine(fake);
        sync.start();

        sync.applySharedState(
            {
                queue: [track(1, 'a1'), track(1, 'b1')],
                index: 1,
                positionMs: 0,
                playing: true
            },
            null
        );
        expect(fake.applied[0]).toContain('shared:');
        sync.stop();
    });

    it('成员收到新版本时按 room.state 对齐；旧版本与非法状态忽略', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync } = createEngine(fake);
        sync.start();

        sync.handleSharedState(
            5,
            {
                queue: [track(4, 'h4')],
                index: 0,
                positionMs: 2_000,
                playing: true
            },
            null
        );
        expect(fake.snapshot?.track?.id).toBe(4);

        fake.applied.length = 0;
        sync.handleSharedState(
            4,
            {
                queue: [track(9, 'h9')],
                index: 0,
                positionMs: 0,
                playing: true
            },
            null
        );
        sync.handleSharedState(6, { queue: 'oops' }, null);
        expect(fake.applied).toEqual([]);
        sync.stop();
    });
});

describe('同步引擎：房主共享状态', () => {
    it('队列变化后（防抖）推送；非房主不推', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const host = createEngine(fake, { host: true });
        host.sync.start();

        fake.set(listenSnapshot({ queue: [track(1, 'u1'), track(3, 'u3')] }));
        expect(host.sendEvent).toHaveBeenCalledWith('queue_add', {
            tracks: [track(3, 'u3')],
            position: 'next'
        });
        fake.set(
            listenSnapshot({
                queue: [track(1, 'u1'), track(3, 'u3'), track(4, 'u4')]
            })
        );
        expect(host.sendEvent).toHaveBeenCalledWith('queue_add', {
            tracks: [track(4, 'u4')],
            position: 'end'
        });
        fake.set(listenSnapshot({ queue: [track(1, 'u1'), track(4, 'u4')] }));
        expect(host.sendEvent).toHaveBeenCalledWith('queue_remove', {
            entryId: 'u3'
        });
        expect(host.pushSharedState).not.toHaveBeenCalled();
        host.clock.advance(400);
        expect(host.pushSharedState).toHaveBeenCalledTimes(1);
        expect(host.pushSharedState.mock.calls[0][0]).toMatchObject({
            index: 0,
            playing: true
        });
        host.sync.stop();

        const member = createEngine(fake, { host: false });
        member.sync.start();
        fake.set(listenSnapshot({ queue: [track(1, 'u1')] }));
        member.clock.advance(1_000);
        expect(member.pushSharedState).not.toHaveBeenCalled();
        member.sync.stop();
    });

    it('房主应用了别人的队列变化后也会更新共享状态', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync, clock, pushSharedState } = createEngine(fake, {
            host: true
        });
        sync.start();
        sync.handleEvent(
            event('queue_add', { tracks: [track(8)], position: 'next' })
        );
        clock.advance(400);
        expect(pushSharedState).toHaveBeenCalledTimes(1);
        sync.stop();
    });

    it('远端 play / pause 应用后也调度房主状态推送', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: false }));
        const { sync, clock, pushSharedState } = createEngine(fake, {
            host: true
        });
        sync.start();

        sync.handleEvent(event('play', { positionMs: 10_000 }));
        clock.advance(400);
        expect(pushSharedState).toHaveBeenCalledTimes(1);
        expect(pushSharedState.mock.calls[0][0]).toMatchObject({
            playing: true
        });
        sync.stop();
    });

    it('推送成功后才提交结构键；失败带退避重试', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const results: boolean[] = [false, false, true];
        const { sync, clock, pushSharedState } = createEngine(fake, {
            host: true,
            push: (_state, done) => {
                done(results.shift() ?? true);
            }
        });
        sync.start();

        fake.set(listenSnapshot({ queue: [track(1, 'u1'), track(3, 'u3')] }));
        clock.advance(400);
        expect(pushSharedState).toHaveBeenCalledTimes(1);
        // 失败：1 秒后重试，再失败：2 秒后重试
        clock.advance(1_000);
        expect(pushSharedState).toHaveBeenCalledTimes(2);
        clock.advance(2_000);
        expect(pushSharedState).toHaveBeenCalledTimes(3);
        // 第三次成功：提交结构键，之后没有新变化就不再重复推
        clock.advance(10_000);
        expect(pushSharedState).toHaveBeenCalledTimes(3);
        sync.stop();
    });

    it('队列清空时发布空状态', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync, clock, pushSharedState } = createEngine(fake, {
            host: true
        });
        sync.start();

        fake.set(
            listenSnapshot({
                queue: [],
                track: null,
                index: -1,
                playing: false
            })
        );
        clock.advance(400);
        expect(pushSharedState).toHaveBeenCalledTimes(1);
        expect(pushSharedState.mock.calls[0][0]).toEqual({
            queue: [],
            index: -1,
            positionMs: 0,
            playing: false
        });
        sync.stop();
    });

    it('forcePush：立即推送当前状态（有新成员进来时用）', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync, pushSharedState } = createEngine(fake, { host: true });
        sync.start();
        expect(sync.forcePush()).toBe(true);
        expect(pushSharedState).toHaveBeenCalledTimes(1);
        sync.stop();
    });

    it('房主换人：成员先按新状态对齐；接管后在校准时推送一次', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const clock = createFakeClock();
        const pushSharedState = vi.fn((_state: unknown, done: () => void) => {
            done();
        });
        let host = false;
        const sync = createPartySync({
            kind: 'listen',
            selfUserId: SELF,
            port: fake.port,
            sendEvent: vi.fn(),
            pushSharedState: pushSharedState as never,
            isHost: () => host,
            clock
        });
        sync.start();

        sync.handleSharedState(
            3,
            {
                queue: [track(7, 'h7')],
                index: 0,
                positionMs: 0,
                playing: true
            },
            null
        );
        expect(fake.snapshot?.track?.id).toBe(7);
        expect(pushSharedState).not.toHaveBeenCalled();

        host = true;
        sync.notifyHostChanged();
        sync.calibrate();
        clock.advance(0);
        expect(pushSharedState).toHaveBeenCalledTimes(1);
        expect(pushSharedState.mock.calls[0][0]).toMatchObject({
            queue: [track(7, 'h7')],
            index: 0
        });
        sync.stop();
    });

    it('房主看到自己推送的版本不触发重复推送', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync, clock, pushSharedState } = createEngine(fake, {
            host: true
        });
        sync.start();
        sync.pushNow();
        expect(pushSharedState).toHaveBeenCalledTimes(1);
        sync.handleSharedState(
            2,
            {
                queue: [track(1, 'u1'), track(2, 'u2')],
                index: 0,
                positionMs: 10_000,
                playing: true
            },
            null
        );
        sync.calibrate();
        clock.advance(1_000);
        expect(pushSharedState).toHaveBeenCalledTimes(1);
        sync.stop();
    });
});

describe('同步引擎：校准与播放器失败', () => {
    it('周期性校准：本机越走越偏超过 2 秒就跳回锚点', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync, clock } = createEngine(fake);
        sync.start();

        sync.handleEvent(event('play', { positionMs: 10_000 }));
        fake.applied.length = 0;

        clock.advance(30_000);
        fake.drift({ positionMs: 20_000 });
        sync.calibrate();
        expect(fake.applied).toEqual(['playback:{"positionMs":40000}']);
        sync.stop();
    });

    it('周期性校准：差 2 秒以内不动', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot());
        const { sync, clock } = createEngine(fake);
        sync.start();
        sync.handleEvent(event('play', { positionMs: 10_000 }));
        fake.applied.length = 0;
        clock.advance(30_000);
        fake.drift({ positionMs: 39_000 });
        sync.calibrate();
        expect(fake.applied).toEqual([]);
        sync.stop();
    });

    it('取不到播放地址后的自动跳歌不广播；先暂停，再重新对齐共享状态', () => {
        const fake = createFakePort('listen');
        fake.set(listenSnapshot({ playing: true }));
        const shared: ListenSharedState = {
            queue: [track(1, 'u1'), track(2, 'u2')],
            index: 0,
            positionMs: 10_000,
            playing: true
        };
        const { sync, sendEvent } = createEngine(fake, {
            getSharedState: () => shared
        });
        sync.start();

        // 取不到地址：播放器的自动错误恢复（暂停 → 跳到下一首），error 保留
        fake.set(
            listenSnapshot({
                playing: false,
                error: '需要 VIP 才能播放',
                loading: true
            })
        );
        expect(sendEvent).not.toHaveBeenCalled();
        // 先暂停，再回到共享状态指向的那条记录
        expect(fake.applied[0]).toBe('playback:{"playing":false}');
        expect(fake.applied[1]).toContain('shared:');
        expect(fake.snapshot?.track?.id).toBe(1);

        // 自动跳到下一首：不是用户切歌，不广播；退避内只暂停
        fake.set(
            listenSnapshot({
                playing: false,
                error: '需要 VIP 才能播放',
                loading: true,
                track: track(2, 'u2'),
                index: 1,
                positionMs: 0
            })
        );
        expect(sendEvent).not.toHaveBeenCalled();
        expect(fake.applied.at(-1)).toBe('playback:{"playing":false}');
        sync.stop();
    });

    it('连续失败：退避内只暂停，不反复重新对齐', () => {
        const fake = createFakePort('listen');
        const queue = [track(1, 'u1'), track(2, 'u2'), track(3, 'u3')];
        fake.set(listenSnapshot({ queue, playing: true }));
        const { sync, clock } = createEngine(fake, {
            getSharedState: () => ({
                queue,
                index: 0,
                positionMs: 10_000,
                playing: true
            })
        });
        sync.start();

        // 播放器取不到地址，自动跳到队列里的第 `index` 条
        const fail = (index: number) => {
            fake.set(
                listenSnapshot({
                    queue,
                    playing: false,
                    error: '暂无版权',
                    track: queue[index],
                    index,
                    positionMs: 0
                })
            );
        };
        const realignCount = () =>
            fake.applied.filter((entry) => entry.startsWith('shared:')).length;

        fail(1);
        expect(realignCount()).toBe(1);

        // 退避（10 秒）内再失败：只暂停
        clock.advance(1_000);
        fail(2);
        expect(realignCount()).toBe(1);
        expect(fake.applied.at(-1)).toBe('playback:{"playing":false}');

        // 退避过后再失败（又跳到另一条记录）：重新对齐
        clock.advance(10_000);
        fail(1);
        expect(realignCount()).toBe(2);
        sync.stop();
    });
});

describe('一起看端口：动态解析适配器', () => {
    it('没有适配器时远端状态无处可应用；注册后应用到它', () => {
        const port = createWatchPlayerPort();
        const listener = vi.fn();
        port.subscribe(listener);
        expect(port.getSnapshot()).toBeNull();
        port.applyPlayback({ playing: true });
        port.applyShared(watchState({ bvid: 'BV2bbbbbbbbb' }));

        const adapter = createFakeAdapter(watchState({ positionMs: 0 }));
        registerWatchPlayerAdapter(adapter.adapter);
        expect(listener).toHaveBeenCalledWith(
            expect.objectContaining({ bvid: 'BV1aaaaaaaaa' }),
            'adapter-change'
        );
        expect(adapter.applied).toEqual([]);

        port.applyPlayback({ playing: true, positionMs: 5_000 });
        expect(adapter.applied.at(-1)).toMatchObject({
            playing: true,
            positionMs: 5_000
        });
        registerWatchPlayerAdapter(null);
        expect(port.getSnapshot()).toBeNull();
    });

    it('适配器更换后：新适配器的本机变化继续上报，远端事件应用到新适配器', () => {
        const first = createFakeAdapter(watchState());
        registerWatchPlayerAdapter(first.adapter);
        const port = createWatchPlayerPort();
        const { sync, sendEvent } = createEngine({ port }, { kind: 'watch' });
        sync.start();

        // 远端换视频：应用到第一个适配器；播放器卸载重挂、注册第二个适配器
        sync.handleEvent(
            event('video', {
                bvid: 'BV2bbbbbbbbb',
                cid: 22,
                title: '视频 2',
                cover: '',
                durationMs: 30_000,
                positionMs: 1_000
            })
        );
        expect(first.applied.at(-1)?.bvid).toBe('BV2bbbbbbbbb');

        const second = createFakeAdapter(
            watchState({
                bvid: 'BV2bbbbbbbbb',
                cid: 22,
                title: '视频 2',
                positionMs: 1_000
            })
        );
        registerWatchPlayerAdapter(second.adapter);
        // 换适配器本身不广播
        expect(sendEvent).not.toHaveBeenCalled();

        // 新适配器上的本机变化继续上报（进度推进不回传，用户暂停回传）
        second.adapter.applyState(
            watchState({
                bvid: 'BV2bbbbbbbbb',
                cid: 22,
                title: '视频 2',
                positionMs: 1_200
            })
        );
        expect(sendEvent).not.toHaveBeenCalled();
        second.adapter.applyState(
            watchState({
                bvid: 'BV2bbbbbbbbb',
                cid: 22,
                title: '视频 2',
                positionMs: 1_200,
                playing: false
            })
        );
        expect(sendEvent).toHaveBeenLastCalledWith('pause', {
            positionMs: 1_200
        });

        // 远端事件应用到新适配器
        sync.handleEvent(event('seek', { positionMs: 20_000 }));
        expect(second.applied.at(-1)?.positionMs).toBe(20_000);
        expect(first.applied.at(-1)?.positionMs).not.toBe(20_000);
        sync.stop();
        registerWatchPlayerAdapter(null);
    });

    it('announceCurrentMedia：新适配器打开的是别的视频时广播 video', () => {
        const adapter = createFakeAdapter(watchState({ bvid: 'BV3ccccccccc' }));
        registerWatchPlayerAdapter(adapter.adapter);
        const port = createWatchPlayerPort();
        const { sync, sendEvent } = createEngine({ port }, { kind: 'watch' });
        sync.start();
        sync.announceCurrentMedia();
        expect(sendEvent).toHaveBeenCalledWith('video', {
            bvid: 'BV3ccccccccc',
            cid: 11,
            title: '视频 1',
            cover: '',
            durationMs: 60_000,
            positionMs: 10_000
        });
        sync.stop();
        registerWatchPlayerAdapter(null);
    });
});

describe('一起听端口：忠实模拟的播放器', () => {
    it('整体应用共享状态：只换队列、当前记录没变就不重载，再按需对齐', () => {
        const fake = createFaithfulPlayer();
        fake.setState({
            queue: [track(1, 'u1'), track(2, 'u2')],
            index: 0,
            current: track(1, 'u1'),
            positionMs: 12_000,
            playing: true
        });
        const port = createListenPlayerPort(fake.player);
        port.applyShared({
            queue: [track(2, 'u2'), track(1, 'u1')],
            index: 1,
            positionMs: 12_100,
            playing: true
        });
        expect(fake.calls).toEqual(['queueReplace']);
        expect(fake.state.queue.map((item) => item.uid)).toEqual(['u2', 'u1']);
        expect(fake.state.index).toBe(1);
        expect(fake.state.positionMs).toBe(12_000);
    });

    it('远端 queue_add：保留事件里的 uid，当前歌曲不换源', () => {
        const fake = createFaithfulPlayer();
        fake.setState({
            queue: [track(1, 'u1')],
            index: 0,
            current: track(1, 'u1'),
            positionMs: 5_000,
            playing: true
        });
        const port = createListenPlayerPort(fake.player);
        port.applyQueueAdd([track(3, 'from-a'), track(4, 'from-b')], 'end');
        expect(fake.calls).toEqual(['queueReplace']);
        expect(fake.state.queue.map((item) => item.uid)).toEqual([
            'u1',
            'from-a',
            'from-b'
        ]);
        expect(fake.state.positionMs).toBe(5_000);
        expect(fake.state.playing).toBe(true);
    });

    it('远端 queue_add：与现有 uid 冲突时重新生成', () => {
        const fake = createFaithfulPlayer();
        fake.setState({
            queue: [track(1, 'dup')],
            index: 0,
            current: track(1, 'dup'),
            playing: true
        });
        const port = createListenPlayerPort(fake.player);
        port.applyQueueAdd([track(9, 'dup')], 'end');
        expect(fake.state.queue).toHaveLength(2);
        expect(fake.state.queue[1].uid).not.toBe('dup');
        expect(fake.state.queue[1].id).toBe(9);
    });

    it('远端 queue_remove / queue_reorder：先按 uid，再按歌曲 id + 位置', () => {
        const fake = createFaithfulPlayer();
        fake.setState({
            queue: [track(1, 'u1'), track(2, 'u2'), track(3, 'u3')],
            index: 0,
            current: track(1, 'u1'),
            positionMs: 7_000,
            playing: true
        });
        const port = createListenPlayerPort(fake.player);

        port.applyQueueReorder(['u3', 'u1', 'u2']);
        expect(fake.calls).toEqual(['queueReplace']);
        expect(fake.state.queue.map((item) => item.uid)).toEqual([
            'u3',
            'u1',
            'u2'
        ]);
        expect(fake.state.index).toBe(1);
        expect(fake.state.positionMs).toBe(7_000);

        // uid 对不上、顺序与本机一致时按「同一个位置上的记录是不是这首歌」
        fake.calls.length = 0;
        port.applyQueueReorder(['3', '1', '2']);
        expect(fake.state.queue.map((item) => item.id)).toEqual([3, 1, 2]);
        expect(fake.calls).toEqual(['queueReplace']);

        // 集合对不上就不动
        fake.calls.length = 0;
        port.applyQueueReorder(['u1', 'u9']);
        expect(fake.calls).toEqual([]);

        port.applyQueueRemove('u2');
        expect(fake.state.queue.map((item) => item.uid)).toEqual(['u3', 'u1']);
        port.applyQueueRemove('1');
        expect(fake.state.queue.map((item) => item.uid)).toEqual(['u3']);
    });

    it('空队列的共享状态清空队列', () => {
        const fake = createFaithfulPlayer();
        fake.setState({
            queue: [track(1, 'u1')],
            index: 0,
            current: track(1, 'u1')
        });
        const port = createListenPlayerPort(fake.player);
        port.applyShared({
            queue: [],
            index: -1,
            positionMs: 0,
            playing: false
        });
        expect(fake.calls).toEqual(['queueClear']);
        expect(fake.state.queue).toEqual([]);
    });

    it('播放核心还没有 queueReplace 时退回整队重播', () => {
        const fake = createFaithfulPlayer({ queueReplace: false });
        const port = createListenPlayerPort(fake.player);
        port.applyShared({
            queue: [track(1, 'u1'), track(2, 'u2')],
            index: 1,
            positionMs: 5_000,
            playing: false
        });
        expect(fake.calls).toEqual(['playTracks', 'seekTo', 'pause']);
        expect(fake.state.queue.map((item) => item.uid)).toEqual(['u1', 'u2']);
    });

    it('应用远端状态期间触发的同步通知标成 remote-apply', () => {
        const fake = createFaithfulPlayer();
        const port = createListenPlayerPort(fake.player);
        const sources: PartySnapshotSource[] = [];
        const unsubscribe = port.subscribe((_snapshot, source) => {
            sources.push(source);
        });
        port.applyPlayback({ playing: true });
        fake.setState({ positionMs: 1_000 });
        unsubscribe();
        fake.setState({ positionMs: 2_000 });
        expect(sources).toEqual(['remote-apply', 'local']);
    });

    it('sharedStateFromPort：一起听 / 一起看 / 空队列 / 空端口', () => {
        const listen = createFakePort('listen');
        listen.set(listenSnapshot({ positionMs: 3_000, playing: true }));
        expect(sharedStateFromPort(listen.port)).toEqual({
            queue: [track(1, 'u1'), track(2, 'u2')],
            index: 0,
            positionMs: 3_000,
            playing: true
        });
        listen.set(listenSnapshot({ queue: [], track: null, index: -1 }));
        expect(sharedStateFromPort(listen.port)).toEqual({
            queue: [],
            index: -1,
            positionMs: 0,
            playing: false
        });

        const watch = createFakePort('watch');
        watch.set(watchSnapshot());
        expect(sharedStateFromPort(watch.port)).toEqual({
            bvid: 'BV1aaaaaaaaa',
            cid: 11,
            title: '视频 1',
            cover: '',
            durationMs: 60_000,
            positionMs: 10_000,
            playing: true
        });

        expect(sharedStateFromPort(createNullPlayerPort('watch'))).toBeNull();
    });
});

describe('一起听：两端队列记录的 uid 一致', () => {
    it('A 新增 / 删除 / 重排 → B 的队列与 A 的 uid 保持一致，当前歌曲不换源', () => {
        const clock = createFakeClock();
        const a = createFaithfulPlayer();
        const b = createFaithfulPlayer();
        const portA = createListenPlayerPort(a.player);
        const portB = createListenPlayerPort(b.player);
        let rev = 0;
        const syncB = createPartySync({
            kind: 'listen',
            selfUserId: 'usr_b',
            port: portB,
            sendEvent: vi.fn(),
            pushSharedState: (_state, done) => done(true),
            isHost: () => false,
            clock
        });
        const syncA = createPartySync({
            kind: 'listen',
            selfUserId: 'usr_a',
            port: portA,
            sendEvent: (type, payload) => {
                syncB.handleEvent({
                    seq: 1,
                    from_user_id: 'usr_a',
                    type,
                    payload,
                    at: ''
                });
            },
            pushSharedState: (state, done) => {
                syncB.handleSharedState(++rev, state, null);
                done(true);
            },
            isHost: () => true,
            clock
        });
        syncA.start();
        syncB.start();

        // A 开始播放两首；房主的状态推送让 B 拿到完整队列
        a.actions.playTracks([track(1), track(2)], 0);
        clock.advance(400);
        expect(b.state.queue.map((item) => item.uid)).toEqual(
            a.state.queue.map((item) => item.uid)
        );

        // A 追加一首：B 收到 queue_add，uid 与 A 一致
        a.actions.queueAppend([track(3)]);
        expect(b.state.queue.map((item) => item.uid)).toEqual(
            a.state.queue.map((item) => item.uid)
        );
        expect(b.calls).not.toContain('playTracks');

        // A 删除第二首：B 按 uid 删掉同一条
        a.actions.queueRemove(1);
        expect(b.state.queue.map((item) => item.uid)).toEqual(
            a.state.queue.map((item) => item.uid)
        );
        expect(b.state.queue.map((item) => item.id)).toEqual([1, 3]);

        // A 重排（把最后一首挪到最前）：B 只换队列，当前歌曲不换源
        const before = b.state.current?.uid;
        b.calls.length = 0;
        a.actions.queueReplace([a.state.queue[1], a.state.queue[0]], 1);
        expect(b.state.queue.map((item) => item.uid)).toEqual(
            a.state.queue.map((item) => item.uid)
        );
        expect(b.calls).toEqual(['queueReplace']);
        expect(b.calls).not.toContain('playTracks');
        expect(b.state.current?.uid).toBe(before);

        syncA.stop();
        syncB.stop();
    });
});
