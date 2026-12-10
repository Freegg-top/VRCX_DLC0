// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

const mocks = vi.hoisted(() => ({
    refreshModerationSync: vi.fn()
}));

vi.mock('@/services/moderationSyncService', () => ({
    refreshModerationSync: mocks.refreshModerationSync,
    updateModerationSync: vi.fn()
}));

import { useModerationRows } from './useModerationRows';

describe('useModerationRows scope', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.refreshModerationSync.mockResolvedValue({ rows: [] });
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({ accounts: [], order: [] });
        useAccountScopeStore.setState({ focusedUserId: null });
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.example.test/api/1'
            }
        }));
    });

    afterEach(cleanup);

    it('re-queries when the account scope changes', async () => {
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({
            accounts: [
                { userId: 'usr_self' },
                { userId: 'usr_other' }
            ] as never,
            order: ['usr_self', 'usr_other']
        });

        renderHook(() => useModerationRows());
        await waitFor(() =>
            expect(mocks.refreshModerationSync).toHaveBeenCalledTimes(1)
        );

        useAccountScopeStore.setState({ focusedUserId: 'usr_other' });
        await waitFor(() =>
            expect(mocks.refreshModerationSync).toHaveBeenCalledTimes(2)
        );
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    it('does not re-query for single-account users', async () => {
        renderHook(() => useModerationRows());
        await waitFor(() =>
            expect(mocks.refreshModerationSync).toHaveBeenCalledTimes(1)
        );

        useAccountScopeStore.setState({ focusedUserId: 'usr_other' });
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(mocks.refreshModerationSync).toHaveBeenCalledTimes(1);
        useAccountScopeStore.setState({ focusedUserId: null });
    });
});
