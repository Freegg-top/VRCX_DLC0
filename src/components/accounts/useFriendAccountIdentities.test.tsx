// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

import { useFriendAccountIdentities } from './useFriendAccountIdentities';

function record(userId: string): AccountRecord {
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

function seedRegistry(userIds: string[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: userIds.map(record),
        identities: userIds.map((userId, index) => ({
            userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: userId.slice(0, 2).toUpperCase(),
            abbreviationKind: 'latin' as const
        })),
        order: userIds
    });
}

/** 写入好友归属索引镜像（由 services/accountRegistryService 产出）。 */
function seedFriendOwners(owners: Record<string, string[]>) {
    useAccountRegistryStore.getState().setFriendOwnersByUserId(owners);
}

/** 活跃账号的内存名册：currentUserId + friendsById。 */
function seedActiveRoster(currentUserId: string | null, friendIds: string[]) {
    useFriendRosterStore.getState().setRosterSnapshot({
        currentUserId,
        friendsById: Object.fromEntries(
            friendIds.map((friendId) => [friendId, { id: friendId }])
        )
    });
}

describe('useFriendAccountIdentities', () => {
    beforeEach(() => {
        useFriendRosterStore.getState().resetRoster();
        useMultiAccountStore.getState().resetMultiAccountSettings();
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useFriendRosterStore.getState().resetRoster();
        useMultiAccountStore.getState().resetMultiAccountSettings();
    });

    it('resolves the real owners in the merged view', () => {
        seedRegistry(['usr_self', 'usr_other', 'usr_third']);
        seedFriendOwners({
            usr_friend: ['usr_other', 'usr_third'],
            usr_other_friend: ['usr_self']
        });

        const { result } = renderHook(() =>
            useFriendAccountIdentities('usr_friend')
        );

        // 按账号 order 保序，只返回真正拥有该好友的账号。
        expect(result.current.map((identity) => identity.userId)).toEqual([
            'usr_other',
            'usr_third'
        ]);
    });

    it('hides the sigils for a friend no account owns', () => {
        seedRegistry(['usr_self', 'usr_other']);
        seedFriendOwners({ usr_friend: ['usr_self'] });

        const { result } = renderHook(() =>
            useFriendAccountIdentities('usr_stranger')
        );

        expect(result.current).toEqual([]);
    });

    it('counts the active account from its in-memory roster', () => {
        seedRegistry(['usr_self', 'usr_other']);
        // 索引快照里没有活跃账号（凭据未落库 / 名册刚变化），内存名册里有。
        seedFriendOwners({ usr_friend: ['usr_other'] });
        seedActiveRoster('usr_self', ['usr_friend']);

        const { result } = renderHook(() =>
            useFriendAccountIdentities('usr_friend')
        );

        expect(result.current.map((identity) => identity.userId)).toEqual([
            'usr_self',
            'usr_other'
        ]);
    });

    it('trusts the in-memory roster over a stale index entry', () => {
        seedRegistry(['usr_self', 'usr_other']);
        // 索引快照仍认为活跃账号有该好友，但内存名册已移除 → 不显示错误归属。
        seedFriendOwners({ usr_friend: ['usr_self', 'usr_other'] });
        seedActiveRoster('usr_self', ['usr_someone_else']);

        const { result } = renderHook(() =>
            useFriendAccountIdentities('usr_friend')
        );

        expect(result.current.map((identity) => identity.userId)).toEqual([
            'usr_other'
        ]);
    });

    it('hides the sigils while an account is focused', () => {
        seedRegistry(['usr_self', 'usr_other']);
        seedFriendOwners({ usr_friend: ['usr_self', 'usr_other'] });
        useAccountScopeStore.getState().setFocusedUserId('usr_self');

        const { result } = renderHook(() =>
            useFriendAccountIdentities('usr_friend')
        );

        expect(result.current).toEqual([]);
    });

    it('hides the sigils for a single account', () => {
        seedRegistry(['usr_self']);
        seedFriendOwners({ usr_friend: ['usr_self'] });

        const { result } = renderHook(() =>
            useFriendAccountIdentities('usr_friend')
        );

        expect(result.current).toEqual([]);
    });

    it('hides the sigils when the multi-account master switch is off', () => {
        seedRegistry(['usr_self', 'usr_other']);
        seedFriendOwners({ usr_friend: ['usr_self', 'usr_other'] });
        useMultiAccountStore.getState().setEnabled(false);

        const { result } = renderHook(() =>
            useFriendAccountIdentities('usr_friend')
        );

        expect(result.current).toEqual([]);
    });

    it('hides the sigils without a friend id', () => {
        seedRegistry(['usr_self', 'usr_other']);
        seedFriendOwners({ usr_friend: ['usr_self', 'usr_other'] });

        const { result } = renderHook(() => useFriendAccountIdentities(null));

        expect(result.current).toEqual([]);
    });
});
