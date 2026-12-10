// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    isAccountBoundActionsLocked,
    useAccountBoundActionLockReason,
    useAccountBoundActionsLocked
} from './aggregateActionPolicy';

describe('account bound action policy (store bound)', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('never locks single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);

        expect(isAccountBoundActionsLocked()).toBe(false);
        const { result } = renderHook(() => ({
            locked: useAccountBoundActionsLocked(),
            reason: useAccountBoundActionLockReason()
        }));
        expect(result.current.locked).toBe(false);
        expect(result.current.reason).toBeNull();
    });

    it('never locks before the registry is hydrated', () => {
        expect(isAccountBoundActionsLocked()).toBe(false);
    });

    it('locks the aggregate view of a multi-account user', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        expect(isAccountBoundActionsLocked()).toBe(true);
        const { result } = renderHook(() => ({
            locked: useAccountBoundActionsLocked(),
            reason: useAccountBoundActionLockReason()
        }));
        expect(result.current.locked).toBe(true);
        expect(result.current.reason).toBe('aggregate');
    });

    it('unlocks as soon as an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        expect(isAccountBoundActionsLocked()).toBe(false);
        const { result } = renderHook(() => useAccountBoundActionsLocked());
        expect(result.current).toBe(false);
    });

    it('locks again when the merged view is restored', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        focusOwnerScopeAccount(null);

        expect(isAccountBoundActionsLocked()).toBe(true);
    });

    it('never locks when the master toggle is off', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useMultiAccountStore.getState().setEnabled(false);

        expect(isAccountBoundActionsLocked()).toBe(false);
        const { result } = renderHook(() => useAccountBoundActionsLocked());
        expect(result.current).toBe(false);
    });
});
