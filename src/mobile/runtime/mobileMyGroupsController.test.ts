// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileMyGroupsStore } from '../state/mobileMyGroupsStore';
import {
    blockMobileGroup,
    cancelMobileGroupRequest,
    declineMobileGroupInvite,
    joinMobileGroup,
    leaveMobileGroup,
    loadMobileMyGroups,
    readMobileMyGroupsIdentity,
    resetMobileMyGroups,
    setMobileGroupMemberVisibility,
    unblockMobileGroup
} from './mobileMyGroupsController';

const mocks = vi.hoisted(() => ({
    hostAvailable: true,
    auth: {
        currentUserId: 'usr_self',
        currentUserEndpoint: 'https://api.vrchat.cloud/api/1',
        currentUserSnapshot: null as unknown
    },
    userGroupsGet: vi.fn(),
    membershipListGet: vi.fn(),
    groupJoin: vi.fn(),
    inviteDecline: vi.fn(),
    requestCancel: vi.fn(),
    groupBlock: vi.fn(),
    groupUnblock: vi.fn(),
    membershipBatch: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appVrchatGroupUserGroupsGet: (...args: unknown[]) =>
            mocks.userGroupsGet(...args),
        appVrchatGroupMembershipListGet: (...args: unknown[]) =>
            mocks.membershipListGet(...args),
        appVrchatGroupJoin: (...args: unknown[]) => mocks.groupJoin(...args),
        appVrchatGroupInviteDecline: (...args: unknown[]) =>
            mocks.inviteDecline(...args),
        appVrchatGroupRequestCancel: (...args: unknown[]) =>
            mocks.requestCancel(...args),
        appVrchatGroupBlock: (...args: unknown[]) => mocks.groupBlock(...args),
        appVrchatGroupUnblock: (...args: unknown[]) =>
            mocks.groupUnblock(...args),
        appGroupMembershipBatch: (...args: unknown[]) =>
            mocks.membershipBatch(...args)
    }
}));

vi.mock('./mobileHost', () => ({
    isMobileHostAvailable: () => mocks.hostAvailable,
    currentMobileUserId: () => mocks.auth.currentUserId,
    ensureMobileUserTables: () => Promise.resolve(),
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '')
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: {
        getState: () => ({ auth: mocks.auth })
    }
}));

const ENDPOINT = 'https://api.vrchat.cloud/api/1';

function ok(data: unknown) {
    return { status: 200, data: JSON.stringify(data) };
}

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function hydrate(
    accounts: MobileScopeAccount[],
    focusedUserId: string | null = null
) {
    const store = useMobileAccountScopeStore.getState();
    store.setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    store.setFocusedUserId(focusedUserId);
}

function singleAccount() {
    hydrate([scopeAccount('usr_self', true)]);
}

function focusedSecondaryAccount() {
    hydrate(
        [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
        'usr_other'
    );
}

function batchResult(state: 'applied' | 'failed', message = '') {
    return {
        ownerUserId: 'usr_self',
        endpoint: ENDPOINT,
        total: 1,
        succeeded: state === 'applied' ? 1 : 0,
        failed: state === 'failed' ? 1 : 0,
        items: [{ groupId: 'grp_a', state, message }],
        lastError: null
    };
}

beforeEach(() => {
    mocks.hostAvailable = true;
    mocks.auth.currentUserId = 'usr_self';
    mocks.auth.currentUserEndpoint = ENDPOINT;
    mocks.userGroupsGet.mockReset().mockResolvedValue(
        ok([
            {
                id: 'grp_a',
                name: 'Alpha',
                shortCode: 'ALP',
                discriminator: '1',
                memberCount: 12,
                ownerId: 'usr_self',
                privacy: 'default'
            }
        ])
    );
    mocks.membershipListGet
        .mockReset()
        .mockImplementation(async (input: { status: string }) => {
            if (input.status === 'invited') {
                return ok([{ id: 'grp_invite', name: 'Invited group' }]);
            }
            if (input.status === 'requested') {
                return ok([{ id: 'grp_request', name: 'Requested group' }]);
            }
            return ok([{ id: 'grp_blocked', name: 'Blocked group' }]);
        });
    mocks.groupJoin.mockReset().mockResolvedValue(ok({ id: 'grp_invite' }));
    mocks.inviteDecline.mockReset().mockResolvedValue(ok({}));
    mocks.requestCancel.mockReset().mockResolvedValue(ok({}));
    mocks.groupBlock.mockReset().mockResolvedValue(ok({}));
    mocks.groupUnblock.mockReset().mockResolvedValue(ok({}));
    mocks.membershipBatch.mockReset().mockResolvedValue(batchResult('applied'));
    resetMobileMyGroups();
    useMobileAccountScopeStore.getState().reset();
    singleAccount();
});

describe('readMobileMyGroupsIdentity', () => {
    it('uses the session account without an acting id for a single account', () => {
        expect(readMobileMyGroupsIdentity()).toEqual({
            ok: true,
            userId: 'usr_self',
            actingUserId: null,
            sessionUserId: 'usr_self',
            endpoint: ENDPOINT
        });
    });

    it('uses the focused account as the acting identity', () => {
        focusedSecondaryAccount();

        expect(readMobileMyGroupsIdentity()).toEqual({
            ok: true,
            userId: 'usr_other',
            actingUserId: 'usr_other',
            sessionUserId: 'usr_self',
            endpoint: ENDPOINT
        });
    });

    it('refuses to pick an account in aggregate mode', () => {
        hydrate([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        expect(readMobileMyGroupsIdentity()).toEqual({
            ok: false,
            reason: 'aggregate'
        });
    });
});

describe('loadMobileMyGroups', () => {
    it('loads the joined groups and the three membership lists', async () => {
        await loadMobileMyGroups();

        const state = useMobileMyGroupsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.error).toBeNull();
        expect(state.groups.map((row) => row.groupId)).toEqual(['grp_a']);
        expect(state.invited.map((row) => row.groupId)).toEqual(['grp_invite']);
        expect(state.requested.map((row) => row.groupId)).toEqual([
            'grp_request'
        ]);
        expect(state.blocked.map((row) => row.groupId)).toEqual([
            'grp_blocked'
        ]);
        expect(state.membershipError).toBeNull();

        const groupsInput = mocks.userGroupsGet.mock.calls[0][0];
        expect(groupsInput).toEqual({ userId: 'usr_self' });
        // 单账号 / 聚焦活跃账号：不传 actingUserId 字段（与桌面零回归口径一致）。
        expect('actingUserId' in groupsInput).toBe(false);
        expect(
            mocks.membershipListGet.mock.calls.map((call) => call[0])
        ).toEqual([
            { userId: 'usr_self', status: 'invited' },
            { userId: 'usr_self', status: 'requested' },
            { userId: 'usr_self', status: 'userblocked' }
        ]);
    });

    it('reads and acts as the focused account', async () => {
        focusedSecondaryAccount();

        await loadMobileMyGroups();

        expect(mocks.userGroupsGet).toHaveBeenCalledWith({
            userId: 'usr_other',
            actingUserId: 'usr_other'
        });
        expect(mocks.membershipListGet).toHaveBeenCalledWith({
            userId: 'usr_other',
            status: 'invited',
            actingUserId: 'usr_other'
        });
        expect(useMobileMyGroupsStore.getState().userId).toBe('usr_other');
        expect(useMobileMyGroupsStore.getState().actingUserId).toBe(
            'usr_other'
        );
    });

    it('sends no command in aggregate mode', async () => {
        hydrate([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileMyGroups();

        expect(mocks.userGroupsGet).not.toHaveBeenCalled();
        expect(mocks.membershipListGet).not.toHaveBeenCalled();
        expect(useMobileMyGroupsStore.getState().status).toBe('no-account');
    });

    it('falls back to the host-unavailable state without a host', async () => {
        mocks.hostAvailable = false;

        await loadMobileMyGroups();

        expect(mocks.userGroupsGet).not.toHaveBeenCalled();
        expect(useMobileMyGroupsStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('reports a failed group request and keeps the membership lists', async () => {
        mocks.userGroupsGet.mockRejectedValue(new Error('groups exploded'));

        await loadMobileMyGroups();

        const state = useMobileMyGroupsStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('groups exploded');
        expect(state.invited.map((row) => row.groupId)).toEqual(['grp_invite']);
        expect(state.membershipError).toBeNull();
    });

    it('reports a failed membership request without failing the page', async () => {
        mocks.membershipListGet.mockRejectedValue(new Error('lists exploded'));

        await loadMobileMyGroups();

        const state = useMobileMyGroupsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.groups.map((row) => row.groupId)).toEqual(['grp_a']);
        expect(state.membershipError).toBe('lists exploded');
        expect(state.invited).toEqual([]);
    });

    it('turns a non-2xx response into an error', async () => {
        mocks.userGroupsGet.mockResolvedValue({
            status: 401,
            data: '{"error":{"message":"credentials expired"}}'
        });

        await loadMobileMyGroups();

        const state = useMobileMyGroupsStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('credentials expired');
    });

    it('drops the previous account rows when the focus changes', async () => {
        await loadMobileMyGroups();
        expect(useMobileMyGroupsStore.getState().groups).toHaveLength(1);

        focusedSecondaryAccount();
        mocks.userGroupsGet.mockResolvedValue(
            ok([{ id: 'grp_other', name: 'Other account group' }])
        );
        await loadMobileMyGroups();

        const state = useMobileMyGroupsStore.getState();
        expect(state.userId).toBe('usr_other');
        expect(state.groups.map((row) => row.groupId)).toEqual(['grp_other']);
    });
});

describe('group actions', () => {
    it('accepts an invite as a join and reloads the joined groups', async () => {
        focusedSecondaryAccount();
        await loadMobileMyGroups();
        mocks.userGroupsGet.mockClear();
        // 加入之后后端不再把它列在「受邀」里。
        mocks.membershipListGet.mockImplementation(
            async (input: { status: string }) =>
                ok(
                    input.status === 'userblocked'
                        ? [{ id: 'grp_blocked', name: 'Blocked group' }]
                        : []
                )
        );

        await joinMobileGroup('grp_invite');

        expect(mocks.groupJoin).toHaveBeenCalledWith({
            groupId: 'grp_invite',
            actingUserId: 'usr_other'
        });
        const state = useMobileMyGroupsStore.getState();
        expect(state.invited).toEqual([]);
        expect(state.notice).toBe('joined');
        expect(state.actionError).toBeNull();
        // 新加入的群组要重新出现在「我加入的群组」里。
        expect(mocks.userGroupsGet).toHaveBeenCalledTimes(1);
    });

    it('declines an invite for the focused account', async () => {
        focusedSecondaryAccount();
        await loadMobileMyGroups();

        await declineMobileGroupInvite('grp_invite');

        expect(mocks.inviteDecline).toHaveBeenCalledWith({
            groupId: 'grp_invite',
            userId: 'usr_other',
            actingUserId: 'usr_other'
        });
        const state = useMobileMyGroupsStore.getState();
        expect(state.invited).toEqual([]);
        expect(state.notice).toBe('invite-declined');
    });

    it('withdraws a join request', async () => {
        await loadMobileMyGroups();

        await cancelMobileGroupRequest('grp_request');

        expect(mocks.requestCancel).toHaveBeenCalledWith({
            groupId: 'grp_request'
        });
        expect(useMobileMyGroupsStore.getState().requested).toEqual([]);
    });

    it('moves a blocked group into the blocked list', async () => {
        await loadMobileMyGroups();
        const invited = useMobileMyGroupsStore.getState().invited[0];

        await blockMobileGroup(invited);

        expect(mocks.groupBlock).toHaveBeenCalledWith({
            groupId: 'grp_invite'
        });
        const state = useMobileMyGroupsStore.getState();
        expect(state.invited).toEqual([]);
        expect(state.blocked[0]).toMatchObject({
            groupId: 'grp_invite',
            membershipKind: 'blocked'
        });
        expect(state.notice).toBe('blocked');
    });

    it('unblocks a group', async () => {
        focusedSecondaryAccount();
        await loadMobileMyGroups();

        await unblockMobileGroup('grp_blocked');

        expect(mocks.groupUnblock).toHaveBeenCalledWith({
            groupId: 'grp_blocked',
            userId: 'usr_other',
            actingUserId: 'usr_other'
        });
        expect(useMobileMyGroupsStore.getState().blocked).toEqual([]);
    });

    it('leaves a group through the membership batch', async () => {
        await loadMobileMyGroups();

        await leaveMobileGroup('grp_a');

        expect(mocks.membershipBatch).toHaveBeenCalledWith({
            action: { type: 'leave' },
            expectedOwnerUserId: 'usr_self',
            expectedEndpoint: ENDPOINT,
            groupIds: ['grp_a']
        });
        const state = useMobileMyGroupsStore.getState();
        expect(state.groups).toEqual([]);
        expect(state.notice).toBe('left');
    });

    it('keeps the row and reports the reason when the batch item failed', async () => {
        await loadMobileMyGroups();
        mocks.membershipBatch.mockResolvedValue(
            batchResult('failed', 'owner cannot leave')
        );

        await leaveMobileGroup('grp_a');

        const state = useMobileMyGroupsStore.getState();
        expect(state.groups.map((row) => row.groupId)).toEqual(['grp_a']);
        expect(state.actionError).toBe('owner cannot leave');
        expect(state.notice).toBeNull();
    });

    it('updates the member visibility through the membership batch', async () => {
        await loadMobileMyGroups();

        await setMobileGroupMemberVisibility('grp_a', 'hidden');

        expect(mocks.membershipBatch).toHaveBeenCalledWith({
            action: { type: 'setVisibility', visibility: 'hidden' },
            expectedOwnerUserId: 'usr_self',
            expectedEndpoint: ENDPOINT,
            groupIds: ['grp_a']
        });
        expect(
            useMobileMyGroupsStore.getState().groups[0].memberVisibility
        ).toBe('hidden');
    });

    it('runs one action at a time', async () => {
        await loadMobileMyGroups();
        let release = (): void => undefined;
        mocks.groupJoin.mockImplementation(
            () =>
                new Promise((resolve) => {
                    release = () => resolve(ok({}));
                })
        );

        const joining = joinMobileGroup('grp_invite');
        await declineMobileGroupInvite('grp_invite');

        expect(mocks.inviteDecline).not.toHaveBeenCalled();
        expect(useMobileMyGroupsStore.getState().busyGroupId).toBe(
            'grp_invite'
        );

        release();
        await joining;
        expect(useMobileMyGroupsStore.getState().busyGroupId).toBe('');
    });

    it('reports a failed command as a one-line action error', async () => {
        await loadMobileMyGroups();
        mocks.groupBlock.mockRejectedValue(new Error('block failed'));

        await blockMobileGroup(useMobileMyGroupsStore.getState().invited[0]);

        const state = useMobileMyGroupsStore.getState();
        expect(state.actionError).toBe('block failed');
        expect(state.notice).toBeNull();
        expect(state.busyGroupId).toBe('');
        expect(state.invited).toHaveLength(1);
    });

    it('sends no action in aggregate mode', async () => {
        await loadMobileMyGroups();
        hydrate([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await leaveMobileGroup('grp_a');

        expect(mocks.membershipBatch).not.toHaveBeenCalled();
    });
});
