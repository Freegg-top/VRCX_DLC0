// 编排层测试：开关、登记 / 心跳 / 收件箱轮询的起停（假时钟）、账号切换、在线好友、
// 邀请、房间生命周期与错误码处理。接口全部是假实现，不碰线上云端。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseQueueItem } from '@/features/netease-music/player';

import { PartyApiError, type PartyApi } from './partyApi';
import {
    backoffDelayMs,
    createPartyController,
    orderRoomEvents,
    renewalDelayMs,
    type PartyClock,
    type PartyController,
    type PartyNotifier,
    type PartyToastOptions
} from './partyService';
import { resetPartyStoreForTests, usePartyStore } from './partyStore';
import {
    createWatchPlayerPort,
    type PartyMediaSnapshot,
    type PartyPlayerPort,
    type PartySnapshotSource
} from './partySync';
import type {
    PartyEvent,
    PartyIdentity,
    PartyInvite,
    PartyKind,
    PartyRoom,
    WatchState
} from './partyTypes';
import { registerWatchPlayerAdapter } from './watchPlayerAdapter';

const ME = 'usr_me';
const FRIEND = 'usr_friend';

function flush(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function track(id: number): NeteaseQueueItem {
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

function room(overrides: Partial<PartyRoom> = {}): PartyRoom {
    return {
        id: 'room1',
        kind: 'listen',
        title: '房间',
        host_user_id: ME,
        members: [
            {
                user_id: ME,
                display_name: '我',
                avatar_url: '',
                joined_at: '2026-12-18T00:00:00Z'
            }
        ],
        state: null,
        state_rev: 1,
        event_seq: 5,
        created_at: '2026-12-18T00:00:00Z',
        ...overrides
    };
}

function invite(overrides: Partial<PartyInvite> = {}): PartyInvite {
    return {
        id: 'inv1',
        room_id: 'room1',
        kind: 'listen',
        title: '一起听',
        from_user_id: FRIEND,
        from_display_name: '好友',
        from_avatar_url: '',
        created_at: '2026-12-18T00:00:00Z',
        expires_at: '2099-01-01T00:00:00Z',
        ...overrides
    };
}

function remoteEvent(
    seq: number,
    type: string,
    payload: unknown,
    from: string = FRIEND
): PartyEvent {
    return {
        seq,
        from_user_id: from,
        type,
        payload,
        at: '2026-12-18T00:00:00Z'
    };
}

function createFakeClock() {
    let now = Date.parse('2026-12-18T00:00:00Z');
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
        /** 推进时钟并把到期的定时器按顺序跑完（每次都让出微任务）。 */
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
        pending: () => timers.size
    } satisfies PartyClock & {
        advance: (ms: number) => Promise<void>;
        pending: () => number;
        setHidden: (value: boolean) => void;
    };
}

function createRecordingPort(
    kind: PartyKind,
    initial: PartyMediaSnapshot | null
) {
    let snapshot = initial;
    const listeners = new Set<
        (value: PartyMediaSnapshot, source: PartySnapshotSource) => void
    >();
    const applied: string[] = [];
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
            if (snapshot) {
                snapshot = {
                    ...snapshot,
                    ...(change.positionMs !== undefined
                        ? { positionMs: change.positionMs }
                        : {}),
                    ...(change.playing !== undefined
                        ? { playing: change.playing }
                        : {})
                };
                for (const listener of listeners) {
                    listener(snapshot, 'remote-apply');
                }
            }
        },
        applyShared(state) {
            applied.push(`shared:${JSON.stringify(state)}`);
        },
        applyQueueAdd(tracks, position) {
            applied.push(`queue_add:${position}:${tracks.length}`);
        },
        applyQueueRemove(entryId) {
            applied.push(`queue_remove:${entryId}`);
        },
        applyQueueReorder(order) {
            applied.push(`queue_reorder:${order.length}`);
        }
    };
    return {
        port,
        applied,
        listenerCount: () => listeners.size
    };
}

function createFakeApi() {
    return {
        registerPresence: vi.fn<PartyApi['registerPresence']>(async () => ({
            party_token: 'p_token',
            expires_in: 600,
            heartbeat_seconds: 30
        })),
        presenceOffline: vi.fn<PartyApi['presenceOffline']>(async () => ({
            ok: true as const
        })),
        lookupPresence: vi.fn<PartyApi['lookupPresence']>(async () => []),
        lookupPresenceBatched: vi.fn<PartyApi['lookupPresenceBatched']>(
            async () => []
        ),
        getInbox: vi.fn<PartyApi['getInbox']>(async () => ({ invites: [] })),
        createRoom: vi.fn<PartyApi['createRoom']>(async () => ({
            room: room(),
            member_token: 'm_token'
        })),
        getRoom: vi.fn<PartyApi['getRoom']>(async () => ({ room: room() })),
        joinRoom: vi.fn<PartyApi['joinRoom']>(async () => ({
            room: room(),
            member_token: 'm_token'
        })),
        leaveRoom: vi.fn<PartyApi['leaveRoom']>(async () => ({
            ok: true as const
        })),
        invite: vi.fn<PartyApi['invite']>(async () => ({
            invite: invite({ id: 'inv_sent' })
        })),
        acceptInvite: vi.fn<PartyApi['acceptInvite']>(async () => ({
            room: room(),
            member_token: 'm_join'
        })),
        declineInvite: vi.fn<PartyApi['declineInvite']>(async () => ({
            ok: true as const
        })),
        postEvent: vi.fn<PartyApi['postEvent']>(async () => ({
            event: remoteEvent(99, 'chat', { text: '' }, ME)
        })),
        getEvents: vi.fn<PartyApi['getEvents']>(async () => ({
            events: [],
            room: room()
        })),
        setRoomState: vi.fn<PartyApi['setRoomState']>(async () => ({
            state_rev: 2
        }))
    };
}

type HarnessOptions = {
    license?: boolean;
    friends?: string[];
    rosterReady?: boolean;
    /** 一起看用真实的动态端口（从适配器注册表解析）。 */
    dynamicWatch?: boolean;
};

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

type RoomResult = { room: PartyRoom; member_token: string };
type PresenceResult = Awaited<ReturnType<PartyApi['registerPresence']>>;

const activeControllers: PartyController[] = [];

/**
 * 登记在线并创建一起听房间。
 * 创建返回后再 `flush` 一次：房间事件轮询的第一轮要走完，之后的轮询才由假时钟驱动。
 */
async function startAndEnter(h: {
    controller: PartyController;
}): Promise<void> {
    h.controller.init();
    h.controller.setEnabled(true);
    await flush();
    await h.controller.createRoom('listen');
    await flush();
}

function createHarness(options: HarnessOptions = {}) {
    const api = createFakeApi();
    const clock = createFakeClock();
    const toasts: PartyToastOptions[] = [];
    const navigations: string[] = [];
    const notifier: PartyNotifier = {
        toast: (options) => {
            toasts.push(options);
        },
        navigate: (path) => {
            navigations.push(path);
        }
    };
    const state = {
        identity: {
            userId: ME,
            displayName: '我',
            avatarUrl: 'https://img/me.png'
        } as PartyIdentity | null,
        license: options.license ?? true,
        friends: options.friends ?? [FRIEND],
        rosterReady: options.rosterReady ?? true
    };
    const listenPort = createRecordingPort('listen', {
        positionMs: 12_000,
        playing: true,
        track: track(1),
        index: 0,
        queue: [track(1), track(2)]
    });
    const watchPort = createRecordingPort('watch', {
        positionMs: 3_000,
        playing: false,
        bvid: 'BV1aaaaaaaaa',
        cid: 7,
        title: '视频',
        cover: '',
        durationMs: 60_000
    });
    const controller = createPartyController({
        api,
        store: usePartyStore,
        clock,
        notifier,
        translate: (key) => key,
        getIdentity: () => state.identity,
        hasLicense: () => state.license,
        getListenPort: () => listenPort.port,
        getWatchPort: () =>
            options.dynamicWatch ? createWatchPlayerPort() : watchPort.port,
        isFriend: (userId) => state.friends.includes(userId),
        isRosterReady: () => state.rosterReady
    });
    activeControllers.push(controller);
    return {
        api,
        clock,
        toasts,
        navigations,
        controller,
        state,
        listenPort,
        watchPort,
        titles: () => toasts.map((entry) => entry.title)
    };
}

beforeEach(() => {
    localStorage.clear();
    resetPartyStoreForTests();
});

afterEach(() => {
    // 上一个用例的控制器必须停掉：在途的响应回来时不能写进下一个用例的 store
    for (const controller of activeControllers.splice(0)) {
        controller.dispose();
    }
    registerWatchPlayerAdapter(null);
});

describe('backoffDelayMs', () => {
    it('1 秒起、每次翻倍、最长 60 秒；窗口隐藏时翻倍', () => {
        expect(backoffDelayMs(1, false)).toBe(1_000);
        expect(backoffDelayMs(2, false)).toBe(2_000);
        expect(backoffDelayMs(3, false)).toBe(4_000);
        expect(backoffDelayMs(7, false)).toBe(60_000);
        expect(backoffDelayMs(20, false)).toBe(60_000);
        expect(backoffDelayMs(1, true)).toBe(2_000);
        expect(backoffDelayMs(7, true)).toBe(120_000);
    });
});

describe('开关：登记、心跳、收件箱轮询', () => {
    it('默认关闭：不登记、不轮询', async () => {
        const h = createHarness();
        expect(usePartyStore.getState().enabled).toBe(false);
        h.controller.init();
        await h.clock.advance(60_000);
        expect(h.api.registerPresence).not.toHaveBeenCalled();
        expect(h.api.getInbox).not.toHaveBeenCalled();
        expect(usePartyStore.getState().presenceStatus).toBe('off');
    });

    it('开启：登记一次，按心跳重登记，收件箱长轮询开始；开关状态持久化', async () => {
        const h = createHarness();
        h.controller.setEnabled(true);
        await flush();

        expect(localStorage.getItem('vrcx-0:party:discoverable')).toBe('1');
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
        expect(h.api.registerPresence.mock.calls[0]).toEqual([
            {
                user_id: ME,
                display_name: '我',
                avatar_url: 'https://img/me.png',
                consent: true
            },
            null
        ]);
        expect(usePartyStore.getState().presenceStatus).toBe('online');
        expect(h.api.getInbox).toHaveBeenCalledTimes(1);
        expect(h.api.getInbox.mock.calls[0]).toEqual([
            { waitSeconds: 12 },
            'p_token'
        ]);

        await h.clock.advance(300);
        expect(h.api.getInbox).toHaveBeenCalledTimes(2);

        await h.clock.advance(30_000);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        // 登记始终用原始云端凭证（服务端每次登记都会换发新的 p_ 凭证）
        expect(h.api.registerPresence.mock.calls[1][1]).toBeNull();
    });

    it('关闭：下线并停止全部轮询，没有残留定时器', async () => {
        const h = createHarness();
        h.controller.setEnabled(true);
        await flush();
        const registers = h.api.registerPresence.mock.calls.length;
        const inboxes = h.api.getInbox.mock.calls.length;

        h.controller.setEnabled(false);
        await flush();

        expect(usePartyStore.getState().enabled).toBe(false);
        expect(localStorage.getItem('vrcx-0:party:discoverable')).toBeNull();
        expect(h.api.presenceOffline).toHaveBeenCalledTimes(1);
        expect(h.api.presenceOffline).toHaveBeenCalledWith('p_token');
        expect(usePartyStore.getState().presenceStatus).toBe('off');

        await h.clock.advance(120_000);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(registers);
        expect(h.api.getInbox).toHaveBeenCalledTimes(inboxes);
        expect(h.clock.pending()).toBe(0);
    });

    it('关闭时在途的长轮询结果回来后直接丢弃', async () => {
        const h = createHarness();
        let resolveInbox: ((value: { invites: PartyInvite[] }) => void) | null =
            null;
        const pending = new Promise<{ invites: PartyInvite[] }>((resolve) => {
            resolveInbox = resolve;
        });
        h.api.getInbox.mockImplementationOnce(() => pending);
        h.controller.setEnabled(true);
        await flush();
        expect(resolveInbox).not.toBeNull();

        h.controller.setEnabled(false);
        await flush();
        (
            resolveInbox as ((value: { invites: PartyInvite[] }) => void) | null
        )?.({
            invites: [invite()]
        });
        await flush();
        await h.clock.advance(10_000);

        expect(h.titles()).not.toContain('view.party.invite_toast_listen');
        expect(h.api.getInbox).toHaveBeenCalledTimes(1);
    });

    it('没配卡密：不登记；配置之后补登记', async () => {
        const h = createHarness({ license: false });
        h.controller.setEnabled(true);
        await h.clock.advance(5_000);
        expect(h.api.registerPresence).not.toHaveBeenCalled();

        h.state.license = true;
        h.controller.refreshConfig();
        await flush();
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
    });

    it('没登录 VRChat 账号：不登记', async () => {
        const h = createHarness();
        h.state.identity = null;
        h.controller.setEnabled(true);
        await h.clock.advance(5_000);
        expect(h.api.registerPresence).not.toHaveBeenCalled();
    });

    it('p_ 凭证失效（401）：用原始凭证重新登记一次，再重试成功', async () => {
        const h = createHarness();
        h.api.registerPresence
            .mockResolvedValueOnce({
                party_token: 'p_old',
                expires_in: 1800,
                heartbeat_seconds: 30
            })
            .mockResolvedValue({
                party_token: 'p_new',
                expires_in: 1800,
                heartbeat_seconds: 30
            });
        h.api.getInbox
            .mockRejectedValueOnce(
                new PartyApiError(401, 'unauthorized', 'token expired')
            )
            .mockResolvedValue({ invites: [invite()] });
        h.controller.setEnabled(true);
        await flush();

        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        expect(h.api.registerPresence.mock.calls[1][1]).toBeNull();
        expect(h.api.getInbox).toHaveBeenCalledTimes(2);
        expect(h.api.getInbox.mock.calls[0][1]).toBe('p_old');
        expect(h.api.getInbox.mock.calls[1][1]).toBe('p_new');
        expect(h.titles()).not.toContain('view.party.cloud_retry');
        // 重试成功后邀请照常提示
        expect(h.titles()).toContain('view.party.invite_toast_listen');
    });

    it('重新登记后重试仍然 401：提示「连接云端失败，正在重试」并退避', async () => {
        const h = createHarness();
        h.api.getInbox.mockRejectedValue(
            new PartyApiError(401, 'unauthorized', 'still invalid')
        );
        h.controller.setEnabled(true);
        await flush();

        // 第一次 401 → 重新登记 → 重试一次 → 仍然 401
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        expect(h.api.getInbox).toHaveBeenCalledTimes(2);
        expect(h.titles()).toContain('view.party.cloud_retry');

        // 退避 1 秒后下一轮（每轮最多重试一次，不会无限重新登记）
        await h.clock.advance(1_000);
        expect(h.api.getInbox).toHaveBeenCalledTimes(4);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(3);
        expect(
            h.titles().filter((title) => title === 'view.party.cloud_retry')
        ).toHaveLength(1);
    });

    it('重新登记本身失败：提示并退避', async () => {
        const h = createHarness();
        h.api.registerPresence
            .mockResolvedValueOnce({
                party_token: 'p_old',
                expires_in: 1800,
                heartbeat_seconds: 30
            })
            .mockRejectedValue(new PartyApiError(0, 'network', 'offline'));
        h.api.getInbox.mockRejectedValueOnce(
            new PartyApiError(401, 'unauthorized', 'token expired')
        );
        h.controller.setEnabled(true);
        await flush();

        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        expect(h.api.getInbox).toHaveBeenCalledTimes(1);
        expect(h.titles()).toContain('view.party.cloud_retry');
    });

    it('凭证到期前主动重新登记（30 分钟有效期 → 25 分钟时续）', async () => {
        const h = createHarness();
        // 收件箱一直挂着（真实的长轮询），只看登记
        h.api.getInbox.mockImplementation(() => new Promise(() => undefined));
        h.api.registerPresence.mockResolvedValue({
            party_token: 'p_token',
            expires_in: 1800,
            heartbeat_seconds: 3600
        });
        h.controller.setEnabled(true);
        await flush();
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);

        await h.clock.advance(25 * 60_000 - 1_000);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
        await h.clock.advance(1_000);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
    });

    it('renewalDelayMs：取心跳间隔与「到期前 5 分钟」里较早的一个', () => {
        expect(renewalDelayMs(60, 1800)).toBe(60_000);
        expect(renewalDelayMs(3600, 1800)).toBe(25 * 60_000);
        expect(renewalDelayMs(undefined, undefined)).toBe(60_000);
        expect(renewalDelayMs(5, 1800)).toBe(15_000);
    });

    it('登记 409（身份已绑定到另一个云端凭证）：提示并停止重试', async () => {
        const h = createHarness();
        h.api.registerPresence.mockRejectedValue(
            new PartyApiError(409, 'conflict', 'bound')
        );
        h.controller.setEnabled(true);
        await flush();

        expect(usePartyStore.getState().presenceStatus).toBe('conflict');
        expect(h.titles()).toContain('view.party.error_conflict');
        await h.clock.advance(120_000);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
    });

    it('登记 429：提示一次（节流）后指数退避 1 秒、2 秒…', async () => {
        const h = createHarness();
        h.api.registerPresence.mockRejectedValue(
            new PartyApiError(429, 'rateLimited', 'slow down')
        );
        h.controller.setEnabled(true);
        await flush();
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);

        await h.clock.advance(999);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
        await h.clock.advance(1);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        await h.clock.advance(1_999);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        await h.clock.advance(1);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(3);

        expect(
            h
                .titles()
                .filter((title) => title === 'view.party.error_rate_limited')
        ).toHaveLength(1);
        expect(usePartyStore.getState().presenceStatus).toBe('error');
    });

    it('收件箱失败：退避重连；窗口隐藏时间隔翻倍', async () => {
        const h = createHarness();
        h.api.getInbox.mockRejectedValue(
            new PartyApiError(0, 'network', 'offline')
        );
        h.controller.setEnabled(true);
        await flush();
        expect(h.api.getInbox).toHaveBeenCalledTimes(1);

        await h.clock.advance(1_000);
        expect(h.api.getInbox).toHaveBeenCalledTimes(2);
        await h.clock.advance(2_000);
        expect(h.api.getInbox).toHaveBeenCalledTimes(3);

        // 第 4 次失败后的退避在隐藏状态下翻倍：8 秒 → 16 秒
        h.clock.setHidden(true);
        await h.clock.advance(4_000);
        expect(h.api.getInbox).toHaveBeenCalledTimes(4);
        await h.clock.advance(8_000);
        expect(h.api.getInbox).toHaveBeenCalledTimes(4);
        await h.clock.advance(8_000);
        expect(h.api.getInbox).toHaveBeenCalledTimes(5);
    });
});

describe('账号切换', () => {
    it('下线、清空房间与邀请、用新身份重新登记', async () => {
        const h = createHarness();
        h.controller.init();
        h.api.getInbox.mockResolvedValue({ invites: [invite()] });
        h.controller.setEnabled(true);
        await flush();
        expect(h.titles()).toEqual(['view.party.invite_toast_listen']);

        await h.controller.createRoom('listen');
        expect(usePartyStore.getState().room).not.toBeNull();
        h.controller.sendChat('在吗');
        expect(usePartyStore.getState().chat).toHaveLength(1);

        h.state.identity = {
            userId: 'usr_other',
            displayName: '另一个我',
            avatarUrl: ''
        };
        h.controller.handleIdentityChange();
        await flush();
        await flush();

        expect(h.api.leaveRoom).toHaveBeenCalledWith('room1', 'm_token');
        expect(h.api.presenceOffline).toHaveBeenCalledWith('p_token');
        expect(usePartyStore.getState().room).toBeNull();
        expect(usePartyStore.getState().chat).toEqual([]);
        expect(usePartyStore.getState().onlineFriends).toEqual([]);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        expect(h.api.registerPresence.mock.calls[1][0]).toMatchObject({
            user_id: 'usr_other',
            display_name: '另一个我'
        });
        // 邀请记录清掉了：同一个邀请在新身份下可以再提示一次
        await h.clock.advance(300);
        expect(
            h
                .titles()
                .filter((title) => title === 'view.party.invite_toast_listen')
        ).toHaveLength(2);
    });

    it('同一个账号重复通知不会重复登记', async () => {
        const h = createHarness();
        h.controller.init();
        h.controller.setEnabled(true);
        await flush();
        h.controller.handleIdentityChange();
        h.controller.handleIdentityChange();
        await flush();
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
        expect(h.api.presenceOffline).not.toHaveBeenCalled();
    });

    it('登出：下线并停止，不重新登记', async () => {
        const h = createHarness();
        h.controller.init();
        h.controller.setEnabled(true);
        await flush();
        h.state.identity = null;
        h.controller.handleIdentityChange();
        await flush();

        expect(h.api.presenceOffline).toHaveBeenCalledTimes(1);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
        await h.clock.advance(60_000);
        expect(h.api.getInbox).toHaveBeenCalledTimes(1);
    });

    it('应用卸载（dispose）：停止全部轮询并下线', async () => {
        const h = createHarness();
        h.controller.setEnabled(true);
        await flush();
        h.controller.dispose();
        await flush();

        expect(h.api.presenceOffline).toHaveBeenCalledTimes(1);
        await h.clock.advance(60_000);
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);
        expect(h.clock.pending()).toBe(0);
    });
});

describe('在线好友', () => {
    it('把好友 id 交给云端批量查询并写回界面', async () => {
        const h = createHarness();
        h.api.lookupPresenceBatched.mockResolvedValue([
            { user_id: FRIEND, display_name: '好友', avatar_url: '' }
        ]);
        h.controller.setEnabled(true);
        await flush();

        await h.controller.refreshOnlineFriends([FRIEND, 'usr_x']);
        expect(h.api.lookupPresenceBatched).toHaveBeenCalledWith(
            [FRIEND, 'usr_x'],
            'p_token'
        );
        expect(usePartyStore.getState().onlineFriends).toEqual([
            { user_id: FRIEND, display_name: '好友', avatar_url: '' }
        ]);
        expect(usePartyStore.getState().onlineFriendsLoading).toBe(false);
    });

    it('没开开关时不查询，列表清空', async () => {
        const h = createHarness();
        await h.controller.refreshOnlineFriends([FRIEND]);
        expect(h.api.lookupPresenceBatched).not.toHaveBeenCalled();
        expect(usePartyStore.getState().onlineFriends).toEqual([]);
    });
});

describe('邀请', () => {
    it('好友的邀请提示一次；点「加入」进房间、对齐播放列表并跳转', async () => {
        const h = createHarness();
        h.api.getInbox.mockResolvedValue({ invites: [invite()] });
        h.api.acceptInvite.mockResolvedValue({
            room: room({
                state: {
                    queue: [track(9)],
                    index: 0,
                    positionMs: 0,
                    playing: true
                }
            }),
            member_token: 'm_join'
        });
        h.controller.setEnabled(true);
        await flush();

        expect(h.toasts).toHaveLength(1);
        expect(h.toasts[0]).toMatchObject({
            type: 'info',
            title: 'view.party.invite_toast_listen',
            sticky: true
        });
        expect(h.toasts[0].action?.label).toBe('view.party.join_action');

        // 后续轮询不重复提示
        await h.clock.advance(3_000);
        expect(h.toasts).toHaveLength(1);

        h.toasts[0].action?.onClick();
        await flush();

        expect(h.api.acceptInvite).toHaveBeenCalledWith('inv1', 'p_token');
        expect(usePartyStore.getState().room?.id).toBe('room1');
        expect(usePartyStore.getState().panelOpen).toBe(true);
        expect(h.navigations).toEqual(['/netease-music']);
        expect(h.titles()).toContain('view.party.joined_synced');
        expect(
            h.listenPort.applied.some((entry) => entry.startsWith('shared:'))
        ).toBe(true);
    });

    it('一起看的邀请跳到小B站页面', async () => {
        const h = createHarness();
        h.api.getInbox.mockResolvedValue({
            invites: [invite({ kind: 'watch', id: 'inv_watch' })]
        });
        h.api.acceptInvite.mockResolvedValue({
            room: room({ kind: 'watch' }),
            member_token: 'm_join'
        });
        h.controller.setEnabled(true);
        await flush();
        expect(h.toasts[0].title).toBe('view.party.invite_toast_watch');

        h.toasts[0].action?.onClick();
        await flush();
        expect(h.navigations).toEqual(['/mini-bili']);
    });

    it('非好友的邀请：不提示，直接拒绝', async () => {
        const h = createHarness({ friends: [] });
        h.api.getInbox.mockResolvedValue({ invites: [invite()] });
        h.controller.setEnabled(true);
        await flush();
        await h.clock.advance(1_000);

        expect(h.toasts).toEqual([]);
        expect(h.api.declineInvite).toHaveBeenCalledTimes(1);
        expect(h.api.declineInvite).toHaveBeenCalledWith('inv1', 'p_token');
    });

    it('好友名册还没载入：既不提示也不拒绝，载入后再处理', async () => {
        const h = createHarness({ rosterReady: false });
        h.api.getInbox.mockResolvedValue({ invites: [invite()] });
        h.controller.setEnabled(true);
        await h.clock.advance(1_000);
        expect(h.toasts).toEqual([]);
        expect(h.api.declineInvite).not.toHaveBeenCalled();

        h.state.rosterReady = true;
        await h.clock.advance(300);
        expect(h.titles()).toEqual(['view.party.invite_toast_listen']);
    });

    it('过期的邀请不提示', async () => {
        const h = createHarness();
        h.api.getInbox.mockResolvedValue({
            invites: [invite({ expires_at: '2020-01-01T00:00:00Z' })]
        });
        h.controller.setEnabled(true);
        await h.clock.advance(1_000);
        expect(h.toasts).toEqual([]);
    });

    it('已经在房间里：不提示（离开房间后还能看到）', async () => {
        const h = createHarness();
        h.api.getInbox.mockResolvedValue({ invites: [invite()] });
        h.controller.setEnabled(true);
        await flush();
        await h.controller.createRoom('listen');
        await h.clock.advance(2_000);
        expect(
            h
                .titles()
                .filter((title) => title === 'view.party.invite_toast_listen')
        ).toHaveLength(1);
    });

    it('邀请已失效（410）：提示并退出房间', async () => {
        const h = createHarness();
        h.api.getInbox.mockResolvedValue({ invites: [invite()] });
        h.api.acceptInvite.mockRejectedValue(
            new PartyApiError(410, 'gone', 'expired')
        );
        h.controller.setEnabled(true);
        await flush();
        h.toasts[0].action?.onClick();
        await flush();

        expect(h.titles()).toContain('view.party.invite_expired');
        expect(usePartyStore.getState().room).toBeNull();
    });

    it('邀请好友：404 / 429 分别提示', async () => {
        const h = createHarness();
        h.controller.setEnabled(true);
        await flush();
        await h.controller.createRoom('listen');

        await h.controller.invite(FRIEND);
        expect(h.api.invite).toHaveBeenCalledWith('room1', FRIEND, 'm_token');
        expect(h.titles()).toContain('view.party.invite_sent');

        h.api.invite.mockRejectedValueOnce(
            new PartyApiError(404, 'notFound', 'offline')
        );
        await h.controller.invite(FRIEND);
        expect(h.titles()).toContain('view.party.invite_failed_offline');

        h.api.invite.mockRejectedValueOnce(
            new PartyApiError(429, 'rateLimited', 'slow down')
        );
        await h.controller.invite(FRIEND);
        expect(h.titles()).toContain('view.party.invite_failed_rate_limited');
        expect(usePartyStore.getState().invitingUserId).toBeNull();
    });
});

describe('房间', () => {
    async function enterRoom(h: ReturnType<typeof createHarness>) {
        h.controller.setEnabled(true);
        await flush();
        await h.controller.createRoom('listen');
        await flush();
    }

    it('创建：带上本机播放状态，进入房间并开始事件长轮询', async () => {
        const h = createHarness();
        await enterRoom(h);

        expect(h.api.createRoom).toHaveBeenCalledWith(
            {
                kind: 'listen',
                title: 'view.party.default_room_title_listen',
                state: {
                    queue: [track(1), track(2)],
                    index: 0,
                    positionMs: 12_000,
                    playing: true
                }
            },
            'p_token'
        );
        expect(usePartyStore.getState().room?.id).toBe('room1');
        expect(usePartyStore.getState().panelOpen).toBe(true);
        expect(usePartyStore.getState().syncStatus).toBe('synced');
        expect(h.api.getEvents).toHaveBeenCalledWith(
            'room1',
            { since: 5, waitSeconds: 12 },
            'm_token'
        );
    });

    it('没有适配器 / 没开视频时不能创建一起看房间', async () => {
        const h = createHarness();
        h.controller.setEnabled(true);
        await flush();
        h.watchPort.port.getSnapshot = () => null;
        await h.controller.createRoom('watch');

        expect(h.api.createRoom).not.toHaveBeenCalled();
        expect(h.titles()).toContain('view.party.watch_adapter_missing');
    });

    it('事件：聊天与表情落库，事件序号前进；自己发的消息本地回显', async () => {
        const h = createHarness();
        await enterRoom(h);

        h.api.getEvents.mockResolvedValue({
            events: [
                remoteEvent(6, 'chat', { text: '嗨' }),
                remoteEvent(7, 'reaction', { kind: 'heart' })
            ],
            room: room({
                members: [
                    ...room().members,
                    {
                        user_id: FRIEND,
                        display_name: '好友',
                        avatar_url: '',
                        joined_at: ''
                    }
                ]
            })
        });
        await h.clock.advance(1_000);

        expect(
            usePartyStore
                .getState()
                .chat.map((entry) => [entry.kind, entry.text, entry.reaction])
        ).toEqual([
            ['text', '嗨', null],
            ['reaction', '', 'heart']
        ]);
        // 下一次拉取从已处理的事件序号之后开始
        await h.clock.advance(300);
        expect(h.api.getEvents.mock.calls.at(-1)?.[1].since).toBe(7);

        h.controller.sendChat('  大家好  ');
        expect(h.api.postEvent).toHaveBeenCalledWith(
            'room1',
            { type: 'chat', payload: { text: '大家好' }, client_seq: 1 },
            'm_token'
        );
        expect(usePartyStore.getState().chat.at(-1)).toMatchObject({
            self: true,
            text: '大家好',
            displayName: '我'
        });

        h.controller.sendReaction('thumb');
        expect(h.api.postEvent).toHaveBeenLastCalledWith(
            'room1',
            { type: 'reaction', payload: { kind: 'thumb' }, client_seq: 2 },
            'm_token'
        );
    });

    it('共享状态以长轮询返回的 room.state 为准（state 事件只带版本号）', async () => {
        const h = createHarness();
        h.api.createRoom.mockResolvedValue({
            room: room({ host_user_id: FRIEND, state_rev: 1 }),
            member_token: 'm_token'
        });
        h.api.getEvents.mockResolvedValue({
            events: [remoteEvent(6, 'state', { state_rev: 2 })],
            room: room({
                host_user_id: FRIEND,
                state_rev: 2,
                state: {
                    queue: [track(9)],
                    index: 0,
                    positionMs: 1_000,
                    playing: true
                }
            })
        });
        await enterRoom(h);

        expect(usePartyStore.getState().room?.state_rev).toBe(2);
        expect(h.listenPort.applied).toEqual([
            `shared:${JSON.stringify({
                queue: [track(9)],
                index: 0,
                positionMs: 1_000,
                playing: true
            })}`
        ]);
    });

    it('房主：把我的播放列表同步到房间', async () => {
        const h = createHarness();
        await enterRoom(h);
        h.controller.pushQueueToRoom();
        await flush();

        expect(h.api.setRoomState).toHaveBeenCalledWith(
            'room1',
            {
                queue: [track(1), track(2)],
                index: 0,
                positionMs: 12_000,
                playing: true
            },
            'm_token'
        );
        expect(h.titles()).toContain('view.party.sync_queue_done');
        await flush();
        expect(usePartyStore.getState().room?.state_rev).toBe(2);
    });

    it('事件长轮询失败：同步状态显示「连接中断，正在重试」并退避', async () => {
        const h = createHarness();
        await enterRoom(h);
        h.api.getEvents.mockRejectedValue(
            new PartyApiError(0, 'network', 'offline')
        );
        await h.clock.advance(1_000);

        expect(usePartyStore.getState().syncStatus).toBe('reconnecting');
        const calls = h.api.getEvents.mock.calls.length;
        await h.clock.advance(999);
        expect(h.api.getEvents).toHaveBeenCalledTimes(calls);
        await h.clock.advance(1);
        expect(h.api.getEvents).toHaveBeenCalledTimes(calls + 1);
        expect(usePartyStore.getState().room).not.toBeNull();

        h.api.getEvents.mockResolvedValue({ events: [], room: room() });
        await h.clock.advance(2_000);
        expect(usePartyStore.getState().syncStatus).toBe('synced');
    });

    it('房间失效（410）：退出房间并提示，之后不再拉事件', async () => {
        const h = createHarness();
        await enterRoom(h);
        h.api.getEvents.mockRejectedValue(
            new PartyApiError(410, 'gone', 'room closed')
        );
        await h.clock.advance(1_000);

        expect(usePartyStore.getState().room).toBeNull();
        expect(h.titles()).toContain('view.party.room_gone');
        const calls = h.api.getEvents.mock.calls.length;
        await h.clock.advance(60_000);
        expect(h.api.getEvents).toHaveBeenCalledTimes(calls);

        h.controller.setEnabled(false);
        await flush();
        expect(h.clock.pending()).toBe(0);
    });

    it('不再是成员（403）：退出房间并提示', async () => {
        const h = createHarness();
        await enterRoom(h);
        h.api.getEvents.mockRejectedValue(
            new PartyApiError(403, 'forbidden', 'not a member')
        );
        await h.clock.advance(1_000);

        expect(usePartyStore.getState().room).toBeNull();
        expect(h.titles()).toContain('view.party.room_lost');
    });

    it('成员凭证失效（401）：重新登记后用新的 party_token 继续拉事件，不退房', async () => {
        const h = createHarness();
        await enterRoom(h);
        h.api.registerPresence.mockResolvedValue({
            party_token: 'p_new',
            expires_in: 1800,
            heartbeat_seconds: 30
        });
        h.api.getEvents
            .mockRejectedValueOnce(
                new PartyApiError(401, 'unauthorized', 'member token invalid')
            )
            .mockResolvedValue({
                events: [remoteEvent(6, 'chat', { text: '回来了' })],
                room: room()
            });
        await h.clock.advance(1_000);

        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
        expect(h.api.registerPresence.mock.calls[1][1]).toBeNull();
        expect(h.api.getEvents.mock.calls[1][2]).toBe('m_token');
        expect(h.api.getEvents.mock.calls[2][2]).toBe('p_new');
        expect(usePartyStore.getState().room).not.toBeNull();
        expect(
            usePartyStore.getState().chat.map((entry) => entry.text)
        ).toEqual(['回来了']);

        // 之后的房间请求一直用新的 party_token
        await h.clock.advance(1_000);
        expect(h.api.getEvents.mock.calls.at(-1)?.[2]).toBe('p_new');
    });

    it('成员凭证 401 且重试仍失败：提示并退避重连，不退出房间', async () => {
        const h = createHarness();
        await enterRoom(h);
        h.api.getEvents.mockRejectedValue(
            new PartyApiError(401, 'unauthorized', 'still invalid')
        );
        await h.clock.advance(1_000);

        expect(usePartyStore.getState().room).not.toBeNull();
        expect(usePartyStore.getState().syncStatus).toBe('reconnecting');
        expect(h.titles()).toContain('view.party.cloud_retry');
    });

    it('事件过大（413）时提示', async () => {
        const h = createHarness();
        await enterRoom(h);
        h.api.postEvent.mockRejectedValue(
            new PartyApiError(413, 'payloadTooLarge', 'too large')
        );
        h.controller.sendChat('很大的消息');
        await flush();
        expect(h.titles()).toContain('view.party.error_too_large');
    });

    it('离开房间：调离开接口、清空界面、停止事件轮询', async () => {
        const h = createHarness();
        await enterRoom(h);
        await h.controller.leaveRoom();

        expect(h.api.leaveRoom).toHaveBeenCalledWith('room1', 'm_token');
        expect(usePartyStore.getState().room).toBeNull();
        expect(usePartyStore.getState().chat).toEqual([]);
        expect(h.titles()).toContain('view.party.left_room');
        expect(h.listenPort.listenerCount()).toBe(0);

        const calls = h.api.getEvents.mock.calls.length;
        await h.clock.advance(60_000);
        expect(h.api.getEvents).toHaveBeenCalledTimes(calls);
    });

    it('关闭开关时先退房间再下线', async () => {
        const h = createHarness();
        await enterRoom(h);
        h.controller.setEnabled(false);
        await flush();
        await flush();

        expect(h.api.leaveRoom).toHaveBeenCalledWith('room1', 'm_token');
        expect(h.api.presenceOffline).toHaveBeenCalledWith('p_token');
        expect(usePartyStore.getState().room).toBeNull();
    });
});

describe('异步屏障：过期的响应一律丢弃', () => {
    it('创建房间的响应在关闭开关之后到达：不进房间，用返回的成员凭证补退房', async () => {
        const h = createHarness();
        h.controller.init();
        const pending = deferred<RoomResult>();
        h.api.createRoom.mockImplementationOnce(() => pending.promise);
        h.controller.setEnabled(true);
        await flush();

        const creating = h.controller.createRoom('listen');
        await flush();
        // 响应还没回来就关掉开关
        h.controller.setEnabled(false);
        await flush();
        pending.resolve({
            room: room({ id: 'room_late' }),
            member_token: 'm_late'
        });
        await creating;
        await flush();
        await flush();

        expect(usePartyStore.getState().room).toBeNull();
        expect(h.api.leaveRoom).toHaveBeenCalledWith('room_late', 'm_late');
        expect(h.api.presenceOffline).toHaveBeenCalledTimes(1);
        expect(h.api.getEvents).not.toHaveBeenCalled();
    });

    it('接受邀请的响应在切换账号之后到达：不进房间，补退房，新身份照常登记', async () => {
        const h = createHarness();
        h.controller.init();
        h.api.getInbox.mockResolvedValue({ invites: [invite()] });
        h.controller.setEnabled(true);
        await flush();

        const pending = deferred<RoomResult>();
        h.api.acceptInvite.mockImplementationOnce(() => pending.promise);
        h.toasts[0].action?.onClick();
        await flush();

        h.state.identity = {
            userId: 'usr_other',
            displayName: '另一个我',
            avatarUrl: ''
        };
        h.controller.handleIdentityChange();
        await flush();
        pending.resolve({
            room: room({ id: 'room_late' }),
            member_token: 'm_late'
        });
        await flush();
        await flush();

        expect(usePartyStore.getState().room).toBeNull();
        expect(h.api.leaveRoom).toHaveBeenCalledWith('room_late', 'm_late');
        expect(h.navigations).toEqual([]);
        expect(h.api.registerPresence.mock.calls.at(-1)?.[0].user_id).toBe(
            'usr_other'
        );
    });

    it('同时接受两个邀请：先到的进房间，后到的不覆盖并补退房', async () => {
        const h = createHarness();
        h.controller.init();
        h.api.getInbox.mockResolvedValue({
            invites: [
                invite({ id: 'invA', room_id: 'roomA' }),
                invite({ id: 'invB', room_id: 'roomB' })
            ]
        });
        h.controller.setEnabled(true);
        await flush();
        const joinActions = h.toasts
            .filter((entry) => entry.action)
            .map((entry) => entry.action?.onClick);
        expect(joinActions).toHaveLength(2);

        const pendingA = deferred<RoomResult>();
        const pendingB = deferred<RoomResult>();
        h.api.acceptInvite
            .mockImplementationOnce(() => pendingA.promise)
            .mockImplementationOnce(() => pendingB.promise);
        joinActions[0]?.();
        joinActions[1]?.();
        await flush();

        pendingA.resolve({ room: room({ id: 'roomA' }), member_token: 'mA' });
        await flush();
        await flush();
        expect(usePartyStore.getState().room?.id).toBe('roomA');

        pendingB.resolve({ room: room({ id: 'roomB' }), member_token: 'mB' });
        await flush();
        await flush();
        expect(usePartyStore.getState().room?.id).toBe('roomA');
        expect(h.api.leaveRoom).toHaveBeenCalledWith('roomB', 'mB');
    });

    it('房间请求 401 之后的重新登记：开关已关就不登记、不重试', async () => {
        const h = createHarness();
        await startAndEnter(h);
        const registers = h.api.registerPresence.mock.calls.length;

        const pending = deferred<PresenceResult>();
        h.api.registerPresence.mockImplementationOnce(() => pending.promise);
        h.api.getEvents.mockRejectedValueOnce(
            new PartyApiError(401, 'unauthorized', 'member token invalid')
        );
        await h.clock.advance(1_000);
        expect(h.api.registerPresence.mock.calls.length).toBe(registers + 1);

        // 重新登记还没回来就关掉开关
        h.controller.setEnabled(false);
        await flush();
        pending.resolve({
            party_token: 'p_stale',
            expires_in: 1800,
            heartbeat_seconds: 30
        });
        await flush();
        await flush();

        // 没有拿过期凭证继续拉事件
        expect(h.api.getEvents).toHaveBeenCalledTimes(2);
        expect(usePartyStore.getState().room).toBeNull();
    });

    it('退房 / 下线用的凭证在清空之前捕获（会话已改用 party_token）', async () => {
        const h = createHarness();
        await startAndEnter(h);
        h.api.registerPresence.mockResolvedValue({
            party_token: 'p_new',
            expires_in: 1800,
            heartbeat_seconds: 30
        });
        h.api.getEvents
            .mockRejectedValueOnce(
                new PartyApiError(401, 'unauthorized', 'member token invalid')
            )
            .mockResolvedValue({ events: [], room: room() });
        await h.clock.advance(1_000);
        expect(h.api.getEvents.mock.calls.at(-1)?.[2]).toBe('p_new');

        h.controller.setEnabled(false);
        await flush();
        await flush();
        expect(h.api.leaveRoom).toHaveBeenCalledWith('room1', 'p_new');
        expect(h.api.presenceOffline).toHaveBeenCalledWith('p_new');
    });

    it('旧房间的异步错误不会操作新房间', async () => {
        const h = createHarness();
        await startAndEnter(h);

        const pending = deferred<{ event: PartyEvent }>();
        h.api.postEvent.mockImplementationOnce(() => pending.promise);
        h.controller.sendChat('旧房间的消息');
        await flush();

        await h.controller.leaveRoom();
        await flush();
        h.api.createRoom.mockResolvedValue({
            room: room({ id: 'room2' }),
            member_token: 'm2'
        });
        await h.controller.createRoom('listen');
        await flush();
        expect(usePartyStore.getState().room?.id).toBe('room2');

        pending.reject(new PartyApiError(410, 'gone', 'old room gone'));
        await flush();
        await flush();
        expect(usePartyStore.getState().room?.id).toBe('room2');
        expect(h.titles()).not.toContain('view.party.room_gone');
    });
});

describe('登记 single-flight 与收件箱循环标记', () => {
    it('快速关开：新代际不复用旧代际在途的登记', async () => {
        const h = createHarness();
        const first = deferred<PresenceResult>();
        h.api.registerPresence
            .mockImplementationOnce(() => first.promise)
            .mockResolvedValue({
                party_token: 'p_second',
                expires_in: 1800,
                heartbeat_seconds: 30
            });
        h.controller.setEnabled(true);
        await flush();
        expect(h.api.registerPresence).toHaveBeenCalledTimes(1);

        h.controller.setEnabled(false);
        h.controller.setEnabled(true);
        await flush();
        // 新代际另起一次登记，没有等旧的那次
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);

        // 旧代际的登记回来：凭证不生效
        first.resolve({
            party_token: 'p_stale',
            expires_in: 1800,
            heartbeat_seconds: 30
        });
        await flush();
        expect(h.api.getInbox.mock.calls[0][1]).toBe('p_second');
    });

    it('旧收件箱循环退出时不会抹掉新循环的运行标记（不会出现两个循环）', async () => {
        const h = createHarness();
        h.controller.init();
        const hanging = deferred<{ invites: PartyInvite[] }>();
        h.api.getInbox.mockImplementationOnce(() => hanging.promise);
        h.controller.setEnabled(true);
        await flush();
        expect(h.api.getInbox).toHaveBeenCalledTimes(1);

        h.controller.setEnabled(false);
        h.controller.setEnabled(true);
        await flush();
        const afterRestart = h.api.getInbox.mock.calls.length;
        expect(afterRestart).toBe(2);

        // 旧循环的长轮询回来了：它退出时不能把新循环的标记清掉
        hanging.resolve({ invites: [] });
        await flush();
        await h.clock.advance(300);
        expect(h.api.getInbox.mock.calls.length).toBe(afterRestart + 1);

        // 到下一次心跳也不会另起一个循环：每个间隔仍然只有一次请求
        await h.clock.advance(30_000);
        const before = h.api.getInbox.mock.calls.length;
        await h.clock.advance(300);
        expect(h.api.getInbox.mock.calls.length).toBe(before + 1);
    });
});

describe('401 之后凭证已经被别的请求换新', () => {
    it('收件箱：直接用当前凭证重试，不再重新登记', async () => {
        const h = createHarness();
        h.controller.init();
        h.api.registerPresence
            .mockResolvedValueOnce({
                party_token: 'p_1',
                expires_in: 1800,
                heartbeat_seconds: 30
            })
            .mockResolvedValue({
                party_token: 'p_2',
                expires_in: 1800,
                heartbeat_seconds: 30
            });
        // 第一次收件箱请求一直挂着
        const pending = deferred<{ invites: PartyInvite[] }>();
        h.api.getInbox.mockImplementationOnce(() => pending.promise);
        h.controller.setEnabled(true);
        await flush();
        expect(h.api.getInbox).toHaveBeenCalledTimes(1);
        expect(h.api.getInbox.mock.calls[0][1]).toBe('p_1');

        // 请求在途期间心跳换发了新凭证；请求回来时 401
        await h.clock.advance(30_000);
        pending.reject(new PartyApiError(401, 'unauthorized', 'old token'));
        await flush();
        await flush();

        expect(h.api.getInbox).toHaveBeenCalledTimes(2);
        expect(h.api.getInbox.mock.calls[1][1]).toBe('p_2');
        // 初始登记 + 心跳各一次；401 之后没有再登记
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
    });

    it('房间：成员凭证已被换新时直接用当前凭证重试', async () => {
        const h = createHarness();
        await startAndEnter(h);
        h.api.registerPresence.mockResolvedValue({
            party_token: 'p_new',
            expires_in: 1800,
            heartbeat_seconds: 30
        });
        h.api.getEvents
            .mockRejectedValueOnce(
                new PartyApiError(401, 'unauthorized', 'member token invalid')
            )
            .mockResolvedValue({ events: [], room: room() });

        // 发消息的请求在途；期间事件轮询 401 → 重新登记 → 会话改用 party_token
        const pending = deferred<{ event: PartyEvent }>();
        h.api.postEvent.mockImplementationOnce(() => pending.promise);
        h.controller.sendChat('你好');
        await flush();
        await h.clock.advance(1_000);
        expect(h.api.getEvents.mock.calls.at(-1)?.[2]).toBe('p_new');

        pending.reject(
            new PartyApiError(401, 'unauthorized', 'member token invalid')
        );
        await flush();
        await flush();

        expect(h.api.postEvent).toHaveBeenCalledTimes(2);
        expect(h.api.postEvent.mock.calls[0][2]).toBe('m_token');
        expect(h.api.postEvent.mock.calls[1][2]).toBe('p_new');
        expect(usePartyStore.getState().chat.at(-1)?.status).toBe('sent');
        // 初始登记 + 事件轮询触发的那一次
        expect(h.api.registerPresence).toHaveBeenCalledTimes(2);
    });
});

describe('事件按 seq 排序、去重、过滤', () => {
    it('orderRoomEvents：升序、去重、只留严格大于 since 的、seq 不认识的不执行', () => {
        const raw = [
            remoteEvent(9, 'chat', { text: 'c' }),
            remoteEvent(7, 'chat', { text: 'a' }),
            {
                seq: 'x',
                from_user_id: FRIEND,
                type: 'chat',
                payload: { text: 'bad' },
                at: ''
            } as unknown as PartyEvent,
            remoteEvent(8, 'chat', { text: 'b' }),
            remoteEvent(7, 'chat', { text: 'dup' }),
            remoteEvent(5, 'chat', { text: 'old' }),
            null
        ];
        const ordered = orderRoomEvents(raw, 5);
        expect(ordered.map((entry) => entry.seq)).toEqual([7, 8, 9]);
        expect(
            ordered.map((entry) => (entry.payload as { text: string }).text)
        ).toEqual(['a', 'b', 'c']);
        expect(orderRoomEvents('nope', 0)).toEqual([]);
    });

    it('房间轮询：乱序 / 重复 / 过期的聊天事件按 seq 各执行一次', async () => {
        const h = createHarness();
        await startAndEnter(h);

        h.api.getEvents.mockResolvedValue({
            events: [
                remoteEvent(9, 'chat', { text: 'c' }),
                remoteEvent(7, 'chat', { text: 'a' }),
                {
                    seq: 'x',
                    from_user_id: FRIEND,
                    type: 'chat',
                    payload: { text: 'bad' },
                    at: ''
                } as unknown as PartyEvent,
                remoteEvent(8, 'chat', { text: 'b' }),
                remoteEvent(7, 'chat', { text: 'dup' }),
                remoteEvent(4, 'chat', { text: 'old' })
            ],
            room: room()
        });
        await h.clock.advance(1_000);
        expect(
            usePartyStore.getState().chat.map((entry) => entry.text)
        ).toEqual(['a', 'b', 'c']);

        await h.clock.advance(300);
        expect(h.api.getEvents.mock.calls.at(-1)?.[1].since).toBe(9);
    });
});

describe('新成员加入 / 查询失败 / 发送失败', () => {
    it('成员数增加时房主立刻推送一次当前状态', async () => {
        const h = createHarness();
        await startAndEnter(h);
        const pushes = h.api.setRoomState.mock.calls.length;

        h.api.getEvents.mockResolvedValue({
            events: [],
            room: room({
                members: [
                    ...room().members,
                    {
                        user_id: FRIEND,
                        display_name: '好友',
                        avatar_url: '',
                        joined_at: ''
                    }
                ]
            })
        });
        await h.clock.advance(1_000);
        expect(h.api.setRoomState.mock.calls.length).toBe(pushes + 1);
    });

    it('在线好友查询失败：单独的錯誤状态，重试后恢复', async () => {
        const h = createHarness();
        h.controller.setEnabled(true);
        await flush();
        h.api.lookupPresenceBatched.mockRejectedValueOnce(
            new PartyApiError(0, 'network', 'offline')
        );
        await h.controller.refreshOnlineFriends([FRIEND]);
        expect(usePartyStore.getState().onlineFriendsError).toBe(true);
        expect(usePartyStore.getState().onlineFriendsLoading).toBe(false);

        h.api.lookupPresenceBatched.mockResolvedValue([
            { user_id: FRIEND, display_name: '好友', avatar_url: '' }
        ]);
        await h.controller.refreshOnlineFriends([FRIEND]);
        expect(usePartyStore.getState().onlineFriendsError).toBe(false);
        expect(usePartyStore.getState().onlineFriends).toHaveLength(1);
    });

    it('聊天发送失败：标成未送达，重试后变成已送达', async () => {
        const h = createHarness();
        await startAndEnter(h);

        h.api.postEvent.mockRejectedValueOnce(
            new PartyApiError(0, 'network', 'offline')
        );
        h.controller.sendChat('你好');
        await flush();
        await flush();
        const entry = usePartyStore.getState().chat.at(-1);
        expect(entry?.status).toBe('failed');

        h.api.postEvent.mockResolvedValue({
            event: remoteEvent(1, 'chat', { text: '你好' }, ME)
        });
        h.controller.retryChat(entry?.id ?? '');
        await flush();
        await flush();
        expect(usePartyStore.getState().chat.at(-1)?.status).toBe('sent');
        expect(h.api.postEvent).toHaveBeenCalledTimes(2);
    });
});

describe('一起看：适配器后注册', () => {
    it('没有适配器时接受邀请 → 之后适配器注册 → 共享状态被应用', async () => {
        const h = createHarness({ dynamicWatch: true });
        h.controller.init();
        h.api.getInbox.mockResolvedValue({
            invites: [invite({ kind: 'watch' })]
        });
        const shared = {
            bvid: 'BV2bbbbbbbbb',
            cid: 22,
            title: '房间视频',
            cover: '',
            durationMs: 30_000,
            positionMs: 1_000,
            playing: true
        };
        const watchRoom = room({ kind: 'watch', state: shared });
        h.api.acceptInvite.mockResolvedValue({
            room: watchRoom,
            member_token: 'm_join'
        });
        h.api.getEvents.mockResolvedValue({ events: [], room: watchRoom });
        h.controller.setEnabled(true);
        await flush();
        h.toasts[0].action?.onClick();
        await flush();
        await flush();
        expect(usePartyStore.getState().room?.kind).toBe('watch');

        // 之后小B站打开了视频：适配器注册，房间的共享状态立刻应用到它
        let state: WatchState | null = null;
        const applied: WatchState[] = [];
        registerWatchPlayerAdapter({
            getState: () => state,
            applyState(next) {
                applied.push(next);
                state = next;
            },
            subscribe: () => () => undefined
        });
        await flush();
        expect(applied.at(-1)).toMatchObject(shared);
        registerWatchPlayerAdapter(null);
        h.controller.setEnabled(false);
        await flush();
    });
});
