// 群组频道「一起听 / 放映厅」（约定 §7）测试：活动事件 → store 与引擎、进入 / 退出活动、
// 控制事件的串行发送与错误传播、进度上报循环、放映厅播放器登记表与临时频道互不干扰。
//
// 用假的接口层、假的 VRChat 命令、假时钟与假播放器；同步引擎是真实的那一套
// （`createGroupStageEngines`），只有端口换成了假的。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';

import type {
    CinemaApplyState,
    CinemaPlayerHandle,
    CinemaPlayerState,
    StageSnapshot,
    StageState,
    WatchItem
} from '../channel/channelProtocol';
import { useChannelStore } from '../channel/channelStore';
import {
    getCinemaPlayer,
    registerCinemaPlayer
} from '../channel/cinemaPlayerRegistry';
import type { ListenPlayerLike } from '../channel/stageSyncPorts';
import { GroupChannelApiError, type GroupChannelApi } from './groupChannelApi';
import {
    createGroupChannelController,
    type GroupChannelClock,
    type GroupChannelControllerDeps,
    type GroupChannelVrchatCommands
} from './groupChannelController';
import type { GroupChannelControllerApi } from './groupChannelControllerApi';
import type {
    ChannelStageKind,
    GroupChannelEvent,
    GroupChannelInfo,
    GroupChannelMessage,
    GroupChannelSnapshot,
    GroupChannelStageEvent
} from './groupChannelProtocol';
import {
    resetGroupChannelStoreForTests,
    useGroupChannelStore
} from './groupChannelStore';
import {
    clearGroupCinemaPlayers,
    getGroupCinemaPlayer,
    registerGroupCinemaPlayer,
    subscribeGroupCinemaPlayer
} from './groupCinemaPlayerRegistry';

const ME = 'usr_me';
const OTHER = 'usr_other';
const OWNER = 'usr_owner';
const GROUP = 'grp_1';
const OTHER_GROUP = 'grp_2';

function flush(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function createFakeClock() {
    let now = 1_000_000;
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
        isHidden: () => false,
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
                now = Math.max(now, timer?.at ?? target);
                timer?.handler();
                await flush();
            }
            now = target;
            await flush();
        }
    } satisfies GroupChannelClock & { advance: (ms: number) => Promise<void> };
}

function ok(json: unknown): { status: number; data: string } {
    return { status: 200, data: JSON.stringify(json) };
}

function emptyStage(): StageSnapshot {
    return { state: null, rev: 0, anchorServerMs: 0, participants: [] };
}

function stageSnapshot(
    state: StageState | null,
    overrides: Partial<StageSnapshot> = {}
): StageSnapshot {
    return {
        state,
        rev: 1,
        anchorServerMs: 1_000_000,
        participants: [ME, OTHER],
        ...overrides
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

function watchItem(uid: string, bvid = `BV${uid}`): WatchItem {
    return {
        uid,
        bvid,
        cid: 1,
        title: `视频 ${uid}`,
        cover: '',
        durationMs: 60_000,
        live: false,
        addedBy: OTHER
    };
}

function message(seq: number): GroupChannelMessage {
    return {
        seq,
        atMs: 1000 + seq,
        from: {
            userId: OTHER,
            displayName: '别人',
            avatarUrl: null,
            role: 'member'
        },
        kind: 'text',
        text: `消息 ${seq}`,
        image: null,
        card: null,
        replyTo: null,
        mentions: [],
        reactions: {},
        removed: null
    };
}

function channelInfo(
    overrides: Partial<GroupChannelInfo> = {}
): GroupChannelInfo {
    return {
        groupId: GROUP,
        title: '频道',
        groupName: '群',
        groupIconUrl: null,
        createdByUserId: OWNER,
        createdAtMs: 1,
        hostOnlyControls: false,
        vipSongPolicy: 'skip',
        pinned: [],
        memberCount: 2,
        lastSeq: 0,
        ...overrides
    };
}

function me(stage: ChannelStageKind | null = null) {
    return {
        userId: ME,
        role: 'member' as const,
        mutedUntilMs: null,
        lastReadSeq: 0,
        stage,
        synced: false
    };
}

function snapshot(
    overrides: Partial<GroupChannelSnapshot> = {}
): GroupChannelSnapshot {
    return {
        channel: channelInfo(),
        me: me(),
        present: [
            { userId: ME, displayName: '我', avatarUrl: null, role: 'member' }
        ],
        recent: [],
        unread: 0,
        eventSeq: 0,
        listen: emptyStage(),
        watch: emptyStage(),
        ...overrides
    };
}

function stageEvent(
    seq: number,
    stage: ChannelStageKind,
    snapshotValue: StageSnapshot,
    overrides: Partial<GroupChannelStageEvent> = {}
): GroupChannelStageEvent {
    return {
        seq,
        atMs: 1_000_000,
        type: 'stage',
        stage,
        fromUserId: OTHER,
        clientSeq: 1,
        control: 'queue_replace',
        snapshot: snapshotValue,
        ...overrides
    };
}

// ---------------------------------------------------------------------------
// 假播放器
// ---------------------------------------------------------------------------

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

/** 和 `useNeteasePlayer` 形状一致的假播放器（走真实的 listen 适配器）。 */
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
    const update = (patch: Partial<FakeListenState>) => {
        state = { ...state, ...patch };
        emit();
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
        get state() {
            return state;
        },
        setState(patch: Partial<FakeListenState>) {
            update(patch);
        }
    };
}

function createFakeCinemaHandle() {
    let state: CinemaPlayerState | null = null;
    const applied: CinemaApplyState[] = [];
    const listeners = new Set<(state: CinemaPlayerState) => void>();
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
            for (const listener of listeners) {
                listener(state);
            }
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
        }
    };
}

// ---------------------------------------------------------------------------
// 假接口层与控制器
// ---------------------------------------------------------------------------

type EventsResponse = {
    events: GroupChannelEvent[];
    present: GroupChannelSnapshot['present'];
    eventSeq: number;
};

function createFakeApi(order: string[]) {
    const eventQueue: EventsResponse[] = [];
    return {
        eventQueue,
        list: vi.fn<GroupChannelApi['list']>(async () => ({
            channels: [],
            total: 0,
            hasMore: false
        })),
        lookup: vi.fn<GroupChannelApi['lookup']>(async () => ({
            [GROUP]: {
                exists: true as const,
                title: '频道',
                groupName: '群',
                groupIconUrl: null,
                createdByUserId: OWNER,
                memberCount: 2,
                joined: true
            }
        })),
        create: vi.fn<GroupChannelApi['create']>(async () => snapshot()),
        join: vi.fn<GroupChannelApi['join']>(async () => snapshot()),
        snapshot: vi.fn<GroupChannelApi['snapshot']>(async () => snapshot()),
        messages: vi.fn<GroupChannelApi['messages']>(async () => []),
        events: vi.fn<GroupChannelApi['events']>(
            async () =>
                eventQueue.shift() ?? { events: [], present: [], eventSeq: 0 }
        ),
        ping: vi.fn<GroupChannelApi['ping']>(async () => ({
            present: [],
            eventSeq: 0
        })),
        markRead: vi.fn<GroupChannelApi['markRead']>(async () => ({
            unread: 0
        })),
        sendMessage: vi.fn<GroupChannelApi['sendMessage']>(async () => ({
            message: message(1)
        })),
        sendImage: vi.fn<GroupChannelApi['sendImage']>(async () => ({
            message: message(1)
        })),
        loadImage: vi.fn<GroupChannelApi['loadImage']>(async () => ({
            dataBase64: 'AAA',
            mime: 'image/webp'
        })),
        toggleReaction: vi.fn<GroupChannelApi['toggleReaction']>(async () => ({
            message: message(1)
        })),
        deleteMessage: vi.fn<GroupChannelApi['deleteMessage']>(async () => ({
            message: message(1)
        })),
        reportCard: vi.fn<GroupChannelApi['reportCard']>(async () => ({
            message: message(1)
        })),
        setPinned: vi.fn<GroupChannelApi['setPinned']>(async () => ({
            channel: channelInfo()
        })),
        updateChannel: vi.fn<GroupChannelApi['updateChannel']>(async () => ({
            channel: channelInfo()
        })),
        mute: vi.fn<GroupChannelApi['mute']>(async () => ({
            member: { userId: OTHER, mutedUntilMs: 1 }
        })),
        unmute: vi.fn<GroupChannelApi['unmute']>(async () => ({
            member: { userId: OTHER, mutedUntilMs: null }
        })),
        ban: vi.fn<GroupChannelApi['ban']>(async () => ({
            member: { userId: OTHER, banned: true }
        })),
        unban: vi.fn<GroupChannelApi['unban']>(async () => ({
            member: { userId: OTHER, banned: false }
        })),
        exportMessages: vi.fn<GroupChannelApi['exportMessages']>(async () => ({
            messages: [],
            lastSeq: 0,
            hasMore: false
        })),
        submitVerify: vi.fn<GroupChannelApi['submitVerify']>(async () => ({
            ok: true as const
        })),
        inviteToChannel: vi.fn<GroupChannelApi['inviteToChannel']>(
            async () => ({
                invite: {
                    id: 'gci_1',
                    groupId: GROUP,
                    groupName: '群',
                    groupIconUrl: null,
                    channelTitle: '频道',
                    fromUserId: ME,
                    fromDisplayName: '我',
                    fromAvatarUrl: null,
                    toUserId: OTHER,
                    createdAtMs: 1,
                    expiresAtMs: 2
                }
            })
        ),
        setStage: vi.fn<GroupChannelApi['setStage']>(
            async (_groupId, stage) => {
                order.push('setStage');
                return {
                    listen:
                        stage === 'listen' ? stageSnapshot(null) : emptyStage(),
                    watch:
                        stage === 'watch' ? stageSnapshot(null) : emptyStage(),
                    me: me(stage)
                };
            }
        ),
        sendControl: vi.fn<GroupChannelApi['sendControl']>(
            async (_groupId, event) => {
                order.push(`control:${event.type}`);
                return { snapshot: emptyStage() };
            }
        ),
        report: vi.fn<GroupChannelApi['report']>(async () => ({
            synced: true,
            listen: emptyStage(),
            watch: emptyStage()
        }))
    };
}

type Harness = {
    controller: GroupChannelControllerApi;
    api: ReturnType<typeof createFakeApi>;
    clock: ReturnType<typeof createFakeClock>;
    listen: ReturnType<typeof createFakeListenPlayer>;
    order: string[];
    leaveChannelStage: ReturnType<typeof vi.fn>;
    emitChannelStage: (stage: ChannelStageKind | null) => void;
    open: () => Promise<GroupChannelSnapshot>;
    /** 让长轮询进入下一轮，把这些事件交给控制器。 */
    deliver: (events: GroupChannelEvent[]) => Promise<void>;
};

function createHarness(): Harness {
    const clock = createFakeClock();
    const order: string[] = [];
    const api = createFakeApi(order);
    const listen = createFakeListenPlayer();
    let channelStageListener:
        | ((stage: ChannelStageKind | null) => void)
        | null = null;
    const leaveChannelStage = vi.fn(async () => {
        order.push('leaveChannelStage');
        return { ok: true };
    });
    const vrchat: GroupChannelVrchatCommands = {
        groupGet: vi.fn(async () =>
            ok({ id: GROUP, ownerId: OWNER, name: '群', iconUrl: 'https://i' })
        ),
        groupMemberRoleIdsGet: vi.fn(async () => ['role_member']),
        groupRolesGet: vi.fn(async () =>
            ok([{ id: 'role_member', isManagementRole: false }])
        )
    };
    const deps: GroupChannelControllerDeps = {
        api,
        store: useGroupChannelStore,
        clock,
        getIdentity: () => ({ userId: ME, displayName: '我', avatarUrl: '' }),
        hasLicense: () => true,
        vrchat,
        getCredential: () => 'p_token',
        subscribeInbox: () => () => undefined,
        compressImage: async () => ({
            dataBase64: 'AAA',
            mime: 'image/webp' as const,
            width: 10,
            height: 20,
            bytes: 3
        }),
        getListenPlayer: () => listen.player,
        leaveChannelStage,
        subscribeChannelStage: (listener) => {
            channelStageListener = listener;
            return () => {
                channelStageListener = null;
            };
        }
    };
    const controller = createGroupChannelController(deps);
    controller.init();
    return {
        controller,
        api,
        clock,
        listen,
        order,
        leaveChannelStage,
        emitChannelStage: (stage) => {
            channelStageListener?.(stage);
        },
        open: async () => {
            const result = await controller.open(GROUP);
            await flush();
            return result;
        },
        deliver: async (events) => {
            api.eventQueue.push({
                events,
                present: [],
                eventSeq: events.reduce(
                    (max, event) => Math.max(max, Number(event.seq) || 0),
                    0
                )
            });
            // 长轮询两轮之间有间隔：推进时钟让它进入下一轮
            await clock.advance(1500);
            await flush();
        }
    };
}

const created: GroupChannelControllerApi[] = [];

function harness(): Harness {
    const h = createHarness();
    created.push(h.controller);
    return h;
}

beforeEach(() => {
    resetGroupChannelStoreForTests();
    clearGroupCinemaPlayers();
    registerCinemaPlayer(null);
    useChannelStore.setState({ invites: [], myStage: null, channel: null });
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
    for (const controller of created.splice(0)) {
        controller.dispose();
    }
    clearGroupCinemaPlayers();
    registerCinemaPlayer(null);
    vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('进入 / 退出活动', () => {
    it('setStage 发请求并写 me.stage；进入前先退出临时频道的活动', async () => {
        const h = harness();
        await h.open();

        const result = await h.controller.setStage(GROUP, 'listen');

        expect(h.api.setStage).toHaveBeenCalledWith(GROUP, 'listen', 'p_token');
        expect(result.me.stage).toBe('listen');
        expect(useGroupChannelStore.getState().active?.me.stage).toBe('listen');
        // 先退临时频道的活动，再进群组频道的活动
        expect(h.leaveChannelStage).toHaveBeenCalledTimes(1);
        expect(h.order).toEqual(['leaveChannelStage', 'setStage']);

        // 引擎接上了：本机播放状态变化会发控制事件
        h.listen.setState({
            queue: [listenTrack(1)],
            index: 0,
            current: listenTrack(1),
            playing: true,
            positionMs: 0
        });
        await flush();
        expect(h.api.sendControl).toHaveBeenCalledWith(
            GROUP,
            expect.objectContaining({ stage: 'listen', clientSeq: 1 }),
            'p_token'
        );

        await h.controller.setStage(GROUP, null);
        expect(useGroupChannelStore.getState().active?.me.stage).toBeNull();
        // 退出活动不需要去动临时频道
        expect(h.leaveChannelStage).toHaveBeenCalledTimes(1);
    });

    it('不是当前打开的频道时失败 not_found', async () => {
        const h = harness();
        await h.open();
        await expect(
            h.controller.setStage(OTHER_GROUP, 'listen')
        ).rejects.toMatchObject({ kind: 'not_found' });
        expect(h.api.setStage).not.toHaveBeenCalled();
    });

    it('活动人数已满（503 busy）：错误抛给调用方，me.stage 不变', async () => {
        const h = harness();
        await h.open();
        h.api.setStage.mockRejectedValueOnce(
            new GroupChannelApiError(503, 'busy', 'busy', 'busy')
        );
        await expect(
            h.controller.setStage(GROUP, 'watch')
        ).rejects.toMatchObject({ kind: 'busy', status: 503 });
        expect(useGroupChannelStore.getState().active?.me.stage).toBeNull();
    });

    it('临时频道那边进了活动：自动退出群组频道的活动', async () => {
        const h = harness();
        await h.open();
        await h.controller.setStage(GROUP, 'listen');
        expect(useGroupChannelStore.getState().active?.me.stage).toBe('listen');

        h.emitChannelStage('listen');
        await flush();
        await flush();

        expect(h.api.setStage).toHaveBeenLastCalledWith(GROUP, null, 'p_token');
        expect(useGroupChannelStore.getState().active?.me.stage).toBeNull();
    });

    it('临时频道的活动退不掉（控制器返回 { ok: false, code }）：不进群组频道的活动', async () => {
        const h = harness();
        await h.open();
        h.leaveChannelStage.mockResolvedValueOnce({
            ok: false,
            code: 'network'
        });

        await expect(
            h.controller.setStage(GROUP, 'listen')
        ).rejects.toMatchObject({ kind: 'network' });
        // 一个请求都不发，引擎也不接（两套同步引擎不能同时抢同一个播放器）
        expect(h.api.setStage).not.toHaveBeenCalled();
        expect(useGroupChannelStore.getState().active?.me.stage).toBeNull();
    });

    it('临时频道的活动退不掉（抛异常）：同样不进群组频道的活动', async () => {
        const h = harness();
        await h.open();
        h.leaveChannelStage.mockRejectedValueOnce(new Error('offline'));

        await expect(
            h.controller.setStage(GROUP, 'listen')
        ).rejects.toMatchObject({ kind: 'network' });
        expect(h.api.setStage).not.toHaveBeenCalled();
        expect(useGroupChannelStore.getState().active?.me.stage).toBeNull();
    });

    it('换到另一个群组频道：先退出旧频道的活动，再收掉旧会话', async () => {
        const h = harness();
        await h.open();
        await h.controller.setStage(GROUP, 'listen');
        h.api.setStage.mockClear();

        await h.controller.open(OTHER_GROUP);
        await flush();

        expect(h.api.setStage).toHaveBeenCalledWith(GROUP, null, 'p_token');
        expect(useGroupChannelStore.getState().active?.groupId).toBe(
            OTHER_GROUP
        );
        expect(useGroupChannelStore.getState().active?.me.stage).toBeNull();
    });
});

describe('活动事件 → store 与引擎', () => {
    it('长轮询带回来的 stage 事件写进 store 并交给引擎', async () => {
        const h = harness();
        await h.open();
        const cinema = createFakeCinemaHandle();
        registerGroupCinemaPlayer(GROUP, cinema.handle);
        await h.controller.setStage(GROUP, 'watch');

        const next = stageSnapshot(
            {
                kind: 'watch',
                queue: [watchItem('w1')],
                currentUid: 'w1',
                positionMs: 12_000,
                playing: true
            },
            { rev: 2, anchorServerMs: 1_000_000 }
        );
        await h.deliver([stageEvent(1, 'watch', next)]);

        const active = useGroupChannelStore.getState().active;
        expect(active?.watch.rev).toBe(2);
        expect(active?.watch.state?.currentUid).toBe('w1');
        // 播放中：位置按云端时间从锚点外推（事件送达时云端时间已经比锚点晚一点）
        const applied = cinema.applied.at(-1);
        expect(applied?.playing).toBe(true);
        expect(applied?.positionMs).toBeGreaterThanOrEqual(12_000);
        expect(applied?.positionMs).toBeLessThan(15_000);
        expect(applied?.item?.uid).toBe('w1');
    });

    it('参加者名单里没有我了：本地退出活动', async () => {
        const h = harness();
        await h.open();
        await h.controller.setStage(GROUP, 'watch');

        await h.deliver([
            stageEvent(
                1,
                'watch',
                stageSnapshot(null, {
                    rev: 3,
                    participants: [OTHER]
                })
            )
        ]);

        expect(useGroupChannelStore.getState().active?.me.stage).toBeNull();
    });

    it('自己的回声不重复应用到播放器', async () => {
        const h = harness();
        await h.open();
        const cinema = createFakeCinemaHandle();
        registerGroupCinemaPlayer(GROUP, cinema.handle);
        await h.controller.setStage(GROUP, 'watch');
        const appliedBefore = cinema.applied.length;

        await h.deliver([
            stageEvent(
                1,
                'watch',
                stageSnapshot(
                    {
                        kind: 'watch',
                        queue: [watchItem('w9')],
                        currentUid: 'w9',
                        positionMs: 0,
                        playing: false
                    },
                    { rev: 7 }
                ),
                { fromUserId: ME }
            )
        ]);

        // store 仍然更新（界面要显示别人的清单），但引擎不再动本机播放器
        expect(useGroupChannelStore.getState().active?.watch.rev).toBe(7);
        expect(cinema.applied).toHaveLength(appliedBefore);
    });
});

describe('控制事件', () => {
    it('enqueueWatchItems 等 queue_add 发出去（服务器确认）才 resolve', async () => {
        const h = harness();
        await h.open();

        let release: () => void = () => undefined;
        h.api.sendControl.mockImplementationOnce(async () => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return { snapshot: emptyStage() };
        });

        let settled = false;
        const pending = h.controller
            .enqueueWatchItems([watchItem('w1')], false)
            .then(() => {
                settled = true;
            });
        await flush();
        expect(h.api.sendControl).toHaveBeenCalledTimes(1);
        expect(settled).toBe(false);

        release();
        await pending;
        expect(settled).toBe(true);
        expect(h.api.sendControl).toHaveBeenCalledWith(
            GROUP,
            {
                stage: 'watch',
                clientSeq: 1,
                type: 'queue_add',
                payload: {
                    items: [expect.objectContaining({ uid: 'w1' })],
                    playNow: false
                }
            },
            'p_token'
        );
    });

    it('同一频道的事件串行发送，clientSeq 按人单调递增', async () => {
        const h = harness();
        await h.open();

        const gate: Array<() => void> = [];
        h.api.sendControl.mockImplementation(async () => {
            await new Promise<void>((resolve) => {
                gate.push(resolve);
            });
            return { snapshot: emptyStage() };
        });

        const first = h.controller.enqueueWatchItems([watchItem('w1')], false);
        const second = h.controller.enqueueWatchItems([watchItem('w2')], false);
        await flush();
        // 第二条要等第一条回来
        expect(h.api.sendControl).toHaveBeenCalledTimes(1);

        gate.shift()?.();
        await first;
        await flush();
        expect(h.api.sendControl).toHaveBeenCalledTimes(2);

        gate.shift()?.();
        await second;

        const seqs = h.api.sendControl.mock.calls.map(
            (call) => call[1].clientSeq
        );
        expect(seqs).toEqual([1, 2]);
    });

    it('shareLocalQueueToChannel 发一条整份替换的 queue_replace', async () => {
        const h = harness();
        await h.open();
        h.listen.setState({
            queue: [listenTrack(1), listenTrack(2)],
            index: 1,
            current: listenTrack(2),
            playing: true,
            positionMs: 3000
        });

        await h.controller.shareLocalQueueToChannel();

        expect(h.api.sendControl).toHaveBeenCalledTimes(1);
        const [, event] = h.api.sendControl.mock.calls[0];
        expect(event).toMatchObject({
            stage: 'listen',
            type: 'queue_replace',
            clientSeq: 1
        });
        expect(event.payload).toMatchObject({
            currentUid: 'u2',
            positionMs: 3000,
            playing: true
        });
        expect(
            (event.payload as { queue: NeteaseQueueItem[] }).queue.map(
                (item) => item.uid
            )
        ).toEqual(['u1', 'u2']);
    });

    it('已经在放映厅里时整份替换交给引擎（也只发一条 queue_replace）', async () => {
        const h = harness();
        await h.open();
        const cinema = createFakeCinemaHandle();
        registerGroupCinemaPlayer(GROUP, cinema.handle);
        await h.controller.setStage(GROUP, 'watch');
        h.api.sendControl.mockClear();

        // 引擎先拿到一份清单，再让本机换视频 → 引擎发整份替换
        await h.deliver([
            stageEvent(
                1,
                'watch',
                stageSnapshot(
                    {
                        kind: 'watch',
                        queue: [watchItem('w1')],
                        currentUid: 'w1',
                        positionMs: 0,
                        playing: false
                    },
                    { rev: 2 }
                )
            )
        ]);
        h.api.sendControl.mockClear();

        await h.controller.removeWatchItem('w1');
        await flush();

        const types = h.api.sendControl.mock.calls.map((call) => call[1].type);
        expect(types).toEqual(['queue_replace']);
    });

    it('host_only：服务器拒绝时原样抛给调用方', async () => {
        const h = harness();
        await h.open();
        h.api.sendControl.mockRejectedValueOnce(
            new GroupChannelApiError(403, 'host_only', 'host_only', 'host only')
        );
        await expect(
            h.controller.enqueueWatchItems([watchItem('w1')], false)
        ).rejects.toMatchObject({ kind: 'host_only', code: 'host_only' });
    });

    it('not_in_stage：服务器说我不在活动里时本地也退出活动', async () => {
        const h = harness();
        await h.open();
        await h.controller.setStage(GROUP, 'watch');
        h.api.sendControl.mockRejectedValueOnce(
            new GroupChannelApiError(
                403,
                'not_in_stage',
                'not_in_stage',
                'not in stage'
            )
        );

        await expect(
            h.controller.enqueueWatchItems([watchItem('w1')], false)
        ).rejects.toMatchObject({ kind: 'not_in_stage' });
        expect(useGroupChannelStore.getState().active?.me.stage).toBeNull();
    });

    it('不在放映厅里时 playWatchItem 直接 not_in_stage，不发注定失败的事件', async () => {
        const h = harness();
        await h.open();
        await expect(h.controller.playWatchItem('w1')).rejects.toMatchObject({
            kind: 'not_in_stage'
        });
        expect(h.api.sendControl).not.toHaveBeenCalled();
    });

    it('清单超长时本机先拦下来（too_large），不发请求', async () => {
        const h = harness();
        await h.open();
        const many = Array.from({ length: 501 }, (_, index) =>
            watchItem(`w${index}`)
        );
        await expect(
            h.controller.enqueueWatchItems(many, false)
        ).rejects.toMatchObject({ kind: 'too_large' });
        expect(h.api.sendControl).not.toHaveBeenCalled();
    });
});

describe('进度上报', () => {
    it('参加活动期间每 5 秒上报一次；退出活动后停止', async () => {
        const h = harness();
        await h.open();
        h.api.setStage.mockImplementationOnce(async (_groupId, stage) => ({
            listen: stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 5000,
                    playing: false
                },
                { rev: 5 }
            ),
            watch: emptyStage(),
            me: me(stage)
        }));
        await h.controller.setStage(GROUP, 'listen');
        // 引擎应用远端状态后自己也会上报一次，先清掉
        h.api.report.mockClear();

        await h.clock.advance(5000);
        expect(h.api.report).toHaveBeenCalled();
        expect(h.api.report.mock.calls.at(-1)?.[1]).toEqual({
            stage: 'listen',
            rev: 5,
            positionMs: 5000,
            playing: false
        });
        expect(h.api.report.mock.calls.at(-1)?.[2]).toBe('p_token');
        // 上报返回的同步标记写进 store
        expect(useGroupChannelStore.getState().active?.me.synced).toBe(true);

        const before = h.api.report.mock.calls.length;
        await h.controller.setStage(GROUP, null);
        await h.clock.advance(20_000);
        expect(h.api.report.mock.calls.length).toBe(before);
    });

    it('reverify_required：自动重新加入一次再重试上报', async () => {
        const h = harness();
        await h.open();
        h.api.setStage.mockImplementationOnce(async (_groupId, stage) => ({
            listen: stageSnapshot(
                {
                    kind: 'listen',
                    queue: [listenTrack(1)],
                    currentUid: 'u1',
                    positionMs: 0,
                    playing: false
                },
                { rev: 2 }
            ),
            watch: emptyStage(),
            me: me(stage)
        }));
        await h.controller.setStage(GROUP, 'listen');
        h.api.report.mockClear();
        h.api.report.mockRejectedValueOnce(
            new GroupChannelApiError(
                403,
                'reverify_required',
                'reverify_required',
                'reverify'
            )
        );

        await h.clock.advance(5000);
        await flush();

        expect(h.api.join).toHaveBeenCalledTimes(1);
        expect(h.api.report.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
});

describe('与临时频道互不干扰', () => {
    it('群组频道的引擎只驱动群组频道的播放器登记表，不碰临时频道那一份', async () => {
        const h = harness();
        await h.open();
        const tempCinema = createFakeCinemaHandle();
        registerCinemaPlayer(tempCinema.handle);
        const groupCinema = createFakeCinemaHandle();
        registerGroupCinemaPlayer(GROUP, groupCinema.handle);
        await h.controller.setStage(GROUP, 'watch');

        await h.deliver([
            stageEvent(
                1,
                'watch',
                stageSnapshot(
                    {
                        kind: 'watch',
                        queue: [watchItem('w1')],
                        currentUid: 'w1',
                        positionMs: 1000,
                        playing: false
                    },
                    { rev: 2 }
                )
            )
        ]);

        expect(groupCinema.applied.length).toBeGreaterThan(0);
        expect(tempCinema.applied).toHaveLength(0);
        expect(getCinemaPlayer()).toBe(tempCinema.handle);
        expect(getGroupCinemaPlayer(GROUP)).toBe(groupCinema.handle);
        expect(getGroupCinemaPlayer(OTHER_GROUP)).toBeNull();
        // 临时频道的 store 一个字都没被写
        expect(useChannelStore.getState().myStage).toBeNull();
        expect(useChannelStore.getState().channel).toBeNull();
    });

    it('播放器晚注册：之前记住的远端状态在注册后补上', async () => {
        const h = harness();
        await h.open();
        h.api.setStage.mockImplementationOnce(async (_groupId, stage) => ({
            listen: emptyStage(),
            watch: stageSnapshot(
                {
                    kind: 'watch',
                    queue: [watchItem('w1')],
                    currentUid: 'w1',
                    positionMs: 20_000,
                    playing: false
                },
                { rev: 4 }
            ),
            me: me(stage)
        }));
        await h.controller.setStage(GROUP, 'watch');
        // 这时放映厅页面还没打开：没有播放器，引擎只记住远端状态
        expect(getGroupCinemaPlayer(GROUP)).toBeNull();

        const cinema = createFakeCinemaHandle();
        registerGroupCinemaPlayer(GROUP, cinema.handle);
        await flush();

        expect(cinema.applied).toHaveLength(1);
        expect(cinema.applied[0]).toMatchObject({
            positionMs: 20_000,
            playing: false
        });
        expect(cinema.applied[0].item?.uid).toBe('w1');
    });

    it('另一个群组频道的播放器不会被驱动', async () => {
        const h = harness();
        await h.open();
        const otherCinema = createFakeCinemaHandle();
        registerGroupCinemaPlayer(OTHER_GROUP, otherCinema.handle);
        const cinema = createFakeCinemaHandle();
        registerGroupCinemaPlayer(GROUP, cinema.handle);
        await h.controller.setStage(GROUP, 'watch');

        await h.deliver([
            stageEvent(
                1,
                'watch',
                stageSnapshot(
                    {
                        kind: 'watch',
                        queue: [watchItem('w1')],
                        currentUid: 'w1',
                        positionMs: 0,
                        playing: false
                    },
                    { rev: 2 }
                )
            )
        ]);

        expect(cinema.applied.length).toBeGreaterThan(0);
        expect(otherCinema.applied).toHaveLength(0);
    });
});

describe('群组频道放映厅播放器登记表', () => {
    it('按群 id 分开存；注册 / 注销时通知订阅者', () => {
        const a = createFakeCinemaHandle();
        const b = createFakeCinemaHandle();
        const notified: string[] = [];
        const unsubscribe = subscribeGroupCinemaPlayer(GROUP, () => {
            notified.push(GROUP);
        });
        const unsubscribeOther = subscribeGroupCinemaPlayer(OTHER_GROUP, () => {
            notified.push(OTHER_GROUP);
        });

        registerGroupCinemaPlayer(GROUP, a.handle);
        registerGroupCinemaPlayer(OTHER_GROUP, b.handle);
        expect(getGroupCinemaPlayer(GROUP)).toBe(a.handle);
        expect(getGroupCinemaPlayer(OTHER_GROUP)).toBe(b.handle);
        expect(getGroupCinemaPlayer('grp_missing')).toBeNull();
        expect(notified).toEqual([GROUP, OTHER_GROUP]);

        // 同一个播放器重复注册不重复通知
        registerGroupCinemaPlayer(GROUP, a.handle);
        expect(notified).toEqual([GROUP, OTHER_GROUP]);

        registerGroupCinemaPlayer(GROUP, null);
        expect(getGroupCinemaPlayer(GROUP)).toBeNull();
        expect(getGroupCinemaPlayer(OTHER_GROUP)).toBe(b.handle);
        expect(notified).toEqual([GROUP, OTHER_GROUP, GROUP]);

        unsubscribe();
        unsubscribeOther();
        registerGroupCinemaPlayer(GROUP, a.handle);
        expect(notified).toEqual([GROUP, OTHER_GROUP, GROUP]);
    });

    it('空的群 id 什么都不做；清空时通知还在的订阅者', () => {
        const a = createFakeCinemaHandle();
        let notified = 0;
        subscribeGroupCinemaPlayer(GROUP, () => {
            notified += 1;
        });
        registerGroupCinemaPlayer('', a.handle);
        expect(getGroupCinemaPlayer('')).toBeNull();
        expect(notified).toBe(0);

        registerGroupCinemaPlayer(GROUP, a.handle);
        expect(notified).toBe(1);
        clearGroupCinemaPlayers();
        expect(getGroupCinemaPlayer(GROUP)).toBeNull();
        expect(notified).toBe(2);
    });
});
