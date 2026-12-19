// @vitest-environment jsdom

// 频道页（在频道里）：三栏、成员分组、房主菜单、活动入口的点击行为、频道设置。
// 控制器、聊天界面、世界名解析都是并行开发的模块，这里 mock 掉。

import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChannelSnapshot } from '@/features/party/channel/channelProtocol';
import { activePresence, onlinePresence } from '@/test/presenceFixtures';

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
        invite: vi.fn((): Promise<{ ok: true } | { ok: false; code: string }> =>
            Promise.resolve({ ok: true })
        ),
        setStage: vi.fn(() => Promise.resolve({ ok: true })),
        leaveChannel: vi.fn(() => Promise.resolve()),
        dissolveChannel: vi.fn(() => Promise.resolve()),
        renameChannel: vi.fn(() => Promise.resolve({ ok: true })),
        setHostOnlyControls: vi.fn(() => Promise.resolve({ ok: true })),
        setVipSongPolicy: vi.fn(() => Promise.resolve({ ok: true })),
        kickMember: vi.fn(() => Promise.resolve({ ok: true })),
        transferHost: vi.fn(() => Promise.resolve({ ok: true }))
    },
    confirm: vi.fn(() => Promise.resolve({ ok: true, reason: 'confirm' })),
    toastAdd: vi.fn(),
    worldNames: { usr_yh: 'The Black Cat' } as Record<string, string>
}));

vi.mock('@/features/party/channel/channelController', () => ({
    channelController: mocks.controller
}));

vi.mock('@/features/party/chat', () => ({
    ChannelChatPanel: ({ variant }: { variant: string }) => (
        <div data-testid="channel-chat-panel" data-variant={variant} />
    )
}));

vi.mock('@/components/location/useLocationMetadata', () => ({
    useLocationMetadataBatch: (entries: { key: string }[]) =>
        new Map(
            entries.map((entry) => [
                entry.key,
                { worldName: mocks.worldNames[entry.key] ?? '' }
            ])
        )
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined)),
    // 群组频道入口带进来的窗口模式服务在模块加载时就读 tauriEvents，mock 里要有一份。
    tauriEvents: {
        on: vi.fn(() => () => undefined),
        off: vi.fn(),
        emit: vi.fn(),
        clear: vi.fn(),
        subscribe: vi.fn(() => () => undefined)
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

import { useChannelStore } from '@/features/party/channel/channelStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { ChannelPage } from './ChannelPage';
import {
    MY_LOCATION,
    MY_USER_ID,
    makeChannel,
    makeFriend,
    makeMember,
    makeMessage,
    renderInRouter,
    seedStores
} from './channelTestFixtures';

beforeEach(() => {
    seedStores();
    useModalStore.setState({ confirm: mocks.confirm });
    useChannelStore.setState({ channel: makeChannel() });
    useFriendRosterStore.setState({
        friendsById: {
            usr_b: makeFriend('usr_b', '小B', onlinePresence(MY_LOCATION)),
            usr_yh: makeFriend(
                'usr_yh',
                '夜航',
                onlinePresence('wrld_blackcat:20000~region(us)')
            ),
            usr_qn: makeFriend('usr_qn', '青柠', activePresence())
        }
    });
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    mocks.confirm.mockResolvedValue({ ok: true, reason: 'confirm' });
});

describe('ChannelPage 三栏', () => {
    it('没在频道里时显示起始页', () => {
        useChannelStore.setState({ channel: null });
        renderInRouter(<ChannelPage />);

        expect(screen.getByTestId('channel-start-page')).toBeTruthy();
        expect(screen.queryByTestId('channel-room')).toBeNull();
    });

    it('在频道里：左栏 + 聊天区（full）+ 成员栏', () => {
        renderInRouter(<ChannelPage />);

        expect(screen.getByTestId('channel-side-panel')).toBeTruthy();
        expect(screen.getByTestId('channel-members-panel')).toBeTruthy();
        const chat = screen.getByTestId('channel-chat-panel');
        expect(chat.getAttribute('data-variant')).toBe('full');
        expect(screen.getByTestId('channel-title').textContent).toBe(
            '摸鱼频道'
        );
    });

    it('聊天室入口显示未读数', () => {
        useChannelStore.setState({
            messages: [makeMessage(5), makeMessage(6), makeMessage(7)],
            lastReadSeq: 5
        });
        renderInRouter(<ChannelPage />);

        expect(screen.getByTestId('channel-chat-unread').textContent).toBe('2');
    });
});

describe('ChannelPage 成员栏', () => {
    it('按「在放映厅 / 在听歌 / 在线」分组', () => {
        renderInRouter(<ChannelPage />);

        const watch = screen.getByTestId('channel-group-watch');
        expect(watch.textContent).toContain('view.channel.shell.group_watch');
        expect(within(watch).getByTestId('channel-member-usr_b')).toBeTruthy();
        expect(within(watch).getByTestId('channel-member-usr_yh')).toBeTruthy();

        const listen = screen.getByTestId('channel-group-listen');
        expect(listen.textContent).toContain('view.channel.shell.group_listen');
        expect(
            within(listen).getByTestId('channel-member-usr_qn')
        ).toBeTruthy();

        const online = screen.getByTestId('channel-group-online');
        expect(online.textContent).toContain('view.channel.shell.group_online');
        expect(
            within(online).getByTestId(`channel-member-${MY_USER_ID}`)
        ).toBeTruthy();
    });

    it('副行：和我同一个 VRChat 房间 / 对方所在的世界 / 拿不到就不显示', () => {
        renderInRouter(<ChannelPage />);

        expect(
            screen.getByTestId('channel-member-same-room-usr_b').textContent
        ).toContain('view.channel.common.same_vrchat_room');

        const world = screen.getByTestId('channel-member-world-usr_yh');
        expect(world.textContent).toContain('view.channel.shell.in_world');
        expect(world.querySelector('[title]')?.getAttribute('title')).toBe(
            'The Black Cat'
        );

        // 青柠只在网页端在线：没有位置可显示。
        expect(
            screen.queryByTestId('channel-member-same-room-usr_qn')
        ).toBeNull();
        expect(screen.queryByTestId('channel-member-world-usr_qn')).toBeNull();
        // 自己这一行不显示「和我同一个房间」。
        expect(
            screen.queryByTestId(`channel-member-same-room-${MY_USER_ID}`)
        ).toBeNull();
    });

    it('房主在别人那一行有「更多」菜单：移出频道、转让房主', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        expect(
            screen.queryByTestId(`channel-member-menu-${MY_USER_ID}`)
        ).toBeNull();
        await user.click(screen.getByTestId('channel-member-menu-usr_b'));
        await user.click(
            await screen.findByTestId('channel-member-kick-usr_b')
        );
        expect(mocks.controller.kickMember).toHaveBeenCalledWith('usr_b');

        await user.click(screen.getByTestId('channel-member-menu-usr_yh'));
        await user.click(
            await screen.findByTestId('channel-member-transfer-usr_yh')
        );
        expect(mocks.controller.transferHost).toHaveBeenCalledWith('usr_yh');
    });

    it('普通成员看不到「更多」菜单', () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_b' }
        }));
        renderInRouter(<ChannelPage />);

        expect(screen.queryByTestId('channel-member-menu-usr_yh')).toBeNull();
        expect(
            screen.queryByTestId(`channel-member-menu-${MY_USER_ID}`)
        ).toBeNull();
    });
});

describe('ChannelPage 活动入口', () => {
    it('一起听：没参加时申请参加', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-item-listen'));
        expect(mocks.controller.setStage).toHaveBeenCalledWith('listen');
    });

    it('一起听：已经在参加就直接回网易云页', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({ myStage: 'listen' });
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-item-listen'));
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/netease-music'
        );
    });

    it('放映厅：申请参加（成功后由控制器跳页）', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-item-watch'));
        expect(mocks.controller.setStage).toHaveBeenCalledWith('watch');
    });

    it('活动入口显示正在播放的内容与人数', () => {
        renderInRouter(<ChannelPage />);

        const listen = screen.getByTestId('channel-item-listen');
        expect(listen.textContent).toContain(
            'view.channel.shell.now_playing_artist'
        );
        expect(listen.textContent).toContain('view.channel.shell.title_quoted');
        expect(listen.textContent).toContain(
            'view.channel.common.listening_count'
        );

        const watch = screen.getByTestId('channel-item-watch');
        expect(watch.textContent).toContain('view.channel.shell.title_quoted');
        expect(watch.textContent).toContain(
            'view.channel.common.watching_count'
        );
    });
});

describe('ChannelPage 频道设置', () => {
    it('「仅房主可控制」只对房主显示，开关交给控制器', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-host-only-switch'));
        expect(mocks.controller.setHostOnlyControls).toHaveBeenCalledWith(true);
    });

    it('普通成员看不到「仅房主可控制」', () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_b' }
        }));
        renderInRouter(<ChannelPage />);

        expect(screen.queryByTestId('channel-settings-host-only')).toBeNull();
        expect(screen.queryByTestId('channel-settings-dissolve')).toBeNull();
    });

    it('「VIP 歌曲」只对房主显示，默认选中「自动跳过」，悬停有说明', () => {
        renderInRouter(<ChannelPage />);

        const row = screen.getByTestId('channel-settings-vip-song');
        expect(row.textContent).toContain(
            'view.channel.shell.vip_policy_label'
        );
        expect(row.getAttribute('title')).toBe(
            'view.channel.shell.vip_policy_description'
        );
        expect(
            screen
                .getByTestId('channel-vip-policy-skip')
                .getAttribute('aria-selected')
        ).toBe('true');
        expect(
            screen
                .getByTestId('channel-vip-policy-trial')
                .getAttribute('aria-selected')
        ).toBe('false');
    });

    it('普通成员看不到「VIP 歌曲」', () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_b' }
        }));
        renderInRouter(<ChannelPage />);

        expect(screen.queryByTestId('channel-settings-vip-song')).toBeNull();
        expect(screen.queryByTestId('channel-vip-policy-skip')).toBeNull();
    });

    it('点「试听后暂停」交给控制器；点已选中的一段不再发请求', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-vip-policy-skip'));
        expect(mocks.controller.setVipSongPolicy).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('channel-vip-policy-trial'));
        expect(mocks.controller.setVipSongPolicy).toHaveBeenCalledWith('trial');
    });

    it('请求回来之前两段都禁用，选中项以快照为准', async () => {
        let resolveRequest!: (value: { ok: true }) => void;
        mocks.controller.setVipSongPolicy.mockImplementationOnce(
            () =>
                new Promise<{ ok: true }>((resolve) => {
                    resolveRequest = resolve;
                })
        );
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-vip-policy-trial'));
        const skip = screen.getByTestId(
            'channel-vip-policy-skip'
        ) as HTMLButtonElement;
        const trial = screen.getByTestId(
            'channel-vip-policy-trial'
        ) as HTMLButtonElement;
        expect(skip.disabled).toBe(true);
        expect(trial.disabled).toBe(true);
        // 快照还没变：选中项不动。
        expect(skip.getAttribute('aria-selected')).toBe('true');

        await act(async () => {
            resolveRequest({ ok: true });
        });
        expect(skip.disabled).toBe(false);
        expect(trial.disabled).toBe(false);
    });

    it('快照里是 trial 时选中「试听后暂停」', () => {
        useChannelStore.setState({
            channel: makeChannel({ vipSongPolicy: 'trial' })
        });
        renderInRouter(<ChannelPage />);

        expect(
            screen
                .getByTestId('channel-vip-policy-trial')
                .getAttribute('aria-selected')
        ).toBe('true');
        expect(
            screen
                .getByTestId('channel-vip-policy-skip')
                .getAttribute('aria-selected')
        ).toBe('false');
    });

    it('快照里没有这一项（老快照）时按「自动跳过」', () => {
        const legacy = { ...makeChannel() } as Partial<ChannelSnapshot>;
        delete legacy.vipSongPolicy;
        useChannelStore.setState({ channel: legacy as ChannelSnapshot });
        renderInRouter(<ChannelPage />);

        expect(
            screen
                .getByTestId('channel-vip-policy-skip')
                .getAttribute('aria-selected')
        ).toBe('true');
    });

    it('频道设置里有聊天框联动的两个开关；不在程序壳里时「同步」开关不可用', async () => {
        renderInRouter(<ChannelPage />);

        const statusSwitch = screen.getByTestId(
            'channel-chatbox-status-switch'
        ) as HTMLButtonElement;
        const notifySwitch = screen.getByTestId(
            'channel-chatbox-notify-switch'
        ) as HTMLButtonElement;
        // 单测环境没有聊天框服务：读完配置后「同步」开关保持禁用，「互动提醒」不受影响
        await waitFor(() => {
            expect(statusSwitch.hasAttribute('data-disabled')).toBe(true);
        });
        expect(notifySwitch.hasAttribute('data-disabled')).toBe(false);
    });

    it('退出频道', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-settings-leave'));
        expect(mocks.controller.leaveChannel).toHaveBeenCalledTimes(1);
    });

    it('解散频道：确认后才执行', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-settings-dissolve'));
        expect(mocks.confirm).toHaveBeenCalledTimes(1);
        await waitFor(() => {
            expect(mocks.controller.dissolveChannel).toHaveBeenCalledTimes(1);
        });
    });

    it('解散频道：取消就不执行', async () => {
        const user = userEvent.setup();
        mocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-settings-dissolve'));
        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(mocks.controller.dissolveChannel).not.toHaveBeenCalled();
    });

    it('房主改名：行内编辑，回车提交', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-rename'));
        const input = screen.getByTestId('channel-rename-input');
        await user.clear(input);
        await user.type(input, '新频道{Enter}');
        expect(mocks.controller.renameChannel).toHaveBeenCalledWith('新频道');
    });

    it('普通成员不能改名', () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_b' }
        }));
        renderInRouter(<ChannelPage />);

        expect(screen.queryByTestId('channel-rename')).toBeNull();
    });
});

describe('ChannelPage 邀请好友浮层', () => {
    beforeEach(() => {
        useChannelStore.setState({
            enabled: true,
            onlineFriends: [
                {
                    user_id: 'usr_b',
                    display_name: '小B',
                    avatar_url: ''
                },
                {
                    user_id: 'usr_new',
                    display_name: '新人',
                    avatar_url: ''
                }
            ]
        });
    });

    it('打开时刷新一次，列出不在频道里的在线好友', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-settings-invite'));
        expect(
            await screen.findByTestId('channel-invite-popover')
        ).toBeTruthy();
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('channel-friend-usr_new')).toBeTruthy();
        // 小B已经在频道里，不再列。
        expect(screen.queryByTestId('channel-friend-usr_b')).toBeNull();
    });

    it('邀请成功：按钮变成「已发送」', async () => {
        const user = userEvent.setup();
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-members-invite'));
        await screen.findByTestId('channel-invite-popover');
        await user.click(screen.getByTestId('channel-invite-usr_new'));

        await waitFor(() => {
            expect(mocks.controller.invite).toHaveBeenCalledWith('usr_new');
        });
        await waitFor(() => {
            expect(
                screen.getByTestId('channel-invite-usr_new').textContent
            ).toBe('view.channel.shell.invite_sent');
        });
    });

    it('对方是旧版本：在那一行下面给出原因', async () => {
        const user = userEvent.setup();
        mocks.controller.invite.mockResolvedValue({
            ok: false,
            code: 'target_outdated'
        });
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-settings-invite'));
        await screen.findByTestId('channel-invite-popover');
        await user.click(screen.getByTestId('channel-invite-usr_new'));

        const error = await screen.findByTestId('channel-invite-error-usr_new');
        expect(error.textContent).toBe('view.channel.errors.target_outdated');
    });

    it('其它失败（网络等）不在行内重复，交给全局提示', async () => {
        const user = userEvent.setup();
        mocks.controller.invite.mockResolvedValue({
            ok: false,
            code: 'network'
        });
        renderInRouter(<ChannelPage />);

        await user.click(screen.getByTestId('channel-settings-invite'));
        await screen.findByTestId('channel-invite-popover');
        await user.click(screen.getByTestId('channel-invite-usr_new'));

        await waitFor(() => {
            expect(mocks.controller.invite).toHaveBeenCalledWith('usr_new');
        });
        expect(screen.queryByTestId('channel-invite-error-usr_new')).toBeNull();
    });
});

describe('ChannelPage 频道状态变化', () => {
    it('频道解散（channel 变成 null）后回到起始页', () => {
        const view = renderInRouter(<ChannelPage />);
        expect(screen.getByTestId('channel-room')).toBeTruthy();

        act(() => {
            useChannelStore.setState({ channel: null });
        });
        expect(screen.getByTestId('channel-start-page')).toBeTruthy();
        view.unmount();
    });

    it('成员列表跟着快照更新', () => {
        const view = renderInRouter(<ChannelPage />);
        expect(screen.queryByTestId('channel-member-usr_new')).toBeNull();

        act(() => {
            useChannelStore.setState({
                channel: makeChannel({
                    members: [
                        ...makeChannel().members,
                        makeMember('usr_new', '新人')
                    ]
                })
            });
        });
        expect(screen.getByTestId('channel-member-usr_new')).toBeTruthy();
        view.unmount();
    });
});
