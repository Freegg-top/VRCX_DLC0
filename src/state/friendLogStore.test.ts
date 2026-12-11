// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    friendLogPendingMatchesScope,
    isFriendLogDotActive,
    useFriendLogDotActive,
    useFriendLogStore
} from './friendLogStore';

function setActiveUser(userId: string) {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

beforeEach(() => {
    resetOwnerScopeStores();
    useFriendLogStore.setState({ revision: 0, pendingOwnerUserIds: [] });
    usePreferencesStore.setState({ friendLogNotificationDot: true });
    setActiveUser('usr_self');
});

afterEach(() => {
    cleanup();
    resetOwnerScopeStores();
});

describe('friendLogPendingMatchesScope', () => {
    it('stays dark without any pending account', () => {
        expect(friendLogPendingMatchesScope([], ['usr_self'], 'usr_self')).toBe(
            false
        );
    });

    it('only counts the active account when no scope is passed', () => {
        expect(
            friendLogPendingMatchesScope(['usr_other'], null, 'usr_self')
        ).toBe(false);
        expect(
            friendLogPendingMatchesScope(['usr_self'], null, 'usr_self')
        ).toBe(true);
        expect(friendLogPendingMatchesScope(['usr_self'], null, '')).toBe(
            false
        );
    });

    it('only counts the focused account in a focused scope', () => {
        expect(
            friendLogPendingMatchesScope(
                ['usr_self'],
                ['usr_other'],
                'usr_self'
            )
        ).toBe(false);
        expect(
            friendLogPendingMatchesScope(
                ['usr_other'],
                ['usr_other'],
                'usr_self'
            )
        ).toBe(true);
    });

    it('counts any account of the merged scope', () => {
        expect(
            friendLogPendingMatchesScope(
                ['usr_other'],
                ['usr_self', 'usr_other'],
                'usr_self'
            )
        ).toBe(true);
        expect(
            friendLogPendingMatchesScope(
                ['usr_removed'],
                ['usr_self', 'usr_other'],
                'usr_self'
            )
        ).toBe(false);
    });
});

describe('friendLogStore pending owners', () => {
    it('records an owner once and clears only the acknowledged owners', () => {
        const store = useFriendLogStore.getState();
        store.markOwnerPending('usr_self');
        store.markOwnerPending('usr_self');
        store.markOwnerPending('usr_other');
        store.markOwnerPending('   ');

        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self',
            'usr_other'
        ]);

        expect(
            useFriendLogStore.getState().clearPendingOwners(['usr_other'])
        ).toEqual(['usr_other']);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self'
        ]);
        expect(
            useFriendLogStore.getState().clearPendingOwners(['usr_missing'])
        ).toEqual([]);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self'
        ]);
    });

    it('clears everything on demand and reports what it dropped', () => {
        useFriendLogStore.getState().markOwnerPending('usr_self');
        useFriendLogStore.getState().markOwnerPending('usr_other');

        expect(useFriendLogStore.getState().clearAllPendingOwners()).toEqual([
            'usr_self',
            'usr_other'
        ]);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([]);
    });
});

describe('friend log notification dot by view scope', () => {
    it('keeps the dot off when a non-focused account changes', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        act(() => {
            useFriendLogStore.getState().markOwnerPending('usr_self');
        });

        const { result } = renderHook(() => useFriendLogDotActive());

        expect(result.current).toBe(false);
        expect(isFriendLogDotActive()).toBe(false);
    });

    it('lights the dot for the focused account and for the merged view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        act(() => {
            useFriendLogStore.getState().markOwnerPending('usr_other');
        });

        const merged = renderHook(() => useFriendLogDotActive());
        expect(merged.result.current).toBe(true);

        act(() => {
            focusOwnerScopeAccount('usr_other');
        });
        expect(merged.result.current).toBe(true);

        act(() => {
            focusOwnerScopeAccount('usr_self');
        });
        expect(merged.result.current).toBe(false);
    });

    it('recomputes for the new scope on focus switch without dropping other accounts', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');
        act(() => {
            useFriendLogStore.getState().markOwnerPending('usr_other');
        });

        const { result } = renderHook(() => useFriendLogDotActive());
        expect(result.current).toBe(false);

        // 切到聚合：别的账号的待读还在，按新范围重新求值即可。
        act(() => {
            focusOwnerScopeAccount(null);
        });
        expect(result.current).toBe(true);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_other'
        ]);
    });

    it('follows the active account for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);
        act(() => {
            useFriendLogStore.getState().markOwnerPending('usr_other');
        });

        const { result } = renderHook(() => useFriendLogDotActive());
        expect(result.current).toBe(false);

        act(() => {
            useFriendLogStore.getState().markOwnerPending('usr_self');
        });
        expect(result.current).toBe(true);
    });

    it('stays dark while the dot setting is off', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        act(() => {
            useFriendLogStore.getState().markOwnerPending('usr_other');
            usePreferencesStore.setState({ friendLogNotificationDot: false });
        });

        const { result } = renderHook(() => useFriendLogDotActive());

        expect(result.current).toBe(false);
        expect(isFriendLogDotActive()).toBe(false);
    });
});
