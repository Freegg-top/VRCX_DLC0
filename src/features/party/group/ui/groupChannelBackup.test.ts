// @vitest-environment jsdom

// 群组频道聊天记录备份的内容：文件名、JSON 数据文件、HTML 阅读页。

import { describe, expect, it } from 'vitest';

import type { GroupChannelInfo, GroupChannelMessage } from './core';
import {
    buildGroupChannelBackupHtml,
    buildGroupChannelBackupJson,
    groupChannelBackupBaseName,
    sanitizeGroupChannelMessage
} from './groupChannelBackup';

const CHANNEL: GroupChannelInfo = {
    groupId: 'grp_1',
    title: '摸鱼群频道',
    groupName: '摸鱼群',
    groupIconUrl: null,
    createdByUserId: 'usr_owner',
    createdAtMs: 1,
    hostOnlyControls: false,
    vipSongPolicy: 'skip',
    pinned: [],
    memberCount: 12,
    lastSeq: 3
};

function makeMessage(
    seq: number,
    overrides: Partial<GroupChannelMessage> = {}
): GroupChannelMessage {
    return {
        seq,
        atMs: 1_700_000_000_000 + seq * 1000,
        from: {
            userId: 'usr_b',
            displayName: '小B',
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

const translate = (key: string) => key;

describe('groupChannelBackupBaseName', () => {
    it('`<群组名>-<yyyyMMdd-HHmm>`，按本地时间补零', () => {
        expect(
            groupChannelBackupBaseName('摸鱼群', new Date(2026, 11, 19, 18, 5))
        ).toBe('摸鱼群-20261219-1805');
        expect(
            groupChannelBackupBaseName('摸鱼群', new Date(2026, 0, 2, 3, 4))
        ).toBe('摸鱼群-20260102-0304');
    });

    it('文件名里的非法字符换成下划线；群组名为空退回 channel', () => {
        expect(
            groupChannelBackupBaseName(
                'a/b:c*?"<>|',
                new Date(2026, 0, 1, 0, 0)
            )
        ).toBe('a_b_c______-20260101-0000');
        expect(
            groupChannelBackupBaseName('   ', new Date(2026, 0, 1, 0, 0))
        ).toBe('channel-20260101-0000');
    });
});

describe('sanitizeGroupChannelMessage', () => {
    it('只保留约定里的字段：服务器多给的东西不进备份', () => {
        const dirty = {
            ...makeMessage(1),
            partyToken: 'secret-token',
            dataBase64: 'AAAA'
        } as unknown as GroupChannelMessage;
        const clean = sanitizeGroupChannelMessage(dirty);
        expect(Object.keys(clean).sort()).toEqual([
            'atMs',
            'card',
            'from',
            'image',
            'kind',
            'mentions',
            'reactions',
            'removed',
            'replyTo',
            'seq',
            'text'
        ]);
        expect(JSON.stringify(clean)).not.toContain('secret-token');
        expect(JSON.stringify(clean)).not.toContain('dataBase64');
    });

    it('图片只留占位信息（没有字节），已撤回 / 已删除的标记原样保留', () => {
        const clean = sanitizeGroupChannelMessage(
            makeMessage(2, {
                kind: 'image',
                text: '',
                image: {
                    imageId: 'img_1',
                    mime: 'image/png',
                    width: 4,
                    height: 3,
                    expired: true
                },
                removed: 'recalled',
                reactions: { heart: ['usr_a', 'usr_b'] }
            })
        );
        expect(clean.image).toEqual({
            imageId: 'img_1',
            mime: 'image/png',
            width: 4,
            height: 3,
            expired: true
        });
        expect(clean.removed).toBe('recalled');
        expect(clean.reactions).toEqual({ heart: ['usr_a', 'usr_b'] });
    });
});

describe('buildGroupChannelBackupJson', () => {
    it('导出时刻、频道信息、条数与全部消息', () => {
        const json = buildGroupChannelBackupJson({
            exportedAt: 1_700_000_000_000,
            channel: CHANNEL,
            messageCount: 2,
            messages: [makeMessage(1), makeMessage(2)]
        });
        const parsed = JSON.parse(json);
        expect(parsed.exportedAt).toBe(1_700_000_000_000);
        expect(parsed.channel).toEqual(CHANNEL);
        expect(parsed.messageCount).toBe(2);
        expect(parsed.messages).toHaveLength(2);
        expect(json.endsWith('\n')).toBe(true);
    });
});

describe('buildGroupChannelBackupHtml', () => {
    const payload = {
        exportedAt: 1_700_000_000_000,
        channel: CHANNEL,
        messageCount: 5,
        messages: [
            makeMessage(1, {
                from: {
                    userId: 'usr_owner',
                    displayName: '群主',
                    avatarUrl: null,
                    role: 'owner'
                },
                text: '第一条 <b>加粗</b>'
            }),
            makeMessage(2, {
                kind: 'image',
                text: '',
                image: {
                    imageId: 'img_1',
                    mime: 'image/png',
                    width: 640,
                    height: 480,
                    expired: false
                }
            }),
            makeMessage(3, {
                kind: 'card',
                text: '',
                card: {
                    type: 'instance',
                    key: 'k',
                    title: '开房标题',
                    text: '来玩',
                    location: 'wrld_x:1',
                    worldId: 'wrld_x',
                    worldName: '摸鱼世界',
                    atMs: 1
                }
            }),
            makeMessage(4, {
                reactions: { heart: ['usr_a', 'usr_b'] },
                replyTo: 1
            }),
            makeMessage(5, { removed: 'recalled' })
        ]
    };

    it('自包含的深色页面：日期分隔、发送者与角色标记、正文 / 卡片 / 图片占位 / 撤回 / 回应', () => {
        const html = buildGroupChannelBackupHtml(payload, {
            language: 'zh-CN',
            translate
        });
        expect(html.startsWith('<!doctype html>')).toBe(true);
        expect(html).toContain('<style>');
        expect(html).toContain('color-scheme: dark');
        expect(html).toContain('<title>摸鱼群频道</title>');
        expect(html).toContain('class="day"');
        expect(html).toContain('view.channel_group.message.role_owner');
        expect(html).toContain('view.channel_group.backup_image');
        expect(html).toContain('640×480');
        expect(html).toContain('view.channel_group.card.instance');
        expect(html).toContain('开房标题');
        expect(html).toContain('摸鱼世界');
        expect(html).toContain('view.channel.chat.reaction_heart');
        expect(html).toContain('view.channel_group.message.recalled');
        expect(html).toContain('view.channel_group.backup_html_messages');
        // 引用：写成「谁：原文」，不是光一个编号。
        expect(html).toContain('view.channel.chat.quote_line');
        expect(html).not.toContain('>#1<');
    });

    it('所有文字都转义：正文里的标签不会变成真的 HTML', () => {
        const html = buildGroupChannelBackupHtml(payload, {
            language: 'zh-CN',
            translate
        });
        expect(html).toContain('第一条 &lt;b&gt;加粗&lt;/b&gt;');
        expect(html).not.toContain('<b>加粗</b>');
    });

    it('引用的原文不在备份里：只留编号', () => {
        const html = buildGroupChannelBackupHtml(
            {
                ...payload,
                messageCount: 1,
                messages: [makeMessage(9, { replyTo: 999 })]
            },
            { language: 'zh-CN', translate }
        );
        expect(html).toContain('>#999<');
    });

    it('备份不完整时在页头写明', () => {
        const html = buildGroupChannelBackupHtml(payload, {
            language: 'zh-CN',
            translate,
            truncated: true
        });
        expect(html).toContain('view.channel_group.backup_truncated_saved');
    });

    it('没有消息时给出空状态而不是空白页', () => {
        const html = buildGroupChannelBackupHtml(
            { ...payload, messageCount: 0, messages: [] },
            { language: 'zh-CN', translate }
        );
        expect(html).toContain('view.channel_group.list.empty');
    });
});
