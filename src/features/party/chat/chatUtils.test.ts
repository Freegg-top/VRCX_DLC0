// 聊天界面纯计算的测试：消息分组、时间分隔线、链接与 @ 的识别。

import { describe, expect, it } from 'vitest';

import type { ChannelChatMessage } from '@/features/party/channel/channelStore';

import {
    avatarInitial,
    buildChatRows,
    CHAT_GROUP_GAP_MS,
    chatLinkHost,
    chatLinkLabel,
    detectChatLinkCards,
    findChatUrlTokens,
    formatChatClock,
    formatChatDivider,
    formatChatDuration,
    matchChatMentionUserIds,
    safeChatAvatarUrl,
    tokenizeChatText
} from './chatUtils';

const BASE_AT = Date.parse('2026-12-18T14:00:00Z');

function message(
    overrides: Partial<ChannelChatMessage> & { seq: number }
): ChannelChatMessage {
    return {
        fromUserId: 'usr_a',
        kind: 'text',
        atMs: BASE_AT,
        text: null,
        image: null,
        item: null,
        replyTo: null,
        mentions: [],
        reactions: [],
        removed: null,
        ...overrides
    };
}

describe('buildChatRows', () => {
    it('groups consecutive messages from the same person', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1, atMs: BASE_AT }),
                message({ seq: 2, atMs: BASE_AT + 30_000 }),
                message({ seq: 3, atMs: BASE_AT + 60_000, fromUserId: 'usr_b' })
            ],
            3
        );
        expect(rows.map((row) => row.showHeader)).toEqual([true, false, true]);
        expect(rows.some((row) => row.showTimeDivider)).toBe(false);
        expect(rows.some((row) => row.showUnreadDivider)).toBe(false);
    });

    it('starts a new group and shows a time divider after five minutes', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1, atMs: BASE_AT }),
                message({ seq: 2, atMs: BASE_AT + CHAT_GROUP_GAP_MS + 1 })
            ],
            2
        );
        expect(rows[0].showTimeDivider).toBe(false);
        expect(rows[1].showTimeDivider).toBe(true);
        expect(rows[1].showHeader).toBe(true);
    });

    it('breaks the group on replies and activity cards', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1 }),
                message({ seq: 2, replyTo: 1 }),
                message({ seq: 3 }),
                message({ seq: 4, kind: 'activity' }),
                message({ seq: 5 })
            ],
            5
        );
        expect(rows.map((row) => row.kind)).toEqual([
            'message',
            'message',
            'message',
            'activity',
            'message'
        ]);
        expect(rows.map((row) => row.showHeader)).toEqual([
            true,
            true,
            false,
            false,
            true
        ]);
    });

    it('renders system rows without headers and without time dividers', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1, atMs: BASE_AT }),
                message({
                    seq: 2,
                    atMs: BASE_AT + 10_000,
                    system: { type: 'joined' }
                }),
                message({ seq: 3, atMs: BASE_AT + 20_000 })
            ],
            3
        );
        expect(rows.map((row) => row.kind)).toEqual([
            'message',
            'system',
            'message'
        ]);
        expect(rows[1].showHeader).toBe(false);
        expect(rows[1].showTimeDivider).toBe(false);
        // 系统行把前后同一个人的消息分成两组
        expect(rows[2].showHeader).toBe(true);
    });

    it('computes the time gap against the last real message', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1, atMs: BASE_AT }),
                message({
                    seq: 2,
                    atMs: BASE_AT + 60_000,
                    system: { type: 'left' }
                }),
                message({
                    seq: 3,
                    atMs: BASE_AT + CHAT_GROUP_GAP_MS + 1
                })
            ],
            3
        );
        expect(rows[2].showTimeDivider).toBe(true);
    });

    it('skips removed messages unless another message quotes them', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1, removed: 'recalled' }),
                message({ seq: 2, removed: 'deleted' }),
                message({ seq: 3, fromUserId: 'usr_b', replyTo: 2 }),
                message({ seq: 4, fromUserId: 'usr_b' })
            ],
            4
        );
        expect(rows.map((row) => row.message.seq)).toEqual([2, 3, 4]);
        expect(rows[0].kind).toBe('removed');
        // 引用别人的消息自己带头像和名字；紧接着的下一条并进同一组
        expect(rows[1].showHeader).toBe(true);
        expect(rows[2].showHeader).toBe(false);
    });

    it('moves the unread divider to the next rendered row', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1, removed: 'deleted' }),
                message({ seq: 2, fromUserId: 'usr_b' })
            ],
            0
        );
        expect(rows.map((row) => row.message.seq)).toEqual([2]);
        expect(rows[0].showUnreadDivider).toBe(true);
    });

    it('marks the first unread message and ignores pending ones', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1 }),
                message({ seq: 2 }),
                message({ seq: 3, pending: true }),
                message({ seq: 4, localId: 'local-1', pending: true })
            ],
            1
        );
        expect(rows.map((row) => row.showUnreadDivider)).toEqual([
            false,
            true,
            false,
            false
        ]);
        // 未读分隔线会让后面同一个人的消息重新开始一组
        expect(rows[1].showHeader).toBe(true);
        expect(rows[3].key).toBe('local:local-1');
    });

    it('counts system rows as unread', () => {
        const rows = buildChatRows(
            [
                message({ seq: 1 }),
                message({
                    seq: 2,
                    system: { type: 'nudge', targetUserId: 'usr_b' }
                })
            ],
            1
        );
        expect(rows[1].showUnreadDivider).toBe(true);
    });
});

describe('time labels', () => {
    it('formats the clock in 24 hours', () => {
        expect(formatChatClock(BASE_AT, 'en')).toMatch(/^\d{2}:\d{2}$/);
    });

    it('labels today and yesterday', () => {
        const labels = { today: 'Today', yesterday: 'Yesterday' };
        expect(formatChatDivider(BASE_AT, BASE_AT + 60_000, 'en', labels)).toBe(
            `Today ${formatChatClock(BASE_AT, 'en')}`
        );
        const yesterdayAt = BASE_AT - 24 * 60 * 60 * 1000;
        expect(formatChatDivider(yesterdayAt, BASE_AT, 'en', labels)).toBe(
            `Yesterday ${formatChatClock(yesterdayAt, 'en')}`
        );
    });

    it('falls back to a date for older messages', () => {
        const old = Date.parse('2025-01-02T10:00:00Z');
        const label = formatChatDivider(old, BASE_AT, 'en', {
            today: 'Today',
            yesterday: 'Yesterday'
        });
        expect(label).not.toContain('Today');
        expect(label).toContain('2025');
    });

    it('formats durations', () => {
        expect(formatChatDuration(75_000)).toBe('1:15');
        expect(formatChatDuration(3_723_000)).toBe('1:02:03');
    });
});

describe('links', () => {
    it('finds scheme urls and trims trailing punctuation', () => {
        const tokens = findChatUrlTokens(
            'see https://example.com/a?b=1, and https://example.com/c).'
        );
        expect(tokens.map((token) => token.value)).toEqual([
            'https://example.com/a?b=1',
            'https://example.com/c'
        ]);
        expect(tokens[1].href).toBe('https://example.com/c');
    });

    it('finds bare bilibili and netease hosts but not version numbers', () => {
        const tokens = findChatUrlTokens(
            'bilibili.com/video/BV1xK4y1C7mQ v1.2 music.163.com/song?id=1'
        );
        expect(tokens.map((token) => token.href)).toEqual([
            'https://bilibili.com/video/BV1xK4y1C7mQ',
            'https://music.163.com/song?id=1'
        ]);
    });

    it('detects bilibili long links, short links and bare bv ids', () => {
        const cards = detectChatLinkCards(
            'https://www.bilibili.com/video/BV1xK4y1C7mQ https://b23.tv/abc BV1yK4y2D8nR'
        );
        expect(cards).toHaveLength(3);
        expect(cards[0]).toMatchObject({
            kind: 'bili',
            bvid: 'BV1xK4y1C7mQ',
            shortLink: false
        });
        expect(cards[1]).toMatchObject({
            kind: 'bili',
            bvid: null,
            shortLink: true
        });
        expect(cards[2]).toMatchObject({ kind: 'bili', bvid: 'BV1yK4y2D8nR' });
    });

    it('detects netease songs and playlists', () => {
        const cards = detectChatLinkCards(
            'https://music.163.com/#/song?id=1 https://music.163.com/playlist?id=2'
        );
        expect(cards.map((card) => card.kind)).toEqual(['netease', 'netease']);
        expect(cards[0]).toMatchObject({ itemKind: 'song' });
        expect(cards[1]).toMatchObject({ itemKind: 'playlist' });
    });

    it('ignores plain links', () => {
        expect(detectChatLinkCards('https://example.com/page')).toEqual([]);
    });

    it('does not duplicate a bv id that is part of a link', () => {
        const cards = detectChatLinkCards(
            'https://www.bilibili.com/video/BV1xK4y1C7mQ'
        );
        expect(cards).toHaveLength(1);
    });

    it('formats host and label', () => {
        expect(chatLinkHost('https://www.bilibili.com/video/BV1')).toBe(
            'bilibili.com'
        );
        expect(chatLinkLabel('https://www.bilibili.com/video/BV1')).toBe(
            'bilibili.com/video/BV1'
        );
    });
});

describe('mentions', () => {
    const targets = [
        { userId: 'usr_a', name: '阿七' },
        { userId: 'usr_b', name: '小B' }
    ];

    it('splits text into plain text, links and mention pills', () => {
        const tokens = tokenizeChatText(
            'hi @阿七 see https://example.com and @小B',
            targets
        );
        expect(tokens.map((token) => token.type)).toEqual([
            'text',
            'mention',
            'text',
            'link',
            'text',
            'mention'
        ]);
        expect(tokens[1]).toMatchObject({ userId: 'usr_a', value: '@阿七' });
        expect(tokens[5]).toMatchObject({ userId: 'usr_b', value: '@小B' });
    });

    it('does not treat an email-like prefix as a mention', () => {
        const tokens = tokenizeChatText('mail me@阿七', targets);
        expect(tokens).toEqual([{ type: 'text', value: 'mail me@阿七' }]);
    });

    it('collects the mentioned user ids', () => {
        expect(matchChatMentionUserIds('@小B and @小B again', targets)).toEqual(
            ['usr_b']
        );
        expect(matchChatMentionUserIds('nobody', targets)).toEqual([]);
    });
});

describe('avatars', () => {
    it('only accepts https avatar urls', () => {
        expect(safeChatAvatarUrl('https://example.com/a.png')).toBe(
            'https://example.com/a.png'
        );
        expect(safeChatAvatarUrl('http://example.com/a.png')).toBeNull();
        expect(safeChatAvatarUrl('javascript:alert(1)')).toBeNull();
        expect(safeChatAvatarUrl(null)).toBeNull();
    });

    it('takes the first character as the placeholder letter', () => {
        expect(avatarInitial('阿七')).toBe('阿');
        expect(avatarInitial('  bob')).toBe('B');
        expect(avatarInitial('')).toBe('?');
    });
});
