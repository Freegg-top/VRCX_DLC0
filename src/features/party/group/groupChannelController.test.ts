// 群组频道控制器测试：用假的接口层、假的 VRChat 命令与假时钟验证群主核对、加入状态、
// 长轮询与心跳、聊天 / 已读 / 更早消息、导出分页，以及核实人处理。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChannelInvite, InboxInvite } from '../channel/channelProtocol';
import { useChannelStore } from '../channel/channelStore';
import {
    groupChannelApiErrorCode,
    GroupChannelApiError,
    isGroupChannelApiError,
    type GroupChannelApi
} from './groupChannelApi';
import {
    createGroupChannelController,
    GROUP_CHANNEL_PING_INTERVAL_MS,
    GROUP_CHANNEL_VERIFY_TIMEOUT_MS,
    type GroupChannelClock,
    type GroupChannelControllerDeps,
    type GroupChannelNotifyPayload,
    type GroupChannelVrchatCommands
} from './groupChannelController';
import type { GroupChannelControllerApi } from './groupChannelControllerApi';
import type {
    GroupChannelApiErrorKind,
    GroupChannelEvent,
    GroupChannelIdentity,
    GroupChannelInfo,
    GroupChannelInviteInboxItem,
    GroupChannelListItem,
    GroupChannelMessage,
    GroupChannelPresent,
    GroupChannelSnapshot,
    GroupVerifyInboxItem,
    LookupEntry,
    StageSnapshot
} from './groupChannelProtocol';
import {
    resetGroupChannelStoreForTests,
    selectListItem,
    selectLookupFailure,
    selectLookupStatus,
    selectReverifyRequired,
    useGroupChannelStore
} from './groupChannelStore';

const ME = 'usr_me';
const OTHER = 'usr_other';
const OWNER = 'usr_owner';
const GROUP = 'grp_1';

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
        }
    } satisfies GroupChannelClock & { advance: (ms: number) => Promise<void> };
}

function ok(json: unknown): { status: number; data: string } {
    return { status: 200, data: JSON.stringify(json) };
}

function message(
    seq: number,
    overrides: Partial<GroupChannelMessage> = {}
): GroupChannelMessage {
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
        removed: null,
        ...overrides
    };
}

function messageEvent(
    seq: number,
    msg: GroupChannelMessage
): GroupChannelEvent {
    return { seq, atMs: 1, type: 'message', message: msg };
}

function present(userId: string): GroupChannelPresent {
    // 昵称故意不写成用户 id：成员资料里「昵称就是 usr_…」时，控制器会在 open() 里补 join 一次
    return {
        userId,
        displayName: `成员${userId}`,
        avatarUrl: null,
        role: 'member'
    };
}

function emptyStage(): StageSnapshot {
    return { state: null, rev: 0, anchorServerMs: 0, participants: [] };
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
        lastSeq: 3,
        ...overrides
    };
}

function snapshot(
    overrides: Partial<GroupChannelSnapshot> = {}
): GroupChannelSnapshot {
    return {
        channel: channelInfo(),
        me: {
            userId: ME,
            role: 'member',
            mutedUntilMs: null,
            lastReadSeq: 0
        },
        present: [present(ME)],
        recent: [message(2), message(3)],
        unread: 3,
        eventSeq: 3,
        ...overrides
    };
}

function listItem(groupId: string): GroupChannelListItem {
    return {
        groupId,
        title: '频道',
        groupName: '群',
        groupIconUrl: null,
        role: 'member',
        memberCount: 2,
        presentCount: 1,
        lastSeq: 3,
        lastReadSeq: 0,
        unread: 0,
        muted: false,
        lastMessage: null
    };
}

function verifyItem(
    overrides: Partial<GroupVerifyInboxItem> = {}
): GroupVerifyInboxItem {
    return {
        id: 'item_1',
        kind: 'group_verify',
        group_id: GROUP,
        group_name: '群',
        request_id: 'req_1',
        target_user_id: OTHER,
        target_display_name: '别人',
        created_at: 1000,
        expires_at: 1030,
        ...overrides
    };
}

function inviteItem(
    overrides: Partial<GroupChannelInviteInboxItem> = {}
): GroupChannelInviteInboxItem {
    return {
        id: 'gci_1',
        kind: 'group_channel_invite',
        group_id: GROUP,
        group_name: '群',
        group_icon_url: null,
        channel_title: '摸鱼频道',
        from_user_id: OTHER,
        from_display_name: '别人',
        from_avatar_url: null,
        to_user_id: ME,
        created_at: 1000,
        expires_at: 1300,
        ...overrides
    };
}

function groupChannelInvite() {
    return {
        id: 'gci_1',
        groupId: GROUP,
        groupName: '群',
        groupIconUrl: null,
        channelTitle: '摸鱼频道',
        fromUserId: ME,
        fromDisplayName: '我',
        fromAvatarUrl: null,
        toUserId: OTHER,
        createdAtMs: 1_000_000,
        expiresAtMs: 1_300_000
    };
}

function createFakeApi() {
    return {
        list: vi.fn<GroupChannelApi['list']>(async () => ({
            channels: [],
            total: 0,
            hasMore: false
        })),
        lookup: vi.fn<GroupChannelApi['lookup']>(async () => ({})),
        create: vi.fn<GroupChannelApi['create']>(async () => snapshot()),
        join: vi.fn<GroupChannelApi['join']>(async () => snapshot()),
        snapshot: vi.fn<GroupChannelApi['snapshot']>(async () => snapshot()),
        messages: vi.fn<GroupChannelApi['messages']>(async () => []),
        events: vi.fn<GroupChannelApi['events']>(async () => ({
            events: [],
            present: [],
            eventSeq: 0
        })),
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
            async () => ({ invite: groupChannelInvite() })
        ),
        setStage: vi.fn<GroupChannelApi['setStage']>(async () => ({
            listen: emptyStage(),
            watch: emptyStage(),
            me: {
                userId: ME,
                role: 'member' as const,
                mutedUntilMs: null,
                lastReadSeq: 0
            }
        })),
        sendControl: vi.fn<GroupChannelApi['sendControl']>(async () => ({
            snapshot: emptyStage()
        })),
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
    vrchat: {
        groupGet: ReturnType<
            typeof vi.fn<GroupChannelVrchatCommands['groupGet']>
        >;
        groupMemberRoleIdsGet: ReturnType<
            typeof vi.fn<GroupChannelVrchatCommands['groupMemberRoleIdsGet']>
        >;
        groupRolesGet: ReturnType<
            typeof vi.fn<GroupChannelVrchatCommands['groupRolesGet']>
        >;
    };
    clock: ReturnType<typeof createFakeClock>;
    emitInbox: (items: readonly unknown[]) => void;
    setIdentity: (identity: GroupChannelIdentity | null) => void;
    inboxListeners: Set<(items: readonly unknown[]) => void>;
    /** 传进来的假提示 / 假跳转（没传时控制器用缺省实现）。 */
    notify: GroupChannelControllerDeps['notify'];
    navigateTo: GroupChannelControllerDeps['navigateTo'];
};

function createHarness(
    options: {
        identity?: GroupChannelIdentity | null;
        license?: boolean;
        realInbox?: boolean;
        /** 频道控制器的 `getPartyCredential()` 的返回值（默认有一份 party_token）。 */
        credential?: string | null;
        /** 提示 / 跳转 / 翻译的假实现（不传就用控制器自带的缺省实现）。 */
        notify?: GroupChannelControllerDeps['notify'];
        navigateTo?: GroupChannelControllerDeps['navigateTo'];
        translate?: GroupChannelControllerDeps['translate'];
    } = {}
): Harness {
    const clock = createFakeClock();
    const api = createFakeApi();
    let identity: GroupChannelIdentity | null =
        options.identity === undefined
            ? { userId: ME, displayName: '我', avatarUrl: '' }
            : options.identity;
    const license = options.license ?? true;
    const credential =
        options.credential === undefined ? 'p_token' : options.credential;
    const vrchat = {
        groupGet: vi.fn<GroupChannelVrchatCommands['groupGet']>(async () =>
            ok({
                id: GROUP,
                ownerId: OWNER,
                name: '群',
                iconUrl: 'https://icon'
            })
        ),
        groupMemberRoleIdsGet: vi.fn<
            GroupChannelVrchatCommands['groupMemberRoleIdsGet']
        >(async () => ['role_member']),
        groupRolesGet: vi.fn<GroupChannelVrchatCommands['groupRolesGet']>(
            async () =>
                ok([
                    { id: 'role_member', isManagementRole: false },
                    { id: 'role_mod', isManagementRole: true }
                ])
        )
    };
    const inboxListeners = new Set<(items: readonly unknown[]) => void>();
    const deps: GroupChannelControllerDeps = {
        api,
        store: useGroupChannelStore,
        clock,
        getIdentity: () => identity,
        hasLicense: () => license,
        vrchat,
        getCredential: () => credential,
        compressImage: async () => ({
            dataBase64: 'AAA',
            mime: 'image/webp' as const,
            width: 10,
            height: 20,
            bytes: 3
        })
    };
    if (!options.realInbox) {
        deps.subscribeInbox = (listener) => {
            inboxListeners.add(listener);
            return () => {
                inboxListeners.delete(listener);
            };
        };
    }
    if (options.notify) {
        deps.notify = options.notify;
    }
    if (options.navigateTo) {
        deps.navigateTo = options.navigateTo;
    }
    if (options.translate) {
        deps.translate = options.translate;
    }
    const controller = createGroupChannelController(deps);
    return {
        controller,
        api,
        vrchat,
        clock,
        inboxListeners,
        notify: options.notify,
        navigateTo: options.navigateTo,
        emitInbox: (items) => {
            for (const listener of Array.from(inboxListeners)) {
                listener(items);
            }
        },
        setIdentity: (next) => {
            identity = next;
        }
    };
}

const created: GroupChannelControllerApi[] = [];

function harness(
    options: {
        identity?: GroupChannelIdentity | null;
        license?: boolean;
        realInbox?: boolean;
        credential?: string | null;
        notify?: GroupChannelControllerDeps['notify'];
        navigateTo?: GroupChannelControllerDeps['navigateTo'];
        translate?: GroupChannelControllerDeps['translate'];
    } = {}
): Harness {
    const h = createHarness(options);
    created.push(h.controller);
    h.controller.init();
    return h;
}

beforeEach(() => {
    resetGroupChannelStoreForTests();
    useChannelStore.setState({ invites: [] });
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
    for (const controller of created.splice(0)) {
        controller.dispose();
    }
    vi.restoreAllMocks();
});

describe('create：创建前必须核对群主', () => {
    it('当前账号不是群主 → creator_not_owner，不发创建请求', async () => {
        const h = harness();
        await expect(
            h.controller.create(GROUP, { displayName: '我' })
        ).rejects.toMatchObject({
            kind: 'creator_not_owner',
            code: 'creator_not_owner'
        });
        expect(h.vrchat.groupGet).toHaveBeenCalledWith({ groupId: GROUP });
        expect(h.api.create).not.toHaveBeenCalled();
        expect(useGroupChannelStore.getState().joining).toEqual({
            groupId: GROUP,
            status: 'creating',
            error: 'creator_not_owner'
        });
    });

    it('群主创建成功：带上 VRChat 读到的群名与图标', async () => {
        const h = harness();
        h.vrchat.groupGet.mockResolvedValue(
            ok({ id: GROUP, ownerId: ME, name: '我的群', iconUrl: 'https://i' })
        );
        const snapshot = await h.controller.create(GROUP);
        expect(snapshot.channel.groupId).toBe(GROUP);
        expect(h.api.create).toHaveBeenCalledWith(
            GROUP,
            {
                displayName: '我',
                avatarUrl: null,
                groupName: '我的群',
                groupIconUrl: 'https://i'
            },
            'p_token'
        );
        expect(useGroupChannelStore.getState().joining).toBeNull();
    });

    it('VRChat 查不到群组时失败，不发创建请求', async () => {
        const h = harness();
        h.vrchat.groupGet.mockResolvedValue({
            status: 404,
            data: '{"error":{"message":"not found"}}'
        });
        await expect(h.controller.create(GROUP)).rejects.toMatchObject({
            kind: 'not_found'
        });
        expect(h.api.create).not.toHaveBeenCalled();
    });

    it('没登录 / 没配卡密时直接失败', async () => {
        const noIdentity = harness({ identity: null });
        await expect(noIdentity.controller.create(GROUP)).rejects.toMatchObject(
            { kind: 'not_logged_in' }
        );
        const noLicense = harness({ license: false });
        await expect(noLicense.controller.create(GROUP)).rejects.toMatchObject({
            kind: 'not_configured'
        });
    });
});

describe('join：加入前核对创建者就是群主', () => {
    function channelEntry(createdByUserId: string) {
        return {
            [GROUP]: {
                exists: true as const,
                title: '频道',
                groupName: '群',
                groupIconUrl: null,
                createdByUserId,
                memberCount: 2,
                joined: false
            }
        };
    }

    it('创建者不是群主 → creator_not_owner，不加入', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(channelEntry('usr_someone_else'));
        await expect(h.controller.join(GROUP)).rejects.toMatchObject({
            kind: 'creator_not_owner'
        });
        expect(h.api.join).not.toHaveBeenCalled();
        expect(useGroupChannelStore.getState().joining).toEqual({
            groupId: GROUP,
            status: 'joining',
            error: 'creator_not_owner'
        });
    });

    it('频道不存在 → not_found', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue({ [GROUP]: { exists: false } });
        await expect(h.controller.join(GROUP)).rejects.toMatchObject({
            kind: 'not_found'
        });
        expect(h.api.join).not.toHaveBeenCalled();
    });

    it('加入成功：状态从 joining 走到 verifying，waitSeconds = 20', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(channelEntry(OWNER));
        const statuses: Array<string | undefined> = [];
        h.api.join.mockImplementation(async () => {
            statuses.push(useGroupChannelStore.getState().joining?.status);
            return snapshot();
        });
        const joined = await h.controller.join(GROUP, {
            displayName: '我'
        });
        expect(joined.channel.groupId).toBe(GROUP);
        expect(statuses).toEqual(['verifying']);
        expect(h.api.join).toHaveBeenCalledWith(
            GROUP,
            { displayName: '我', avatarUrl: null, waitSeconds: 20 },
            'p_token'
        );
        expect(useGroupChannelStore.getState().joining).toBeNull();
        expect(useGroupChannelStore.getState().lookup[GROUP]).toMatchObject({
            exists: true
        });
    });

    it.each([
        [403, 'not_a_member'],
        [503, 'verify_unavailable'],
        [504, 'verify_timeout'],
        [409, 'banned'],
        [503, 'busy']
    ] as const)('加入失败（%i %s）写进 joining.error', async (status, kind) => {
        const h = harness();
        h.api.lookup.mockResolvedValue(channelEntry(OWNER));
        h.api.join.mockRejectedValue(
            new GroupChannelApiError(status, kind, kind, 'failed')
        );
        const result = h.controller.join(GROUP);
        await expect(result).rejects.toMatchObject({
            kind,
            code: kind
        });
        expect(useGroupChannelStore.getState().joining).toEqual({
            groupId: GROUP,
            status: 'verifying',
            error: kind
        });
    });
});

describe('open / close：快照、事件长轮询与心跳', () => {
    it('open 取快照并开始长轮询；事件与在线名单应用到 store，close 后停', async () => {
        const h = harness();
        h.api.snapshot.mockResolvedValue(
            snapshot({ recent: [message(1)], eventSeq: 1 })
        );
        h.api.events.mockResolvedValueOnce({
            events: [messageEvent(2, message(2))],
            present: [present(ME), present(OTHER)],
            eventSeq: 2
        });
        const opened = await h.controller.open(GROUP);
        expect(opened.channel.groupId).toBe(GROUP);
        await flush();

        expect(h.api.events).toHaveBeenCalledTimes(1);
        expect(h.api.events).toHaveBeenCalledWith(
            GROUP,
            { since: 1, waitSeconds: 12 },
            'p_token'
        );
        const active = useGroupChannelStore.getState().active;
        expect(active?.order).toEqual([1, 2]);
        expect(active?.present).toHaveLength(2);

        h.controller.close();
        expect(useGroupChannelStore.getState().active).toBeNull();
        await h.clock.advance(10_000);
        expect(h.api.events).toHaveBeenCalledTimes(1);
    });

    it('message_update 覆盖旧消息；channel_updated 重新取快照', async () => {
        const h = harness();
        h.api.snapshot.mockResolvedValueOnce(snapshot());
        h.api.events.mockResolvedValueOnce({
            events: [
                {
                    seq: 4,
                    atMs: 1,
                    type: 'message_update',
                    message: message(3, { text: '改过的', removed: 'recalled' })
                },
                { seq: 5, atMs: 1, type: 'channel_updated' }
            ],
            present: [present(ME)],
            eventSeq: 5
        });
        h.api.snapshot.mockResolvedValueOnce(
            snapshot({ channel: channelInfo({ title: '新名字' }) })
        );
        await h.controller.open(GROUP);
        await flush();

        const active = useGroupChannelStore.getState().active;
        expect(active?.messages[3].text).toBe('改过的');
        expect(active?.messages[3].removed).toBe('recalled');
        expect(h.api.snapshot).toHaveBeenCalledTimes(2);
        expect(active?.snapshot?.channel.title).toBe('新名字');
    });

    it('长轮询在飞时不再发心跳；轮询出错退避期间才发', async () => {
        const hanging = harness();
        hanging.api.events.mockReturnValue(new Promise(() => undefined));
        await hanging.controller.open(GROUP);
        await flush();
        await hanging.clock.advance(GROUP_CHANNEL_PING_INTERVAL_MS + 5_000);
        expect(hanging.api.events).toHaveBeenCalledTimes(1);
        expect(hanging.api.ping).not.toHaveBeenCalled();

        const failing = harness();
        failing.api.events.mockRejectedValue(
            new GroupChannelApiError(0, 'network', null, 'offline')
        );
        await failing.controller.open(GROUP);
        await flush();
        await failing.clock.advance(GROUP_CHANNEL_PING_INTERVAL_MS * 2);
        expect(failing.api.ping).toHaveBeenCalled();
    });

    it('切换账号后停掉轮询并清空会话状态', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        await flush();
        expect(h.api.events).toHaveBeenCalledTimes(1);

        h.setIdentity({ userId: OTHER, displayName: '别人', avatarUrl: '' });
        h.controller.handleIdentityChange();
        expect(useGroupChannelStore.getState().active).toBeNull();
        expect(useGroupChannelStore.getState().list).toBeNull();
        await h.clock.advance(10_000);
        expect(h.api.events).toHaveBeenCalledTimes(1);
    });
});

describe('聊天、已读、更早的消息与导出', () => {
    it('sendMessage 去掉首尾空白并把返回的消息放进 store', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.sendMessage.mockResolvedValue({ message: message(7) });
        await h.controller.sendMessage('  你好  ', {
            replyTo: 3,
            mentions: ['usr_a']
        });
        expect(h.api.sendMessage).toHaveBeenCalledWith(
            GROUP,
            { text: '你好', replyTo: 3, mentions: ['usr_a'] },
            'p_token'
        );
        expect(
            useGroupChannelStore.getState().active?.messages[7]
        ).toBeDefined();
    });

    it('sendImage 先压缩再上传；没打开频道时失败', async () => {
        const h = harness();
        await expect(
            h.controller.sendImage(new Blob(['x']))
        ).rejects.toMatchObject({ kind: 'not_found' });
        await h.controller.open(GROUP);
        h.api.sendImage.mockResolvedValue({
            message: message(8, { kind: 'image', text: '' })
        });
        await h.controller.sendImage(new Blob(['x']));
        expect(h.api.sendImage).toHaveBeenCalledWith(
            GROUP,
            { dataBase64: 'AAA', mime: 'image/webp', width: 10, height: 20 },
            'p_token'
        );
        expect(
            useGroupChannelStore.getState().active?.messages[8]
        ).toBeDefined();
    });

    it('markRead 默认用本地最新一条消息，并更新未读数', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.markRead.mockResolvedValue({ unread: 0 });
        await h.controller.markRead();
        expect(h.api.markRead).toHaveBeenCalledWith(GROUP, 3, 'p_token');
        const active = useGroupChannelStore.getState().active;
        expect(active?.unread).toBe(0);
        expect(active?.snapshot?.me.lastReadSeq).toBe(3);
    });

    it('loadOlder 取更早的一页；满页时仍可继续加载', async () => {
        const h = harness();
        h.api.snapshot.mockResolvedValue(
            snapshot({ recent: [message(60), message(61)], eventSeq: 61 })
        );
        await h.controller.open(GROUP);

        const fullPage = Array.from({ length: 50 }, (_, index) =>
            message(index + 10)
        );
        h.api.messages.mockResolvedValueOnce(fullPage);
        await h.controller.loadOlder();
        expect(h.api.messages).toHaveBeenCalledWith(
            GROUP,
            { before: 60, limit: 50 },
            'p_token'
        );
        let active = useGroupChannelStore.getState().active;
        expect(active?.order[0]).toBe(10);
        expect(active?.order[active.order.length - 1]).toBe(61);
        expect(active?.hasOlder).toBe(true);
        expect(active?.loadingOlder).toBe(false);

        h.api.messages.mockResolvedValueOnce(
            Array.from({ length: 9 }, (_, index) => message(index + 1))
        );
        await h.controller.loadOlder();
        active = useGroupChannelStore.getState().active;
        expect(active?.order[0]).toBe(1);
        // 已经到第 1 条：没有更早的了
        expect(active?.hasOlder).toBe(false);

        // 到头之后不再发请求
        h.api.messages.mockClear();
        await h.controller.loadOlder();
        expect(h.api.messages).not.toHaveBeenCalled();
    });

    it('toggleReaction 缺省按当前状态取反', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.toggleReaction.mockResolvedValue({
            message: message(3, { reactions: { heart: [ME] } })
        });
        await h.controller.toggleReaction(3, 'heart');
        expect(h.api.toggleReaction).toHaveBeenCalledWith(
            GROUP,
            3,
            { emoji: 'heart', on: true },
            'p_token'
        );
        await h.controller.toggleReaction(3, 'heart');
        expect(h.api.toggleReaction).toHaveBeenLastCalledWith(
            GROUP,
            3,
            { emoji: 'heart', on: false },
            'p_token'
        );
    });

    it('exportAll 分页取完全部消息', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.exportMessages
            .mockResolvedValueOnce({
                messages: [message(1), message(2)],
                lastSeq: 4,
                hasMore: true
            })
            .mockResolvedValueOnce({
                messages: [message(3), message(4)],
                lastSeq: 4,
                hasMore: false
            });
        const all = await h.controller.exportAll();
        expect(all.map((entry) => entry.seq)).toEqual([1, 2, 3, 4]);
        expect(h.api.exportMessages).toHaveBeenNthCalledWith(
            1,
            GROUP,
            { afterSeq: 0, limit: 500 },
            'p_token'
        );
        expect(h.api.exportMessages).toHaveBeenNthCalledWith(
            2,
            GROUP,
            { afterSeq: 2, limit: 500 },
            'p_token'
        );
    });

    it('exportAll 遇到不前进的响应就停（不会死循环），重复的 seq 只留一条', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.exportMessages.mockResolvedValue({
            messages: [message(1)],
            lastSeq: 1,
            hasMore: true
        });
        const all = await h.controller.exportAll();
        expect(all).toHaveLength(1);
        expect(h.api.exportMessages).toHaveBeenCalledTimes(2);
    });

    it('管理操作：置顶 / 改设置 / 禁言 / 封禁', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.setPinned.mockResolvedValue({
            channel: channelInfo({ pinned: [3, 2] })
        });
        await h.controller.setPinned([3, 2, 3]);
        expect(h.api.setPinned).toHaveBeenCalledWith(GROUP, [3, 2], 'p_token');
        expect(
            useGroupChannelStore.getState().active?.snapshot?.channel.pinned
        ).toEqual([3, 2]);

        h.api.updateChannel.mockResolvedValue({
            channel: channelInfo({ title: '新名字' })
        });
        await h.controller.updateChannel({ title: '  新名字  ' });
        expect(h.api.updateChannel).toHaveBeenCalledWith(
            GROUP,
            { title: '新名字' },
            'p_token'
        );
        expect(
            useGroupChannelStore.getState().active?.snapshot?.channel.title
        ).toBe('新名字');

        await h.controller.mute(OTHER, 30);
        expect(h.api.mute).toHaveBeenCalledWith(GROUP, OTHER, 30, 'p_token');
        await h.controller.unmute(OTHER);
        await h.controller.ban(OTHER, '刷屏');
        expect(h.api.ban).toHaveBeenCalledWith(GROUP, OTHER, '刷屏', 'p_token');
        await h.controller.unban(OTHER);
    });

    it('改设置：verifyRequired 原样进请求体，频道信息更新为新值', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.updateChannel.mockResolvedValue({
            channel: channelInfo({ title: '新名字', verifyRequired: true })
        });
        await h.controller.updateChannel({
            title: '  新名字  ',
            verifyRequired: true
        });
        expect(h.api.updateChannel).toHaveBeenCalledWith(
            GROUP,
            { title: '新名字', verifyRequired: true },
            'p_token'
        );
        expect(
            useGroupChannelStore.getState().active?.snapshot?.channel
                .verifyRequired
        ).toBe(true);
    });

    it('改设置：服务器回的频道没带 verifyRequired 时按刚提交的值记', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.updateChannel.mockResolvedValue({ channel: channelInfo() });
        await h.controller.updateChannel({ verifyRequired: true });
        expect(h.api.updateChannel).toHaveBeenCalledWith(
            GROUP,
            { verifyRequired: true },
            'p_token'
        );
        expect(
            useGroupChannelStore.getState().active?.snapshot?.channel
                .verifyRequired
        ).toBe(true);
    });

    it('改设置：没传 verifyRequired 就不进请求体，服务器回的值原样进 store', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.updateChannel.mockResolvedValue({
            channel: channelInfo({ verifyRequired: true })
        });
        await h.controller.updateChannel({ title: '新名字' });
        expect(h.api.updateChannel).toHaveBeenCalledWith(
            GROUP,
            { title: '新名字' },
            'p_token'
        );
        expect(
            useGroupChannelStore.getState().active?.snapshot?.channel
                .verifyRequired
        ).toBe(true);
    });

    it('发送失败时抛带错误码的异常（界面据此弹提示）', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.sendMessage.mockRejectedValue(
            new GroupChannelApiError(429, 'rate_limited', null, 'slow down')
        );
        const error = await h.controller
            .sendMessage('你好')
            .catch((caught: unknown) => caught);
        expect(isGroupChannelApiError(error)).toBe(true);
        expect((error as GroupChannelApiError).code).toBe('rate_limited');
        expect(groupChannelApiErrorCode(error)).toBe('rate_limited');
    });
});

describe('核实人处理（收件箱里的 group_verify）', () => {
    it('普通成员：isMember 为真，其余为假，roleIds 原样带回', async () => {
        const h = harness();
        h.emitInbox([verifyItem()]);
        await flush();
        await flush();
        expect(h.vrchat.groupMemberRoleIdsGet).toHaveBeenCalledWith({
            groupId: GROUP,
            userId: OTHER
        });
        expect(h.api.submitVerify).toHaveBeenCalledWith(
            {
                requestId: 'req_1',
                groupId: GROUP,
                targetUserId: OTHER,
                isMember: true,
                isOwner: false,
                isManager: false,
                roleIds: ['role_member']
            },
            'p_token'
        );
    });

    it('管理身份组 → isManager；群主 → isOwner', async () => {
        const manager = harness();
        manager.vrchat.groupMemberRoleIdsGet.mockResolvedValue([
            'role_member',
            'role_mod'
        ]);
        manager.emitInbox([verifyItem({ request_id: 'req_manager' })]);
        await flush();
        await flush();
        expect(manager.api.submitVerify).toHaveBeenCalledWith(
            expect.objectContaining({ isManager: true, isOwner: false }),
            'p_token'
        );

        const owner = harness();
        owner.vrchat.groupGet.mockResolvedValue(
            ok({ id: GROUP, ownerId: OTHER, name: '群' })
        );
        owner.emitInbox([verifyItem({ request_id: 'req_owner' })]);
        await flush();
        await flush();
        expect(owner.api.submitVerify).toHaveBeenCalledWith(
            expect.objectContaining({ isOwner: true, isMember: true }),
            'p_token'
        );
    });

    it('确认不是成员（绑定返回 null）：立刻提交 isMember = false', async () => {
        const h = harness();
        // Rust 侧现在只有确认的 404 才返回 null，所以这个 null 可信，直接下结论
        h.vrchat.groupMemberRoleIdsGet.mockResolvedValue(null);
        h.emitInbox([verifyItem()]);
        await flush();
        await flush();
        expect(h.vrchat.groupRolesGet).not.toHaveBeenCalled();
        expect(h.vrchat.groupGet).not.toHaveBeenCalled();
        expect(h.api.submitVerify).toHaveBeenCalledWith(
            {
                requestId: 'req_1',
                groupId: GROUP,
                targetUserId: OTHER,
                isMember: false,
                isOwner: false,
                isManager: false,
                roleIds: []
            },
            'p_token'
        );
    });

    it('过期的条目、目标是自己的条目、重复的请求都不处理', async () => {
        const h = harness();
        h.emitInbox([
            verifyItem({ request_id: 'req_stale', expires_at: 900 }),
            verifyItem({ request_id: 'req_self', target_user_id: ME }),
            { id: 'inv_1', kind: 'channel', channel_id: 'chan_1' },
            verifyItem({ request_id: 'req_dup' })
        ]);
        await flush();
        await flush();
        expect(h.api.submitVerify).toHaveBeenCalledTimes(1);

        // 同一条再来一次（长轮询会重复下发）不再处理
        h.emitInbox([verifyItem({ request_id: 'req_dup' })]);
        await flush();
        await flush();
        expect(h.api.submitVerify).toHaveBeenCalledTimes(1);
        expect(h.vrchat.groupMemberRoleIdsGet).toHaveBeenCalledTimes(1);
    });

    it('没有当前身份时什么都不做', async () => {
        const h = harness({ identity: null });
        h.emitInbox([verifyItem()]);
        await flush();
        await flush();
        expect(h.vrchat.groupMemberRoleIdsGet).not.toHaveBeenCalled();
        expect(h.api.submitVerify).not.toHaveBeenCalled();
    });

    it('VRChat 查询失败只记日志，不提交、不抛异常', async () => {
        const h = harness();
        h.vrchat.groupMemberRoleIdsGet.mockRejectedValue(new Error('offline'));
        h.emitInbox([verifyItem()]);
        await flush();
        await flush();
        expect(h.api.submitVerify).not.toHaveBeenCalled();
    });

    it('查 VRChat 超过时限就放弃这一次', async () => {
        const h = harness();
        h.vrchat.groupMemberRoleIdsGet.mockReturnValue(
            new Promise(() => undefined)
        );
        h.emitInbox([verifyItem()]);
        await flush();
        await h.clock.advance(GROUP_CHANNEL_VERIFY_TIMEOUT_MS + 1_000);
        expect(h.api.submitVerify).not.toHaveBeenCalled();
    });

    it('卸载后不再处理收件箱条目', async () => {
        const h = harness();
        h.controller.dispose();
        h.emitInbox([verifyItem()]);
        await flush();
        await flush();
        expect(h.api.submitVerify).not.toHaveBeenCalled();
        expect(h.inboxListeners.size).toBe(0);
    });

    it('默认接在频道 store 的收件箱上，且不改动频道自己的条目', async () => {
        const h = harness({ realInbox: true });
        const channelInvite: ChannelInvite = {
            id: 'inv_1',
            kind: 'channel',
            channel_id: 'chan_1',
            title: '好友的频道',
            from_user_id: OTHER,
            from_display_name: '别人',
            from_avatar_url: '',
            created_at: 1000,
            expires_at: 2000
        };
        // 收件箱是新旧共用的接口：`group_verify` 条目和频道邀请混在同一个数组里
        const items = [channelInvite, verifyItem()];
        useChannelStore
            .getState()
            .setInvites(items as unknown as InboxInvite[]);
        await flush();
        await flush();

        expect(h.api.submitVerify).toHaveBeenCalledTimes(1);
        // 频道自己的收件箱内容原样保留
        expect(useChannelStore.getState().invites).toEqual(items);

        h.controller.dispose();
        useChannelStore
            .getState()
            .setInvites([
                verifyItem({ request_id: 'req_after' })
            ] as unknown as InboxInvite[]);
        await flush();
        await flush();
        expect(h.api.submitVerify).toHaveBeenCalledTimes(1);
    });
});

describe('凭证：必须带频道的 party_token', () => {
    it('拿不到 party_token 时失败 presence_disabled，且一个请求都不发', async () => {
        const h = harness({ credential: null });
        await expect(h.controller.open(GROUP)).rejects.toMatchObject({
            kind: 'presence_disabled',
            code: 'presence_disabled'
        });
        expect(h.api.snapshot).not.toHaveBeenCalled();

        // 加入：joining.error 同样是 presence_disabled
        await expect(h.controller.join(GROUP)).rejects.toMatchObject({
            kind: 'presence_disabled'
        });
        expect(useGroupChannelStore.getState().joining).toEqual({
            groupId: GROUP,
            status: 'joining',
            error: 'presence_disabled'
        });
        expect(h.api.lookup).not.toHaveBeenCalled();

        // lookup 是后台查询：只记日志，返回空对象
        await expect(h.controller.lookup([GROUP])).resolves.toEqual({});
        expect(h.api.lookup).not.toHaveBeenCalled();
    });

    it('拿到凭证时每个请求都带上它', async () => {
        const h = harness({ credential: 'p_from_channel' });
        await h.controller.open(GROUP);
        await flush();
        expect(h.api.snapshot).toHaveBeenCalledWith(GROUP, 'p_from_channel');
        expect(h.api.events).toHaveBeenCalledWith(
            GROUP,
            { since: 3, waitSeconds: 12 },
            'p_from_channel'
        );
    });
});

describe('reverify_required：核实过期时自动重新加入', () => {
    function existingEntry(createdByUserId: string) {
        return {
            [GROUP]: {
                exists: true as const,
                title: '频道',
                groupName: '群',
                groupIconUrl: null,
                createdByUserId,
                memberCount: 2,
                joined: true
            }
        };
    }

    const reverifyError = () =>
        new GroupChannelApiError(
            403,
            'reverify_required',
            'reverify_required',
            'verification expired'
        );

    it('单个请求：重新加入成功后把原请求重试一次', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.lookup.mockResolvedValue(existingEntry(OWNER));
        h.api.sendMessage
            .mockRejectedValueOnce(reverifyError())
            .mockResolvedValueOnce({ message: message(7) });

        await h.controller.sendMessage('你好');

        expect(h.api.join).toHaveBeenCalledTimes(1);
        expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
        expect(
            useGroupChannelStore.getState().active?.messages[7]
        ).toBeDefined();
    });

    it('重新加入失败：把加入的错误抛出去，原请求不再重试', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.lookup.mockResolvedValue(existingEntry(OWNER));
        h.api.sendMessage.mockRejectedValue(reverifyError());
        h.api.join.mockRejectedValue(
            new GroupChannelApiError(
                503,
                'verify_unavailable',
                'verify_unavailable',
                'no witness'
            )
        );

        await expect(h.controller.sendMessage('你好')).rejects.toMatchObject({
            kind: 'verify_unavailable'
        });
        expect(h.api.sendMessage).toHaveBeenCalledTimes(1);
        expect(h.api.join).toHaveBeenCalledTimes(1);
        expect(useGroupChannelStore.getState().joining?.error).toBe(
            'verify_unavailable'
        );
    });

    it('重试只做一次：重试仍然过期就把错误抛出去（不会死循环）', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.lookup.mockResolvedValue(existingEntry(OWNER));
        h.api.sendMessage.mockRejectedValue(reverifyError());

        await expect(h.controller.sendMessage('你好')).rejects.toMatchObject({
            kind: 'reverify_required'
        });
        expect(h.api.sendMessage).toHaveBeenCalledTimes(2);
        expect(h.api.join).toHaveBeenCalledTimes(1);
    });

    it('加入本身不重试', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(existingEntry(OWNER));
        h.api.join.mockRejectedValue(reverifyError());

        await expect(h.controller.join(GROUP)).rejects.toMatchObject({
            kind: 'reverify_required'
        });
        expect(h.api.join).toHaveBeenCalledTimes(1);
    });

    it('长轮询：暂停 → 重新加入 → 恢复轮询', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(existingEntry(OWNER));
        h.api.events
            .mockRejectedValueOnce(reverifyError())
            .mockResolvedValueOnce({
                events: [messageEvent(2, message(2))],
                present: [present(ME)],
                eventSeq: 2
            });

        await h.controller.open(GROUP);
        await flush();
        await flush();

        expect(h.api.join).toHaveBeenCalledTimes(1);
        expect(h.api.events).toHaveBeenCalledTimes(2);
        expect(
            useGroupChannelStore.getState().active?.messages[2]
        ).toBeDefined();
    });

    it('长轮询：重新加入失败 → 退避后再试一次；加入成功但仍过期 → 不重复 join', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(existingEntry(OWNER));
        h.api.events.mockRejectedValue(reverifyError());
        h.api.join.mockRejectedValue(
            new GroupChannelApiError(
                504,
                'verify_timeout',
                'verify_timeout',
                'timeout'
            )
        );

        await h.controller.open(GROUP);
        await flush();
        await flush();
        expect(h.api.join).toHaveBeenCalledTimes(1);

        // 重新加入失败（网络抖动 / 暂时没有核实人）：闸门放回去，退避之后还会再试一次 ——
        // 一次失败不该让频道一直卡在「核实过期」直到被关掉重开。
        await h.clock.advance(2000);
        expect(h.api.join).toHaveBeenCalledTimes(2);

        // 加入成功但下一个请求仍说核实过期：同一轮失败里不再重复 join
        // （否则 join + 立刻再轮询会变成风暴），只按退避继续轮询。
        h.api.join.mockResolvedValue(snapshot());
        await h.clock.advance(3000);
        expect(h.api.join).toHaveBeenCalledTimes(3);
        await h.clock.advance(10_000);
        expect(h.api.join).toHaveBeenCalledTimes(3);
    });
});

describe('open：每次打开都重新核对创建者是否仍是群主', () => {
    it('创建者已经不是群主 → 拒绝打开（creator_not_owner），不建会话、不轮询', async () => {
        const h = harness();
        h.vrchat.groupGet.mockResolvedValue(
            ok({ id: GROUP, ownerId: 'usr_someone_else', name: '群' })
        );

        await expect(h.controller.open(GROUP)).rejects.toMatchObject({
            kind: 'creator_not_owner'
        });
        expect(useGroupChannelStore.getState().active).toBeNull();
        await flush();
        expect(h.api.events).not.toHaveBeenCalled();
    });

    it('我是创建者但已经不是群主 → 同样拒绝', async () => {
        const h = harness();
        h.api.snapshot.mockResolvedValue(
            snapshot({ channel: channelInfo({ createdByUserId: ME }) })
        );
        h.vrchat.groupGet.mockResolvedValue(
            ok({ id: GROUP, ownerId: OWNER, name: '群' })
        );

        await expect(h.controller.open(GROUP)).rejects.toMatchObject({
            kind: 'creator_not_owner'
        });
        expect(useGroupChannelStore.getState().active).toBeNull();
    });

    it('VRChat 查不到群组 → 不打开', async () => {
        const h = harness();
        h.vrchat.groupGet.mockResolvedValue({
            status: 404,
            data: '{"error":{"message":"not found"}}'
        });
        await expect(h.controller.open(GROUP)).rejects.toMatchObject({
            kind: 'not_found'
        });
        expect(useGroupChannelStore.getState().active).toBeNull();
    });

    it('创建者仍是群主 → 正常打开并开始轮询', async () => {
        const h = harness();
        const opened = await h.controller.open(GROUP);
        expect(opened.channel.groupId).toBe(GROUP);
        expect(h.vrchat.groupGet).toHaveBeenCalledWith({ groupId: GROUP });
        await flush();
        expect(h.api.events).toHaveBeenCalledTimes(1);
    });
});

describe('refreshList：分页拉全 + reverifyRequired', () => {
    it('翻页到 hasMore 为 false，合并成一整份列表', async () => {
        const h = harness();
        h.api.list
            .mockResolvedValueOnce({
                channels: [listItem('grp_1')],
                total: 3,
                hasMore: true
            })
            .mockResolvedValueOnce({
                channels: [listItem('grp_2'), listItem('grp_3')],
                total: 3,
                hasMore: false
            });

        await h.controller.refreshList();

        expect(h.api.list).toHaveBeenNthCalledWith(
            1,
            { offset: 0, limit: 200 },
            'p_token'
        );
        expect(h.api.list).toHaveBeenNthCalledWith(
            2,
            { offset: 1, limit: 200 },
            'p_token'
        );
        expect(
            useGroupChannelStore.getState().list?.map((item) => item.groupId)
        ).toEqual(['grp_1', 'grp_2', 'grp_3']);
    });

    it('服务端一直说还有下一页时最多翻 50 页', async () => {
        const h = harness();
        h.api.list.mockResolvedValue({
            channels: [listItem('grp_x')],
            total: 9999,
            hasMore: true
        });
        await h.controller.refreshList();
        expect(h.api.list).toHaveBeenCalledTimes(50);
    });

    it('reverifyRequired 从列表与查询结果里都能读到', async () => {
        const h = harness();
        h.api.list.mockResolvedValue({
            channels: [{ ...listItem('grp_1'), reverifyRequired: true }],
            total: 1,
            hasMore: false
        });
        h.api.lookup.mockResolvedValue({
            grp_2: {
                exists: true,
                title: '频道',
                groupName: '群',
                groupIconUrl: null,
                createdByUserId: OWNER,
                memberCount: 2,
                joined: false,
                reverifyRequired: true
            }
        });

        await h.controller.refreshList();
        await h.controller.lookup(['grp_2']);

        const state = useGroupChannelStore.getState();
        expect(selectListItem(state, 'grp_1')?.reverifyRequired).toBe(true);
        expect(selectReverifyRequired(state, 'grp_1')).toBe(true);
        expect(selectReverifyRequired(state, 'grp_2')).toBe(true);
        expect(selectReverifyRequired(state, 'grp_3')).toBe(false);
    });
});

describe('导出与图片缓存的收尾', () => {
    it('翻到页数上限还没完时报 export_truncated，而不是悄悄给半份', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.exportMessages.mockResolvedValue({
            messages: [message(1)],
            lastSeq: 1,
            hasMore: true
        });
        // 每页只有一条且一直说还有：第二条不前进 → 停；这里让游标一直前进
        let seq = 0;
        h.api.exportMessages.mockImplementation(async () => {
            seq += 1;
            return {
                messages: [message(seq)],
                lastSeq: seq,
                hasMore: true
            };
        });
        await expect(h.controller.exportAll()).rejects.toMatchObject({
            kind: 'export_truncated'
        });
        expect(h.api.exportMessages).toHaveBeenCalledTimes(400);
    });

    it('关闭频道会清掉群组频道的图片缓存（不会留给下一个会话）', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        await h.controller.loadImage('img_a');
        expect(h.api.loadImage).toHaveBeenCalledTimes(1);

        h.controller.close();
        await h.controller.open(GROUP);
        await h.controller.loadImage('img_a');
        expect(h.api.loadImage).toHaveBeenCalledTimes(2);
    });
});

describe('lookup：失败原因写进 store（界面不再无限转圈）', () => {
    it('没聚焦账号 → no_account，一个请求都不发', async () => {
        const h = harness({ identity: null });
        await expect(h.controller.lookup([GROUP])).resolves.toEqual({});
        expect(h.api.lookup).not.toHaveBeenCalled();
        const state = useGroupChannelStore.getState();
        expect(selectLookupStatus(state, GROUP)).toBe('error');
        expect(selectLookupFailure(state, GROUP)).toBe('no_account');
    });

    it('没配卡密 → not_configured', async () => {
        const h = harness({ license: false });
        await h.controller.lookup([GROUP]);
        expect(h.api.lookup).not.toHaveBeenCalled();
        expect(
            selectLookupFailure(useGroupChannelStore.getState(), GROUP)
        ).toBe('not_configured');
    });

    it('拿不到 party_token → presence_disabled', async () => {
        const h = harness({ credential: null });
        await expect(h.controller.lookup([GROUP])).resolves.toEqual({});
        expect(h.api.lookup).not.toHaveBeenCalled();
        expect(
            selectLookupFailure(useGroupChannelStore.getState(), GROUP)
        ).toBe('presence_disabled');
    });

    it('请求失败：记下错误码（网络 / 凭证失效保留原样，认不出的记 unknown）', async () => {
        const h = harness();
        h.api.lookup.mockRejectedValueOnce(
            new GroupChannelApiError(0, 'network', null, 'offline')
        );
        await h.controller.lookup([GROUP]);
        expect(
            selectLookupFailure(useGroupChannelStore.getState(), GROUP)
        ).toBe('network');

        // party_token 刚被心跳轮换：401 不能被抹成「请先登录」，界面要能自动重试
        h.api.lookup.mockRejectedValueOnce(
            new GroupChannelApiError(401, 'unauthorized', null, 'rotated')
        );
        await h.controller.lookup([GROUP]);
        expect(
            selectLookupFailure(useGroupChannelStore.getState(), GROUP)
        ).toBe('unauthorized');

        h.api.lookup.mockRejectedValueOnce(new Error('boom'));
        await h.controller.lookup([GROUP]);
        expect(
            selectLookupFailure(useGroupChannelStore.getState(), GROUP)
        ).toBe('unknown');
    });

    it('请求在飞时是 loading；成功后清掉状态与原因并写入结果', async () => {
        const h = harness();
        let release: (value: Record<string, LookupEntry>) => void = () =>
            undefined;
        h.api.lookup.mockReturnValueOnce(
            new Promise((resolve) => {
                release = resolve;
            })
        );

        const pending = h.controller.lookup([GROUP]);
        expect(selectLookupStatus(useGroupChannelStore.getState(), GROUP)).toBe(
            'loading'
        );

        release({ [GROUP]: { exists: false } });
        await pending;

        const state = useGroupChannelStore.getState();
        expect(selectLookupStatus(state, GROUP)).toBeNull();
        expect(selectLookupFailure(state, GROUP)).toBeNull();
        expect(state.lookup[GROUP]).toEqual({ exists: false });
    });

    it('失败之后重新查成功：原因清掉', async () => {
        const h = harness();
        h.api.lookup.mockRejectedValueOnce(
            new GroupChannelApiError(0, 'network', null, 'offline')
        );
        await h.controller.lookup([GROUP]);
        expect(
            selectLookupFailure(useGroupChannelStore.getState(), GROUP)
        ).toBe('network');

        h.api.lookup.mockResolvedValueOnce({ [GROUP]: { exists: false } });
        await h.controller.lookup([GROUP]);
        const state = useGroupChannelStore.getState();
        expect(selectLookupFailure(state, GROUP)).toBeNull();
        expect(selectLookupStatus(state, GROUP)).toBeNull();
        expect(state.lookup[GROUP]).toEqual({ exists: false });
    });
});

describe('open：我的成员资料没有昵称时补 join 一次', () => {
    function joinedEntry() {
        return {
            [GROUP]: {
                exists: true as const,
                title: '频道',
                groupName: '群',
                groupIconUrl: null,
                createdByUserId: OWNER,
                memberCount: 2,
                joined: true
            }
        };
    }

    function selfPresent(displayName: string, avatarUrl: string | null = null) {
        return {
            userId: ME,
            displayName,
            avatarUrl,
            role: 'member' as const
        };
    }

    it('昵称就是用户 id（界面显示「群主 usr_…」）→ join 一次并换上新的昵称', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(joinedEntry());
        h.api.snapshot.mockResolvedValue(
            snapshot({ present: [selfPresent(ME)] })
        );
        h.api.join.mockResolvedValue(
            snapshot({ present: [selfPresent('阿七', 'https://avatar')] })
        );

        const opened = await h.controller.open(GROUP);

        expect(h.api.join).toHaveBeenCalledTimes(1);
        expect(opened.present[0].displayName).toBe('阿七');
        expect(opened.present[0].avatarUrl).toBe('https://avatar');
        expect(
            useGroupChannelStore.getState().active?.present[0].displayName
        ).toBe('阿七');
    });

    it('昵称是空串 → 同样补一次', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(joinedEntry());
        h.api.snapshot.mockResolvedValue(
            snapshot({ present: [selfPresent('')] })
        );
        h.api.join.mockResolvedValue(
            snapshot({ present: [selfPresent('阿七')] })
        );

        await h.controller.open(GROUP);
        expect(h.api.join).toHaveBeenCalledTimes(1);
    });

    it('我不在 present 里（按 me 推出来的资料没有昵称）→ 也补一次', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(joinedEntry());
        h.api.snapshot.mockResolvedValue(
            snapshot({ present: [present(OTHER)] })
        );
        h.api.join.mockResolvedValue(
            snapshot({ present: [selfPresent('阿七')] })
        );

        await h.controller.open(GROUP);
        expect(h.api.join).toHaveBeenCalledTimes(1);
    });

    it('不会循环：同一个群里最多补一次', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(joinedEntry());
        h.api.snapshot.mockResolvedValue(
            snapshot({ present: [selfPresent(ME)] })
        );
        h.api.join.mockResolvedValue(
            snapshot({ present: [selfPresent('阿七')] })
        );

        await h.controller.open(GROUP);
        await h.controller.open(GROUP);
        expect(h.api.join).toHaveBeenCalledTimes(1);
    });

    it('昵称正常时不 join', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        expect(h.api.join).not.toHaveBeenCalled();
        expect(h.api.lookup).not.toHaveBeenCalled();
    });

    it('补报失败不影响打开频道，也不把错误留在 joining 上', async () => {
        const h = harness();
        h.api.lookup.mockResolvedValue(joinedEntry());
        h.api.snapshot.mockResolvedValue(
            snapshot({ present: [selfPresent(ME)] })
        );
        h.api.join.mockRejectedValue(
            new GroupChannelApiError(
                504,
                'verify_timeout',
                'verify_timeout',
                'x'
            )
        );

        const opened = await h.controller.open(GROUP);
        expect(opened.channel.groupId).toBe(GROUP);
        expect(useGroupChannelStore.getState().active?.groupId).toBe(GROUP);
        expect(useGroupChannelStore.getState().joining).toBeNull();
    });
});

describe('成员身份没了（banned / not_a_member）：拆掉会话，不再重试', () => {
    it('长轮询说 banned：拆掉会话并记下原因，之后不再轮询', async () => {
        const h = harness();
        h.api.events.mockRejectedValue(
            new GroupChannelApiError(409, 'banned', 'banned', 'banned')
        );

        await h.controller.open(GROUP);
        await flush();
        await flush();

        expect(useGroupChannelStore.getState().active).toBeNull();
        expect(useGroupChannelStore.getState().sessionError).toEqual({
            groupId: GROUP,
            code: 'banned'
        });
        const polls = h.api.events.mock.calls.length;
        await h.clock.advance(60_000);
        expect(h.api.events.mock.calls.length).toBe(polls);
        expect(h.api.ping).not.toHaveBeenCalled();
    });

    it('发消息时被移出频道（not_a_member）：同样拆掉会话', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.sendMessage.mockRejectedValue(
            new GroupChannelApiError(
                403,
                'not_a_member',
                'not_a_member',
                'gone'
            )
        );

        await expect(h.controller.sendMessage('你好')).rejects.toMatchObject({
            kind: 'not_a_member'
        });
        expect(useGroupChannelStore.getState().active).toBeNull();
        expect(useGroupChannelStore.getState().sessionError?.code).toBe(
            'not_a_member'
        );
    });

    it('403 明说成员没了（member_gone）：拆掉会话', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.sendMessage.mockRejectedValue(
            new GroupChannelApiError(403, 'forbidden', 'member_gone', 'gone')
        );

        await expect(h.controller.sendMessage('你好')).rejects.toMatchObject({
            kind: 'forbidden'
        });
        expect(useGroupChannelStore.getState().active).toBeNull();
        expect(useGroupChannelStore.getState().sessionError?.code).toBe(
            'forbidden'
        );
    });

    it('普通 403（只是这次没权限）：会话照常留着', async () => {
        const h = harness();
        await h.controller.open(GROUP);
        h.api.sendMessage.mockRejectedValue(
            new GroupChannelApiError(403, 'forbidden', null, 'not allowed')
        );

        await expect(h.controller.sendMessage('你好')).rejects.toMatchObject({
            kind: 'forbidden'
        });
        expect(useGroupChannelStore.getState().active?.groupId).toBe(GROUP);
        expect(useGroupChannelStore.getState().sessionError).toBeNull();
    });

    it('重新打开频道：终止原因清掉', async () => {
        const h = harness();
        h.api.events.mockRejectedValueOnce(
            new GroupChannelApiError(409, 'banned', 'banned', 'banned')
        );
        await h.controller.open(GROUP);
        await flush();
        await flush();
        expect(useGroupChannelStore.getState().sessionError?.code).toBe(
            'banned'
        );

        await h.controller.open(GROUP);
        expect(useGroupChannelStore.getState().sessionError).toBeNull();
        expect(useGroupChannelStore.getState().active?.groupId).toBe(GROUP);
    });
});

describe('邀请进入频道（约定 §9）', () => {
    /** 把提示与跳转换成假实现，翻译原样带回 key 与参数，方便断言。 */
    function inviteHarness() {
        const notify = vi.fn<(payload: GroupChannelNotifyPayload) => void>();
        const navigateTo = vi.fn<(path: string, state?: unknown) => void>();
        const h = harness({
            notify,
            navigateTo,
            translate: (key, values) =>
                values ? `${key} ${JSON.stringify(values)}` : key
        });
        return { h, notify, navigateTo };
    }

    it('inviteToChannel：成功返回 { ok: true }，带上 party_token', async () => {
        const h = harness();
        await expect(
            h.controller.inviteToChannel(GROUP, OTHER)
        ).resolves.toEqual({ ok: true });
        expect(h.api.inviteToChannel).toHaveBeenCalledWith(
            GROUP,
            OTHER,
            'p_token'
        );
    });

    it('inviteToChannel：各错误码原样交给界面翻译', async () => {
        const h = harness();
        const cases: Array<[number, GroupChannelApiErrorKind, string]> = [
            [404, 'target_offline', 'target_offline'],
            [409, 'target_outdated', 'target_outdated'],
            [409, 'target_banned', 'target_banned'],
            [404, 'not_found', 'not_found'],
            [403, 'forbidden', 'forbidden'],
            [403, 'muted', 'muted'],
            [429, 'rate_limited', 'rate_limited'],
            [503, 'busy', 'busy']
        ];
        for (const [status, kind, detail] of cases) {
            h.api.inviteToChannel.mockRejectedValueOnce(
                new GroupChannelApiError(status, kind, detail, 'invite failed')
            );
            const result = await h.controller.inviteToChannel(GROUP, OTHER);
            expect(result.ok).toBe(false);
            expect(result.ok === false && result.error.code).toBe(kind);
        }
    });

    it('inviteToChannel：拿不到 party_token 时失败 presence_disabled，且不发请求', async () => {
        const h = harness({ credential: null });
        const result = await h.controller.inviteToChannel(GROUP, OTHER);
        expect(result.ok).toBe(false);
        expect(result.ok === false && result.error.code).toBe(
            'presence_disabled'
        );
        expect(h.api.inviteToChannel).not.toHaveBeenCalled();
    });

    it('收件箱里的 group_channel_invite：弹提示（带 name / title）+「加入频道」按钮跳转', () => {
        const { h, notify, navigateTo } = inviteHarness();
        h.emitInbox([inviteItem()]);

        expect(notify).toHaveBeenCalledTimes(1);
        const payload = notify.mock.calls[0][0];
        expect(payload.type).toBe('info');
        expect(payload.title).toBe(
            'view.channel_group.invite_toast {"name":"别人","title":"摸鱼频道"}'
        );
        expect(payload.actions?.[0].label).toBe(
            'view.channel_group.state.join'
        );

        payload.actions?.[0].onClick();
        expect(navigateTo).toHaveBeenCalledWith('/channel/group/grp_1', {
            groupChannelInvite: true
        });
    });

    it('没有显示名时用 from_user_id', () => {
        const { h, notify } = inviteHarness();
        h.emitInbox([inviteItem({ from_display_name: '' })]);

        expect(notify.mock.calls[0][0].title).toContain('"name":"usr_other"');
    });

    it('同一个 id 只提示一次；过期的、不是发给我的条目不提示', () => {
        const { h, notify } = inviteHarness();
        h.emitInbox([inviteItem()]);
        // 长轮询会把同一条再下发一遍
        h.emitInbox([inviteItem()]);
        expect(notify).toHaveBeenCalledTimes(1);

        h.emitInbox([
            inviteItem({ id: 'gci_expired', expires_at: 900 }),
            inviteItem({ id: 'gci_other', to_user_id: OTHER }),
            { id: 'inv_1', kind: 'channel', channel_id: 'chan_1' }
        ]);
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it('没有当前身份时什么都不做', () => {
        const notify = vi.fn<(payload: GroupChannelNotifyPayload) => void>();
        const h = harness({ identity: null, notify });
        h.emitInbox([inviteItem()]);
        expect(notify).not.toHaveBeenCalled();
    });

    it('dispose 后去重记录清空：重新挂载后同一条会再提示一次', () => {
        const { h, notify } = inviteHarness();
        h.emitInbox([inviteItem()]);
        expect(notify).toHaveBeenCalledTimes(1);

        h.controller.dispose();
        expect(h.inboxListeners.size).toBe(0);
        h.controller.init();
        h.emitInbox([inviteItem()]);
        expect(notify).toHaveBeenCalledTimes(2);
    });
});
