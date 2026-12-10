// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    sendInviteToLocation: vi.fn(),
    sendRequestInviteToUser: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/services/inviteDeliveryService', () => ({
    sendInviteToLocation: mocks.sendInviteToLocation,
    sendRequestInviteToUser: mocks.sendRequestInviteToUser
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

import { useUserInviteActions } from './useUserInviteActions';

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

function renderInviteActions() {
    return renderHook(() =>
        useUserInviteActions({
            // 动作闸门：hook 要求 current === 'idle' 才会发请求。
            actionStatusRef: { current: 'idle' } as never,
            canInviteFromCurrentLocation: true,
            confirm: vi.fn(async () => ({ ok: true })),
            currentEndpoint: 'https://api.vrchat.cloud/api/1',
            currentInviteLocation: 'wrld_test:12345~region(jp)',
            isCurrentUser: false,
            isFriend: true,
            normalizedCurrentUserId: 'usr_me',
            normalizedUserId: 'usr_friend',
            profile: { id: 'usr_friend', displayName: 'Alice' },
            setActionStatus: vi.fn()
        })
    );
}

describe('useUserInviteActions 动作身份', () => {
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
        mocks.sendRequestInviteToUser.mockResolvedValue({});
    });

    it('omits actingUserId in the merged view', async () => {
        seedTwoAccounts();
        const { result } = renderInviteActions();

        await act(async () => {
            await result.current.sendUserInvite();
            await result.current.sendUserInviteRequest();
        });

        expect(mocks.sendInviteToLocation).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            instanceId: 'wrld_test:12345~region(jp)',
            worldId: 'wrld_test',
            messageSlot: null,
            imageData: '',
            rsvp: true
        });
        expect(mocks.sendRequestInviteToUser).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            requestSlot: null,
            imageData: ''
        });
    });

    it('omits actingUserId when the focused account is the active one', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        const { result } = renderInviteActions();

        await act(async () => {
            await result.current.sendUserInvite();
            await result.current.sendUserInviteRequest();
        });

        expect(mocks.sendInviteToLocation).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            instanceId: 'wrld_test:12345~region(jp)',
            worldId: 'wrld_test',
            messageSlot: null,
            imageData: '',
            rsvp: true
        });
        expect(mocks.sendRequestInviteToUser).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            requestSlot: null,
            imageData: ''
        });
    });

    it('passes actingUserId when focusing another saved account', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        const { result } = renderInviteActions();

        await act(async () => {
            await result.current.sendUserInvite();
            await result.current.sendUserInviteRequest();
        });

        expect(mocks.sendInviteToLocation).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            instanceId: 'wrld_test:12345~region(jp)',
            worldId: 'wrld_test',
            messageSlot: null,
            imageData: '',
            rsvp: true,
            actingUserId: 'usr_other'
        });
        expect(mocks.sendRequestInviteToUser).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            requestSlot: null,
            imageData: '',
            actingUserId: 'usr_other'
        });
    });
});
