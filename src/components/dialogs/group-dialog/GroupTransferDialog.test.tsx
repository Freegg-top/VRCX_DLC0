// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GroupProfileRecord } from '@/domain/entities/group';

const commandMocks = vi.hoisted(() => ({
    appVrchatGroupMembersSearch: vi.fn(),
    appVrchatGroupTransferCheck: vi.fn(),
    appVrchatGroupTransfer: vi.fn(),
    appVrchatGroupTransferCancel: vi.fn()
}));

const mocks = vi.hoisted(() => ({
    confirm: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

vi.mock('@/services/entityMediaService', () => ({
    userImage: () => '',
    convertFileUrlToImageUrl: (url: string) => url
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: { confirm: unknown }) => T): T =>
        selector({ confirm: mocks.confirm })
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { GroupTransferDialog } from './GroupTransferDialog';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const group = {
    id: 'grp_a',
    name: 'Group A',
    ownerId: 'usr_self'
} as GroupProfileRecord;

const members = [
    { userId: 'usr_self', user: { id: 'usr_self', displayName: 'Me' } },
    { userId: 'usr_member', user: { id: 'usr_member', displayName: 'Member' } }
];

const ALL_MET = {
    requirements: {
        groupNotMonetized: true,
        hasVRCPlus: true,
        hasVerifiedEmail: true,
        targetCanOwnMoreGroups: true,
        targetIsGroupMember: true
    }
};

function renderDialog(
    overrides: Partial<React.ComponentProps<typeof GroupTransferDialog>> = {}
) {
    const onOpenChange = vi.fn();
    const onTransferred = vi.fn();
    render(
        <GroupTransferDialog
            open
            group={group}
            onOpenChange={onOpenChange}
            onTransferred={onTransferred}
            {...overrides}
        />
    );
    return { onOpenChange, onTransferred };
}

async function searchForMember(user: ReturnType<typeof userEvent.setup>) {
    await user.type(
        screen.getByLabelText('dialog.group.transfer.search_placeholder'),
        'mem'
    );
    await waitFor(() => {
        expect(screen.getAllByTestId('transfer-member').length).toBeGreaterThan(
            0
        );
    });
}

describe('GroupTransferDialog', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatGroupMembersSearch.mockResolvedValue(
            okResponse({ results: members })
        );
        commandMocks.appVrchatGroupTransferCheck.mockResolvedValue(
            okResponse(ALL_MET)
        );
        commandMocks.appVrchatGroupTransfer.mockResolvedValue(
            okResponse({ success: { status_code: 200, message: 'ok' } })
        );
        commandMocks.appVrchatGroupTransferCancel.mockResolvedValue(
            okResponse({})
        );
        mocks.confirm.mockResolvedValue({ ok: true, reason: '' });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('hides the owner from the search results', async () => {
        const user = userEvent.setup();
        renderDialog();

        await searchForMember(user);

        expect(screen.getAllByTestId('transfer-member')).toHaveLength(1);
        expect(screen.getByText('Member')).toBeTruthy();
        expect(commandMocks.appVrchatGroupMembersSearch).toHaveBeenCalledWith({
            groupId: 'grp_a',
            n: 100,
            offset: 0,
            query: 'mem'
        });
    });

    it('shows every requirement and blocks the transfer when one is unmet', async () => {
        const user = userEvent.setup();
        commandMocks.appVrchatGroupTransferCheck.mockResolvedValue(
            okResponse({
                requirements: {
                    groupNotMonetized: true,
                    hasVRCPlus: false,
                    hasVerifiedEmail: true,
                    targetCanOwnMoreGroups: true,
                    targetIsGroupMember: true
                }
            })
        );
        renderDialog();

        await searchForMember(user);
        await user.click(screen.getAllByTestId('transfer-member')[0]);

        await waitFor(() => {
            expect(screen.getByTestId('transfer-requirements')).toBeTruthy();
        });
        const rows = screen.getAllByTestId('transfer-requirement');
        expect(rows).toHaveLength(5);
        expect(
            rows
                .filter((row) => row.getAttribute('data-met') === 'false')
                .map((row) => row.getAttribute('data-requirement'))
        ).toEqual(['hasVRCPlus']);
        // 不满足项要给出原因。
        expect(
            screen.getByText(
                'dialog.group.transfer.requirements.has_vrc_plus_reason'
            )
        ).toBeTruthy();
        expect(screen.getByTestId('transfer-submit')).toHaveProperty(
            'disabled',
            true
        );
        expect(commandMocks.appVrchatGroupTransfer).not.toHaveBeenCalled();
    });

    it('requires a second confirmation before sending the transfer', async () => {
        const user = userEvent.setup();
        const { onOpenChange, onTransferred } = renderDialog();

        await searchForMember(user);
        await user.click(screen.getAllByTestId('transfer-member')[0]);
        await waitFor(() => {
            expect(screen.getByTestId('transfer-submit')).toHaveProperty(
                'disabled',
                false
            );
        });

        // 二次确认被取消 → 不发命令。
        mocks.confirm.mockResolvedValueOnce({ ok: false, reason: 'cancel' });
        await user.click(screen.getByTestId('transfer-submit'));
        await waitFor(() => {
            expect(mocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(commandMocks.appVrchatGroupTransfer).not.toHaveBeenCalled();

        // 确认通过 → 发命令 + 成功提示 + 刷新 + 关闭。
        await user.click(screen.getByTestId('transfer-submit'));
        await waitFor(() => {
            expect(commandMocks.appVrchatGroupTransfer).toHaveBeenCalledWith(
                { groupId: 'grp_a', transferTargetId: 'usr_member' },
                null
            );
        });
        expect(mocks.confirm).toHaveBeenLastCalledWith(
            expect.objectContaining({
                title: 'dialog.group.transfer.confirm_title',
                destructive: true
            })
        );
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'message.group.transfer_requested'
        });
        expect(onTransferred).toHaveBeenCalledTimes(1);
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('runs the check and the transfer as the focused account', async () => {
        const user = userEvent.setup();
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');
        renderDialog();

        await searchForMember(user);
        await user.click(screen.getAllByTestId('transfer-member')[0]);
        await waitFor(() => {
            expect(
                commandMocks.appVrchatGroupTransferCheck
            ).toHaveBeenCalledWith(
                { groupId: 'grp_a', transferTargetId: 'usr_member' },
                'usr_other'
            );
        });
        await waitFor(() => {
            expect(screen.getByTestId('transfer-submit')).toHaveProperty(
                'disabled',
                false
            );
        });
        await user.click(screen.getByTestId('transfer-submit'));

        await waitFor(() => {
            expect(commandMocks.appVrchatGroupTransfer).toHaveBeenCalledWith(
                { groupId: 'grp_a', transferTargetId: 'usr_member' },
                'usr_other'
            );
        });
    });

    it('locks every write entry in the aggregate view', async () => {
        const user = userEvent.setup();
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        renderDialog();

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();
        expect(screen.getByTestId('transfer-submit')).toHaveProperty(
            'disabled',
            true
        );

        await searchForMember(user);
        const member = screen.getAllByTestId('transfer-member')[0];
        expect(member).toHaveProperty('disabled', true);
        await user.click(member);

        expect(commandMocks.appVrchatGroupTransferCheck).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatGroupTransfer).not.toHaveBeenCalled();
    });

    it('shows the backend error text when the check fails', async () => {
        const user = userEvent.setup();
        commandMocks.appVrchatGroupTransferCheck.mockResolvedValue({
            status: 403,
            data: JSON.stringify({
                error: { message: 'You are not the owner of this group' }
            })
        });
        renderDialog();

        await searchForMember(user);
        await user.click(screen.getAllByTestId('transfer-member')[0]);

        await waitFor(() => {
            expect(screen.getByRole('alert').textContent).toContain(
                'You are not the owner of this group'
            );
        });
        expect(screen.getByTestId('transfer-submit')).toHaveProperty(
            'disabled',
            true
        );
    });

    it('shows the backend error text when the transfer fails', async () => {
        const user = userEvent.setup();
        commandMocks.appVrchatGroupTransfer.mockResolvedValue({
            status: 400,
            data: JSON.stringify({
                error: { message: 'Transfer target is not eligible' }
            })
        });
        const { onTransferred } = renderDialog();

        await searchForMember(user);
        await user.click(screen.getAllByTestId('transfer-member')[0]);
        await waitFor(() => {
            expect(screen.getByTestId('transfer-submit')).toHaveProperty(
                'disabled',
                false
            );
        });
        await user.click(screen.getByTestId('transfer-submit'));

        await waitFor(() => {
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: 'Transfer target is not eligible'
            });
        });
        expect(onTransferred).not.toHaveBeenCalled();
    });
});
