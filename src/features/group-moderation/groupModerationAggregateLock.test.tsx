// @vitest-environment jsdom

import {
    act,
    cleanup,
    render,
    renderHook,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatGroupGet: vi.fn(),
    appVrchatGroupMemberKick: vi.fn(),
    appVrchatGroupMemberBan: vi.fn(),
    appVrchatGroupMemberUnban: vi.fn(),
    appVrchatGroupMemberRoleAdd: vi.fn(),
    appVrchatGroupMemberRoleRemove: vi.fn(),
    appVrchatGroupInviteDelete: vi.fn(),
    appVrchatGroupInviteSend: vi.fn(),
    appVrchatGroupJoinRequestRespond: vi.fn(),
    appVrchatGroupBlock: vi.fn(),
    appVrchatGroupUnblock: vi.fn(),
    appVrchatGroupJoin: vi.fn(),
    appVrchatGroupLeave: vi.fn(),
    appVrchatGroupRequestCancel: vi.fn(),
    appVrchatGroupPostCreate: vi.fn(),
    appVrchatGroupPostEdit: vi.fn(),
    appVrchatGroupPostDelete: vi.fn(),
    appGroupBanImportStart: vi.fn(),
    appGroupModerationBatch: vi.fn()
}));

const storeMocks = vi.hoisted(() => ({
    confirm: vi.fn(),
    moderatableGroups: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        },
        runtimeEvents: { groupModerationBatchProgress: null }
    }
}));

class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

vi.mock(
    '@/components/hosts/tools-dialogs/group-moderation/useGroupJoinRequestCounts',
    () => ({
        useGroupJoinRequestCounts: () => ({
            counts: {},
            refreshing: false,
            refresh: vi.fn()
        })
    })
);
vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: (selector: (state: { confirm: unknown }) => unknown) =>
        selector({ confirm: storeMocks.confirm })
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

vi.mock('react-router', () => ({
    useNavigate: () => vi.fn(),
    useParams: () => ({ groupId: 'grp_a' })
}));

vi.mock('@/components/layout/ToolPageHeader', () => ({
    ToolPageHeader: () => null
}));

vi.mock(
    '@/components/hosts/tools-dialogs/group-moderation/useModeratableGroups',
    () => ({
        useModeratableGroups: (...args: unknown[]) =>
            storeMocks.moderatableGroups(...args)
    })
);

vi.mock('@/components/dialogs/group-dialog/GroupModerationWorkspace', () => ({
    GroupModerationWorkspace: () => (
        <div data-testid="group-moderation-workspace" />
    )
}));

import { GroupModerationBulkPanel } from '@/components/dialogs/group-dialog/GroupModerationBulkPanel';
import { useGroupModerationBatchController } from '@/components/dialogs/group-dialog/useGroupModerationBatchController';
import groupProfileRepository from '@/repositories/groupProfileRepository';
import { startGroupBanImport } from '@/services/groupBanImportService';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { GroupModerationPage } from './GroupModerationPage';

const LOCKED_MESSAGE = 'accounts.aggregate.actions_locked';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const group = {
    id: 'grp_a',
    name: 'Group A',
    roles: [{ id: 'grol_1', name: 'Mod' }],
    permissions: [
        'group-members-manage',
        'group-members-remove',
        'group-bans-manage',
        'group-roles-assign'
    ]
} as never;

const memberRow = { userId: 'usr_member', user: { id: 'usr_member' } };

describe('group moderation aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        for (const command of Object.values(commandMocks)) {
            command.mockResolvedValue(okResponse({}));
        }
        commandMocks.appGroupModerationBatch.mockResolvedValue({
            ownerUserId: 'usr_self',
            endpoint: 'https://api.vrchat.cloud/api/1',
            total: 1,
            succeeded: 1,
            items: []
        });
        storeMocks.confirm.mockResolvedValue({ ok: true });
        storeMocks.moderatableGroups.mockReturnValue({
            status: 'ready',
            error: '',
            groups: [],
            permissionsDegraded: false,
            reload: vi.fn()
        });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('blocks every group moderation write in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const writes: Array<() => Promise<unknown>> = [
            () =>
                groupProfileRepository.kickGroupMember({
                    groupId: 'grp_a',
                    userId: 'usr_member'
                }),
            () =>
                groupProfileRepository.banGroupMember({
                    groupId: 'grp_a',
                    userId: 'usr_member'
                }),
            () =>
                groupProfileRepository.unbanGroupMember({
                    groupId: 'grp_a',
                    userId: 'usr_member'
                }),
            () =>
                groupProfileRepository.addGroupMemberRole({
                    groupId: 'grp_a',
                    userId: 'usr_member',
                    roleId: 'grol_1'
                }),
            () =>
                groupProfileRepository.removeGroupMemberRole({
                    groupId: 'grp_a',
                    userId: 'usr_member',
                    roleId: 'grol_1'
                }),
            () =>
                groupProfileRepository.deleteSentGroupInvite({
                    groupId: 'grp_a',
                    userId: 'usr_member'
                }),
            () =>
                groupProfileRepository.respondGroupJoinRequest({
                    groupId: 'grp_a',
                    userId: 'usr_member',
                    action: 'accept'
                }),
            () => groupProfileRepository.blockGroup({ groupId: 'grp_a' }),
            () =>
                groupProfileRepository.unblockGroup({
                    groupId: 'grp_a',
                    userId: 'usr_self'
                }),
            () => groupProfileRepository.joinGroup({ groupId: 'grp_a' }),
            () => groupProfileRepository.leaveGroup({ groupId: 'grp_a' }),
            () =>
                groupProfileRepository.cancelGroupRequest({ groupId: 'grp_a' }),
            () =>
                groupProfileRepository.sendGroupInvite({
                    groupId: 'grp_a',
                    userId: 'usr_member'
                }),
            () =>
                groupProfileRepository.createGroupPost({
                    groupId: 'grp_a',
                    params: { title: 'hi' } as never
                }),
            () =>
                groupProfileRepository.editGroupPost({
                    groupId: 'grp_a',
                    postId: 'gpost_1',
                    params: { title: 'hi' } as never
                }),
            () =>
                groupProfileRepository.deleteGroupPost({
                    groupId: 'grp_a',
                    postId: 'gpost_1'
                }),
            () => startGroupBanImport('grp_a', ['usr_member'])
        ];

        for (const write of writes) {
            await expect(write()).rejects.toThrow(LOCKED_MESSAGE);
        }

        for (const command of Object.values(commandMocks)) {
            expect(command).not.toHaveBeenCalled();
        }
    });

    it('runs group moderation writes as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await groupProfileRepository.kickGroupMember({
            groupId: 'grp_a',
            userId: 'usr_member'
        });
        await groupProfileRepository.respondGroupJoinRequest({
            groupId: 'grp_a',
            userId: 'usr_member',
            action: 'reject',
            block: true
        });
        await groupProfileRepository.createGroupPost({
            groupId: 'grp_a',
            params: { title: 'hi' } as never
        });
        await startGroupBanImport('grp_a', ['usr_member']);

        expect(commandMocks.appVrchatGroupMemberKick).toHaveBeenCalledWith({
            groupId: 'grp_a',
            userId: 'usr_member',
            actingUserId: 'usr_other'
        });
        expect(
            commandMocks.appVrchatGroupJoinRequestRespond
        ).toHaveBeenCalledWith({
            groupId: 'grp_a',
            userId: 'usr_member',
            action: 'reject',
            block: true,
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatGroupPostCreate).toHaveBeenCalledWith({
            groupId: 'grp_a',
            params: { title: 'hi' },
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appGroupBanImportStart).toHaveBeenCalledWith({
            groupId: 'grp_a',
            userIds: ['usr_member'],
            actingUserId: 'usr_other'
        });
    });

    it('leaves single-account moderation writes unchanged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await groupProfileRepository.banGroupMember({
            groupId: 'grp_a',
            userId: 'usr_member'
        });

        expect(commandMocks.appVrchatGroupMemberBan).toHaveBeenCalledWith({
            groupId: 'grp_a',
            userId: 'usr_member'
        });
    });

    it('blocks bulk moderation in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { result } = renderHook(() =>
            useGroupModerationBatchController({
                activeTab: 'members',
                endpoint: 'https://api.vrchat.cloud/api/1',
                groupId: 'grp_a',
                rows: [memberRow],
                resetKey: 'reset',
                reload: vi.fn()
            })
        );

        act(() => {
            result.current.toggleSelectedRow('usr_member', true);
        });

        await act(async () => {
            await result.current.runBulkKick();
        });

        expect(commandMocks.appGroupModerationBatch).not.toHaveBeenCalled();
    });

    it('runs bulk moderation as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        const { result } = renderHook(() =>
            useGroupModerationBatchController({
                activeTab: 'members',
                endpoint: 'https://api.vrchat.cloud/api/1',
                groupId: 'grp_a',
                rows: [memberRow],
                resetKey: 'reset',
                reload: vi.fn()
            })
        );

        act(() => {
            result.current.toggleSelectedRow('usr_member', true);
        });

        await act(async () => {
            await result.current.runBulkKick();
        });

        expect(commandMocks.appGroupModerationBatch).toHaveBeenCalledWith(
            expect.objectContaining({
                groupId: 'grp_a',
                actingUserId: 'usr_other'
            })
        );
    });

    it('disables bulk moderation buttons in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(
            <GroupModerationBulkPanel
                tabValue="members"
                group={group}
                selectedRows={[memberRow]}
                busy={false}
                progress={null}
                onClear={vi.fn()}
                onRemoveRow={vi.fn()}
                onKick={vi.fn()}
                onBan={vi.fn()}
                onUnban={vi.fn()}
                onSaveNote={vi.fn()}
                onAddRoles={vi.fn()}
                onRemoveRoles={vi.fn()}
            />
        );

        expect(
            screen.getByRole('button', {
                name: 'dialog.group_member_moderation.kick'
            })
        ).toHaveProperty('disabled', true);
        expect(
            screen.getByRole('button', {
                name: 'dialog.group_member_moderation.ban'
            })
        ).toHaveProperty('disabled', true);
    });

    it('gates the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<GroupModerationPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(storeMocks.moderatableGroups).not.toHaveBeenCalled();
    });

    it('renders the page body once an account is focused', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<GroupModerationPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(storeMocks.moderatableGroups).toHaveBeenCalledWith({
            currentUserId: 'usr_other',
            endpoint: 'https://api.vrchat.cloud/api/1'
        });
        await waitFor(() =>
            expect(commandMocks.appVrchatGroupGet).toHaveBeenCalledWith({
                groupId: 'grp_a',
                includeRoles: true,
                actingUserId: 'usr_other'
            })
        );
    });

    it('reads the page as the session account for single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(<GroupModerationPage />);

        expect(storeMocks.moderatableGroups).toHaveBeenCalledWith({
            currentUserId: 'usr_self',
            endpoint: 'https://api.vrchat.cloud/api/1'
        });
        await waitFor(() =>
            expect(commandMocks.appVrchatGroupGet).toHaveBeenCalledWith({
                groupId: 'grp_a',
                includeRoles: true
            })
        );
    });
});
