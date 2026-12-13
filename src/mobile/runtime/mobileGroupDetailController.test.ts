// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMobileGroupDetailStore } from '../state/mobileGroupDetailStore';
import {
    banMobileGroupMember,
    cancelMobileGroupTransfer,
    checkMobileGroupTransfer,
    declineMobileGroupInvite,
    joinMobileGroup,
    kickMobileGroupMember,
    loadMobileGroupAnnouncement,
    loadMobileGroupDetail,
    loadMobileGroupMembers,
    loadMobileGroupModeration,
    loadMobileGroupRoles,
    loadMoreMobileGroupMembers,
    requestMobileGroupTransfer,
    resetMobileGroupDetail,
    revokeMobileGroupInvite,
    saveMobileGroupAnnouncement,
    searchMobileGroupTransferCandidates,
    setMobileGroupMemberRole,
    unbanMobileGroupMember
} from './mobileGroupDetailController';

/**
 * 群组详情控制器：命令入参（含聚焦账号身份）、归一化、失败口径、
 * 「失败不改行」（不谎报成功）。
 */

const mocks = vi.hoisted(() => {
    const runtimeState = {
        auth: {
            currentUserId: 'usr_active',
            currentUserEndpoint: 'https://api.example.test'
        }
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
    return { commands, runtimeState };
});

vi.mock('../bindings', () => ({ commands: mocks.commands }));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: Object.assign(
        (selector?: (state: unknown) => unknown) =>
            selector ? selector(mocks.runtimeState) : mocks.runtimeState,
        { getState: () => mocks.runtimeState }
    )
}));

const { commands } = mocks;

function ok(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function apiError(status: number, message: string) {
    return { status, data: JSON.stringify({ error: { message } }) };
}

const GROUP_JSON = {
    id: 'grp_1',
    name: 'Test Group',
    shortCode: 'TEST',
    discriminator: '1234',
    ownerId: 'usr_owner',
    membershipStatus: 'member',
    memberCount: 2,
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

function memberRow(userId: string, displayName: string) {
    return {
        userId,
        user: { id: userId, displayName, iconUrl: '' },
        roleIds: ['grol_mod'],
        membershipStatus: 'member'
    };
}

function seedMembers() {
    useMobileGroupDetailStore.getState().setMembers({
        status: 'ready',
        rows: [
            {
                userId: 'usr_1',
                displayName: 'Alice',
                iconUrl: '',
                roleIds: [],
                membershipStatus: 'member',
                joinedAt: '',
                isRepresenting: false,
                visibility: ''
            }
        ],
        error: null,
        errorKind: 'failed',
        hasMore: false,
        loadingMore: false
    });
}

beforeEach(() => {
    for (const command of Object.values(commands)) {
        command.mockReset();
    }
    resetMobileGroupDetail();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    commands.appVrchatGroupGet.mockResolvedValue(ok(GROUP_JSON));
});

afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe('loadMobileGroupDetail', () => {
    it('loads the profile for the main session without an acting identity', async () => {
        await loadMobileGroupDetail('grp_1', null);

        expect(commands.appVrchatGroupGet).toHaveBeenCalledWith({
            groupId: 'grp_1',
            includeRoles: true
        });
        const state = useMobileGroupDetailStore.getState();
        expect(state.profileStatus).toBe('ready');
        expect(state.group?.name).toBe('Test Group');
        expect(state.group?.myMemberPermissions).toEqual([
            'group-members-remove',
            'group-bans-manage'
        ]);
    });

    it('reads and acts as the focused account', async () => {
        commands.appVrchatGroupMembersGet.mockResolvedValue(
            ok({ members: [memberRow('usr_1', 'Alice')] })
        );
        commands.appVrchatGroupBansGet.mockResolvedValue(ok({ bans: [] }));
        commands.appVrchatGroupInvitesGet.mockResolvedValue(
            ok({ invites: [] })
        );
        commands.appVrchatGroupJoinRequestsGet.mockResolvedValue(
            ok({ requests: [] })
        );

        await loadMobileGroupDetail('grp_1', 'usr_focused');
        await loadMobileGroupMembers();
        await loadMobileGroupModeration('bans');
        await loadMobileGroupModeration('invites');
        await loadMobileGroupModeration('requests');

        expect(commands.appVrchatGroupGet).toHaveBeenCalledWith({
            groupId: 'grp_1',
            includeRoles: true,
            actingUserId: 'usr_focused'
        });
        expect(commands.appVrchatGroupMembersGet).toHaveBeenCalledWith(
            expect.objectContaining({ actingUserId: 'usr_focused' })
        );
        expect(commands.appVrchatGroupBansGet).toHaveBeenCalledWith(
            expect.objectContaining({ actingUserId: 'usr_focused' })
        );
        expect(commands.appVrchatGroupInvitesGet).toHaveBeenCalledWith(
            expect.objectContaining({ actingUserId: 'usr_focused' })
        );
        expect(commands.appVrchatGroupJoinRequestsGet).toHaveBeenCalledWith(
            expect.objectContaining({
                actingUserId: 'usr_focused',
                blocked: false
            })
        );
    });

    it('falls back to the host-unavailable state without sending commands', async () => {
        delete (window as unknown as Record<string, unknown>)
            .__TAURI_INTERNALS__;

        await loadMobileGroupDetail('grp_1', null);

        expect(commands.appVrchatGroupGet).not.toHaveBeenCalled();
        const state = useMobileGroupDetailStore.getState();
        expect(state.profileStatus).toBe('error');
        expect(state.profileErrorKind).toBe('host-unavailable');
        expect(state.profileError).toBeNull();
    });

    it('keeps the raw backend message when the command fails', async () => {
        commands.appVrchatGroupGet.mockResolvedValue(
            apiError(403, 'You do not have permission')
        );

        await loadMobileGroupDetail('grp_1', null);

        const state = useMobileGroupDetailStore.getState();
        expect(state.profileStatus).toBe('error');
        expect(state.profileErrorKind).toBe('failed');
        expect(state.profileError).toContain('You do not have permission');
    });

    it('reports a payload without a group id as not found', async () => {
        commands.appVrchatGroupGet.mockResolvedValue(ok({}));

        await loadMobileGroupDetail('grp_1', null);

        const state = useMobileGroupDetailStore.getState();
        expect(state.profileStatus).toBe('error');
        expect(state.profileErrorKind).toBe('not-found');
    });

    it('does not send a command without a group id', async () => {
        await loadMobileGroupDetail('   ', null);

        expect(commands.appVrchatGroupGet).not.toHaveBeenCalled();
        expect(useMobileGroupDetailStore.getState().profileErrorKind).toBe(
            'not-found'
        );
    });
});

describe('members', () => {
    beforeEach(async () => {
        await loadMobileGroupDetail('grp_1', null);
    });

    it('lists members with the role filter', async () => {
        commands.appVrchatGroupMembersGet.mockResolvedValue(
            ok({ members: [memberRow('usr_1', 'Alice')] })
        );
        useMobileGroupDetailStore.getState().setMemberRoleId('grol_mod');

        await loadMobileGroupMembers();

        expect(commands.appVrchatGroupMembersGet).toHaveBeenCalledWith({
            groupId: 'grp_1',
            n: 100,
            offset: 0,
            sort: 'joinedAt:desc',
            roleId: 'grol_mod'
        });
        const state = useMobileGroupDetailStore.getState();
        expect(state.members.status).toBe('ready');
        expect(state.members.rows.map((row) => row.userId)).toEqual(['usr_1']);
    });

    it('searches only from three characters', async () => {
        useMobileGroupDetailStore.getState().setMemberQuery('ab');
        await loadMobileGroupMembers();
        expect(commands.appVrchatGroupMembersSearch).not.toHaveBeenCalled();
        expect(useMobileGroupDetailStore.getState().members.rows).toEqual([]);

        useMobileGroupDetailStore.getState().setMemberQuery('ali');
        commands.appVrchatGroupMembersSearch.mockResolvedValue(
            ok({ results: [memberRow('usr_1', 'Alice')] })
        );
        await loadMobileGroupMembers();

        expect(commands.appVrchatGroupMembersSearch).toHaveBeenCalledWith({
            groupId: 'grp_1',
            n: 100,
            offset: 0,
            query: 'ali'
        });
    });

    it('appends unique rows when loading more', async () => {
        const firstPage = Array.from({ length: 100 }, (_, index) =>
            memberRow(`usr_${index}`, `User ${index}`)
        );
        commands.appVrchatGroupMembersGet.mockResolvedValueOnce(
            ok({ members: firstPage })
        );
        await loadMobileGroupMembers();
        expect(useMobileGroupDetailStore.getState().members.hasMore).toBe(true);

        commands.appVrchatGroupMembersGet.mockResolvedValueOnce(
            ok({
                members: [memberRow('usr_0', 'User 0'), memberRow('usr_x', 'X')]
            })
        );
        await loadMoreMobileGroupMembers();

        const rows = useMobileGroupDetailStore.getState().members.rows;
        expect(rows).toHaveLength(101);
        expect(rows.at(-1)?.userId).toBe('usr_x');
        expect(useMobileGroupDetailStore.getState().members.hasMore).toBe(
            false
        );
    });

    it('keeps the list usable when a page fails', async () => {
        commands.appVrchatGroupMembersGet.mockResolvedValue(
            ok({ members: [memberRow('usr_1', 'Alice')] })
        );
        await loadMobileGroupMembers();
        commands.appVrchatGroupMembersGet.mockResolvedValue(
            apiError(500, 'boom')
        );
        useMobileGroupDetailStore.getState().setMembers({ hasMore: true });

        await loadMoreMobileGroupMembers();

        const members = useMobileGroupDetailStore.getState().members;
        expect(members.status).toBe('ready');
        expect(members.rows).toHaveLength(1);
        expect(members.error).toContain('boom');
        expect(members.loadingMore).toBe(false);
    });
});

describe('moderation lists', () => {
    beforeEach(async () => {
        await loadMobileGroupDetail('grp_1', null);
    });

    it('reads bans / invites / requests rows', async () => {
        commands.appVrchatGroupBansGet.mockResolvedValue(
            ok({ bans: [{ userId: 'usr_b', displayName: 'Banned' }] })
        );
        await loadMobileGroupModeration('bans');
        expect(useMobileGroupDetailStore.getState().bans.rows[0]).toMatchObject(
            { userId: 'usr_b', displayName: 'Banned' }
        );

        commands.appVrchatGroupInvitesGet.mockResolvedValue(
            ok({ invites: [{ userId: 'usr_i', displayName: 'Invited' }] })
        );
        await loadMobileGroupModeration('invites');
        expect(
            useMobileGroupDetailStore.getState().invites.rows[0]?.userId
        ).toBe('usr_i');

        commands.appVrchatGroupJoinRequestsGet.mockResolvedValue(
            ok({ requests: [{ userId: 'usr_r', displayName: 'Requester' }] })
        );
        await loadMobileGroupModeration('requests');
        expect(
            useMobileGroupDetailStore.getState().requests.rows[0]?.userId
        ).toBe('usr_r');
    });

    it('unbans only after the command succeeds', async () => {
        commands.appVrchatGroupBansGet.mockResolvedValue(
            ok({ bans: [{ userId: 'usr_b', displayName: 'Banned' }] })
        );
        await loadMobileGroupModeration('bans');

        commands.appVrchatGroupMemberUnban.mockResolvedValue(ok({}));
        await expect(unbanMobileGroupMember('usr_b')).resolves.toBe(true);
        expect(useMobileGroupDetailStore.getState().bans.rows).toEqual([]);
        expect(useMobileGroupDetailStore.getState().action.successKey).toBe(
            'groupdetail.unbanned'
        );
    });

    it('revokes a sent invite only after the command succeeds', async () => {
        commands.appVrchatGroupInvitesGet.mockResolvedValue(
            ok({ invites: [{ userId: 'usr_i', displayName: 'Invited' }] })
        );
        await loadMobileGroupModeration('invites');
        commands.appVrchatGroupInviteDelete.mockResolvedValue(
            apiError(403, 'not allowed')
        );

        await expect(revokeMobileGroupInvite('usr_i')).resolves.toBe(false);

        const state = useMobileGroupDetailStore.getState();
        expect(state.invites.rows).toHaveLength(1);
        expect(state.action.successKey).toBeNull();
        expect(state.action.error).toContain('not allowed');
    });
});

describe('member actions', () => {
    beforeEach(async () => {
        await loadMobileGroupDetail('grp_1', null);
        seedMembers();
    });

    it('removes the row only after a successful kick', async () => {
        commands.appVrchatGroupMemberKick.mockResolvedValue(ok({}));

        await expect(kickMobileGroupMember('usr_1')).resolves.toBe(true);

        expect(commands.appVrchatGroupMemberKick).toHaveBeenCalledWith({
            groupId: 'grp_1',
            userId: 'usr_1'
        });
        expect(useMobileGroupDetailStore.getState().members.rows).toEqual([]);
        expect(useMobileGroupDetailStore.getState().action.successKey).toBe(
            'groupdetail.kicked'
        );
    });

    it('does not claim success when the kick fails', async () => {
        commands.appVrchatGroupMemberKick.mockResolvedValue(
            apiError(403, 'group-members-remove required')
        );

        await expect(kickMobileGroupMember('usr_1')).resolves.toBe(false);

        const state = useMobileGroupDetailStore.getState();
        expect(state.members.rows).toHaveLength(1);
        expect(state.action.running).toBeNull();
        expect(state.action.successKey).toBeNull();
        expect(state.action.errorKey).toBe('kick');
        expect(state.action.error).toContain('group-members-remove required');
    });

    it('does not claim success when the ban fails', async () => {
        commands.appVrchatGroupMemberBan.mockRejectedValue(
            new Error('Tauri command failed: ban')
        );

        await expect(banMobileGroupMember('usr_1')).resolves.toBe(false);

        const state = useMobileGroupDetailStore.getState();
        expect(state.members.rows).toHaveLength(1);
        expect(state.action.error).toContain('Tauri command failed: ban');
    });

    it('writes the new role ids only after the role command succeeds', async () => {
        commands.appVrchatGroupMemberRoleAdd.mockResolvedValue(ok({}));
        await expect(
            setMobileGroupMemberRole('usr_1', 'grol_mod', true, ['grol_mod'])
        ).resolves.toBe(true);
        expect(
            useMobileGroupDetailStore.getState().members.rows[0]?.roleIds
        ).toEqual(['grol_mod']);

        commands.appVrchatGroupMemberRoleRemove.mockResolvedValue(
            apiError(400, 'cannot remove')
        );
        await expect(
            setMobileGroupMemberRole('usr_1', 'grol_mod', false, [])
        ).resolves.toBe(false);
        expect(
            useMobileGroupDetailStore.getState().members.rows[0]?.roleIds
        ).toEqual(['grol_mod']);
    });

    it('refuses to run two actions at once', async () => {
        let release: (value: unknown) => void = () => undefined;
        commands.appVrchatGroupMemberKick.mockReturnValue(
            new Promise((resolve) => {
                release = resolve;
            })
        );

        const first = kickMobileGroupMember('usr_1');
        const second = await banMobileGroupMember('usr_1');

        expect(second).toBe(false);
        expect(commands.appVrchatGroupMemberBan).not.toHaveBeenCalled();
        release(ok({}));
        await first;
    });
});

describe('group actions', () => {
    beforeEach(async () => {
        await loadMobileGroupDetail('grp_1', 'usr_focused');
    });

    it('reports a join request when the backend answers with requested', async () => {
        commands.appVrchatGroupJoin.mockResolvedValue(
            ok({ membershipStatus: 'requested' })
        );
        commands.appVrchatGroupGet.mockResolvedValue(
            ok({ ...GROUP_JSON, membershipStatus: 'requested' })
        );

        await expect(joinMobileGroup()).resolves.toBe(true);

        expect(commands.appVrchatGroupJoin).toHaveBeenCalledWith({
            groupId: 'grp_1',
            actingUserId: 'usr_focused'
        });
        expect(useMobileGroupDetailStore.getState().action.successKey).toBe(
            'groupdetail.join_requested'
        );
    });

    it('declines a received invite as the focused account', async () => {
        commands.appVrchatGroupInviteDecline.mockResolvedValue(ok({}));

        await expect(declineMobileGroupInvite('usr_focused')).resolves.toBe(
            true
        );

        expect(commands.appVrchatGroupInviteDecline).toHaveBeenCalledWith({
            groupId: 'grp_1',
            userId: 'usr_focused',
            actingUserId: 'usr_focused'
        });
    });
});

describe('roles / announcement', () => {
    beforeEach(async () => {
        await loadMobileGroupDetail('grp_1', null);
    });

    it('loads roles and the permission catalog', async () => {
        commands.appVrchatGroupRolesGet.mockResolvedValue(
            ok([
                { id: 'grol_b', name: 'B', order: 2 },
                {
                    id: 'grol_a',
                    name: 'A',
                    order: 1,
                    permissions: ['group-bans-manage']
                }
            ])
        );
        commands.appVrchatGroupPermissionsGet.mockResolvedValue(
            ok([{ name: 'group-bans-manage', displayName: 'Manage bans' }])
        );

        await loadMobileGroupRoles();

        const roles = useMobileGroupDetailStore.getState().roles;
        expect(roles.status).toBe('ready');
        expect(roles.roles.map((role) => role.id)).toEqual([
            'grol_a',
            'grol_b'
        ]);
        expect(roles.permissionCatalog[0]).toMatchObject({
            name: 'group-bans-manage',
            displayName: 'Manage bans'
        });
    });

    it('uses the announcement from the profile without reading posts', async () => {
        commands.appVrchatGroupGet.mockResolvedValue(
            ok({
                ...GROUP_JSON,
                announcement: { id: 'post_1', title: 'Hello', text: 'World' }
            })
        );
        await loadMobileGroupDetail('grp_1', null);

        await loadMobileGroupAnnouncement();

        expect(commands.appVrchatGroupPostsGet).not.toHaveBeenCalled();
        expect(
            useMobileGroupDetailStore.getState().announcement.announcement
                ?.title
        ).toBe('Hello');
    });

    it('falls back to the latest post as the announcement', async () => {
        commands.appVrchatGroupPostsGet.mockResolvedValue(
            ok({ posts: [{ id: 'post_2', title: 'Latest', text: 'Body' }] })
        );

        await loadMobileGroupAnnouncement();

        expect(commands.appVrchatGroupPostsGet).toHaveBeenCalledWith({
            groupId: 'grp_1',
            n: 1,
            offset: 0
        });
        expect(
            useMobileGroupDetailStore.getState().announcement.announcement?.id
        ).toBe('post_2');
    });

    it('edits the announcement through the post command', async () => {
        commands.appVrchatGroupPostsGet.mockResolvedValue(
            ok({
                posts: [
                    {
                        id: 'post_2',
                        title: 'Latest',
                        text: 'Body',
                        visibility: 'public',
                        roleIds: [],
                        sendNotification: true,
                        imageId: null
                    }
                ]
            })
        );
        commands.appVrchatGroupPostEdit.mockResolvedValue(ok({}));
        await loadMobileGroupAnnouncement();

        await expect(
            saveMobileGroupAnnouncement({
                postId: 'post_2',
                title: 'New title',
                text: 'New body',
                visibility: 'public',
                roleIds: [],
                sendNotification: true,
                imageId: null
            })
        ).resolves.toBe(true);

        expect(commands.appVrchatGroupPostEdit).toHaveBeenCalledWith({
            groupId: 'grp_1',
            postId: 'post_2',
            params: {
                title: 'New title',
                text: 'New body',
                sendNotification: true,
                visibility: 'public',
                roleIds: [],
                imageId: null
            }
        });
    });
});

describe('transfer', () => {
    beforeEach(async () => {
        await loadMobileGroupDetail('grp_1', 'usr_focused');
    });

    it('searches candidates without the owner', async () => {
        commands.appVrchatGroupMembersSearch.mockResolvedValue(
            ok({
                results: [
                    memberRow('usr_owner', 'Owner'),
                    memberRow('usr_target', 'Target')
                ]
            })
        );

        await searchMobileGroupTransferCandidates('tar');

        expect(commands.appVrchatGroupMembersSearch).toHaveBeenCalledWith({
            groupId: 'grp_1',
            n: 100,
            offset: 0,
            query: 'tar',
            actingUserId: 'usr_focused'
        });
        const transfer = useMobileGroupDetailStore.getState().transfer;
        expect(transfer.searchStatus).toBe('ready');
        expect(transfer.candidates.map((row) => row.userId)).toEqual([
            'usr_target'
        ]);
    });

    it('checks the requirements with the focused account as trailing param', async () => {
        commands.appVrchatGroupTransferCheck.mockResolvedValue(
            ok({ requirements: { groupNotMonetized: true, hasVRCPlus: false } })
        );

        await checkMobileGroupTransfer('usr_target', 'Target');

        expect(commands.appVrchatGroupTransferCheck).toHaveBeenCalledWith(
            { groupId: 'grp_1', transferTargetId: 'usr_target' },
            'usr_focused'
        );
        const transfer = useMobileGroupDetailStore.getState().transfer;
        expect(transfer.checkStatus).toBe('ready');
        expect(transfer.requirements.map((row) => row.met)).toEqual([
            true,
            false
        ]);
    });

    it('passes null as the acting identity for the main session', async () => {
        await loadMobileGroupDetail('grp_1', null);
        commands.appVrchatGroupTransfer.mockResolvedValue(ok({}));

        await expect(requestMobileGroupTransfer('usr_target')).resolves.toBe(
            true
        );

        expect(commands.appVrchatGroupTransfer).toHaveBeenCalledWith(
            { groupId: 'grp_1', transferTargetId: 'usr_target' },
            null
        );
    });

    it('cancels a pending transfer', async () => {
        commands.appVrchatGroupTransferCancel.mockResolvedValue(ok({}));

        await expect(cancelMobileGroupTransfer()).resolves.toBe(true);

        expect(commands.appVrchatGroupTransferCancel).toHaveBeenCalledWith(
            { groupId: 'grp_1' },
            'usr_focused'
        );
        expect(useMobileGroupDetailStore.getState().action.successKey).toBe(
            'groupdetail.transfer_cancelled'
        );
    });
});
