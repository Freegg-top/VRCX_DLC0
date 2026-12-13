// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetMobileGroupDetail } from '../runtime/mobileGroupDetailController';
import { useMobileGroupDetailStore } from '../state/mobileGroupDetailStore';
import { GroupDetailPage } from './GroupDetailPage';

/**
 * 群组详情页的落点：首屏加载成功 / 失败（本地化文案 + 可展开原始详情）/
 * 未连接宿主 / 聚焦账号身份 / 破坏性操作必须二次确认 / 操作失败不谎报成功。
 *
 * 这里只验证「页面渲染什么、发什么命令」，不碰后端：命令面整体 mock。
 */

const mocks = vi.hoisted(() => {
    const runtimeState = {
        auth: {
            currentUserId: 'usr_active',
            currentUserEndpoint: 'https://api.example.test'
        }
    };
    const scope = {
        mode: 'single' as string,
        focusedUserId: null as string | null,
        activeUserId: 'usr_active'
    };
    const commands = {
        appVrchatGroupGet: vi.fn(),
        appVrchatGroupMembersGet: vi.fn(),
        appVrchatGroupMembersSearch: vi.fn(),
        appVrchatGroupMemberRoleIdsGet: vi.fn(),
        appVrchatGroupMemberRoleAdd: vi.fn(),
        appVrchatGroupMemberRoleRemove: vi.fn(),
        appVrchatGroupMemberKick: vi.fn(),
        appVrchatGroupMemberBan: vi.fn(),
        appVrchatGroupMemberUnban: vi.fn(),
        appVrchatGroupBansGet: vi.fn(),
        appVrchatGroupInvitesGet: vi.fn(),
        appVrchatGroupInviteSend: vi.fn(),
        appVrchatGroupInviteDelete: vi.fn(),
        appVrchatGroupInviteDecline: vi.fn(),
        appVrchatGroupJoinRequestsGet: vi.fn(),
        appVrchatGroupJoinRequestRespond: vi.fn(),
        appVrchatGroupJoin: vi.fn(),
        appVrchatGroupLeave: vi.fn(),
        appVrchatGroupRequestCancel: vi.fn(),
        appVrchatGroupBlock: vi.fn(),
        appVrchatGroupUnblock: vi.fn(),
        appVrchatGroupUpdate: vi.fn(),
        appVrchatGroupRepresentationSet: vi.fn(),
        appVrchatGroupDelete: vi.fn(),
        appVrchatGroupRolesGet: vi.fn(),
        appVrchatGroupPermissionsGet: vi.fn(),
        appVrchatGroupPostsGet: vi.fn(),
        appVrchatGroupPostEdit: vi.fn(),
        appVrchatGroupTransferCheck: vi.fn(),
        appVrchatGroupTransfer: vi.fn(),
        appVrchatGroupTransferCancel: vi.fn()
    };
    return { commands, runtimeState, scope };
});

vi.mock('../bindings', () => ({ commands: mocks.commands }));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: Object.assign(
        (selector?: (state: unknown) => unknown) =>
            selector ? selector(mocks.runtimeState) : mocks.runtimeState,
        { getState: () => mocks.runtimeState }
    )
}));

vi.mock('../components/accounts/useMobileAccountScope', () => ({
    useMobileAccountScope: () => mocks.scope
}));

const { commands, scope } = mocks;

function ok(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function apiError(status: number, message: string) {
    return { status, data: JSON.stringify({ error: { message } }) };
}

function member(userId: string, displayName: string) {
    return {
        userId,
        user: { id: userId, displayName, iconUrl: '' },
        roleIds: ['grol_mod'],
        membershipStatus: 'member'
    };
}

const GROUP = {
    id: 'grp_1',
    name: 'Test Group',
    shortCode: 'TEST',
    discriminator: '1234',
    description: 'About us',
    ownerId: 'usr_owner',
    ownerDisplayName: 'Owner',
    membershipStatus: 'member',
    memberCount: 2,
    joinState: 'open',
    myMember: {
        membershipStatus: 'member',
        roleIds: ['grol_mod'],
        permissions: ['group-members-remove', 'group-bans-manage']
    },
    roles: [
        {
            id: 'grol_mod',
            name: 'Moderator',
            order: 1,
            permissions: ['group-members-remove']
        }
    ]
};

function renderPage(groupId = 'grp_1') {
    return render(
        <MemoryRouter initialEntries={[`/groups/${groupId}`]}>
            <Routes>
                <Route path="/groups/:groupId" element={<GroupDetailPage />} />
                <Route path="/groups" element={<div>groups list</div>} />
                <Route
                    path="/friend/:userId"
                    element={<div>friend page</div>}
                />
            </Routes>
        </MemoryRouter>
    );
}

function setHost(available: boolean) {
    const target = window as unknown as Record<string, unknown>;
    if (available) {
        target.__TAURI_INTERNALS__ = {};
        return;
    }
    delete target.__TAURI_INTERNALS__;
}

beforeEach(() => {
    for (const command of Object.values(commands)) {
        command.mockReset();
    }
    resetMobileGroupDetail();
    scope.mode = 'single';
    scope.focusedUserId = null;
    scope.activeUserId = 'usr_active';
    setHost(true);

    commands.appVrchatGroupGet.mockResolvedValue(ok(GROUP));
    commands.appVrchatGroupMembersGet.mockResolvedValue(
        ok({ members: [member('usr_1', 'Alice')] })
    );
    commands.appVrchatGroupBansGet.mockResolvedValue(ok({ bans: [] }));
    commands.appVrchatGroupInvitesGet.mockResolvedValue(ok({ invites: [] }));
    commands.appVrchatGroupJoinRequestsGet.mockResolvedValue(
        ok({ requests: [] })
    );
    commands.appVrchatGroupMemberKick.mockResolvedValue(ok({}));
    commands.appVrchatGroupMemberBan.mockResolvedValue(ok({}));
    commands.appVrchatGroupLeave.mockResolvedValue(ok({}));
    commands.appVrchatGroupMembersSearch.mockResolvedValue(
        ok({ results: [member('usr_target', 'Target')] })
    );
    commands.appVrchatGroupTransferCheck.mockResolvedValue(
        ok({ requirements: { groupNotMonetized: true } })
    );
    commands.appVrchatGroupTransfer.mockResolvedValue(ok({}));
});

afterEach(() => {
    cleanup();
    setHost(false);
});

describe('GroupDetailPage', () => {
    it('renders the header and the member list after a successful load', async () => {
        renderPage();

        expect(await screen.findByText('Test Group')).not.toBeNull();
        expect(await screen.findByText('Alice')).not.toBeNull();
        expect(commands.appVrchatGroupGet).toHaveBeenCalledWith({
            groupId: 'grp_1',
            includeRoles: true
        });
        expect(useMobileGroupDetailStore.getState().profileStatus).toBe(
            'ready'
        );
    });

    it('shows the empty member state', async () => {
        commands.appVrchatGroupMembersGet.mockResolvedValue(
            ok({ members: [] })
        );

        renderPage();

        expect(
            await screen.findByText('groupdetail.members_empty')
        ).not.toBeNull();
    });

    it('shows a localized failure with an expandable raw detail', async () => {
        commands.appVrchatGroupGet.mockResolvedValue(
            apiError(403, 'You do not have permission')
        );

        renderPage();

        expect(
            await screen.findByText('groupdetail.load_failed')
        ).not.toBeNull();
        expect(screen.queryByText(/You do not have permission/)).toBeNull();

        fireEvent.click(
            screen.getByRole('button', { name: /groupdetail\.load_failed/ })
        );

        expect(
            await screen.findByText(/You do not have permission/)
        ).not.toBeNull();
    });

    it('falls back to the host-unavailable state without sending commands', async () => {
        setHost(false);

        renderPage();

        expect(
            await screen.findByText('groupdetail.host_unavailable')
        ).not.toBeNull();
        expect(commands.appVrchatGroupGet).not.toHaveBeenCalled();
        expect(commands.appVrchatGroupMembersGet).not.toHaveBeenCalled();
    });

    it('reads and acts as the focused account', async () => {
        scope.mode = 'focused';
        scope.focusedUserId = 'usr_focused';

        renderPage();

        expect(await screen.findByText('Test Group')).not.toBeNull();
        await waitFor(() => {
            expect(commands.appVrchatGroupGet).toHaveBeenCalledWith({
                groupId: 'grp_1',
                includeRoles: true,
                actingUserId: 'usr_focused'
            });
        });
        await waitFor(() => {
            expect(commands.appVrchatGroupMembersGet).toHaveBeenCalledWith(
                expect.objectContaining({ actingUserId: 'usr_focused' })
            );
        });
    });

    it('sends no command in the aggregate scope', async () => {
        scope.mode = 'aggregate';

        renderPage();

        expect(
            await screen.findByText('groupdetail.aggregate_locked')
        ).not.toBeNull();
        expect(commands.appVrchatGroupGet).not.toHaveBeenCalled();
    });

    it('hides the management tabs without backend permissions', async () => {
        commands.appVrchatGroupGet.mockResolvedValue(
            ok({
                ...GROUP,
                myMember: { membershipStatus: 'member', permissions: [] },
                roles: []
            })
        );

        renderPage();

        expect(await screen.findByText('Test Group')).not.toBeNull();
        expect(
            screen.queryByRole('tab', { name: 'groupdetail.tab_bans' })
        ).toBeNull();
        expect(
            screen.queryByRole('tab', { name: 'groupdetail.tab_invites' })
        ).toBeNull();
        expect(
            screen.getByRole('tab', { name: 'groupdetail.tab_members' })
        ).not.toBeNull();
        expect(
            screen.getByRole('tab', { name: 'groupdetail.tab_announcement' })
        ).not.toBeNull();
        expect(
            screen.getByRole('tab', { name: 'groupdetail.tab_roles' })
        ).not.toBeNull();
    });

    it('requires a second confirmation before leaving the group', async () => {
        renderPage();

        fireEvent.click(
            await screen.findByRole('button', {
                name: 'groupdetail.action_leave'
            })
        );

        expect(commands.appVrchatGroupLeave).not.toHaveBeenCalled();
        const dialog = screen.getByRole('dialog');
        fireEvent.click(
            within(dialog).getByRole('button', {
                name: 'groupdetail.action_leave'
            })
        );

        await waitFor(() => {
            expect(commands.appVrchatGroupLeave).toHaveBeenCalledWith({
                groupId: 'grp_1'
            });
        });
    });

    it('requires a second confirmation before kicking a member', async () => {
        renderPage();

        fireEvent.click(
            await screen.findByRole('button', {
                name: 'groupdetail.members_actions'
            })
        );
        fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'groupdetail.member_kick'
            })
        );

        expect(commands.appVrchatGroupMemberKick).not.toHaveBeenCalled();

        fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'groupdetail.member_kick'
            })
        );

        await waitFor(() => {
            expect(commands.appVrchatGroupMemberKick).toHaveBeenCalledWith({
                groupId: 'grp_1',
                userId: 'usr_1'
            });
        });
        await waitFor(() => {
            expect(screen.queryByText('Alice')).toBeNull();
        });
    });

    it('requires a second confirmation before banning a member', async () => {
        renderPage();

        fireEvent.click(
            await screen.findByRole('button', {
                name: 'groupdetail.members_actions'
            })
        );
        fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'groupdetail.member_ban'
            })
        );

        expect(commands.appVrchatGroupMemberBan).not.toHaveBeenCalled();

        fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'groupdetail.member_ban'
            })
        );

        await waitFor(() => {
            expect(commands.appVrchatGroupMemberBan).toHaveBeenCalledWith({
                groupId: 'grp_1',
                userId: 'usr_1'
            });
        });
    });

    it('does not claim success when the kick fails', async () => {
        commands.appVrchatGroupMemberKick.mockResolvedValue(
            apiError(403, 'group-members-remove required')
        );

        renderPage();

        fireEvent.click(
            await screen.findByRole('button', {
                name: 'groupdetail.members_actions'
            })
        );
        fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'groupdetail.member_kick'
            })
        );
        fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'groupdetail.member_kick'
            })
        );

        expect(
            await screen.findByText('groupdetail.action_failed')
        ).not.toBeNull();
        expect(screen.getByText('Alice')).not.toBeNull();
        expect(screen.queryByText('groupdetail.kicked')).toBeNull();
    });

    it('requires a second confirmation before transferring the group', async () => {
        commands.appVrchatGroupGet.mockResolvedValue(
            ok({ ...GROUP, ownerId: 'usr_active' })
        );

        renderPage();

        fireEvent.click(
            await screen.findByRole('tab', { name: 'groupdetail.tab_transfer' })
        );
        fireEvent.change(
            screen.getByLabelText('groupdetail.transfer_search_label'),
            { target: { value: 'tar' } }
        );

        fireEvent.click(
            await screen.findByRole('button', {
                name: 'groupdetail.transfer_requirements'
            })
        );

        expect(
            await screen.findByText('groupdetail.transfer_requirements_met')
        ).not.toBeNull();
        fireEvent.click(
            screen.getByRole('button', { name: 'groupdetail.transfer_submit' })
        );

        expect(commands.appVrchatGroupTransfer).not.toHaveBeenCalled();

        fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', {
                name: 'groupdetail.transfer_submit'
            })
        );

        await waitFor(() => {
            expect(commands.appVrchatGroupTransfer).toHaveBeenCalledWith(
                { groupId: 'grp_1', transferTargetId: 'usr_target' },
                null
            );
        });
    });
});
