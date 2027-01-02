// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const demoMocks = vi.hoisted(() => ({
    enterDemoAccountWithFeedback: vi.fn(() => Promise.resolve(true))
}));

vi.mock('@/services/demoAccountService', () => ({
    enterDemoAccountWithFeedback: demoMocks.enterDemoAccountWithFeedback
}));

import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { NoAccountsWelcome, useHasNoSavedAccounts } from './NoAccountsWelcome';

function record(userId: string): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null
    };
}

function seedRegistry(accounts: AccountRecord[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts,
        identities: accounts.map((account, index) => ({
            userId: account.userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: account.userId.slice(0, 2),
            abbreviationKind: 'latin' as const
        })),
        order: accounts.map((account) => account.userId)
    });
}

function setCurrentUser(userId: string | null) {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

function WelcomeProbe() {
    return (
        <span data-testid="welcome-probe">
            {useHasNoSavedAccounts() ? 'yes' : 'no'}
        </span>
    );
}

describe('useHasNoSavedAccounts', () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useRuntimeStore.getState().resetRuntimeState();
    });

    it('is false before the registry is hydrated', () => {
        const { getByTestId } = render(<WelcomeProbe />);
        expect(getByTestId('welcome-probe').textContent).toBe('no');
    });

    it('is true when the registry is hydrated with no accounts', () => {
        seedRegistry([]);
        const { getByTestId } = render(<WelcomeProbe />);
        expect(getByTestId('welcome-probe').textContent).toBe('yes');
    });

    it('is true when only the demo account exists and nobody is signed in', () => {
        seedRegistry([record('usr_demo_0001')]);
        const { getByTestId } = render(<WelcomeProbe />);
        expect(getByTestId('welcome-probe').textContent).toBe('yes');
    });

    it('is false while the demo account is active', () => {
        seedRegistry([record('usr_demo_0001')]);
        setCurrentUser('usr_demo_0001');
        const { getByTestId } = render(<WelcomeProbe />);
        expect(getByTestId('welcome-probe').textContent).toBe('no');
    });

    it('is false when a real account is saved alongside the demo account', () => {
        seedRegistry([record('usr_demo_0001'), record('usr_real')]);
        setCurrentUser(null);
        const { getByTestId } = render(<WelcomeProbe />);
        expect(getByTestId('welcome-probe').textContent).toBe('no');
    });
});

describe('NoAccountsWelcome', () => {
    beforeEach(() => {
        demoMocks.enterDemoAccountWithFeedback.mockClear();
        demoMocks.enterDemoAccountWithFeedback.mockResolvedValue(true);
        useAccountAddDialogStore.setState({ open: false, prefill: null });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it('offers the add-account action and opens its dialog', () => {
        render(<NoAccountsWelcome />);

        fireEvent.click(screen.getByText('accounts.welcome.add_account'));

        expect(useAccountAddDialogStore.getState().open).toBe(true);
    });

    it('hides the demo account action when the build flag is off', () => {
        render(<NoAccountsWelcome />);

        expect(
            document.querySelector('[data-account-welcome-demo]')
        ).toBeNull();
    });

    it('offers the demo account action next to add account in internal builds', async () => {
        vi.resetModules();
        vi.stubEnv('VITE_DEMO_ACCOUNT', '1');
        const { NoAccountsWelcome: InternalNoAccountsWelcome } =
            await import('./NoAccountsWelcome');
        render(<InternalNoAccountsWelcome />);

        const demoButton = document.querySelector(
            '[data-account-welcome-demo]'
        ) as HTMLButtonElement | null;
        expect(demoButton).not.toBeNull();
        expect(demoButton?.textContent).toContain('accounts.welcome.try_demo');

        fireEvent.click(demoButton as HTMLButtonElement);

        await waitFor(() => {
            expect(
                demoMocks.enterDemoAccountWithFeedback
            ).toHaveBeenCalledTimes(1);
        });
    });
});
