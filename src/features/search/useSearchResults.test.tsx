// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { resetSearchPageState, requestQuickSearch } from './searchPageStore';
import { useSearchResults } from './useSearchResults';

const { getGroups, getUsers, toastAdd } = vi.hoisted(() => ({
    getGroups: vi.fn(),
    getUsers: vi.fn(),
    toastAdd: vi.fn()
}));
vi.mock('@/repositories/vrchatSearchRepository', () => ({
    default: { getGroups, getUsers }
}));
vi.mock('@/repositories/avatarSearchProviderRepository', () => ({
    default: {}
}));
vi.mock('@/repositories/userProfileRepository', () => ({ default: {} }));
vi.mock('@/repositories/worldProfileRepository', () => ({ default: {} }));
vi.mock('@/services/toastService', () => ({ toast: { add: toastAdd } }));

type SearchResultsOptions = Parameters<typeof useSearchResults>[0];

const options = {
    activeTab: 'group' as const,
    avatarProviderEnabled: false,
    includeCommunityLabs: false,
    pageSizes: { user: 10, world: 10, avatar: 10, group: 20 },
    searchText: 'ocean',
    searchUserSortByLastLoggedIn: false,
    selectedAvatarProvider: '',
    selectedWorldCategory: '',
    setPageSize: vi.fn(),
    setSearchText: vi.fn(),
    setSelectedWorldCategory: vi.fn(),
    worldCategories: []
};

beforeEach(() => {
    resetSearchPageState();
    resetOwnerScopeStores();
    vi.clearAllMocks();
});

describe('search page session', () => {
    it('drops the previous account results when the focused account changes', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');
        getGroups.mockResolvedValue({
            json: [{ id: 'grp_ocean', name: 'Ocean' }]
        });
        const { result, unmount } = renderHook(() => useSearchResults(options));

        await act(async () => result.current.handleSearch());
        expect(result.current.groupResults).toHaveLength(1);

        await act(async () => {
            focusOwnerScopeAccount('usr_other');
        });

        expect(result.current.groupResults).toEqual([]);
        expect(result.current.hasGroupSearched).toBe(false);
        unmount();
    });

    it('keeps results and pagination on remount without searching again', async () => {
        getGroups.mockResolvedValue({
            json: [{ id: 'grp_ocean', name: 'Ocean' }]
        });
        const first = renderHook(() => useSearchResults(options));
        await act(async () => first.result.current.handleSearch());
        await act(async () => first.result.current.pagination.onNext());
        first.unmount();
        const restored = renderHook(() => useSearchResults(options));
        expect(restored.result.current.groupResults).toEqual([
            { id: 'grp_ocean', name: 'Ocean' }
        ]);
        expect(restored.result.current.pagination.page).toBe(2);
        expect(restored.result.current.hasGroupSearched).toBe(true);
        expect(getGroups).toHaveBeenCalledTimes(2);
        restored.unmount();
    });

    it('searches with the tab page size and restarts from the first page when it changes', async () => {
        getGroups.mockResolvedValue({ json: [{ id: 'grp_ocean' }] });
        const { result, unmount } = renderHook(() => useSearchResults(options));
        await act(async () => result.current.handleSearch());
        await act(async () => result.current.pagination.onNext());
        expect(getGroups).toHaveBeenLastCalledWith({
            n: 20,
            offset: 20,
            query: 'ocean'
        });

        await act(async () => result.current.pagination.onPageSizeChange(50));

        expect(options.setPageSize).toHaveBeenCalledWith('group', 50);
        expect(getGroups).toHaveBeenLastCalledWith({
            n: 50,
            offset: 0,
            query: 'ocean'
        });
        unmount();
    });

    it('finishes an in-flight search while the page is unmounted', async () => {
        const response = Promise.withResolvers<{ json: { id: string }[] }>();
        getGroups.mockReturnValue(response.promise);
        const first = renderHook(() => useSearchResults(options));
        act(() => first.result.current.handleSearch());
        first.unmount();
        await act(async () => response.resolve({ json: [{ id: 'grp_late' }] }));
        const restored = renderHook(() => useSearchResults(options));
        expect(restored.result.current.groupResults).toEqual([
            { id: 'grp_late' }
        ]);
        expect(restored.result.current.isGroupLoading).toBe(false);
        restored.unmount();
    });

    it.each(['logout', 'owner change'] as const)(
        'clears state and ignores late responses on %s',
        async (change) => {
            useSessionStore.getState().setLoggedIn(true);
            const response = Promise.withResolvers<{
                json: { id: string }[];
            }>();
            getGroups.mockReturnValue(response.promise);
            const first = renderHook(() => useSearchResults(options));
            act(() => first.result.current.handleSearch());
            first.unmount();
            if (change === 'logout') {
                useSessionStore.getState().setLoggedIn(false);
            } else {
                useRuntimeStore
                    .getState()
                    .setAuthBootstrap({ currentUserId: 'usr_next' });
            }
            await act(async () =>
                response.resolve({ json: [{ id: 'grp_old' }] })
            );
            const restored = renderHook(() => useSearchResults(options));
            expect(restored.result.current.groupResults).toEqual([]);
            expect(restored.result.current.hasGroupSearched).toBe(false);
            expect(restored.result.current.isGroupLoading).toBe(false);
            restored.unmount();
        }
    );

    it('leaves a pending quick search to the page instead of searching twice', () => {
        requestQuickSearch('ocean');
        const { rerender, unmount } = renderHook(
            (props: SearchResultsOptions) => useSearchResults(props),
            { initialProps: options as SearchResultsOptions }
        );

        rerender({ ...options, activeTab: 'user' } as SearchResultsOptions);

        // 请求本身带着页签 + 文字，搜索页会在同一轮渲染里搜一次。
        expect(getUsers).not.toHaveBeenCalled();
        expect(getGroups).not.toHaveBeenCalled();
        unmount();
    });

    it('still searches on a tab switch without a pending quick search', () => {
        const { rerender, unmount } = renderHook(
            (props: SearchResultsOptions) => useSearchResults(props),
            { initialProps: options as SearchResultsOptions }
        );

        rerender({ ...options, activeTab: 'user' } as SearchResultsOptions);

        expect(getUsers).toHaveBeenCalledTimes(1);
        unmount();
    });
});
