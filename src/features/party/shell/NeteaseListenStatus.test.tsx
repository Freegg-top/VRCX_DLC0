// @vitest-environment jsdom

// 网易云页头的频道状态胶囊：不在频道里 / 在频道里没参加 / 正在一起听。

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    controller: {
        refreshOnlineFriends: vi.fn(() => Promise.resolve()),
        invite: vi.fn(() => Promise.resolve({ ok: true })),
        setStage: vi.fn(() => Promise.resolve({ ok: true }))
    },
    toastAdd: vi.fn(),
    navigate: vi.fn(),
    confirm: vi.fn(
        (_options?: unknown): Promise<{ ok: boolean; reason: string }> =>
            Promise.resolve({ ok: true, reason: 'confirm' })
    )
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

import { useChannelStore } from '@/features/party/channel/channelStore';
import { useGroupChannelStore } from '@/features/party/group/groupChannelStore';
import { useModalStore } from '@/state/modalStore';

import { makeChannel, makeMember, seedStores } from './channelTestFixtures';
import { setChannelNavigate } from './navigation';
import { NeteaseListenStatus } from './NeteaseListenStatus';

const GROUP_ID = 'grp_1';

/** 群组频道 store 里的一份 `active`（我在 `stage` 里活动）。 */
function makeGroupActive(stage: 'listen' | 'watch' | null) {
    const present = [
        {
            userId: 'usr_me',
            displayName: '阿七',
            avatarUrl: null,
            role: 'owner' as const
        },
        {
            userId: 'usr_b',
            displayName: '小B',
            avatarUrl: null,
            role: 'member' as const
        },
        {
            userId: 'usr_yh',
            displayName: '夜航',
            avatarUrl: null,
            role: 'member' as const
        },
        {
            userId: 'usr_qn',
            displayName: '青柠',
            avatarUrl: null,
            role: 'member' as const
        }
    ];
    return {
        groupId: GROUP_ID,
        snapshot: {
            channel: {
                groupId: GROUP_ID,
                title: '摸鱼群的频道',
                groupName: '摸鱼群',
                groupIconUrl: null,
                createdByUserId: 'usr_me',
                createdAtMs: 1,
                hostOnlyControls: false,
                vipSongPolicy: 'skip' as const,
                pinned: [],
                memberCount: 4,
                lastSeq: 0
            },
            me: {
                userId: 'usr_me',
                role: 'owner' as const,
                mutedUntilMs: null,
                lastReadSeq: 0,
                stage
            },
            present,
            recent: [],
            unread: 0,
            eventSeq: 0
        },
        messages: {},
        order: [],
        present,
        hasOlder: false,
        loadingOlder: false,
        unread: 0,
        listen: {
            state: null,
            rev: 1,
            anchorServerMs: 1,
            participants: ['usr_me', 'usr_b', 'usr_yh', 'usr_qn']
        },
        watch: {
            state: null,
            rev: 0,
            anchorServerMs: 0,
            participants: []
        },
        me: { stage, synced: true }
    };
}

beforeEach(() => {
    seedStores();
    setChannelNavigate(mocks.navigate);
    useGroupChannelStore.setState({ active: null });
    useModalStore.setState({ confirm: mocks.confirm });
    mocks.confirm.mockReset();
    mocks.confirm.mockResolvedValue({ ok: true, reason: 'confirm' });
});

afterEach(() => {
    cleanup();
    setChannelNavigate(null);
    useGroupChannelStore.setState({ active: null });
    vi.clearAllMocks();
});

describe('NeteaseListenStatus', () => {
    it('不在频道里：只有图标 +「一起听」，确认后跳频道页，没有邀请按钮', async () => {
        const user = userEvent.setup();
        render(<NeteaseListenStatus />);

        const capsule = screen.getByTestId('ne-channel-listen');
        expect(capsule.getAttribute('data-state')).toBe('idle');
        expect(capsule.textContent).toBe('view.channel.common.listen');
        expect(screen.queryByTestId('ne-channel-invite')).toBeNull();

        await user.click(capsule);
        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(mocks.confirm.mock.calls[0][0]).toMatchObject({
            title: 'view.channel.netease.open_channel_confirm_title',
            description:
                'view.channel.netease.open_channel_confirm_description',
            confirmText: 'view.channel.cinema.go_to_channel'
        });
        await waitFor(() => {
            expect(mocks.navigate).toHaveBeenCalledWith('/channel');
        });
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
    });

    it('不在频道里：取消确认就不跳频道页', async () => {
        const user = userEvent.setup();
        mocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });
        render(<NeteaseListenStatus />);

        await user.click(screen.getByTestId('ne-channel-listen'));
        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(mocks.navigate).not.toHaveBeenCalled();
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
    });

    it('在频道里、没参加：先确认，确认后参加一起听，旁边有「邀请好友」', async () => {
        const user = userEvent.setup();
        // 确认框先挂着：没点「参加」之前不许发出请求。
        let resolveConfirm: (value: {
            ok: boolean;
            reason: string;
        }) => void = () => undefined;
        mocks.confirm.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveConfirm = resolve;
                })
        );
        useChannelStore.setState({ channel: makeChannel() });
        render(<NeteaseListenStatus />);

        const capsule = screen.getByTestId('ne-channel-listen');
        expect(capsule.getAttribute('data-state')).toBe('available');
        expect(capsule.textContent).toBe('view.channel.common.listen');
        expect(screen.getByTestId('ne-channel-invite')).toBeTruthy();

        await user.click(capsule);
        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(mocks.confirm.mock.calls[0][0]).toMatchObject({
            title: 'view.channel.netease.join_listen_confirm_title',
            description: 'view.channel.netease.join_listen_confirm_description',
            confirmText: 'view.channel.netease.join_listen_confirm_action'
        });
        expect(mocks.controller.setStage).not.toHaveBeenCalled();

        resolveConfirm({ ok: true, reason: 'confirm' });
        await waitFor(() => {
            expect(mocks.controller.setStage).toHaveBeenCalledWith('listen');
        });
    });

    it('在频道里、没参加：取消确认就不参加', async () => {
        const user = userEvent.setup();
        mocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });
        useChannelStore.setState({ channel: makeChannel() });
        render(<NeteaseListenStatus />);

        await user.click(screen.getByTestId('ne-channel-listen'));
        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
    });

    it('正在一起听：参加者头像（最多 3 个）+「N 人已同步」+ 状态点，点击直接退出', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({
            channel: makeChannel({
                members: [
                    makeMember('usr_me', '阿七', 'host', 'listen'),
                    makeMember('usr_b', '小B', 'member', 'listen'),
                    makeMember('usr_yh', '夜航', 'member', 'listen'),
                    makeMember('usr_qn', '青柠', 'member', 'listen', false)
                ],
                listen: {
                    state: null,
                    rev: 1,
                    anchorServerMs: 1,
                    participants: ['usr_me', 'usr_b', 'usr_yh', 'usr_qn']
                }
            }),
            myStage: 'listen',
            stageSync: {
                listen: { status: 'syncing', driftMs: 300 },
                watch: { status: 'synced', driftMs: null }
            }
        });
        render(<NeteaseListenStatus />);

        const capsule = screen.getByTestId('ne-channel-listen');
        expect(capsule.getAttribute('data-state')).toBe('joined');
        // 胶囊上直接写着「退出一起听」，不用猜这一枚是干嘛的。
        expect(capsule.textContent).toContain(
            'view.channel.netease.leave_listen'
        );
        expect(
            screen.getByTestId('ne-channel-listen-avatars').children
        ).toHaveLength(3);
        expect(screen.getByTestId('ne-channel-listen-synced').textContent).toBe(
            'view.channel.common.synced_count'
        );
        expect(
            screen
                .getByTestId('ne-channel-listen-dot')
                .getAttribute('data-status')
        ).toBe('syncing');

        await user.click(capsule);
        expect(mocks.controller.setStage).toHaveBeenCalledWith(null);
        // 退出不拦：不需要二次确认。
        expect(mocks.confirm).not.toHaveBeenCalled();
    });

    it('「邀请好友」打开在线好友浮层', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({
            enabled: true,
            channel: makeChannel(),
            onlineFriends: [
                { user_id: 'usr_new', display_name: '新人', avatar_url: '' }
            ]
        });
        render(<NeteaseListenStatus />);

        await user.click(screen.getByTestId('ne-channel-invite'));
        expect(
            await screen.findByTestId('channel-invite-popover')
        ).toBeTruthy();
        await waitFor(() => {
            expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledTimes(
                1
            );
        });
        expect(screen.getByTestId('channel-friend-usr_new')).toBeTruthy();
    });

    it('群组频道的一起听：同一枚胶囊显示群组名与人数，点击回群组频道', async () => {
        const user = userEvent.setup();
        useGroupChannelStore.setState({ active: makeGroupActive('listen') });
        render(<NeteaseListenStatus />);

        const capsule = screen.getByTestId('ne-channel-listen');
        expect(capsule.getAttribute('data-state')).toBe('group');
        expect(screen.getByTestId('ne-channel-listen-group').textContent).toBe(
            'view.channel_group.netease_listen_with_group'
        );
        expect(
            screen.getByTestId('ne-channel-listen-avatars').children
        ).toHaveLength(3);
        expect(
            screen
                .getByTestId('ne-channel-listen-dot')
                .getAttribute('data-status')
        ).toBe('synced');
        // 群组频道没有频道邀请。
        expect(screen.queryByTestId('ne-channel-invite')).toBeNull();

        await user.click(capsule);
        expect(mocks.navigate).toHaveBeenCalledWith('/channel/group/grp_1');
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
    });

    it('普通频道正在一起听时优先显示普通频道的胶囊', async () => {
        useChannelStore.setState({
            channel: makeChannel(),
            myStage: 'listen'
        });
        useGroupChannelStore.setState({ active: makeGroupActive('listen') });
        render(<NeteaseListenStatus />);

        expect(
            screen.getByTestId('ne-channel-listen').getAttribute('data-state')
        ).toBe('joined');
        expect(screen.queryByTestId('ne-channel-listen-group')).toBeNull();
    });
});
