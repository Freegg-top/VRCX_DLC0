// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    useModerationPageController: vi.fn()
}));

vi.mock('react-router', () => ({
    useLocation: () => ({ key: 'key', pathname: '/social/moderation' })
}));

vi.mock('./useModerationPageController', () => ({
    useModerationPageController: mocks.useModerationPageController
}));

vi.mock('@/components/layout/PageScaffold', () => ({
    PageScaffold: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    PageBody: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    LoadingState: () => null,
    EmptyState: ({
        title,
        children
    }: {
        title?: string;
        children?: ReactNode;
    }) => (
        <div>
            {title ? <span>{title}</span> : null}
            {children}
        </div>
    )
}));

vi.mock('./components/ModerationPageToolbar', () => ({
    ModerationPageToolbar: () => <div data-testid="moderation-toolbar" />
}));

vi.mock('./components/ModerationViewParts', () => ({
    ModerationEmptyState: () => <div data-testid="moderation-empty" />
}));

vi.mock('./components/ModerationVirtualList', () => ({
    ModerationVirtualList: () => <div data-testid="moderation-list" />
}));

import { ModerationPage } from './ModerationPage';

function controllerFixture() {
    return {
        filters: {
            searchQuery: '',
            selectedTypes: [],
            setSearchQuery: vi.fn(),
            setSelectedTypes: vi.fn()
        },
        listResetKey: 'reset',
        rowsState: {
            currentUserId: 'usr_self',
            detail: '',
            loadStatus: 'ready',
            refresh: vi.fn(),
            rows: []
        },
        table: {}
    };
}

describe('ModerationPage', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        mocks.useModerationPageController.mockReset();
        mocks.useModerationPageController.mockReturnValue(controllerFixture());
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('locks the page in the aggregate view without mounting the page body', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<ModerationPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        // 页面主体的 hooks 一个都不跑：不会以任何账号的身份拉名单。
        expect(mocks.useModerationPageController).not.toHaveBeenCalled();
        expect(screen.queryByTestId('moderation-toolbar')).toBeNull();
    });

    it('renders the page body once an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<ModerationPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(mocks.useModerationPageController).toHaveBeenCalled();
        expect(screen.getByTestId('moderation-toolbar')).not.toBeNull();
        expect(screen.getByTestId('moderation-list')).not.toBeNull();
    });

    it('renders the page body for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(<ModerationPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(mocks.useModerationPageController).toHaveBeenCalled();
    });
});
