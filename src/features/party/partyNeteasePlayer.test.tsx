// @vitest-environment jsdom

// 一起听端口 × 真实的 `useNeteasePlayer`：队列记录的 uid 在两端保持一致，
// 远端重排 / 应用共享队列时当前歌曲不换源（不调用 `playTracks`）。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseTrack } from '@/features/netease-music/client/types';

const commandMocks = vi.hoisted(() => ({
    songUrl: vi.fn(),
    lyricLines: vi.fn(),
    mediaUpdate: vi.fn(),
    mediaPlayback: vi.fn(),
    mediaClear: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        neteaseSongUrl: commandMocks.songUrl,
        neteaseLyricLines: commandMocks.lyricLines,
        appMediaSessionUpdate: commandMocks.mediaUpdate,
        appMediaSessionPlayback: commandMocks.mediaPlayback,
        appMediaSessionClear: commandMocks.mediaClear
    }
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

import {
    useNeteasePlayer,
    type NeteaseQueueItem
} from '@/features/netease-music/player';
import { resetNeteasePlayerForTests } from '@/features/netease-music/player/neteasePlayerStore';
import {
    newQueueItems,
    toQueueItems
} from '@/features/netease-music/player/queueUid';

import {
    createListenPlayerPort,
    createPartySync,
    type PartySyncClock
} from './partySync';
import type { PartySharedState } from './partyTypes';

/** 当前队列记录的 uid（`current` 的类型不带 uid，队列记录才带）。 */
function currentUid(): string | undefined {
    const state = useNeteasePlayer.getState();
    return state.queue[state.index]?.uid;
}

function flush(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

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

function fakeClock(): PartySyncClock & { advance: (ms: number) => void } {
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
        }
    };
}

/** 另一端（成员 B）：按真实 store 的语义模拟，含 `queueReplace` 契约。 */
function createMemberPlayer() {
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
            const next = Math.min(Math.max(0, index), queue.length - 1);
            state = {
                ...state,
                queue,
                index: next,
                current: queue[next] ?? null,
                positionMs: 0,
                playing: true,
                error: null
            };
            emit();
        },
        play() {
            calls.push('play');
            state = { ...state, playing: true };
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
            state = {
                ...state,
                queue: [...state.queue, ...newQueueItems(tracks)]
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
            const nextIndex = Math.min(state.index, next.length - 1);
            state = {
                ...state,
                queue: next,
                index: nextIndex,
                current: next[nextIndex] ?? null
            };
            emit();
        },
        queueReplace(items: NeteaseQueueItem[], currentIndex: number) {
            calls.push('queueReplace');
            const queue = toQueueItems(items);
            const nextIndex = Math.min(
                Math.max(0, Math.trunc(currentIndex)),
                queue.length - 1
            );
            const previous =
                state.index >= 0 ? state.queue[state.index] : undefined;
            if (previous && previous.uid === queue[nextIndex].uid) {
                state = {
                    ...state,
                    queue,
                    index: nextIndex,
                    current: queue[nextIndex]
                };
            } else {
                state = {
                    ...state,
                    queue,
                    index: nextIndex,
                    current: queue[nextIndex],
                    positionMs: 0,
                    playing: true
                };
            }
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
        }
    };
}

/** 真实的动作（用例里会临时换成 spy，用完必须还原，否则会漏到下一个用例）。 */
const realActions = {
    playTracks: useNeteasePlayer.getState().playTracks,
    pause: useNeteasePlayer.getState().pause
};

afterEach(() => {
    useNeteasePlayer.setState(realActions);
});

beforeEach(() => {
    resetNeteasePlayerForTests();
    commandMocks.songUrl.mockReset().mockResolvedValue({
        id: 0,
        url: 'https://audio.example.com/x.mp3',
        br: 0,
        level: '',
        type: '',
        size: 0,
        code: 0,
        reason: null,
        freeTrial: null,
        message: null
    });
    commandMocks.lyricLines.mockReset().mockResolvedValue([]);
});

describe('一起听端口 × 真实 useNeteasePlayer', () => {
    it('接收远端 queue_add：保留事件里的 uid，当前歌曲不换源', async () => {
        const player = useNeteasePlayer.getState();
        player.playTracks([track(1), track(2)], 0);
        await flush();
        const playTracks = vi.fn(player.playTracks);
        useNeteasePlayer.setState({ playTracks });

        const port = createListenPlayerPort(useNeteasePlayer);
        port.applyQueueAdd([track(3, 'from-a')], 'end');

        expect(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        ).toEqual(['u1', 'u2', 'from-a']);
        expect(playTracks).not.toHaveBeenCalled();
        expect(currentUid()).toBe('u1');
    });

    it('接收远端重排：只换队列，当前歌曲不换源、不暂停、不改进度', async () => {
        const player = useNeteasePlayer.getState();
        player.playTracks([track(1), track(2), track(3)], 0);
        await flush();
        player.seekTo(5_000);
        const playTracks = vi.fn(player.playTracks);
        const pause = vi.fn(player.pause);
        // 没有挂 `<audio>` 时播放器的 playing 一直是 false；这里只验证「重排不暂停」
        useNeteasePlayer.setState({ playTracks, pause, playing: true });

        const port = createListenPlayerPort(useNeteasePlayer);
        port.applyQueueReorder(['u3', 'u1', 'u2']);

        expect(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        ).toEqual(['u3', 'u1', 'u2']);
        expect(useNeteasePlayer.getState().index).toBe(1);
        expect(currentUid()).toBe('u1');
        expect(useNeteasePlayer.getState().positionMs).toBe(5_000);
        expect(playTracks).not.toHaveBeenCalled();
        expect(pause).not.toHaveBeenCalled();
    });

    it('接收远端删除：按 uid 删掉同一条', async () => {
        useNeteasePlayer
            .getState()
            .playTracks([track(1), track(2), track(3)], 0);
        await flush();
        const port = createListenPlayerPort(useNeteasePlayer);
        port.applyQueueRemove('u2');
        expect(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        ).toEqual(['u1', 'u3']);
        expect(currentUid()).toBe('u1');
    });

    it('应用共享状态：队列不一致时替换队列，当前记录没变就不重载', async () => {
        const player = useNeteasePlayer.getState();
        player.playTracks([track(1), track(2), track(3)], 0);
        await flush();
        player.seekTo(5_000);
        const playTracks = vi.fn(player.playTracks);
        useNeteasePlayer.setState({ playTracks });

        const port = createListenPlayerPort(useNeteasePlayer);
        port.applyShared({
            queue: [track(2), track(1), track(3)],
            index: 1,
            positionMs: 5_000,
            playing: true
        });

        expect(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        ).toEqual(['u2', 'u1', 'u3']);
        expect(useNeteasePlayer.getState().index).toBe(1);
        expect(currentUid()).toBe('u1');
        expect(useNeteasePlayer.getState().positionMs).toBe(5_000);
        expect(playTracks).not.toHaveBeenCalled();
    });

    it('A（真实 store）新增 / 删除 / 重排 → B 的队列 uid 始终一致，当前歌曲不换源', async () => {
        const clock = fakeClock();
        const b = createMemberPlayer();
        const portA = createListenPlayerPort(useNeteasePlayer);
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
            pushSharedState: (state: PartySharedState | null, done) => {
                syncB.handleSharedState(++rev, state, null);
                done(true);
            },
            isHost: () => true,
            clock
        });
        syncA.start();
        syncB.start();

        useNeteasePlayer.getState().playTracks([track(1), track(2)], 0);
        await flush();
        clock.advance(400);
        expect(b.state.queue.map((item) => item.uid)).toEqual(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        );

        // A 追加一首
        useNeteasePlayer.getState().queueAppend([track(3)]);
        expect(b.state.queue.map((item) => item.uid)).toEqual(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        );
        expect(b.calls).not.toContain('playTracks');

        // A 删除第二首
        useNeteasePlayer.getState().queueRemove(1);
        expect(b.state.queue.map((item) => item.id)).toEqual([1, 3]);
        expect(b.state.queue.map((item) => item.uid)).toEqual(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        );

        // A 重排
        const before = b.state.current?.uid;
        b.calls.length = 0;
        const queue = useNeteasePlayer.getState().queue;
        useNeteasePlayer.getState().queueReplace([queue[1], queue[0]], 1);
        expect(b.state.queue.map((item) => item.uid)).toEqual(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        );
        expect(b.calls[0]).toBe('queueReplace');
        expect(b.calls).not.toContain('playTracks');
        expect(b.state.current?.uid).toBe(before);

        syncA.stop();
        syncB.stop();
    });
});
