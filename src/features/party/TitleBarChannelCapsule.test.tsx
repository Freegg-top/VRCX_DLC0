// @vitest-environment jsdom

// 顶栏频道按钮：图标按钮的样式、三种状态下的圆点、未读角标、悬停说明、下拉菜单各项。

import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    controller: {
        init: vi.fn(),
        dispose: vi.fn(),
        handleIdentityChange: vi.fn(),
        refreshConfig: vi.fn(),
        setNavigate: vi.fn(),
        setEnabled: vi.fn(),
        refreshOnlineFriends: vi.fn(() => Promise.resolve()),
        invite: vi.fn(() => Promise.resolve({ ok: true })),
        setStage: vi.fn(() => Promise.resolve({ ok: true })),
        leaveChannel: vi.fn(() => Promise.resolve())
    },
    toastAdd: vi.fn()
}));

vi.mock('@/features/party/channel/channelController', () => ({
    channelController: mocks.controller
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

vi.mock('@/services/windowModeService', () => ({
    runAfterRestoringNormalWindow: (callback: () => void) => callback()
}));

import { useChannelStore } from '@/features/party/channel/channelStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useShellStore } from '@/state/shellStore';

import {
    useGroupChannelStore,
    type GroupChannelListItem
} from './group/ui/core';
import {
    makeChannel,
    makeMessage,
    renderInRouter,
    seedStores
} from './shell/channelTestFixtures';
import { TitleBarChannelCapsule } from './TitleBarChannelCapsule';

beforeEach(() => {
    seedStores();
    useGroupChannelStore.setState({ list: null });
    usePreferencesStore.setState({ simpleMode: false });
    useShellStore.setState({
        windowDisplayMode: 'normal',
        shortcutHintsVisible: false
    });
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

function iconClass(button: HTMLElement) {
    return button.querySelector('svg')?.getAttribute('class') ?? '';
}

describe('TitleBarChannelCapsule 按钮与状态', () => {
    it('没在频道里：与其它标题栏图标按钮同款的 Hash 图标按钮，点击跳频道页', async () => {
        const user = userEvent.setup();
        renderInRouter(<TitleBarChannelCapsule />, { path: '/feed' });

        const capsule = screen.getByTestId('channel-capsule');
        expect(capsule.getAttribute('data-state')).toBe('idle');
        expect(capsule.getAttribute('aria-label')).toBe(
            'view.channel.common.channel'
        );
        // 同一套 Button 变体与标题栏图标按钮类名：28px、圆角矩形、不是胶囊。
        expect(capsule.getAttribute('data-variant')).toBe('ghost');
        expect(capsule.getAttribute('data-size')).toBe('icon-sm');
        expect(capsule.className).toContain('size-7');
        expect(capsule.className).toContain('rounded-md');
        expect(capsule.className).toContain('text-muted-foreground');
        expect(capsule.className).not.toContain('rounded-full');
        expect(iconClass(capsule)).toContain('lucide-hash');
        expect(screen.queryByTestId('channel-capsule-dot')).toBeNull();
        expect(screen.queryByTestId('channel-capsule-unread')).toBeNull();

        await user.click(capsule);
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/channel'
        );
    });

    it('在频道里、没参加活动：没有状态圆点', () => {
        useChannelStore.setState({ channel: makeChannel() });
        renderInRouter(<TitleBarChannelCapsule />);

        const capsule = screen.getByTestId('channel-capsule');
        expect(capsule.getAttribute('data-state')).toBe('room');
        expect(capsule.getAttribute('aria-label')).toBe('摸鱼频道');
        expect(capsule.getAttribute('data-variant')).toBe('ghost');
        expect(capsule.getAttribute('data-size')).toBe('icon-sm');
        expect(capsule.className).toContain('size-7');
        expect(capsule.className).toContain('rounded-md');
        expect(screen.queryByTestId('channel-capsule-dot')).toBeNull();
    });

    it.each([
        ['synced', 'bg-[#22c55e]'],
        ['syncing', 'bg-[#f59e0b]'],
        ['reconnecting', 'bg-[#ec4141]']
    ] as const)(
        '在频道里、正在参加活动（%s）：右下角的状态小圆点',
        (status, colorClass) => {
            useChannelStore.setState({
                channel: makeChannel(),
                myStage: 'listen',
                stageSync: {
                    listen: { status, driftMs: null },
                    watch: { status: 'synced', driftMs: null }
                }
            });
            renderInRouter(<TitleBarChannelCapsule />);

            const capsule = screen.getByTestId('channel-capsule');
            expect(capsule.getAttribute('data-state')).toBe('stage');
            expect(capsule.getAttribute('data-stage')).toBe('listen');

            const dot = screen.getByTestId('channel-capsule-dot');
            expect(dot.getAttribute('data-status')).toBe(status);
            expect(dot.className).toContain(colorClass);
            expect(dot.className).toContain('size-1.5');
            expect(dot.className).toContain('right-0.5');
            expect(dot.className).toContain('bottom-0.5');
        }
    );

    it('有未读消息时右上角出现红色数字角标，超过 99 显示 99+', () => {
        useChannelStore.setState({
            channel: makeChannel(),
            messages: [makeMessage(1), makeMessage(2), makeMessage(3)],
            lastReadSeq: 1
        });
        const view = renderInRouter(<TitleBarChannelCapsule />);
        expect(screen.getByTestId('channel-capsule-unread').textContent).toBe(
            '2'
        );
        view.unmount();

        useChannelStore.setState({
            messages: Array.from({ length: 120 }, (_, index) =>
                makeMessage(index + 1)
            ),
            lastReadSeq: 0
        });
        renderInRouter(<TitleBarChannelCapsule />);
        expect(screen.getByTestId('channel-capsule-unread').textContent).toBe(
            '99+'
        );
    });

    it('简洁模式 / 侧栏窗口模式：还是同一个图标按钮（图标 + 角标）', () => {
        useChannelStore.setState({
            channel: makeChannel(),
            messages: [makeMessage(1)],
            lastReadSeq: 0
        });
        usePreferencesStore.setState({ simpleMode: true });
        useShellStore.setState({ windowDisplayMode: 'sidebar' });
        renderInRouter(<TitleBarChannelCapsule />);

        const capsule = screen.getByTestId('channel-capsule');
        expect(capsule.getAttribute('data-size')).toBe('icon-sm');
        expect(capsule.textContent).not.toContain('摸鱼频道');
        expect(screen.getByTestId('channel-capsule-unread').textContent).toBe(
            '1'
        );
    });
});

describe('TitleBarChannelCapsule 悬停说明', () => {
    async function hoverCard(user: ReturnType<typeof userEvent.setup>) {
        await user.hover(screen.getByTestId('channel-capsule'));
        // 悬停卡有 400ms 的延迟，等说明文字（正在播放的内容）出现。
        const description = await screen.findByText(
            'view.channel.common.now_playing',
            undefined,
            { timeout: 2000 }
        );
        return description.closest('[data-slot="hover-card-content"]');
    }

    it('在频道里、正在参加活动：频道名 +「N 人已同步」+ 正在播放的内容 +「打开频道菜单」', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({ channel: makeChannel(), myStage: 'listen' });
        renderInRouter(<TitleBarChannelCapsule />);

        const card = await hoverCard(user);
        expect(card?.textContent).toContain('摸鱼频道');
        expect(card?.textContent).toContain('view.channel.common.synced_count');
        expect(card?.textContent).toContain(
            'view.channel.shell.capsule_open_menu'
        );
    });

    it('在频道里、没参加活动：频道名 +「N 人在听 · N 人在看」', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({ channel: makeChannel() });
        renderInRouter(<TitleBarChannelCapsule />);

        const card = await hoverCard(user);
        expect(card?.textContent).toContain('摸鱼频道');
        expect(card?.textContent).toContain(
            'view.channel.common.listening_count · view.channel.common.watching_count'
        );
    });

    it('没在频道里：标题是「频道」，提示去创建或加入', async () => {
        const user = userEvent.setup();
        renderInRouter(<TitleBarChannelCapsule />);

        await user.hover(screen.getByTestId('channel-capsule'));
        const description = await screen.findByText(
            'view.channel.shell.capsule_not_in_channel',
            undefined,
            { timeout: 2000 }
        );
        const card = description.closest('[data-slot="hover-card-content"]');
        expect(card?.textContent).toContain('view.channel.common.channel');
        expect(card?.textContent).toContain(
            'view.channel.shell.capsule_open_channel'
        );
    });
});

describe('TitleBarChannelCapsule 下拉菜单', () => {
    beforeEach(() => {
        useChannelStore.setState({
            channel: makeChannel(),
            messages: [makeMessage(1), makeMessage(2)],
            lastReadSeq: 0
        });
    });

    async function openMenu(user: ReturnType<typeof userEvent.setup>) {
        await user.click(screen.getByTestId('channel-capsule'));
        return screen.findByTestId('channel-capsule-menu');
    }

    it('频道头 + 六个菜单项', async () => {
        const user = userEvent.setup();
        renderInRouter(<TitleBarChannelCapsule />, { path: '/feed' });

        const menu = await openMenu(user);
        expect(menu.textContent).toContain('摸鱼频道');
        expect(menu.textContent).toContain('view.channel.common.host');
        for (const id of [
            'channel-menu-chat',
            'channel-menu-listen',
            'channel-menu-watch',
            'channel-menu-invite',
            'channel-menu-copy-code',
            'channel-menu-leave'
        ]) {
            expect(screen.getByTestId(id)).toBeTruthy();
        }
        // 邀请码显示在「复制邀请码」右边。
        expect(
            screen.getByTestId('channel-menu-copy-code').textContent
        ).toContain('7K2Q9M');
    });

    it('聊天室：跳频道页', async () => {
        const user = userEvent.setup();
        renderInRouter(<TitleBarChannelCapsule />, { path: '/feed' });

        await openMenu(user);
        await user.click(screen.getByTestId('channel-menu-chat'));
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/channel'
        );
    });

    it('一起听：没参加时申请参加', async () => {
        const user = userEvent.setup();
        renderInRouter(<TitleBarChannelCapsule />);

        await openMenu(user);
        await user.click(screen.getByTestId('channel-menu-listen'));
        expect(mocks.controller.setStage).toHaveBeenCalledWith('listen');
    });

    it('一起听：已经在参加就直接回网易云页', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({ myStage: 'listen' });
        renderInRouter(<TitleBarChannelCapsule />, { path: '/feed' });

        await openMenu(user);
        await user.click(screen.getByTestId('channel-menu-listen'));
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/netease-music'
        );
    });

    it('放映厅：申请参加', async () => {
        const user = userEvent.setup();
        renderInRouter(<TitleBarChannelCapsule />);

        await openMenu(user);
        await user.click(screen.getByTestId('channel-menu-watch'));
        expect(mocks.controller.setStage).toHaveBeenCalledWith('watch');
    });

    it('邀请好友：菜单收起，弹出在线好友浮层', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({
            enabled: true,
            onlineFriends: [
                { user_id: 'usr_new', display_name: '新人', avatar_url: '' }
            ]
        });
        renderInRouter(<TitleBarChannelCapsule />);

        await openMenu(user);
        await user.click(screen.getByTestId('channel-menu-invite'));

        expect(
            await screen.findByTestId('channel-invite-popover')
        ).toBeTruthy();
        await waitFor(() => {
            expect(screen.queryByTestId('channel-capsule-menu')).toBeNull();
        });
        expect(screen.getByTestId('channel-friend-usr_new')).toBeTruthy();
    });

    it('复制邀请码：写剪贴板并提示成功', async () => {
        const user = userEvent.setup();
        renderInRouter(<TitleBarChannelCapsule />);

        await openMenu(user);
        await user.click(screen.getByTestId('channel-menu-copy-code'));

        // `userEvent.setup()` 会给 `navigator.clipboard` 装一个内存剪贴板。
        await waitFor(async () => {
            expect(await navigator.clipboard.readText()).toBe('7K2Q9M');
        });
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'view.channel.shell.invite_code_copied'
        });
    });

    it('退出频道', async () => {
        const user = userEvent.setup();
        renderInRouter(<TitleBarChannelCapsule />);

        await openMenu(user);
        await user.click(screen.getByTestId('channel-menu-leave'));
        expect(mocks.controller.leaveChannel).toHaveBeenCalledTimes(1);
    });
});

describe('TitleBarChannelCapsule 群组频道', () => {
    const groupChannels: GroupChannelListItem[] = [
        {
            groupId: 'grp_maple',
            title: '枫叶社',
            groupName: '枫叶社',
            groupIconUrl: null,
            role: 'member',
            memberCount: 12,
            presentCount: 3,
            lastSeq: 9,
            lastReadSeq: 4,
            unread: 5,
            muted: false,
            lastMessage: {
                text: '晚上九点见',
                atMs: 1,
                from: {
                    userId: 'usr_b',
                    displayName: '小B',
                    avatarUrl: null,
                    role: 'member'
                }
            }
        },
        {
            groupId: 'grp_pine',
            title: '松果群',
            groupName: '松果群',
            groupIconUrl: null,
            role: 'owner',
            memberCount: 2,
            presentCount: 0,
            lastSeq: 0,
            lastReadSeq: 0,
            unread: 0,
            muted: false,
            lastMessage: null
        }
    ];

    it('角标 = 临时频道未读 + 群组频道未读之和', () => {
        useChannelStore.setState({
            channel: makeChannel(),
            messages: [makeMessage(1), makeMessage(2), makeMessage(3)],
            lastReadSeq: 1
        });
        useGroupChannelStore.setState({ list: groupChannels });
        renderInRouter(<TitleBarChannelCapsule />);

        expect(screen.getByTestId('channel-capsule-unread').textContent).toBe(
            '7'
        );
    });

    it('没在临时频道里：有群组频道时点开是菜单，列出群组频道', async () => {
        const user = userEvent.setup();
        useGroupChannelStore.setState({ list: groupChannels });
        renderInRouter(<TitleBarChannelCapsule />, { path: '/feed' });

        const capsule = screen.getByTestId('channel-capsule');
        expect(capsule.getAttribute('data-state')).toBe('idle');
        await user.click(capsule);

        const menu = await screen.findByTestId('channel-capsule-menu');
        expect(menu.textContent).toContain(
            'view.channel_group.capsule_group_channels'
        );
        // 没有临时频道：原有的菜单项都不出现
        expect(screen.queryByTestId('channel-menu-chat')).toBeNull();
        expect(screen.queryByTestId('channel-menu-leave')).toBeNull();

        const maple = screen.getByTestId('channel-menu-group-grp_maple');
        expect(maple.textContent).toContain('枫叶社');
        expect(maple.textContent).toContain('晚上九点见');
        expect(
            screen.getByTestId('channel-menu-group-unread-grp_maple')
                .textContent
        ).toBe('5');

        const pine = screen.getByTestId('channel-menu-group-grp_pine');
        expect(pine.textContent).toContain('松果群');
        expect(pine.textContent).toContain(
            'view.channel_group.capsule_no_messages'
        );
        expect(
            screen.queryByTestId('channel-menu-group-unread-grp_pine')
        ).toBeNull();
    });

    it('点一行：进那个群的频道页', async () => {
        const user = userEvent.setup();
        useGroupChannelStore.setState({ list: groupChannels });
        renderInRouter(<TitleBarChannelCapsule />, { path: '/feed' });

        await user.click(screen.getByTestId('channel-capsule'));
        await user.click(
            await screen.findByTestId('channel-menu-group-grp_maple')
        );

        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/channel/group/grp_maple'
        );
    });

    it('在临时频道里：原有菜单项不变，末尾多出「群组频道」', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({
            channel: makeChannel(),
            messages: [makeMessage(1), makeMessage(2)],
            lastReadSeq: 0
        });
        useGroupChannelStore.setState({ list: groupChannels });
        renderInRouter(<TitleBarChannelCapsule />);

        await user.click(screen.getByTestId('channel-capsule'));
        const menu = await screen.findByTestId('channel-capsule-menu');

        for (const id of [
            'channel-menu-chat',
            'channel-menu-listen',
            'channel-menu-watch',
            'channel-menu-invite',
            'channel-menu-copy-code',
            'channel-menu-leave'
        ]) {
            expect(screen.getByTestId(id)).toBeTruthy();
        }
        // 聊天室那一行的角标仍然只算临时频道自己的未读
        expect(screen.getByTestId('channel-menu-chat').textContent).toContain(
            '2'
        );
        expect(menu.textContent).toContain(
            'view.channel_group.capsule_group_channels'
        );
        expect(screen.getByTestId('channel-menu-group-grp_maple')).toBeTruthy();
    });
});
