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

import type {
    GroupMemberRow,
    GroupProfileRecord
} from '@/domain/entities/group';

const mocks = vi.hoisted(() => ({
    getGroupMembers: vi.fn(),
    getGroupMembersSearch: vi.fn(),
    getAllGroupMembers: vi.fn(),
    appFavoriteDetailsHydrate: vi.fn()
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: {
        getGroupMembers: mocks.getGroupMembers,
        getGroupMembersSearch: mocks.getGroupMembersSearch,
        getAllGroupMembers: mocks.getAllGroupMembers
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appFavoriteDetailsHydrate: mocks.appFavoriteDetailsHydrate
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: <T,>(
        selector: (state: {
            auth: {
                currentUserId: string;
                currentUserEndpoint: string;
            };
        }) => T
    ): T =>
        selector({
            auth: {
                currentUserId: 'usr_current',
                currentUserEndpoint: 'https://api.vrchat.cloud'
            }
        })
}));

vi.mock('@/components/accounts/accountBoundActionLock', () => ({
    AccountBoundActionsHint: () => null,
    AccountBoundActionTooltip: ({ children }: { children: React.ReactNode }) =>
        children,
    useAccountBoundActionLock: () => ({ locked: false, lockHint: '' })
}));

vi.mock('@/components/dialogs/group-dialog/SavedGroupFavoriteButton', () => ({
    SavedGroupFavoriteButton: () => null
}));

vi.mock('@/components/dialogs/group-dialog/GroupMembersPanel', () => ({
    groupRoleDisplayName: (name: string | undefined) => name || ''
}));

import { GroupDialogHeaderSection } from '@/components/dialogs/group-dialog/GroupDialogHeaderSection';
import { useGroupDialogMembers } from '@/components/dialogs/group-dialog/useGroupDialogMembers';
import {
    resetLocalWorldAvailabilityCache,
    useLocalWorldAvailability
} from '@/features/favorites/useLocalWorldAvailability';
import { useFavoriteRevisionStore } from '@/state/favoriteRevisionStore';

function member(roleIds: string[] = []): GroupMemberRow {
    return {
        id: 'gmem_1',
        userId: 'usr_1',
        groupId: 'grp_1',
        roleIds,
        mRoleIds: [],
        user: { id: 'usr_1', displayName: 'Member' }
    } as unknown as GroupMemberRow;
}

function emptyHydration() {
    return {
        detailsById: {},
        availabilityById: {},
        cachedCount: 0,
        fetchedAt: '2026-12-20T00:00:00.000Z'
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    resetLocalWorldAvailabilityCache();
    useFavoriteRevisionStore.setState({
        remoteDetailsRevisionByKind: { avatar: 0, world: 0 },
        worldDetailsRevision: 0
    });
    mocks.getGroupMembersSearch.mockResolvedValue([]);
    mocks.getAllGroupMembers.mockResolvedValue([]);
});

afterEach(cleanup);

describe('pre-release regressions', () => {
    it('shows management-only myMember.mRoleIds in the group header', () => {
        const group = {
            id: 'grp_1',
            name: 'Group',
            ownerId: 'usr_owner',
            memberCount: 1,
            onlineMemberCount: 0,
            membershipStatus: 'member',
            roles: [
                {
                    id: 'grol_admin',
                    name: 'Administrator',
                    order: 1,
                    isManagementRole: true
                }
            ],
            myMember: {
                membershipStatus: 'member',
                roleIds: [],
                mRoleIds: ['grol_admin']
            }
        } as unknown as GroupProfileRecord;
        const headerModel = {
            actionStatus: 'idle',
            canDelete: false,
            canInviteToGroup: false,
            canEditProfile: false,
            canJoin: false,
            canLeave: true,
            canManageCalendar: false,
            canManagePosts: false,
            canManageRoles: false,
            canModerateGroup: false,
            canSetVisibility: false,
            canTransferGroup: false,
            detail: '',
            group,
            groupTitle: 'Group',
            groupUrl: '',
            hasPendingTransfer: false,
            iconUrl: '',
            isBlocked: false,
            isMember: true,
            isPrivateGroup: false,
            isRepresenting: false,
            isSubscribedToAnnouncements: false,
            languageRows: [],
            joinState: 'open',
            memberStatus: 'member',
            memberVisibility: 'visible',
            ownerLinkLabel: 'Owner',
            postsLoading: false,
            transferCancelling: false
        };
        const command = vi.fn();
        const headerCommands = new Proxy({}, { get: () => command });

        render(
            <GroupDialogHeaderSection
                headerModel={headerModel as never}
                headerCommands={headerCommands as never}
            />
        );

        expect(screen.getByText('Administrator')).toBeTruthy();
    });

    it('does not resurrect a successfully removed role when another role refresh fails', async () => {
        let removeFirstRole = false;
        let failSecondRole = false;
        mocks.getGroupMembers.mockImplementation(
            async ({ roleId }: { roleId?: string }) => {
                if (!roleId) {
                    return [member()];
                }
                if (roleId === 'grol_first') {
                    return removeFirstRole ? [] : [member()];
                }
                if (roleId === 'grol_second') {
                    if (failSecondRole) {
                        throw new Error('rate limited');
                    }
                    return [member()];
                }
                return [];
            }
        );
        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 1,
                staffRoleIds: {
                    managementRoleIds: ['grol_first', 'grol_second'],
                    permissionRoleIds: []
                },
                seedRows: []
            })
        );
        await waitFor(() =>
            expect(result.current.model.staffRows[0]?.roleIds).toEqual([
                'grol_first',
                'grol_second'
            ])
        );

        removeFirstRole = true;
        failSecondRole = true;
        await act(async () => {
            await result.current.refresh();
        });

        await waitFor(() =>
            expect(result.current.model.staffRows[0]?.roleIds).toEqual([
                'grol_second'
            ])
        );
    });

    it('does not request the same unresolved world again when visible ids change', async () => {
        const pending: Array<() => void> = [];
        mocks.appFavoriteDetailsHydrate.mockImplementation(
            () =>
                new Promise((resolve) => {
                    pending.push(() => resolve(emptyHydration()));
                })
        );
        const { result, rerender } = renderHook(
            ({ ids }: { ids: string[] }) => useLocalWorldAvailability({ ids }),
            { initialProps: { ids: ['wrld_a', 'wrld_b'] } }
        );
        await waitFor(() =>
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1)
        );

        rerender({ ids: ['wrld_a', 'wrld_b', 'wrld_c'] });
        await waitFor(() =>
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(2)
        );
        await act(async () => {
            for (const resolve of pending.splice(0)) {
                resolve();
            }
        });
        await waitFor(() => expect(result.current.status).toBe('ready'));

        const requestedIds = mocks.appFavoriteDetailsHydrate.mock.calls.flatMap(
            ([input]) => input.favoriteIds as string[]
        );
        expect(requestedIds.sort()).toEqual(['wrld_a', 'wrld_b', 'wrld_c']);
    });
});
