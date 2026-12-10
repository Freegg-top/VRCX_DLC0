// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { useFriendNetworkPageState } from './useFriendNetworkPageState';

vi.mock('@/repositories/friendNetworkRepository', () => ({
    default: {
        getMetUsers: vi.fn().mockResolvedValue([]),
        getAnalysis: vi.fn().mockResolvedValue([]),
        saveAnalysis: vi.fn().mockResolvedValue(undefined)
    }
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: {
        getAllMutualFriends: vi
            .fn()
            .mockResolvedValue({ rows: [], persisted: false })
    }
}));

vi.mock('@/services/dialogService', () => ({ openUserDialog: vi.fn() }));

vi.mock('@/services/entityMediaService', () => ({
    userImage: (user: { iconUrl?: string } | null | undefined) =>
        user?.iconUrl || ''
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: { confirm: unknown }) => T) =>
        selector({ confirm: vi.fn() })
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: <T,>(
        selector: (state: { tablePageSizes: number[] }) => T
    ) => selector({ tablePageSizes: [10, 50, 100] })
}));

function seedActiveRoster() {
    useFriendRosterStore.setState({
        currentUserId: 'usr_self',
        loadStatus: 'ready',
        friendsById: {
            usr_active_friend: {
                id: 'usr_active_friend',
                displayName: 'Active Friend'
            }
        } as never
    });
}

describe('useFriendNetworkPageState friend picker', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.getState().resetRoster();
        seedActiveRoster();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.getState().resetRoster();
    });

    it('lists the active account friends without a focus', () => {
        const { result } = renderHook(useFriendNetworkPageState);

        expect(
            result.current.friendOptions.map((option) => option.label)
        ).toEqual(['Active Friend']);
    });

    it('lists the focused account friends, not the active ones', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_focused_friend',
                        displayName: 'Focused Friend'
                    }
                ]
            }
        ]);

        const { result } = renderHook(useFriendNetworkPageState);

        // 聚焦副号后筛选框必须是副号自己的好友（旧的实现会列出活跃账号的好友）。
        expect(
            result.current.friendOptions.map((option) => option.label)
        ).toEqual(['Focused Friend']);
        expect(result.current.ownerScopeKind).toBe('focused');
    });
});
