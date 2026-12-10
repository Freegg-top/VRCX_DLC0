// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    sendInviteToLocation: vi.fn(),
    updateCurrentUser: vi.fn(),
    refreshAccountPresences: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getArray: vi.fn().mockResolvedValue([]),
        setArray: vi.fn().mockResolvedValue(undefined)
    }
}));

vi.mock('@/services/inviteDeliveryService', () => ({
    sendInviteToLocation: mocks.sendInviteToLocation
}));

vi.mock('@/services/currentUserProfileService', () => ({
    default: { updateCurrentUser: mocks.updateCurrentUser }
}));

vi.mock('@/services/accountPresenceService', () => ({
    refreshAccountPresences: mocks.refreshAccountPresences
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

vi.mock('@/services/recentActionService', () => ({
    isActionRecent: () => false,
    recordRecentAction: vi.fn()
}));

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useFriendsSidebarActions } from './useFriendsSidebarActions';

function seedTwoAccounts() {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: ['usr_me', 'usr_other'].map((userId) => ({
            userId,
            displayName: userId,
            username: userId,
            avatarUrl: null,
            session: 'warm' as const,
            friendCount: null,
            feedCount: null,
            unreadNotificationCount: null
        })),
        identities: [],
        order: ['usr_me', 'usr_other']
    });
}

describe('useFriendsSidebarActions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_me' });
        mocks.sendInviteToLocation.mockResolvedValue({ status: 'applied' });
        mocks.updateCurrentUser.mockResolvedValue({ id: 'usr_me' });
    });

    it('opens the shared social-status editor for the current user', () => {
        const currentUser = {
            id: 'usr_self',
            displayName: 'Current User',
            status: 'busy',
            statusDescription: 'Focusing'
        };
        const { result } = renderHook(() =>
            useFriendsSidebarActions({
                confirm: vi.fn(async () => ({
                    ok: false,
                    reason: 'cancelled'
                })),
                currentUser,
                currentUserId: currentUser.id
            })
        );

        act(() => {
            result.current.editCurrentUserSocialStatus();
        });

        expect(result.current.socialStatusDialog.open).toBe(true);
        expect(result.current.socialStatusDialog.draft).toEqual({
            status: 'busy',
            statusDescription: 'Focusing'
        });
    });

    // —— 发邀请的动作身份三态 ——
    function renderInviteActions() {
        return renderHook(() =>
            useFriendsSidebarActions({
                canInviteFromCurrentLocation: true,
                confirm: vi.fn(async () => ({ ok: true, reason: 'confirmed' })),
                currentInviteLocation: 'wrld_test:12345~region(jp)',
                currentUserId: 'usr_me'
            })
        );
    }

    it('sends an invite without actingUserId in the merged view', async () => {
        seedTwoAccounts();
        const { result } = renderInviteActions();

        await act(async () => {
            await result.current.sendFriendInvite({
                id: 'usr_friend'
            } as never);
        });

        expect(mocks.sendInviteToLocation).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            instanceId: 'wrld_test:12345~region(jp)',
            worldId: 'wrld_test',
            rsvp: true
        });
    });

    it('sends an invite without actingUserId when focusing the active account', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        const { result } = renderInviteActions();

        await act(async () => {
            await result.current.sendFriendInvite({
                id: 'usr_friend'
            } as never);
        });

        expect(mocks.sendInviteToLocation).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            instanceId: 'wrld_test:12345~region(jp)',
            worldId: 'wrld_test',
            rsvp: true
        });
    });

    it('sends an invite as the focused account when focusing another one', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        const { result } = renderInviteActions();

        await act(async () => {
            await result.current.sendFriendInvite({
                id: 'usr_friend'
            } as never);
        });

        expect(mocks.sendInviteToLocation).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            instanceId: 'wrld_test:12345~region(jp)',
            worldId: 'wrld_test',
            rsvp: true,
            actingUserId: 'usr_other'
        });
    });

    // —— 自账号动作（改状态 / 改签名）——
    it('updates the active session without actingUserId', async () => {
        const { result } = renderHook(() =>
            useFriendsSidebarActions({
                confirm: vi.fn(async () => ({ ok: true, reason: 'confirmed' })),
                currentUserId: 'usr_me'
            })
        );

        await act(async () => {
            await result.current.changeCurrentUserStatus('busy');
        });

        expect(mocks.updateCurrentUser).toHaveBeenCalledWith({
            userId: 'usr_me',
            params: { status: 'busy' }
        });
        expect(mocks.refreshAccountPresences).not.toHaveBeenCalled();
    });

    it('updates the focused account with actingUserId and refreshes presence', async () => {
        const { result } = renderHook(() =>
            useFriendsSidebarActions({
                confirm: vi.fn(async () => ({ ok: true, reason: 'confirmed' })),
                currentUserId: 'usr_other',
                actingUserId: 'usr_other'
            })
        );

        await act(async () => {
            await result.current.setCurrentUserStatusDescription('摸鱼中');
        });

        expect(mocks.updateCurrentUser).toHaveBeenCalledWith({
            userId: 'usr_other',
            params: { statusDescription: '摸鱼中' },
            actingUserId: 'usr_other'
        });
        // 副号资料不进主会话快照，改为立刻催一次 presence 轮询。
        expect(mocks.refreshAccountPresences).toHaveBeenCalled();
        expect(useRuntimeStore.getState().auth.currentUserId).toBe('usr_me');
    });

    it('requires an explicit status choice when acting as another account', () => {
        const { result } = renderHook(() =>
            useFriendsSidebarActions({
                confirm: vi.fn(async () => ({ ok: true, reason: 'confirmed' })),
                // presence 契约不带 VRChat 状态：聚焦副号的资料里 status 未知。
                currentUser: {
                    id: 'usr_other',
                    displayName: 'Other',
                    status: '',
                    statusDescription: '摸鱼中'
                },
                currentUserId: 'usr_other',
                actingUserId: 'usr_other'
            })
        );

        act(() => {
            result.current.editCurrentUserSocialStatus();
        });

        expect(result.current.socialStatusDialog.draft).toEqual({
            status: '',
            statusDescription: '摸鱼中'
        });
    });
});
