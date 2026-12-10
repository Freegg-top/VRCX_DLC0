// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    AccountBoundActionsHint,
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from './accountBoundActionLock';

function LockProbe() {
    const { locked, lockHint } = useAccountBoundActionLock();
    return (
        <div>
            <span data-testid="locked">{String(locked)}</span>
            <span data-testid="hint">{lockHint}</span>
            <AccountBoundActionsHint locked={locked} />
            <AccountBoundActionTooltip locked={locked}>
                <button type="button" disabled={locked}>
                    action
                </button>
            </AccountBoundActionTooltip>
        </div>
    );
}

describe('accountBoundActionLock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('renders no hint and no tooltip wrapper for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(<LockProbe />);

        expect(screen.getByTestId('locked').textContent).toBe('false');
        expect(screen.getByTestId('hint').textContent).toBe('');
        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).toBeNull();
        expect(
            screen
                .getByRole('button', { name: 'action' })
                .hasAttribute('disabled')
        ).toBe(false);
    });

    it('locks and explains in the aggregate view of a multi-account user', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<LockProbe />);

        expect(screen.getByTestId('locked').textContent).toBe('true');
        expect(screen.getByTestId('hint').textContent).toBe(
            'accounts.aggregate.actions_locked'
        );
        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();
        expect(
            screen
                .getByRole('button', { name: 'action' })
                .hasAttribute('disabled')
        ).toBe(true);
    });

    it('unlocks while an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<LockProbe />);

        expect(screen.getByTestId('locked').textContent).toBe('false');
        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).toBeNull();
    });

    it('never locks when the master toggle is off', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useMultiAccountStore.getState().setEnabled(false);

        render(<LockProbe />);

        expect(screen.getByTestId('locked').textContent).toBe('false');
    });
});
