// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDataTableStorageKey } from '@/components/data-table/dataTablePersistence';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

import { useFeedTableState } from './useFeedTableState';

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: vi.fn().mockResolvedValue(false),
        getString: vi.fn().mockResolvedValue('[]'),
        setBool: vi.fn(),
        setString: vi.fn()
    }
}));

vi.mock('@/services/preferencesService', () => ({
    getTablePageSizePreference: vi.fn().mockResolvedValue(20),
    getTablePageSizesPreference: vi.fn().mockResolvedValue([10, 20, 50])
}));

vi.mock('@/state/preferencesStore', () => {
    const state = {
        preferencesHydrated: true,
        tablePageSizes: [10, 20, 50]
    };
    return {
        usePreferencesStore: (selector: (value: typeof state) => unknown) =>
            selector(state)
    };
});

const options = {
    activeFilters: [],
    dateFrom: '',
    dateTo: '',
    deferredSearchQuery: '',
    favoritesOnly: false,
    scopedUserIds: [],
    setFavoritesOnly: vi.fn(),
    setFeedFilters: vi.fn()
};

describe('useFeedTableState', () => {
    beforeEach(() => {
        const values = new Map<string, string>();
        Object.defineProperty(window, 'localStorage', {
            configurable: true,
            value: {
                getItem: (key: string) => values.get(key) ?? null,
                setItem: (key: string, value: string) => {
                    values.set(key, value);
                }
            }
        });
        useAccountRegistryStore.getState().resetAccountRegistry();
        useMultiAccountStore.getState().resetMultiAccountSettings();
    });

    function seedAccounts(...userIds: string[]) {
        const accounts: AccountRecord[] = userIds.map((userId) => ({
            userId,
            displayName: userId,
            username: userId,
            avatarUrl: null,
            session: 'offline',
            friendCount: null,
            feedCount: null,
            unreadNotificationCount: null
        }));
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts,
            identities: [],
            order: userIds
        });
    }

    // —— 任务 6：来源列 auto 受「多账号模式」总开关约束 ——
    it('shows the owner column in auto mode with two accounts', () => {
        seedAccounts('usr_self', 'usr_other');
        const { result } = renderHook(() => useFeedTableState(options));

        expect(result.current.columnVisibility.owner).toBe(true);
    });

    it('hides the owner column in auto mode when the master switch is off', () => {
        seedAccounts('usr_self', 'usr_other');
        useMultiAccountStore.getState().setEnabled(false);
        const { result } = renderHook(() => useFeedTableState(options));

        expect(result.current.columnVisibility.owner).toBe(false);
    });

    it('hides the owner column in auto mode for a single account', () => {
        seedAccounts('usr_self');
        const { result } = renderHook(() => useFeedTableState(options));

        expect(result.current.columnVisibility.owner).toBe(false);
    });

    it('restores search sorting and shared list widths after remount', () => {
        const first = renderHook(() => useFeedTableState(options));

        act(() => {
            first.result.current.setSorting([{ id: 'type', desc: false }]);
            first.result.current.setColumnSizing({
                created_at: 144,
                displayName: 208
            });
        });

        expect(
            JSON.parse(
                window.localStorage.getItem(getDataTableStorageKey('feed')) ||
                    '{}'
            ).sorting
        ).toEqual([{ id: 'type', desc: false }]);
        first.unmount();
        expect(
            JSON.parse(
                window.localStorage.getItem(getDataTableStorageKey('feed')) ||
                    '{}'
            ).columnSizing
        ).toEqual({ created_at: 144, displayName: 208 });

        const second = renderHook(() => useFeedTableState(options));

        expect(second.result.current.sorting).toEqual([
            { id: 'type', desc: false }
        ]);
        expect(second.result.current.columnSizing).toEqual({
            created_at: 144,
            displayName: 208
        });
    });

    it('restores column order, hidden columns, and the order lock after remount', () => {
        const first = renderHook(() => useFeedTableState(options));

        act(() => {
            first.result.current.setColumnOrder([
                'expander',
                'type',
                'created_at',
                'displayName',
                'detail'
            ]);
            first.result.current.setColumnVisibility({ displayName: false });
            first.result.current.setColumnOrderLocked(true);
        });
        first.unmount();

        const second = renderHook(() => useFeedTableState(options));

        // 来源列永远钉在 expander 之后。
        expect(second.result.current.columnOrder).toEqual([
            'expander',
            'owner',
            'type',
            'created_at',
            'displayName',
            'detail'
        ]);
        expect(second.result.current.columnVisibility).toEqual({
            displayName: false,
            // 账号数为 0（注册表未载入）时 auto 不显示来源列。
            owner: false
        });
        expect(second.result.current.columnOrderLocked).toBe(true);
    });
});
