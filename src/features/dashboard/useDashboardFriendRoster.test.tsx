// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';
import { onlinePresence } from '@/test/presenceFixtures';

import { useDashboardFriendRoster } from './useDashboardFriendRoster';

function activeFriend(id: string, displayName: string): FriendRecord {
    return {
        id,
        displayName,
        username: id,
        tags: [],
        developerType: '',
        last_platform: 'standalonewindows',
        $presence: onlinePresence(),
        $trustLevel: '',
        $friendNumber: 1,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: 'standalonewindows'
    };
}

function seedActiveRoster(friendsById: FriendRosterById) {
    const ids = Object.keys(friendsById);
    useFriendRosterStore.setState({
        friendsById,
        orderedFriendIds: ids,
        onlineIds: ids,
        activeIds: [],
        offlineIds: [],
        currentUserId: 'usr_self',
        loadStatus: 'ready',
        detail: ''
    });
}

describe('useDashboardFriendRoster', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.setState({
            friendsById: {},
            orderedFriendIds: [],
            onlineIds: [],
            activeIds: [],
            offlineIds: [],
            currentUserId: null,
            loadStatus: 'idle',
            detail: ''
        });
    });

    afterEach(() => {
        cleanup();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        resetOwnerScopeStores();
    });

    it('returns the active roster untouched for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);
        const friendsById = { usr_a: activeFriend('usr_a', 'A') };
        seedActiveRoster(friendsById);

        const { result } = renderHook(() => useDashboardFriendRoster());

        expect(result.current.friendsById).toBe(friendsById);
        expect(result.current.orderedFriendIds).toEqual(['usr_a']);
        expect(result.current.onlineIds).toEqual(['usr_a']);
    });

    it('counts only the focused account friends when another account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        seedActiveRoster({
            usr_a: activeFriend('usr_a', 'A'),
            usr_b: activeFriend('usr_b', 'B')
        });
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_c', displayName: 'C', state: 'online' }
                ]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderHook(() => useDashboardFriendRoster());

        expect(result.current.orderedFriendIds).toEqual(['usr_c']);
        expect(result.current.onlineIds).toEqual(['usr_c']);
        expect(Object.keys(result.current.friendsById)).toEqual(['usr_c']);
    });
});
