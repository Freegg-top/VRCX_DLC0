// 频道控制器测试：用假的接口层与假时钟验证登记、长轮询、邀请提示、解散/移出提示、
// 发送排队与合并、聊天、已读/最近频道持久化、活动跳页、输入状态、图片上传与压缩上限。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';

import {
    ChannelApiError,
    type ChannelApi,
    type ChannelEventResponse,
    type ChannelMessageResponse
} from './channelApi';
import {
    createChannelController,
    type ChannelClock,
    type ChannelControllerDeps,
    type ChannelToastOptions
} from './channelController';
import type { ChannelControllerApi } from './channelControllerApi';
import type { CompressedChannelImage } from './channelImageCache';
import type {
    ChannelEvent,
    ChannelInvite,
    ChannelMember,
    ChannelMessage,
    ChannelSnapshot,
    ChannelStageKind,
    StageSnapshot,
    WatchItem
} from './channelProtocol';
import { resetChannelStoreForTests, useChannelStore } from './channelStore';
import type { ListenPlayerLike } from './stageSyncPorts';

const ME = 'usr_me';
const FRIEND = 'usr_friend';

function flush(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function createFakeClock() {
    let now = 1_000_000;
    let hidden = false;
    let nextId = 1;
    const timers = new Map<number, { at: number; handler: () => void }>();
    return {
        now: () => now,
        setTimeout(handler: () => void, ms: number) {
            const id = nextId;
            nextId += 1;
            timers.set(id, { at: now + Math.max(0, ms), handler });
            return id;
        },
        clearTimeout(handle: unknown) {
            timers.delete(handle as number);
        },
        isHidden: () => hidden,
        setHidden(value: boolean) {
            hidden = value;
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
        pending: () => [...timers.values()].map((timer) => timer.at)
    } satisfies ChannelClock & {
        advance: (ms: number) => Promise<void>;
        pending: () => number[];
        setHidden: (value: boolean) => void;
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

function member(
    userId: string,
    role: 'host' | 'member',
    stage: ChannelStageKind | null = null
): ChannelMember {
    return {
        userId,
        displayName: userId === ME ? '我' : '好友',
        avatarUrl: '',
        joinedAtMs: 1,
        role,
        stage,
        report: null,
        synced: false
    };
}

function channelInvite(overrides: Partial<ChannelInvite> = {}): ChannelInvite {
    return {
        id: 'inv1',
        kind: 'channel',
        channel_id: 'chan1',
        title: '好友的频道',
        from_user_id: FRIEND,
        from_display_name: '好友',
        from_avatar_url: '',
        created_at: 1,
        expires_at: 2_000_000_000,
        ...overrides
    };
}

function message(
    seq: number,
    text: string | null,
    overrides: Partial<ChannelMessage> = {}
): ChannelMessage {
    return {
        seq,
        fromUserId: FRIEND,
        kind: 'text',
        atMs: 1,
        text,
        image: null,
        item: null,
        replyTo: null,
        mentions: [],
        reactions: [],
        removed: null,
        ...overrides
    };
}

function messageEvent(
    seq: number,
    msg: ChannelMessage,
    fromUserId = msg.fromUserId
): ChannelEvent {
    return {
        seq,
        atMs: 1,
        fromUserId,
        stage: null,
        clientSeq: null,
        type: 'message',
        payload: { message: msg }
    };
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

function watchItem(uid: string, overrides: Partial<WatchItem> = {}): WatchItem {
    return {
        uid,
        bvid: `BV1${uid}`,
        cid: 1,
        title: `视频 ${uid}`,
        cover: '',
        durationMs: 60_000,
        live: false,
        addedBy: ME,
        ...overrides
    };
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
        trial: null as { startMs: number; endMs: number } | null,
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
            const current = queue[index] ?? null;
            update({
                queue,
                index,
                current,
                positionMs: 0,
                playing: current !== null,
                error: null,
                trial: null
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
            return () => {
                listeners.delete(listener);
            };
        },
        setState(patch: Partial<typeof state>) {
            update(patch);
        }
    };
    return {
        player: player as unknown as ListenPlayerLike,
        actions,
        get state() {
            return state;
        }
    };
}

const activeControllers: ChannelControllerApi[] = [];

function createHarness() {
    const clock = createFakeClock();
    const listenPlayer = createFakeListenPlayer();
    const serverState = {
        channel: null as ChannelSnapshot | null,
        stage: null as ChannelStageKind | null
    };

    function makeChannel(
        overrides: Partial<ChannelSnapshot> = {},
        stageOverride?: ChannelStageKind | null
    ): ChannelSnapshot {
        const stage =
            stageOverride !== undefined ? stageOverride : serverState.stage;
        const base: ChannelSnapshot = {
            id: 'chan1',
            code: 'ABC123',
            title: '测试频道',
            hostUserId: ME,
            createdAtMs: 1,
            hostOnlyControls: false,
            vipSongPolicy: 'skip',
            pinned: [],
            eventSeq: 0,
            members: [
                member(ME, 'host', stage),
                member(FRIEND, 'member', null)
            ],
            listen: emptyStage(),
            watch: emptyStage(),
            ...overrides
        };
        return base;
    }

    function serverChannel(): ChannelSnapshot {
        if (!serverState.channel) {
            serverState.channel = makeChannel();
        }
        return {
            ...serverState.channel,
            members: serverState.channel.members.map((entry) =>
                entry.userId === ME
                    ? { ...entry, stage: serverState.stage }
                    : entry
            )
        };
    }

    const api = {
        registerPresence: vi.fn<ChannelApi['registerPresence']>(async () => ({
            party_token: 'p_token',
            expires_in: 1800,
            heartbeat_seconds: 30
        })),
        presenceOffline: vi.fn<ChannelApi['presenceOffline']>(async () => ({
            ok: true as const
        })),
        lookupPresence: vi.fn<ChannelApi['lookupPresence']>(async () => []),
        lookupPresenceBatched: vi.fn<ChannelApi['lookupPresenceBatched']>(
            async () => []
        ),
        getInbox: vi.fn<ChannelApi['getInbox']>(async () => ({ invites: [] })),
        createChannel: vi.fn<ChannelApi['createChannel']>(async (input) => {
            const channel = makeChannel({ title: input.title });
            serverState.channel = channel;
            serverState.stage = null;
            return {
                channel: serverChannel(),
                memberToken: 'm_token',
                serverNowMs: clock.now() + 10
            };
        }),
        getChannel: vi.fn<ChannelApi['getChannel']>(async () => ({
            channel: serverChannel(),
            serverNowMs: clock.now() + 10
        })),
        joinChannelByCode: vi.fn<ChannelApi['joinChannelByCode']>(async () => {
            const channel = makeChannel();
            serverState.channel = channel;
            serverState.stage = null;
            return {
                channel: serverChannel(),
                memberToken: 'm_code',
                serverNowMs: clock.now() + 10
            };
        }),
        joinChannel: vi.fn<ChannelApi['joinChannel']>(async () => {
            const channel = makeChannel();
            serverState.channel = channel;
            return {
                channel: serverChannel(),
                memberToken: 'm_join',
                serverNowMs: clock.now() + 10
            };
        }),
        leaveChannel: vi.fn<ChannelApi['leaveChannel']>(async () => ({
            ok: true as const
        })),
        invite: vi.fn<ChannelApi['invite']>(async () => ({
            invite: channelInvite({ id: 'inv_sent' })
        })),
        acceptInvite: vi.fn<ChannelApi['acceptInvite']>(async () => ({
            kind: 'channel' as const,
            channel: serverChannel(),
            memberToken: 'm_invite',
            serverNowMs: clock.now() + 10
        })),
        declineInvite: vi.fn<ChannelApi['declineInvite']>(async () => ({
            ok: true as const
        })),
        setStage: vi.fn<ChannelApi['setStage']>(async (_id, stage) => {
            serverState.stage = stage;
            return {
                channel: serverChannel(),
                serverNowMs: clock.now() + 10
            };
        }),
        postEvent: vi.fn<ChannelApi['postEvent']>(async (_id, input) => ({
            event: {
                seq: 1,
                atMs: clock.now(),
                fromUserId: ME,
                stage: input.stage,
                clientSeq: input.clientSeq,
                type: input.type as ChannelEvent['type'],
                payload: input.payload
            },
            channel: serverChannel(),
            serverNowMs: clock.now() + 10
        })),
        getEvents: vi.fn<ChannelApi['getEvents']>(async () => ({
            events: [],
            channel: serverChannel(),
            serverNowMs: clock.now() + 10,
            reset: false
        })),
        report: vi.fn<ChannelApi['report']>(async () => ({
            channel: serverChannel(),
            serverNowMs: clock.now() + 10
        })),
        uploadImage: vi.fn<ChannelApi['uploadImage']>(async () => ({
            image: { id: 'img1', width: 100, height: 50 }
        })),
        getImage: vi.fn<ChannelApi['getImage']>(async () => ({
            dataBase64: 'AAAA',
            mime: 'image/png'
        })),
        sendMessage: vi.fn<ChannelApi['sendMessage']>(async (_id, body) => {
            const seq = 50;
            const msg: ChannelMessage = {
                seq,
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
                    seq,
                    atMs: clock.now(),
                    fromUserId: ME,
                    stage: null,
                    clientSeq: body.clientSeq,
                    type: 'message',
                    payload: { message: msg }
                },
                channel: serverChannel()
            };
        }),
        toggleReaction: vi.fn<ChannelApi['toggleReaction']>(async () => ({
            event: {
                seq: 2,
                atMs: 1,
                fromUserId: ME,
                stage: null,
                clientSeq: null,
                type: 'message_update',
                payload: {
                    message: message(5, '旧')
                }
            },
            channel: serverChannel()
        })),
        deleteMessage: vi.fn<ChannelApi['deleteMessage']>(async () => ({
            event: {
                seq: 3,
                atMs: 1,
                fromUserId: ME,
                stage: null,
                clientSeq: null,
                type: 'message_update',
                payload: {
                    message: message(5, '旧', { removed: 'recalled' })
                }
            },
            channel: serverChannel()
        })),
        typing: vi.fn<ChannelApi['typing']>(async () => ({
            ok: true as const
        })),
        nudge: vi.fn<ChannelApi['nudge']>(async () => ({
            event: {
                seq: 4,
                atMs: 1,
                fromUserId: ME,
                stage: null,
                clientSeq: null,
                type: 'nudge',
                payload: { toUserId: FRIEND }
            },
            channel: serverChannel()
        })),
        updateChannel: vi.fn<ChannelApi['updateChannel']>(
            async (_id, input) => {
                if (serverState.channel) {
                    serverState.channel = {
                        ...serverState.channel,
                        ...(input.title !== undefined
                            ? { title: input.title }
                            : {}),
                        ...(input.hostOnlyControls !== undefined
                            ? { hostOnlyControls: input.hostOnlyControls }
                            : {}),
                        ...(input.vipSongPolicy !== undefined
                            ? { vipSongPolicy: input.vipSongPolicy }
                            : {}),
                        ...(input.pinned !== undefined
                            ? { pinned: input.pinned }
                            : {})
                    };
                }
                return { channel: serverChannel() };
            }
        ),
        kickMember: vi.fn<ChannelApi['kickMember']>(async () => ({
            ok: true as const
        })),
        transferHost: vi.fn<ChannelApi['transferHost']>(async () => ({
            channel: serverChannel()
        })),
        dissolveChannel: vi.fn<ChannelApi['dissolveChannel']>(async () => ({
            ok: true as const
        }))
    };

    const toasts: ChannelToastOptions[] = [];
    const navigations: string[] = [];
    const state = {
        identity: {
            userId: ME,
            displayName: '我',
            avatarUrl: 'https://img/me.png'
        },
        license: true,
        friends: [FRIEND]
    };
    const compressImage = vi.fn<
        (file: Blob) => Promise<CompressedChannelImage>
    >(async () => ({
        dataBase64: 'QUJD',
        mime: 'image/webp',
        width: 100,
        height: 50,
        bytes: 200 * 1024
    }));
    const deps: ChannelControllerDeps = {
        api,
        store: useChannelStore,
        clock,
        notifier: {
            toast: (options) => {
                toasts.push(options);
            },
            navigate: (path) => {
                navigations.push(path);
            }
        },
        translate: (key) => key,
        getIdentity: () => state.identity,
        hasLicense: () => state.license,
        getFriendIds: () => state.friends,
        getListenPlayer: () => listenPlayer.player,
        compressImage
    };
    const controller = createChannelController(deps);
    activeControllers.push(controller);
    return {
        api,
        clock,
        toasts,
        navigations,
        state,
        controller,
        listenPlayer,
        serverState,
        compressImage,
        makeChannel,
        serverChannel,
        titles: () => toasts.map((entry) => entry.title)
    };
}

beforeEach(() => {
    localStorage.clear();
    resetChannelStoreForTests();
});

afterEach(() => {
    for (const controller of activeControllers.splice(0)) {
        controller.dispose();
    }
});

async function startOnline(h: ReturnType<typeof createHarness>) {
    h.controller.init();
    h.controller.setEnabled(true);
    await flush();
    await flush();
}

async function joinChannel(h: ReturnType<typeof createHarness>) {
    await startOnline(h);
    const outcome = await h.controller.createChannel('测试频道');
    await flush();
    await flush();
    return outcome;
}

describe('登记在线与收件箱', () => {
    it('开启开关：登记带 proto: 2、收件箱长轮询 wait_seconds = 12、按心跳重登记', async () => {
        const h = createHarness();
        await startOnline(h);

        expect(localStorage.getItem('vrcx-0:party:discoverable')).toBe('1');
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
        expect(h.api.registerPresence.mock.calls[0][0]).toEqual({
            user_id: ME,
            display_name: '我',
            avatar_url: 'https://img/me.png',
            consent: true,
            proto: 2
        });
        expect(useChannelStore.getState().presenceStatus).toBe('online');
        expect(h.api.getInbox).toHaveBeenCalled();
        expect(h.api.getInbox.mock.calls[0][0]).toEqual({ waitSeconds: 12 });
        expect(h.api.getInbox.mock.calls[0][1]).toBe('p_token');

        await h.clock.advance(30_000);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);

        h.controller.setEnabled(false);
        await flush();
        expect(useChannelStore.getState().enabled).toBe(false);
        expect(localStorage.getItem('vrcx-0:party:discoverable')).toBeNull();
        expect(h.api.presenceOffline).toHaveBeenCalledWith('p_token');
        expect(useChannelStore.getState().presenceStatus).toBe('off');
    });

    it('收件箱 401 未授权时重新登记并换用新的 p_ 凭证重试', async () => {
        const h = createHarness();
        h.api.registerPresence
            .mockResolvedValueOnce({
                party_token: 'p_old',
                expires_in: 1800,
                heartbeat_seconds: 30
            })
            .mockResolvedValueOnce({
                party_token: 'p_new',
                expires_in: 1800,
                heartbeat_seconds: 30
            });
        h.api.getInbox
            .mockRejectedValueOnce(
                new ChannelApiError(401, 'unauthorized', '', 'expired')
            )
            .mockResolvedValue({ invites: [] });
        h.controller.init();
        h.controller.setEnabled(true);
        await flush();
        await flush();
        await flush();

        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        expect(h.api.getInbox).toHaveBeenCalledWith(
            { waitSeconds: 12 },
            'p_old'
        );
        expect(h.api.getInbox).toHaveBeenCalledWith(
            { waitSeconds: 12 },
            'p_new'
        );
    });

    it('成员接口 401 party token expired（自然过期）：重新登记后按邀请码幂等加入拿新 memberToken 重试', async () => {
        const h = createHarness();
        h.api.registerPresence
            .mockResolvedValueOnce({
                party_token: 'p_old',
                expires_in: 1800,
                heartbeat_seconds: 30
            })
            .mockResolvedValueOnce({
                party_token: 'p_new',
                expires_in: 1800,
                heartbeat_seconds: 30
            });
        await joinChannel(h);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);

        h.api.sendMessage.mockRejectedValueOnce(
            new ChannelApiError(
                401,
                'unauthorized',
                'party token expired',
                'party token expired'
            )
        );
        h.api.joinChannelByCode.mockResolvedValueOnce({
            channel: h.serverChannel(),
            memberToken: 'm_new',
            serverNowMs: h.clock.now() + 10
        });

        await h.controller.sendMessage('重试成功');
        await flush();

        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        expect(h.api.joinChannelByCode).toHaveBeenCalledWith('ABC123', 'p_new');
        expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
        expect(h.api.sendMessage.mock.calls[0][2]).toBe('m_token');
        expect(h.api.sendMessage.mock.calls[1][2]).toBe('m_new');
        const messages = useChannelStore.getState().messages;
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({
            text: '重试成功',
            fromUserId: ME
        });
        expect(messages[0].pending).toBeFalsy();
    });

    it('复审：被踢导致的 memberToken 401 不应自动重新加入', async () => {
        const h = createHarness();
        await joinChannel(h);
        h.api.joinChannelByCode.mockClear();
        h.api.sendMessage.mockRejectedValueOnce(
            new ChannelApiError(
                401,
                'unauthorized',
                'party token revoked',
                'party token revoked'
            )
        );

        await h.controller.sendMessage('被踢后不应自动重新加入');
        await flush();

        expect(h.api.joinChannelByCode).not.toHaveBeenCalled();
        expect(useChannelStore.getState().channel).toBeNull();
    });

    it('成员凭证 401 没有 detail 时保守处理：不自动重新加入也不退出频道', async () => {
        const h = createHarness();
        await joinChannel(h);
        h.api.joinChannelByCode.mockClear();
        h.api.sendMessage.mockRejectedValueOnce(
            new ChannelApiError(401, 'unauthorized', null, 'unknown 401')
        );
        await h.controller.sendMessage('没有 detail');
        await flush();
        expect(h.api.joinChannelByCode).not.toHaveBeenCalled();
        expect(useChannelStore.getState().channel?.id).toBe('chan1');
    });

    it('成员凭证 401 的 detail 在 ChannelApiError.data 里同样识别 expired', async () => {
        const h = createHarness();
        h.api.registerPresence.mockResolvedValueOnce({
            party_token: 'p_old',
            expires_in: 1800,
            heartbeat_seconds: 30
        });
        h.api.registerPresence.mockResolvedValueOnce({
            party_token: 'p_new',
            expires_in: 1800,
            heartbeat_seconds: 30
        });
        await joinChannel(h);
        const expired = new ChannelApiError(401, 'unauthorized', null, '401');
        expired.data = { detail: 'party token expired' };
        h.api.sendMessage.mockRejectedValueOnce(expired);
        h.api.joinChannelByCode.mockResolvedValueOnce({
            channel: h.serverChannel(),
            memberToken: 'm_from_data',
            serverNowMs: h.clock.now() + 10
        });
        await h.controller.sendMessage('data detail');
        await flush();
        expect(h.api.joinChannelByCode).toHaveBeenCalledWith('ABC123', 'p_new');
        expect(h.api.sendMessage.mock.calls.at(-1)?.[2]).toBe('m_from_data');
    });

    it('成员凭证 401 后重新加入返回 gone：退出频道并提示频道已解散', async () => {
        const h = createHarness();
        h.api.registerPresence
            .mockResolvedValueOnce({
                party_token: 'p_old',
                expires_in: 1800,
                heartbeat_seconds: 30
            })
            .mockResolvedValueOnce({
                party_token: 'p_new',
                expires_in: 1800,
                heartbeat_seconds: 30
            });
        await joinChannel(h);
        h.api.sendMessage.mockRejectedValueOnce(
            new ChannelApiError(
                401,
                'unauthorized',
                'party token expired',
                'party token expired'
            )
        );
        h.api.joinChannelByCode.mockRejectedValueOnce(
            new ChannelApiError(410, 'gone', 'gone', 'gone')
        );

        await h.controller.sendMessage('会失败');
        await flush();

        expect(h.api.joinChannelByCode).toHaveBeenCalledWith('ABC123', 'p_new');
        expect(useChannelStore.getState().channel).toBeNull();
        expect(
            h
                .titles()
                .filter((title) => title === 'view.channel.core.dissolved')
        ).toHaveLength(1);
    });

    it('新的频道邀请只弹一次、只有单个「加入」动作；点加入 → 接受并跳 /channel', async () => {
        const h = createHarness();
        const invite = channelInvite();
        h.api.getInbox.mockImplementation(async () => ({ invites: [invite] }));
        await startOnline(h);

        expect(h.toasts).toHaveLength(1);
        expect(h.toasts[0].title).toBe('view.channel.core.invite_toast');
        expect(h.toasts[0].sticky).not.toBe(true);
        expect(h.toasts[0].actions?.map((action) => action.label)).toEqual([
            'view.channel.core.join'
        ]);

        // 下一轮长轮询还是同一条邀请：不重复弹
        await h.clock.advance(300);
        expect(h.toasts).toHaveLength(1);
        expect(useChannelStore.getState().invites).toHaveLength(1);

        h.toasts[0].actions?.[0].onClick();
        await flush();
        await flush();
        expect(h.api.acceptInvite).toHaveBeenCalledWith('inv1', 'p_token');
        expect(useChannelStore.getState().channel?.id).toBe('chan1');
        expect(h.navigations).toContain('/channel');
        expect(useChannelStore.getState().invites).toHaveLength(0);
    });

    it('declineInvite 拒绝邀请并从收件箱移除（提示没有「忽略」按钮）', async () => {
        const h = createHarness();
        h.api.getInbox.mockImplementation(async () => ({
            invites: [channelInvite()]
        }));
        await startOnline(h);
        expect(h.toasts[0].actions).toHaveLength(1);
        await h.controller.declineInvite('inv1');
        await flush();
        expect(h.api.declineInvite).toHaveBeenCalledWith('inv1', 'p_token');
        expect(useChannelStore.getState().invites).toHaveLength(0);
    });

    it('接受旧版房间邀请返回 target_outdated', async () => {
        const h = createHarness();
        h.api.acceptInvite.mockResolvedValueOnce({
            room: { id: 'legacy' },
            memberToken: 'm_old'
        });
        await startOnline(h);
        const outcome = await h.controller.acceptInvite('old_inv');
        expect(outcome).toEqual({ ok: false, code: 'target_outdated' });
        expect(useChannelStore.getState().channel).toBeNull();
        expect(h.navigations).toEqual([]);
    });
});

describe('频道生命周期、提示与持久化', () => {
    it('频道接口返回 403（被移出）和 410（已解散）都会退出并清空本地状态', async () => {
        const h = createHarness();
        await joinChannel(h);
        h.api.getEvents.mockRejectedValueOnce(
            new ChannelApiError(403, 'forbidden', 'forbidden', 'gone')
        );
        await h.clock.advance(1000);
        await flush();
        expect(useChannelStore.getState().channel).toBeNull();
        expect(useChannelStore.getState().connection).toBe('off');
        expect(
            h.titles().filter((title) => title === 'view.channel.core.kicked')
        ).toHaveLength(1);

        // 再进一次：410 提示频道已解散
        const h2 = createHarness();
        await joinChannel(h2);
        h2.api.sendMessage.mockRejectedValueOnce(
            new ChannelApiError(410, 'gone', 'gone', 'gone')
        );
        await h2.controller.sendMessage('已解散');
        await flush();
        expect(useChannelStore.getState().channel).toBeNull();
        expect(
            h2
                .titles()
                .filter((title) => title === 'view.channel.core.dissolved')
        ).toHaveLength(1);
    });

    it('收到 dissolved 事件：退出频道、resetSession，提示只弹一次', async () => {
        const h = createHarness();
        await joinChannel(h);
        expect(useChannelStore.getState().channel?.id).toBe('chan1');
        const channel = h.serverChannel();
        const dissolved: ChannelEvent = {
            seq: 5,
            atMs: h.clock.now(),
            fromUserId: '',
            stage: null,
            clientSeq: null,
            type: 'dissolved',
            payload: {}
        };
        h.api.getEvents.mockResolvedValueOnce({
            events: [dissolved],
            channel,
            serverNowMs: h.clock.now() + 10,
            reset: false
        });
        await h.clock.advance(1000);
        await flush();

        expect(useChannelStore.getState().channel).toBeNull();
        expect(useChannelStore.getState().connection).toBe('off');
        expect(
            h
                .titles()
                .filter((title) => title === 'view.channel.core.dissolved')
        ).toHaveLength(1);
        await h.clock.advance(2000);
        expect(
            h
                .titles()
                .filter((title) => title === 'view.channel.core.dissolved')
        ).toHaveLength(1);
    });

    it('被移出频道（快照里没有自己）提示一次并退出', async () => {
        const h = createHarness();
        await joinChannel(h);
        const withoutMe = h.makeChannel({
            members: [member(FRIEND, 'host', null)]
        });
        h.api.getEvents.mockResolvedValueOnce({
            events: [],
            channel: withoutMe,
            serverNowMs: h.clock.now() + 10,
            reset: false
        });
        await h.clock.advance(1000);
        await flush();
        expect(useChannelStore.getState().channel).toBeNull();
        expect(
            h.titles().filter((title) => title === 'view.channel.core.kicked')
        ).toHaveLength(1);
    });

    it('markRead 持久化每个频道的已读位置；最近频道最多 10 个且按最近排序', async () => {
        const h = createHarness();
        localStorage.setItem(
            'vrcx-0:channel:last-read',
            JSON.stringify({ other: 99 })
        );
        const recent = Array.from({ length: 10 }, (_, index) => ({
            id: `old${index}`,
            code: `C${index}`,
            title: `旧${index}`,
            memberCount: 1,
            visitedAtMs: 10 + index
        }));
        localStorage.setItem('vrcx-0:channel:recent', JSON.stringify(recent));

        h.api.getEvents.mockResolvedValueOnce({
            events: [
                messageEvent(5, message(5, '五')),
                messageEvent(8, message(8, '八'))
            ],
            channel: h.serverChannel(),
            serverNowMs: h.clock.now() + 10,
            reset: false
        });
        await joinChannel(h);
        expect(useChannelStore.getState().messages.map((m) => m.seq)).toEqual([
            5, 8
        ]);
        h.controller.markRead();
        expect(useChannelStore.getState().lastReadSeq).toBe(8);
        expect(
            JSON.parse(localStorage.getItem('vrcx-0:channel:last-read') ?? '{}')
        ).toEqual({ other: 99, chan1: 8 });

        const storedRecent = JSON.parse(
            localStorage.getItem('vrcx-0:channel:recent') ?? '[]'
        ) as Array<{ id: string }>;
        expect(storedRecent).toHaveLength(10);
        expect(storedRecent[0].id).toBe('chan1');
        expect(useChannelStore.getState().recentChannels).toHaveLength(10);
        expect(useChannelStore.getState().recentChannels[0].id).toBe('chan1');

        // 离开再加入：从持久化里读回已读位置
        await h.controller.leaveChannel();
        expect(h.api.leaveChannel).toHaveBeenCalledWith('chan1', 'm_token');
        await flush();
        h.api.getEvents.mockResolvedValue({
            events: [],
            channel: h.serverChannel(),
            serverNowMs: h.clock.now() + 10,
            reset: false
        });
        const again = await h.controller.createChannel('再进一次');
        await flush();
        expect(again.ok).toBe(true);
        expect(useChannelStore.getState().lastReadSeq).toBe(8);
    });

    it('setStage 成功写 myStage 并按活动跳页；null 不跳页', async () => {
        const h = createHarness();
        await joinChannel(h);
        h.navigations.length = 0;

        expect(await h.controller.setStage('listen')).toEqual({ ok: true });
        expect(h.api.setStage).toHaveBeenLastCalledWith(
            'chan1',
            'listen',
            'm_token'
        );
        expect(useChannelStore.getState().myStage).toBe('listen');
        expect(h.navigations).toEqual(['/netease-music']);

        expect(await h.controller.setStage('watch')).toEqual({ ok: true });
        expect(useChannelStore.getState().myStage).toBe('watch');
        expect(h.navigations).toEqual(['/netease-music', '/channel/cinema']);

        expect(await h.controller.setStage(null)).toEqual({ ok: true });
        expect(useChannelStore.getState().myStage).toBeNull();
        expect(h.navigations).toEqual(['/netease-music', '/channel/cinema']);
    });

    it('发送图片：先压缩，再上传，再用图片引用发消息', async () => {
        const h = createHarness();
        await joinChannel(h);
        await h.controller.sendImage(new Blob(['image']));
        expect(h.compressImage).toHaveBeenCalledTimes(1);
        expect(h.api.uploadImage).toHaveBeenCalledWith(
            'chan1',
            {
                dataBase64: 'QUJD',
                mime: 'image/webp',
                width: 100,
                height: 50
            },
            'm_token'
        );
        const sendBody = h.api.sendMessage.mock.calls[0][1] as unknown as {
            image: { id: string; width: number; height: number };
            clientSeq: number;
        };
        expect(sendBody.image).toEqual({ id: 'img1', width: 100, height: 50 });
        expect(sendBody.clientSeq).toBeTypeOf('number');
        expect(h.api.sendMessage.mock.calls[0][2]).toBe('m_token');
        await flush();
        const messages = useChannelStore.getState().messages;
        expect(messages).toHaveLength(1);
        expect(messages[0].kind).toBe('image');
        expect(messages[0].pending).toBeFalsy();
        expect(messages[0].seq).toBe(50);
    });
});

it('watch 清单操作：点播发送 queue_add 等确认，立即播放 / 移除仍基于当前状态', async () => {
    const h = createHarness();
    await joinChannel(h);
    const first = watchItem('w1', {
        bvid: 'BV1aaaaaaaaa',
        title: '视频 1'
    });
    h.serverState.channel = {
        ...h.serverChannel(),
        watch: {
            state: {
                kind: 'watch',
                queue: [first],
                currentUid: 'w1',
                positionMs: 1000,
                playing: true
            },
            rev: 1,
            anchorServerMs: h.clock.now(),
            participants: [ME]
        }
    };
    useChannelStore.getState().setChannel(h.serverChannel());
    expect(await h.controller.setStage('watch')).toEqual({ ok: true });
    h.api.postEvent.mockClear();
    h.api.postEvent.mockImplementation(async (_id, input) => {
        let channel = h.serverChannel();
        if (input.type === 'queue_add') {
            const payload = input.payload as {
                items: WatchItem[];
                playNow: boolean;
            };
            const watch = channel.watch;
            const state = watch.state;
            const queue = [
                ...((state?.queue ?? []) as WatchItem[]),
                ...payload.items
            ];
            const added = payload.items[0];
            channel = {
                ...channel,
                watch: {
                    state: {
                        kind: 'watch',
                        queue,
                        currentUid: payload.playNow
                            ? added.uid
                            : (state?.currentUid ?? null),
                        positionMs: payload.playNow
                            ? 0
                            : (state?.positionMs ?? 0),
                        playing: payload.playNow
                            ? true
                            : (state?.playing ?? false)
                    },
                    rev: watch.rev + 1,
                    anchorServerMs: h.clock.now(),
                    participants: watch.participants
                }
            };
            h.serverState.channel = channel;
        }
        return {
            event: {
                seq: 1,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: input.stage,
                clientSeq: input.clientSeq,
                type: input.type as ChannelEvent['type'],
                payload: input.payload
            },
            channel,
            serverNowMs: h.clock.now() + 10
        };
    });

    const newItem = watchItem('w2', {
        bvid: 'BV1bbbbbbbbb',
        cid: 2,
        title: '视频 2',
        durationMs: 90_000
    });
    expect(await h.controller.enqueueWatchItems([newItem], false)).toEqual({
        ok: true
    });
    const addCall = h.api.postEvent.mock.calls.at(-1)?.[1];
    expect(addCall).toMatchObject({
        type: 'queue_add',
        stage: 'watch',
        payload: {
            playNow: false
        }
    });
    const addPayload = addCall?.payload as {
        items: WatchItem[];
        playNow: boolean;
    };
    expect(addPayload.items.map((entry) => entry.uid)).toEqual(['w2']);
    expect(addPayload.items[0]).toMatchObject({
        bvid: 'BV1bbbbbbbbb',
        cid: 2,
        title: '视频 2',
        durationMs: 90_000,
        addedBy: ME
    });

    h.api.postEvent.mockClear();
    expect(await h.controller.playWatchItem('w2')).toEqual({ ok: true });
    await flush();
    const trackCall = h.api.postEvent.mock.calls.at(-1)?.[1];
    expect(trackCall).toMatchObject({
        type: 'track',
        payload: { uid: 'w2', positionMs: 0 }
    });

    h.api.postEvent.mockClear();
    expect(await h.controller.removeWatchItem('w1')).toEqual({ ok: true });
    await flush();
    await flush();
    const removeCall = h.api.postEvent.mock.calls.at(-1)?.[1];
    expect(removeCall?.type).toBe('queue_replace');
    const removePayload = removeCall?.payload as {
        queue: Array<{ uid: string }>;
        currentUid: string;
    };
    expect(removePayload.queue.map((entry) => entry.uid)).toEqual(['w2']);
    expect(removePayload.currentUid).toBe('w2');
});

it('点播发送 queue_add 要等发送完成后才返回；不在放映厅也照样发出', async () => {
    const h = createHarness();
    await joinChannel(h);
    expect(useChannelStore.getState().myStage).toBeNull();

    let release: ((value: ChannelEventResponse) => void) | null = null;
    h.api.postEvent.mockImplementationOnce(
        (_id, input) =>
            new Promise<ChannelEventResponse>((resolve) => {
                release = resolve;
                void input;
            })
    );
    let settled = false;
    const pending = h.controller
        .enqueueWatchItems([watchItem('w9')], true)
        .then((result) => {
            settled = true;
            return result;
        });
    await flush();
    expect(settled).toBe(false);
    expect(h.api.postEvent).toHaveBeenCalledTimes(1);
    const input = h.api.postEvent.mock.calls[0][1];
    expect(input).toMatchObject({
        type: 'queue_add',
        stage: 'watch',
        payload: { playNow: true }
    });
    expect(
        (input.payload as { items: WatchItem[] }).items.map(
            (entry) => entry.uid
        )
    ).toEqual(['w9']);
    release!({
        event: {
            seq: 1,
            atMs: h.clock.now(),
            fromUserId: ME,
            stage: 'watch',
            clientSeq: input.clientSeq,
            type: 'queue_add',
            payload: input.payload
        },
        channel: h.serverChannel(),
        serverNowMs: h.clock.now() + 10
    });
    expect(await pending).toEqual({ ok: true });
    expect(settled).toBe(true);
});

it.each([
    ['host_only', 'host_only'],
    ['not_in_stage', 'not_in_stage']
] as const)(
    '点播被服务端拒绝（403 %s）时返回真实原因且不移出频道',
    async (detail, code) => {
        const h = createHarness();
        await joinChannel(h);
        h.api.postEvent.mockRejectedValueOnce(
            new ChannelApiError(403, detail, detail, detail)
        );
        const result = await h.controller.enqueueWatchItems(
            [watchItem('w1')],
            false
        );
        expect(result).toEqual({ ok: false, code });
        expect(useChannelStore.getState().error).toBe(code);
        expect(useChannelStore.getState().channel?.id).toBe('chan1');
    }
);

it('不在放映厅里时 playWatchItem 直接返回 not_in_stage，不发事件', async () => {
    const h = createHarness();
    await joinChannel(h);
    expect(useChannelStore.getState().myStage).toBeNull();
    expect(await h.controller.playWatchItem('w1')).toEqual({
        ok: false,
        code: 'not_in_stage'
    });
    expect(h.api.postEvent).not.toHaveBeenCalled();
});

it('待发 queue_replace 与点播 queue_add 保持 queue_replace → queue_add 顺序，互不吞掉', async () => {
    const h = createHarness();
    await joinChannel(h);
    h.serverState.channel = {
        ...h.serverChannel(),
        watch: {
            state: {
                kind: 'watch',
                queue: [watchItem('w1'), watchItem('w2')],
                currentUid: 'w1',
                positionMs: 0,
                playing: true
            },
            rev: 1,
            anchorServerMs: h.clock.now(),
            participants: [ME]
        }
    };
    useChannelStore.getState().setChannel(h.serverChannel());

    let releaseMessage: ((value: ChannelMessageResponse) => void) | null = null;
    h.api.sendMessage.mockImplementationOnce(
        () =>
            new Promise<ChannelMessageResponse>((resolve) => {
                releaseMessage = resolve;
            })
    );
    void h.controller.sendMessage('阻塞发送泵');
    await flush();

    // 先排一条整份清单替换，再排队点播
    expect(await h.controller.removeWatchItem('w2')).toEqual({ ok: true });
    const enqueued = h.controller.enqueueWatchItems([watchItem('w3')], false);
    await flush();
    expect(h.api.postEvent).not.toHaveBeenCalled();

    const body = h.api.sendMessage.mock.calls[0][1];
    releaseMessage!(await h.api.sendMessage('chan1', body, 'm_token'));
    for (let index = 0; index < 6; index += 1) {
        await flush();
    }
    expect(await enqueued).toEqual({ ok: true });
    const types = h.api.postEvent.mock.calls.map((call) => call[1].type);
    expect(types).toEqual(['queue_replace', 'queue_add']);

    // 反过来：点播先排队，然后来一条整份清单替换，queue_add 不能被吞掉，顺序仍是
    // queue_replace → queue_add
    h.api.postEvent.mockClear();
    h.api.sendMessage.mockImplementationOnce(
        () =>
            new Promise<ChannelMessageResponse>((resolve) => {
                releaseMessage = resolve;
            })
    );
    void h.controller.sendMessage('再次阻塞');
    await flush();
    const enqueuedSecond = h.controller.enqueueWatchItems(
        [watchItem('w4')],
        false
    );
    await flush();
    expect(await h.controller.removeWatchItem('w1')).toEqual({ ok: true });
    await flush();
    const body2 = h.api.sendMessage.mock.calls[1][1];
    releaseMessage!(await h.api.sendMessage('chan1', body2, 'm_token'));
    for (let index = 0; index < 8; index += 1) {
        await flush();
    }
    expect(await enqueuedSecond).toEqual({ ok: true });
    expect(h.api.postEvent.mock.calls.map((call) => call[1].type)).toEqual([
        'queue_replace',
        'queue_add'
    ]);
});

it('系统行：成员进出 / 房主变更 / 戳一戳 / 撤回删除按事件顺序写入消息', async () => {
    const h = createHarness();
    await joinChannel(h);
    const events: ChannelEvent[] = [
        {
            seq: 10,
            atMs: 100,
            fromUserId: '',
            stage: null,
            clientSeq: null,
            type: 'member_joined',
            payload: { member: member('usr_new', 'member', null) }
        },
        {
            seq: 11,
            atMs: 110,
            fromUserId: '',
            stage: null,
            clientSeq: null,
            type: 'message',
            payload: {
                message: message(11, '会被撤回', { fromUserId: FRIEND })
            }
        },
        {
            seq: 12,
            atMs: 120,
            fromUserId: '',
            stage: null,
            clientSeq: null,
            type: 'message_update',
            payload: {
                message: message(11, null, {
                    fromUserId: FRIEND,
                    removed: 'recalled'
                })
            }
        },
        {
            seq: 13,
            atMs: 130,
            fromUserId: '',
            stage: null,
            clientSeq: null,
            type: 'host_changed',
            payload: { userId: FRIEND }
        },
        {
            seq: 14,
            atMs: 140,
            fromUserId: ME,
            stage: null,
            clientSeq: null,
            type: 'nudge',
            payload: { toUserId: FRIEND }
        },
        {
            seq: 15,
            atMs: 150,
            fromUserId: '',
            stage: null,
            clientSeq: null,
            type: 'member_left',
            payload: { userId: 'usr_new' }
        }
    ];
    h.api.getEvents.mockResolvedValueOnce({
        events,
        channel: h.serverChannel(),
        serverNowMs: h.clock.now() + 10,
        reset: false
    });
    await h.clock.advance(1000);
    await flush();
    const systemRows = useChannelStore
        .getState()
        .messages.filter((entry) => entry.system)
        .map((entry) => ({
            seq: entry.seq,
            type: entry.system?.type,
            fromUserId: entry.fromUserId,
            targetUserId: entry.system?.targetUserId
        }));
    expect(systemRows).toEqual([
        {
            seq: 10,
            type: 'joined',
            fromUserId: 'usr_new',
            targetUserId: undefined
        },
        {
            seq: 12,
            type: 'recalled',
            fromUserId: FRIEND,
            targetUserId: undefined
        },
        {
            seq: 13,
            type: 'host_changed',
            fromUserId: FRIEND,
            targetUserId: undefined
        },
        { seq: 14, type: 'nudge', fromUserId: ME, targetUserId: FRIEND },
        {
            seq: 15,
            type: 'left',
            fromUserId: 'usr_new',
            targetUserId: undefined
        }
    ]);
    // message_update 把原消息标成 removed，同时系统行在原消息之后
    const original = useChannelStore
        .getState()
        .messages.find((entry) => entry.seq === 11);
    expect(original?.removed).toBe('recalled');
    expect(
        useChannelStore.getState().messages.map((entry) => entry.seq)
    ).toEqual([10, 11, 12, 13, 14, 15]);
});

it('setPinnedMessage：置顶一条、再点一次取消、null 取消全部', async () => {
    const h = createHarness();
    await joinChannel(h);
    h.serverState.channel = {
        ...h.serverChannel(),
        pinned: [5]
    };
    useChannelStore.getState().setChannel(h.serverState.channel);
    // 置顶新的一条，插到最前
    expect(await h.controller.setPinnedMessage(9)).toEqual({ ok: true });
    expect(h.api.updateChannel).toHaveBeenLastCalledWith(
        'chan1',
        { pinned: [9, 5] },
        'm_token'
    );
    // 已置顶的再点一次 = 取消
    expect(await h.controller.setPinnedMessage(9)).toEqual({ ok: true });
    expect(h.api.updateChannel).toHaveBeenLastCalledWith(
        'chan1',
        { pinned: [5] },
        'm_token'
    );
    // null = 取消全部
    expect(await h.controller.setPinnedMessage(null)).toEqual({
        ok: true
    });
    expect(h.api.updateChannel).toHaveBeenLastCalledWith(
        'chan1',
        { pinned: [] },
        'm_token'
    );
});

it('setVipSongPolicy：房主调用 updateChannel 传 { vipSongPolicy }，非房主被云端拒绝返回 forbidden；快照缺失/非法按 skip', async () => {
    const h = createHarness();
    await joinChannel(h);

    expect(await h.controller.setVipSongPolicy('trial')).toEqual({ ok: true });
    expect(h.api.updateChannel).toHaveBeenLastCalledWith(
        'chan1',
        { vipSongPolicy: 'trial' },
        'm_token'
    );
    expect(useChannelStore.getState().channel?.vipSongPolicy).toBe('trial');

    expect(await h.controller.setVipSongPolicy('skip')).toEqual({ ok: true });
    expect(h.api.updateChannel).toHaveBeenLastCalledWith(
        'chan1',
        { vipSongPolicy: 'skip' },
        'm_token'
    );
    expect(useChannelStore.getState().channel?.vipSongPolicy).toBe('skip');

    // 云端拒绝非房主
    h.api.updateChannel.mockRejectedValueOnce(
        new ChannelApiError(403, 'forbidden', 'forbidden', 'forbidden')
    );
    expect(await h.controller.setVipSongPolicy('trial')).toEqual({
        ok: false,
        code: 'forbidden'
    });
    expect(useChannelStore.getState().error).toBe('forbidden');

    // 快照缺少 / 非法 vipSongPolicy 时存成默认 skip
    const withoutPolicy = { ...h.serverChannel() };
    delete (withoutPolicy as Partial<ChannelSnapshot>).vipSongPolicy;
    h.serverState.channel = withoutPolicy;
    await h.controller.sendMessage('触发快照写入');
    expect(useChannelStore.getState().channel?.vipSongPolicy).toBe('skip');

    const invalid = {
        ...h.serverChannel(),
        eventSeq: (h.serverState.channel?.eventSeq ?? 0) + 1,
        vipSongPolicy: 'bogus'
    } as unknown as ChannelSnapshot;
    h.serverState.channel = invalid;
    await h.controller.sendMessage('再次触发快照写入');
    expect(useChannelStore.getState().channel?.vipSongPolicy).toBe('skip');
});

it('较慢的旧响应不能覆盖较新的长轮询快照', async () => {
    const h = createHarness();
    await joinChannel(h);
    const newer = {
        ...h.serverChannel(),
        title: '较新的标题',
        eventSeq: 12
    };
    h.api.getEvents.mockResolvedValueOnce({
        events: [],
        channel: newer,
        serverNowMs: h.clock.now() + 10,
        reset: false
    });
    await h.clock.advance(1000);
    await flush();
    expect(useChannelStore.getState().channel?.title).toBe('较新的标题');
    expect(useChannelStore.getState().channel?.eventSeq).toBe(12);

    // 消息响应带着更老的快照（eventSeq 5）迟到
    h.api.sendMessage.mockImplementationOnce(async (_id, body) => {
        const callback = h.api.sendMessage.mock.calls.at(-1);
        void callback;
        return {
            event: {
                seq: 13,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: null,
                clientSeq: body.clientSeq,
                type: 'message',
                payload: {
                    message: message(13, '新消息', { fromUserId: ME })
                }
            },
            channel: { ...h.serverChannel(), title: '旧标题', eventSeq: 5 }
        };
    });
    await h.controller.sendMessage('新消息');
    expect(useChannelStore.getState().channel?.title).toBe('较新的标题');
    expect(useChannelStore.getState().channel?.eventSeq).toBe(12);
    expect(useChannelStore.getState().messages.some((m) => m.seq === 13)).toBe(
        true
    );
});

it('账号切换立即清理在线好友、加载状态与邀请中', async () => {
    const h = createHarness();
    await startOnline(h);
    useChannelStore
        .getState()
        .setOnlineFriends([
            { user_id: FRIEND, display_name: '好友', avatar_url: '' }
        ]);
    useChannelStore.getState().setOnlineFriendsLoading(true);
    useChannelStore.getState().setOnlineFriendsError(true);
    useChannelStore.getState().setInvitingUserId(FRIEND);
    h.state.identity = {
        userId: 'usr_other',
        displayName: '另一个账号',
        avatarUrl: ''
    };
    h.controller.handleIdentityChange();
    const state = useChannelStore.getState();
    expect(state.onlineFriends).toEqual([]);
    expect(state.onlineFriendsLoading).toBe(false);
    expect(state.onlineFriendsError).toBe(false);
    expect(state.invitingUserId).toBeNull();
});

it('放映厅清单状态超过 256KB 时返回 too_large 且不发送事件', async () => {
    const h = createHarness();
    await joinChannel(h);
    const huge: WatchItem = {
        uid: 'w-huge',
        bvid: 'BV1aaaaaaaaa',
        cid: 1,
        title: 'x'.repeat(300 * 1024),
        cover: '',
        durationMs: 60_000,
        live: false,
        addedBy: ME
    };
    const outcome = await h.controller.enqueueWatchItems([huge], true);
    expect(outcome).toEqual({ ok: false, code: 'too_large' });
    expect(h.api.postEvent).not.toHaveBeenCalled();
    // 失败不污染基线：换一个正常视频可以正常发送
    const ok = await h.controller.enqueueWatchItems(
        [
            {
                uid: 'w-ok',
                bvid: 'BV1bbbbbbbbb',
                cid: 2,
                title: '正常',
                cover: '',
                durationMs: 60_000,
                live: false,
                addedBy: ME
            }
        ],
        true
    );
    expect(ok).toEqual({ ok: true });
    await flush();
    await flush();
    expect(h.api.postEvent).toHaveBeenCalled();
    const call = h.api.postEvent.mock.calls.at(-1)?.[1];
    expect(call?.type).toBe('queue_add');
    const payload = call?.payload as {
        items: Array<{ uid: string }>;
    };
    expect(payload.items.map((item) => item.uid)).toEqual(['w-ok']);
});

it('reset 为 true 时清空本地消息并按事件日志重建', async () => {
    const h = createHarness();
    await joinChannel(h);
    h.api.getEvents.mockResolvedValueOnce({
        events: [
            messageEvent(20, message(20, '重建一')),
            messageEvent(21, message(21, '重建二'))
        ],
        channel: h.serverChannel(),
        serverNowMs: h.clock.now() + 10,
        reset: true
    });
    await h.clock.advance(1000);
    await flush();
    const messages = useChannelStore.getState().messages;
    expect(messages.map((entry) => entry.seq)).toEqual([20, 21]);
    expect(messages.map((entry) => entry.text)).toEqual(['重建一', '重建二']);
});

describe('发送排队与合并', () => {
    it('同一时间只发一条；seek 合并但不吞掉待发的 pause', async () => {
        const h = createHarness();
        await joinChannel(h);
        await h.controller.setStage('listen');
        h.listenPlayer.actions.queueReplace([listenTrack(1)], 0);
        await flush();
        await flush();

        const calls: Array<{
            input: { type: string; payload: unknown };
            resolve: (value: unknown) => void;
        }> = [];
        h.api.postEvent.mockImplementation((_id, input) => {
            return new Promise((resolve) => {
                calls.push({
                    input: input as { type: string; payload: unknown },
                    resolve: resolve as (value: unknown) => void
                });
            });
        });
        h.api.postEvent.mockClear();

        // 第一条：拖动进度（立即发出，挂起）
        h.listenPlayer.actions.seekTo(50_000);
        await flush();
        await flush();
        expect(calls).toHaveLength(1);
        expect(calls[0].input.type).toBe('seek');

        // 排队期间连续操作：只保留最新的一个
        h.listenPlayer.actions.seekTo(60_000);
        await flush();
        h.listenPlayer.actions.pause();
        await flush();
        h.listenPlayer.actions.seekTo(70_000);
        await flush();
        expect(calls).toHaveLength(1);

        calls[0].resolve({
            event: {
                seq: 1,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: 'listen',
                clientSeq: 1,
                type: 'seek',
                payload: { positionMs: 50_000 }
            },
            channel: h.serverChannel(),
            serverNowMs: h.clock.now() + 10
        });
        await flush();
        await flush();
        expect(calls).toHaveLength(2);
        expect(calls[1].input).toMatchObject({
            type: 'pause',
            payload: { positionMs: 60_000 }
        });
        calls[1].resolve({
            event: {
                seq: 2,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: 'listen',
                clientSeq: 2,
                type: 'pause',
                payload: { positionMs: 60_000 }
            },
            channel: h.serverChannel(),
            serverNowMs: h.clock.now() + 10
        });
        await flush();
        await flush();
        expect(calls).toHaveLength(3);
        expect(calls[2].input).toMatchObject({
            type: 'seek',
            payload: { positionMs: 70_000 }
        });
        calls[2].resolve({
            event: {
                seq: 3,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: 'listen',
                clientSeq: 3,
                type: 'seek',
                payload: { positionMs: 70_000 }
            },
            channel: h.serverChannel(),
            serverNowMs: h.clock.now() + 10
        });
        await flush();
        await flush();
        expect(calls).toHaveLength(3);
    });

    it('待发的 queue_replace 吞掉同活动更早的待发控制事件', async () => {
        const h = createHarness();
        await joinChannel(h);
        await h.controller.setStage('listen');
        h.listenPlayer.actions.queueReplace([listenTrack(1)], 0);
        await flush();
        await flush();

        const calls: Array<{
            input: { type: string; payload: Record<string, unknown> };
            resolve: (value: unknown) => void;
        }> = [];
        h.api.postEvent.mockImplementation((_id, input) => {
            return new Promise((resolve) => {
                calls.push({
                    input: input as {
                        type: string;
                        payload: Record<string, unknown>;
                    },
                    resolve: resolve as (value: unknown) => void
                });
            });
        });
        h.api.postEvent.mockClear();

        h.listenPlayer.actions.seekTo(10_000);
        await flush();
        await flush();
        expect(calls).toHaveLength(1);

        // 排队等待中的事件
        h.listenPlayer.actions.seekTo(20_000);
        await flush();
        h.listenPlayer.actions.pause();
        await flush();
        h.listenPlayer.actions.queueReplace(
            [listenTrack(2), listenTrack(3)],
            1
        );
        await flush();
        expect(calls).toHaveLength(1);

        calls[0].resolve({
            event: {},
            channel: h.serverChannel(),
            serverNowMs: h.clock.now()
        });
        await flush();
        await flush();
        expect(calls).toHaveLength(2);
        expect(calls[1].input.type).toBe('queue_replace');
        expect(calls[1].input.payload.currentUid).toBe('u3');
        expect(
            (calls[1].input.payload.queue as NeteaseQueueItem[]).map(
                (item) => item.uid
            )
        ).toEqual(['u2', 'u3']);
    });

    it('待发 queue_replace 后的 track 保持顺序，服务端最终清单与当前曲目正确', async () => {
        const h = createHarness();
        await joinChannel(h);
        await h.controller.setStage('listen');
        let releaseMessage: ((value: ChannelMessageResponse) => void) | null =
            null;
        h.api.sendMessage.mockImplementationOnce(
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
        expect(h.api.postEvent).not.toHaveBeenCalled();

        const body = h.api.sendMessage.mock.calls[0][1];
        const response = await h.api.sendMessage('chan1', body, 'm_token');
        releaseMessage!(response);
        for (let index = 0; index < 6; index += 1) {
            await flush();
        }
        const events = h.api.postEvent.mock.calls.map((call) => call[1]);
        expect(events[0]?.type).toBe('queue_replace');
        expect(events[1]?.type).toBe('track');

        // 按顺序模拟服务端推导，验证对端最终状态
        let state: {
            queue: Array<{ uid: string }>;
            currentUid: string | null;
            positionMs: number;
            playing: boolean;
        } = { queue: [], currentUid: null, positionMs: 0, playing: false };
        for (const event of events) {
            const payload = event.payload as Record<string, unknown>;
            if (event.type === 'queue_replace') {
                state = {
                    queue: payload.queue as Array<{ uid: string }>,
                    currentUid: payload.currentUid as string | null,
                    positionMs: Number(payload.positionMs) || 0,
                    playing: payload.playing === true
                };
            } else if (event.type === 'track') {
                state = {
                    ...state,
                    currentUid: String(payload.uid),
                    positionMs: Number(payload.positionMs) || 0
                };
            }
        }
        expect(state.queue.map((item) => item.uid)).toEqual(['u1', 'u2']);
        expect(state.currentUid).toBe('u2');
        expect(state.playing).toBe(true);
    });

    it('服务端已接受但响应丢失：重试复用原 clientSeq，只保留一条已确认消息', async () => {
        const h = createHarness();
        await joinChannel(h);
        h.api.sendMessage.mockRejectedValueOnce(
            new ChannelApiError(0, 'network', null, '响应丢失')
        );
        await h.controller.sendMessage('幂等');
        const firstSeq = h.api.sendMessage.mock.calls[0][1].clientSeq;
        const failed = useChannelStore
            .getState()
            .messages.find((entry) => entry.text === '幂等');
        expect(failed?.failed).toBe(true);
        expect(failed?.localId).toBeTruthy();

        h.api.sendMessage.mockImplementationOnce(async (_id, body) => ({
            event: {
                seq: 77,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: null,
                clientSeq: body.clientSeq,
                type: 'message',
                payload: {
                    message: message(77, '幂等', { fromUserId: ME })
                }
            },
            channel: h.serverChannel()
        }));
        h.controller.retryMessage(failed!.localId!);
        await flush();
        await flush();
        expect(h.api.sendMessage.mock.calls[1][1].clientSeq).toBe(firstSeq);
        const messages = useChannelStore
            .getState()
            .messages.filter((entry) => entry.text === '幂等');
        expect(messages).toHaveLength(1);
        expect(messages[0].seq).toBe(77);
        expect(messages[0].failed).toBeFalsy();
        expect(messages[0].pending).toBeFalsy();
    });

    it('消息不合并，且和控制事件共用同一条队列串行发送', async () => {
        const h = createHarness();
        await joinChannel(h);
        const order: string[] = [];
        const pendingMessages: Array<{
            body: { text?: string; clientSeq: number };
            resolve: (value: unknown) => void;
        }> = [];
        const pendingEvents: Array<{
            input: { type: string };
            resolve: (value: unknown) => void;
        }> = [];
        h.api.postEvent.mockImplementation((_id, input) => {
            order.push(`event:${input.type}`);
            return new Promise((resolve) => {
                pendingEvents.push({
                    input,
                    resolve: resolve as (value: unknown) => void
                });
            });
        });
        h.api.sendMessage.mockImplementation((_id, body) => {
            order.push(`message:${body.text ?? 'image'}`);
            return new Promise((resolve) => {
                pendingMessages.push({
                    body: body as { text?: string; clientSeq: number },
                    resolve: resolve as (value: unknown) => void
                });
            });
        });

        // 控制器里先排入一个控制事件（通过一起听本机变化）与两条消息
        await h.controller.setStage('listen');
        h.listenPlayer.actions.queueReplace([listenTrack(1)], 0);
        await flush();
        await flush();
        void h.controller.sendMessage('第一条');
        void h.controller.sendMessage('第二条');
        await flush();
        await flush();
        expect(order).toEqual(['event:queue_replace']);
        expect(useChannelStore.getState().messages).toHaveLength(2);

        pendingEvents[0].resolve({
            event: {},
            channel: h.serverChannel(),
            serverNowMs: h.clock.now()
        });
        await flush();
        await flush();
        expect(order).toEqual(['event:queue_replace', 'message:第一条']);
        expect(pendingMessages).toHaveLength(1);
        expect(pendingMessages[0].body.clientSeq).toBeTypeOf('number');

        // 第一条消息确认
        pendingMessages[0].resolve({
            event: {
                seq: 50,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: null,
                clientSeq: pendingMessages[0].body.clientSeq,
                type: 'message',
                payload: {
                    message: message(50, '第一条', {
                        fromUserId: ME
                    })
                }
            },
            channel: h.serverChannel()
        });
        await flush();
        await flush();
        expect(order).toEqual([
            'event:queue_replace',
            'message:第一条',
            'message:第二条'
        ]);
        pendingMessages[1].resolve({
            event: {
                seq: 51,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: null,
                clientSeq: pendingMessages[1].body.clientSeq,
                type: 'message',
                payload: {
                    message: message(51, '第二条', { fromUserId: ME })
                }
            },
            channel: h.serverChannel()
        });
        await flush();
        await flush();
        const messages = useChannelStore.getState().messages;
        expect(messages.map((entry) => entry.seq)).toEqual([50, 51]);
        expect(messages.every((entry) => !entry.pending)).toBe(true);
    });
});

describe('聊天消息', () => {
    it('先本地待确认，确认后按 clientSeq 合并；失败标记未送达并可重发', async () => {
        const h = createHarness();
        await joinChannel(h);

        // 成功：先看到带 localId 的待确认消息
        let resolveSend: ((value: ChannelMessageResponse) => void) | null =
            null;
        h.api.sendMessage.mockImplementationOnce((_id, body) => {
            return new Promise<ChannelMessageResponse>((resolve) => {
                resolveSend = (value) => resolve(value);
                void body;
            });
        });
        const sending = h.controller.sendMessage('你好');
        await flush();
        let messages = useChannelStore.getState().messages;
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({
            pending: true,
            text: '你好',
            fromUserId: ME
        });
        expect(messages[0].localId).toBeTruthy();
        expect(useChannelStore.getState().pendingSends).toBe(1);
        const localId = messages[0].localId as string;
        const sentBody = h.api.sendMessage.mock.calls[0][1] as unknown as {
            clientSeq: number;
        };
        resolveSend!({
            event: {
                seq: 60,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: null,
                clientSeq: sentBody.clientSeq,
                type: 'message',
                payload: {
                    message: message(60, '你好', { fromUserId: ME })
                }
            },
            channel: h.serverChannel()
        });
        await sending;
        await flush();
        messages = useChannelStore.getState().messages;
        expect(messages).toHaveLength(1);
        expect(messages[0].seq).toBe(60);
        expect(messages[0].localId).toBeUndefined();
        expect(messages[0].pending).toBeFalsy();
        expect(useChannelStore.getState().pendingSends).toBe(0);

        // 失败：标成未送达，可以重发
        h.api.sendMessage.mockRejectedValueOnce(
            new ChannelApiError(0, 'network', null, 'offline')
        );
        await h.controller.sendMessage('会失败');
        await flush();
        messages = useChannelStore.getState().messages;
        const failed = messages.find((entry) => entry.text === '会失败');
        expect(failed?.failed).toBe(true);
        expect(failed?.pending).toBeFalsy();
        expect(failed?.localId).toBeTruthy();
        expect(useChannelStore.getState().error).toBe('network');

        const retryId = failed?.localId as string;
        h.api.sendMessage.mockImplementationOnce(async (_id, body) => ({
            event: {
                seq: 61,
                atMs: h.clock.now(),
                fromUserId: ME,
                stage: null,
                clientSeq: body.clientSeq,
                type: 'message',
                payload: {
                    message: message(61, '会失败', { fromUserId: ME })
                }
            },
            channel: h.serverChannel()
        }));
        h.controller.retryMessage(retryId);
        await flush();
        await flush();
        messages = useChannelStore.getState().messages;
        expect(messages.map((entry) => entry.seq)).toEqual([60, 61]);
        expect(messages.some((entry) => entry.failed)).toBe(false);
        void localId;
    });
});

describe('输入状态与移除', () => {
    it('notifyTyping 3 秒限频；别人的 typing 保留 5 秒后自动清掉', async () => {
        const h = createHarness();
        await joinChannel(h);
        h.controller.notifyTyping();
        h.controller.notifyTyping();
        h.controller.notifyTyping();
        expect(h.api.typing).toHaveBeenCalledTimes(1);
        expect(h.api.typing.mock.calls[0][1]).toEqual({ on: true });

        await h.clock.advance(3000);
        h.controller.notifyTyping();
        expect(h.api.typing).toHaveBeenCalledTimes(2);

        const typingEvent: ChannelEvent = {
            seq: 9,
            atMs: h.clock.now(),
            fromUserId: FRIEND,
            stage: null,
            clientSeq: null,
            type: 'typing',
            payload: { on: true }
        };
        h.api.getEvents.mockResolvedValueOnce({
            events: [typingEvent],
            channel: h.serverChannel(),
            serverNowMs: h.clock.now() + 10,
            reset: false
        });
        await h.clock.advance(1000);
        await flush();
        expect(useChannelStore.getState().typingUserIds).toEqual([FRIEND]);
        await h.clock.advance(6000);
        expect(useChannelStore.getState().typingUserIds).toEqual([]);
    });

    it('leaveChannel 调用接口并清空会话状态', async () => {
        const h = createHarness();
        await joinChannel(h);
        await h.controller.leaveChannel();
        expect(h.api.leaveChannel).toHaveBeenCalledWith('chan1', 'm_token');
        expect(useChannelStore.getState().channel).toBeNull();
        expect(useChannelStore.getState().connection).toBe('off');
        expect(useChannelStore.getState().messages).toEqual([]);
    });
});

describe('getPartyCredential（给群组频道用）', () => {
    it('开关打开：没有凭证时按现有路径登记一次，拿到 party_token；已有凭证直接给', async () => {
        const h = createHarness();
        h.controller.init();
        h.controller.setEnabled(true);
        await flush();
        await flush();
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);

        const credential = await h.controller.getPartyCredential();
        expect(credential).toBe('p_token');
        // 已经有凭证：不再重复登记
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
    });

    it('开关打开但还没登记过：调用时才登记', async () => {
        const h = createHarness();
        h.controller.init();
        useChannelStore.getState().setEnabled(true);
        expect(h.api.registerPresence).not.toHaveBeenCalled();

        const credential = await h.controller.getPartyCredential();
        expect(credential).toBe('p_token');
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
    });

    it('开关关闭 / 没登录 / 没配卡密：返回 null，不登记', async () => {
        const off = createHarness();
        off.controller.init();
        expect(await off.controller.getPartyCredential()).toBeNull();
        expect(off.api.registerPresence).not.toHaveBeenCalled();

        const noIdentity = createHarness();
        noIdentity.state.identity =
            null as unknown as typeof noIdentity.state.identity;
        noIdentity.controller.init();
        noIdentity.controller.setEnabled(true);
        await flush();
        expect(await noIdentity.controller.getPartyCredential()).toBeNull();

        const noLicense = createHarness();
        noLicense.state.license = false;
        noLicense.controller.init();
        noLicense.controller.setEnabled(true);
        await flush();
        expect(await noLicense.controller.getPartyCredential()).toBeNull();
        expect(noLicense.api.registerPresence).not.toHaveBeenCalled();
    });

    it('登记失败时返回 null', async () => {
        const h = createHarness();
        h.controller.init();
        useChannelStore.getState().setEnabled(true);
        h.api.registerPresence.mockRejectedValueOnce(
            new ChannelApiError(0, 'network', null, 'offline')
        );
        expect(await h.controller.getPartyCredential()).toBeNull();
    });
});
