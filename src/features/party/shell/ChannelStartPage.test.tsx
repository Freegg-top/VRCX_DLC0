// @vitest-environment jsdom

// 频道起始页：创建频道、邀请码加入、最近频道、在线好友、「允许好友找到我」开关、
// 未登录 / 未配置提示。控制器与聊天界面都是并行开发的模块，这里 mock 掉。

import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onlinePresence } from '@/test/presenceFixtures';

const mocks = vi.hoisted(() => ({
    controller: {
        init: vi.fn(),
        dispose: vi.fn(),
        handleIdentityChange: vi.fn(),
        refreshConfig: vi.fn(),
        setNavigate: vi.fn(),
        setEnabled: vi.fn(),
        refreshOnlineFriends: vi.fn(() => Promise.resolve()),
        createChannel: vi.fn(() => Promise.resolve({ ok: true })),
        joinByCode: vi.fn(() => Promise.resolve({ ok: true })),
        invite: vi.fn(() => Promise.resolve({ ok: true })),
        setStage: vi.fn(() => Promise.resolve({ ok: true }))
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

// 「我的群组」区块自己有一套测试（`group/ui/MyGroupsChannelSection.test.tsx`）：
// 这里只验证起始页把它挂上了。
vi.mock('@/features/party/group/ui/MyGroupsChannelSection', () => ({
    MyGroupsChannelSection: () => <div data-testid="channel-my-groups" />
}));

import { useChannelStore } from '@/features/party/channel/channelStore';
import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { ChannelStartPage } from './ChannelStartPage';
import { makeFriend, renderInRouter, seedStores } from './channelTestFixtures';

beforeEach(() => {
    seedStores();
    useDLCXSettingsStore.setState({ licenseKey: 'license-key' });
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

/** 六个邀请码格子，按顺序。 */
function codeCells(): HTMLInputElement[] {
    return Array.from(
        { length: 6 },
        (_, index) =>
            screen.getByTestId(`channel-join-code-${index}`) as HTMLInputElement
    );
}

/** 六格里当前填的字符（空格是空串）。 */
function codeValue(): string {
    return codeCells()
        .map((cell) => cell.value)
        .join('');
}

describe('ChannelStartPage 创建与加入', () => {
    it('点击「创建频道」向控制器申请创建', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelStartPage />);

        expect(screen.getByTestId('channel-start-page')).toBeTruthy();
        expect(screen.getByTestId('channel-my-groups')).toBeTruthy();
        await user.click(screen.getByTestId('channel-create'));
        expect(mocks.controller.createChannel).toHaveBeenCalledTimes(1);
    });

    it('逐格输入：满 6 位才能加入，字母自动转大写', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelStartPage />);

        const join = screen.getByTestId('channel-join') as HTMLButtonElement;
        expect(join.disabled).toBe(true);

        // 从第一格开始打：每打一个字符光标跳到下一格。
        await user.type(codeCells()[0], '7k2');
        expect(codeValue()).toBe('7K2');
        expect(document.activeElement).toBe(codeCells()[3]);
        expect(join.disabled).toBe(true);
        expect(mocks.controller.joinByCode).not.toHaveBeenCalled();

        await user.keyboard('q9m');
        expect(codeValue()).toBe('7K2Q9M');
        expect(document.activeElement).toBe(codeCells()[5]);
        expect(join.disabled).toBe(false);

        await user.click(join);
        expect(mocks.controller.joinByCode).toHaveBeenCalledWith('7K2Q9M');
    });

    it('只收字母和数字：符号与空格被丢掉，光标不前进', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelStartPage />);

        await user.type(codeCells()[0], 'a-b!c 1');
        expect(codeValue()).toBe('ABC1');
        expect(document.activeElement).toBe(codeCells()[4]);
    });

    it('粘贴 6 位邀请码：一次填满，光标落在最后一格', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelStartPage />);

        // 光标在中间某一格也一样：从第一格开始填。
        await user.click(codeCells()[2]);
        await user.paste('7k2-q9m');

        expect(codeValue()).toBe('7K2Q9M');
        expect(document.activeElement).toBe(codeCells()[5]);

        await user.click(screen.getByTestId('channel-join'));
        expect(mocks.controller.joinByCode).toHaveBeenCalledWith('7K2Q9M');
    });

    it('退格：当前格为空就跳回上一格并删除，当前格有字符就清掉当前格', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelStartPage />);

        await user.type(codeCells()[0], '7k2');
        // 光标在第 4 格（空）：退格跳回第 3 格并删掉「2」。
        await user.keyboard('{Backspace}');
        expect(codeValue()).toBe('7K');
        expect(document.activeElement).toBe(codeCells()[2]);
        // 第 3 格现在是空的：再退格跳回第 2 格并删掉「K」。
        await user.keyboard('{Backspace}');
        expect(codeValue()).toBe('7');
        expect(document.activeElement).toBe(codeCells()[1]);
        // 点回有字符的第 1 格：退格只清掉这一格，光标不动。
        await user.click(codeCells()[0]);
        await user.keyboard('{Backspace}');
        expect(codeValue()).toBe('');
        expect(document.activeElement).toBe(codeCells()[0]);
    });

    it('左右方向键在格子间移动，点击任意一格直接聚焦', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelStartPage />);

        await user.type(codeCells()[0], '7k2');
        expect(document.activeElement).toBe(codeCells()[3]);

        await user.keyboard('{ArrowLeft}{ArrowLeft}');
        expect(document.activeElement).toBe(codeCells()[1]);
        // 在已有字符的格子里输入：整格替换。
        await user.keyboard('x');
        expect(codeValue()).toBe('7X2');

        await user.keyboard('{ArrowRight}');
        expect(document.activeElement).toBe(codeCells()[3]);

        await user.click(codeCells()[5]);
        expect(document.activeElement).toBe(codeCells()[5]);
    });

    it('回车等同于点「加入」', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelStartPage />);

        await user.type(codeCells()[0], '7k2q9m{Enter}');
        expect(mocks.controller.joinByCode).toHaveBeenCalledWith('7K2Q9M');
    });

    it('不足 6 位时回车不加入', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelStartPage />);

        await user.type(codeCells()[0], '7k2{Enter}');
        expect(mocks.controller.joinByCode).not.toHaveBeenCalled();
    });

    it('最近频道：点一下用邀请码重新加入', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({
            recentChannels: [
                {
                    id: 'ch_old',
                    code: 'ABC123',
                    title: '旧频道',
                    memberCount: 3,
                    visitedAtMs: 1
                }
            ]
        });
        renderInRouter(<ChannelStartPage />);

        expect(screen.queryByTestId('channel-recent-empty')).toBeNull();
        await user.click(screen.getByTestId('channel-recent-ch_old'));
        expect(mocks.controller.joinByCode).toHaveBeenCalledWith('ABC123');
    });

    it('没有最近频道时显示空状态', () => {
        renderInRouter(<ChannelStartPage />);
        expect(screen.getByTestId('channel-recent-empty')).toBeTruthy();
        expect(screen.queryByTestId('channel-recent-list')).toBeNull();
    });
});

describe('ChannelStartPage 开关与提示', () => {
    it('「允许好友找到我」开关交给控制器', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({ enabled: false });
        renderInRouter(<ChannelStartPage />);

        const toggle = screen.getByTestId('channel-discoverable-switch');
        expect(toggle.getAttribute('aria-checked')).toBe('false');
        await user.click(toggle);
        expect(mocks.controller.setEnabled).toHaveBeenCalledWith(true);
    });

    it('没登录 VRChat 账号：给出提示并禁用创建 / 加入', () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: null }
        }));
        renderInRouter(<ChannelStartPage />);

        expect(
            screen.getByTestId('channel-start-notice').textContent
        ).toContain('view.channel.errors.not_logged_in');
        expect(
            (screen.getByTestId('channel-create') as HTMLButtonElement).disabled
        ).toBe(true);
        expect(screen.queryByTestId('channel-start-open-settings')).toBeNull();
    });

    it('没配置云端 Token / 卡密：给出提示，「前往 DLCX 设置」跳设置页', async () => {
        const user = userEvent.setup();
        useDLCXSettingsStore.setState({ licenseKey: '   ' });
        renderInRouter(<ChannelStartPage />);

        expect(
            screen.getByTestId('channel-start-notice').textContent
        ).toContain('view.channel.errors.not_configured');
        await user.click(screen.getByTestId('channel-start-open-settings'));
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/settings'
        );
    });
});

describe('ChannelStartPage 在线好友', () => {
    function seedFriends() {
        useFriendRosterStore.setState({
            friendsById: {
                usr_qn: makeFriend(
                    'usr_qn',
                    '青柠',
                    onlinePresence('wrld_x:1'),
                    'https://example.com/qn.png'
                ),
                usr_bc: makeFriend('usr_bc', '白茶', onlinePresence('wrld_x:2'))
            },
            onlineIds: ['usr_qn', 'usr_bc'],
            activeIds: []
        });
        useChannelStore.setState({
            enabled: true,
            onlineFriends: [
                {
                    user_id: 'usr_qn',
                    display_name: '青柠',
                    avatar_url: 'https://example.com/qn.png'
                }
            ]
        });
    }

    it('已登记的好友标「已开启」，名册里在线但没登记的标「未开启此功能」', () => {
        seedFriends();
        renderInRouter(<ChannelStartPage />);

        const registered = screen.getByTestId('channel-friend-usr_qn');
        expect(registered.getAttribute('data-registered')).toBe('true');
        expect(registered.textContent).toContain(
            'view.channel.shell.friend_enabled'
        );
        expect(screen.getByTestId('channel-invite-usr_qn')).toBeTruthy();

        const missing = screen.getByTestId('channel-friend-usr_bc');
        expect(missing.getAttribute('data-registered')).toBe('false');
        expect(missing.textContent).toContain(
            'view.channel.shell.friend_disabled'
        );
        expect(screen.queryByTestId('channel-invite-usr_bc')).toBeNull();
    });

    it('还不在频道里：邀请按钮禁用', () => {
        seedFriends();
        renderInRouter(<ChannelStartPage />);

        const invite = screen.getByTestId('channel-invite-usr_qn');
        expect((invite as HTMLButtonElement).disabled).toBe(true);
    });

    it('「刷新」重新查询在线好友', async () => {
        const user = userEvent.setup();
        seedFriends();
        renderInRouter(<ChannelStartPage />);

        await user.click(screen.getByTestId('channel-friends-refresh'));
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledTimes(1);
    });

    it('开关关闭时不列好友，只给出提示', () => {
        seedFriends();
        useChannelStore.setState({ enabled: false });
        renderInRouter(<ChannelStartPage />);

        expect(screen.getByTestId('channel-friends-disabled')).toBeTruthy();
        expect(screen.queryByTestId('channel-friends-list')).toBeNull();
    });

    it('开关打开但没有在线好友：空状态', () => {
        useChannelStore.setState({ enabled: true });
        renderInRouter(<ChannelStartPage />);
        expect(screen.getByTestId('channel-friends-empty')).toBeTruthy();
    });
});
