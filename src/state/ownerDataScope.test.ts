import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { getOwnerDataScope } from './ownerDataScope';

describe('getOwnerDataScope', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('resolves null for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);

        expect(getOwnerDataScope()).toBeNull();
    });

    it('resolves null before the registry is hydrated', () => {
        expect(getOwnerDataScope()).toBeNull();
    });

    it('resolves every account for the merged view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other', 'usr_third']);

        expect(getOwnerDataScope()).toEqual([
            'usr_self',
            'usr_other',
            'usr_third'
        ]);
    });

    it('resolves the focused account', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        expect(getOwnerDataScope()).toEqual(['usr_other']);
    });

    it('resolves null when the master toggle is off', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useMultiAccountStore.getState().setEnabled(false);

        expect(getOwnerDataScope()).toBeNull();
    });
});
