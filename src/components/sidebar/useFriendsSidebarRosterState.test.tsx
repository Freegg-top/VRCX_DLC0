// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { onlinePresence } from '@/test/presenceFixtures';

import { useFriendsSidebarRosterState } from './useFriendsSidebarRosterState';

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

function seedActiveRoster(loadStatus: 'idle' | 'running' | 'ready' | 'error') {
    const friendsById: FriendRosterById = { usr_a: richFriend('usr_a') };
    useFriendRosterStore.setState({
        currentUserId: 'usr_self',
        loadStatus,
        friendsById,
        onlineIds: ['usr_a'],
        activeIds: [],
        offlineIds: [],
        orderedFriendIds: ['usr_a']
    });
}

function seedRegistry(userIds: string[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: userIds.map(accountRecord),
        identities: [],
        order: userIds
    });
}

describe('useFriendsSidebarRosterState', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useMultiAccountStore.getState().resetMultiAccountSettings();
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useMultiAccountStore.getState().resetMultiAccountSettings();
    });

    it('keeps the active load status for a single account', () => {
        seedActiveRoster('running');
        seedRegistry(['usr_self']);

        const { result } = renderHook(() => useFriendsSidebarRosterState());

        expect(result.current.loadStatus).toBe('running');
        expect(result.current.scope).toBe('active');
    });

    it('keeps the active load status in the merged view', () => {
        seedActiveRoster('running');
        seedRegistry(['usr_self', 'usr_other']);

        const { result } = renderHook(() => useFriendsSidebarRosterState());

        expect(result.current.loadStatus).toBe('running');
        expect(result.current.scope).toBe('merged');
    });

    it('takes the focused account load status while a secondary account is focused', () => {
        seedActiveRoster('running');
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_b', displayName: 'B' }]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderHook(() => useFriendsSidebarRosterState());

        // 聚焦账号的行已经在内存里：不能再套活跃账号的「载入中」骨架条。
        expect(result.current.scope).toBe('focused');
        expect(result.current.loadStatus).toBe('ready');
        expect(result.current.orderedFriendIds).toEqual(['usr_b']);
    });

    it('keeps an empty scoped roster when the focused account has no slice', () => {
        seedActiveRoster('ready');
        seedRegistry(['usr_self', 'usr_other', 'usr_focused']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_b', displayName: 'B' }]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_focused');

        const { result } = renderHook(() => useFriendsSidebarRosterState());

        // 聚焦账号没有名册切片 → 空名册（不回退合流：合流会把别的账号的好友
        // 显示在聚焦账号名下）。加载态按「就绪」给，避免骨架屏一直转。
        expect(result.current.scope).toBe('focused');
        expect(result.current.loadStatus).toBe('ready');
        expect(result.current.orderedFriendIds).toEqual([]);
    });
});
