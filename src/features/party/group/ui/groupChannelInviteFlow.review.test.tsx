// @vitest-environment jsdom

// 发版审查复现用例（已修复，全部为普通 `it`）。
//
// 最新的约定（`group-channel-invite-contract.md` 开头的「最终做法」）：点一位好友只发
// 「进入频道」的邀请 —— 不查对方是不是 VRChat 群成员、也不发 VRChat 入群邀请，所以原来
// 那三条「非成员 / 查询失败 / 已是成员回退」的用例已经删除。

import {
    act,
    cleanup,
    renderHook,
    screen,
    waitFor
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    sendGroupInvite: vi.fn(),
    inviteToChannel: vi.fn(),
    refreshFriendAndFavoriteSnapshots: vi.fn(),
    prompt: vi.fn(),
    toast: { add: vi.fn(), close: vi.fn() }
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

import { useGroupChannelInvite } from './groupChannelInvite';
import { GroupChannelInviteFriendsPopover } from './GroupChannelInviteFriendsPopover';
import {
    GROUP_ID,
    MY_USER_ID,
    renderInRouter
} from './groupChannelTestFixtures';

const TARGET_ID = 'usr_target';

function seedRoster() {
    useFriendRosterStore.getState().setRosterSnapshot({
        currentUserId: MY_USER_ID,
        friendsById: {
            [TARGET_ID]: {
                id: TARGET_ID,
                displayName: 'Target',
                iconUrl: '',
                $presence: {
                    kind: 'online',
                    place: { location: parseLocation(''), travelingTo: null },
                    platform: 'standalonewindows',
                    onlineSinceMs: null
                }
            }
        }
    });
}

function renderPopover() {
    return renderInRouter(
        <GroupChannelInviteFriendsPopover
            groupId={GROUP_ID}
            trigger={
                <button type="button" data-testid="review-invite-trigger">
                    Invite
                </button>
            }
        />
    );
}

async function clickFriend() {
    const user = userEvent.setup();
    renderPopover();
    await user.click(screen.getByTestId('review-invite-trigger'));
    const panel = await screen.findByTestId('group-invite-popover');
    await user.click(screen.getByTestId(`group-invite-${TARGET_ID}`));
    return panel;
}

beforeEach(() => {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: MY_USER_ID }
    }));
    seedRoster();
    vi.resetAllMocks();
    mocks.sendGroupInvite.mockResolvedValue(undefined);
    mocks.inviteToChannel.mockResolvedValue({ ok: true });
    mocks.refreshFriendAndFavoriteSnapshots.mockResolvedValue(undefined);
});

afterEach(() => {
    cleanup();
    useFriendRosterStore.getState().resetRoster();
    queryClient.clear();
});

describe('邀请入口权限与账号生命周期', () => {
    it('没有 VRChat 群邀请权限、但可发频道邀请的成员不应被禁用整个入口', () => {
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

        expect(
            (screen.getByTestId('review-invite-trigger') as HTMLButtonElement)
                .disabled
        ).toBe(false);
    });

    it('点一行只发频道邀请，不发 VRChat 入群邀请', async () => {
        await clickFriend();

        await waitFor(
            () => {
                expect(mocks.inviteToChannel).toHaveBeenCalledWith(
                    GROUP_ID,
                    TARGET_ID
                );
            },
            { timeout: 300 }
        );
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
    });

    it('按用户 ID 的 prompt 打开后切换账号，不应再用新账号向旧频道发邀请', async () => {
        let resolvePrompt:
            | ((value: { ok: boolean; reason: string; value: string }) => void)
            | undefined;
        mocks.prompt.mockImplementation(
            () =>
                new Promise<{
                    ok: boolean;
                    reason: string;
                    value: string;
                }>((resolve) => {
                    resolvePrompt = resolve;
                })
        );
        const { result } = renderHook(() => useGroupChannelInvite(GROUP_ID));
        result.current();
        await waitFor(() => expect(mocks.prompt).toHaveBeenCalled());

        act(() => {
            useRuntimeStore.setState((state) => ({
                auth: { ...state.auth, currentUserId: 'usr_other_account' }
            }));
        });
        await act(async () => {
            resolvePrompt?.({
                ok: true,
                reason: 'confirm',
                value: TARGET_ID
            });
            await new Promise((resolve) => setTimeout(resolve, 0));
        });

        expect(mocks.inviteToChannel).not.toHaveBeenCalled();
    });
});
