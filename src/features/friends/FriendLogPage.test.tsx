// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

const mocks = vi.hoisted(() => ({
    controller: vi.fn()
}));

vi.mock('./useFriendLogPageController', () => ({
    useFriendLogPageController: mocks.controller
}));
vi.mock('./components/FriendLogPageTable', () => ({
    FriendLogPageTable: () => <div data-testid="friend-log-table" />
}));
vi.mock('./components/FriendLogPageToolbar', () => ({
    FriendLogPageToolbar: () => <div data-testid="friend-log-toolbar" />
}));
vi.mock('./components/FriendLogVirtualList', () => ({
    FriendLogVirtualList: () => <div data-testid="friend-log-list" />
}));

import { FriendLogPage } from './FriendLogPage';

function controllerValue() {
    return {
        filters: {
            selectedTypes: [],
            setSelectedTypes: vi.fn(),
            targetUser: null,
            setTargetUser: vi.fn(),
            searchDraft: '',
            setSearchDraft: vi.fn(),
            commitSearch: vi.fn(),
            clearSearch: vi.fn(),
            dateFrom: '',
            dateTo: '',
            setDateRange: vi.fn(),
            refreshFriendLog: vi.fn()
        },
        isError: false,
        isLoading: false,
        rowFilterCommands: {},
        rows: {
            orderedRows: [{ rowId: 1 }],
            rows: [{ rowId: 1 }],
            searchMode: false,
            hasMore: false,
            loadingOlder: false,
            loadOlderFailed: false,
            hasUnloadedLatest: false,
            loadOlder: vi.fn(),
            reloadLatest: vi.fn(),
            setViewingLatest: vi.fn(),
            normalQueryKey: 'k',
            currentUserId: 'usr_self',
            rowsOwnerUserId: 'usr_self',
            loadStatus: 'ready',
            detail: '',
            resolveDisplayName: (row: { displayName?: string }) =>
                row.displayName || ''
        },
        rowActions: { deletingRowKey: '', handleDeleteRow: vi.fn() },
        shiftHeld: false,
        table: {},
        tableState: {
            pagination: { pageIndex: 0, pageSize: 10 },
            pageSizes: [10],
            setPageSize: vi.fn()
        }
    };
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
        identitiesById: {}
    });
    useAccountScopeStore.setState({ focusedUserId });
}

describe('FriendLogPage owner scope', () => {
    beforeEach(() => {
        mocks.controller.mockReturnValue(controllerValue());
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({
            accounts: [],
            order: [],
            identitiesById: {}
        });
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    afterEach(cleanup);

    it('mounts the page body in aggregate mode', () => {
        seedAccounts(null);

        render(<FriendLogPage />);

        // 聚合态不再锁页：合并范围与行纹章由 controller / 行组件决定。
        expect(mocks.controller).toHaveBeenCalled();
        expect(
            screen.queryByText('accounts.aggregate.actions_locked')
        ).toBeNull();
    });

    it('mounts the page body when an account is focused', () => {
        seedAccounts('usr_other');

        render(<FriendLogPage />);

        expect(mocks.controller).toHaveBeenCalled();
        expect(
            screen.queryByText('accounts.aggregate.actions_locked')
        ).toBeNull();
    });

    it('mounts the page body for single-account users', () => {
        render(<FriendLogPage />);

        expect(mocks.controller).toHaveBeenCalled();
    });
});
