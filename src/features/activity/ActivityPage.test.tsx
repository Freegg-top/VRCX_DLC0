// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

const mocks = vi.hoisted(() => ({
    impl: vi.fn()
}));

vi.mock('./ActivityPageImpl', () => ({
    ActivityPageImpl: () => {
        mocks.impl();
        return <div data-testid="activity-impl" />;
    }
}));

import { ActivityPage } from './ActivityPage';

function seedAccounts(focusedUserId: string | null) {
    useMultiAccountStore.setState({ enabled: true });
    useAccountRegistryStore.setState({
        accounts: [
            {
                userId: 'usr_self',
                displayName: 'Self',
                username: 'self',
                avatarUrl: null,
                session: 'active',
                friendCount: 0,
                feedCount: 0,
                unreadNotificationCount: 0
            },
            {
                userId: 'usr_other',
                displayName: 'Other',
                username: 'other',
                avatarUrl: null,
                session: 'active',
                friendCount: 0,
                feedCount: 0,
                unreadNotificationCount: 0
            }
        ] as never,
        order: ['usr_self', 'usr_other'],
        identitiesById: {}
    });
    useAccountScopeStore.setState({ focusedUserId });
}

describe('ActivityPage account gate', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({
            accounts: [],
            order: [],
            identitiesById: {}
        });
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    afterEach(cleanup);

    it('does not mount the page body in aggregate mode', () => {
        seedAccounts(null);

        render(<ActivityPage />);

        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        expect(mocks.impl).not.toHaveBeenCalled();
    });

    it('mounts the page body when an account is focused', async () => {
        seedAccounts('usr_other');

        render(<ActivityPage />);

        expect(await screen.findByTestId('activity-impl')).not.toBeNull();
    });

    it('mounts the page body for single-account users', async () => {
        render(<ActivityPage />);

        expect(await screen.findByTestId('activity-impl')).not.toBeNull();
    });
});
