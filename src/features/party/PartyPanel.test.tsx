// @vitest-environment jsdom

// 面板测试：未开启 / 已开启 / 房间中三种状态的渲染与按钮行为。
// 编排层（partyService）换成假实现，只验证界面与它之间的契约。

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

// jsdom 不会真的加载图片：把头像组件换成会直接渲染 <img> 的替身，便于断言地址
vi.mock('@/ui/shadcn/avatar', () => ({
    Avatar: ({ children }: PropsWithChildren) => <span>{children}</span>,
    AvatarImage: ({ src }: { src?: string }) => <img src={src} alt="" />,
    AvatarFallback: ({ children }: PropsWithChildren) => <span>{children}</span>
}));

const mocks = vi.hoisted(() => ({
    controller: {
        setEnabled: vi.fn(),
        createRoom: vi.fn(() => Promise.resolve()),
        invite: vi.fn(() => Promise.resolve()),
        refreshOnlineFriends: vi.fn(() => Promise.resolve()),
        sendChat: vi.fn(),
        sendReaction: vi.fn(),
        retryChat: vi.fn(),
        leaveRoom: vi.fn(() => Promise.resolve()),
        pushQueueToRoom: vi.fn(),
        acceptInvite: vi.fn(() => Promise.resolve()),
        init: vi.fn(),
        dispose: vi.fn(),
        handleIdentityChange: vi.fn(),
        refreshConfig: vi.fn()
    },
    setPartyNavigate: vi.fn()
}));

vi.mock('./partyService', () => ({
    partyController: mocks.controller,
    setPartyNavigate: mocks.setPartyNavigate
}));

import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { PartyPanel } from './PartyPanel';
import { resetPartyStoreForTests, usePartyStore } from './partyStore';
import type { PartyKind, PartyRoom } from './partyTypes';
import { registerWatchPlayerAdapter } from './watchPlayerAdapter';

function room(overrides: Partial<PartyRoom> = {}): PartyRoom {
    return {
        id: 'room1',
        kind: 'listen',
        title: '我的房间',
        host_user_id: 'usr_me',
        members: [
            {
                user_id: 'usr_me',
                display_name: '我',
                avatar_url: '',
                joined_at: ''
            },
            {
                user_id: 'usr_friend',
                display_name: '好友',
                avatar_url: '',
                joined_at: ''
            }
        ],
        state: null,
        state_rev: 1,
        event_seq: 0,
        created_at: '',
        ...overrides
    };
}

function LocationProbe() {
    const location = useLocation();
    return (
        <span data-testid="location">
            {location.pathname}
            {location.search}
        </span>
    );
}

function renderPanel(defaultKind: PartyKind = 'listen') {
    return render(
        <MemoryRouter initialEntries={['/netease-music']}>
            <LocationProbe />
            <PartyPanel defaultKind={defaultKind} />
        </MemoryRouter>
    );
}

function setLicense(licenseKey: string) {
    useDLCXSettingsStore.setState({ licenseKey, status: 'ready' });
}

function setIdentity(userId: string | null) {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

beforeEach(() => {
    localStorage.clear();
    resetPartyStoreForTests();
    setLicense('license-key');
    setIdentity('usr_me');
    useFriendRosterStore.setState({
        currentUserId: 'usr_me',
        loadStatus: 'ready',
        friendsById: {
            usr_friend: {
                id: 'usr_friend',
                displayName: '好友',
                username: '',
                tags: [],
                developerType: '',
                last_platform: '',
                $presence: { kind: 'active', platform: '' },
                $trustLevel: '',
                $friendNumber: 1,
                $trustClass: '',
                $trustSortNum: 0,
                $isModerator: false,
                $isTroll: false,
                $isProbableTroll: false,
                $platform: ''
            }
        },
        onlineIds: ['usr_friend'],
        activeIds: [],
        offlineIds: []
    });
    usePartyStore.setState({ panelOpen: true });
});

afterEach(() => {
    cleanup();
    registerWatchPlayerAdapter(null);
    vi.clearAllMocks();
});

describe('PartyPanel：未开启', () => {
    it('只显示隐私说明与开关；不显示创建按钮和好友列表', () => {
        renderPanel();

        expect(screen.getByText('view.party.privacy_switch')).toBeTruthy();
        expect(screen.getByText('view.party.privacy_description')).toBeTruthy();
        const toggle = screen.getByTestId('party-discoverable-switch');
        expect(toggle.getAttribute('aria-checked')).toBe('false');
        expect(screen.queryByTestId('party-create-listen')).toBeNull();
        expect(screen.queryByTestId('party-friends-empty')).toBeNull();
    });

    it('打开开关会调用编排层的 setEnabled(true)', async () => {
        const user = userEvent.setup();
        renderPanel();
        await user.click(screen.getByTestId('party-discoverable-switch'));
        expect(mocks.controller.setEnabled).toHaveBeenCalledWith(true);
    });

    it('没配卡密时显示提示和跳转按钮，点击跳到 DLCX 设置', async () => {
        const user = userEvent.setup();
        setLicense('');
        renderPanel();

        expect(screen.getByTestId('party-not-configured')).toBeTruthy();
        await user.click(screen.getByTestId('party-open-settings'));
        expect(screen.getByTestId('location').textContent).toBe(
            '/settings?tab=dlcx'
        );
    });

    it('没登录 VRChat 账号时不能创建房间', () => {
        setIdentity(null);
        usePartyStore.setState({ enabled: true });
        renderPanel();

        expect(screen.getByTestId('party-presence-status').textContent).toBe(
            'view.party.not_logged_in'
        );
        expect(
            screen.getByTestId('party-create-listen').hasAttribute('disabled')
        ).toBe(true);
    });
});

describe('PartyPanel：已开启', () => {
    beforeEach(() => {
        usePartyStore.setState({ enabled: true, presenceStatus: 'online' });
    });

    it('显示登记状态、两个创建按钮；默认种类是主按钮', () => {
        renderPanel('watch');

        expect(screen.getByTestId('party-presence-status').textContent).toBe(
            'view.party.presence_online'
        );
        expect(screen.getByTestId('party-create-listen')).toBeTruthy();
        expect(screen.getByTestId('party-create-watch')).toBeTruthy();
    });

    it('创建房间调用编排层', async () => {
        const user = userEvent.setup();
        // 一起看要求小B站先注册播放器适配器
        registerWatchPlayerAdapter({
            getState: () => null,
            applyState: () => undefined,
            subscribe: () => () => undefined
        });
        renderPanel();
        await user.click(screen.getByTestId('party-create-listen'));
        expect(mocks.controller.createRoom).toHaveBeenCalledWith('listen');
        await user.click(screen.getByTestId('party-create-watch'));
        expect(mocks.controller.createRoom).toHaveBeenCalledWith('watch');
    });

    it('没有在线好友时显示提示', () => {
        renderPanel();
        expect(screen.getByTestId('party-friends-empty').textContent).toBe(
            'view.party.friends_empty'
        );
    });

    it('大厅里没有房间：邀请按钮禁用并提示先创建房间', async () => {
        const user = userEvent.setup();
        usePartyStore.setState({
            onlineFriends: [
                {
                    user_id: 'usr_friend',
                    display_name: '云端昵称',
                    avatar_url: ''
                }
            ]
        });
        renderPanel();

        expect(screen.getByTestId('party-invite-needs-room')).toBeTruthy();
        const inviteButton = screen.getByTestId('party-invite-usr_friend');
        expect(inviteButton.hasAttribute('disabled')).toBe(true);
        await user.click(inviteButton);
        expect(mocks.controller.invite).not.toHaveBeenCalled();
    });

    it('查询在线好友失败：显示错误提示，不显示成「没有好友」', () => {
        usePartyStore.setState({ onlineFriendsError: true });
        renderPanel();
        expect(screen.getByTestId('party-friends-error').textContent).toBe(
            'view.party.friends_error'
        );
    });

    it('头像地址只接受 https：非 https 的不渲染图片，用占位头像', () => {
        usePartyStore.setState({
            onlineFriends: [
                {
                    user_id: 'usr_friend',
                    display_name: '好友',
                    avatar_url: 'javascript:alert(1)'
                },
                {
                    user_id: 'usr_other',
                    display_name: '别人',
                    avatar_url: 'https://img.example.com/a.png'
                }
            ]
        });
        renderPanel();

        expect(
            screen
                .getByTestId('party-friend-row-usr_friend')
                .querySelector('img')
        ).toBeNull();
        expect(
            screen
                .getByTestId('party-friend-row-usr_other')
                .querySelector('img')
                ?.getAttribute('src')
        ).toBe('https://img.example.com/a.png');
    });

    it('在线好友列表：每人一个邀请按钮，名字优先用好友名册', async () => {
        const user = userEvent.setup();
        usePartyStore.setState({
            room: room({ members: [room().members[0]] }),
            onlineFriends: [
                {
                    user_id: 'usr_friend',
                    display_name: '云端昵称',
                    avatar_url: ''
                },
                { user_id: 'usr_other', display_name: '别人', avatar_url: '' }
            ]
        });
        renderPanel();
        // 在房间里：先展开「邀请更多好友」
        await user.click(screen.getByTestId('party-invite-more'));

        expect(
            screen.getByTestId('party-friend-row-usr_friend').textContent
        ).toContain('好友');
        expect(
            screen.getByTestId('party-friend-row-usr_other').textContent
        ).toContain('别人');
        await user.click(screen.getByTestId('party-invite-usr_other'));
        expect(mocks.controller.invite).toHaveBeenCalledWith('usr_other');
    });

    it('点「刷新」把好友名册里的在线好友交给编排层批量查询', async () => {
        const user = userEvent.setup();
        renderPanel();
        await user.click(screen.getByTestId('party-friends-refresh'));
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledWith([
            'usr_friend'
        ]);
    });

    it('没注册一起看适配器时禁用「创建一起看房间」并提示', () => {
        renderPanel();
        expect(screen.getByTestId('party-watch-adapter-missing')).toBeTruthy();
        expect(
            screen.getByTestId('party-create-watch').hasAttribute('disabled')
        ).toBe(true);
    });
});

describe('PartyPanel：房间中', () => {
    beforeEach(() => {
        usePartyStore.setState({
            enabled: true,
            room: room(),
            syncStatus: 'synced',
            chat: []
        });
    });

    it('显示房间标题、成员（房主带皇冠）与同步状态', () => {
        renderPanel();

        expect(screen.getByText('我的房间')).toBeTruthy();
        expect(screen.getByTestId('party-member-usr_me').textContent).toContain(
            '我'
        );
        expect(
            screen.getByTestId('party-member-usr_friend').textContent
        ).toContain('好友');
        expect(
            screen
                .getByTestId('party-member-usr_me')
                .querySelector('[aria-label="view.party.host_badge"]')
        ).toBeTruthy();
        expect(
            screen
                .getByTestId('party-member-usr_friend')
                .querySelector('[aria-label="view.party.host_badge"]')
        ).toBeNull();
        expect(screen.getByTestId('party-sync-status').textContent).toContain(
            'view.party.sync_synced'
        );
    });

    it('同步状态：同步中 / 连接中断', () => {
        usePartyStore.setState({ syncStatus: 'syncing' });
        const { rerender } = renderPanel();
        expect(screen.getByTestId('party-sync-status').textContent).toContain(
            'view.party.sync_syncing'
        );

        usePartyStore.setState({ syncStatus: 'reconnecting' });
        rerender(
            <MemoryRouter initialEntries={['/netease-music']}>
                <PartyPanel defaultKind="listen" />
            </MemoryRouter>
        );
        expect(screen.getByTestId('party-sync-status').textContent).toContain(
            'view.party.sync_reconnecting'
        );
    });

    it('聊天：发消息、清空输入框；5 个快捷表情按钮', async () => {
        const user = userEvent.setup();
        renderPanel();

        expect(screen.getByTestId('party-chat-list').textContent).toContain(
            'view.party.chat_empty'
        );
        await user.type(screen.getByTestId('party-chat-input'), '你好');
        await user.click(screen.getByTestId('party-chat-send'));
        expect(mocks.controller.sendChat).toHaveBeenCalledWith('你好');
        expect(
            (screen.getByTestId('party-chat-input') as HTMLInputElement).value
        ).toBe('');

        for (const kind of ['smile', 'thumb', 'heart', 'hand', 'party']) {
            await user.click(screen.getByTestId(`party-reaction-${kind}`));
            expect(mocks.controller.sendReaction).toHaveBeenLastCalledWith(
                kind
            );
        }
    });

    it('显示聊天记录：文字与表情', () => {
        usePartyStore.setState({
            chat: [
                {
                    id: '1',
                    kind: 'text',
                    userId: 'usr_friend',
                    displayName: '好友',
                    text: '嗨',
                    reaction: null,
                    at: 1,
                    self: false,
                    status: 'sent'
                },
                {
                    id: '2',
                    kind: 'reaction',
                    userId: 'usr_me',
                    displayName: '我',
                    text: '',
                    reaction: 'heart',
                    at: 2,
                    self: true,
                    status: 'sent'
                }
            ]
        });
        renderPanel();

        const lines = screen.getAllByTestId('party-chat-line');
        expect(lines).toHaveLength(2);
        expect(lines[0].textContent).toContain('好友');
        expect(lines[0].textContent).toContain('嗨');
        expect(lines[1].textContent).toContain('view.party.reaction_line');
    });

    it('房主有「把我的播放列表同步到房间」；非房主没有', () => {
        const { unmount } = renderPanel();
        expect(screen.getByTestId('party-sync-queue')).toBeTruthy();
        unmount();

        setIdentity('usr_friend');
        renderPanel();
        expect(screen.queryByTestId('party-sync-queue')).toBeNull();
    });

    it('「邀请更多好友」展开在线好友（已在房间里的不重复出现）', async () => {
        const user = userEvent.setup();
        usePartyStore.setState({
            onlineFriends: [
                { user_id: 'usr_friend', display_name: '好友', avatar_url: '' },
                { user_id: 'usr_third', display_name: '第三人', avatar_url: '' }
            ]
        });
        renderPanel();

        await user.click(screen.getByTestId('party-invite-more'));
        expect(screen.queryByTestId('party-friend-row-usr_friend')).toBeNull();
        expect(screen.getByTestId('party-friend-row-usr_third')).toBeTruthy();
    });

    it('聊天：未送达的消息显示标记并可重试', async () => {
        const user = userEvent.setup();
        usePartyStore.setState({
            chat: [
                {
                    id: 'm1',
                    kind: 'text',
                    userId: 'usr_me',
                    displayName: '我',
                    text: '没发出去',
                    reaction: null,
                    at: 1,
                    self: true,
                    status: 'failed'
                }
            ]
        });
        renderPanel();

        const line = screen.getByTestId('party-chat-line');
        expect(line.getAttribute('data-status')).toBe('failed');
        expect(line.textContent).toContain('view.party.chat_failed');
        await user.click(screen.getByTestId('party-chat-retry-m1'));
        expect(mocks.controller.retryChat).toHaveBeenCalledWith('m1');
    });

    it('无障碍：聊天区是日志区，同步状态是状态区，「邀请更多好友」带展开状态', async () => {
        const user = userEvent.setup();
        renderPanel();

        const chatList = screen.getByTestId('party-chat-list');
        expect(chatList.getAttribute('role')).toBe('log');
        expect(chatList.getAttribute('aria-live')).toBe('polite');
        expect(
            screen.getByTestId('party-sync-status').getAttribute('role')
        ).toBe('status');
        const inviteMore = screen.getByTestId('party-invite-more');
        expect(inviteMore.getAttribute('aria-expanded')).toBe('false');
        await user.click(inviteMore);
        expect(
            screen
                .getByTestId('party-invite-more')
                .getAttribute('aria-expanded')
        ).toBe('true');
    });

    it('房主头像地址同样过校验', () => {
        usePartyStore.setState({
            room: room({
                members: [
                    {
                        user_id: 'usr_me',
                        display_name: '我',
                        avatar_url: 'http://insecure.example.com/a.png',
                        joined_at: ''
                    }
                ]
            })
        });
        renderPanel();
        expect(
            screen.getByTestId('party-member-usr_me').querySelector('img')
        ).toBeNull();
    });

    it('离开房间调用编排层', async () => {
        const user = userEvent.setup();
        renderPanel();
        await user.click(screen.getByTestId('party-leave'));
        expect(mocks.controller.leaveRoom).toHaveBeenCalledTimes(1);
    });
});
