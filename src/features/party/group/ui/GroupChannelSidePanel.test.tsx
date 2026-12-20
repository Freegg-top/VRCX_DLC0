// @vitest-environment jsdom

// 群组频道左栏「频道内」：三个入口（聊天室 / 一起听 / 放映厅）的点击行为、频道设置
// （仅房主可控制、VIP 歌曲、频道设置、邀请好友进群、备份聊天记录）、被禁言提示。
//
// 核心模块（store / controller）由另一位同事并行实现，这里 mock 掉桥接模块 `./core`。

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    controller: {
        updateChannel: vi.fn(() => Promise.resolve()),
        setStage: vi.fn(() => Promise.resolve({ ok: true })),
        inviteToChannel: vi.fn(() => Promise.resolve({ ok: true as const }))
    },
    toast: { add: vi.fn(), close: vi.fn() },
    prompt: vi.fn(
        (): Promise<{ ok: boolean; reason: string; value?: string }> =>
            Promise.resolve({
                ok: true,
                reason: 'confirm',
                value: 'usr_friend'
            })
    ),
    confirm: vi.fn(
        (_options?: unknown): Promise<{ ok: boolean; reason: string }> =>
            Promise.resolve({ ok: true, reason: 'confirm' })
    ),
    sendGroupInvite: vi.fn(() => Promise.resolve())
}));

vi.mock('./core', () => ({
    useGroupChannelStore: <T,>(selector: (state: unknown) => T): T =>
        selector({}),
    runGroupChannelAction: async (action: (controller: unknown) => unknown) =>
        action(mocks.controller),
    runGroupChannelActionDetailed: async (
        action: (controller: unknown) => unknown
    ) => {
        try {
            return { ok: true, value: await action(mocks.controller) };
        } catch (error) {
            return { ok: false, error };
        }
    }
}));

vi.mock('@/services/toastService', () => ({ toast: mocks.toast }));
vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string) => url
}));
vi.mock('@/components/media/FadeInImage', () => ({
    FadeInImage: ({ alt }: { alt: string }) => <img alt={alt} />
}));
vi.mock('@/repositories/groupProfileRepository', () => ({
    default: { sendGroupInvite: mocks.sendGroupInvite }
}));
vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: unknown) => T): T =>
        selector({ prompt: mocks.prompt, confirm: mocks.confirm })
}));
// jsdom 不会真的加载图片：头像组件换成直接渲染子节点的替身。
vi.mock('@/ui/shadcn/avatar', () => ({
    Avatar: ({ children }: PropsWithChildren) => <span>{children}</span>,
    AvatarImage: ({ src }: { src?: string }) => <img src={src} alt="" />,
    AvatarFallback: ({ children }: PropsWithChildren) => <span>{children}</span>
}));

import { GroupChannelSidePanel } from './GroupChannelSidePanel';
import {
    GROUP_ID,
    makeActive,
    makeListenTrack,
    makePresent,
    makeSnapshot,
    makeStageSnapshot,
    makeWatchItem,
    MY_USER_ID,
    OTHER_USER_ID,
    renderInRouter
} from './groupChannelTestFixtures';

function renderPanel(
    role: 'owner' | 'manager' | 'member' = 'owner',
    overrides: Parameters<typeof makeActive>[0] = {},
    meOverrides: { mutedUntilMs?: number | null } = {}
) {
    const snapshot = makeSnapshot({
        me: {
            userId: MY_USER_ID,
            role,
            mutedUntilMs: meOverrides.mutedUntilMs ?? null,
            lastReadSeq: 0
        }
    });
    const onOpenSettings = vi.fn();
    const onOpenBackup = vi.fn();
    const view = renderInRouter(
        <GroupChannelSidePanel
            active={makeActive({ snapshot, ...overrides })}
            onOpenSettings={onOpenSettings}
            onOpenBackup={onOpenBackup}
        />
    );
    return { view, onOpenSettings, onOpenBackup };
}

beforeEach(() => {
    mocks.controller.updateChannel.mockImplementation(() => Promise.resolve());
    mocks.controller.setStage.mockImplementation(() =>
        Promise.resolve({ ok: true })
    );
    mocks.prompt.mockImplementation(() =>
        Promise.resolve({ ok: true, reason: 'confirm', value: 'usr_friend' })
    );
    mocks.confirm.mockImplementation(() =>
        Promise.resolve({ ok: true, reason: 'confirm' })
    );
    mocks.sendGroupInvite.mockImplementation(() => Promise.resolve());
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('GroupChannelSidePanel 入口', () => {
    it('频道头 + 三个入口；群主有改名按钮，普通成员没有', () => {
        const owner = renderPanel('owner');
        expect(screen.getByTestId('group-channel-title').textContent).toBe(
            '摸鱼群频道'
        );
        expect(screen.getByTestId('group-channel-rename')).toBeTruthy();
        expect(screen.getByTestId('group-item-chat')).toBeTruthy();
        expect(screen.getByTestId('group-item-listen')).toBeTruthy();
        expect(screen.getByTestId('group-item-watch')).toBeTruthy();
        owner.view.unmount();

        renderPanel('member');
        expect(screen.queryByTestId('group-channel-rename')).toBeNull();
    });

    it('未读数：聊天室入口显示角标', () => {
        renderPanel('owner', { unread: 120 });
        expect(screen.getByTestId('group-chat-unread').textContent).toBe('99+');
    });

    it('一起听：先确认，确认后向控制器申请参加并跳到网易云页', async () => {
        const user = userEvent.setup();
        renderPanel('owner');

        await user.click(screen.getByTestId('group-item-listen'));
        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(mocks.confirm.mock.calls[0][0]).toMatchObject({
            title: 'view.channel.netease.join_listen_confirm_title',
            description: 'view.channel.netease.join_listen_confirm_description',
            confirmText: 'view.channel.netease.join_listen_confirm_action'
        });
        await waitFor(() => {
            expect(mocks.controller.setStage).toHaveBeenCalledWith(
                GROUP_ID,
                'listen'
            );
        });
        await waitFor(() => {
            expect(screen.getByTestId('location-pathname').textContent).toBe(
                '/netease-music'
            );
        });
    });

    it('一起听：取消确认就不申请参加', async () => {
        const user = userEvent.setup();
        mocks.confirm.mockImplementation(() =>
            Promise.resolve({ ok: false, reason: 'cancel' })
        );
        renderPanel('owner');

        await user.click(screen.getByTestId('group-item-listen'));
        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/channel'
        );
    });

    it('一起听失败（muted）：弹提示，不跳转', async () => {
        const user = userEvent.setup();
        mocks.controller.setStage.mockImplementation(() =>
            Promise.reject({ code: 'muted' })
        );
        renderPanel('member');

        await user.click(screen.getByTestId('group-item-listen'));
        await waitFor(() => {
            expect(mocks.toast.add).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'error' })
            );
        });
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/channel'
        );
    });

    it('已经在参加一起听：不再发请求，直接跳页', async () => {
        const user = userEvent.setup();
        const snapshot = makeSnapshot({
            me: {
                userId: MY_USER_ID,
                role: 'member',
                mutedUntilMs: null,
                lastReadSeq: 0,
                stage: 'listen'
            }
        });
        renderInRouter(
            <GroupChannelSidePanel
                active={makeActive({ snapshot })}
                onOpenSettings={vi.fn()}
                onOpenBackup={vi.fn()}
            />
        );

        await user.click(screen.getByTestId('group-item-listen'));
        await waitFor(() => {
            expect(screen.getByTestId('location-pathname').textContent).toBe(
                '/netease-music'
            );
        });
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
    });

    it('放映厅：跳到这个群的放映厅页（不重复发请求）', async () => {
        const user = userEvent.setup();
        renderPanel('owner');

        await user.click(screen.getByTestId('group-item-watch'));
        await waitFor(() => {
            expect(screen.getByTestId('location-pathname').textContent).toBe(
                `/channel/group/${GROUP_ID}/cinema`
            );
        });
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
    });

    it('有活动时：入口显示当前这一条、参加人数与同步状态', () => {
        renderPanel('owner', {
            present: [
                makePresent(MY_USER_ID, '阿七', 'owner'),
                makePresent(OTHER_USER_ID, '小B')
            ],
            listen: makeStageSnapshot({
                participants: [MY_USER_ID],
                state: {
                    kind: 'listen',
                    queue: [makeListenTrack()],
                    currentUid: 'n1',
                    positionMs: 0,
                    playing: true
                }
            }),
            watch: makeStageSnapshot({
                participants: [OTHER_USER_ID],
                state: {
                    kind: 'watch',
                    queue: [makeWatchItem()],
                    currentUid: 'w1',
                    positionMs: 0,
                    playing: false
                }
            })
        });

        const listen = screen.getByTestId('group-item-listen');
        expect(listen.textContent).toContain('view.channel.shell.title_quoted');
        expect(listen.textContent).toContain(
            'view.channel.common.listening_count'
        );
        const watch = screen.getByTestId('group-item-watch');
        expect(watch.textContent).toContain('view.channel.shell.title_quoted');
        expect(watch.textContent).toContain(
            'view.channel.common.watching_count'
        );
    });

    it('老 store（没有活动快照）：入口照常显示「没有在播放」', () => {
        renderPanel('owner');
        expect(screen.getByTestId('group-item-listen').textContent).toContain(
            'view.channel.common.nothing_playing'
        );
        expect(screen.getByTestId('group-item-watch').textContent).toContain(
            'view.channel.common.nothing_playing'
        );
    });
});

describe('GroupChannelSidePanel 设置', () => {
    it('群主：仅房主可控制 / VIP 歌曲交给控制器', async () => {
        const user = userEvent.setup();
        renderPanel('owner');

        await user.click(screen.getByTestId('group-host-only-switch'));
        expect(mocks.controller.updateChannel).toHaveBeenCalledWith({
            hostOnlyControls: true
        });

        await user.click(screen.getByTestId('group-vip-policy-trial'));
        expect(mocks.controller.updateChannel).toHaveBeenCalledWith({
            vipSongPolicy: 'trial'
        });
    });

    it('群主改设置失败：弹提示', async () => {
        const user = userEvent.setup();
        mocks.controller.updateChannel.mockImplementation(() =>
            Promise.reject({ code: 'forbidden' })
        );
        renderPanel('owner');

        await user.click(screen.getByTestId('group-host-only-switch'));
        await waitFor(() => {
            expect(mocks.toast.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: 'view.channel_group.errors.forbidden'
                })
            );
        });
    });

    it('普通成员：没有仅房主可控制 / VIP 歌曲 / 频道设置 / 备份', () => {
        renderPanel('member');
        expect(screen.queryByTestId('group-settings-host-only')).toBeNull();
        expect(screen.queryByTestId('group-settings-vip-song')).toBeNull();
        expect(screen.queryByTestId('group-settings-open')).toBeNull();
        expect(screen.queryByTestId('group-settings-backup')).toBeNull();
        expect(screen.getByTestId('group-settings-invite')).toBeTruthy();
    });

    it('管理员：有备份，没有频道设置', () => {
        const { onOpenBackup } = renderPanel('manager');
        expect(screen.queryByTestId('group-settings-open')).toBeNull();
        screen.getByTestId('group-settings-backup').click();
        expect(onOpenBackup).toHaveBeenCalled();
    });

    it('频道设置 / 备份：交给页面打开对话框', async () => {
        const user = userEvent.setup();
        const { onOpenSettings, onOpenBackup } = renderPanel('owner');

        await user.click(screen.getByTestId('group-settings-open'));
        expect(onOpenSettings).toHaveBeenCalled();
        await user.click(screen.getByTestId('group-settings-backup'));
        expect(onOpenBackup).toHaveBeenCalled();
    });

    it('邀请好友：左栏入口打开浮层（好友列表），底部「按用户 ID 邀请」走输入框', async () => {
        const user = userEvent.setup();
        renderPanel('member');

        await user.click(screen.getByTestId('group-settings-invite'));
        const panel = await screen.findByTestId('group-invite-popover');
        expect(
            within(panel).getByTestId('group-invite-by-user-id')
        ).toBeTruthy();
        // 没点「按用户 ID 邀请」之前不会弹输入框、也不会发请求。
        expect(mocks.prompt).not.toHaveBeenCalled();
        expect(mocks.controller.inviteToChannel).not.toHaveBeenCalled();

        await user.click(within(panel).getByTestId('group-invite-by-user-id'));
        await waitFor(() => {
            expect(mocks.controller.inviteToChannel).toHaveBeenCalledWith(
                GROUP_ID,
                'usr_friend'
            );
        });
        // 不再发 VRChat 入群邀请。
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
        expect(mocks.toast.add).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'success' })
        );
    });

    it('邀请好友：取消输入框就不发请求', async () => {
        const user = userEvent.setup();
        mocks.prompt.mockImplementation(() =>
            Promise.resolve({ ok: false, reason: 'cancel' })
        );
        renderPanel('member');

        await user.click(screen.getByTestId('group-settings-invite'));
        const panel = await screen.findByTestId('group-invite-popover');
        await user.click(within(panel).getByTestId('group-invite-by-user-id'));
        await waitFor(() => {
            expect(mocks.prompt).toHaveBeenCalled();
        });
        expect(mocks.controller.inviteToChannel).not.toHaveBeenCalled();
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
    });

    it('我被禁言：显示解除时间', () => {
        renderPanel('member', {}, { mutedUntilMs: Date.now() + 10 * 60_000 });
        expect(screen.getByTestId('group-side-muted').textContent).toContain(
            'view.channel_group.composer_muted'
        );
    });

    it('没被禁言：不显示', () => {
        renderPanel('member');
        expect(screen.queryByTestId('group-side-muted')).toBeNull();
    });
});
