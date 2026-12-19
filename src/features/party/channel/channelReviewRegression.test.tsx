// @vitest-environment jsdom

// 代码审查复现：这些用例描述正确行为，并使用 it.fails 标记当前已复现的违约。
// 修复后应去掉对应 fails，使用例成为普通回归测试。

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
    ChannelApiError,
    type ChannelApi,
    type ChannelMessageResponse
} from './channelApi';
import {
    createChannelController,
    type ChannelControllerDeps
} from './channelController';
import type { ChannelControllerApi } from './channelControllerApi';
import {
    clearChannelImageCache,
    loadCachedChannelImage
} from './channelImageCache';
import type {
    ChannelEvent,
    ChannelMember,
    ChannelMessage,
    ChannelSnapshot,
    ChannelStageKind,
    CinemaApplyState,
    CinemaPlayerHandle,
    CinemaPlayerState,
    StageSnapshot,
    WatchItem
} from './channelProtocol';
import { resetChannelStoreForTests, useChannelStore } from './channelStore';
import { registerCinemaPlayer } from './cinemaPlayerRegistry';
import { createListenStageSync, createWatchStageSync } from './stageSync';
import type { ListenPlayerLike } from './stageSyncPorts';

const ME = 'usr_me';
const NOW = 1_000_000;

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

function listenTrack(id: number): NeteaseQueueItem {
    return { ...track(id), uid: `u${id}` };
}

function listenSnapshot(
    queue: NeteaseQueueItem[],
    currentUid: string,
    positionMs: number,
    playing: boolean
): StageSnapshot {
    return {
        state: {
            kind: 'listen',
            queue,
            currentUid,
            positionMs,
            playing
        },
        rev: 1,
        anchorServerMs: NOW,
        participants: [ME]
    };
}

function watchItem(uid: string, bvid: string): WatchItem {
    return {
        uid,
        bvid,
        cid: 1,
        title: uid,
        cover: '',
        durationMs: 60_000,
        live: false,
        addedBy: ME
    };
}

function watchSnapshot(): StageSnapshot {
    const item = watchItem('w1', 'BV_remote');
    return {
        state: {
            kind: 'watch',
            queue: [item],
            currentUid: item.uid,
            positionMs: 4_000,
            playing: true
        },
        rev: 1,
        anchorServerMs: NOW,
        participants: [ME]
    };
}

function cinemaHandle(initial: CinemaPlayerState | null) {
    let state = initial;
    const applied: CinemaApplyState[] = [];
    const handle: CinemaPlayerHandle = {
        getState: () => state,
        applyState(next) {
            applied.push(next);
            state = next.item
                ? {
                      uid: next.item.uid,
                      bvid: next.item.bvid,
                      cid: next.item.cid,
                      positionMs: next.positionMs,
                      durationMs: next.item.durationMs,
                      playing: next.playing,
                      status: 'ready'
                  }
                : null;
        },
        subscribe: () => () => undefined
    };
    return { handle, applied };
}

function createFakeListenPlayer() {
    let state = {
        queue: [] as NeteaseQueueItem[],
        index: -1,
        current: null as NeteaseQueueItem | null,
        positionMs: 0,
        playing: false,
        loading: false,
        error: null as string | null,
        durationMs: 0
    };
    const listeners = new Set<() => void>();
    const emit = () => {
        for (const listener of listeners) {
            listener();
        }
    };
    const update = (patch: Partial<typeof state>) => {
        state = { ...state, ...patch };
        emit();
    };
    const actions = {
        queueReplace(items: NeteaseQueueItem[], currentIndex: number) {
            const queue = items.map((item) => ({ ...item }));
            const index = queue.length
                ? Math.min(Math.max(0, currentIndex), queue.length - 1)
                : -1;
            update({
                queue,
                index,
                current: queue[index] ?? null,
                positionMs: 0,
                playing: queue.length > 0
            });
        },
        seekTo(positionMs: number) {
            update({ positionMs });
        },
        play() {
            update({ playing: true });
        },
        pause() {
            update({ playing: false });
        },
        queueClear() {
            update({
                queue: [],
                index: -1,
                current: null,
                positionMs: 0,
                playing: false
            });
        }
    };
    const player = {
        getState: () => ({ ...state, ...actions }),
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        setState(patch: Partial<typeof state>) {
            update(patch);
        }
    };
    return {
        player: player as unknown as ListenPlayerLike,
        actions,
        setState(patch: Partial<typeof state>) {
            update(patch);
        }
    };
}

function createFakeClock() {
    let now = NOW;
    let nextId = 1;
    const timers = new Map<number, { at: number; handler: () => void }>();
    return {
        now: () => now,
        setTimeout(handler: () => void, ms: number) {
            const id = nextId++;
            timers.set(id, { at: now + Math.max(0, ms), handler });
            return id;
        },
        clearTimeout(handle: unknown) {
            timers.delete(handle as number);
        },
        async advance(ms: number) {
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
                await flush();
            }
            now = target;
            await flush();
        },
        isHidden: () => false
    };
}

function channelMember(stage: ChannelStageKind | null): ChannelMember {
    return {
        userId: ME,
        displayName: '我',
        avatarUrl: '',
        joinedAtMs: 1,
        role: 'host',
        stage,
        report: null,
        synced: false
    };
}

function emptyStage(): StageSnapshot {
    return {
        state: null,
        rev: 0,
        anchorServerMs: 0,
        participants: []
    };
}

function createControllerHarness() {
    const clock = createFakeClock();
    const listenPlayer = createFakeListenPlayer();
    let stage: ChannelStageKind | null = null;
    let messageSeq = 0;
    const channel = (): ChannelSnapshot => ({
        id: 'chan1',
        code: 'ABC123',
        title: '测试频道',
        hostUserId: ME,
        createdAtMs: 1,
        hostOnlyControls: false,
        vipSongPolicy: 'skip',
        pinned: [],
        eventSeq: 0,
        members: [channelMember(stage)],
        listen: emptyStage(),
        watch: emptyStage()
    });
    const messageResponse = (
        body: Parameters<ChannelApi['sendMessage']>[1]
    ): ChannelMessageResponse => {
        messageSeq += 1;
        const message: ChannelMessage = {
            seq: messageSeq,
            fromUserId: ME,
            kind: body.image ? 'image' : 'text',
            atMs: clock.now(),
            text: body.text ?? null,
            image: body.image ?? null,
            item: null,
            replyTo: body.replyTo,
            mentions: body.mentions,
            reactions: [],
            removed: null
        };
        return {
            event: {
                seq: message.seq,
                atMs: message.atMs,
                fromUserId: ME,
                stage: null,
                clientSeq: body.clientSeq,
                type: 'message',
                payload: { message }
            },
            channel: channel()
        };
    };
    const mocks = {
        registerPresence: vi.fn(async () => ({
            party_token: 'p_token',
            expires_in: 1800,
            heartbeat_seconds: 30
        })),
        presenceOffline: vi.fn(async () => ({ ok: true as const })),
        getInbox: vi.fn(async () => ({ invites: [] })),
        createChannel: vi.fn(async () => ({
            channel: channel(),
            memberToken: 'm_token',
            serverNowMs: clock.now()
        })),
        leaveChannel: vi.fn(async () => ({ ok: true as const })),
        getEvents: vi.fn(async () => ({
            events: [],
            channel: channel(),
            serverNowMs: clock.now(),
            reset: false
        })),
        setStage: vi.fn(async (_id: string, next: ChannelStageKind | null) => {
            stage = next;
            return { channel: channel(), serverNowMs: clock.now() };
        }),
        postEvent: vi.fn(
            async (
                _id: string,
                input: Parameters<ChannelApi['postEvent']>[1]
            ) => ({
                event: {
                    seq: 1,
                    atMs: clock.now(),
                    fromUserId: ME,
                    stage: input.stage,
                    clientSeq: input.clientSeq,
                    type: input.type as ChannelEvent['type'],
                    payload: input.payload
                },
                channel: channel(),
                serverNowMs: clock.now()
            })
        ),
        report: vi.fn(async () => ({
            channel: channel(),
            serverNowMs: clock.now()
        })),
        sendMessage: vi.fn(
            async (
                _id: string,
                body: Parameters<ChannelApi['sendMessage']>[1]
            ) => messageResponse(body)
        )
    };
    const api = mocks as unknown as ChannelApi;
    const deps: ChannelControllerDeps = {
        api,
        store: useChannelStore,
        clock,
        notifier: { toast: () => undefined, navigate: () => undefined },
        translate: (key) => key,
        getIdentity: () => ({
            userId: ME,
            displayName: '我',
            avatarUrl: ''
        }),
        hasLicense: () => true,
        getFriendIds: () => [],
        getListenPlayer: () => listenPlayer.player
    };
    const controller = createChannelController(deps);
    activeControllers.push(controller);
    return { controller, mocks, listenPlayer, messageResponse, clock, channel };
}

const activeControllers: ChannelControllerApi[] = [];

async function joinListen(h: ReturnType<typeof createControllerHarness>) {
    h.controller.init();
    h.controller.setEnabled(true);
    await flush();
    await flush();
    await h.controller.createChannel('测试频道');
    await flush();
    await h.controller.setStage('listen');
    await flush();
}

beforeEach(() => {
    localStorage.clear();
    resetChannelStoreForTests();
    resetNeteasePlayerForTests();
    registerCinemaPlayer(null);
    clearChannelImageCache();
    commandMocks.lyricLines.mockReset().mockResolvedValue([]);
    commandMocks.songUrl.mockReset().mockImplementation(async () => ({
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
    }));
});

afterEach(() => {
    for (const controller of activeControllers.splice(0)) {
        controller.dispose();
    }
    registerCinemaPlayer(null);
    clearChannelImageCache();
    resetNeteasePlayerForTests();
});

describe('审查复现：真实网易云播放器', () => {
    it('远端 seek 到 0 必须落地，且不能回声发布旧进度', async () => {
        const events: Array<{ type: string; payload: unknown }> = [];
        const engine = createListenStageSync({
            player: useNeteasePlayer,
            now: () => NOW,
            getServerNowMs: () => NOW,
            sendEvent: (type, payload) => events.push({ type, payload }),
            sendReport: () => undefined
        });
        engine.attach(ME);
        engine.onSnapshot(
            listenSnapshot([listenTrack(1)], 'u1', 60_000, false),
            { reset: true }
        );
        await flush();
        await flush();

        engine.onEvent({
            seq: 1,
            atMs: NOW,
            fromUserId: 'usr_remote',
            stage: 'listen',
            clientSeq: 1,
            type: 'seek',
            payload: { positionMs: 0 }
        });
        await flush();

        expect.soft(useNeteasePlayer.getState().positionMs).toBe(0);
        expect.soft(events).toEqual([]);
        engine.detach();
    });

    it('默认设置（skip）：不可播放后下一首成功会发布 track 到下一条，本机也切到下一首', async () => {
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
        const engine = createListenStageSync({
            player: useNeteasePlayer,
            now: () => NOW,
            getServerNowMs: () => NOW,
            sendEvent: (type, payload) => events.push({ type, payload }),
            sendReport: () => undefined
        });
        engine.attach(ME);
        engine.onSnapshot(
            listenSnapshot([listenTrack(1), listenTrack(2)], 'u1', 3_000, true),
            { reset: true }
        );
        await flush();
        await flush();
        await flush();

        expect.soft(events[0]).toEqual({
            type: 'track',
            payload: { uid: 'u2', positionMs: 0 }
        });
        expect
            .soft(
                useNeteasePlayer.getState().queue[
                    useNeteasePlayer.getState().index
                ]?.uid
            )
            .toBe('u2');
        engine.detach();
    });
});

describe('审查复现：本机状态分类', () => {
    it('同一通知里换曲目并开始播放时不能只发 track', async () => {
        const player = createFakeListenPlayer();
        const events: Array<{ type: string; payload: unknown }> = [];
        const engine = createListenStageSync({
            player: player.player,
            now: () => NOW,
            getServerNowMs: () => NOW,
            sendEvent: (type, payload) => events.push({ type, payload }),
            sendReport: () => undefined
        });
        engine.attach(ME);
        engine.onSnapshot(
            listenSnapshot([listenTrack(1), listenTrack(2)], 'u1', 0, false),
            { reset: true }
        );
        await flush();
        events.length = 0;

        player.setState({
            index: 1,
            current: listenTrack(2),
            positionMs: 0,
            playing: true
        });
        await flush();

        expect(
            events.some(
                (event) =>
                    event.type === 'play' || event.type === 'queue_replace'
            )
        ).toBe(true);
        engine.detach();
    });
});

describe('审查复现：放映厅延迟注册', () => {
    it('远端状态先到、非空播放器后注册时应应用远端而非覆盖频道', () => {
        const sent: Array<{ type: string; payload: unknown }> = [];
        const engine = createWatchStageSync({
            now: () => NOW,
            getServerNowMs: () => NOW,
            sendEvent: (type, payload) => sent.push({ type, payload }),
            sendReport: () => undefined
        });
        engine.attach(ME);
        engine.onSnapshot(watchSnapshot(), { reset: true });
        const cinema = cinemaHandle({
            uid: 'local-old',
            bvid: 'BV_local_old',
            cid: 1,
            positionMs: 0,
            durationMs: 60_000,
            playing: false,
            status: 'ready'
        });

        registerCinemaPlayer(cinema.handle);

        expect.soft(sent).toEqual([]);
        expect.soft(cinema.applied[0]?.item?.uid).toBe('w1');
        engine.detach();
    });

    it('播放器一直未注册时不能显示 synced', () => {
        const engine = createWatchStageSync({
            now: () => NOW,
            getServerNowMs: () => NOW,
            sendEvent: () => undefined,
            sendReport: () => undefined
        });
        engine.attach(ME);
        engine.onSnapshot(watchSnapshot(), { reset: true });

        expect(engine.getSyncView(NOW, 'online').status).toBe('syncing');
        engine.detach();
    });
});

describe('审查复现：控制器发送队列', () => {
    it('待发 queue_replace 后的 track 不能把整份新清单丢弃', async () => {
        const h = createControllerHarness();
        await joinListen(h);
        let releaseMessage: ((value: ChannelMessageResponse) => void) | null =
            null;
        h.mocks.sendMessage.mockImplementationOnce(
            () =>
                new Promise<ChannelMessageResponse>((resolve) => {
                    releaseMessage = resolve;
                })
        );
        void h.controller.sendMessage('阻塞发送泵');
        await flush();

        h.listenPlayer.actions.queueReplace(
            [listenTrack(1), listenTrack(2)],
            0
        );
        await flush();
        h.listenPlayer.actions.queueReplace(
            [listenTrack(1), listenTrack(2)],
            1
        );
        await flush();
        expect(h.mocks.postEvent).not.toHaveBeenCalled();

        const body = h.mocks.sendMessage.mock.calls[0][1];
        releaseMessage!(h.messageResponse(body));
        await flush();
        await flush();
        await flush();

        expect(h.mocks.postEvent.mock.calls[0]?.[1].type).toBe('queue_replace');
    });

    it('待发 pause 后 seek 的服务端终态仍必须是暂停', async () => {
        const h = createControllerHarness();
        await joinListen(h);
        h.listenPlayer.actions.queueReplace([listenTrack(1)], 0);
        await flush();
        await flush();

        let serverPlaying = true;
        const pending: Array<{
            input: Parameters<ChannelApi['postEvent']>[1];
            resolve: (value: unknown) => void;
        }> = [];
        h.mocks.postEvent.mockImplementation((_id, input) => {
            const payload = input.payload as { positionMs?: number };
            if (input.type === 'play') {
                serverPlaying = true;
            } else if (input.type === 'pause') {
                serverPlaying = false;
            } else if (input.type === 'queue_replace') {
                serverPlaying = Boolean(
                    (input.payload as { playing?: boolean }).playing
                );
            }
            void payload;
            return new Promise((resolve) => {
                pending.push({ input, resolve });
            }) as never;
        });

        h.listenPlayer.actions.seekTo(50_000);
        await flush();
        await flush();
        h.listenPlayer.actions.pause();
        await flush();
        h.listenPlayer.actions.seekTo(70_000);
        await flush();

        for (let index = 0; index < 10 && pending.length > 0; index += 1) {
            const next = pending.shift()!;
            next.resolve({
                event: {},
                channel: {
                    id: 'chan1',
                    members: [channelMember('listen')],
                    listen: emptyStage(),
                    watch: emptyStage()
                },
                serverNowMs: NOW
            });
            await flush();
            await flush();
        }

        expect(serverPlaying).toBe(false);
    });

    it('控制事件网络失败后必须重试，并复用原 clientSeq', async () => {
        const h = createControllerHarness();
        await joinListen(h);
        h.listenPlayer.actions.queueReplace([listenTrack(1)], 0);
        await flush();
        await flush();
        h.mocks.postEvent.mockClear();
        h.mocks.postEvent.mockRejectedValueOnce(
            new ChannelApiError(0, 'network', null, '响应丢失')
        );

        h.listenPlayer.actions.seekTo(50_000);
        await flush();
        await flush();
        const firstSeq = h.mocks.postEvent.mock.calls[0]?.[1].clientSeq;
        await h.clock.advance(5_000);

        expect.soft(h.mocks.postEvent.mock.calls.length).toBeGreaterThan(1);
        expect
            .soft(h.mocks.postEvent.mock.calls[1]?.[1].clientSeq)
            .toBe(firstSeq);
    });

    it('reset 重建确认消息时必须保留本地待确认消息', async () => {
        const h = createControllerHarness();
        h.controller.init();
        h.controller.setEnabled(true);
        await flush();
        await flush();
        await h.controller.createChannel('测试频道');
        await flush();
        let releaseMessage: ((value: ChannelMessageResponse) => void) | null =
            null;
        h.mocks.sendMessage.mockImplementationOnce(
            () =>
                new Promise<ChannelMessageResponse>((resolve) => {
                    releaseMessage = resolve;
                })
        );
        void h.controller.sendMessage('仍在发送');
        await flush();
        h.mocks.getEvents.mockResolvedValueOnce({
            events: [],
            channel: h.channel(),
            serverNowMs: NOW,
            reset: true
        });

        await h.clock.advance(1_000);
        const messagesAfterReset = useChannelStore.getState().messages;
        const body = h.mocks.sendMessage.mock.calls[0][1];
        releaseMessage!(h.messageResponse(body));
        await flush();

        expect(messagesAfterReset).toHaveLength(1);
        expect(messagesAfterReset[0]).toMatchObject({
            text: '仍在发送',
            pending: true
        });
    });

    it('同一条消息网络重试必须复用 clientSeq 才能幂等', async () => {
        const h = createControllerHarness();
        h.controller.init();
        h.controller.setEnabled(true);
        await flush();
        await flush();
        await h.controller.createChannel('测试频道');
        await flush();
        h.mocks.sendMessage.mockRejectedValueOnce(
            new ChannelApiError(0, 'network', null, '响应丢失')
        );

        await h.controller.sendMessage('只能出现一次');
        const firstSeq = h.mocks.sendMessage.mock.calls[0][1].clientSeq;
        const localId = useChannelStore.getState().messages[0]?.localId;
        expect(localId).toBeTruthy();
        h.controller.retryMessage(localId!);
        await flush();
        await flush();
        const secondSeq = h.mocks.sendMessage.mock.calls[1][1].clientSeq;

        expect(secondSeq).toBe(firstSeq);
    });
});

describe('审查复现：图片缓存代际', () => {
    it('清空缓存后才完成的旧请求不能向旧会话返回新 object URL', async () => {
        let resolveLoad:
            | ((value: { dataBase64: string; mime: string }) => void)
            | null = null;
        const pending = loadCachedChannelImage(
            'old-channel:image',
            () =>
                new Promise<{ dataBase64: string; mime: string }>((resolve) => {
                    resolveLoad = resolve;
                })
        );
        clearChannelImageCache();
        resolveLoad!({ dataBase64: 'QUJD', mime: 'image/png' });

        expect(await pending).toBeNull();
    });
});
