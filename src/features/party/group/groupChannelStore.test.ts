// 群组频道 store：合并消息、打开 / 追加 / 快照更新、加入状态与纯计算 selector。

import { beforeEach, describe, expect, it } from 'vitest';

import type {
    GroupChannelInfo,
    GroupChannelListItem,
    GroupChannelMessage,
    GroupChannelPresent,
    GroupChannelSnapshot,
    StageSnapshot,
    StageState,
    WatchItem
} from './groupChannelProtocol';
import {
    mergeGroupMessages,
    resetGroupChannelStoreForTests,
    selectActiveChannel,
    selectActiveMessages,
    selectIsActiveGroup,
    selectIsInStage,
    selectLastSeq,
    selectListItem,
    selectLookupEntry,
    selectLookupFailure,
    selectLookupStatus,
    selectMyRole,
    selectMyStage,
    selectMySynced,
    selectPinnedMessages,
    selectPresentCount,
    selectSessionError,
    selectStageSnapshot,
    selectUnread,
    useGroupChannelStore
} from './groupChannelStore';

function message(
    seq: number,
    overrides: Partial<GroupChannelMessage> = {}
): GroupChannelMessage {
    return {
        seq,
        atMs: 1000 + seq,
        from: {
            userId: 'usr_a',
            displayName: 'A',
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

function present(userId: string): GroupChannelPresent {
    return { userId, displayName: userId, avatarUrl: null, role: 'member' };
}

function channelInfo(
    overrides: Partial<GroupChannelInfo> = {}
): GroupChannelInfo {
    return {
        groupId: 'grp_1',
        title: '频道',
        groupName: '群',
        groupIconUrl: null,
        createdByUserId: 'usr_owner',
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
            userId: 'usr_me',
            role: 'member',
            mutedUntilMs: null,
            lastReadSeq: 0
        },
        present: [present('usr_me')],
        recent: [message(2), message(3)],
        unread: 3,
        eventSeq: 5,
        ...overrides
    };
}

function listItem(
    overrides: Partial<GroupChannelListItem> = {}
): GroupChannelListItem {
    return {
        groupId: 'grp_1',
        title: '频道',
        groupName: '群',
        groupIconUrl: null,
        role: 'member',
        memberCount: 2,
        presentCount: 1,
        lastSeq: 3,
        lastReadSeq: 0,
        unread: 3,
        muted: false,
        lastMessage: null,
        ...overrides
    };
}

describe('mergeGroupMessages', () => {
    it('按 seq 合并并保持升序，同 seq 覆盖', () => {
        const first = message(1);
        const second = message(2);
        const base = mergeGroupMessages({}, [], [second, first]);
        expect(base.order).toEqual([1, 2]);
        expect(base.messages[1]).toBe(first);

        const updated = message(2, { text: '改过的' });
        const next = mergeGroupMessages(base.messages, base.order, [
            updated,
            message(3)
        ]);
        expect(next.order).toEqual([1, 2, 3]);
        expect(next.messages[2]).toBe(updated);
        expect(next.messages[1]).toBe(first);
    });

    it('忽略没有 seq 的消息；什么都没变时原样返回', () => {
        const base = mergeGroupMessages({}, [], [message(1)]);
        const invalid = { ...message(0) };
        const unchanged = mergeGroupMessages(base.messages, base.order, [
            base.messages[1],
            invalid
        ]);
        expect(unchanged.messages).toBe(base.messages);
        expect(unchanged.order).toEqual([1]);
    });
});

describe('useGroupChannelStore', () => {
    beforeEach(() => {
        resetGroupChannelStoreForTests();
    });

    it('openActive 用快照建出消息、在线名单与未读', () => {
        const store = useGroupChannelStore.getState();
        store.openActive('grp_1', snapshot());
        const active = useGroupChannelStore.getState().active;
        expect(active?.groupId).toBe('grp_1');
        expect(active?.order).toEqual([2, 3]);
        expect(active?.present).toHaveLength(1);
        expect(active?.unread).toBe(3);
        // 最早一条是 seq 2 → 还有更早的
        expect(active?.hasOlder).toBe(true);
        expect(active?.loadingOlder).toBe(false);

        store.openActive('grp_1', snapshot({ recent: [message(1)] }));
        expect(useGroupChannelStore.getState().active?.hasOlder).toBe(false);
    });

    it('upsertMessages / prependOlder / applySnapshot / applyChannelInfo', () => {
        const store = useGroupChannelStore.getState();
        store.openActive('grp_1', snapshot());

        store.upsertMessages([message(4), message(1)]);
        expect(useGroupChannelStore.getState().active?.order).toEqual([
            1, 2, 3, 4
        ]);

        store.prependOlder([message(0.5 as unknown as number)], true);
        // seq 不是正整数的消息被丢掉
        expect(useGroupChannelStore.getState().active?.order).toEqual([
            1, 2, 3, 4
        ]);
        expect(useGroupChannelStore.getState().active?.hasOlder).toBe(false);

        store.applySnapshot(
            snapshot({
                channel: channelInfo({ lastSeq: 9 }),
                present: [present('usr_me'), present('usr_b')],
                unread: 5,
                recent: []
            })
        );
        const active = useGroupChannelStore.getState().active;
        // 快照刷新不动已经加载的消息
        expect(active?.order).toEqual([1, 2, 3, 4]);
        expect(active?.present).toHaveLength(2);
        expect(active?.unread).toBe(5);
        expect(active?.snapshot?.channel.lastSeq).toBe(9);

        store.applyChannelInfo(channelInfo({ title: '新名字', pinned: [3] }));
        expect(
            useGroupChannelStore.getState().active?.snapshot?.channel.title
        ).toBe('新名字');
    });

    it('setPresent / setUnread / setLoadingOlder / closeActive', () => {
        const store = useGroupChannelStore.getState();
        store.openActive('grp_1', snapshot());
        store.setPresent([present('usr_a'), present('usr_b')]);
        store.setUnread(0);
        store.setLoadingOlder(true);
        const active = useGroupChannelStore.getState().active;
        expect(active?.present).toHaveLength(2);
        expect(active?.unread).toBe(0);
        expect(active?.loadingOlder).toBe(true);

        store.closeActive();
        expect(useGroupChannelStore.getState().active).toBeNull();
        // 没有打开频道时这些 setter 不动状态
        store.setUnread(5);
        expect(useGroupChannelStore.getState().active).toBeNull();
    });

    it('列表、查询结果与加入状态', () => {
        const store = useGroupChannelStore.getState();
        store.setList([listItem()]);
        store.mergeLookup({
            grp_1: {
                exists: true,
                title: '频道',
                groupName: '群',
                groupIconUrl: null,
                createdByUserId: 'usr_owner',
                memberCount: 2,
                joined: true
            },
            grp_2: { exists: false }
        });
        expect(useGroupChannelStore.getState().list).toHaveLength(1);
        expect(
            selectLookupEntry(useGroupChannelStore.getState(), 'grp_2')
        ).toEqual({ exists: false });

        store.setJoining('grp_1', 'verifying');
        expect(useGroupChannelStore.getState().joining).toEqual({
            groupId: 'grp_1',
            status: 'verifying',
            error: null
        });
        store.setJoiningError('verify_timeout');
        expect(useGroupChannelStore.getState().joining?.error).toBe(
            'verify_timeout'
        );
        store.clearJoining();
        expect(useGroupChannelStore.getState().joining).toBeNull();

        store.resetSession();
        expect(useGroupChannelStore.getState().list).toBeNull();
        expect(useGroupChannelStore.getState().lookup).toEqual({});
    });
});

describe('groupChannelStore 的纯计算 selector', () => {
    beforeEach(() => {
        resetGroupChannelStoreForTests();
    });

    it('消息、置顶、在线人数、未读与最新 seq', () => {
        const store = useGroupChannelStore.getState();
        store.openActive(
            'grp_1',
            snapshot({
                channel: channelInfo({ pinned: [3, 2] }),
                present: [present('usr_me'), present('usr_b')],
                unread: 4
            })
        );
        const state = useGroupChannelStore.getState();

        expect(selectActiveMessages(state).map((entry) => entry.seq)).toEqual([
            2, 3
        ]);
        expect(selectPinnedMessages(state).map((entry) => entry.seq)).toEqual([
            3, 2
        ]);
        expect(selectActiveChannel(state)?.groupId).toBe('grp_1');
        expect(selectMyRole(state)).toBe('member');
        expect(selectPresentCount(state)).toBe(2);
        expect(selectUnread(state)).toBe(4);
        expect(selectLastSeq(state)).toBe(3);
        expect(selectIsActiveGroup(state, 'grp_1')).toBe(true);
        expect(selectIsActiveGroup(state, 'grp_2')).toBe(false);
    });

    it('没有打开频道 / 没有列表时返回空值', () => {
        const state = useGroupChannelStore.getState();
        expect(selectActiveMessages(state)).toEqual([]);
        expect(selectPinnedMessages(state)).toEqual([]);
        expect(selectActiveChannel(state)).toBeNull();
        expect(selectMyRole(state)).toBeNull();
        expect(selectPresentCount(state)).toBe(0);
        expect(selectUnread(state)).toBe(0);
        expect(selectLastSeq(state)).toBe(0);
        expect(selectListItem(state, 'grp_1')).toBeNull();
        expect(selectLookupEntry(state, '')).toBeNull();
    });

    it('列表里的某个群', () => {
        useGroupChannelStore
            .getState()
            .setList([listItem({ groupId: 'grp_9' })]);
        const state = useGroupChannelStore.getState();
        expect(selectListItem(state, 'grp_9')?.groupId).toBe('grp_9');
        expect(selectListItem(state, 'grp_1')).toBeNull();
    });
});

describe('频道查询状态（lookupStatus / lookupError）', () => {
    beforeEach(() => {
        resetGroupChannelStoreForTests();
    });

    it('查询中 → 失败带原因 → 成功后清掉', () => {
        const store = useGroupChannelStore.getState();
        store.setLookupLoading(['grp_1', 'grp_2']);
        let state = useGroupChannelStore.getState();
        expect(selectLookupStatus(state, 'grp_1')).toBe('loading');
        expect(selectLookupFailure(state, 'grp_1')).toBeNull();

        store.setLookupFailure(['grp_1'], 'network');
        state = useGroupChannelStore.getState();
        expect(selectLookupStatus(state, 'grp_1')).toBe('error');
        expect(selectLookupFailure(state, 'grp_1')).toBe('network');
        // 没查过的群不受影响
        expect(selectLookupStatus(state, 'grp_3')).toBeNull();

        // 重试中保留失败原因（卡片上仍然看得到出了什么事）
        store.setLookupLoading(['grp_1']);
        state = useGroupChannelStore.getState();
        expect(selectLookupStatus(state, 'grp_1')).toBe('loading');
        expect(selectLookupFailure(state, 'grp_1')).toBe('network');

        store.clearLookupStatus(['grp_1']);
        state = useGroupChannelStore.getState();
        expect(selectLookupStatus(state, 'grp_1')).toBeNull();
        expect(selectLookupFailure(state, 'grp_1')).toBeNull();
        // 另一个群的状态还在
        expect(selectLookupStatus(state, 'grp_2')).toBe('loading');
    });

    it('没聚焦账号 / 没凭证：记下原因而不是悄悄什么都不做', () => {
        const store = useGroupChannelStore.getState();
        store.setLookupFailure(['grp_1'], 'no_account');
        store.setLookupFailure(['grp_2'], 'presence_disabled');
        let state = useGroupChannelStore.getState();
        expect(selectLookupFailure(state, 'grp_1')).toBe('no_account');
        expect(selectLookupFailure(state, 'grp_2')).toBe('presence_disabled');

        // 同一个原因重复写不产生新对象（界面不会白白重渲染）
        const before = state.lookupError;
        store.setLookupFailure(['grp_1'], 'no_account');
        expect(useGroupChannelStore.getState().lookupError).toBe(before);

        // 切换账号 / 卸载会清掉
        store.resetSession();
        state = useGroupChannelStore.getState();
        expect(state.lookupStatus).toEqual({});
        expect(state.lookupError).toEqual({});
    });

    it('空 id 与重复 id 都被忽略', () => {
        const store = useGroupChannelStore.getState();
        store.setLookupLoading(['', '  ', 'grp_1', 'grp_1']);
        const state = useGroupChannelStore.getState();
        expect(Object.keys(state.lookupStatus)).toEqual(['grp_1']);
        expect(selectLookupStatus(state, '')).toBeNull();
        expect(selectLookupFailure(state, '')).toBeNull();
    });
});

describe('已加载消息窗口上限', () => {
    it('超过 2000 条时只留最新的一段，并保留「加载更早」', () => {
        resetGroupChannelStoreForTests();
        const store = useGroupChannelStore.getState();
        const many = Array.from({ length: 2100 }, (_, index) =>
            message(index + 1)
        );
        store.openActive('grp_1', snapshot({ recent: many }));
        const active = useGroupChannelStore.getState().active;
        expect(active?.order).toHaveLength(2000);
        expect(active?.order[0]).toBe(101);
        expect(active?.order[active.order.length - 1]).toBe(2100);
        expect(active?.hasOlder).toBe(true);

        // 再往回加载一页：仍然只保留最新 2000 条
        store.prependOlder([message(50)], true);
        const after = useGroupChannelStore.getState().active;
        expect(after?.order).toHaveLength(2000);
        expect(after?.order[0]).toBe(101);
        expect(after?.hasOlder).toBe(true);
    });
});

describe('活动状态（一起听 / 放映厅）', () => {
    function watchState(uid: string): StageState {
        return {
            kind: 'watch',
            queue: [
                {
                    uid,
                    bvid: `BV${uid}`,
                    cid: 1,
                    title: uid,
                    cover: '',
                    durationMs: 60_000,
                    live: false,
                    addedBy: 'usr_a'
                } satisfies WatchItem
            ],
            currentUid: uid,
            positionMs: 1000,
            playing: false
        };
    }

    function stage(
        rev: number,
        overrides: Partial<StageSnapshot> = {}
    ): StageSnapshot {
        return {
            state: watchState('w1'),
            rev,
            anchorServerMs: 1_700_000_000_000,
            participants: ['usr_me'],
            ...overrides
        };
    }

    it('快照里没带活动字段时补成空活动；带了就用', () => {
        resetGroupChannelStoreForTests();
        useGroupChannelStore.getState().openActive('grp_1', snapshot());
        let state = useGroupChannelStore.getState();
        expect(selectStageSnapshot(state, 'listen')).toEqual({
            state: null,
            rev: 0,
            anchorServerMs: 0,
            participants: []
        });
        expect(selectMyStage(state)).toBeNull();
        expect(selectMySynced(state)).toBe(false);
        expect(selectIsInStage(state, 'watch')).toBe(false);

        useGroupChannelStore.getState().openActive(
            'grp_1',
            snapshot({
                listen: stage(4),
                watch: stage(2),
                me: {
                    userId: 'usr_me',
                    role: 'member',
                    mutedUntilMs: null,
                    lastReadSeq: 0,
                    stage: 'listen',
                    synced: true
                }
            })
        );
        state = useGroupChannelStore.getState();
        expect(selectStageSnapshot(state, 'listen')?.rev).toBe(4);
        expect(selectStageSnapshot(state, 'watch')?.rev).toBe(2);
        expect(selectMyStage(state)).toBe('listen');
        expect(selectMySynced(state)).toBe(true);
        expect(selectIsInStage(state, 'listen')).toBe(true);
    });

    it('活动事件与接口返回的活动快照写进 active', () => {
        resetGroupChannelStoreForTests();
        const store = useGroupChannelStore.getState();
        store.openActive('grp_1', snapshot());

        store.applyStageSnapshot('watch', stage(3));
        expect(useGroupChannelStore.getState().active?.watch.rev).toBe(3);

        store.applyStageSnapshots({
            listen: stage(5),
            watch: stage(4),
            me: { stage: 'listen', synced: true }
        });
        const active = useGroupChannelStore.getState().active;
        expect(active?.listen.rev).toBe(5);
        expect(active?.watch.rev).toBe(4);
        expect(active?.me).toEqual({ stage: 'listen', synced: true });

        store.setMeStage(null);
        store.setMeSynced(false);
        expect(useGroupChannelStore.getState().active?.me).toEqual({
            stage: null,
            synced: false
        });
    });

    it('迟到的旧活动快照（rev 更小）不会把状态拉回去', () => {
        resetGroupChannelStoreForTests();
        const store = useGroupChannelStore.getState();
        store.openActive('grp_1', snapshot());
        store.applyStageSnapshot('watch', stage(6));

        store.applyStageSnapshot('watch', stage(2));
        expect(useGroupChannelStore.getState().active?.watch.rev).toBe(6);

        // rev 相同照收（参加者名单变化不一定加 rev）
        store.applyStageSnapshot(
            'watch',
            stage(6, { participants: ['usr_me', 'usr_b'] })
        );
        expect(
            useGroupChannelStore.getState().active?.watch.participants
        ).toEqual(['usr_me', 'usr_b']);

        store.applyStageSnapshots({
            listen: stage(1),
            watch: stage(1),
            me: { synced: true }
        });
        const active = useGroupChannelStore.getState().active;
        expect(active?.watch.rev).toBe(6);
        expect(active?.listen.rev).toBe(1);
        expect(active?.me.synced).toBe(true);
    });

    it('整份快照更新：没带活动字段时不清空', () => {
        resetGroupChannelStoreForTests();
        const store = useGroupChannelStore.getState();
        store.openActive('grp_1', snapshot());
        store.applyStageSnapshot('watch', stage(3));
        store.setMeStage('watch');

        store.applySnapshot(snapshot({ unread: 9 }));
        const active = useGroupChannelStore.getState().active;
        expect(active?.unread).toBe(9);
        expect(active?.watch.rev).toBe(3);
        expect(active?.me.stage).toBe('watch');

        store.applySnapshot(snapshot({ watch: stage(8) }));
        expect(useGroupChannelStore.getState().active?.watch.rev).toBe(8);
    });

    it('云端时间偏移与同步情况', () => {
        resetGroupChannelStoreForTests();
        const store = useGroupChannelStore.getState();
        store.openActive('grp_1', snapshot());
        expect(
            useGroupChannelStore.getState().active?.clockOffsetMs
        ).toBeNull();

        store.setClockOffsetMs(1234.6);
        expect(useGroupChannelStore.getState().active?.clockOffsetMs).toBe(
            1235
        );

        store.setStageSync('listen', { status: 'syncing', driftMs: 1200.4 });
        expect(
            useGroupChannelStore.getState().active?.stageSync?.listen
        ).toEqual({ status: 'syncing', driftMs: 1200 });
        // 没变化时不重渲染（同一个对象）
        const before = useGroupChannelStore.getState().active;
        store.setStageSync('listen', { status: 'syncing', driftMs: 1200 });
        expect(useGroupChannelStore.getState().active).toBe(before);
    });
});

describe('会话被服务器终止（sessionError）', () => {
    beforeEach(() => {
        resetGroupChannelStoreForTests();
    });

    it('记下原因；按群 id 读；重新打开同一个群时清掉', () => {
        const store = useGroupChannelStore.getState();
        expect(store.sessionError).toBeNull();
        expect(selectSessionError(store, 'grp_1')).toBeNull();

        store.setSessionError('grp_1', 'banned');
        expect(useGroupChannelStore.getState().sessionError).toEqual({
            groupId: 'grp_1',
            code: 'banned'
        });
        expect(
            selectSessionError(useGroupChannelStore.getState(), 'grp_1')
        ).toBe('banned');
        // 不是这个群的不算
        expect(
            selectSessionError(useGroupChannelStore.getState(), 'grp_2')
        ).toBeNull();

        // 别的群重新打开：这条原因不动
        useGroupChannelStore.getState().openActive('grp_2', snapshot());
        expect(useGroupChannelStore.getState().sessionError?.code).toBe(
            'banned'
        );
        // 同一个群重新打开：原因已经过期
        useGroupChannelStore.getState().openActive('grp_1', snapshot());
        expect(useGroupChannelStore.getState().sessionError).toBeNull();
    });

    it('手动重试 / 账号切换时清掉', () => {
        const store = useGroupChannelStore.getState();
        store.setSessionError('grp_1', 'not_a_member');
        useGroupChannelStore.getState().clearSessionError('grp_2');
        expect(useGroupChannelStore.getState().sessionError?.code).toBe(
            'not_a_member'
        );
        useGroupChannelStore.getState().clearSessionError('grp_1');
        expect(useGroupChannelStore.getState().sessionError).toBeNull();

        useGroupChannelStore.getState().setSessionError('grp_1', 'banned');
        useGroupChannelStore.getState().resetSession();
        expect(useGroupChannelStore.getState().sessionError).toBeNull();
    });
});
