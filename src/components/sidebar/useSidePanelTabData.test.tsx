// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import type { AccountRecord } from '@/shared/accounts/identity';
import type { SidebarTabLayout } from '@/shared/utils/sidebarTabLayout';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { useSidebarTabStore } from '@/state/sidebarTabStore';
import { onlinePresence } from '@/test/presenceFixtures';

import type { SidePanelPreferences } from './side-panel/sidePanelTypes';
import { useSidePanelTabData } from './useSidePanelTabData';

// 群组房间 tab 的数据源与本用例无关（它自己走多账号范围解析）。
vi.mock(
    '@/components/sidebar/group-instances/useVisibleGroupInstances',
    () => ({
        useVisibleGroupInstances: () => ({ instances: [] })
    })
);

const PREFS: SidePanelPreferences = {
    isHideFriendsInSameInstance: false,
    isSameInstanceAboveFavorites: false,
    isSidebarDivideByFriendGroup: false,
    sidebarFavoriteGroupOrder: [],
    sidebarFavoriteGroups: [],
    sidebarGroupByInstance: false,
    sidebarCompactRows: false,
    sidebarSortMethod1: '',
    sidebarSortMethod2: '',
    sidebarSortMethod3: ''
};

const TAB_LAYOUT: SidebarTabLayout = [
    {
        id: 'friends',
        type: 'system',
        systemTab: 'friends',
        icon: 'lucide:UserRound',
        visible: true
    },
    {
        id: 'fav-collection',
        type: 'favoriteCollection',
        name: 'Fav',
        icon: 'lucide:Star',
        visible: true,
        sourceGroupKeys: ['group-1']
    }
];

function richFriend(id: string): FriendRecord {
    return {
        id,
        displayName: id,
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

function accountRecord(userId: string): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: 1,
        feedCount: 1,
        unreadNotificationCount: 0
    };
}

function seedActiveRoster(friendIds: string[]) {
    const friendsById: FriendRosterById = Object.fromEntries(
        friendIds.map((id) => [id, richFriend(id)])
    );
    useFriendRosterStore.setState({
        currentUserId: 'usr_self',
        loadStatus: 'ready',
        friendsById,
        onlineIds: friendIds,
        activeIds: [],
        offlineIds: [],
        orderedFriendIds: friendIds
    });
}

function seedRegistry(userIds: string[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: userIds.map(accountRecord),
        identities: [],
        order: userIds
    });
}

function renderTabData() {
    return renderHook(() =>
        useSidePanelTabData({
            activeTab: 'friends',
            prefs: PREFS,
            setActiveTab: () => undefined
        })
    );
}

function tabItem(
    result: { current: ReturnType<typeof useSidePanelTabData> },
    value: string
) {
    return result.current.tabItems.find((item) => item.value === value);
}

describe('useSidePanelTabData', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useFavoriteStore.setState({
            favoriteFriendGroups: [],
            localFriendFavoriteGroups: [],
            groupedFavoriteFriendIdsByGroupKey: {
                'group-1': ['usr_a', 'usr_b']
            },
            localFriendFavorites: {}
        });
        useSidebarTabStore.setState({ tabLayout: TAB_LAYOUT });
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useMultiAccountStore.getState().resetMultiAccountSettings();
    });

    it('counts the active roster for a single account', () => {
        seedActiveRoster(['usr_a']);
        seedRegistry(['usr_self']);

        const { result } = renderTabData();

        expect(tabItem(result, 'friends')?.railCountLabel).toBe('1');
        expect(tabItem(result, 'friends')?.title).toBe(
            'side_panel.friends 1/1'
        );
        // 收藏集合只与活跃账号名册求交集。
        expect(tabItem(result, 'fav-collection')?.railCountLabel).toBe('1');
    });

    it('counts the merged roster in the merged view', () => {
        seedActiveRoster(['usr_a']);
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_b', displayName: 'B', state: 'online' }
                ]
            }
        ]);

        const { result } = renderTabData();

        // rail 数字与下方合并列表同源：好友 tab 2/2，收藏集合两个都在。
        expect(tabItem(result, 'friends')?.railCountLabel).toBe('2');
        expect(tabItem(result, 'friends')?.title).toBe(
            'side_panel.friends 2/2'
        );
        expect(tabItem(result, 'fav-collection')?.railCountLabel).toBe('2');
    });

    it('counts only the focused account roster while focused', () => {
        seedActiveRoster(['usr_a']);
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_b', displayName: 'B', state: 'online' }
                ]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderTabData();

        // 聚焦态只看聚焦账号自己的名册：活跃账号的 usr_a 不计入。
        expect(tabItem(result, 'friends')?.railCountLabel).toBe('1');
        expect(tabItem(result, 'friends')?.title).toBe(
            'side_panel.friends 1/1'
        );
        expect(tabItem(result, 'fav-collection')?.railCountLabel).toBe('1');
    });
});
