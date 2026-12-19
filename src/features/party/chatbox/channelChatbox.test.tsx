// @vitest-environment jsdom

import { act, render } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    ChannelInvite,
    ChannelMember,
    ChannelSnapshot,
    WatchItem
} from '../channel/channelProtocol';
import {
    resetChannelStoreForTests,
    type ChannelChatMessage,
    useChannelStore
} from '../channel/channelStore';
import {
    ChannelChatboxFeed,
    CHATBOX_STATUS_WRITE_DELAY_MS,
    collectNotifyLines,
    createNotifyCursor
} from './ChannelChatboxFeed';
import {
    applyChannelStatusLink,
    createNotifyThrottle,
    resetChannelChatboxSettingsForTests,
    CHANNEL_STATUS_PAGE_ID
} from './channelChatboxSettingsStore';
import {
    buildChannelChatboxStrings,
    buildGroupChannelChatboxStrings
} from './channelChatboxStrings';

// 聊天框命令在测试里全部换成假实现（组件只会用到这几个）。
const shell = vi.hoisted(() => ({
    channelSet: vi.fn(async () => {}),
    send: vi.fn(async () => ({ result: 'sent' as const, text: '' })),
    editorStateGet: vi.fn(async () => {
        throw new Error('no shell');
    })
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appChatboxChannelSet: shell.channelSet,
        appChatboxSend: shell.send,
        appChatboxEditorStateGet: shell.editorStateGet
    }
}));

const TEXT: Record<string, string> = {
    'view.channel.chatbox.name_sep': '、',
    'view.channel.common.names_more': '{names} 等 {count} 人',
    'view.channel.common.with_listen': '和 {names} 一起听（{count} 人）',
    'view.channel.common.with_watch': '和 {names} 一起看（{count} 人）',
    'view.channel.common.now_playing': '正在播放《{title}》',
    'view.channel.common.nothing_playing': '还没开始播放',
    'view.channel.common.at_channel':
        '在 {title} 频道，和 {names} 在一起（{count} 人）',
    'view.channel.chatbox.invite_line': '{name} 邀请你加入频道「{title}」',
    'view.channel.chatbox.mention_line': '{name}：{text}',
    'view.channel.chatbox.cinema_line': '{name} 在放映厅播放了《{title}》'
};

const t = ((key: string, params?: Record<string, unknown>) => {
    const template = TEXT[key] ?? key;
    return template.replace(/\{(\w+)\}/g, (_, name: string) =>
        String(params?.[name] ?? '')
    );
}) as unknown as TFunction;

const VIDEO: WatchItem = {
    uid: 'w1',
    bvid: 'BV1',
    cid: 1,
    title: '视频',
    cover: '',
    durationMs: 1000,
    live: false,
    addedBy: 'usr_b'
};

const SONG = {
    uid: 's1',
    id: 10,
    name: 'Supermarket Flowers',
    alias: [],
    artists: [{ id: 1, name: 'Ed Sheeran' }],
    album: { id: 1, name: '÷' },
    cover: '',
    durationMs: 200_000,
    fee: 0,
    mvId: 0,
    pop: 0
};

function member(userId: string, stage: ChannelMember['stage']): ChannelMember {
    return {
        userId,
        displayName: `名-${userId}`,
        avatarUrl: '',
        joinedAtMs: 0,
        role: userId === 'usr_a' ? 'host' : 'member',
        stage,
        report: null,
        synced: true
    };
}

function channel(
    members: ChannelMember[],
    listen: Partial<ChannelSnapshot['listen']> = {}
): ChannelSnapshot {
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
        listen: {
            state: null,
            rev: 0,
            anchorServerMs: 0,
            participants: [],
            ...listen
        },
        watch: {
            state: {
                kind: 'watch',
                queue: [VIDEO],
                currentUid: 'w1',
                positionMs: 0,
                playing: true
            },
            rev: 1,
            anchorServerMs: 0,
            participants: []
        }
    };
}

function invite(id: string): ChannelInvite {
    return {
        id,
        kind: 'channel',
        channel_id: 'c1',
        title: '摸鱼频道',
        from_user_id: 'usr_b',
        from_display_name: '名-usr_b',
        from_avatar_url: '',
        created_at: 0,
        expires_at: 0
    };
}

function message(
    seq: number,
    patch: Partial<ChannelChatMessage> = {}
): ChannelChatMessage {
    return {
        seq,
        fromUserId: 'usr_b',
        kind: 'text',
        atMs: 0,
        text: `消息${seq}`,
        image: null,
        item: null,
        replyTo: null,
        mentions: [],
        reactions: [],
        removed: null,
        ...patch
    };
}

describe('buildChannelChatboxStrings', () => {
    it('不在频道里时三项为空', () => {
        expect(
            buildChannelChatboxStrings({
                channel: null,
                myUserId: 'usr_a',
                myStage: null,
                t
            })
        ).toEqual({ channel: '', together: '', status: '' });
    });

    it('一起听：歌名 - 歌手 + 和谁一起听（含自己的人数）', () => {
        const snapshot = channel(
            [member('usr_a', 'listen'), member('usr_b', 'listen')],
            {
                state: {
                    kind: 'listen',
                    queue: [SONG],
                    currentUid: 's1',
                    positionMs: 0,
                    playing: true
                },
                participants: ['usr_a', 'usr_b']
            }
        );
        const strings = buildChannelChatboxStrings({
            channel: snapshot,
            myUserId: 'usr_a',
            myStage: 'listen',
            t
        });
        expect(strings.channel).toBe('摸鱼频道');
        expect(strings.together).toBe('和 名-usr_b 一起听（2 人）');
        expect(strings.status).toBe(
            '♪ 正在播放《Supermarket Flowers - Ed Sheeran》 · 和 名-usr_b 一起听（2 人）'
        );
    });

    it('只有自己一个人在听时不写「和谁」', () => {
        const snapshot = channel([member('usr_a', 'listen')], {
            state: {
                kind: 'listen',
                queue: [SONG],
                currentUid: 's1',
                positionMs: 0,
                playing: true
            },
            participants: ['usr_a']
        });
        const strings = buildChannelChatboxStrings({
            channel: snapshot,
            myUserId: 'usr_a',
            myStage: 'listen',
            t
        });
        expect(strings.together).toBe('');
        expect(strings.status).toBe(
            '♪ 正在播放《Supermarket Flowers - Ed Sheeran》'
        );
    });

    it('没参加活动时显示频道里有哪些人', () => {
        const snapshot = channel([
            member('usr_a', null),
            member('usr_b', 'watch'),
            member('usr_c', 'listen')
        ]);
        const strings = buildChannelChatboxStrings({
            channel: snapshot,
            myUserId: 'usr_a',
            myStage: null,
            t
        });
        expect(strings.together).toBe('');
        expect(strings.status).toBe(
            '在 摸鱼频道 频道，和 名-usr_b、名-usr_c 在一起（3 人）'
        );
    });
});

describe('buildGroupChannelChatboxStrings', () => {
    const nameOf = (userId: string) => `名-${userId}`;

    it('一起听：格式与普通频道一致，名字取在线名单', () => {
        const strings = buildGroupChannelChatboxStrings({
            title: '摸鱼群的频道',
            myUserId: 'usr_a',
            myStage: 'listen',
            stage: {
                state: {
                    kind: 'listen',
                    queue: [SONG],
                    currentUid: 's1',
                    positionMs: 0,
                    playing: true
                },
                rev: 1,
                anchorServerMs: 1,
                participants: ['usr_a', 'usr_b']
            },
            memberIds: ['usr_a', 'usr_b'],
            nameOf,
            t
        });
        expect(strings.channel).toBe('摸鱼群的频道');
        expect(strings.together).toBe('和 名-usr_b 一起听（2 人）');
        expect(strings.status).toBe(
            '♪ 正在播放《Supermarket Flowers - Ed Sheeran》 · 和 名-usr_b 一起听（2 人）'
        );
    });

    it('放映厅：播放三角 + 视频名', () => {
        const strings = buildGroupChannelChatboxStrings({
            title: '摸鱼群的频道',
            myUserId: 'usr_a',
            myStage: 'watch',
            stage: {
                state: {
                    kind: 'watch',
                    queue: [VIDEO],
                    currentUid: 'w1',
                    positionMs: 0,
                    playing: true
                },
                rev: 1,
                anchorServerMs: 1,
                participants: ['usr_a', 'usr_b', 'usr_c']
            },
            memberIds: ['usr_a', 'usr_b', 'usr_c'],
            nameOf,
            t
        });
        expect(strings.together).toBe('和 名-usr_b、名-usr_c 一起看（3 人）');
        expect(strings.status).toBe(
            '▶ 正在播放《视频》 · 和 名-usr_b、名-usr_c 一起看（3 人）'
        );
    });

    it('没参加活动时显示频道里有哪些人；没有频道名时三项为空', () => {
        const strings = buildGroupChannelChatboxStrings({
            title: '摸鱼群的频道',
            myUserId: 'usr_a',
            myStage: null,
            stage: null,
            memberIds: ['usr_a', 'usr_b'],
            nameOf,
            t
        });
        expect(strings.together).toBe('');
        expect(strings.status).toBe(
            '在 摸鱼群的频道 频道，和 名-usr_b 在一起（2 人）'
        );

        expect(
            buildGroupChannelChatboxStrings({
                title: '  ',
                myUserId: 'usr_a',
                myStage: 'listen',
                stage: null,
                memberIds: [],
                nameOf,
                t
            })
        ).toEqual({ channel: '', together: '', status: '' });
    });
});

describe('collectNotifyLines', () => {
    it('刚进入频道时不补发已有的邀请和消息', () => {
        const cursor = createNotifyCursor();
        expect(
            collectNotifyLines(cursor, {
                channel: channel([member('usr_a', null)]),
                invites: [invite('i1')],
                messages: [message(1), message(2)],
                myUserId: 'usr_a',
                myStage: null,
                t
            })
        ).toEqual([]);
        expect(cursor.lastMessageSeq).toBe(2);
    });

    it('新邀请、被 @、放映厅开始播放各发一行；自己发的不算', () => {
        const snapshot = channel([
            member('usr_a', null),
            member('usr_b', null)
        ]);
        const cursor = createNotifyCursor();
        collectNotifyLines(cursor, {
            channel: snapshot,
            invites: [],
            messages: [],
            myUserId: 'usr_a',
            myStage: null,
            t
        });
        const lines = collectNotifyLines(cursor, {
            channel: snapshot,
            invites: [invite('i2')],
            messages: [
                message(3, { mentions: ['usr_a'] }),
                message(4, { fromUserId: 'usr_a' }),
                message(5, {
                    kind: 'activity',
                    item: VIDEO,
                    text: null
                })
            ],
            myUserId: 'usr_a',
            myStage: null,
            t
        });
        expect(lines).toEqual([
            '名-usr_b 邀请你加入频道「摸鱼频道」',
            '名-usr_b：消息3',
            '名-usr_b 在放映厅播放了《视频》'
        ]);
        // 再跑一次不会重复发
        expect(
            collectNotifyLines(cursor, {
                channel: snapshot,
                invites: [invite('i2')],
                messages: [message(3)],
                myUserId: 'usr_a',
                myStage: null,
                t
            })
        ).toEqual([]);
    });

    it('我自己在放映厅时不提醒「开始播放」', () => {
        const snapshot = channel([member('usr_a', 'watch')]);
        const cursor = createNotifyCursor();
        collectNotifyLines(cursor, {
            channel: snapshot,
            invites: [],
            messages: [],
            myUserId: 'usr_a',
            myStage: 'watch',
            t
        });
        expect(
            collectNotifyLines(cursor, {
                channel: snapshot,
                invites: [],
                messages: [
                    message(1, { kind: 'activity', item: VIDEO, text: null })
                ],
                myUserId: 'usr_a',
                myStage: 'watch',
                t
            })
        ).toEqual([]);
    });
});

describe('createNotifyThrottle', () => {
    it('间隔内的提醒丢弃', () => {
        let now = 0;
        const allow = createNotifyThrottle(5000, () => now);
        expect(allow('a')).toBe(true);
        now = 1000;
        expect(allow('b')).toBe(false);
        now = 6000;
        expect(allow('')).toBe(false);
        expect(allow('c')).toBe(true);
    });
});

describe('applyChannelStatusLink', () => {
    function fakeCommands(
        options: { enabled?: boolean; pages?: number; maxPages?: number } = {}
    ) {
        const state = {
            config: {
                enabled: options.enabled ?? false,
                pages: Array.from({ length: options.pages ?? 0 }, (_, i) => ({
                    id: `p${i}`,
                    enabled: true,
                    seconds: 10,
                    lines: []
                }))
            },
            limits: {
                minPageSeconds: 5,
                maxPageSeconds: 60,
                maxPages: options.maxPages ?? 10
            },
            variables: ['channelstatus'] as never[],
            defaultFormats: {}
        };
        const set = vi.fn(async (config: unknown) => config);
        return {
            state,
            commands: {
                appChatboxEditorStateGet: vi.fn(async () => state),
                appChatboxConfigSet: set
            } as never,
            set
        };
    }

    it('打开时加一页并顺手打开聊天框', async () => {
        const fake = fakeCommands();
        await applyChannelStatusLink(fake.commands, true);
        const config = fake.set.mock.calls[0][0] as {
            enabled: boolean;
            pages: { id: string; seconds: number }[];
        };
        expect(config.enabled).toBe(true);
        expect(config.pages.map((page) => page.id)).toEqual([
            CHANNEL_STATUS_PAGE_ID
        ]);
        expect(config.pages[0].seconds).toBe(10);
    });

    it('页数到上限时不改配置并报错', async () => {
        const fake = fakeCommands({ pages: 2, maxPages: 2 });
        await expect(
            applyChannelStatusLink(fake.commands, true)
        ).rejects.toThrow('view.channel.chatbox.page_limit');
        expect(fake.set).not.toHaveBeenCalled();
    });
});

describe('ChannelChatboxFeed', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        shell.channelSet.mockClear();
        shell.send.mockClear();
        resetChannelStoreForTests();
        resetChannelChatboxSettingsForTests();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('进入频道后写入状态，卸载时清空', async () => {
        const { unmount } = render(<ChannelChatboxFeed />);
        act(() => {
            useChannelStore.setState({
                channel: channel([member('usr_a', null)])
            });
        });
        await act(async () => {
            vi.advanceTimersByTime(CHATBOX_STATUS_WRITE_DELAY_MS);
        });
        // 频道里只有我自己：状态行就是频道名
        expect(shell.channelSet).toHaveBeenCalledWith(
            '摸鱼频道',
            '',
            '摸鱼频道'
        );
        unmount();
        expect(shell.channelSet).toHaveBeenLastCalledWith('', '', '');
    });
});
