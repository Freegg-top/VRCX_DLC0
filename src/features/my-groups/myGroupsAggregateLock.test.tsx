// @vitest-environment jsdom

import {
    act,
    cleanup,
    render,
    renderHook,
    screen
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appGroupMembershipBatch: vi.fn(),
    appVrchatGroupOrderGet: vi.fn(),
    appVrchatGroupOrderSet: vi.fn(),
    appVrchatGroupMembershipListGet: vi.fn(),
    appVrchatGroupInviteDecline: vi.fn()
}));

const repositoryMocks = vi.hoisted(() => ({
    normalize: (row: Record<string, unknown>) => ({
        ...row,
        id: row.groupId
    }),
    getUserGroups: vi.fn(),
    joinGroup: vi.fn(),
    cancelGroupRequest: vi.fn(),
    blockGroup: vi.fn(),
    unblockGroup: vi.fn()
}));

const storeMocks = vi.hoisted(() => ({
    confirm: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        },
        gameState: { isGameRunning: false },
        hostCapabilities: { registryPrefs: { available: true } },
        runtimeEvents: { groupMembershipBatchProgress: null }
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: repositoryMocks
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: (
        selector: (state: { confirm: unknown; prompt: unknown }) => unknown
    ) => selector({ confirm: storeMocks.confirm, prompt: vi.fn() })
}));

vi.mock('@/state/runtimeStore', () => {
    const useRuntimeStore = <T,>(
        selector: (state: typeof storeMocks.runtimeState) => T
    ) => selector(storeMocks.runtimeState);
    (useRuntimeStore as unknown as { getState: unknown }).getState = () =>
        storeMocks.runtimeState;
    return { useRuntimeStore };
});

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

vi.mock('@/components/layout/ToolPageHeader', () => ({
    ToolPageHeader: () => null
}));

vi.mock('./components/MyGroupCard', () => ({
    MyGroupCard: () => <div data-testid="my-group-card" />
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { MyGroupMembershipCard } from './components/MyGroupMembershipCard';
import { MyGroupsSelectionBar } from './components/MyGroupsSelectionBar';
import { MyGroupsPage } from './MyGroupsPage';
import { useMyGroupMembershipLists } from './useMyGroupMembershipLists';
import type { MyGroupMembershipRow } from './useMyGroupMembershipLists';
import { useMyGroupsBatchController } from './useMyGroupsBatchController';
import { useMyGroupsPageState } from './useMyGroupsPageState';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const invitedRow = {
    id: 'gmem_1',
    groupId: 'grp_invite',
    name: 'Invite',
    membershipKind: 'invited'
} as unknown as MyGroupMembershipRow;

describe('my groups aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        commandMocks.appGroupMembershipBatch.mockResolvedValue({
            ownerUserId: 'usr_self',
            endpoint: 'https://api.vrchat.cloud/api/1',
            total: 1,
            succeeded: 1,
            items: [{ groupId: 'grp_a', state: 'applied', message: '' }]
        });
        commandMocks.appVrchatGroupOrderGet.mockResolvedValue([
            'grp_a',
            'grp_b'
        ]);
        commandMocks.appVrchatGroupOrderSet.mockResolvedValue(true);
        commandMocks.appVrchatGroupMembershipListGet.mockResolvedValue(
            okResponse([])
        );
        commandMocks.appVrchatGroupInviteDecline.mockResolvedValue(
            okResponse({})
        );
        repositoryMocks.getUserGroups.mockResolvedValue([
            { id: 'grp_a', groupId: 'grp_a', name: 'A', ownerId: 'usr_other' },
            { id: 'grp_b', groupId: 'grp_b', name: 'B', ownerId: 'usr_other' }
        ]);
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('blocks batch membership writes in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { result } = renderHook(() =>
            useMyGroupsBatchController({ onCompleted: vi.fn() })
        );

        await act(async () => {
            await result.current.setVisibility(
                [{ groupId: 'grp_a', name: 'A' }],
                'hidden'
            );
        });

        expect(commandMocks.appGroupMembershipBatch).not.toHaveBeenCalled();
    });

    it('runs batch membership writes as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        const { result } = renderHook(() =>
            useMyGroupsBatchController({ onCompleted: vi.fn() })
        );

        await act(async () => {
            await result.current.setVisibility(
                [{ groupId: 'grp_a', name: 'A' }],
                'hidden'
            );
        });

        expect(commandMocks.appGroupMembershipBatch).toHaveBeenCalledWith(
            expect.objectContaining({
                groupIds: ['grp_a'],
                actingUserId: 'usr_other'
            })
        );
    });

    it('leaves single-account batch writes unchanged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        const { result } = renderHook(() =>
            useMyGroupsBatchController({ onCompleted: vi.fn() })
        );

        await act(async () => {
            await result.current.setVisibility(
                [{ groupId: 'grp_a', name: 'A' }],
                'hidden'
            );
        });

        expect(commandMocks.appGroupMembershipBatch).toHaveBeenCalledWith({
            action: { type: 'setVisibility', visibility: 'hidden' },
            expectedEndpoint: 'https://api.vrchat.cloud/api/1',
            expectedOwnerUserId: 'usr_self',
            groupIds: ['grp_a']
        });
    });

    it('blocks group reordering in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { result } = renderHook(() => useMyGroupsPageState());
        await act(async () => {
            await Promise.resolve();
        });
        await act(async () => {
            await result.current.enterReorderMode();
        });
        act(() => {
            result.current.moveGroup('grp_a', 'grp_b');
        });
        await act(async () => {
            await result.current.saveReorder();
        });

        expect(result.current.reorderMode).toBe(false);
        expect(commandMocks.appVrchatGroupOrderSet).not.toHaveBeenCalled();
    });

    it('blocks declining an invite in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { result } = renderHook(() =>
            useMyGroupMembershipLists('usr_self')
        );

        await act(async () => {
            await result.current.declineInvite(invitedRow);
        });

        expect(commandMocks.appVrchatGroupInviteDecline).not.toHaveBeenCalled();
    });

    it('declines an invite as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        const { result } = renderHook(() =>
            useMyGroupMembershipLists('usr_self')
        );

        await act(async () => {
            await result.current.declineInvite(invitedRow);
        });

        expect(commandMocks.appVrchatGroupInviteDecline).toHaveBeenCalledWith({
            groupId: 'grp_invite',
            userId: 'usr_self',
            actingUserId: 'usr_other'
        });
    });

    it('disables membership and batch buttons in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(
            <MyGroupMembershipCard
                group={invitedRow}
                disabled={false}
                actions={[
                    {
                        label: 'view.my_groups.accept_invite',
                        onClick: vi.fn()
                    }
                ]}
            />
        );
        expect(
            screen.getByRole('button', {
                name: 'view.my_groups.accept_invite'
            })
        ).toHaveProperty('disabled', true);

        cleanup();
        render(
            <MyGroupsSelectionBar
                selectedCount={1}
                leavableCount={1}
                allSelected={false}
                busy={false}
                progress={null}
                onSelectAll={vi.fn()}
                onClearSelection={vi.fn()}
                onSetVisibility={vi.fn()}
                onLeave={vi.fn()}
            />
        );
        expect(
            screen.getByRole('button', { name: 'view.my_groups.leave' })
        ).toHaveProperty('disabled', true);
    });

    it('gates the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<MyGroupsPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(screen.queryByTestId('my-group-card')).toBeNull();
        expect(repositoryMocks.getUserGroups).not.toHaveBeenCalled();
    });

    it('renders the page body once an account is focused', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<MyGroupsPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        await act(async () => {
            await Promise.resolve();
        });
        expect(repositoryMocks.getUserGroups).toHaveBeenCalled();
    });
});
