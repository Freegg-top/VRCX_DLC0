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

import { useFriendsLocationsRosterState } from './useFriendsLocationsRosterState';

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
        loadStatus: 'ready'
    });
}

function seedSecondaryRoster(
    ownerUserId: string,
    friends: { userId: string; displayName: string }[]
) {
    useSecondaryFriendRosterStore.getState().hydrateRosters([
        {
            ownerUserId,
            friends: friends.map((friend) => ({
                ...friend,
                state: 'online',
                location: 'wrld_other:1'
            }))
        }
    ]);
}

describe('useFriendsLocationsRosterState', () => {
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
            loadStatus: 'idle'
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

        const { result } = renderHook(() => useFriendsLocationsRosterState());

        // 零改动路径：同一批引用原样返回。
        expect(result.current.friendsById).toBe(friendsById);
        expect(result.current.onlineIds).toEqual(['usr_a']);
        expect(result.current.rosterStatus).toBe('ready');
    });

    it('shows only the focused account roster when another account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        seedActiveRoster({ usr_a: activeFriend('usr_a', 'A') });
        seedSecondaryRoster('usr_other', [
            { userId: 'usr_b', displayName: 'B' },
            { userId: 'usr_c', displayName: 'C' }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderHook(() => useFriendsLocationsRosterState());

        expect(Object.keys(result.current.friendsById).sort()).toEqual([
            'usr_b',
            'usr_c'
        ]);
        expect(result.current.onlineIds).toEqual(['usr_b', 'usr_c']);
        expect(result.current.friendsById.usr_b?.displayName).toBe('B');
    });

    it('falls back to the active roster when the focused account is the active one', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        const friendsById = { usr_a: activeFriend('usr_a', 'A') };
        seedActiveRoster(friendsById);
        seedSecondaryRoster('usr_other', [
            { userId: 'usr_b', displayName: 'B' }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_self');

        const { result } = renderHook(() => useFriendsLocationsRosterState());

        expect(result.current.friendsById).toBe(friendsById);
    });
});
