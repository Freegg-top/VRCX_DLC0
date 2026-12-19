// 同步引擎测试：一起听双向同步（假云端 + 假播放器）、放映厅注册/换视频、
// 不可播放回退、clientSeq 乱序、本机优先窗口、计时员与上报状态。

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';

import type {
    ChannelEvent,
    ChannelStageKind,
    CinemaApplyState,
    CinemaPlayerHandle,
    CinemaPlayerState,
    StageSnapshot,
    StageState,
    WatchItem
} from './channelProtocol';
import { registerCinemaPlayer } from './cinemaPlayerRegistry';
import {
    createListenStageSync,
    createWatchStageSync,
    STAGE_LOCAL_PRIORITY_MS
} from './stageSync';
import type { ListenPlayerLike } from './stageSyncPorts';

function flush(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function listenTrack(id: number): NeteaseQueueItem {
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
        uid: `u${id}`
    };
}

function watchItem(uid: string, bvid: string, title = uid): WatchItem {
    return {
        uid,
        bvid,
        cid: 1,
        title,
        cover: '',
        durationMs: 60_000,
        live: false,
        addedBy: 'usr_a'
    };
}

type FakeListenState = {
    queue: NeteaseQueueItem[];
    index: number;
    current: NeteaseQueueItem | null;
    positionMs: number;
    playing: boolean;
    loading: boolean;
    error: string | null;
    trial: { startMs: number; endMs: number } | null;
    durationMs: number;
};

/** 一个和 `useNeteasePlayer` 形状一致的假播放器（直接走真实的 listen 适配器）。 */
function createFakeListenPlayer() {
    let state: FakeListenState = {
        queue: [],
        index: -1,
        current: null,
        positionMs: 0,
        playing: false,
        loading: false,
        error: null,
        trial: null,
        durationMs: 0
    };
    const listeners = new Set<() => void>();
    const emit = () => {
        for (const listener of listeners) {
            listener();
        }
    };
    const update = (patch: Partial<FakeListenState>, silent = false) => {
        state = { ...state, ...patch };
        if (!silent) {
            emit();
        }
    };
    const actions = {
        queueReplace(items: NeteaseQueueItem[], currentIndex: number) {
            const queue = items.map((item) => ({ ...item }));
            const nextIndex = queue.length
                ? Math.min(
                      Math.max(0, Math.trunc(currentIndex)),
                      queue.length - 1
                  )
                : -1;
            const previous =
                state.index >= 0 ? state.queue[state.index] : undefined;
            const nextCurrent = queue[nextIndex] ?? null;
            const same = Boolean(
                previous && nextCurrent && previous.uid === nextCurrent.uid
            );
            state = {
                ...state,
                queue,
                index: nextIndex,
                current: nextCurrent,
                ...(same
                    ? {}
                    : {
                          positionMs: 0,
                          playing: nextCurrent !== null,
                          error: null,
                          trial: null
                      })
            };
            emit();
        },
        seekTo(positionMs: number) {
            state = { ...state, positionMs: Math.max(0, positionMs) };
            emit();
        },
        play() {
            state = { ...state, playing: true };
            emit();
        },
        pause() {
            state = { ...state, playing: false };
            emit();
        },
        queueClear() {
            state = {
                ...state,
                queue: [],
                index: -1,
                current: null,
                positionMs: 0,
                playing: false
            };
            emit();
        }
    };
    const player = {
        getState: () => ({ ...state, ...actions }),
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        setState(
            patch:
                | Partial<FakeListenState>
                | ((current: FakeListenState) => Partial<FakeListenState>)
        ) {
            const next = typeof patch === 'function' ? patch(state) : patch;
            update(next);
        }
    };
    return {
        player: player as unknown as ListenPlayerLike,
        actions,
        get state() {
            return state;
        },
        setState(patch: Partial<FakeListenState>) {
            update(patch);
        }
    };
}

/** 按第 5 节规则推导活动状态的假服务端（只做频道活动的部分）。 */
class FakeStageServer {
    nowMs = 1_000_000;
    stage: ChannelStageKind = 'listen';
    state: StageState | null = null;
    rev = 0;
    anchorServerMs = 0;
    participants: string[] = [];
    seq = 0;
    events: ChannelEvent[] = [];
    listeners = new Set<(event: ChannelEvent) => void>();

    join(userId: string): void {
        if (!this.participants.includes(userId)) {
            this.participants.push(userId);
        }
    }

    subscribe(listener: (event: ChannelEvent) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    snapshot(): StageSnapshot {
        return {
            state: this.state
                ? ({
                      ...this.state,
                      queue: this.state.queue.map((item) => ({ ...item }))
                  } as StageState)
                : null,
            rev: this.rev,
            anchorServerMs: this.anchorServerMs,
            participants: [...this.participants]
        };
    }

    postEvent(
        userId: string,
        event: {
            type: string;
            stage: ChannelStageKind;
            payload: unknown;
            clientSeq: number;
        }
    ): ChannelEvent {
        const payload = event.payload as Record<string, unknown>;
        if (event.type === 'queue_replace') {
            const queue = (payload.queue ?? []) as StageState['queue'];
            this.state = {
                kind: event.stage,
                queue,
                currentUid: (payload.currentUid as string | null) ?? null,
                positionMs: Number(payload.positionMs) || 0,
                playing: payload.playing === true
            };
            this.rev += 1;
            this.anchorServerMs = this.nowMs;
        } else if (event.type === 'track') {
            if (!this.state) {
                throw new Error('track without state');
            }
            const uid = String(payload.uid);
            if (!this.state.queue.some((item) => item.uid === uid)) {
                throw new Error('track uid not in queue');
            }
            this.state = {
                ...this.state,
                currentUid: uid,
                positionMs: Number(payload.positionMs) || 0
            };
            this.rev += 1;
            this.anchorServerMs = this.nowMs;
        } else if (event.type === 'play' || event.type === 'pause') {
            if (!this.state) {
                throw new Error('play/pause without state');
            }
            this.state = {
                ...this.state,
                playing: event.type === 'play',
                positionMs: Number(payload.positionMs) || 0
            };
            this.rev += 1;
            this.anchorServerMs = this.nowMs;
        } else if (event.type === 'seek') {
            if (!this.state) {
                throw new Error('seek without state');
            }
            this.state = {
                ...this.state,
                positionMs: Number(payload.positionMs) || 0
            };
            this.rev += 1;
            this.anchorServerMs = this.nowMs;
        } else if (event.type === 'tick') {
            if (!this.state) {
                throw new Error('tick without state');
            }
            this.state = {
                ...this.state,
                positionMs: Number(payload.positionMs) || 0
            };
            this.anchorServerMs = this.nowMs;
        }
        this.seq += 1;
        const created: ChannelEvent = {
            seq: this.seq,
            atMs: this.nowMs,
            fromUserId: userId,
            stage: event.stage,
            clientSeq: event.clientSeq,
            type: event.type as ChannelEvent['type'],
            payload: event.payload
        };
        this.events.push(created);
        for (const listener of this.listeners) {
            listener(created);
        }
        return created;
    }
}

function createFakeCinemaHandle(initial: CinemaPlayerState | null = null) {
    let state: CinemaPlayerState | null = initial;
    const applied: CinemaApplyState[] = [];
    const listeners = new Set<(state: CinemaPlayerState) => void>();
    const emit = (next: CinemaPlayerState) => {
        state = next;
        for (const listener of listeners) {
            listener(next);
        }
    };
    const handle: CinemaPlayerHandle = {
        getState: () => state,
        applyState(next) {
            applied.push(next);
            if (!next.item) {
                state = null;
                return;
            }
            state = {
                uid: next.item.uid,
                bvid: next.item.bvid,
                cid: next.item.cid,
                positionMs: next.positionMs,
                durationMs: next.item.durationMs,
                playing: next.playing,
                status: 'ready'
            };
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        }
    };
    return {
        handle,
        applied,
        get state() {
            return state;
        },
        setState(next: CinemaPlayerState) {
            emit(next);
        }
    };
}

function stageSnapshot(
    state: StageState | null,
    overrides: Partial<StageSnapshot> = {}
): StageSnapshot {
    return {
        state,
        rev: 1,
        anchorServerMs: 1_000_000,
        participants: ['usr_a', 'usr_b'],
        ...overrides
    };
}

describe('两个一起听引擎 + 假云端', () => {
    it('A 双击第 4 首（整单替换）→ B 清单与当前曲目完全一致，无重复无缺歌', async () => {
        const server = new FakeStageServer();
        server.nowMs = 5_000_000;
        const a = createFakeListenPlayer();
        const b = createFakeListenPlayer();
        const sentA: string[] = [];
        const engineA = createListenStageSync({
            player: a.player,
            now: () => 5_000_000,
            getServerNowMs: () => server.nowMs,
            sendEvent: (type, payload) => {
                sentA.push(type);
                server.postEvent('usr_a', {
                    type,
                    stage: 'listen',
                    payload,
                    clientSeq: sentA.length
                });
            },
            sendReport: () => undefined
        });
        const engineB = createListenStageSync({
            player: b.player,
            now: () => 5_000_000,
            getServerNowMs: () => server.nowMs,
            sendEvent: () => undefined,
            sendReport: () => undefined
        });
        server.join('usr_a');
        engineA.attach('usr_a');
        engineA.onSnapshot(stageSnapshot(null, { rev: 0 }), {
            reset: true
        });

        const unsubscribeB = server.subscribe((event) => {
            engineB.onEvent(event);
        });
        server.join('usr_b');
        engineB.attach('usr_b');
        engineB.onSnapshot(server.snapshot(), { reset: true });

        const tracks = [1, 2, 3, 4].map(listenTrack);
        // A 双击第 4 首：整单替换，从头播放第 4 首
        a.actions.queueReplace(tracks, 3);
        await flush();

        expect(sentA).toEqual(['queue_replace']);
        expect(b.state.queue.map((item) => item.uid)).toEqual([
            'u1',
            'u2',
            'u3',
            'u4'
        ]);
        expect(b.state.index).toBe(3);
        expect(b.state.current?.uid).toBe('u4');
        expect(b.state.playing).toBe(true);
        expect(server.state?.queue.map((item) => item.uid)).toEqual(
            b.state.queue.map((item) => item.uid)
        );
        expect(server.state?.currentUid).toBe('u4');

        // A 拖动进度 → B 跟上
        a.actions.seekTo(42_000);
        await flush();
        expect(server.state?.positionMs).toBe(42_000);
        expect(b.state.positionMs).toBe(42_000);

        // A 暂停 → B 也暂停
        a.actions.pause();
        await flush();
        expect(server.state?.playing).toBe(false);
        expect(b.state.playing).toBe(false);
        expect(sentA).toEqual(['queue_replace', 'seek', 'pause']);
        unsubscribeB();
    });

    it('B 中途加入时直接拿到完整状态并定位到正确进度', async () => {
        const server = new FakeStageServer();
        server.nowMs = 8_000_000;
        server.join('usr_a');
        server.postEvent('usr_a', {
            type: 'queue_replace',
            stage: 'listen',
            payload: {
                queue: [1, 2, 3].map(listenTrack),
                currentUid: 'u3',
                positionMs: 10_000,
                playing: true
            },
            clientSeq: 1
        });
        // 云端时间过去了 5 秒：外推到 15 秒
        server.nowMs += 5_000;

        const b = createFakeListenPlayer();
        const engineB = createListenStageSync({
            player: b.player,
            now: () => 9_000_000,
            getServerNowMs: () => server.nowMs,
            sendEvent: () => undefined,
            sendReport: () => undefined
        });
        engineB.attach('usr_b');
        engineB.onSnapshot(server.snapshot(), { reset: true });

        expect(b.state.queue.map((item) => item.uid)).toEqual([
            'u1',
            'u2',
            'u3'
        ]);
        expect(b.state.current?.uid).toBe('u3');
        expect(b.state.playing).toBe(true);
        expect(b.state.positionMs).toBe(15_000);
    });
});

type RecordedToast = { key: string; values?: Record<string, unknown> };

function createListenPair(options: {
    queue: NeteaseQueueItem[];
    currentUid: string;
    positionMs?: number;
    playing?: boolean;
    settingsA?: {
        vipSongPolicy?: unknown;
        hostOnlyControls?: unknown;
        hostUserId?: unknown;
    };
    settingsB?: {
        vipSongPolicy?: unknown;
        hostOnlyControls?: unknown;
        hostUserId?: unknown;
    };
}) {
    const server = new FakeStageServer();
    server.nowMs = 5_000_000;
    server.join('usr_a');
    server.postEvent('usr_a', {
        type: 'queue_replace',
        stage: 'listen',
        payload: {
            queue: options.queue,
            currentUid: options.currentUid,
            positionMs: options.positionMs ?? 0,
            playing: options.playing ?? true
        },
        clientSeq: 1
    });
    const a = createFakeListenPlayer();
    const b = createFakeListenPlayer();
    let now = 5_000_000;
    const sentA: Array<{ type: string; payload: unknown }> = [];
    const sentB: Array<{ type: string; payload: unknown }> = [];
    const toastsA: RecordedToast[] = [];
    const toastsB: RecordedToast[] = [];
    const translate = (key: string, values?: Record<string, unknown>) =>
        values ? `${key} ${String(values.title ?? '')}` : key;
    const engineA = createListenStageSync({
        player: a.player,
        now: () => now,
        getServerNowMs: () => server.nowMs,
        getChannelSettings: () =>
            options.settingsA ?? {
                vipSongPolicy: 'skip',
                hostOnlyControls: false,
                hostUserId: 'usr_a'
            },
        translate,
        toast: (key, values) => {
            toastsA.push({ key, values });
        },
        sendEvent: (type, payload) => {
            sentA.push({ type, payload });
            server.postEvent('usr_a', {
                type,
                stage: 'listen',
                payload,
                clientSeq: sentA.length + 10
            });
        },
        sendReport: () => undefined
    });
    const engineB = createListenStageSync({
        player: b.player,
        now: () => now,
        getServerNowMs: () => server.nowMs,
        getChannelSettings: () =>
            options.settingsB ?? {
                vipSongPolicy: 'skip',
                hostOnlyControls: false,
                hostUserId: 'usr_a'
            },
        translate,
        toast: (key, values) => {
            toastsB.push({ key, values });
        },
        sendEvent: (type, payload) => {
            sentB.push({ type, payload });
            server.postEvent('usr_b', {
                type,
                stage: 'listen',
                payload,
                clientSeq: sentB.length + 100
            });
        },
        sendReport: () => undefined
    });
    server.subscribe((event) => {
        engineA.onEvent(event);
        engineB.onEvent(event);
    });
    engineA.attach('usr_a');
    engineB.attach('usr_b');
    const snapshot = server.snapshot();
    engineA.onSnapshot(snapshot, { reset: true });
    engineB.onSnapshot(snapshot, { reset: true });
    return {
        server,
        a,
        b,
        engineA,
        engineB,
        sentA,
        sentB,
        toastsA,
        toastsB,
        advance(ms = 10) {
            now += ms;
            server.nowMs += ms;
        }
    };
}

describe('VIP 专属歌曲处理（一起听）', () => {
    it('默认设置（skip）：非 VIP 客户端发现当前曲目无法播放时发 track 到下一条，VIP 客户端跟随', async () => {
        const h = createListenPair({
            queue: [listenTrack(1), listenTrack(2), listenTrack(3)],
            currentUid: 'u1',
            positionMs: 3_000
        });
        expect(h.a.state.current?.uid).toBe('u1');
        expect(h.b.state.current?.uid).toBe('u1');

        // 非 VIP 客户端：取不到播放地址（播放器自动跳到下一首并保留 error）
        h.b.setState({ playing: false, error: '需要 VIP 才能播放' });
        await flush();

        expect(h.sentB).toEqual([
            { type: 'track', payload: { uid: 'u2', positionMs: 0 } }
        ]);
        expect(h.sentA).toEqual([]);
        expect(h.server.state?.currentUid).toBe('u2');
        expect(h.server.state?.playing).toBe(true);
        // 发现问题的本机直接切到下一首，而不是被拉回原曲目
        expect(h.b.state.current?.uid).toBe('u2');
        expect(h.b.state.playing).toBe(true);
        expect(h.b.state.error).toBeNull();
        expect(h.toastsB).toEqual([
            {
                key: 'view.channel.core.vip_skipped',
                values: { title: '歌曲 1' }
            }
        ]);
        // VIP 客户端只是跟随，不额外发事件
        expect(h.a.state.current?.uid).toBe('u2');
        expect(h.a.state.playing).toBe(true);
        expect(h.toastsA).toEqual([]);
    });

    it('默认设置（skip）：清单只有一首时改为发布 pause 并提示', async () => {
        const h = createListenPair({
            queue: [listenTrack(1)],
            currentUid: 'u1',
            positionMs: 3_000
        });
        h.b.setState({ playing: false, error: '需要 VIP 才能播放' });
        await flush();

        expect(h.sentB).toEqual([
            { type: 'pause', payload: { positionMs: 3_000 } }
        ]);
        expect(h.server.state?.playing).toBe(false);
        expect(h.server.state?.currentUid).toBe('u1');
        expect(h.b.state.current?.uid).toBe('u1');
        expect(h.b.state.playing).toBe(false);
        expect(h.b.state.error).toBe('需要 VIP 才能播放');
        expect(h.toastsB).toEqual([
            {
                key: 'view.channel.core.vip_trial_unavailable',
                values: { title: '歌曲 1' }
            }
        ]);
    });

    it('默认设置（skip）：当前是最后一首时下一条回到第一条', async () => {
        const h = createListenPair({
            queue: [listenTrack(1), listenTrack(2)],
            currentUid: 'u2'
        });
        h.b.setState({ playing: false, error: '需要 VIP 才能播放' });
        await flush();

        expect(h.sentB).toEqual([
            { type: 'track', payload: { uid: 'u1', positionMs: 0 } }
        ]);
        expect(h.server.state?.currentUid).toBe('u1');
        expect(h.b.state.current?.uid).toBe('u1');
    });

    it('连续 5 次自动跳过后停止并拉回当前曲目暂停、提示', async () => {
        const h = createListenPair({
            queue: [1, 2, 3, 4, 5, 6].map(listenTrack),
            currentUid: 'u1'
        });
        for (let step = 0; step < 5; step += 1) {
            h.advance();
            h.b.setState({ playing: false, error: '需要 VIP 才能播放' });
            await flush();
            expect(h.b.state.current?.uid).toBe(`u${step + 2}`);
        }
        expect(h.sentB).toEqual([
            { type: 'track', payload: { uid: 'u2', positionMs: 0 } },
            { type: 'track', payload: { uid: 'u3', positionMs: 0 } },
            { type: 'track', payload: { uid: 'u4', positionMs: 0 } },
            { type: 'track', payload: { uid: 'u5', positionMs: 0 } },
            { type: 'track', payload: { uid: 'u6', positionMs: 0 } }
        ]);
        expect(h.server.state?.currentUid).toBe('u6');
        expect(h.toastsB.map((entry) => entry.key)).toEqual([
            'view.channel.core.vip_skipped',
            'view.channel.core.vip_skipped',
            'view.channel.core.vip_skipped',
            'view.channel.core.vip_skipped',
            'view.channel.core.vip_skipped'
        ]);

        // 第 6 首也放不了：停止自动跳过，把本机拉回当前曲目并暂停
        h.advance();
        h.b.setState({ playing: false, error: '需要 VIP 才能播放' });
        await flush();

        expect(h.sentB).toHaveLength(5);
        expect(h.server.state?.currentUid).toBe('u6');
        expect(h.server.state?.playing).toBe(true);
        expect(h.b.state.current?.uid).toBe('u6');
        expect(h.b.state.playing).toBe(false);
        expect(h.toastsB.at(-1)).toEqual({
            key: 'view.channel.core.vip_skip_stopped'
        });
    });

    it('hostOnlyControls 下非房主发不出跳过：退回试听后暂停行为并提示 host_only', async () => {
        const h = createListenPair({
            queue: [listenTrack(1), listenTrack(2)],
            currentUid: 'u1',
            settingsB: {
                vipSongPolicy: 'skip',
                hostOnlyControls: true,
                hostUserId: 'usr_host'
            }
        });
        // 有试听片段：允许先播试听，不发布跳过事件
        h.b.setState({
            playing: true,
            positionMs: 0,
            trial: { startMs: 0, endMs: 30_000 }
        });
        await flush();
        expect(h.sentB).toEqual([]);
        expect(h.b.state.current?.uid).toBe('u1');
        expect(h.b.state.playing).toBe(true);
        expect(h.b.state.trial).toEqual({ startMs: 0, endMs: 30_000 });
        expect(h.toastsB).toEqual([
            { key: 'view.channel.core.vip_skip_host_only' }
        ]);

        // 试听播完、播放器自动跳到下一首：拉回频道当前曲目并暂停
        h.b.setState({ positionMs: 30_000 });
        h.b.setState({
            index: 1,
            current: h.b.state.queue[1],
            positionMs: 0,
            playing: true,
            loading: false,
            trial: null
        });
        await flush();

        expect(h.sentB).toEqual([]);
        expect(h.b.state.current?.uid).toBe('u1');
        expect(h.b.state.playing).toBe(false);
        expect(h.b.state.error).toContain('view.channel.core.vip_trial_paused');
        expect(h.toastsB.map((entry) => entry.key)).toEqual([
            'view.channel.core.vip_skip_host_only',
            'view.channel.core.vip_trial_paused'
        ]);
    });

    it('hostOnlyControls 下非房主完全没有播放地址：不发布跳过，拉回暂停并提示 host_only', async () => {
        const h = createListenPair({
            queue: [listenTrack(1), listenTrack(2)],
            currentUid: 'u1',
            settingsB: {
                vipSongPolicy: 'skip',
                hostOnlyControls: true,
                hostUserId: 'usr_host'
            }
        });
        h.b.setState({ playing: false, error: '需要 VIP 才能播放' });
        await flush();

        expect(h.sentB).toEqual([]);
        expect(h.server.state?.currentUid).toBe('u1');
        expect(h.b.state.current?.uid).toBe('u1');
        expect(h.b.state.playing).toBe(false);
        expect(h.b.state.error).toBe('需要 VIP 才能播放');
        expect(h.toastsB).toEqual([
            { key: 'view.channel.core.vip_skip_host_only' }
        ]);
    });

    it('trial：有试听片段时先播试听，播完自动换歌时拉回当前曲目暂停并提示', async () => {
        const h = createListenPair({
            queue: [listenTrack(1), listenTrack(2)],
            currentUid: 'u1',
            settingsB: {
                vipSongPolicy: 'trial',
                hostOnlyControls: false,
                hostUserId: 'usr_a'
            }
        });
        // 只有试听片段：先允许本机播放
        h.b.setState({
            playing: true,
            positionMs: 10_000,
            trial: { startMs: 10_000, endMs: 20_000 }
        });
        await flush();
        expect(h.sentB).toEqual([]);
        expect(h.toastsB).toEqual([]);
        expect(h.b.state.current?.uid).toBe('u1');
        expect(h.b.state.playing).toBe(true);
        expect(h.b.state.trial).toEqual({ startMs: 10_000, endMs: 20_000 });

        // 试听进度推进（和完整版位置有偏差）不发布 seek
        h.advance(500);
        h.b.setState({ positionMs: 19_500 });
        await flush();
        expect(h.sentB).toEqual([]);

        // 试听播完：播放器自动跳到下一首
        h.advance(500);
        h.b.setState({ positionMs: 20_000 });
        h.b.setState({
            index: 1,
            current: h.b.state.queue[1],
            positionMs: 0,
            playing: true,
            loading: false,
            trial: null
        });
        await flush();

        expect(h.sentB).toEqual([]);
        expect(h.server.state?.currentUid).toBe('u1');
        expect(h.b.state.current?.uid).toBe('u1');
        expect(h.b.state.playing).toBe(false);
        expect(h.b.state.error).toContain('view.channel.core.vip_trial_paused');
        expect(h.toastsB).toEqual([
            {
                key: 'view.channel.core.vip_trial_paused',
                values: { title: '歌曲 1' }
            }
        ]);
        // VIP 客户端没有收到任何控制事件，仍在播原曲
        expect(h.a.state.current?.uid).toBe('u1');
        expect(h.a.state.playing).toBe(true);
    });

    it('trial：完全没有播放地址时立即拉回当前曲目暂停、显示原因并提示', async () => {
        const h = createListenPair({
            queue: [listenTrack(1), listenTrack(2)],
            currentUid: 'u1',
            settingsB: {
                vipSongPolicy: 'trial',
                hostOnlyControls: false,
                hostUserId: 'usr_a'
            }
        });
        h.b.setState({ playing: false, error: '需要 VIP 才能播放' });
        await flush();

        expect(h.sentB).toEqual([]);
        expect(h.b.state.current?.uid).toBe('u1');
        expect(h.b.state.playing).toBe(false);
        expect(h.b.state.error).toBe('需要 VIP 才能播放');
        expect(h.toastsB).toEqual([
            {
                key: 'view.channel.core.vip_trial_unavailable',
                values: { title: '歌曲 1' }
            }
        ]);
    });

    it('设置从 trial 改成 skip：已经在播的试听不回溯跳过，试听播完后按新设置处理', async () => {
        const settingsB: {
            vipSongPolicy: unknown;
            hostOnlyControls: boolean;
            hostUserId: string;
        } = {
            vipSongPolicy: 'trial',
            hostOnlyControls: false,
            hostUserId: 'usr_a'
        };
        const h = createListenPair({
            queue: [listenTrack(1), listenTrack(2)],
            currentUid: 'u1',
            settingsB
        });
        h.b.setState({
            playing: true,
            positionMs: 0,
            trial: { startMs: 0, endMs: 30_000 }
        });
        await flush();
        expect(h.sentB).toEqual([]);

        // 设置改成 skip：正在播的试听不回溯跳过
        settingsB.vipSongPolicy = 'skip';
        h.advance(500);
        h.b.setState({ positionMs: 5_000 });
        await flush();
        expect(h.sentB).toEqual([]);
        expect(h.b.state.current?.uid).toBe('u1');
        expect(h.b.state.playing).toBe(true);

        // 试听播完自动换歌：按当前 skip 设置跳到下一条
        h.b.setState({ positionMs: 30_000 });
        h.b.setState({
            index: 1,
            current: h.b.state.queue[1],
            positionMs: 0,
            playing: true,
            loading: false,
            trial: null
        });
        await flush();
        expect(h.sentB).toEqual([
            { type: 'track', payload: { uid: 'u2', positionMs: 0 } }
        ]);
        expect(h.b.state.current?.uid).toBe('u2');
    });

    it('快照里的 vipSongPolicy 缺失或非法时按默认 skip 处理', async () => {
        const h = createListenPair({
            queue: [listenTrack(1), listenTrack(2)],
            currentUid: 'u1',
            settingsB: { vipSongPolicy: 'not-a-policy' }
        });
        h.b.setState({ playing: false, error: '需要 VIP 才能播放' });
        await flush();
        expect(h.sentB).toEqual([
            { type: 'track', payload: { uid: 'u2', positionMs: 0 } }
        ]);
    });
});

describe('放映厅引擎', () => {
    beforeEach(() => {
        registerCinemaPlayer(null);
    });
    afterEach(() => {
        registerCinemaPlayer(null);
    });

    it('没有注册播放器时记住远端状态，注册后立刻应用', () => {
        const engine = createWatchStageSync({
            now: () => 100_000,
            getServerNowMs: () => 900_000,
            sendEvent: () => undefined,
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'watch',
                    queue: [watchItem('w1', 'BV1aaaaaaaaa')],
                    currentUid: 'w1',
                    positionMs: 4_000,
                    playing: true
                },
                {
                    rev: 2,
                    anchorServerMs: 900_000,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );

        const handle = createFakeCinemaHandle(null);
        registerCinemaPlayer(handle.handle);

        expect(handle.applied).toHaveLength(1);
        expect(handle.applied[0].item?.uid).toBe('w1');
        expect(handle.applied[0].positionMs).toBe(4_000);
        expect(handle.applied[0].playing).toBe(true);
        engine.detach();
    });

    it('注册播放器后远端目标先到、播放器自己应用到相同进度并播放：不发出控制事件', async () => {
        const sent: Array<{ type: string; payload: unknown }> = [];
        const engine = createWatchStageSync({
            now: () => 100_000,
            getServerNowMs: () => 900_000,
            sendEvent: (type, payload) => {
                sent.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        const handle = createFakeCinemaHandle(null);
        registerCinemaPlayer(handle.handle);

        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'watch',
                    queue: [watchItem('w1', 'BV1aaaaaaaaa')],
                    currentUid: 'w1',
                    positionMs: 4_000,
                    playing: true
                },
                {
                    rev: 2,
                    anchorServerMs: 900_000,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        expect(handle.applied).toHaveLength(1);

        // 播放器自己按快照应用进度并开始播放，回传一批状态通知（含加载中间态）
        handle.setState({
            uid: 'w1',
            bvid: 'BV1aaaaaaaaa',
            cid: 1,
            positionMs: 4_000,
            durationMs: 60_000,
            playing: false,
            status: 'loading'
        });
        await flush();
        handle.setState({
            uid: 'w1',
            bvid: 'BV1aaaaaaaaa',
            cid: 1,
            positionMs: 4_000,
            durationMs: 60_000,
            playing: true,
            status: 'ready'
        });
        await flush();
        expect(sent).toEqual([]);
        engine.detach();
    });

    it('没有播放器时不上报、显示同步中；注册并应用后才上报和判定已同步', () => {
        const serverNow = 900_000;
        const reports: Array<{
            stage: string;
            rev: number;
            positionMs: number;
            playing: boolean;
        }> = [];
        const engine = createWatchStageSync({
            now: () => 100_000,
            getServerNowMs: () => serverNow,
            sendEvent: () => undefined,
            sendReport: (body) => {
                reports.push(body);
            }
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'watch',
                    queue: [watchItem('w1', 'BV1aaaaaaaaa')],
                    currentUid: 'w1',
                    positionMs: 4_000,
                    playing: true
                },
                {
                    rev: 2,
                    anchorServerMs: serverNow,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        expect(reports).toHaveLength(0);
        expect(engine.getSyncView(serverNow, 'online')).toEqual({
            status: 'syncing',
            driftMs: null
        });

        const handle = createFakeCinemaHandle(null);
        registerCinemaPlayer(handle.handle);
        expect(handle.applied).toHaveLength(1);
        expect(reports).toHaveLength(1);
        expect(reports[0]).toMatchObject({
            stage: 'watch',
            rev: 2,
            playing: true
        });
        expect(engine.getSyncView(serverNow, 'online')).toMatchObject({
            status: 'synced'
        });
        engine.detach();
    });

    it('播放器换了一个视频时只发一次 queue_replace / track，不发零散事件', async () => {
        let now = 100_000;
        let serverNow = 900_000;
        const sent: Array<{ type: string; payload: Record<string, unknown> }> =
            [];
        const engine = createWatchStageSync({
            now: () => now,
            getServerNowMs: () => serverNow,
            sendEvent: (type, payload) => {
                sent.push({
                    type,
                    payload: payload as Record<string, unknown>
                });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'watch',
                    queue: [
                        watchItem('w1', 'BV1aaaaaaaaa'),
                        watchItem('w2', 'BV1bbbbbbbbb')
                    ],
                    currentUid: 'w1',
                    positionMs: 1_000,
                    playing: true
                },
                {
                    rev: 1,
                    anchorServerMs: serverNow,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        const handle = createFakeCinemaHandle(null);
        registerCinemaPlayer(handle.handle);
        expect(handle.applied[0].item?.uid).toBe('w1');
        sent.length = 0;

        // 换成一个待播清单里已有的视频：只发 track
        handle.setState({
            uid: 'w2',
            bvid: 'BV1bbbbbbbbb',
            cid: 1,
            positionMs: 0,
            durationMs: 60_000,
            playing: true,
            status: 'loading'
        });
        handle.setState({
            uid: 'w2',
            bvid: 'BV1bbbbbbbbb',
            cid: 1,
            positionMs: 0,
            durationMs: 60_000,
            playing: true,
            status: 'ready'
        });
        await flush();
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
            type: 'track',
            payload: { uid: 'w2', positionMs: 0 }
        });

        // 换成一个不在清单里的新视频：只发一次 queue_replace
        sent.length = 0;
        handle.setState({
            uid: 'w3',
            bvid: 'BV1ccccccccc',
            cid: 2,
            positionMs: 500,
            durationMs: 90_000,
            playing: true,
            status: 'loading'
        });
        handle.setState({
            uid: 'w3',
            bvid: 'BV1ccccccccc',
            cid: 2,
            positionMs: 500,
            durationMs: 90_000,
            playing: true,
            status: 'ready'
        });
        await flush();
        expect(sent).toHaveLength(1);
        expect(sent[0].type).toBe('queue_replace');
        const queue = sent[0].payload.queue as WatchItem[];
        expect(queue.map((item) => item.uid)).toEqual(['w1', 'w2', 'w3']);
        expect(sent[0].payload.currentUid).toBe('w3');
        expect(sent[0].payload.playing).toBe(true);
        engine.detach();
    });
});

describe('引擎规则：clientSeq / 本机优先窗口 / 计时员 / 上报与同步状态', () => {
    it('远端 seek 到 0 会落地且不回声；播完重播本地 0 进度会发 seek(0)', async () => {
        let now = 100_000;
        const serverNow = 900_000;
        const fake = createFakeListenPlayer();
        const sent: Array<{ type: string; payload: unknown }> = [];
        const engine = createListenStageSync({
            player: fake.player,
            now: () => now,
            getServerNowMs: () => serverNow,
            sendEvent: (type, payload) => {
                sent.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 60_000,
                    playing: true
                },
                {
                    rev: 1,
                    anchorServerMs: serverNow,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        expect(fake.state.positionMs).toBe(60_000);
        sent.length = 0;

        // 远端归零（仍在播放）：必须真的 seek 到 0，且不能回发
        engine.onEvent({
            seq: 30,
            atMs: serverNow,
            fromUserId: 'usr_b',
            stage: 'listen',
            clientSeq: 1,
            type: 'seek',
            payload: { positionMs: 0 }
        });
        await flush();
        expect(fake.state.positionMs).toBe(0);
        expect(fake.state.playing).toBe(true);
        expect(sent).toEqual([]);

        // 播放到末尾后重播（本地进度回到 0）：应发布 seek(0)
        fake.actions.seekTo(179_000);
        await flush();
        // 服务端确认了这一进度
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 179_000,
                    playing: true
                },
                {
                    rev: 2,
                    anchorServerMs: serverNow,
                    participants: ['usr_me']
                }
            )
        );
        sent.length = 0;
        now += 1_000;
        fake.actions.seekTo(0);
        await flush();
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
            type: 'seek',
            payload: { positionMs: 0 }
        });
        engine.detach();
    });

    it('有播放器时 playing 与云端不一致不能判成 synced', async () => {
        const fake = createFakeListenPlayer();
        const engine = createListenStageSync({
            player: fake.player,
            now: () => 100_000,
            getServerNowMs: () => 900_000,
            sendEvent: () => undefined,
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 1_000,
                    playing: true
                },
                {
                    rev: 1,
                    anchorServerMs: 900_000,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        expect(engine.getSyncView(900_000, 'online').status).toBe('synced');
        fake.actions.pause();
        // 微任务尚未把本机暂停发出去 / 云端版本还没变：playing 已经不一致
        expect(engine.getSyncView(900_000, 'online').status).toBe('syncing');
        await flush();
        engine.detach();
    });

    it('publishState 超过 256KB 状态上限时拒绝发送且不改基线', () => {
        const fake = createFakeListenPlayer();
        const sent: Array<{ type: string; payload: unknown }> = [];
        const engine = createListenStageSync({
            player: fake.player,
            now: () => 100_000,
            getServerNowMs: () => 500_000,
            sendEvent: (type, payload) => {
                sent.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 0,
                    playing: false
                },
                {
                    rev: 1,
                    anchorServerMs: 500_000,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        sent.length = 0;
        const huge = {
            ...listenTrack(1),
            name: 'x'.repeat(300 * 1024)
        };
        expect(
            engine.publishState(
                {
                    kind: 'listen',
                    queue: [huge],
                    currentUid: 'u1',
                    positionMs: 0,
                    playing: false
                },
                { forceQueueReplace: true }
            )
        ).toBe(false);
        expect(sent).toEqual([]);

        expect(
            engine.publishState({
                kind: 'listen',
                queue: [listenTrack(1)],
                currentUid: 'u1',
                positionMs: 0,
                playing: true
            })
        ).toBe(true);
        expect(sent).toHaveLength(1);
        expect(engine.isAttached()).toBe(true);
    });

    it('clientSeq 不大于上一次已应用序号的事件被丢弃', async () => {
        let now = 100_000;
        const serverNow = 900_000;
        const fake = createFakeListenPlayer();
        const engine = createListenStageSync({
            player: fake.player,
            now: () => now,
            getServerNowMs: () => serverNow,
            sendEvent: () => undefined,
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1), listenTrack(2)],
                    currentUid: 'u1',
                    positionMs: 0,
                    playing: true
                },
                {
                    rev: 1,
                    anchorServerMs: serverNow,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        const trackEvent = (
            seq: number,
            clientSeq: number,
            uid: string
        ): ChannelEvent => ({
            seq,
            atMs: serverNow,
            fromUserId: 'usr_b',
            stage: 'listen',
            clientSeq,
            type: 'track',
            payload: { uid, positionMs: 0 }
        });
        engine.onEvent(trackEvent(10, 2, 'u2'));
        expect(fake.state.current?.uid).toBe('u2');
        // 旧序号：丢弃
        engine.onEvent(trackEvent(11, 1, 'u1'));
        expect(fake.state.current?.uid).toBe('u2');
        // 相同序号：丢弃
        engine.onEvent(trackEvent(12, 2, 'u1'));
        expect(fake.state.current?.uid).toBe('u2');
        // 更大的序号：应用
        engine.onEvent(trackEvent(13, 3, 'u1'));
        expect(fake.state.current?.uid).toBe('u1');
    });

    it('同一批里的多条控制事件按顺序应用（后一条基于前一条的新队列）', async () => {
        const fake = createFakeListenPlayer();
        const engine = createListenStageSync({
            player: fake.player,
            now: () => 100_000,
            getServerNowMs: () => 900_000,
            sendEvent: () => undefined,
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 0,
                    playing: false
                },
                {
                    rev: 1,
                    anchorServerMs: 900_000,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        // 快照还没更新（rev 仍是 1）：先收到整单替换，再收到切换到新清单里的下一首
        engine.onEvent({
            seq: 30,
            atMs: 900_000,
            fromUserId: 'usr_b',
            stage: 'listen',
            clientSeq: 1,
            type: 'queue_replace',
            payload: {
                queue: [listenTrack(2), listenTrack(3)],
                currentUid: 'u2',
                positionMs: 1_000,
                playing: true
            }
        });
        engine.onEvent({
            seq: 31,
            atMs: 900_000,
            fromUserId: 'usr_b',
            stage: 'listen',
            clientSeq: 2,
            type: 'track',
            payload: { uid: 'u3', positionMs: 0 }
        });
        expect(fake.state.queue.map((item) => item.uid)).toEqual(['u2', 'u3']);
        expect(fake.state.current?.uid).toBe('u3');
    });

    it('本机优先窗口内不应用别人的控制事件（快照照常更新），窗口结束后以云端为准', async () => {
        let now = 100_000;
        let serverNow = 900_000;
        const fake = createFakeListenPlayer();
        const sent: string[] = [];
        const engine = createListenStageSync({
            player: fake.player,
            now: () => now,
            getServerNowMs: () => serverNow,
            sendEvent: (type) => {
                sent.push(type);
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1), listenTrack(2)],
                    currentUid: 'u1',
                    positionMs: 0,
                    playing: true
                },
                {
                    rev: 1,
                    anchorServerMs: serverNow,
                    participants: ['usr_b', 'usr_me']
                }
            ),
            { reset: true }
        );
        // 本机暂停（发出 pause，进入 3 秒优先窗口）
        fake.actions.pause();
        await flush();
        expect(sent).toEqual(['pause']);

        // 别人的 track 事件在窗口内到达：不应用
        engine.onEvent({
            seq: 20,
            atMs: serverNow + 100,
            fromUserId: 'usr_b',
            stage: 'listen',
            clientSeq: 1,
            type: 'track',
            payload: { uid: 'u2', positionMs: 0 }
        });
        expect(fake.state.current?.uid).toBe('u1');

        // 快照照常更新：服务端已经是 u2
        serverNow += 100;
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1), listenTrack(2)],
                    currentUid: 'u2',
                    positionMs: 0,
                    playing: false
                },
                {
                    rev: 2,
                    anchorServerMs: serverNow,
                    participants: ['usr_b', 'usr_me']
                }
            )
        );
        // 窗口内仍不应用
        expect(fake.state.current?.uid).toBe('u1');

        // 窗口结束后以云端为准
        now += STAGE_LOCAL_PRIORITY_MS + 10;
        serverNow += STAGE_LOCAL_PRIORITY_MS + 10;
        engine.tick(serverNow);
        expect(fake.state.current?.uid).toBe('u2');
        expect(fake.state.playing).toBe(false);
        expect(engine.getAppliedRev()).toBe(2);
    });

    it('计时员只由参加者列表第一位担任', () => {
        let now = 100_000;
        let serverNow = 900_000;
        const fake = createFakeListenPlayer();
        const sent: Array<{ type: string; payload: unknown }> = [];
        const engine = createListenStageSync({
            player: fake.player,
            now: () => now,
            getServerNowMs: () => serverNow,
            sendEvent: (type, payload) => {
                sent.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 2_000,
                    playing: true
                },
                {
                    rev: 1,
                    anchorServerMs: serverNow,
                    participants: ['usr_me', 'usr_b']
                }
            ),
            { reset: true }
        );
        // 第一次 tick 只初始化计时器
        engine.tick(serverNow);
        expect(sent.filter((entry) => entry.type === 'tick')).toHaveLength(0);
        serverNow += 10_000;
        now += 10_000;
        engine.tick(serverNow);
        const ticks = sent.filter((entry) => entry.type === 'tick');
        expect(ticks).toHaveLength(1);
        expect(ticks[0].payload).toEqual({ positionMs: 12_000 });

        // 换别人排第一：不再发 tick（同一份快照只换 participants）
        const updated = stageSnapshot(
            {
                kind: 'listen',
                queue: [listenTrack(1)],
                currentUid: 'u1',
                positionMs: 12_000,
                playing: true
            },
            {
                rev: 1,
                anchorServerMs: serverNow,
                participants: ['usr_b', 'usr_me']
            }
        );
        engine.onSnapshot(updated);
        serverNow += 10_000;
        now += 10_000;
        engine.tick(serverNow);
        expect(sent.filter((entry) => entry.type === 'tick')).toHaveLength(1);
    });

    it('上报在应用远端状态后立刻发出，之后每 10 秒一次；stageSync 按版本与 2500ms 容差判定', () => {
        let now = 100_000;
        let serverNow = 900_000;
        const fake = createFakeListenPlayer();
        const reports: Array<{
            stage: string;
            rev: number;
            positionMs: number;
            playing: boolean;
        }> = [];
        const engine = createListenStageSync({
            player: fake.player,
            now: () => now,
            getServerNowMs: () => serverNow,
            sendEvent: () => undefined,
            sendReport: (body) => {
                reports.push(body);
            }
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 10_000,
                    playing: true
                },
                {
                    rev: 3,
                    anchorServerMs: serverNow,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        expect(reports).toHaveLength(1);
        expect(reports[0]).toMatchObject({
            stage: 'listen',
            rev: 3,
            playing: true
        });
        expect(engine.getSyncView(serverNow, 'online')).toMatchObject({
            status: 'synced'
        });

        // 连接中断 → reconnecting
        expect(engine.getSyncView(serverNow, 'reconnecting').status).toBe(
            'reconnecting'
        );

        // 进度差在 2500ms 内仍算 synced；超过则 syncing
        const drift = engine.getSyncView(serverNow + 2_000, 'online');
        expect(drift.status).toBe('synced');
        const mismatch = engine.getSyncView(serverNow + 3_000, 'online');
        expect(mismatch.status).toBe('syncing');
        expect(Math.abs(mismatch.driftMs ?? 0)).toBeGreaterThan(2_500);

        // 每 10 秒再上报一次
        serverNow += 10_000;
        now += 10_000;
        engine.tick(serverNow);
        expect(reports.length).toBeGreaterThanOrEqual(2);
    });

    it('每 5 秒进度对齐：超出 2500ms 时悄悄跳过去、不发事件', () => {
        let now = 100_000;
        let serverNow = 900_000;
        const fake = createFakeListenPlayer();
        const sent: string[] = [];
        const engine = createListenStageSync({
            player: fake.player,
            now: () => now,
            getServerNowMs: () => serverNow,
            sendEvent: (type) => {
                sent.push(type);
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 10_000,
                    playing: true
                },
                {
                    rev: 1,
                    anchorServerMs: serverNow,
                    participants: ['usr_me']
                }
            ),
            { reset: true }
        );
        // 本机停在 10 秒，云端外推已过 6 秒 → 6980ms 差
        now += 5_000;
        serverNow += 5_000;
        engine.tick(serverNow);
        expect(fake.state.positionMs).toBe(15_000);
        expect(sent).toEqual([]);
    });
});
