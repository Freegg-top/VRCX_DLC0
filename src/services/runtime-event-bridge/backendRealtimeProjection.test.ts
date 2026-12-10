import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    currentRealtimeTransportGeneration: vi.fn(() => null as number | null),
    handleRealtimeFriendProjection: vi.fn(),
    handleRealtimeFeedProjection: vi.fn(),
    handleRealtimeNotificationProjection: vi.fn(),
    handleRealtimeCurrentUserProjection: vi.fn(),
    handleRealtimeInstanceClosedProjection: vi.fn(),
    handleRealtimeUserCacheProjection: vi.fn(),
    handleRealtimeInstanceQueueProjection: vi.fn()
}));

vi.mock('../authenticatedRuntimeService', () => ({
    currentRealtimeTransportGeneration: mocks.currentRealtimeTransportGeneration
}));

vi.mock('../realtimeInstanceQueueService', () => ({
    handleRealtimeInstanceQueueProjection:
        mocks.handleRealtimeInstanceQueueProjection
}));

vi.mock('../realtimePresenceService', () => ({
    handleRealtimeCurrentUserProjection:
        mocks.handleRealtimeCurrentUserProjection,
    handleRealtimeEntryCorrection: vi.fn(),
    handleRealtimeFeedProjection: mocks.handleRealtimeFeedProjection,
    handleRealtimeFriendProjection: mocks.handleRealtimeFriendProjection,
    handleRealtimeInstanceClosedProjection:
        mocks.handleRealtimeInstanceClosedProjection,
    handleRealtimeNotificationProjection:
        mocks.handleRealtimeNotificationProjection,
    handleRealtimeUserCacheProjection: mocks.handleRealtimeUserCacheProjection
}));

vi.mock('../realtimeRosterUpdateQueue', () => ({
    resetRealtimeRosterUpdates: vi.fn()
}));

vi.mock('../sqliteErrorDialogService', () => ({
    showSQLiteErrorDialog: vi.fn(() => Promise.resolve())
}));

vi.mock('../toastService', () => ({
    toast: { add: vi.fn() }
}));

import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import {
    handleBackendRealtimeProjectionEvent,
    resetBackendRealtimeProjectionState
} from './backendRealtimeProjection';
import type { RuntimeEvent } from './types';

function accountRecord(userId: string): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null
    };
}

function friendEvent(
    ownerUserId?: string,
    generation = 4
): RuntimeEvent<'realtimeFriendProjection'> {
    return {
        name: 'realtimeFriendProjection',
        payload: {
            generation,
            baselineRevision: 1,
            patches: [],
            removals: [],
            friendLogChanged: false,
            ...(ownerUserId ? { ownerUserId } : {})
        }
    };
}

function feedEvent(
    ownerUserId: string
): RuntimeEvent<'realtimeFeedProjection'> {
    return {
        name: 'realtimeFeedProjection',
        payload: { generation: 4, ownerUserId, upserts: [], patches: [] }
    };
}

describe('handleBackendRealtimeProjectionEvent', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.currentRealtimeTransportGeneration.mockReturnValue(null);
        resetBackendRealtimeProjectionState();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [accountRecord('usr_self'), accountRecord('usr_other')],
            identities: [],
            order: ['usr_self', 'usr_other']
        });
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self'
        });
        // 未进入 ready：主会话事件必须留在 pending 队列里（会话切换保护）。
        useSessionStore.getState().setSessionPhase('signed_out');
    });

    it('delivers a known secondary account projection while the session is switching', () => {
        expect(
            handleBackendRealtimeProjectionEvent(friendEvent('usr_other'))
        ).toBe(true);

        expect(mocks.handleRealtimeFriendProjection).toHaveBeenCalledTimes(1);
    });

    it('delivers a secondary projection even when the main channel generation differs', () => {
        // 副通道 generation 与主通道不同源：不能用主通道水位把它判成过期。
        mocks.currentRealtimeTransportGeneration.mockReturnValue(9);

        handleBackendRealtimeProjectionEvent(friendEvent('usr_other', 4));

        expect(mocks.handleRealtimeFriendProjection).toHaveBeenCalledTimes(1);
    });

    it('delivers a secondary feed projection for a known account', () => {
        handleBackendRealtimeProjectionEvent(feedEvent('usr_other'));

        expect(mocks.handleRealtimeFeedProjection).toHaveBeenCalledTimes(1);
    });

    it('keeps the strict gate for the active account projection', () => {
        handleBackendRealtimeProjectionEvent(friendEvent('usr_self'));

        expect(mocks.handleRealtimeFriendProjection).not.toHaveBeenCalled();
    });

    it('keeps the strict gate for projections without an owner', () => {
        handleBackendRealtimeProjectionEvent(friendEvent(undefined));

        expect(mocks.handleRealtimeFriendProjection).not.toHaveBeenCalled();
    });

    it('delivers a secondary friend projection before the registry is available', () => {
        // 注册表水合晚于 WS：副通道 generation 与主通道不同源，不能落回主通道门卫。
        useAccountRegistryStore.getState().resetAccountRegistry();
        mocks.currentRealtimeTransportGeneration.mockReturnValue(9);

        handleBackendRealtimeProjectionEvent(friendEvent('usr_other', 4));

        expect(mocks.handleRealtimeFriendProjection).toHaveBeenCalledTimes(1);
    });

    it('delivers a secondary feed projection before the registry is available', () => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        mocks.currentRealtimeTransportGeneration.mockReturnValue(9);

        handleBackendRealtimeProjectionEvent(feedEvent('usr_other'));

        expect(mocks.handleRealtimeFeedProjection).toHaveBeenCalledTimes(1);
    });
});
