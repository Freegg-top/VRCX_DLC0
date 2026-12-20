// Read-only review reproductions. `it.fails` contains the desired post-fix assertion,
// so the suite stays green while documenting a confirmed defect. Change to `it` after fixing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appVrchatGroupGet: vi.fn(),
        appVrchatGroupMemberRoleIdsGet: vi.fn(),
        appVrchatGroupRolesGet: vi.fn(),
        appWebExecuteExternal: vi.fn()
    }
}));

import { clearChannelImageCache } from '../channel/channelImageCache';
import {
    GroupChannelApiError,
    type GroupChannelApi,
    type GroupChannelEventsResponse
} from './groupChannelApi';
import {
    createGroupChannelController,
    type GroupChannelClock,
    type GroupChannelControllerDeps,
    type GroupChannelVrchatCommands
} from './groupChannelController';
import type { GroupChannelControllerApi } from './groupChannelControllerApi';
import type {
    GroupChannelIdentity,
    GroupChannelInfo,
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
    useGroupChannelStore
} from './groupChannelStore';

const ME = 'usr_me';
const OTHER = 'usr_other';
const OWNER = 'usr_owner';
const GROUP = 'grp_1';
const OTHER_GROUP = 'grp_2';

function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function deferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function createFakeClock() {
    let now = 1_000_000;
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
        isHidden: () => false,
        async advance(ms: number) {
            const target = now + ms;
            for (;;) {
                const due = Array.from(timers.entries())
                    .filter(([, timer]) => timer.at <= target)
                    .sort((left, right) => left[1].at - right[1].at)[0];
                if (!due) {
                    break;
                }
                timers.delete(due[0]);
                now = Math.max(now, due[1].at);
                due[1].handler();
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
            displayName: 'Other',
            avatarUrl: null,
            role: 'member'
        },
        kind: 'text',
        text: `message ${seq}`,
        image: null,
        card: null,
        replyTo: null,
        mentions: [],
        reactions: {},
        removed: null,
        ...overrides
    };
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
    groupId = GROUP,
    overrides: Partial<GroupChannelInfo> = {}
): GroupChannelInfo {
    return {
        groupId,
        title: 'Channel',
        groupName: 'Group',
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
    groupId = GROUP,
    overrides: Partial<GroupChannelSnapshot> = {}
): GroupChannelSnapshot {
    return {
        channel: channelInfo(groupId),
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

function lookupEntry(groupId: string): Record<string, LookupEntry> {
    return {
        [groupId]: {
            exists: true,
            title: 'Channel',
            groupName: 'Group',
            groupIconUrl: null,
            createdByUserId: OWNER,
            memberCount: 2,
            joined: true
        }
    };
}

function verifyItem(): GroupVerifyInboxItem {
    return {
        id: 'item_1',
        kind: 'group_verify',
        group_id: GROUP,
        group_name: 'Group',
        request_id: 'req_1',
        target_user_id: OTHER,
        target_display_name: 'Other',
        created_at: 1000,
        expires_at: 1030
    };
}

function createFakeApi() {
    return {
        list: vi.fn<GroupChannelApi['list']>(async () => ({
            channels: [] as GroupChannelListItem[],
            total: 0,
            hasMore: false
        })),
        lookup: vi.fn<GroupChannelApi['lookup']>(async (ids) =>
            Object.assign({}, ...ids.map((id) => lookupEntry(id)))
        ),
        create: vi.fn<GroupChannelApi['create']>(async (id) => snapshot(id)),
        join: vi.fn<GroupChannelApi['join']>(async (id) => snapshot(id)),
        snapshot: vi.fn<GroupChannelApi['snapshot']>(async (id) =>
            snapshot(id)
        ),
        messages: vi.fn<GroupChannelApi['messages']>(async () => []),
        events: vi.fn<GroupChannelApi['events']>(async () => ({
            events: [],
            present: [],
            eventSeq: 3
        })),
        ping: vi.fn<GroupChannelApi['ping']>(async () => ({
            present: [],
            eventSeq: 3
        })),
        markRead: vi.fn<GroupChannelApi['markRead']>(async () => ({
            unread: 0
        })),
        sendMessage: vi.fn<GroupChannelApi['sendMessage']>(async () => ({
            message: message(7)
        })),
        sendImage: vi.fn<GroupChannelApi['sendImage']>(async () => ({
            message: message(8, { kind: 'image', text: '' })
        })),
        loadImage: vi.fn<GroupChannelApi['loadImage']>(async () => ({
            dataBase64: 'QQ==',
            mime: 'image/png'
        })),
        toggleReaction: vi.fn<GroupChannelApi['toggleReaction']>(async () => ({
            message: message(3)
        })),
        deleteMessage: vi.fn<GroupChannelApi['deleteMessage']>(async () => ({
            message: message(3)
        })),
        reportCard: vi.fn<GroupChannelApi['reportCard']>(async () => ({
            message: message(9)
        })),
        setPinned: vi.fn<GroupChannelApi['setPinned']>(async (id) => ({
            channel: channelInfo(id)
        })),
        updateChannel: vi.fn<GroupChannelApi['updateChannel']>(async (id) => ({
            channel: channelInfo(id)
        })),
        mute: vi.fn<GroupChannelApi['mute']>(async (_group, userId) => ({
            member: { userId, mutedUntilMs: 1 }
        })),
        unmute: vi.fn<GroupChannelApi['unmute']>(async (_group, userId) => ({
            member: { userId, mutedUntilMs: null }
        })),
        ban: vi.fn<GroupChannelApi['ban']>(async (_group, userId) => ({
            member: { userId, banned: true }
        })),
        unban: vi.fn<GroupChannelApi['unban']>(async (_group, userId) => ({
            member: { userId, banned: false }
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

function createHarness() {
    const api = createFakeApi();
    const clock = createFakeClock();
    let identity: GroupChannelIdentity | null = {
        userId: ME,
        displayName: 'Me',
        avatarUrl: ''
    };
    let getCredential: () => Promise<string | null> | string | null = () =>
        identity?.userId === ME ? 'p_A' : identity ? 'p_B' : null;
    let compressImage: NonNullable<
        GroupChannelControllerDeps['compressImage']
    > = async () => ({
        dataBase64: 'QQ==',
        mime: 'image/webp' as const,
        width: 1,
        height: 1,
        bytes: 1
    });
    const listeners = new Set<(items: readonly unknown[]) => void>();
    const vrchat = {
        groupGet: vi.fn<GroupChannelVrchatCommands['groupGet']>(async (input) =>
            ok({ id: input.groupId, ownerId: OWNER, name: 'Group' })
        ),
        groupMemberRoleIdsGet: vi.fn<
            GroupChannelVrchatCommands['groupMemberRoleIdsGet']
        >(async () => ['role_member']),
        groupRolesGet: vi.fn<GroupChannelVrchatCommands['groupRolesGet']>(
            async () => ok([{ id: 'role_member', isManagementRole: false }])
        )
    };
    const deps: GroupChannelControllerDeps = {
        api,
        store: useGroupChannelStore,
        clock,
        getIdentity: () => identity,
        hasLicense: () => true,
        vrchat,
        getCredential: () => getCredential(),
        compressImage: (file) => compressImage(file),
        subscribeInbox(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }
    };
    const controller = createGroupChannelController(deps);
    controller.init();
    created.push(controller);
    return {
        api,
        clock,
        vrchat,
        controller,
        setIdentity(next: GroupChannelIdentity | null) {
            identity = next;
        },
        setCredential(next: typeof getCredential) {
            getCredential = next;
        },
        setCompressImage(next: typeof compressImage) {
            compressImage = next;
        },
        emitInbox(items: readonly unknown[]) {
            for (const listener of Array.from(listeners)) {
                listener(items);
            }
        }
    };
}

const created: GroupChannelControllerApi[] = [];

beforeEach(() => {
    resetGroupChannelStoreForTests();
    clearChannelImageCache();
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
    for (const controller of created.splice(0)) {
        controller.dispose();
    }
    clearChannelImageCache();
    vi.restoreAllMocks();
});

describe('review: credential and witness isolation', () => {
    it('cancels an in-flight send instead of using the next identity token', async () => {
        const h = createHarness();
        await h.controller.open(GROUP);
        const pendingCredential = deferred<string | null>();
        const provider = vi.fn(() => pendingCredential.promise);
        h.setCredential(provider);
        h.api.sendMessage.mockClear();

        const sending = h.controller.sendMessage('message from account A');
        await flush();
        expect(provider).toHaveBeenCalled();
        h.setIdentity({ userId: OTHER, displayName: 'B', avatarUrl: '' });
        h.controller.handleIdentityChange();
        pendingCredential.resolve('p_B');
        await sending;

        expect(h.api.sendMessage).not.toHaveBeenCalled();
    });

    it('submits not_a_member only for a confirmed null, never for a VRChat error', async () => {
        // crates/application/.../member_role_ids.rs now returns null ONLY for the
        // confirmed 404 "not a member"; every other failure throws.
        const confirmed = createHarness();
        confirmed.vrchat.groupMemberRoleIdsGet.mockResolvedValue(null);
        confirmed.emitInbox([verifyItem()]);
        await flush();
        await flush();
        expect(confirmed.api.submitVerify).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req_1',
                targetUserId: OTHER,
                isMember: false,
                isOwner: false,
                isManager: false,
                roleIds: []
            }),
            'p_A'
        );

        const failed = createHarness();
        failed.vrchat.groupMemberRoleIdsGet.mockRejectedValue(
            new Error('vrchat 500')
        );
        failed.emitInbox([verifyItem()]);
        await flush();
        await flush();
        expect(failed.api.submitVerify).not.toHaveBeenCalled();
    });
});

describe('review: open and polling lifecycle', () => {
    it('creator_not_owner tears down an already active same-group session', async () => {
        const h = createHarness();
        await h.controller.open(GROUP);
        h.vrchat.groupGet.mockResolvedValue(
            ok({ id: GROUP, ownerId: 'usr_new_owner', name: 'Group' })
        );

        await expect(h.controller.open(GROUP)).rejects.toMatchObject({
            kind: 'creator_not_owner'
        });
        expect(useGroupChannelStore.getState().active).toBeNull();
    });

    it('reopening the same active group keeps the session and only refreshes the snapshot', async () => {
        const h = createHarness();
        await h.controller.open(GROUP);
        const eventsCallsAfterOpen = h.api.events.mock.calls.length;

        await h.controller.open(GROUP);

        // 页面在会话建立后还会再调一次 open：不能把刚建好的会话关掉（真实软件里
        // 页面会一直停在「正在读取频道信息…」），快照要重新取，轮询不能重起两份。
        expect(useGroupChannelStore.getState().active?.groupId).toBe(GROUP);
        expect(h.api.snapshot).toHaveBeenCalledTimes(2);
        expect(h.api.events.mock.calls.length).toBeLessThanOrEqual(
            eventsCallsAfterOpen + 1
        );
    });

    it('the latest concurrent open wins even when it resolves first', async () => {
        const h = createHarness();
        const firstSnapshot = deferred<GroupChannelSnapshot>();
        const secondSnapshot = deferred<GroupChannelSnapshot>();
        h.api.snapshot.mockImplementation((id) =>
            id === GROUP ? firstSnapshot.promise : secondSnapshot.promise
        );

        const first = h.controller.open(GROUP);
        const second = h.controller.open(OTHER_GROUP);
        await flush();
        secondSnapshot.resolve(snapshot(OTHER_GROUP));
        await second;
        firstSnapshot.resolve(snapshot(GROUP));
        await first;

        expect(useGroupChannelStore.getState().active?.groupId).toBe(
            OTHER_GROUP
        );
    });

    it('a successful but ineffective reverify does not cause a tight retry storm', async () => {
        const h = createHarness();
        const expired = new GroupChannelApiError(
            403,
            'reverify_required',
            'reverify_required',
            'expired'
        );
        h.api.events
            .mockRejectedValueOnce(expired)
            .mockRejectedValueOnce(expired)
            .mockResolvedValue({ events: [], present: [], eventSeq: 3 });

        await h.controller.open(GROUP);
        await flush();
        await flush();
        await flush();

        expect(h.api.join).toHaveBeenCalledTimes(1);
    });
});

describe('review: message, unread, image, and export integrity', () => {
    it('a live message updates unread from the last-read cursor', async () => {
        const h = createHarness();
        h.api.snapshot.mockResolvedValue(
            snapshot(GROUP, {
                channel: channelInfo(GROUP, { lastSeq: 3 }),
                me: {
                    userId: ME,
                    role: 'member',
                    mutedUntilMs: null,
                    lastReadSeq: 3
                },
                recent: [message(3)],
                unread: 0,
                eventSeq: 3
            })
        );
        h.api.events.mockResolvedValueOnce({
            events: [{ seq: 4, atMs: 1, type: 'message', message: message(4) }],
            present: [present(ME)],
            eventSeq: 4
        });

        await h.controller.open(GROUP);
        await flush();

        expect(useGroupChannelStore.getState().active?.unread).toBe(1);
    });

    it('an older markRead response cannot roll back a newer cursor', async () => {
        const h = createHarness();
        await h.controller.open(GROUP);
        const older = deferred<{ unread: number }>();
        const newer = deferred<{ unread: number }>();
        h.api.markRead.mockImplementation((_group, seq) =>
            seq === 2 ? older.promise : newer.promise
        );

        const first = h.controller.markRead(2);
        await flush();
        const second = h.controller.markRead(3);
        await flush();
        newer.resolve({ unread: 0 });
        await second;
        older.resolve({ unread: 1 });
        await first;

        expect(
            useGroupChannelStore.getState().active?.snapshot.me.lastReadSeq
        ).toBe(3);
    });

    it('a late mutation response cannot erase a newer message_update', async () => {
        const h = createHarness();
        const poll = deferred<GroupChannelEventsResponse>();
        h.api.events.mockReturnValueOnce(poll.promise);
        await h.controller.open(GROUP);
        const mutation = deferred<{ message: GroupChannelMessage }>();
        h.api.toggleReaction.mockReturnValueOnce(mutation.promise);
        const reacting = h.controller.toggleReaction(3, 'heart', true);
        await flush();

        poll.resolve({
            events: [
                {
                    seq: 4,
                    atMs: 2,
                    type: 'message_update',
                    message: message(3, { removed: 'deleted' })
                }
            ],
            present: [present(ME)],
            eventSeq: 4
        });
        await flush();
        mutation.resolve({ message: message(3, { removed: null }) });
        await reacting;

        expect(
            useGroupChannelStore.getState().active?.messages[3].removed
        ).toBe('deleted');
    });

    it('rejects compressed images above the group 256 KiB limit before upload', async () => {
        const h = createHarness();
        await h.controller.open(GROUP);
        const bytes = 280 * 1024;
        // 这个 tsconfig 没有 Node 类型：分块把字节转成 base64（一次展开会爆调用栈）
        const raw = new Uint8Array(bytes);
        let binary = '';
        for (let offset = 0; offset < raw.length; offset += 0x8000) {
            binary += String.fromCharCode(
                ...raw.subarray(offset, offset + 0x8000)
            );
        }
        const dataBase64 = btoa(binary);
        h.setCompressImage(async () => ({
            dataBase64,
            mime: 'image/jpeg',
            width: 100,
            height: 100,
            bytes
        }));

        await expect(
            h.controller.sendImage(new Blob(['image']))
        ).rejects.toMatchObject({ kind: 'too_large' });
        expect(h.api.sendImage).not.toHaveBeenCalled();
    });

    it('does not reuse a private image URL across VRChat identities', async () => {
        const h = createHarness();
        await h.controller.open(GROUP);
        await h.controller.loadImage('img_private');
        expect(h.api.loadImage).toHaveBeenCalledTimes(1);

        h.setIdentity({ userId: OTHER, displayName: 'B', avatarUrl: '' });
        h.controller.handleIdentityChange();
        await h.controller.open(GROUP);
        await h.controller.loadImage('img_private');

        expect(h.api.loadImage).toHaveBeenCalledTimes(2);
    });

    it('exportAll rejects a partial export when the session changes', async () => {
        const h = createHarness();
        await h.controller.open(GROUP);
        const page = deferred<{
            messages: GroupChannelMessage[];
            lastSeq: number;
            hasMore: boolean;
        }>();
        h.api.exportMessages.mockReturnValueOnce(page.promise);
        const exporting = h.controller.exportAll();
        await flush();
        h.controller.close();
        page.resolve({ messages: [message(1)], lastSeq: 1, hasMore: false });

        await expect(exporting).rejects.toMatchObject({ kind: 'not_found' });
    });
});
