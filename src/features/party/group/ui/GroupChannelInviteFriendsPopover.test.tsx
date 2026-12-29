// @vitest-environment jsdom

// 群组频道的「邀请好友」浮层：在线好友排在离线好友前面、搜索过滤、点一行直接发
// 「进入频道」的邀请（邀请中 → 已邀请进频道 / 失败原因）、本次会话不重复发、刷新重读名册、
// 空态 / 失败态、底部「按用户 ID 邀请」走原来的输入框流程，以及没有邀请权限时入口禁用。

import {
    cleanup,
    fireEvent,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    toast: { add: vi.fn(), close: vi.fn() },
    prompt: vi.fn(
        (): Promise<{ ok: boolean; reason: string; value?: string }> =>
            Promise.resolve({
                ok: true,
                reason: 'confirm',
                value: 'usr_stranger'
            })
    ),
    sendGroupInvite: vi.fn(() => Promise.resolve()),
    refreshFriendAndFavoriteSnapshots: vi.fn(() => Promise.resolve()),
    inviteToChannel: vi.fn(
        (): Promise<{ ok: true } | { ok: false; error: unknown }> =>
            Promise.resolve({ ok: true })
    )
}));

vi.mock('@/services/toastService', () => ({ toast: mocks.toast }));
vi.mock('@/services/backgroundMaintenanceService', () => ({
    refreshFriendAndFavoriteSnapshots: mocks.refreshFriendAndFavoriteSnapshots
}));
vi.mock('@/repositories/groupProfileRepository', () => ({
    default: { sendGroupInvite: mocks.sendGroupInvite }
}));
vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: unknown) => T): T =>
        selector({ prompt: mocks.prompt })
}));
// 会话层由 `./core` 桥接：浮层只用得到「邀请进入频道」这一个方法。
vi.mock('./core', () => ({
    runGroupChannelAction: async (action: (controller: unknown) => unknown) => {
        try {
            return await action({
                inviteToChannel: mocks.inviteToChannel
            });
        } catch {
            return null;
        }
    }
}));
// jsdom 不会真的加载图片：头像组件换成直接渲染子节点的替身。
vi.mock('@/ui/shadcn/avatar', () => ({
    Avatar: ({ children }: PropsWithChildren) => <span>{children}</span>,
    AvatarImage: ({ src }: { src?: string }) => <img src={src} alt="" />,
    AvatarFallback: ({ children }: PropsWithChildren) => <span>{children}</span>
}));

import { queryKeys } from '@/lib/entityQueryCache';
import { queryClient } from '@/lib/queryClient';
import { parseLocation } from '@/shared/utils/location';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { GroupChannelInviteFriendsPopover } from './GroupChannelInviteFriendsPopover';
import {
    GROUP_ID,
    MY_USER_ID,
    renderInRouter
} from './groupChannelTestFixtures';

const ONLINE_ID = 'usr_online';
const ACTIVE_ID = 'usr_active';
const OFFLINE_ID = 'usr_offline';

/** 一条在线好友（`$presence` 用 `online` 档）。 */
function onlinePresence() {
    return {
        kind: 'online' as const,
        place: { location: parseLocation(''), travelingTo: null },
        platform: 'standalonewindows',
        onlineSinceMs: null
    };
}

function seedRoster() {
    useFriendRosterStore.getState().setRosterSnapshot({
        currentUserId: MY_USER_ID,
        friendsById: {
            [OFFLINE_ID]: {
                id: OFFLINE_ID,
                displayName: '离线好友',
                iconUrl: 'https://example.com/offline.png',
                $presence: { kind: 'offline', sinceMs: null }
            },
            [ONLINE_ID]: {
                id: ONLINE_ID,
                displayName: '在线好友',
                iconUrl: 'https://example.com/online.png',
                $presence: onlinePresence()
            },
            [ACTIVE_ID]: {
                id: ACTIVE_ID,
                displayName: '活跃好友',
                $presence: { kind: 'active', platform: '' }
            }
        }
    });
}

function renderPopover(props: { excludeUserIds?: string[] } = {}) {
    return renderInRouter(
        <GroupChannelInviteFriendsPopover
            groupId={GROUP_ID}
            excludeUserIds={props.excludeUserIds}
            trigger={
                <button type="button" data-testid="group-settings-invite">
                    邀请好友
                </button>
            }
        />
    );
}

async function openPopover(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByTestId('group-settings-invite'));
    return screen.findByTestId('group-invite-popover');
}

/** 让频道邀请以某个错误码失败。 */
function failWith(code: string) {
    mocks.inviteToChannel.mockImplementation(() =>
        Promise.resolve({
            ok: false,
            error: Object.assign(new Error(code), { code })
        })
    );
}

beforeEach(() => {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: MY_USER_ID }
    }));
    mocks.sendGroupInvite.mockImplementation(() => Promise.resolve());
    mocks.refreshFriendAndFavoriteSnapshots.mockImplementation(() =>
        Promise.resolve()
    );
    mocks.prompt.mockImplementation(() =>
        Promise.resolve({ ok: true, reason: 'confirm', value: 'usr_stranger' })
    );
    mocks.inviteToChannel.mockImplementation(() =>
        Promise.resolve({ ok: true })
    );
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    useFriendRosterStore.getState().resetRoster();
    queryClient.clear();
});

describe('GroupChannelInviteFriendsPopover 列表', () => {
    it('在线好友排在离线好友前面；自己和已经在频道里的人不列', async () => {
        const user = userEvent.setup();
        seedRoster();
        renderPopover({ excludeUserIds: [ACTIVE_ID] });

        const panel = await openPopover(user);
        const rows = within(panel).getAllByRole('listitem');
        expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
            `group-invite-friend-${ONLINE_ID}`,
            `group-invite-friend-${OFFLINE_ID}`
        ]);
        expect(rows[0].getAttribute('data-presence')).toBe('online');
        expect(rows[1].getAttribute('data-presence')).toBe('offline');
        expect(
            within(panel).getByTestId(`group-invite-state-${ONLINE_ID}`)
                .textContent
        ).toBe('view.channel.shell.invite');
        // 说明小字已经删掉：只有一种行为，不需要解释。
        expect(within(panel).queryByTestId('group-invite-hint')).toBeNull();
    });

    it('搜索：按显示名 / 用户 ID 过滤；没有匹配时给提示', async () => {
        const user = userEvent.setup();
        seedRoster();
        renderPopover();

        const panel = await openPopover(user);
        const search = within(panel).getByTestId('group-invite-search');

        await user.type(search, '离线');
        expect(
            within(panel)
                .getAllByRole('listitem')
                .map((row) => row.getAttribute('data-testid'))
        ).toEqual([`group-invite-friend-${OFFLINE_ID}`]);

        await user.clear(search);
        await user.type(search, ONLINE_ID);
        expect(
            within(panel)
                .getAllByRole('listitem')
                .map((row) => row.getAttribute('data-testid'))
        ).toEqual([`group-invite-friend-${ONLINE_ID}`]);

        await user.clear(search);
        await user.type(search, '查无此人');
        expect(
            within(panel).getByTestId('group-invite-empty').textContent
        ).toBe('view.channel_group.invite_no_match');
    });

    it('没有好友：显示空态', async () => {
        const user = userEvent.setup();
        renderPopover();

        const panel = await openPopover(user);
        expect(
            within(panel).getByTestId('group-invite-empty').textContent
        ).toBe('view.channel_group.invite_friends_empty');
    });

    it('名册读取失败：显示失败态', async () => {
        const user = userEvent.setup();
        useFriendRosterStore.getState().setRosterError('boom');
        renderPopover();

        const panel = await openPopover(user);
        expect(
            within(panel).getByTestId('group-invite-empty').textContent
        ).toBe('view.channel_group.invite_friends_error');
    });
});

describe('GroupChannelInviteFriendsPopover 邀请', () => {
    it('点一行：直接发「进入频道」的邀请 → 行上变「已邀请进频道」，再点不重复发', async () => {
        const user = userEvent.setup();
        seedRoster();
        renderPopover();

        const panel = await openPopover(user);
        await user.click(
            within(panel).getByTestId(`group-invite-${ONLINE_ID}`)
        );

        await waitFor(() => {
            expect(mocks.inviteToChannel).toHaveBeenCalledWith(
                GROUP_ID,
                ONLINE_ID
            );
        });
        expect(mocks.inviteToChannel).toHaveBeenCalledTimes(1);
        // 不再发 VRChat 入群邀请。
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
        await waitFor(() => {
            expect(
                within(panel).getByTestId(`group-invite-state-${ONLINE_ID}`)
                    .textContent
            ).toBe('view.channel_group.invite_channel_invited');
        });

        const row = within(panel).getByTestId(`group-invite-${ONLINE_ID}`);
        expect((row as HTMLButtonElement).disabled).toBe(true);
        // 已邀请的行再点一次（合成事件绕过 user-event 的禁用检查）也不会重复发。
        fireEvent.click(row);
        expect(mocks.inviteToChannel).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['target_offline', 'view.channel_group.invite_target_offline'],
        ['target_outdated', 'view.channel_group.invite_target_outdated'],
        ['target_banned', 'view.channel_group.invite_target_banned']
    ])('%s：行下面给专门的原因，可以重试', async (code, key) => {
        const user = userEvent.setup();
        seedRoster();
        failWith(code);
        renderPopover();

        const panel = await openPopover(user);
        await user.click(
            within(panel).getByTestId(`group-invite-${ONLINE_ID}`)
        );

        await waitFor(() => {
            expect(
                within(panel).getByTestId(`group-invite-error-${ONLINE_ID}`)
                    .textContent
            ).toBe(key);
        });

        // 失败的那一行还能再点一次（这次成功）。
        mocks.inviteToChannel.mockImplementation(() =>
            Promise.resolve({ ok: true })
        );
        await user.click(
            within(panel).getByTestId(`group-invite-${ONLINE_ID}`)
        );
        await waitFor(() => {
            expect(
                within(panel).getByTestId(`group-invite-state-${ONLINE_ID}`)
                    .textContent
            ).toBe('view.channel_group.invite_channel_invited');
        });
        expect(
            within(panel).queryByTestId(`group-invite-error-${ONLINE_ID}`)
        ).toBeNull();
        expect(mocks.inviteToChannel).toHaveBeenCalledTimes(2);
    });

    it('其它失败原因（rate_limited）：走通用错误文案', async () => {
        const user = userEvent.setup();
        seedRoster();
        failWith('rate_limited');
        renderPopover();

        const panel = await openPopover(user);
        await user.click(
            within(panel).getByTestId(`group-invite-${ONLINE_ID}`)
        );

        await waitFor(() => {
            expect(
                within(panel).getByTestId(`group-invite-error-${ONLINE_ID}`)
                    .textContent
            ).toBe('view.channel_group.errors.rate_limited');
        });
    });

    it('邀请中：行上显示「邀请中…」并且点不动', async () => {
        const user = userEvent.setup();
        seedRoster();
        let release = (): void => {};
        mocks.inviteToChannel.mockImplementation(
            () =>
                new Promise<{ ok: true }>((resolve) => {
                    release = () => resolve({ ok: true });
                })
        );
        renderPopover();

        const panel = await openPopover(user);
        await user.click(
            within(panel).getByTestId(`group-invite-${ONLINE_ID}`)
        );
        expect(
            within(panel).getByTestId(`group-invite-state-${ONLINE_ID}`)
                .textContent
        ).toBe('view.channel.chat.inviting');
        expect(
            (
                within(panel).getByTestId(
                    `group-invite-${ONLINE_ID}`
                ) as HTMLButtonElement
            ).disabled
        ).toBe(true);
        // 邀请期间再点一次（合成事件绕过禁用）也不会再发一次。
        fireEvent.click(within(panel).getByTestId(`group-invite-${ONLINE_ID}`));
        expect(mocks.inviteToChannel).toHaveBeenCalledTimes(1);

        release();
        await waitFor(() => {
            expect(
                within(panel).getByTestId(`group-invite-state-${ONLINE_ID}`)
                    .textContent
            ).toBe('view.channel_group.invite_channel_invited');
        });
    });
});

describe('GroupChannelInviteFriendsPopover 刷新 / 其他入口', () => {
    it('刷新按钮：重读好友名册', async () => {
        const user = userEvent.setup();
        seedRoster();
        renderPopover();

        const panel = await openPopover(user);
        await user.click(within(panel).getByTestId('group-invite-refresh'));
        await waitFor(() => {
            expect(
                mocks.refreshFriendAndFavoriteSnapshots
            ).toHaveBeenCalledTimes(1);
        });
    });

    it('刷新失败：列表下面给出失败提示', async () => {
        const user = userEvent.setup();
        seedRoster();
        mocks.refreshFriendAndFavoriteSnapshots.mockImplementation(() =>
            Promise.reject(new Error('网络开小差了'))
        );
        renderPopover();

        const panel = await openPopover(user);
        await user.click(within(panel).getByTestId('group-invite-refresh'));
        await waitFor(() => {
            expect(
                within(panel).getByTestId('group-invite-refresh-error')
                    .textContent
            ).toBe('view.channel_group.invite_friends_error');
        });
        expect(mocks.toast.add).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' })
        );
    });

    it('底部「按用户 ID 邀请」：走输入框流程，同样发「进入频道」的邀请', async () => {
        const user = userEvent.setup();
        seedRoster();
        renderPopover();

        const panel = await openPopover(user);
        await user.click(within(panel).getByTestId('group-invite-by-user-id'));

        await waitFor(() => {
            expect(mocks.prompt).toHaveBeenCalled();
        });
        await waitFor(() => {
            expect(mocks.inviteToChannel).toHaveBeenCalledWith(
                GROUP_ID,
                'usr_stranger'
            );
        });
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
    });

    it('入口不做本地权限判断：群资料里没有 VRChat 群邀请权限也照常可用', async () => {
        const user = userEvent.setup();
        seedRoster();
        queryClient.setQueryData(
            queryKeys.group(GROUP_ID, true, DEFAULT_VRCHAT_API_ENDPOINT),
            {
                id: GROUP_ID,
                ownerId: 'usr_owner',
                roles: [{ id: 'grol_member', permissions: [] }],
                myMember: {
                    userId: MY_USER_ID,
                    roleIds: ['grol_member'],
                    permissions: []
                }
            }
        );
        renderPopover();

        const trigger = screen.getByTestId(
            'group-settings-invite'
        ) as HTMLButtonElement;
        expect(trigger.disabled).toBe(false);
        expect(trigger.title).toBe('');
        await openPopover(user);
    });
});
