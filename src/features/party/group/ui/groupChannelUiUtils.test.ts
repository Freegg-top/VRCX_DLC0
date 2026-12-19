// 群组频道界面的纯计算：分组成行、角色、回应、引用预览、错误码文案。

import { describe, expect, it } from 'vitest';

import { CHAT_GROUP_GAP_MS } from '@/features/party/chat/chatUtils';

import {
    makeMessage,
    makePresent,
    makeSender,
    MY_USER_ID,
    OTHER_USER_ID
} from './groupChannelTestFixtures';
import {
    buildGroupChannelRows,
    canModerateGroupChannelMember,
    groupChannelComposerMembers,
    groupChannelErrorCodeOf,
    groupChannelErrorKey,
    groupChannelQuoteText,
    groupChannelReactions,
    groupChannelRoleKey,
    hasGroupChannelReaction,
    isGroupChannelModerator,
    isGroupChannelNotice
} from './groupChannelUiUtils';

const t = (key: string) => key;

describe('buildGroupChannelRows', () => {
    it('同一人连续发言只在第一条显示头像和名字', () => {
        const rows = buildGroupChannelRows(
            [
                makeMessage(1, { from: makeSender(OTHER_USER_ID, '小B') }),
                makeMessage(2, { from: makeSender(OTHER_USER_ID, '小B') }),
                makeMessage(3, { from: makeSender(MY_USER_ID, '阿七') })
            ],
            0
        );
        expect(rows.map((row) => row.showHeader)).toEqual([true, false, true]);
    });

    it('间隔超过 5 分钟或跨天：插时间分隔线并重新开始一组', () => {
        const first = makeMessage(1);
        const rows = buildGroupChannelRows(
            [
                first,
                makeMessage(2, {
                    from: makeSender(OTHER_USER_ID, '小B'),
                    atMs: first.atMs + CHAT_GROUP_GAP_MS + 1
                })
            ],
            0
        );
        expect(rows[0].showTimeDivider).toBe(false);
        expect(rows[1].showTimeDivider).toBe(true);
        expect(rows[1].showHeader).toBe(true);
    });

    it('引用回复不并组', () => {
        const rows = buildGroupChannelRows(
            [makeMessage(1), makeMessage(2, { replyTo: 1 })],
            0
        );
        expect(rows[1].showHeader).toBe(true);
    });

    it('未读的第一条前面插「以下为新消息」', () => {
        const rows = buildGroupChannelRows(
            [makeMessage(1), makeMessage(2), makeMessage(3)],
            1
        );
        expect(rows.map((row) => row.showUnreadDivider)).toEqual([
            false,
            true,
            false
        ]);
    });

    it('系统行与被撤回 / 删除的消息是居中灰字，不参与分组', () => {
        const system = makeMessage(2, {
            kind: 'system',
            text: '有人加入了频道'
        });
        const removed = makeMessage(3, { removed: 'recalled' });
        expect(isGroupChannelNotice(system)).toBe(true);
        expect(isGroupChannelNotice(removed)).toBe(true);
        const rows = buildGroupChannelRows(
            [makeMessage(1), system, removed, makeMessage(4)],
            0
        );
        expect(rows.map((row) => row.showHeader)).toEqual([
            true,
            false,
            false,
            true
        ]);
    });
});

describe('角色与权限', () => {
    it('只有群主与管理员有角色标记', () => {
        expect(groupChannelRoleKey('owner')).toBe(
            'view.channel_group.message.role_owner'
        );
        expect(groupChannelRoleKey('manager')).toBe(
            'view.channel_group.message.role_manager'
        );
        expect(groupChannelRoleKey('member')).toBeNull();
    });

    it('群主与管理员能管人，普通成员不能', () => {
        expect(isGroupChannelModerator('owner')).toBe(true);
        expect(isGroupChannelModerator('manager')).toBe(true);
        expect(isGroupChannelModerator('member')).toBe(false);
        expect(isGroupChannelModerator(null)).toBe(false);
    });

    it('管理员只能动普通成员，群主能动任何人', () => {
        expect(canModerateGroupChannelMember('owner', 'manager')).toBe(true);
        expect(canModerateGroupChannelMember('manager', 'member')).toBe(true);
        expect(canModerateGroupChannelMember('manager', 'manager')).toBe(false);
        expect(canModerateGroupChannelMember('manager', 'owner')).toBe(false);
        expect(canModerateGroupChannelMember('member', 'member')).toBe(false);
        expect(canModerateGroupChannelMember(null, 'member')).toBe(false);
    });
});

describe('回应', () => {
    it('按固定顺序把「表情 → userId 列表」折成胶囊', () => {
        const message = makeMessage(1, {
            reactions: {
                heart: [OTHER_USER_ID, MY_USER_ID],
                smile: [OTHER_USER_ID],
                thumb: []
            }
        });
        expect(groupChannelReactions(message)).toEqual([
            { kind: 'smile', count: 1, userIds: [OTHER_USER_ID] },
            { kind: 'heart', count: 2, userIds: [OTHER_USER_ID, MY_USER_ID] }
        ]);
    });

    it('我点过没有', () => {
        const message = makeMessage(1, {
            reactions: { heart: [MY_USER_ID] }
        });
        expect(hasGroupChannelReaction(message, 'heart', MY_USER_ID)).toBe(
            true
        );
        expect(hasGroupChannelReaction(message, 'heart', OTHER_USER_ID)).toBe(
            false
        );
        expect(hasGroupChannelReaction(message, 'smile', MY_USER_ID)).toBe(
            false
        );
        expect(hasGroupChannelReaction(message, 'heart', null)).toBe(false);
    });
});

describe('引用预览', () => {
    it('文字消息用正文，图片 / 卡片 / 被移除的消息各有一句说明', () => {
        expect(groupChannelQuoteText(makeMessage(1, { text: '你好' }), t)).toBe(
            '你好'
        );
        expect(
            groupChannelQuoteText(makeMessage(1, { kind: 'image' }), t)
        ).toBe('view.channel_group.message.quote_image');
        expect(
            groupChannelQuoteText(
                makeMessage(1, {
                    kind: 'card',
                    card: {
                        type: 'event',
                        key: 'e1',
                        title: '活动标题',
                        text: '',
                        location: null,
                        worldId: null,
                        worldName: null,
                        atMs: 1
                    }
                }),
                t
            )
        ).toBe('活动标题');
        expect(
            groupChannelQuoteText(makeMessage(1, { removed: 'deleted' }), t)
        ).toBe('view.channel_group.message.quote_removed');
        expect(groupChannelQuoteText(undefined, t)).toBe(
            'view.channel_group.message.quote_missing'
        );
    });
});

describe('错误码文案', () => {
    it('已知错误码各有文案，未知的落到 unknown', () => {
        expect(groupChannelErrorKey('not_a_member')).toBe(
            'view.channel_group.errors.not_a_member'
        );
        expect(groupChannelErrorKey('verify_timeout')).toBe(
            'view.channel_group.errors.verify_timeout'
        );
        expect(groupChannelErrorKey('network')).toBe(
            'view.channel_group.errors.network'
        );
        // 云端安全复核后新增的两个错误码也要有各自的文案。
        expect(groupChannelErrorKey('presence_disabled')).toBe(
            'view.channel_group.errors.presence_disabled'
        );
        expect(groupChannelErrorKey('reverify_required')).toBe(
            'view.channel_group.errors.reverify_required'
        );
        expect(groupChannelErrorKey('export_truncated')).toBe(
            'view.channel_group.errors.export_truncated'
        );
        expect(groupChannelErrorKey('something_else')).toBe(
            'view.channel_group.errors.unknown'
        );
        expect(groupChannelErrorKey(null)).toBe(
            'view.channel_group.errors.unknown'
        );
    });

    it('从异常里认错误码（code / kind）', () => {
        expect(groupChannelErrorCodeOf({ code: 'muted' })).toBe('muted');
        expect(groupChannelErrorCodeOf({ kind: 'banned' })).toBe('banned');
        expect(groupChannelErrorCodeOf(new Error('boom'))).toBeNull();
        expect(groupChannelErrorCodeOf(null)).toBeNull();
    });
});

describe('输入区的成员名单', () => {
    it('在线成员折成输入区认的结构', () => {
        const members = groupChannelComposerMembers([
            makePresent(MY_USER_ID, '阿七', 'owner'),
            makePresent(OTHER_USER_ID, '小B')
        ]);
        expect(members.map((member) => member.userId)).toEqual([
            MY_USER_ID,
            OTHER_USER_ID
        ]);
        expect(members[0].role).toBe('host');
        expect(members[1].role).toBe('member');
    });
});
