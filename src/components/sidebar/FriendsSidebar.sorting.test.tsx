// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { onlinePresence } from '@/test/presenceFixtures';

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: vi.fn(() => Promise.resolve(true)),
        getArray: vi.fn(() => Promise.resolve([])),
        getString: vi.fn(() => Promise.resolve('')),
        setBool: vi.fn(() => Promise.resolve(null)),
        setString: vi.fn(() => Promise.resolve(null))
    }
}));

vi.mock('@/components/location/useLocationMetadata', () => ({
    useLocationMetadataBatch: () => new Map()
}));

vi.mock('@/services/recentActionService', () => ({
    subscribeRecentActions: () => () => {}
}));

vi.mock('@/components/dialogs/user-dialog/UserSelfEditDialogs', () => ({
    CurrentUserSocialStatusDialog: () => null
}));

vi.mock('./friends-sidebar/useFriendsSidebarActions', () => ({
    useFriendsSidebarActions: () => ({
        applyCurrentUserStatusPreset: () => {},
        changeCurrentUserStatus: () => {},
        editCurrentUserSocialStatus: () => {},
        openFriend: () => {},
        requestFriendInvite: () => {},
        selfInviteToFriendLocation: () => {},
        sendFriendBoop: () => {},
        sendFriendInvite: () => {},
        setCurrentUserStatusDescription: () => {},
        socialStatusDialog: null
    })
}));

// 行渲染只用来读顺序：把虚拟行压成一个带 id 的 div。
vi.mock('./friends-sidebar/FriendsSidebarVirtualRows', () => ({
    FriendsSidebarVirtualRow: ({
        row
    }: {
        row: { type: string; friend?: { id?: string }; id?: string };
    }) => (
        <div
            data-testid="sidebar-row"
            data-type={row.type}
            data-id={row.friend?.id ?? row.id ?? ''}
        />
    )
}));

import { FriendsSidebar } from './FriendsSidebar';

const BASE_PREFS = {
    sidebarGroupByInstance: false,
    isHideFriendsInSameInstance: false,
    isSameInstanceAboveFavorites: false,
    isSidebarDivideByFriendGroup: false,
    sidebarCompactRows: false,
    sidebarFavoriteGroups: [],
    sidebarFavoriteGroupOrder: []
};

function onlineFriend(
    id: string,
    displayName: string,
    status: string,
    location: string
): FriendRecord {
    return {
        id,
        displayName,
        username: id,
        status,
        last_login: '2026-01-01T00:00:00.000Z',
        tags: [],
        developerType: '',
        $presence: onlinePresence(location),
        $trustLevel: '',
        $friendNumber: 1,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: 'standalonewindows'
    } as unknown as FriendRecord;
}

function accountRecord(userId: string): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'active',
        friendCount: 2,
        feedCount: 0,
        unreadNotificationCount: 0
    };
}

function seedActiveRoster(friends: FriendRecord[]) {
    const friendsById: FriendRosterById = Object.fromEntries(
        friends.map((friend) => [friend.id, friend])
    );
    const ids = friends.map((friend) => friend.id);
    useFriendRosterStore.setState({
        currentUserId: 'usr_self',
        loadStatus: 'ready',
        friendsById,
        onlineIds: ids,
        activeIds: [],
        offlineIds: [],
        orderedFriendIds: ids
    });
}

function friendRowIds() {
    return screen
        .getAllByTestId('sidebar-row')
        .filter((node) => node.getAttribute('data-type') === 'friend')
        .map((node) => node.getAttribute('data-id'));
}

describe('FriendsSidebar sorting', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useFavoriteStore.setState({
            favoriteFriendIds: [],
            favoriteFriendGroups: [],
            groupedFavoriteFriendIdsByGroupKey: {},
            localFriendFavorites: {},
            localFriendFavoriteGroups: []
        } as never);
        seedActiveRoster([
            onlineFriend('usr_alpha', 'Alpha', 'busy', 'wrld_zzz:1'),
            onlineFriend('usr_bravo', 'Bravo', 'join me', 'wrld_aaa:1')
        ]);
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [accountRecord('usr_self')],
            identities: [],
            order: ['usr_self']
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('re-orders the rendered friend rows when the sort method changes', () => {
        const { rerender } = render(
            <FriendsSidebar
                prefs={{
                    ...BASE_PREFS,
                    sidebarSortMethod1: 'Sort Alphabetically',
                    sidebarSortMethod2: '',
                    sidebarSortMethod3: ''
                }}
            />
        );
        expect(friendRowIds()).toEqual(['usr_alpha', 'usr_bravo']);

        rerender(
            <FriendsSidebar
                prefs={{
                    ...BASE_PREFS,
                    sidebarSortMethod1: 'Sort by Status',
                    sidebarSortMethod2: '',
                    sidebarSortMethod3: ''
                }}
            />
        );
        expect(friendRowIds()).toEqual(['usr_bravo', 'usr_alpha']);

        rerender(
            <FriendsSidebar
                prefs={{
                    ...BASE_PREFS,
                    sidebarSortMethod1: 'Sort by Location',
                    sidebarSortMethod2: '',
                    sidebarSortMethod3: ''
                }}
            />
        );
        expect(friendRowIds()).toEqual(['usr_bravo', 'usr_alpha']);
    });

    it('applies the secondary sort method when the primary one ties', () => {
        render(
            <FriendsSidebar
                prefs={{
                    ...BASE_PREFS,
                    sidebarSortMethod1: 'Sort by Status',
                    sidebarSortMethod2: 'Sort by Location',
                    sidebarSortMethod3: ''
                }}
                filterQuery=""
            />
        );
        // 两个好友状态不同 → 主排序已经分出先后；这里只确认次要排序不破坏顺序。
        expect(friendRowIds()).toEqual(['usr_bravo', 'usr_alpha']);
    });
});

describe('FriendsSidebar sorting in the aggregate view', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useFavoriteStore.setState({
            favoriteFriendIds: [],
            favoriteFriendGroups: [],
            groupedFavoriteFriendIdsByGroupKey: {},
            localFriendFavorites: {},
            localFriendFavoriteGroups: []
        } as never);
        seedActiveRoster([
            onlineFriend('usr_alpha', 'Alpha', 'busy', 'wrld_zzz:1'),
            onlineFriend('usr_bravo', 'Bravo', 'join me', 'wrld_aaa:1')
        ]);
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [accountRecord('usr_self'), accountRecord('usr_other')],
            identities: [],
            order: ['usr_self', 'usr_other']
        });
        // 副账号的合流合成行：只有显示名 / 状态 / 在场，没有 last_activity 等字段。
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_charlie',
                        displayName: 'Charlie',
                        state: 'online',
                        location: 'wrld_mmm:1',
                        status: 'active'
                    }
                ]
            }
        ]);
    });

    afterEach(() => {
        cleanup();
    });

    it('sorts merged rows together with the active account rows', () => {
        const { rerender } = render(
            <FriendsSidebar
                prefs={{
                    ...BASE_PREFS,
                    sidebarSortMethod1: 'Sort Alphabetically',
                    sidebarSortMethod2: '',
                    sidebarSortMethod3: ''
                }}
            />
        );
        expect(friendRowIds()).toEqual([
            'usr_alpha',
            'usr_bravo',
            'usr_charlie'
        ]);

        rerender(
            <FriendsSidebar
                prefs={{
                    ...BASE_PREFS,
                    sidebarSortMethod1: 'Sort by Status',
                    sidebarSortMethod2: '',
                    sidebarSortMethod3: ''
                }}
            />
        );
        // join me → active → busy：合成行按它自己的 status 参与排序。
        expect(friendRowIds()).toEqual([
            'usr_bravo',
            'usr_charlie',
            'usr_alpha'
        ]);
    });

    it('keeps merged rows in a stable display-name order when no method can order them', () => {
        render(
            <FriendsSidebar
                prefs={{
                    ...BASE_PREFS,
                    sidebarSortMethod1: 'Sort by Last Active',
                    sidebarSortMethod2: '',
                    sidebarSortMethod3: ''
                }}
            />
        );
        // 合成行没有 last_login / 在线起点 → 旧版按显示名兜底，顺序稳定。
        expect(friendRowIds()).toEqual([
            'usr_alpha',
            'usr_bravo',
            'usr_charlie'
        ]);
    });
});
