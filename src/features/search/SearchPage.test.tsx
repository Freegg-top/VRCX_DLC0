// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    requestQuickSearch,
    resetSearchPageState,
    useSearchPageStore
} from './searchPageStore';

const mocks = vi.hoisted(() => ({
    useSearchPageController: vi.fn()
}));

vi.mock('./useSearchPageController', () => ({
    useSearchPageController: mocks.useSearchPageController
}));

vi.mock('@/components/search/AvatarProviderSettingsDialog', () => ({
    AvatarProviderSettingsDialog: () => null
}));

vi.mock('@/ui/shadcn/tabs', () => ({
    Tabs: ({ children }: { children?: ReactNode }) => <div>{children}</div>
}));

vi.mock('./components/SearchControlBand', () => ({
    SearchControlBand: () => <div data-testid="search-control-band" />
}));

vi.mock('./components/SearchHotTabPanel', () => ({
    SearchHotTabPanel: () => null
}));

vi.mock('./components/SearchResultParts', () => ({
    SearchEmptyState: () => null
}));

vi.mock('./components/SearchTabPanels', () => ({
    SearchAvatarTabPanel: () => null,
    SearchGroupTabPanel: () => null,
    SearchUserTabPanel: () => null,
    SearchWorldTabPanel: () => null
}));

import { SearchPage } from './SearchPage';

function controllerFixture() {
    return {
        config: {
            applyAvatarProviderConfig: vi.fn(),
            avatarProviderEnabled: false,
            avatarProviderList: [] as string[],
            handleAvatarProviderChange: vi.fn(),
            isAvatarProviderDialogOpen: false,
            languageOptionsMap: new Map(),
            selectedAvatarProvider: '',
            setIsAvatarProviderDialogOpen: vi.fn(),
            worldCategories: []
        },
        filters: {
            activeTab: 'user',
            includeCommunityLabs: false,
            searchText: '',
            searchUserSortByLastLoggedIn: false,
            selectedWorldCategory: null,
            setActiveTab: vi.fn(),
            setIncludeCommunityLabs: vi.fn(),
            setSearchText: vi.fn(),
            setSearchUserSortByLastLoggedIn: vi.fn()
        },
        results: {
            avatarPageResults: [],
            groupResults: [],
            handleClearSearch: vi.fn(),
            handleSearch: vi.fn(),
            handleWorldCategoryChange: vi.fn(),
            hasAvatarSearched: false,
            hasGroupSearched: false,
            hasUserSearched: false,
            hasWorldSearched: false,
            isAvatarLoading: false,
            isGroupLoading: false,
            isUserLoading: false,
            isWorldLoading: false,
            pagination: {},
            userResults: [],
            worldResults: []
        }
    };
}

describe('SearchPage', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        resetSearchPageState();
        mocks.useSearchPageController.mockReset();
        mocks.useSearchPageController.mockReturnValue(controllerFixture());
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        resetSearchPageState();
    });

    it('locks the page in the aggregate view without mounting the page body', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<SearchPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        // 页面主体的 hooks 一个都不跑：搜索请求不会以任何账号的身份发出。
        expect(mocks.useSearchPageController).not.toHaveBeenCalled();
        expect(screen.queryByTestId('search-control-band')).toBeNull();
        // 锁定态提供账号快捷选择：点一下就聚焦，页面立刻可用。
        expect(
            document.querySelectorAll('[data-account-bound-page-account]')
        ).toHaveLength(2);
    });

    it('renders the page body once an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<SearchPage />);

        expect(mocks.useSearchPageController).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('search-control-band')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });

    it('renders the page body unchanged for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(<SearchPage />);

        expect(mocks.useSearchPageController).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('search-control-band')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });

    it('runs the pending quick search exactly once', () => {
        seedOwnerScopeAccounts(['usr_self']);
        const controller = controllerFixture();
        controller.filters.activeTab = 'user';
        controller.filters.searchText = 'ocean';
        mocks.useSearchPageController.mockReturnValue(controller);
        requestQuickSearch('ocean');

        const { rerender } = render(<SearchPage />);

        expect(controller.results.handleSearch).toHaveBeenCalledTimes(1);
        // 处理完就把请求清掉，后续渲染不会再触发。
        expect(useSearchPageStore.getState().quickSearchRequest).toBeNull();

        rerender(<SearchPage />);
        expect(controller.results.handleSearch).toHaveBeenCalledTimes(1);
    });

    it('waits until the page shows the requested tab and text', () => {
        seedOwnerScopeAccounts(['usr_self']);
        const controller = controllerFixture();
        controller.filters.activeTab = 'hot';
        controller.filters.searchText = '';
        mocks.useSearchPageController.mockReturnValue(controller);
        requestQuickSearch('ocean');

        const { rerender } = render(<SearchPage />);
        expect(controller.results.handleSearch).not.toHaveBeenCalled();

        controller.filters.activeTab = 'user';
        controller.filters.searchText = 'ocean';
        rerender(<SearchPage />);

        expect(controller.results.handleSearch).toHaveBeenCalledTimes(1);
    });

    it('does not search without a quick search request', () => {
        seedOwnerScopeAccounts(['usr_self']);
        const controller = controllerFixture();
        controller.filters.activeTab = 'user';
        controller.filters.searchText = 'ocean';
        mocks.useSearchPageController.mockReturnValue(controller);

        render(<SearchPage />);

        expect(controller.results.handleSearch).not.toHaveBeenCalled();
    });
});
