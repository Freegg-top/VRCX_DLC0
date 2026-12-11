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
    appVrchatGroupMembershipListGet: vi.fn()
}));

const repositoryMocks = vi.hoisted(() => ({
    normalize: (row: Record<string, unknown>) => ({
        ...row,
        id: row.groupId
    }),
    unblockGroup: vi.fn()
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

import { BlockedGroupsDialog } from './BlockedGroupsDialog';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const blockedRows = [
    {
        id: 'gmem_1',
        groupId: 'grp_blocked',
        name: 'Blocked Group',
        shortCode: 'BLK',
        discriminator: '1234',
        memberCount: 42,
        iconUrl: 'https://img/icon.png'
    },
    {
        id: 'gmem_2',
        groupId: 'grp_other',
        name: 'Other Group',
        shortCode: 'OTH',
        discriminator: '4321',
        memberCount: 7
    }
];

describe('BlockedGroupsDialog', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        commandMocks.appVrchatGroupMembershipListGet.mockResolvedValue(
            okResponse(blockedRows)
        );
        repositoryMocks.unblockGroup.mockResolvedValue({});
        mocks.confirm.mockResolvedValue({ ok: true });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    async function renderDialog() {
        render(<BlockedGroupsDialog open onOpenChange={() => {}} />);
        await screen.findByText('Blocked Group');
    }

    function unblockButtons() {
        return screen.getAllByRole('button', {
            name: 'dialog.blocked_groups.unblock'
        });
    }

    it('loads the blocked list for the session account without an acting field', async () => {
        await renderDialog();

        expect(
            commandMocks.appVrchatGroupMembershipListGet
        ).toHaveBeenCalledWith({
            userId: 'usr_self',
            status: 'userblocked'
        });
        expect(screen.getByText('BLK.1234 · 42')).toBeTruthy();
        expect(screen.getByText('OTH.4321 · 7')).toBeTruthy();
        expect(unblockButtons()).toHaveLength(2);
    });

    it('opens the group dialog from the row name', async () => {
        await renderDialog();

        fireEvent.click(screen.getByRole('button', { name: 'Blocked Group' }));

        expect(mocks.openGroupDialog).toHaveBeenCalledWith({
            groupId: 'grp_blocked',
            title: 'Blocked Group'
        });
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

    it('unblocks a group after the confirm and drops the row', async () => {
        await renderDialog();

        fireEvent.click(unblockButtons()[0]);

        await waitFor(() => {
            expect(repositoryMocks.unblockGroup).toHaveBeenCalledWith({
                groupId: 'grp_blocked',
                userId: 'usr_self'
            });
        });
        await waitFor(() => {
            expect(screen.queryByText('Blocked Group')).toBeNull();
        });
        expect(screen.getByText('Other Group')).toBeTruthy();
        expect(mocks.confirm).toHaveBeenCalledWith({
            title: 'confirm.title',
            description: 'confirm.unblock_group'
        });
    });

    it('keeps the row when the confirm is dismissed', async () => {
        mocks.confirm.mockResolvedValue({ ok: false });
        await renderDialog();

        fireEvent.click(unblockButtons()[0]);

        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalled();
        });
        expect(repositoryMocks.unblockGroup).not.toHaveBeenCalled();
        expect(screen.getByText('Blocked Group')).toBeTruthy();
    });

    it('shows the backend message when unblocking fails', async () => {
        repositoryMocks.unblockGroup.mockRejectedValue(
            new Error('group unblock rejected by VRChat')
        );
        await renderDialog();

        fireEvent.click(unblockButtons()[0]);

        await waitFor(() => {
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: 'group unblock rejected by VRChat'
            });
        });
        expect(screen.getByText('Blocked Group')).toBeTruthy();
    });

    it('reads and acts as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        await renderDialog();

        expect(
            commandMocks.appVrchatGroupMembershipListGet
        ).toHaveBeenCalledWith({
            userId: 'usr_other',
            status: 'userblocked',
            actingUserId: 'usr_other'
        });

        fireEvent.click(unblockButtons()[0]);

        await waitFor(() => {
            expect(repositoryMocks.unblockGroup).toHaveBeenCalledWith({
                groupId: 'grp_blocked',
                userId: 'usr_other'
            });
        });
    });

    it('disables unblocking in aggregate mode', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await renderDialog();

        for (const button of unblockButtons()) {
            expect(button).toHaveProperty('disabled', true);
            fireEvent.click(button);
        }
        expect(repositoryMocks.unblockGroup).not.toHaveBeenCalled();
    });

    it('shows the empty state for an empty list', async () => {
        commandMocks.appVrchatGroupMembershipListGet.mockResolvedValue(
            okResponse([])
        );

        render(<BlockedGroupsDialog open onOpenChange={() => {}} />);

        expect(await screen.findByText('common.no_data')).toBeTruthy();
    });

    it('shows the error state and retries', async () => {
        commandMocks.appVrchatGroupMembershipListGet.mockResolvedValueOnce({
            status: 401,
            data: JSON.stringify({ error: { message: 'expired' } })
        });

        render(<BlockedGroupsDialog open onOpenChange={() => {}} />);

        expect(
            await screen.findByText('common.error.failed_to_load_data')
        ).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'common.action.retry' })
        );

        expect(await screen.findByText('Blocked Group')).toBeTruthy();
    });
});
