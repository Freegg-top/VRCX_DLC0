// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BrowseHistoryItemOutput } from '@/platform/tauri/bindings';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

const mocks = vi.hoisted(() => ({
    appBrowseHistoryQuery: vi.fn(),
    appBrowseHistoryDelete: vi.fn(),
    appBrowseHistoryClear: vi.fn(),
    toastAdd: vi.fn(),
    runtimeState: {
        auth: { currentUserId: 'usr_self' }
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appBrowseHistoryQuery: mocks.appBrowseHistoryQuery,
        appBrowseHistoryDelete: mocks.appBrowseHistoryDelete,
        appBrowseHistoryClear: mocks.appBrowseHistoryClear
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: Object.assign(
        <T,>(selector: (state: typeof mocks.runtimeState) => T): T =>
            selector(mocks.runtimeState),
        { getState: () => mocks.runtimeState }
    )
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: { confirm: unknown }) => T): T =>
        selector({ confirm: vi.fn().mockResolvedValue({ ok: true }) })
}));

import { BrowseHistoryPage } from './BrowseHistoryPage';

function item(): BrowseHistoryItemOutput {
    return {
        entityKind: 'user',
        entityId: 'usr_alice',
        title: 'Alice',
        imageUrl: '',
        lastViewedAt: '2026-01-02T03:04:05.000Z',
        viewCount: 1
    } as BrowseHistoryItemOutput;
}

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
        identitiesById: {},
        accountsById: {}
    });
    useAccountScopeStore.setState({ focusedUserId });
}

describe('BrowseHistoryPage account scope', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.appBrowseHistoryQuery.mockResolvedValue({
            items: [item()],
            nextCursor: null
        });
        mocks.appBrowseHistoryDelete.mockResolvedValue(undefined);
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({
            accounts: [],
            order: [],
            identitiesById: {},
            accountsById: {}
        });
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    afterEach(cleanup);

    it('does not mount the page body in aggregate mode', async () => {
        seedAccounts(null);

        render(<BrowseHistoryPage />);

        expect(
            await screen.findByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        expect(mocks.appBrowseHistoryQuery).not.toHaveBeenCalled();
    });

    it('queries the focused account', async () => {
        seedAccounts('usr_other');

        render(<BrowseHistoryPage />);

        await waitFor(() =>
            expect(mocks.appBrowseHistoryQuery).toHaveBeenCalledWith(
                expect.objectContaining({ ownerUserId: 'usr_other' })
            )
        );
    });

    it('keeps the active account for single-account users', async () => {
        render(<BrowseHistoryPage />);

        await waitFor(() =>
            expect(mocks.appBrowseHistoryQuery).toHaveBeenCalledWith(
                expect.objectContaining({ ownerUserId: 'usr_self' })
            )
        );
    });

    it('removes an entry for the focused account', async () => {
        const user = userEvent.setup();
        seedAccounts('usr_other');

        render(<BrowseHistoryPage />);
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(
            screen.getByRole('button', {
                name: 'browse_history.actions.remove'
            })
        );

        await waitFor(() =>
            expect(mocks.appBrowseHistoryDelete).toHaveBeenCalledWith(
                'usr_other',
                'user',
                'usr_alice'
            )
        );
    });
});
