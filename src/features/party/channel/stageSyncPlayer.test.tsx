// @vitest-environment jsdom

// 一起听引擎 × 真实的 `useNeteasePlayer`：playTracks 先写队列再改当前曲目，
// 中间状态不能发布，只发出一次 queue_replace。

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

import { createListenStageSync } from './stageSync';

function flush(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function track(id: number): NeteaseTrack {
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
        pop: 0
    };
}

function currentQueueUid(): string | null {
    const state = useNeteasePlayer.getState();
    return state.queue[state.index]?.uid ?? null;
}

beforeEach(() => {
    resetNeteasePlayerForTests();
    localStorage.clear();
    commandMocks.songUrl.mockReset().mockResolvedValue({
        id: 0,
        url: 'https://audio.example.com/x.mp3',
        br: 0,
        level: '',
        type: '',
        size: 0,
        code: 0,
        reason: 'ok',
        freeTrial: null,
        message: null
    });
    commandMocks.lyricLines.mockReset().mockResolvedValue([]);
});

afterEach(() => {
    resetNeteasePlayerForTests();
});

describe('一起听引擎 × 真实 useNeteasePlayer', () => {
    it('playTracks 的中间状态不发布，只发出一次 queue_replace', async () => {
        const events: Array<{ type: string; payload: unknown }> = [];
        const engine = createListenStageSync({
            player: useNeteasePlayer,
            sendEvent: (type, payload) => {
                events.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            {
                state: null,
                rev: 1,
                anchorServerMs: 1_000_000,
                participants: ['usr_me']
            },
            { reset: true }
        );

        useNeteasePlayer
            .getState()
            .playTracks([track(1), track(2), track(3)], 0);
        await flush();
        await flush();

        const queue = useNeteasePlayer
            .getState()
            .queue.map((item: NeteaseQueueItem) => item.uid);
        expect(queue).toHaveLength(3);
        expect(events).toHaveLength(1);
        expect(events[0].type).toBe('queue_replace');
        const payload = events[0].payload as {
            queue: NeteaseQueueItem[];
            currentUid: string;
            positionMs: number;
            playing: boolean;
        };
        expect(payload.queue.map((item) => item.uid)).toEqual(queue);
        expect(payload.currentUid).toBe(currentQueueUid());
        expect(payload.currentUid).toBe(
            useNeteasePlayer.getState().queue[0].uid
        );
        expect(payload.positionMs).toBe(0);
        engine.detach();
    });

    it('默认设置（skip）：不可播放自动跳歌发布 track 到下一条，本机也切到下一首', async () => {
        commandMocks.songUrl.mockImplementation(async (id: number) => ({
            id,
            url: id === 1 ? '' : 'https://audio.example.com/2.mp3',
            br: 0,
            level: '',
            type: '',
            size: 0,
            code: 0,
            reason: id === 1 ? 'copyright' : 'ok',
            freeTrial: null,
            message: null
        }));
        const events: Array<{ type: string; payload: unknown }> = [];
        const toasts: Array<{ key: string; values?: Record<string, unknown> }> =
            [];
        const engine = createListenStageSync({
            player: useNeteasePlayer,
            now: () => 500_000,
            getServerNowMs: () => 500_000,
            translate: (key, values) =>
                values ? `${key} ${String(values.title ?? '')}` : key,
            toast: (key, values) => {
                toasts.push({ key, values });
            },
            sendEvent: (type, payload) => {
                events.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            {
                state: {
                    kind: 'listen',
                    queue: [
                        { ...track(1), uid: 'u1' },
                        { ...track(2), uid: 'u2' }
                    ],
                    currentUid: 'u1',
                    positionMs: 3_000,
                    playing: false
                },
                rev: 1,
                anchorServerMs: 500_000,
                participants: ['usr_me']
            },
            { reset: true }
        );
        for (let index = 0; index < 6; index += 1) {
            await flush();
        }
        const state = useNeteasePlayer.getState();
        expect(events).toEqual([
            { type: 'track', payload: { uid: 'u2', positionMs: 0 } }
        ]);
        expect(state.queue[state.index]?.uid).toBe('u2');
        expect(toasts).toEqual([
            {
                key: 'view.channel.core.vip_skipped',
                values: { title: '歌曲 1' }
            }
        ]);
        engine.detach();
    });

    it('trial 设置下完全没有播放地址：不发布事件，立即拉回当前曲目暂停并提示', async () => {
        commandMocks.songUrl.mockImplementation(async (id: number) => ({
            id,
            url: id === 1 ? '' : 'https://audio.example.com/2.mp3',
            br: 0,
            level: '',
            type: '',
            size: 0,
            code: 0,
            reason: id === 1 ? 'copyright' : 'ok',
            freeTrial: null,
            message: null
        }));
        const events: Array<{ type: string; payload: unknown }> = [];
        const toasts: Array<{ key: string; values?: Record<string, unknown> }> =
            [];
        const engine = createListenStageSync({
            player: useNeteasePlayer,
            now: () => 500_000,
            getServerNowMs: () => 500_000,
            getChannelSettings: () => ({
                vipSongPolicy: 'trial',
                hostOnlyControls: false,
                hostUserId: 'usr_me'
            }),
            translate: (key, values) =>
                values ? `${key} ${String(values.title ?? '')}` : key,
            toast: (key, values) => {
                toasts.push({ key, values });
            },
            sendEvent: (type, payload) => {
                events.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            {
                state: {
                    kind: 'listen',
                    queue: [
                        { ...track(1), uid: 'u1' },
                        { ...track(2), uid: 'u2' }
                    ],
                    currentUid: 'u1',
                    positionMs: 3_000,
                    playing: true
                },
                rev: 1,
                anchorServerMs: 500_000,
                participants: ['usr_me']
            },
            { reset: true }
        );
        for (let index = 0; index < 6; index += 1) {
            await flush();
        }
        const state = useNeteasePlayer.getState();
        expect(events).toEqual([]);
        expect(state.queue[state.index]?.uid).toBe('u1');
        expect(state.playing).toBe(false);
        expect(state.error).toBeTruthy();
        expect(toasts).toEqual([
            {
                key: 'view.channel.core.vip_trial_unavailable',
                values: { title: '歌曲 1' }
            }
        ]);
        engine.detach();
    });

    it('trial 设置下有试听片段：先允许播放试听，播完自动换歌时拉回暂停并提示', async () => {
        commandMocks.songUrl.mockImplementation(async (id: number) =>
            id === 1
                ? {
                      id,
                      url: 'https://audio.example.com/1.mp3',
                      br: 0,
                      level: '',
                      type: '',
                      size: 0,
                      code: 0,
                      reason: 'trial',
                      freeTrial: { startMs: 0, endMs: 30_000 },
                      message: null
                  }
                : {
                      id,
                      url: 'https://audio.example.com/2.mp3',
                      br: 0,
                      level: '',
                      type: '',
                      size: 0,
                      code: 0,
                      reason: 'ok',
                      freeTrial: null,
                      message: null
                  }
        );
        const events: Array<{ type: string; payload: unknown }> = [];
        const toasts: Array<{ key: string; values?: Record<string, unknown> }> =
            [];
        const engine = createListenStageSync({
            player: useNeteasePlayer,
            now: () => 500_000,
            getServerNowMs: () => 500_000,
            getChannelSettings: () => ({
                vipSongPolicy: 'trial',
                hostOnlyControls: false,
                hostUserId: 'usr_me'
            }),
            translate: (key, values) =>
                values ? `${key} ${String(values.title ?? '')}` : key,
            toast: (key, values) => {
                toasts.push({ key, values });
            },
            sendEvent: (type, payload) => {
                events.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            {
                state: {
                    kind: 'listen',
                    queue: [
                        { ...track(1), uid: 'u1' },
                        { ...track(2), uid: 'u2' }
                    ],
                    currentUid: 'u1',
                    positionMs: 0,
                    playing: false
                },
                rev: 1,
                anchorServerMs: 500_000,
                participants: ['usr_me']
            },
            { reset: true }
        );
        for (let index = 0; index < 6; index += 1) {
            await flush();
        }
        let state = useNeteasePlayer.getState();
        // 试听片段：先允许播放，不拉回、不发事件
        expect(events).toEqual([]);
        expect(state.queue[state.index]?.uid).toBe('u1');
        expect(state.trial).toEqual({ startMs: 0, endMs: 30_000 });

        // 试听播完，播放器自动跳到下一首
        useNeteasePlayer.setState({ positionMs: 30_000 });
        useNeteasePlayer.setState({
            index: 1,
            current: state.queue[1],
            positionMs: 0,
            playing: false,
            loading: false,
            trial: null
        });
        for (let index = 0; index < 4; index += 1) {
            await flush();
        }
        state = useNeteasePlayer.getState();
        expect(events).toEqual([]);
        expect(state.queue[state.index]?.uid).toBe('u1');
        expect(state.playing).toBe(false);
        expect(state.error).toContain('view.channel.core.vip_trial_paused');
        expect(toasts).toEqual([
            {
                key: 'view.channel.core.vip_trial_paused',
                values: { title: '歌曲 1' }
            }
        ]);
        engine.detach();
    });

    it('playNow 后只发出一次 queue_replace，清单是原清单 + 这一首', async () => {
        const events: Array<{ type: string; payload: unknown }> = [];
        const engine = createListenStageSync({
            player: useNeteasePlayer,
            now: () => 500_000,
            getServerNowMs: () => 500_000,
            sendEvent: (type, payload) => {
                events.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        engine.onSnapshot(
            {
                state: {
                    kind: 'listen',
                    queue: [
                        { ...track(1), uid: 'u1' },
                        { ...track(2), uid: 'u2' }
                    ],
                    currentUid: 'u1',
                    positionMs: 0,
                    playing: false
                },
                rev: 1,
                anchorServerMs: 500_000,
                participants: ['usr_me']
            },
            { reset: true }
        );
        for (let index = 0; index < 4; index += 1) {
            await flush();
        }
        expect(events).toEqual([]);

        useNeteasePlayer.getState().playNow([track(3)]);
        for (let index = 0; index < 6; index += 1) {
            await flush();
        }

        expect(events).toHaveLength(1);
        expect(events[0].type).toBe('queue_replace');
        const payload = events[0].payload as {
            queue: NeteaseQueueItem[];
            currentUid: string | null;
            positionMs: number;
            playing: boolean;
        };
        const state = useNeteasePlayer.getState();
        expect(state.queue.map((item) => item.id)).toEqual([1, 2, 3]);
        expect(payload.queue.map((item) => item.uid)).toEqual([
            'u1',
            'u2',
            state.queue[2].uid
        ]);
        expect(payload.queue.map((item) => item.id)).toEqual([1, 2, 3]);
        expect(payload.currentUid).toBe(state.queue[2].uid);
        expect(payload.positionMs).toBe(0);
        engine.detach();
    });

    it('远端 queue_replace 应用后不把自己的回声再发出去', async () => {
        const events: Array<{ type: string; payload: unknown }> = [];
        const engine = createListenStageSync({
            player: useNeteasePlayer,
            now: () => 500_000,
            getServerNowMs: () => 500_000,
            sendEvent: (type, payload) => {
                events.push({ type, payload });
            },
            sendReport: () => undefined
        });
        engine.attach('usr_me');
        const remoteQueue: NeteaseQueueItem[] = [
            { ...track(4), uid: 'r4' },
            { ...track(5), uid: 'r5' }
        ];
        engine.onSnapshot(
            {
                state: {
                    kind: 'listen',
                    queue: remoteQueue,
                    currentUid: 'r5',
                    positionMs: 2_000,
                    playing: false
                },
                rev: 2,
                anchorServerMs: 500_000,
                participants: ['usr_me']
            },
            { reset: true }
        );
        await flush();
        await flush();

        expect(
            useNeteasePlayer.getState().queue.map((item) => item.uid)
        ).toEqual(['r4', 'r5']);
        expect(currentQueueUid()).toBe('r5');
        expect(useNeteasePlayer.getState().positionMs).toBe(2_000);
        expect(events).toEqual([]);
        engine.detach();
    });
});
