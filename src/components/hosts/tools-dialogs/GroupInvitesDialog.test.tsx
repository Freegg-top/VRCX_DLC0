// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatGroupMembershipListGet: vi.fn(),
    appVrchatGroupInviteDecline: vi.fn()
}));

const repositoryMocks = vi.hoisted(() => ({
    normalize: (row: Record<string, unknown>) => ({
        ...row,
        id: row.groupId
    }),
    joinGroup: vi.fn(),
    cancelGroupRequest: vi.fn(),
    blockGroup: vi.fn()
}));

const mocks = vi.hoisted(() => ({
    confirm: vi.fn(),
    openGroupDialog: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));
vi.mock('@/repositories/groupProfileRepository', () => ({
    default: repositoryMocks
}));
vi.mock('@/state/modalStore', () => ({
    useModalStore: (selector: (state: { confirm: unknown }) => unknown) =>
        selector({ confirm: mocks.confirm })
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));
vi.mock('@/services/dialogService', () => ({
    openGroupDialog: mocks.openGroupDialog
}));
vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string) => url
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { GroupInvitesDialog } from './GroupInvitesDialog';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const rowsByStatus: Record<string, unknown[]> = {
    invited: [
        {
            id: 'gmem_1',
            groupId: 'grp_invite',
            name: 'Invite Group',
            shortCode: 'INV',
            discriminator: '1234',
            memberCount: 42,
            iconUrl: 'https://img/icon.png'
        }
    ],
    requested: [
        {
            id: 'gmem_2',
            groupId: 'grp_request',
            name: 'Request Group',
            shortCode: 'REQ',
            discriminator: '4321',
            memberCount: 7
        }
    ]
};

describe('GroupInvitesDialog', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        commandMocks.appVrchatGroupMembershipListGet.mockImplementation(
            async ({ status }: { status: string }) =>
                okResponse(rowsByStatus[status])
        );
        commandMocks.appVrchatGroupInviteDecline.mockResolvedValue(
            okResponse({})
        );
        repositoryMocks.joinGroup.mockResolvedValue({});
        repositoryMocks.cancelGroupRequest.mockResolvedValue({});
        repositoryMocks.blockGroup.mockResolvedValue({});
        mocks.confirm.mockResolvedValue({ ok: true });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    async function renderDialog() {
        render(<GroupInvitesDialog open onOpenChange={() => {}} />);
        await screen.findByText('Invite Group');
    }

    it('loads the invited list for the session account without an acting field', async () => {
        await renderDialog();

        expect(
            commandMocks.appVrchatGroupMembershipListGet
        ).toHaveBeenCalledWith({
            userId: 'usr_self',
            status: 'invited'
        });
        expect(screen.getByText('INV.1234 · 42')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Invite Group' }));
        expect(mocks.openGroupDialog).toHaveBeenCalledWith({
            groupId: 'grp_invite',
            title: 'Invite Group'
        });
    });

    it('reloads the list when switching to the requested tab', async () => {
        await renderDialog();

        fireEvent.click(
            screen.getByRole('tab', {
                name: 'dialog.group_invites.requested'
            })
        );

        await screen.findByText('Request Group');
        expect(
            commandMocks.appVrchatGroupMembershipListGet
        ).toHaveBeenLastCalledWith({
            userId: 'usr_self',
            status: 'requested'
        });
        expect(screen.queryByText('Invite Group')).toBeNull();
    });

    it('reloads from the refresh button', async () => {
        await renderDialog();

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.refresh' })
        );

        await waitFor(() => {
            expect(
                commandMocks.appVrchatGroupMembershipListGet
            ).toHaveBeenCalledTimes(2);
        });
    });

    it('accepts an invite through the repository and drops the row', async () => {
        await renderDialog();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.my_groups.accept_invite'
            })
        );

        await waitFor(() => {
            expect(repositoryMocks.joinGroup).toHaveBeenCalledWith({
                groupId: 'grp_invite'
            });
        });
        await waitFor(() => {
            expect(screen.queryByText('Invite Group')).toBeNull();
        });
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'view.my_groups.invite_accepted'
        });
    });

    it('declines an invite with an explicit user id and drops the row', async () => {
        await renderDialog();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.my_groups.decline_invite'
            })
        );

        await waitFor(() => {
            expect(
                commandMocks.appVrchatGroupInviteDecline
            ).toHaveBeenCalledWith({
                groupId: 'grp_invite',
                userId: 'usr_self'
            });
        });
        await waitFor(() => {
            expect(screen.queryByText('Invite Group')).toBeNull();
        });
    });

    it('blocks an invite after the destructive confirm', async () => {
        await renderDialog();

        fireEvent.click(
            screen.getByRole('button', { name: 'view.my_groups.block' })
        );

        await waitFor(() => {
            expect(repositoryMocks.blockGroup).toHaveBeenCalledWith({
                groupId: 'grp_invite'
            });
        });
        expect(mocks.confirm).toHaveBeenCalledWith(
            expect.objectContaining({ destructive: true })
        );
    });

    it('keeps the row when the block confirm is dismissed', async () => {
        mocks.confirm.mockResolvedValue({ ok: false });
        await renderDialog();

        fireEvent.click(
            screen.getByRole('button', { name: 'view.my_groups.block' })
        );

        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalled();
        });
        expect(repositoryMocks.blockGroup).not.toHaveBeenCalled();
        expect(screen.getByText('Invite Group')).toBeTruthy();
    });

    it('cancels a join request from the requested tab', async () => {
        await renderDialog();

        fireEvent.click(
            screen.getByRole('tab', {
                name: 'dialog.group_invites.requested'
            })
        );
        await screen.findByText('Request Group');

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.my_groups.cancel_request'
            })
        );

        await waitFor(() => {
            expect(repositoryMocks.cancelGroupRequest).toHaveBeenCalledWith({
                groupId: 'grp_request'
            });
        });
        await waitFor(() => {
            expect(screen.queryByText('Request Group')).toBeNull();
        });
    });

    it('reads and acts as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        await renderDialog();

        expect(
            commandMocks.appVrchatGroupMembershipListGet
        ).toHaveBeenCalledWith({
            userId: 'usr_other',
            status: 'invited',
            actingUserId: 'usr_other'
        });

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.my_groups.decline_invite'
            })
        );

        await waitFor(() => {
            expect(
                commandMocks.appVrchatGroupInviteDecline
            ).toHaveBeenCalledWith({
                groupId: 'grp_invite',
                userId: 'usr_other',
                actingUserId: 'usr_other'
            });
        });
    });

    it('disables every action in aggregate mode', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await renderDialog();

        for (const label of [
            'view.my_groups.accept_invite',
            'view.my_groups.decline_invite',
            'view.my_groups.block'
        ]) {
            const button = screen.getByRole('button', { name: label });
            expect(button).toHaveProperty('disabled', true);
            fireEvent.click(button);
        }
        expect(repositoryMocks.joinGroup).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatGroupInviteDecline).not.toHaveBeenCalled();
        expect(repositoryMocks.blockGroup).not.toHaveBeenCalled();
    });

    it('shows the empty state for an empty list', async () => {
        commandMocks.appVrchatGroupMembershipListGet.mockResolvedValue(
            okResponse([])
        );

        render(<GroupInvitesDialog open onOpenChange={() => {}} />);

        expect(await screen.findByText('common.no_data')).toBeTruthy();
    });

    it('shows the error state and retries', async () => {
        commandMocks.appVrchatGroupMembershipListGet.mockResolvedValueOnce({
            status: 401,
            data: JSON.stringify({ error: { message: 'expired' } })
        });

        render(<GroupInvitesDialog open onOpenChange={() => {}} />);

        expect(
            await screen.findByText('dialog.group_invites.failed_to_load')
        ).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'common.action.retry' })
        );

        expect(await screen.findByText('Invite Group')).toBeTruthy();
    });
});
