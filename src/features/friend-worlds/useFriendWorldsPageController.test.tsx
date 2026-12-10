// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';
import { onlinePresence } from '@/test/presenceFixtures';

import { useFriendWorldsPageController } from './useFriendWorldsPageController';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('@/test/mockCommands')).mockBindingsModule()
);

import { commands } from '@/platform/tauri/bindings';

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

describe('useFriendWorldsPageController', () => {
    beforeEach(() => {
        vi.clearAllMocks();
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
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1',
            currentUserSnapshot: null
        });
        vi.mocked(commands.appFriendWorlds).mockResolvedValue({
            userId: 'usr_friend',
            rows: [],
            totalTimeMs: 0,
            firstSeenAt: ''
        });
    });

    afterEach(() => {
        cleanup();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        resetOwnerScopeStores();
    });

    it('offers the active roster friends for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);
        seedActiveRoster({ usr_a: activeFriend('usr_a', 'A') });

        const { result } = renderHook(() => useFriendWorldsPageController());

        expect(
            result.current.friendOptions.map((option) => option.userId)
        ).toEqual(['usr_a']);
    });

    it('offers only the focused account friends when another account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        seedActiveRoster({ usr_a: activeFriend('usr_a', 'A') });
        seedSecondaryRoster('usr_other', [
            { userId: 'usr_b', displayName: 'B' }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderHook(() => useFriendWorldsPageController());

        expect(
            result.current.friendOptions.map((option) => option.userId)
        ).toEqual(['usr_b']);
    });
});
