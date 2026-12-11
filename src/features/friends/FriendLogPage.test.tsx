// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
            selectedTypes: [] as string[],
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
            // 页面读 rows.hiddenNewRows（hook 在顶层返回，控制器把它铺进 rows）；
            // 这里必须显式声明，否则下面用例里的赋值过不了 tsc。
            hiddenNewRows: null as {
                total: number;
                hiddenByHideUnfriends: number;
            } | null,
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

describe('FriendLogPage hidden rows hint', () => {
    beforeEach(() => {
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({
            accounts: [],
            order: [],
            identitiesById: {}
        });
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    afterEach(cleanup);

    it('stays silent when nothing newer is hidden', () => {
        mocks.controller.mockReturnValue(controllerValue());

        render(<FriendLogPage />);

        expect(screen.queryByTestId('friend-log-hidden-rows-hint')).toBeNull();
    });

    it('offers a one-click clear for page filters and never touches hide-unfriends', () => {
        const controller = controllerValue();
        controller.rows.hiddenNewRows = { total: 2, hiddenByHideUnfriends: 1 };
        controller.filters.selectedTypes = ['Friend'];
        mocks.controller.mockReturnValue(controller);

        render(<FriendLogPage />);

        const hint = screen.getByTestId('friend-log-hidden-rows-hint');
        expect(hint.textContent).toContain('view.friend_log.hidden_new_rows');
        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.clear' })
        );
        expect(controller.filters.setSelectedTypes).toHaveBeenCalledWith([]);
        expect(controller.filters.setTargetUser).toHaveBeenCalledWith(null);
        expect(controller.filters.clearSearch).toHaveBeenCalled();
        expect(controller.filters.setDateRange).toHaveBeenCalledWith('', '');
    });

    it('only mentions the preference-hidden rows when there is nothing to clear', () => {
        const controller = controllerValue();
        controller.rows.hiddenNewRows = { total: 1, hiddenByHideUnfriends: 1 };
        mocks.controller.mockReturnValue(controller);

        render(<FriendLogPage />);

        expect(
            screen.getByTestId('friend-log-hidden-rows-hint').textContent
        ).toContain('view.friend_log.hidden_new_rows.unfriend');
        expect(
            screen.queryByRole('button', { name: 'common.actions.clear' })
        ).toBeNull();
    });
});
