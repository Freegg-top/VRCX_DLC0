// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileMyGroupsStore } from '../state/mobileMyGroupsStore';
import { MyGroupsPage } from './MyGroupsPage';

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

vi.mock('../runtime/mobileHost', () => ({
    isMobileHostAvailable: () => mocks.hostAvailable,
    currentMobileUserId: () => mocks.auth.currentUserId,
    ensureMobileUserTables: () => Promise.resolve(),
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '')
}));

vi.mock('@/state/runtimeStore', () => {
    const state = { auth: mocks.auth };
    const useRuntimeStore = (selector: (value: unknown) => unknown) =>
        selector(state);
    return {
        useRuntimeStore: Object.assign(useRuntimeStore, {
            getState: () => state
        })
    };
});

// 锁定态属于共享组件（外壳在用），页面测试里换成标记，避免把桌面服务链拉进来。
vi.mock('../components/accounts/MobileAccountBoundLockedState', () => ({
    MobileAccountBoundLockedState: ({ reason }: { reason: string }) => (
        <div data-testid="account-bound-locked">{reason}</div>
    )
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

function GroupDetailProbe() {
    const { groupId } = useParams();
    return <div data-testid="group-detail">{groupId}</div>;
}

function renderPage() {
    return render(
        <MemoryRouter initialEntries={['/groups']}>
            <Routes>
                <Route path="/groups" element={<MyGroupsPage />} />
                <Route path="/groups/:groupId" element={<GroupDetailProbe />} />
            </Routes>
        </MemoryRouter>
    );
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
            },
            {
                id: 'grp_b',
                name: 'Beta',
                shortCode: 'BET',
                discriminator: '2',
                memberCount: 3,
                ownerId: 'usr_other',
                privacy: 'private'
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
                return ok([]);
            }
            return ok([]);
        });
    mocks.groupJoin.mockReset().mockResolvedValue(ok({ id: 'grp_invite' }));
    mocks.inviteDecline.mockReset().mockResolvedValue(ok({}));
    mocks.requestCancel.mockReset().mockResolvedValue(ok({}));
    mocks.groupBlock.mockReset().mockResolvedValue(ok({}));
    mocks.groupUnblock.mockReset().mockResolvedValue(ok({}));
    mocks.membershipBatch
        .mockReset()
        .mockImplementation(async (input: { groupIds: string[] }) => ({
            ownerUserId: 'usr_self',
            endpoint: ENDPOINT,
            total: input.groupIds.length,
            succeeded: input.groupIds.length,
            failed: 0,
            items: input.groupIds.map((groupId) => ({
                groupId,
                state: 'applied',
                message: ''
            })),
            lastError: null
        }));
    useMobileMyGroupsStore.getState().reset();
    useMobileAccountScopeStore.getState().reset();
    hydrate([scopeAccount('usr_self', true)]);
});

afterEach(() => {
    cleanup();
});

describe('MyGroupsPage', () => {
    it('renders the joined groups and opens the detail page on tap', async () => {
        renderPage();

        expect(await screen.findByText('Alpha')).toBeTruthy();
        expect(screen.getByText('Beta')).toBeTruthy();
        // 分区照桌面：邀请与申请 → 我创建的 → 我加入的。
        expect(screen.getByText('groups.section_pending')).toBeTruthy();
        expect(screen.getByText('groups.section_own')).toBeTruthy();
        expect(screen.getByText('groups.section_joined')).toBeTruthy();
        expect(screen.getByText('groups.group_count')).toBeTruthy();

        const rowButton = screen.getByText('Alpha').closest('button');
        expect(rowButton).not.toBeNull();
        fireEvent.click(rowButton as HTMLButtonElement);

        expect((await screen.findByTestId('group-detail')).textContent).toBe(
            'grp_a'
        );
    });

    it('shows the empty state when the account has no groups', async () => {
        mocks.userGroupsGet.mockResolvedValue(ok([]));
        mocks.membershipListGet.mockResolvedValue(ok([]));

        renderPage();

        expect(await screen.findByText('groups.empty_title')).toBeTruthy();
        expect(screen.getByText('groups.empty_description')).toBeTruthy();
    });

    it('shows a localized failure with the raw detail behind a toggle', async () => {
        mocks.userGroupsGet.mockRejectedValue(new Error('raw backend detail'));
        mocks.membershipListGet.mockResolvedValue(ok([]));

        renderPage();

        expect(await screen.findByText('groups.load_failed')).toBeTruthy();
        expect(screen.queryByText('raw backend detail')).toBeNull();

        fireEvent.click(screen.getByText('settings.error_detail_show'));

        expect(screen.getByText('raw backend detail')).toBeTruthy();
        expect(screen.getByText('common.retry')).toBeTruthy();
    });

    it('keeps the loaded rows and shows a banner when a refresh fails', async () => {
        renderPage();
        expect(await screen.findByText('Alpha')).toBeTruthy();

        mocks.userGroupsGet.mockRejectedValue(new Error('refresh failed'));
        fireEvent.click(screen.getByLabelText('groups.refresh'));

        expect(await screen.findByText('groups.load_failed')).toBeTruthy();
        expect(screen.getByText('Alpha')).toBeTruthy();
        expect(screen.getByText('Beta')).toBeTruthy();
    });

    it('reads the groups of the focused account', async () => {
        hydrate(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.userGroupsGet.mockResolvedValue(
            ok([{ id: 'grp_other', name: 'Other account group' }])
        );

        renderPage();

        expect(await screen.findByText('Other account group')).toBeTruthy();
        expect(mocks.userGroupsGet).toHaveBeenCalledWith({
            userId: 'usr_other',
            actingUserId: 'usr_other'
        });
    });

    it('falls back to the host-unavailable state without a host', async () => {
        mocks.hostAvailable = false;

        renderPage();

        expect(await screen.findByText('groups.host_unavailable')).toBeTruthy();
        expect(mocks.userGroupsGet).not.toHaveBeenCalled();
    });

    it('filters the joined groups by the search', async () => {
        mocks.membershipListGet.mockResolvedValue(ok([]));
        renderPage();
        expect(await screen.findByText('Alpha')).toBeTruthy();

        fireEvent.change(screen.getByLabelText('groups.search_placeholder'), {
            target: { value: 'beta' }
        });

        expect(screen.getByText('Beta')).toBeTruthy();
        expect(screen.queryByText('Alpha')).toBeNull();

        fireEvent.change(screen.getByLabelText('groups.search_placeholder'), {
            target: { value: 'nothing here' }
        });

        expect(screen.getByText('groups.empty_search')).toBeTruthy();
    });

    it('keeps invitations visible while searching, like the desktop page', async () => {
        renderPage();
        expect(await screen.findByText('Invited group')).toBeTruthy();

        fireEvent.change(screen.getByLabelText('groups.search_placeholder'), {
            target: { value: 'nothing here' }
        });

        expect(screen.queryByText('Alpha')).toBeNull();
        expect(screen.queryByText('Beta')).toBeNull();
        expect(screen.getByText('Invited group')).toBeTruthy();
    });

    it('does not offer leaving for a group I own', async () => {
        renderPage();
        expect(await screen.findByText('Alpha')).toBeTruthy();

        // 第一行是「我创建的群组」里的 Alpha（所有者）。
        fireEvent.click(screen.getAllByLabelText('groups.row_actions')[0]);

        const dialog = screen.getByRole('dialog');
        expect(within(dialog).queryByText('groups.leave')).toBeNull();
        expect(
            within(dialog).getByText('groups.visibility_hidden')
        ).toBeTruthy();
    });

    it('leaves a group after the confirmation sheet', async () => {
        renderPage();
        expect(await screen.findByText('Beta')).toBeTruthy();

        // 第二行是「我加入的群组」里的 Beta（不是所有者）。
        fireEvent.click(screen.getAllByLabelText('groups.row_actions')[1]);
        fireEvent.click(screen.getByText('groups.leave'));

        const dialog = screen.getByRole('dialog');
        expect(
            within(dialog).getByText('groups.confirm_leave_title')
        ).toBeTruthy();
        fireEvent.click(within(dialog).getByText('groups.leave'));

        await waitFor(() => {
            expect(mocks.membershipBatch).toHaveBeenCalledWith({
                action: { type: 'leave' },
                expectedOwnerUserId: 'usr_self',
                expectedEndpoint: ENDPOINT,
                groupIds: ['grp_b']
            });
        });
        await waitFor(() => {
            expect(screen.queryByText('Beta')).toBeNull();
        });
        expect(screen.getByText('Alpha')).toBeTruthy();
    });

    it('accepts an invite from the pending section', async () => {
        renderPage();
        expect(await screen.findByText('Invited group')).toBeTruthy();

        fireEvent.click(screen.getByText('groups.accept_invite'));

        await waitFor(() => {
            expect(mocks.groupJoin).toHaveBeenCalledWith({
                groupId: 'grp_invite'
            });
        });
    });

    it('blocks an invited group after the confirmation sheet', async () => {
        renderPage();
        expect(await screen.findByText('Invited group')).toBeTruthy();

        fireEvent.click(screen.getByText('groups.block'));

        const dialog = screen.getByRole('dialog');
        expect(
            within(dialog).getByText('groups.confirm_block_title')
        ).toBeTruthy();
        fireEvent.click(within(dialog).getByText('groups.block'));

        await waitFor(() => {
            expect(mocks.groupBlock).toHaveBeenCalledWith({
                groupId: 'grp_invite'
            });
        });
    });

    it('renders the locked state and sends nothing in aggregate mode', async () => {
        hydrate([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        renderPage();

        expect(screen.getByTestId('account-bound-locked').textContent).toBe(
            'aggregate'
        );
        expect(mocks.userGroupsGet).not.toHaveBeenCalled();
    });
});
