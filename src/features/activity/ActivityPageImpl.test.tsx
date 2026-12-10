// @vitest-environment jsdom

import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

const mocks = vi.hoisted(() => ({
    pageResource: vi.fn(),
    journeyFeed: vi.fn()
}));

vi.mock('./useActivityPageResource', () => ({
    useActivityPageResource: (...args: unknown[]) => {
        mocks.pageResource(...args);
        return { view: null, loading: false, error: '', refresh: vi.fn() };
    }
}));
vi.mock('./useActivityJourneyFeed', () => ({
    useActivityJourneyFeed: (...args: unknown[]) => {
        mocks.journeyFeed(...args);
        return {
            visits: [],
            photos: new Map(),
            loading: false,
            hasMore: false,
            error: '',
            loadMore: vi.fn(),
            refresh: vi.fn()
        };
    }
}));
vi.mock('./useActivityHeatmap', () => ({
    useActivityHeatmap: () => ({ cells: [], loading: false })
}));
vi.mock('./useActivityAvatarUsage', () => ({
    useActivityAvatarUsage: () => ({ rows: [], loading: false })
}));
vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn().mockResolvedValue(null),
        getBool: vi.fn().mockResolvedValue(false),
        setString: vi.fn().mockResolvedValue(undefined),
        setBool: vi.fn().mockResolvedValue(undefined)
    }
}));
vi.mock('@/services/themeService', () => ({
    getResolvedThemeMode: () => 'dark'
}));
vi.mock('@/features/annual-recap/AnnualRecapActivityButton', () => ({
    AnnualRecapActivityButton: () => null
}));
vi.mock('./components/ActivityEmptyState', () => ({
    ActivityNoHistoryState: () => null
}));

import { ActivityPageImpl } from './ActivityPageImpl';

function seedAccounts(focusedUserId: string | null) {
    useMultiAccountStore.setState({ enabled: true });
    useAccountRegistryStore.setState({
        accounts: [{ userId: 'usr_self' }, { userId: 'usr_other' }] as never,
        order: ['usr_self', 'usr_other']
    });
    useAccountScopeStore.setState({ focusedUserId });
}

describe('ActivityPageImpl owner scope', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({ accounts: [], order: [] });
        useAccountScopeStore.setState({ focusedUserId: null });
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
    });

    afterEach(cleanup);

    it('reads the focused account activity', async () => {
        seedAccounts('usr_other');

        render(<ActivityPageImpl />);

        await waitFor(() =>
            expect(mocks.pageResource.mock.calls.at(-1)?.[0]).toBe('usr_other')
        );
    });

    it('keeps the active account for single-account users', async () => {
        render(<ActivityPageImpl />);

        await waitFor(() =>
            expect(mocks.pageResource.mock.calls.at(-1)?.[0]).toBe('usr_self')
        );
    });
});
