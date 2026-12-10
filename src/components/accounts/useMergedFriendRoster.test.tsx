// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { onlinePresence } from '@/test/presenceFixtures';

import {
    buildMergedFriendRoster,
    useMergedFriendRoster,
    type MergedRosterActiveSource
} from './useMergedFriendRoster';

function richFriend(id: string, displayName: string): FriendRecord {
    return {
        id,
        displayName,
        username: id,
        tags: ['system_trust_basic'],
        developerType: '',
        last_platform: 'standalonewindows',
        iconUrl: `https://example.test/${id}.png`,
        status: 'active',
        $presence: onlinePresence(),
        $trustLevel: 'Trusted User',
        $friendNumber: 1,
        $trustClass: 'trust-basic',
        $trustSortNum: 1,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: 'standalonewindows'
    };
}

function activeSource(
    friendIds: string[],
    { activeUserId = 'usr_self' }: { activeUserId?: string | null } = {}
): MergedRosterActiveSource {
    const friendsById: FriendRosterById = Object.fromEntries(
        friendIds.map((id) => [id, richFriend(id, `rich_${id}`)])
    );
    return {
        activeUserId,
        friendsById,
        onlineIds: friendIds,
        activeIds: [],
        offlineIds: [],
        orderedFriendIds: friendIds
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

function seedRegistry(userIds: string[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: userIds.map(accountRecord),
        identities: userIds.map((userId, index) => ({
            userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: userId.slice(0, 2).toUpperCase(),
            abbreviationKind: 'latin' as const
        })),
        order: userIds
    });
}

describe('buildMergedFriendRoster', () => {
    it('keeps the rich active row for a shared friend and lists every owner', () => {
        const source = activeSource(['usr_shared']);

        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            friendEntriesByOwner: {
                usr_other: [{ userId: 'usr_shared', displayName: 'snapshot' }]
            },
            focusedUserId: null
        });

        // 去重：只出一行，且保留活跃账号的富字段。
        expect(merged.orderedFriendIds).toEqual(['usr_shared']);
        expect(merged.friendsById.usr_shared).toBe(
            source.friendsById.usr_shared
        );
        expect(merged.ownersByFriendId?.usr_shared).toEqual([
            'usr_self',
            'usr_other'
        ]);
        expect(merged.isMerged).toBe(true);
    });

    it('synthesizes an offline row for a friend only other accounts own', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_shared']),
            accountOrder: ['usr_self', 'usr_other'],
            friendEntriesByOwner: {
                usr_other: [
                    { userId: 'usr_shared', displayName: 'shared' },
                    { userId: 'usr_only_other', displayName: 'Only Other' }
                ]
            },
            focusedUserId: null
        });

        const row = merged.friendsById.usr_only_other;
        expect(row.displayName).toBe('Only Other');
        // 没有实时状态 → 兜底离线，且无头像 / 无位置。
        expect(row.$presence).toEqual({ kind: 'offline' });
        expect(row.iconUrl).toBeUndefined();
        expect(merged.onlineIds).toEqual(['usr_shared']);
        expect(merged.offlineIds).toEqual(['usr_only_other']);
        expect(merged.orderedFriendIds).toEqual([
            'usr_shared',
            'usr_only_other'
        ]);
        expect(merged.ownersByFriendId?.usr_only_other).toEqual(['usr_other']);
    });

    it('counts the union of every account roster', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_a']),
            accountOrder: ['usr_self', 'usr_other', 'usr_third'],
            friendEntriesByOwner: {
                usr_other: [
                    { userId: 'usr_a', displayName: 'a' },
                    { userId: 'usr_b', displayName: 'b' }
                ],
                usr_third: [
                    { userId: 'usr_b', displayName: 'b' },
                    { userId: 'usr_c', displayName: 'c' }
                ]
            },
            focusedUserId: null
        });

        // 三人：活跃 1 + 其他账号独有 2（usr_b 被两个非活跃账号共有，仍只一行）。
        expect(Object.keys(merged.friendsById).sort()).toEqual([
            'usr_a',
            'usr_b',
            'usr_c'
        ]);
        expect(merged.ownersByFriendId?.usr_b).toEqual([
            'usr_other',
            'usr_third'
        ]);
    });

    it('keeps only the focused account roster when a warm account is focused', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_a']),
            accountOrder: ['usr_self', 'usr_other'],
            friendEntriesByOwner: {
                usr_other: [
                    { userId: 'usr_a', displayName: 'a' },
                    { userId: 'usr_b', displayName: 'b' }
                ]
            },
            focusedUserId: 'usr_other'
        });

        expect(merged.orderedFriendIds).toEqual(['usr_a', 'usr_b']);
        expect(merged.isMerged).toBe(false);
        // 聚焦态不显示纹章：不下发归属。
        expect(merged.ownersByFriendId).toBeNull();
    });

    it('returns the untouched source for a single account', () => {
        const source = activeSource(['usr_a']);

        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self'],
            friendEntriesByOwner: {
                usr_other: [{ userId: 'usr_b', displayName: 'b' }]
            },
            focusedUserId: null
        });

        expect(merged.friendsById).toBe(source.friendsById);
        expect(merged.onlineIds).toBe(source.onlineIds);
        expect(merged.offlineIds).toBe(source.offlineIds);
        expect(merged.orderedFriendIds).toBe(source.orderedFriendIds);
        expect(merged.ownersByFriendId).toBeNull();
        expect(merged.isMerged).toBe(false);
    });

    it('returns the untouched source while the active account is focused', () => {
        const source = activeSource(['usr_a']);

        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            friendEntriesByOwner: {
                usr_other: [{ userId: 'usr_b', displayName: 'b' }]
            },
            focusedUserId: 'usr_self'
        });

        expect(merged.friendsById).toBe(source.friendsById);
        expect(merged.orderedFriendIds).toBe(source.orderedFriendIds);
        expect(merged.ownersByFriendId).toBeNull();
        expect(merged.isMerged).toBe(false);
    });

    it('ignores owners that left the account registry', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_a']),
            accountOrder: ['usr_self', 'usr_other'],
            friendEntriesByOwner: {
                usr_removed: [{ userId: 'usr_ghost', displayName: 'ghost' }]
            },
            focusedUserId: null
        });

        expect(merged.orderedFriendIds).toEqual(['usr_a']);
    });

    it('skips the active account snapshot so stale rows cannot reappear', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_a']),
            accountOrder: ['usr_self', 'usr_other'],
            friendEntriesByOwner: {
                usr_self: [{ userId: 'usr_deleted', displayName: 'deleted' }],
                usr_other: [{ userId: 'usr_b', displayName: 'b' }]
            },
            focusedUserId: null
        });

        expect(merged.orderedFriendIds).toEqual(['usr_a', 'usr_b']);
    });
});

describe('useMergedFriendRoster', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
    });

    it('merges the registry rosters in the merged view', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useAccountRegistryStore.getState().setFriendEntriesByOwner({
            usr_other: [{ userId: 'usr_b', displayName: 'B' }]
        });
        const source = activeSource(['usr_a']);

        const { result } = renderHook(() => useMergedFriendRoster(source));

        expect(result.current.isMerged).toBe(true);
        expect(result.current.orderedFriendIds).toEqual(['usr_a', 'usr_b']);
        expect(result.current.ownersByFriendId?.usr_b).toEqual(['usr_other']);
    });

    it('falls back to the active roster while an account is focused', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useAccountRegistryStore.getState().setFriendEntriesByOwner({
            usr_other: [{ userId: 'usr_b', displayName: 'B' }]
        });
        useAccountScopeStore.getState().setFocusedUserId('usr_self');
        const source = activeSource(['usr_a']);

        const { result } = renderHook(() => useMergedFriendRoster(source));

        expect(result.current.isMerged).toBe(false);
        expect(result.current.friendsById).toBe(source.friendsById);
        expect(result.current.ownersByFriendId).toBeNull();
    });
});
