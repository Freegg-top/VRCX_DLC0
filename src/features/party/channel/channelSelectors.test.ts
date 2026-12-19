import { describe, expect, it } from 'vitest';

import type {
    ChannelMember,
    ChannelSnapshot,
    StageSnapshot,
    WatchItem
} from './channelProtocol';
import {
    channelErrorTextKey,
    currentStageItem,
    isChannelHost,
    latestConfirmedSeq,
    memberDisplayName,
    membersInStage,
    pickNames,
    projectStagePositionMs,
    serverNowMs,
    stageItemIndex,
    stageItems,
    syncedParticipantsCount,
    togetherMembers,
    unreadMentionCount,
    unreadMessageCount
} from './channelSelectors';
import type { ChannelChatMessage } from './channelStore';

const VIDEO: WatchItem = {
    uid: 'w1',
    bvid: 'BV1x',
    cid: 100,
    title: '视频',
    cover: '',
    durationMs: 200_000,
    live: false,
    addedBy: 'usr_a'
};

function member(
    userId: string,
    stage: ChannelMember['stage'],
    synced: boolean
): ChannelMember {
    return {
        userId,
        displayName: userId.toUpperCase(),
        avatarUrl: '',
        joinedAtMs: 0,
        role: userId === 'usr_a' ? 'host' : 'member',
        stage,
        report: null,
        synced
    };
}

function channel(members: ChannelMember[]): ChannelSnapshot {
    return {
        id: 'c1',
        code: 'ABC234',
        title: '摸鱼频道',
        hostUserId: 'usr_a',
        createdAtMs: 0,
        hostOnlyControls: false,
        vipSongPolicy: 'skip',
        pinned: [],
        eventSeq: 0,
        members,
        listen: { state: null, rev: 0, anchorServerMs: 0, participants: [] },
        watch: { state: null, rev: 0, anchorServerMs: 0, participants: [] }
    };
}

function message(
    seq: number,
    mentions: string[] = [],
    pending = false
): ChannelChatMessage {
    return {
        seq,
        fromUserId: 'usr_b',
        kind: 'text',
        atMs: 0,
        text: `m${seq}`,
        image: null,
        item: null,
        replyTo: null,
        mentions,
        reactions: [],
        removed: null,
        pending
    };
}

describe('projectStagePositionMs', () => {
    it('没有状态时为 0', () => {
        expect(
            projectStagePositionMs({ state: null } as StageSnapshot, 0)
        ).toBe(0);
    });
    it('播放中按云端时间外推', () => {
        const stage: StageSnapshot = {
            state: {
                kind: 'listen',
                queue: [],
                currentUid: null,
                positionMs: 10_000,
                playing: true
            },
            rev: 1,
            anchorServerMs: 1000,
            participants: []
        };
        expect(projectStagePositionMs(stage, 4000)).toBe(13_000);
    });
    it('暂停时不外推', () => {
        const stage: StageSnapshot = {
            state: {
                kind: 'watch',
                queue: [VIDEO],
                currentUid: 'w1',
                positionMs: 10_000,
                playing: false
            },
            rev: 1,
            anchorServerMs: 1000,
            participants: []
        };
        expect(projectStagePositionMs(stage, 9000)).toBe(10_000);
    });
});

describe('清单查询', () => {
    const stage: StageSnapshot = {
        state: {
            kind: 'watch',
            queue: [VIDEO, { ...VIDEO, uid: 'w2', bvid: 'BV2y' }],
            currentUid: 'w2',
            positionMs: 0,
            playing: false
        },
        rev: 1,
        anchorServerMs: 0,
        participants: []
    };

    it('取出整份清单与当前项', () => {
        expect(stageItems<WatchItem>(stage)).toHaveLength(2);
        expect(currentStageItem(stage)?.uid).toBe('w2');
        expect(stageItemIndex(stage, 'w2')).toBe(1);
        expect(stageItemIndex(stage, 'nope')).toBe(-1);
        expect(stageItemIndex(null, 'w1')).toBe(-1);
    });
});

describe('成员', () => {
    const snapshot = channel([
        member('usr_a', 'watch', true),
        member('usr_b', 'watch', false),
        member('usr_c', 'listen', true),
        member('usr_d', null, false)
    ]);

    it('按活动分组并统计已跟上的人数', () => {
        expect(membersInStage(snapshot, 'watch').map((m) => m.userId)).toEqual([
            'usr_a',
            'usr_b'
        ]);
        expect(syncedParticipantsCount(snapshot, 'watch')).toBe(1);
        expect(syncedParticipantsCount(snapshot, 'listen')).toBe(1);
        expect(syncedParticipantsCount(null, 'listen')).toBe(0);
    });

    it('在一起的人不含自己', () => {
        expect(
            togetherMembers(snapshot, 'usr_a', 'watch').map((m) => m.userId)
        ).toEqual(['usr_b']);
        expect(
            togetherMembers(snapshot, 'usr_a', null).map((m) => m.userId)
        ).toEqual(['usr_b', 'usr_c', 'usr_d']);
        expect(togetherMembers(null, 'usr_a', null)).toEqual([]);
    });

    it('房主判定与显示名', () => {
        expect(isChannelHost(snapshot, 'usr_a')).toBe(true);
        expect(isChannelHost(snapshot, 'usr_b')).toBe(false);
        expect(memberDisplayName(snapshot, 'usr_b')).toBe('USR_B');
        expect(memberDisplayName(snapshot, 'usr_zzz')).toBe('usr_zzz');
    });

    it('最多列出 limit 个名字', () => {
        expect(pickNames(['a', 'b', 'c'], 2)).toEqual({
            shown: ['a', 'b'],
            more: 1
        });
        expect(pickNames(['a'], 3)).toEqual({ shown: ['a'], more: 0 });
    });
});

describe('未读', () => {
    it('只数已确认、未移除、在已读位置之后的消息', () => {
        const messages = [
            message(1),
            message(2, ['usr_me']),
            message(3, [], true),
            { ...message(4), removed: 'recalled' as const },
            message(5)
        ];
        // 第 2 条和第 5 条：第 3 条还在发送中，第 4 条已撤回
        expect(unreadMessageCount(messages, 1)).toBe(2);
        expect(unreadMentionCount(messages, 0, 'usr_me')).toBe(1);
        expect(unreadMentionCount(messages, 0, null)).toBe(0);
        expect(latestConfirmedSeq(messages)).toBe(5);
    });
});

describe('杂项', () => {
    it('云端时间 = 本机时间 + 偏移', () => {
        expect(serverNowMs(500, 1000)).toBe(1500);
        expect(serverNowMs(null, 1000)).toBe(1000);
    });
    it('错误原因对应文案键', () => {
        expect(channelErrorTextKey('rate_limited')).toBe(
            'view.channel.errors.rate_limited'
        );
    });
});
