// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { AccountBoundPageGate } from './AccountBoundPageGate';

function PageBody() {
    return <div data-testid="page-body">page body</div>;
}

describe('AccountBoundPageGate', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('renders the page for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(
            <AccountBoundPageGate>
                <PageBody />
            </AccountBoundPageGate>
        );

        expect(screen.getByTestId('page-body')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });

    it('locks the page in the aggregate view and offers account quick select', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(
            <AccountBoundPageGate>
                <PageBody />
            </AccountBoundPageGate>
        );

        expect(screen.queryByTestId('page-body')).toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        expect(
            document.querySelectorAll('[data-account-bound-page-account]')
        ).toHaveLength(2);
    });

    it('focuses the clicked account and renders the page immediately', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(
            <AccountBoundPageGate>
                <PageBody />
            </AccountBoundPageGate>
        );

        const otherAccount = document.querySelector<HTMLButtonElement>(
            '[data-account-bound-page-account="usr_other"]'
        );
        expect(otherAccount).not.toBeNull();
        fireEvent.click(otherAccount as HTMLButtonElement);

        expect(useAccountScopeStore.getState().focusedUserId).toBe('usr_other');
        expect(screen.getByTestId('page-body')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });

    it('renders the page while an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(
            <AccountBoundPageGate>
                <PageBody />
            </AccountBoundPageGate>
        );

        expect(screen.getByTestId('page-body')).not.toBeNull();
    });

    it('never locks when the master toggle is off', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useMultiAccountStore.getState().setEnabled(false);

        render(
            <AccountBoundPageGate>
                <PageBody />
            </AccountBoundPageGate>
        );

        expect(screen.getByTestId('page-body')).not.toBeNull();
    });
});
