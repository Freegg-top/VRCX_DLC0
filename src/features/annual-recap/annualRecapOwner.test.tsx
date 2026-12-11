// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AnnualRecapView } from '@/platform/tauri/bindings';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    resolveAnnualRecapOwnerUserId,
    useAnnualRecapOwnerProfile,
    useAnnualRecapOwnerUserId
} from './annualRecapOwner';
import { useAnnualRecapStore } from './annualRecapStore';

function signIn(userId: string | null) {
    useRuntimeStore.getState().setAuthBootstrap({
        currentUserId: userId,
        currentUserDisplayName: userId ? `Session ${userId}` : '',
        currentUserSnapshot: null
    });
}

function account(userId: string, displayName: string): AccountRecord {
    return {
        userId,
        displayName,
        username: userId,
        avatarUrl: `https://example.test/${userId}.png`,
        session: 'offline',
        friendCount: 0,
        feedCount: 0,
        unreadNotificationCount: 0
    };
}

describe('resolveAnnualRecapOwnerUserId', () => {
    it('uses the focused account when one is focused', () => {
        expect(
            resolveAnnualRecapOwnerUserId({
                multiAccountUi: true,
                focusedUserId: 'usr_focused',
                sessionUserId: 'usr_session'
            })
        ).toBe('usr_focused');
    });

    it('keeps the focused account even when it is the session account', () => {
        expect(
            resolveAnnualRecapOwnerUserId({
                multiAccountUi: true,
                focusedUserId: 'usr_session',
                sessionUserId: 'usr_session'
            })
        ).toBe('usr_session');
    });

    it('has no owner in the merged view', () => {
        expect(
            resolveAnnualRecapOwnerUserId({
                multiAccountUi: true,
                focusedUserId: null,
                sessionUserId: 'usr_session'
            })
        ).toBe('');
    });

    it('falls back to the session account for single-account users', () => {
        expect(
            resolveAnnualRecapOwnerUserId({
                multiAccountUi: false,
                focusedUserId: null,
                sessionUserId: 'usr_session'
            })
        ).toBe('usr_session');
    });

    it('ignores a stale focus when multi-account UI is hidden', () => {
        expect(
            resolveAnnualRecapOwnerUserId({
                multiAccountUi: false,
                focusedUserId: 'usr_focused',
                sessionUserId: 'usr_session'
            })
        ).toBe('usr_session');
    });

    it('is empty when nobody is signed in', () => {
        expect(
            resolveAnnualRecapOwnerUserId({
                multiAccountUi: false,
                focusedUserId: null,
                sessionUserId: null
            })
        ).toBe('');
    });

    it('normalizes blank ids', () => {
        expect(
            resolveAnnualRecapOwnerUserId({
                multiAccountUi: true,
                focusedUserId: '   ',
                sessionUserId: 'usr_session'
            })
        ).toBe('');
    });
});

describe('useAnnualRecapOwnerUserId', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        signIn('usr_session');
    });

    afterEach(() => {
        resetOwnerScopeStores();
        signIn(null);
    });

    it('follows the focused account', () => {
        seedOwnerScopeAccounts(['usr_session', 'usr_a', 'usr_b']);
        focusOwnerScopeAccount('usr_a');

        const { result } = renderHook(() => useAnnualRecapOwnerUserId());
        expect(result.current).toBe('usr_a');

        act(() => {
            focusOwnerScopeAccount('usr_b');
        });
        expect(result.current).toBe('usr_b');
    });

    it('falls back to the session account when nothing is focused', () => {
        seedOwnerScopeAccounts(['usr_session']);

        const { result } = renderHook(() => useAnnualRecapOwnerUserId());
        expect(result.current).toBe('usr_session');
    });

    it('has no owner in the merged view', () => {
        seedOwnerScopeAccounts(['usr_session', 'usr_a']);

        const { result } = renderHook(() => useAnnualRecapOwnerUserId());
        expect(result.current).toBe('');

        act(() => {
            focusOwnerScopeAccount('usr_a');
        });
        expect(result.current).toBe('usr_a');

        act(() => {
            focusOwnerScopeAccount(null);
        });
        expect(result.current).toBe('');
    });

    it('falls back to the session account when the master toggle is off', () => {
        seedOwnerScopeAccounts(['usr_session', 'usr_a']);
        focusOwnerScopeAccount('usr_a');
        useMultiAccountStore.getState().setEnabled(false);

        const { result } = renderHook(() => useAnnualRecapOwnerUserId());
        expect(result.current).toBe('usr_session');
    });
});

describe('useAnnualRecapOwnerProfile', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        signIn('usr_session');
        useAnnualRecapStore.getState().reset();
    });

    afterEach(() => {
        resetOwnerScopeStores();
        signIn(null);
        useAnnualRecapStore.getState().reset();
    });

    it('describes the account the loaded data belongs to', () => {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [
                account('usr_session', 'Session Account'),
                account('usr_a', 'Focused Account')
            ],
            identities: [],
            order: ['usr_session', 'usr_a']
        });
        useAnnualRecapStore
            .getState()
            .finishLoading('usr_a', { year: 2026 } as AnnualRecapView);

        const { result } = renderHook(() => useAnnualRecapOwnerProfile());
        expect(result.current.userId).toBe('usr_a');
        expect(result.current.displayName).toBe('Focused Account');
        expect(result.current.avatarUrl).toBe('https://example.test/usr_a.png');
    });

    it('keeps naming the data owner after the focus moves away', () => {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [
                account('usr_session', 'Session Account'),
                account('usr_a', 'Focused Account'),
                account('usr_b', 'Other Account')
            ],
            identities: [],
            order: ['usr_session', 'usr_a', 'usr_b']
        });
        useAnnualRecapStore
            .getState()
            .finishLoading('usr_a', { year: 2026 } as AnnualRecapView);
        focusOwnerScopeAccount('usr_b');

        const { result } = renderHook(() => useAnnualRecapOwnerProfile());
        expect(result.current.displayName).toBe('Focused Account');
    });

    it('prefers the live session profile for the session account', () => {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [account('usr_session', 'Registry Name')],
            identities: [],
            order: ['usr_session']
        });
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_session',
            currentUserDisplayName: 'Live Name',
            currentUserSnapshot: {
                id: 'usr_session',
                displayName: 'Snapshot Name',
                iconUrl: 'https://example.test/live.png'
            }
        });
        useAnnualRecapStore
            .getState()
            .finishLoading('usr_session', { year: 2026 } as AnnualRecapView);

        const { result } = renderHook(() => useAnnualRecapOwnerProfile());
        expect(result.current.displayName).toBe('Snapshot Name');
        expect(result.current.avatarUrl).toBe('https://example.test/live.png');
    });

    it('is empty before anything is loaded', () => {
        const { result } = renderHook(() => useAnnualRecapOwnerProfile());
        expect(result.current.userId).toBe('');
        expect(result.current.account).toBeNull();
    });
});
