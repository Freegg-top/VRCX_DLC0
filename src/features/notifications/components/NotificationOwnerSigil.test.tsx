// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import { NotificationOwnerSigil } from './NotificationOwnerSigil';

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
        accountsById: {
            usr_other: {
                userId: 'usr_other',
                displayName: 'Other',
                username: 'other',
                avatarUrl: null,
                session: 'active',
                friendCount: 0,
                feedCount: 0,
                unreadNotificationCount: 0
            }
        } as never,
        identitiesById: {
            usr_other: {
                userId: 'usr_other',
                slot: 2,
                abbreviation: 'OT',
                abbreviationKind: 'latin'
            }
        } as never
    });
    useAccountScopeStore.setState({ focusedUserId });
    useVrcNotificationStore.setState({
        rowsByOwner: {
            usr_other: [{ id: 'not_1', type: 'friendRequest' }]
        } as never
    });
}

describe('NotificationOwnerSigil', () => {
    beforeEach(() => {
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({
            accounts: [],
            order: [],
            accountsById: {},
            identitiesById: {}
        });
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    afterEach(cleanup);

    it('shows which account will answer in aggregate mode', () => {
        seedAccounts(null);

        render(<NotificationOwnerSigil notificationId="not_1" />);

        expect(screen.getByRole('img', { name: 'Other' })).not.toBeNull();
    });

    it('renders nothing when an account is focused', () => {
        seedAccounts('usr_other');

        const { container } = render(
            <NotificationOwnerSigil notificationId="not_1" />
        );

        expect(container.innerHTML).toBe('');
    });

    it('renders nothing for single-account users', () => {
        const { container } = render(
            <NotificationOwnerSigil notificationId="not_1" />
        );

        expect(container.innerHTML).toBe('');
    });
});
