import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatGroupMembersSearch: vi.fn(),
    appVrchatGroupTransferCheck: vi.fn(),
    appVrchatGroupTransfer: vi.fn(),
    appVrchatGroupTransferCancel: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    cancelGroupTransfer,
    checkGroupTransfer,
    requestGroupTransfer,
    searchGroupTransferCandidates
} from './groupTransferService';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function errorResponse(status: number, json: unknown) {
    return { status, data: JSON.stringify(json) };
}

describe('groupTransferService', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        for (const command of Object.values(commandMocks)) {
            command.mockResolvedValue(okResponse({}));
        }
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('searches members with n=100 / offset=0 on the main session', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatGroupMembersSearch.mockResolvedValue(
            okResponse({ results: [{ userId: 'usr_member' }] })
        );

        const rows = await searchGroupTransferCandidates({
            groupId: 'grp_a',
            query: '  member  '
        });

        expect(commandMocks.appVrchatGroupMembersSearch).toHaveBeenCalledWith({
            groupId: 'grp_a',
            n: 100,
            offset: 0,
            query: 'member'
        });
        expect(rows).toEqual([{ userId: 'usr_member' }]);
    });

    it('searches members as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatGroupMembersSearch.mockResolvedValue(
            okResponse({ results: [] })
        );

        await searchGroupTransferCandidates({
            groupId: 'grp_a',
            query: 'member'
        });

        expect(commandMocks.appVrchatGroupMembersSearch).toHaveBeenCalledWith({
            groupId: 'grp_a',
            n: 100,
            offset: 0,
            query: 'member',
            actingUserId: 'usr_other'
        });
    });

    it('checks transferability with the acting account as a trailing argument', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatGroupTransferCheck.mockResolvedValue(
            okResponse({ requirements: { hasVRCPlus: true } })
        );

        const json = await checkGroupTransfer({
            groupId: 'grp_a',
            transferTargetId: 'usr_member'
        });

        expect(commandMocks.appVrchatGroupTransferCheck).toHaveBeenCalledWith(
            { groupId: 'grp_a', transferTargetId: 'usr_member' },
            null
        );
        expect(json).toEqual({ requirements: { hasVRCPlus: true } });
    });

    it('passes the focused account to the transfer check', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await checkGroupTransfer({
            groupId: 'grp_a',
            transferTargetId: 'usr_member'
        });

        expect(commandMocks.appVrchatGroupTransferCheck).toHaveBeenCalledWith(
            { groupId: 'grp_a', transferTargetId: 'usr_member' },
            'usr_other'
        );
    });

    it('sends the transfer request with the acting account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatGroupTransfer.mockResolvedValue(
            okResponse({ success: { status_code: 200, message: 'ok' } })
        );

        await requestGroupTransfer({
            groupId: 'grp_a',
            transferTargetId: 'usr_member'
        });

        expect(commandMocks.appVrchatGroupTransfer).toHaveBeenCalledWith(
            { groupId: 'grp_a', transferTargetId: 'usr_member' },
            'usr_other'
        );
    });

    it('cancels a pending transfer with the acting account', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await cancelGroupTransfer({ groupId: 'grp_a' });

        expect(commandMocks.appVrchatGroupTransferCancel).toHaveBeenCalledWith(
            { groupId: 'grp_a' },
            null
        );
    });

    it('never sends writes while the aggregate view is locked', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(
            requestGroupTransfer({
                groupId: 'grp_a',
                transferTargetId: 'usr_member'
            })
        ).rejects.toThrow('accounts.aggregate.actions_locked');
        await expect(cancelGroupTransfer({ groupId: 'grp_a' })).rejects.toThrow(
            'accounts.aggregate.actions_locked'
        );
        await expect(
            checkGroupTransfer({
                groupId: 'grp_a',
                transferTargetId: 'usr_member'
            })
        ).rejects.toThrow('accounts.aggregate.actions_locked');

        expect(commandMocks.appVrchatGroupTransfer).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatGroupTransferCancel
        ).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatGroupTransferCheck).not.toHaveBeenCalled();
    });

    it('rejects empty ids before touching the commands', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await expect(
            requestGroupTransfer({ groupId: '  ', transferTargetId: 'usr_x' })
        ).rejects.toThrow('Group transfer requires a group id.');
        await expect(
            checkGroupTransfer({ groupId: 'grp_a', transferTargetId: ' ' })
        ).rejects.toThrow('Group transfer requires a transfer target id.');
        expect(commandMocks.appVrchatGroupTransfer).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatGroupTransferCheck).not.toHaveBeenCalled();
    });

    it('surfaces the backend error text', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatGroupTransfer.mockResolvedValue(
            errorResponse(403, {
                error: { message: 'You are not the owner of this group' }
            })
        );

        await expect(
            requestGroupTransfer({
                groupId: 'grp_a',
                transferTargetId: 'usr_member'
            })
        ).rejects.toThrow('You are not the owner of this group');
    });
});
