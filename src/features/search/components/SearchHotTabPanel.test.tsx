// @vitest-environment jsdom

import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRecord } from '@/domain/friends/types';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';
import { onlinePresence } from '@/test/presenceFixtures';

const mocks = vi.hoisted(() => ({
    loadHotInstances: vi.fn(),
    loadRecentFriendCounts: vi.fn()
}));

vi.mock('../searchHotWorlds', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../searchHotWorlds')>();
    return {
        ...actual,
        loadHotInstances: mocks.loadHotInstances,
        loadRecentFriendCounts: mocks.loadRecentFriendCounts
    };
});

import { Tabs } from '@/ui/shadcn/tabs';

import { SearchHotTabPanel } from './SearchHotTabPanel';

const HOT_WORLD_ID = 'wrld_hot';

function activeFriend(id: string, displayName: string): FriendRecord {
    return {
        id,
        displayName,
        username: id,
        tags: [],
        developerType: '',
        last_platform: 'standalonewindows',
        $presence: onlinePresence(`${HOT_WORLD_ID}:1`),
        $trustLevel: '',
        $friendNumber: 0,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: 'standalonewindows'
    } as unknown as FriendRecord;
}

function seedActiveRoster() {
    useFriendRosterStore.setState({
        currentUserId: 'usr_self',
        friendsById: {
            usr_active_friend: activeFriend(
                'usr_active_friend',
                'Active Friend'
            )
        },
        onlineIds: ['usr_active_friend'],
        activeIds: [],
        offlineIds: [],
        orderedFriendIds: ['usr_active_friend']
    });
}

function seedFocusedRoster() {
    useSecondaryFriendRosterStore.setState({
        rostersByOwner: {
            usr_other: {
                rowsById: {
                    usr_focused_friend: {
                        userId: 'usr_focused_friend',
                        displayName: 'Focused Friend',
                        avatarUrl: null,
                        presence: {
                            kind: 'online',
                            location: `${HOT_WORLD_ID}:2`
                        }
                    }
                },
                lastGeneration: 0,
                revision: 1
            }
        }
    });
}

function friendTitles() {
    return [...document.querySelectorAll('[title]')].map(
        (element) => element.getAttribute('title') ?? ''
    );
}

describe('SearchHotTabPanel roster', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOwnerScopeStores();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        mocks.loadHotInstances.mockResolvedValue([
            {
                world: { id: HOT_WORLD_ID, name: 'Hot World' },
                userCount: 12
            }
        ]);
        mocks.loadRecentFriendCounts.mockResolvedValue({});
        seedActiveRoster();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
    });

    it('shows the active account friends for single-account users', async () => {
        render(
            <Tabs value="hot">
                <SearchHotTabPanel active />
            </Tabs>
        );

        await waitFor(() => expect(friendTitles()).toContain('Active Friend'));
    });

    it('shows the focused account friends instead of the active ones', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        seedFocusedRoster();

        render(
            <Tabs value="hot">
                <SearchHotTabPanel active />
            </Tabs>
        );

        await waitFor(() => expect(friendTitles()).toContain('Focused Friend'));
        expect(friendTitles()).not.toContain('Active Friend');
    });
});
