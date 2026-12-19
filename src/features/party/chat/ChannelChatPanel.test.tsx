// @vitest-environment jsdom

// 聊天面板的组件测试：控制器与外部服务全部换成假实现，
// 数据直接写进 `useChannelStore`，只验证界面与契约之间的行为。

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import en from '@/localization/en.json';

const mocks = vi.hoisted(() => ({
    controller: {
        markRead: vi.fn(),
        sendMessage: vi.fn(() => Promise.resolve()),
        retryMessage: vi.fn(),
        sendImage: vi.fn(() => Promise.resolve()),
        toggleReaction: vi.fn(() => Promise.resolve()),
        recallMessage: vi.fn(() => Promise.resolve()),
        deleteMessage: vi.fn(() => Promise.resolve()),
        sendNudge: vi.fn(() => Promise.resolve()),
        notifyTyping: vi.fn(),
        loadImage: vi.fn(() => Promise.resolve('blob:image-1')),
        setPinnedMessage: vi.fn(() => Promise.resolve({ ok: true })),
        enqueueWatchItems: vi.fn(() => Promise.resolve({ ok: true })),
        setStage: vi.fn(() => Promise.resolve({ ok: true })),
        invite: vi.fn(() => Promise.resolve({ ok: true })),
        refreshOnlineFriends: vi.fn(() => Promise.resolve())
    },
    toast: { add: vi.fn(), close: vi.fn() },
    openUserDialog: vi.fn(),
    copyTextToClipboard: vi.fn(() => Promise.resolve(true)),
    openExternalLink: vi.fn(() => Promise.resolve()),
    biliVideoDetail: vi.fn(() =>
        Promise.resolve({
            bvid: 'BV1xK4y1C7mQ',
            title: 'Test video',
            pic: 'https://example.com/cover.jpg',
            duration: 1210,
            cid: 123,
            pages: []
        })
    ),
    useWorldSummaries: vi.fn(() => new Map())
}));

vi.mock('./chatController', () => ({ channelController: mocks.controller }));
vi.mock('@/services/toastService', () => ({ toast: mocks.toast }));
vi.mock('@/services/dialogService', () => ({
    openUserDialog: mocks.openUserDialog
}));
vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));
vi.mock('@/services/shellIntegrationService', () => ({
    openExternalLink: mocks.openExternalLink
}));
vi.mock('@/features/mini-bili/miniBiliRepository', () => ({
    biliVideoDetail: mocks.biliVideoDetail
}));
vi.mock('@/lib/useWorldSummaries', () => ({
    useWorldSummaries: mocks.useWorldSummaries
}));
// jsdom 不会真的加载图片：头像组件换成直接渲染子节点的替身
vi.mock('@/ui/shadcn/avatar', () => ({
    Avatar: ({ children }: PropsWithChildren) => <span>{children}</span>,
    AvatarImage: ({ src }: { src?: string }) => <img src={src} alt="" />,
    AvatarFallback: ({ children }: PropsWithChildren) => <span>{children}</span>
}));

// 用真实的英文文案（带插值），断言读起来更直观
vi.mock('react-i18next', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-i18next')>();
    const t = (key: string, options?: Record<string, unknown>) => {
        const node = key
            .split('.')
            .reduce<unknown>(
                (acc, part) =>
                    acc && typeof acc === 'object'
                        ? (acc as Record<string, unknown>)[part]
                        : undefined,
                en
            );
        const template = typeof node === 'string' ? node : key;
        return options
            ? template.replace(/\{(\w+)\}/g, (_match, name: string) =>
                  String(options[name] ?? '')
              )
            : template;
    };
    return {
        ...actual,
        useTranslation: () => ({
            t,
            i18n: { language: 'en', changeLanguage: () => Promise.resolve() },
            ready: true
        })
    };
});

import type {
    ChannelMember,
    ChannelSnapshot,
    WatchItem
} from '@/features/party/channel/channelProtocol';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';
import {
    resetChannelStoreForTests,
    useChannelStore
} from '@/features/party/channel/channelStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useFriendStatsStore } from '@/state/friendStatsStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { ChannelChatPanel } from './ChannelChatPanel';
import { clearChatLinkCardCache } from './ChatLinkCards';

const NOW = Date.now();
const MINUTE = 60_000;

const scrollIntoViewSpy = vi.fn();

function member(
    userId: string,
    displayName: string,
    role: 'host' | 'member' = 'member',
    stage: 'listen' | 'watch' | null = null
): ChannelMember {
    return {
        userId,
        displayName,
        avatarUrl: '',
        joinedAtMs: NOW - 60 * MINUTE,
        role,
        stage,
        report: null,
        synced: true
    };
}

const MEMBERS = [
    member('usr_a', '阿七', 'host'),
    member('usr_b', '小B', 'member', 'watch'),
    member('usr_c', '青柠')
];

function channel(overrides: Partial<ChannelSnapshot> = {}): ChannelSnapshot {
    return {
        id: 'ch1',
        code: 'ABC123',
        title: '摸鱼频道',
        hostUserId: 'usr_a',
        createdAtMs: NOW - 60 * MINUTE,
        hostOnlyControls: false,
        vipSongPolicy: 'skip',
        pinned: [],
        eventSeq: 20,
        members: MEMBERS,
        listen: {
            state: null,
            rev: 0,
            anchorServerMs: 0,
            participants: []
        },
        watch: {
            state: null,
            rev: 0,
            anchorServerMs: 0,
            participants: []
        },
        ...overrides
    };
}

function message(
    overrides: Partial<ChannelChatMessage> & { seq: number }
): ChannelChatMessage {
    return {
        fromUserId: 'usr_b',
        kind: 'text',
        atMs: NOW - 30_000,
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

function watchItem(overrides: Partial<WatchItem> = {}): WatchItem {
    return {
        uid: 'uid-1',
        bvid: 'BV1xK4y1C7mQ',
        cid: 1,
        title: '【VRChat】但是摄像机有实体',
        cover: '',
        durationMs: 600_000,
        live: false,
        addedBy: 'usr_b',
        ...overrides
    };
}

type SetupOptions = {
    channel?: ChannelSnapshot | null;
    messages?: ChannelChatMessage[];
    lastReadSeq?: number;
    typingUserIds?: string[];
    variant?: 'full' | 'slim';
};

function setup({
    channel: snapshot = channel(),
    messages = [],
    lastReadSeq = 0,
    typingUserIds = [],
    variant = 'full'
}: SetupOptions = {}) {
    resetChannelStoreForTests();
    useChannelStore.setState({
        channel: snapshot,
        messages,
        lastReadSeq,
        typingUserIds
    });
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: 'usr_a' }
    }));
    return render(<ChannelChatPanel variant={variant} />);
}

function scrollTo(scroller: HTMLElement, scrollTop: number) {
    Object.defineProperty(scroller, 'scrollHeight', {
        configurable: true,
        value: 1000
    });
    Object.defineProperty(scroller, 'clientHeight', {
        configurable: true,
        value: 300
    });
    Object.defineProperty(scroller, 'scrollTop', {
        configurable: true,
        writable: true,
        value: scrollTop
    });
    fireEvent.scroll(scroller);
}

beforeEach(() => {
    vi.clearAllMocks();
    clearChatLinkCardCache();
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewSpy;
    useFriendRosterStore.setState({ friendsById: {} });
    useFriendStatsStore.setState({ ownerUserId: null, byUserId: {} });
});

afterEach(() => {
    cleanup();
});

describe('ChannelChatPanel · 消息列表', () => {
    it('groups consecutive messages and shows a time divider after five minutes', () => {
        setup({
            messages: [
                message({
                    seq: 1,
                    fromUserId: 'usr_b',
                    text: 'first',
                    atMs: NOW - 10 * MINUTE
                }),
                message({
                    seq: 2,
                    fromUserId: 'usr_b',
                    text: 'second',
                    atMs: NOW - 10 * MINUTE + 30_000
                }),
                message({
                    seq: 3,
                    fromUserId: 'usr_b',
                    text: 'later',
                    atMs: NOW - 60_000
                })
            ],
            lastReadSeq: 3
        });

        // 同一个人的三条消息：前两条并成一组，第三条隔了五分钟以上重新带头像和名字
        expect(screen.getAllByText('小B')).toHaveLength(2);
        expect(screen.getAllByTestId('chat-message')).toHaveLength(3);
        expect(screen.getAllByText(/^Today \d{2}:\d{2}$/)).toHaveLength(1);
    });

    it('shows the hover toolbar with reply, react, copy and more', async () => {
        const user = userEvent.setup();
        setup({
            messages: [message({ seq: 1, text: 'hello' })],
            lastReadSeq: 1
        });

        expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
        await user.hover(screen.getByTestId('chat-message'));

        expect(screen.getByRole('button', { name: 'Reply' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'React' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Copy text' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'More' })).toBeTruthy();
    });

    it('copies the message text', async () => {
        const user = userEvent.setup();
        setup({
            messages: [message({ seq: 1, text: 'copy me' })],
            lastReadSeq: 1
        });

        await user.hover(screen.getByTestId('chat-message'));
        await user.click(screen.getByRole('button', { name: 'Copy text' }));
        expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
            'copy me',
            expect.objectContaining({ successMessage: 'Copied' })
        );
    });

    it('shows the empty state', () => {
        setup({ messages: [] });
        expect(screen.getByText('No messages yet, say something')).toBeTruthy();
    });

    it('renders system rows as centered grey lines without avatars or tools', () => {
        setup({
            messages: [
                message({
                    seq: 1,
                    fromUserId: 'usr_c',
                    system: { type: 'joined' },
                    atMs: NOW - 60_000
                }),
                message({
                    seq: 2,
                    fromUserId: 'usr_c',
                    system: { type: 'left' },
                    atMs: NOW - 50_000
                }),
                message({
                    seq: 3,
                    fromUserId: 'usr_b',
                    system: { type: 'host_changed' },
                    atMs: NOW - 40_000
                }),
                message({
                    seq: 4,
                    fromUserId: 'usr_a',
                    system: { type: 'nudge', targetUserId: 'usr_b' },
                    atMs: NOW - 30_000
                }),
                message({
                    seq: 5,
                    fromUserId: 'usr_a',
                    system: { type: 'recalled' },
                    atMs: NOW - 20_000
                }),
                message({
                    seq: 6,
                    fromUserId: 'usr_a',
                    system: { type: 'deleted' },
                    atMs: NOW - 10_000
                })
            ],
            lastReadSeq: 6
        });

        expect(screen.getByText('青柠 joined the channel')).toBeTruthy();
        expect(screen.getByText('青柠 left the channel')).toBeTruthy();
        expect(screen.getByText('小B is now the host')).toBeTruthy();
        expect(screen.getByText('阿七 nudged 小B')).toBeTruthy();
        expect(screen.getByText('阿七 recalled a message')).toBeTruthy();
        expect(screen.getByText('A message was deleted')).toBeTruthy();
        expect(screen.getAllByTestId('chat-system-message')).toHaveLength(6);
        expect(
            screen.queryByRole('button', { name: /profile card/ })
        ).toBeNull();
    });

    it('hides removed messages unless another message quotes them', () => {
        setup({
            messages: [
                message({
                    seq: 1,
                    text: null,
                    removed: 'recalled',
                    atMs: NOW - 60_000
                }),
                message({
                    seq: 2,
                    fromUserId: 'usr_a',
                    system: { type: 'recalled' },
                    atMs: NOW - 59_000
                }),
                message({
                    seq: 3,
                    text: 'reply',
                    replyTo: 1,
                    atMs: NOW - 50_000
                })
            ],
            lastReadSeq: 3
        });

        expect(screen.getAllByTestId('chat-system-message')).toHaveLength(1);
        // 被引用的那条保留一行，引用条才有地方可跳
        expect(screen.getAllByTestId('chat-removed-message')).toHaveLength(1);
        expect(
            screen.getByText(/The message was recalled or deleted/)
        ).toBeTruthy();
    });

    it('shows who is typing', () => {
        setup({ messages: [], typingUserIds: ['usr_b'] });
        expect(screen.getByTestId('chat-typing').textContent).toContain(
            '小B is typing'
        );
    });

    it('shows a count when more than two people are typing', () => {
        setup({
            channel: channel({
                members: [...MEMBERS, member('usr_d', '夜航')]
            }),
            messages: [],
            typingUserIds: ['usr_b', 'usr_c', 'usr_d']
        });
        expect(screen.getByTestId('chat-typing').textContent).toContain(
            '3 people are typing'
        );
    });
});

describe('ChannelChatPanel · 表情回应', () => {
    it('toggles a reaction from the pills and from the picker', async () => {
        const user = userEvent.setup();
        setup({
            messages: [
                message({
                    seq: 7,
                    text: 'hi',
                    reactions: [
                        {
                            kind: 'thumb',
                            count: 2,
                            userIds: ['usr_b', 'usr_c']
                        },
                        { kind: 'heart', count: 1, userIds: ['usr_a'] }
                    ]
                })
            ],
            lastReadSeq: 7
        });

        const thumb = screen.getByRole('button', { name: 'Thumbs up' });
        expect(thumb.getAttribute('aria-pressed')).toBe('false');
        expect(
            screen
                .getByRole('button', { name: 'Heart' })
                .getAttribute('aria-pressed')
        ).toBe('true');
        await user.click(thumb);
        expect(mocks.controller.toggleReaction).toHaveBeenCalledWith(
            7,
            'thumb'
        );

        await user.hover(screen.getByTestId('chat-message'));
        await user.click(screen.getByRole('button', { name: 'React' }));
        const party = screen.getByRole('button', { name: 'Party' });
        expect(
            within(party.parentElement as HTMLElement).getAllByRole('button')
        ).toHaveLength(5);
        await user.click(party);
        expect(mocks.controller.toggleReaction).toHaveBeenCalledWith(
            7,
            'party'
        );
    });
});

describe('ChannelChatPanel · 回复引用', () => {
    it('shows the quote, jumps to the quoted message and sends with replyTo', async () => {
        const user = userEvent.setup();
        setup({
            messages: [
                message({
                    seq: 1,
                    fromUserId: 'usr_a',
                    text: '今晚放什么',
                    atMs: NOW - 20_000
                }),
                message({
                    seq: 2,
                    text: '放这个',
                    replyTo: 1,
                    atMs: NOW - 10_000
                })
            ],
            lastReadSeq: 2
        });

        const quote = screen.getByRole('button', { name: '阿七: 今晚放什么' });
        await user.click(quote);
        expect(scrollIntoViewSpy).toHaveBeenCalled();

        const rows = screen.getAllByTestId('chat-message');
        await user.hover(rows[1]);
        await user.click(screen.getByRole('button', { name: 'Reply' }));
        expect(screen.getByText('Replying to')).toBeTruthy();

        await user.type(screen.getByPlaceholderText('Message 摸鱼频道'), 'ok');
        await user.click(screen.getByRole('button', { name: 'Send' }));
        expect(mocks.controller.sendMessage).toHaveBeenCalledWith('ok', {
            replyTo: 2,
            mentions: []
        });
    });

    it('cancels the reply preview', async () => {
        const user = userEvent.setup();
        setup({
            messages: [message({ seq: 1, text: 'hello' })],
            lastReadSeq: 1
        });

        await user.hover(screen.getByTestId('chat-message'));
        await user.click(screen.getByRole('button', { name: 'Reply' }));
        await user.click(screen.getByRole('button', { name: 'Cancel reply' }));
        expect(screen.queryByText('Replying to')).toBeNull();
    });
});

describe('ChannelChatPanel · @ 提及', () => {
    it('opens the member picker and inserts the selected member', async () => {
        const user = userEvent.setup();
        setup({ messages: [] });

        const input = screen.getByPlaceholderText(
            'Message 摸鱼频道'
        ) as HTMLTextAreaElement;
        await user.type(input, '@');
        const picker = screen.getByTestId('chat-mention-picker');
        // 我自己不在候选里
        expect(within(picker).queryByText('阿七')).toBeNull();
        expect(within(picker).getByText('小B')).toBeTruthy();

        await user.keyboard('{ArrowDown}{Enter}');
        expect(input.value).toBe('@青柠 ');

        await user.type(input, 'hello');
        await user.keyboard('{Enter}');
        expect(mocks.controller.sendMessage).toHaveBeenCalledWith(
            '@青柠 hello',
            { replyTo: null, mentions: ['usr_c'] }
        );
    });

    it('highlights mentioned names and marks messages that mention me', () => {
        setup({
            messages: [
                message({
                    seq: 1,
                    text: '@阿七 这首歌不错',
                    mentions: ['usr_a']
                })
            ],
            lastReadSeq: 1
        });

        expect(screen.getByText('@阿七').getAttribute('data-mention')).toBe(
            'usr_a'
        );
        expect(screen.getByTestId('chat-mention-me')).toBeTruthy();
    });
});

describe('ChannelChatPanel · 图片', () => {
    it('loads sent images, opens the lightbox and shows the expired placeholder', async () => {
        const user = userEvent.setup();
        setup({
            messages: [
                message({
                    seq: 1,
                    kind: 'image',
                    image: { id: 'img-1', width: 1600, height: 900 }
                }),
                message({ seq: 2, kind: 'image', image: null })
            ],
            lastReadSeq: 2
        });

        expect(mocks.controller.loadImage).toHaveBeenCalledWith('img-1');
        const previews = await screen.findAllByRole('button', {
            name: 'Image preview'
        });
        expect(screen.getByText('Image expired')).toBeTruthy();

        await user.click(previews[0]);
        expect(screen.getByRole('dialog')).toBeTruthy();
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('stages a pasted image and sends it', async () => {
        const user = userEvent.setup();
        setup({ messages: [] });

        const input = screen.getByPlaceholderText('Message 摸鱼频道');
        const file = new File(['x'], 'a.png', { type: 'image/png' });
        const pasteEvent = new Event('paste', {
            bubbles: true,
            cancelable: true
        });
        Object.defineProperty(pasteEvent, 'clipboardData', {
            value: { files: [file] }
        });
        fireEvent(input, pasteEvent);

        expect(
            screen.getByRole('button', { name: 'Remove image' })
        ).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Send' }));
        await waitFor(() =>
            expect(mocks.controller.sendImage).toHaveBeenCalledWith(file)
        );
        expect(
            screen.queryByRole('button', { name: 'Remove image' })
        ).toBeNull();
    });

    it('stages an image picked with the file input', () => {
        const { container } = setup({ messages: [] });
        const file = new File(['x'], 'b.png', { type: 'image/png' });
        const fileInput = container.querySelector(
            'input[type="file"]'
        ) as HTMLInputElement;
        fireEvent.change(fileInput, { target: { files: [file] } });
        expect(
            screen.getByRole('button', { name: 'Remove image' })
        ).toBeTruthy();
    });
});

describe('ChannelChatPanel · 链接卡片', () => {
    it('renders a bilibili card and enqueues it for the cinema', async () => {
        const user = userEvent.setup();
        setup({
            messages: [
                message({
                    seq: 1,
                    text: '看看这个 https://www.bilibili.com/video/BV1xK4y1C7mQ'
                })
            ],
            lastReadSeq: 1
        });

        expect(mocks.biliVideoDetail).toHaveBeenCalledWith({
            bvid: 'BV1xK4y1C7mQ'
        });
        expect(await screen.findByText('Test video')).toBeTruthy();

        const link = screen.getByRole('link', {
            name: 'https://www.bilibili.com/video/BV1xK4y1C7mQ'
        });
        await user.click(link);
        expect(mocks.openExternalLink).toHaveBeenCalledWith(
            'https://www.bilibili.com/video/BV1xK4y1C7mQ'
        );

        await user.click(
            screen.getByRole('button', { name: 'Play in cinema' })
        );
        await waitFor(() =>
            expect(mocks.controller.enqueueWatchItems).toHaveBeenCalled()
        );
        const [items, playNow] = mocks.controller.enqueueWatchItems.mock
            .calls[0] as unknown as [WatchItem[], boolean];
        expect(playNow).toBe(true);
        expect(items[0]).toMatchObject({
            bvid: 'BV1xK4y1C7mQ',
            cid: 123,
            title: 'Test video',
            cover: 'https://example.com/cover.jpg',
            durationMs: 1_210_000,
            live: false,
            addedBy: 'usr_a'
        });
    });

    it('disables the card button when the video info is unavailable', async () => {
        mocks.biliVideoDetail.mockRejectedValueOnce(new Error('nope'));
        setup({
            messages: [
                message({
                    seq: 1,
                    text: 'https://www.bilibili.com/video/BV1xK4y1C7mQ'
                })
            ],
            lastReadSeq: 1
        });

        expect(
            await screen.findByText('Could not load the video info')
        ).toBeTruthy();
        expect(
            screen
                .getByRole('button', { name: 'Play in cinema' })
                .hasAttribute('disabled')
        ).toBe(true);
    });

    it('shows a hint for netease links', async () => {
        const user = userEvent.setup();
        setup({
            messages: [
                message({ seq: 1, text: 'https://music.163.com/#/song?id=1' })
            ],
            lastReadSeq: 1
        });

        await user.click(
            screen.getByRole('button', { name: 'Listen together' })
        );
        expect(mocks.toast.add).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Pick the song on the NetEase page'
            })
        );
    });

    it('disables the card buttons when not in a channel', () => {
        setup({
            channel: null,
            messages: [
                message({
                    seq: 1,
                    text: 'https://www.bilibili.com/video/BV1xK4y1C7mQ'
                })
            ],
            lastReadSeq: 1
        });

        expect(
            screen
                .getByRole('button', { name: 'Play in cinema' })
                .hasAttribute('disabled')
        ).toBe(true);
        expect(screen.getAllByText('Join the channel first')).toHaveLength(1);
    });
});

describe('ChannelChatPanel · 活动卡片', () => {
    it('renders the activity card and joins the cinema', async () => {
        const user = userEvent.setup();
        setup({
            messages: [
                message({ seq: 1, kind: 'activity', item: watchItem() })
            ],
            lastReadSeq: 1
        });

        expect(screen.getByText(/但是摄像机有实体/)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Watch' }));
        expect(mocks.controller.setStage).toHaveBeenCalledWith('watch');
    });
});

describe('ChannelChatPanel · 名片', () => {
    it('opens the member card and runs its actions', async () => {
        const user = userEvent.setup();
        setup({
            messages: [message({ seq: 1, text: 'hi' })],
            lastReadSeq: 1
        });

        await user.click(
            screen.getByRole('button', {
                name: 'Open the profile card of 小B'
            })
        );
        expect(screen.getByText('usr_b')).toBeTruthy();
        expect(screen.getByText('In the cinema')).toBeTruthy();

        await user.click(screen.getByRole('button', { name: 'View profile' }));
        expect(mocks.openUserDialog).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'usr_b', title: '小B' })
        );

        await user.click(screen.getByRole('button', { name: 'Nudge' }));
        expect(mocks.controller.sendNudge).toHaveBeenCalledWith('usr_b');
    });

    it('shows the host tag and hides the invite button for members', async () => {
        const user = userEvent.setup();
        useFriendRosterStore.setState({
            friendsById: {
                usr_a: { id: 'usr_a', displayName: '阿七' }
            } as never
        });
        setup({
            messages: [message({ seq: 1, fromUserId: 'usr_a', text: 'mine' })],
            lastReadSeq: 1
        });

        await user.click(
            screen.getByRole('button', {
                name: 'Open the profile card of 阿七'
            })
        );
        expect(screen.getByText('Host')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
        // 自己的名片没有「戳一戳」
        expect(screen.queryByRole('button', { name: 'Nudge' })).toBeNull();
    });
});

describe('ChannelChatPanel · 输入区', () => {
    it('does not send while an IME composition is active', async () => {
        const user = userEvent.setup();
        setup({ messages: [] });

        const input = screen.getByPlaceholderText('Message 摸鱼频道');
        await user.type(input, 'ni');
        fireEvent.compositionStart(input);
        await user.keyboard('{Enter}');
        expect(mocks.controller.sendMessage).not.toHaveBeenCalled();

        fireEvent.compositionEnd(input);
        await user.keyboard('{Enter}');
        expect(mocks.controller.sendMessage).toHaveBeenCalledWith('ni', {
            replyTo: null,
            mentions: []
        });
    });

    it('notifies typing and retries a failed message', async () => {
        const user = userEvent.setup();
        setup({
            messages: [
                message({
                    seq: 0,
                    localId: 'local-9',
                    fromUserId: 'usr_a',
                    text: 'oops',
                    failed: true
                })
            ]
        });

        expect(screen.getByText('Not delivered')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Retry' }));
        expect(mocks.controller.retryMessage).toHaveBeenCalledWith('local-9');

        await user.type(screen.getByPlaceholderText('Message 摸鱼频道'), 'a');
        expect(mocks.controller.notifyTyping).toHaveBeenCalled();
    });
});

describe('ChannelChatPanel · 未读与新消息', () => {
    it('marks read at the bottom and shows the new message pill when scrolled up', async () => {
        const user = userEvent.setup();
        setup({
            messages: [
                message({ seq: 1, text: 'one', atMs: NOW - 60_000 }),
                message({ seq: 2, text: 'two', atMs: NOW - 50_000 })
            ],
            lastReadSeq: 1
        });

        expect(screen.getByTestId('chat-unread-divider')).toBeTruthy();
        expect(mocks.controller.markRead).toHaveBeenCalled();

        const scroller = screen.getByTestId('channel-chat-scroll');
        scrollTo(scroller, 100);
        const pill = screen.getByTestId('chat-new-messages');
        expect(pill.textContent).toContain('1 new messages');

        await user.click(pill);
        expect(scroller.scrollTop).toBe(1000);
    });

    it('counts system rows as unread', () => {
        setup({
            messages: [
                message({ seq: 1, text: 'one', atMs: NOW - 60_000 }),
                message({
                    seq: 2,
                    fromUserId: 'usr_c',
                    system: { type: 'joined' },
                    atMs: NOW - 50_000
                })
            ],
            lastReadSeq: 1
        });

        expect(screen.getByTestId('chat-unread-divider')).toBeTruthy();
        expect(
            screen.getByTestId('chat-system-message').previousElementSibling
        ).toBe(screen.getByTestId('chat-unread-divider'));
    });
});

describe('ChannelChatPanel · 置顶', () => {
    it('shows the pinned bar and jumps to a pinned message', async () => {
        const user = userEvent.setup();
        setup({
            channel: channel({ pinned: [2, 1] }),
            messages: [
                message({
                    seq: 1,
                    fromUserId: 'usr_a',
                    text: 'first',
                    atMs: NOW - 60_000
                }),
                message({ seq: 2, text: 'second', atMs: NOW - 50_000 })
            ],
            lastReadSeq: 2
        });

        const bar = screen.getByTestId('chat-pinned-bar');
        expect(bar.textContent).toContain('小B: second');
        await user.click(bar);

        const popup = screen.getByText('Pinned messages')
            .parentElement as HTMLElement;
        await user.click(within(popup).getByText('first'));
        expect(scrollIntoViewSpy).toHaveBeenCalled();
    });

    it('lets the host pin, recall and delete from the more menu', async () => {
        setup({
            channel: channel({ pinned: [1] }),
            messages: [
                message({ seq: 5, text: 'theirs', atMs: NOW - 60_000 }),
                message({
                    seq: 6,
                    fromUserId: 'usr_a',
                    text: 'mine',
                    atMs: NOW - 50_000
                })
            ],
            lastReadSeq: 6
        });

        const rows = screen.getAllByTestId('chat-message');

        // 别人的消息（我是房主）：删除 + 置顶 + 取消全部置顶
        await userEvent.hover(rows[0]);
        const more = () =>
            within(rows[0]).getByRole('button', { name: 'More' });
        fireEvent.click(more());
        fireEvent.click(
            await screen.findByRole('menuitem', { name: 'Delete' })
        );
        expect(mocks.controller.deleteMessage).toHaveBeenCalledWith(5);

        fireEvent.click(more());
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
        expect(mocks.controller.setPinnedMessage).toHaveBeenCalledWith(5);

        fireEvent.click(more());
        fireEvent.click(
            await screen.findByRole('menuitem', { name: 'Unpin all' })
        );
        expect(mocks.controller.setPinnedMessage).toHaveBeenCalledWith(null);

        // 自己的消息：撤回
        await userEvent.hover(rows[1]);
        fireEvent.click(within(rows[1]).getByRole('button', { name: 'More' }));
        fireEvent.click(
            await screen.findByRole('menuitem', { name: 'Recall' })
        );
        expect(mocks.controller.recallMessage).toHaveBeenCalledWith(6);
    });
});

describe('ChannelChatPanel · 邀请好友', () => {
    it('invites an online friend from the header', async () => {
        const user = userEvent.setup();
        setup({ messages: [] });
        useChannelStore.setState({
            onlineFriends: [
                { user_id: 'usr_z', display_name: '路人', avatar_url: '' }
            ]
        });

        await user.click(
            screen.getByRole('button', { name: 'Invite friends' })
        );
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalled();
        await user.click(await screen.findByText('路人'));
        expect(mocks.controller.invite).toHaveBeenCalledWith('usr_z');
    });
});

describe('ChannelChatPanel · 精简版', () => {
    it('renders the slim variant', async () => {
        const user = userEvent.setup();
        setup({
            variant: 'slim',
            channel: channel({ pinned: [1] }),
            messages: [message({ seq: 1, text: 'hi', atMs: NOW - 60_000 })],
            lastReadSeq: 0,
            typingUserIds: ['usr_b']
        });

        expect(screen.getByText('Channel chat')).toBeTruthy();
        expect(screen.queryByTestId('chat-pinned-bar')).toBeNull();
        expect(screen.queryByTestId('chat-unread-divider')).toBeNull();
        expect(screen.getByTestId('chat-typing')).toBeTruthy();

        const input = screen.getByPlaceholderText(
            'Say something…'
        ) as HTMLInputElement;
        expect(input.tagName).toBe('INPUT');
        await user.type(input, 'yo{Enter}');
        expect(mocks.controller.sendMessage).toHaveBeenCalledWith('yo', {
            replyTo: null,
            mentions: []
        });

        // 精简版的悬停条只有「更多」
        await user.hover(screen.getByTestId('chat-message'));
        expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
        expect(screen.getByRole('button', { name: 'More' })).toBeTruthy();
    });

    it('renders compact activity and link cards', async () => {
        setup({
            variant: 'slim',
            messages: [
                message({
                    seq: 1,
                    kind: 'activity',
                    item: watchItem({ cover: 'https://example.com/cover.jpg' }),
                    atMs: NOW - 60_000
                }),
                message({
                    seq: 2,
                    text: 'https://www.bilibili.com/video/BV1xK4y1C7mQ',
                    atMs: NOW - 50_000
                })
            ],
            lastReadSeq: 2
        });

        const activity = screen.getByTestId('chat-activity-card');
        expect(activity.getAttribute('data-density')).toBe('slim');
        expect(
            within(activity).getByRole('button', { name: 'Watch' })
        ).toBeTruthy();
        // 24px 小缩略图，没有完整版的大封面
        expect(activity.querySelector('.w-11')).toBeNull();
        expect(activity.querySelector('.w-6')).toBeTruthy();
        expect(activity.textContent).toContain('但是摄像机有实体');

        const card = screen.getByTestId('chat-link-card');
        expect(card.getAttribute('data-density')).toBe('slim');
        const title = await within(card).findByText('Test video');
        expect(title.className).toContain('truncate');
        // 精简版不显示域名那一行
        expect(screen.queryByText('bilibili.com · 20:10')).toBeNull();
        expect(
            within(card).getByRole('button', { name: 'Play in cinema' })
        ).toBeTruthy();
    });

    it('keeps the full cards in the full variant', async () => {
        setup({
            messages: [
                message({
                    seq: 1,
                    kind: 'activity',
                    item: watchItem({ cover: 'https://example.com/cover.jpg' }),
                    atMs: NOW - 60_000
                }),
                message({
                    seq: 2,
                    text: 'https://www.bilibili.com/video/BV1xK4y1C7mQ',
                    atMs: NOW - 50_000
                })
            ],
            lastReadSeq: 2
        });

        const activity = screen.getByTestId('chat-activity-card');
        expect(activity.getAttribute('data-density')).toBe('full');
        expect(activity.querySelector('.w-11')).toBeTruthy();

        const card = screen.getByTestId('chat-link-card');
        expect(card.getAttribute('data-density')).toBe('full');
        expect(
            await within(card).findByText('bilibili.com · 20:10')
        ).toBeTruthy();
    });

    it('renders system rows in the slim variant too', () => {
        setup({
            variant: 'slim',
            messages: [
                message({
                    seq: 1,
                    fromUserId: 'usr_c',
                    system: { type: 'joined' }
                })
            ],
            lastReadSeq: 1
        });
        expect(screen.getByText('青柠 joined the channel')).toBeTruthy();
    });
});
