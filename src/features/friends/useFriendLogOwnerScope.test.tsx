// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import friendLogHistoryRepository from '@/repositories/friendLogHistoryRepository';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { FriendLogRow } from './friendLogRows';
import { useFriendLogRowActions } from './useFriendLogRowActions';
import { useFriendLogRows } from './useFriendLogRows';

vi.mock('@/repositories/friendLogHistoryRepository', () => ({
    default: {
        getFriendLogHistory: vi.fn(),
        deleteFriendLogHistory: vi.fn()
    }
}));
vi.mock('./useFriendLogResolvedNames', () => ({
    useFriendLogResolvedNames: () => (row: FriendLogRow) => row.displayName
}));

const row: FriendLogRow = {
    rowId: 7,
    created_at: '2026-09-01T00:00:00.000Z',
    type: 'Friend',
    userId: 'usr_friend',
    displayName: 'Friend',
    friendNumber: 0
};

const options = {
    refreshToken: 0,
    searchQuery: '',
    selectedTypes: [] as string[],
    dateFrom: '',
    dateTo: ''
};

function seedAccounts(focusedUserId: string | null) {
    useMultiAccountStore.setState({ enabled: true });
    useAccountRegistryStore.setState({
        accounts: [{ userId: 'usr_owner' }, { userId: 'usr_other' }] as never,
        order: ['usr_owner', 'usr_other']
    });
    useAccountScopeStore.setState({ focusedUserId });
}

beforeEach(() => {
    vi.resetAllMocks();
    useMultiAccountStore.setState({ enabled: true });
    useAccountRegistryStore.setState({ accounts: [], order: [] });
    useAccountScopeStore.setState({ focusedUserId: null });
    useRuntimeStore.setState((state) => ({
        auth: {
            ...state.auth,
            currentUserId: 'usr_owner',
            currentUserEndpoint: 'default'
        }
    }));
    vi.mocked(friendLogHistoryRepository.getFriendLogHistory).mockResolvedValue(
        [row]
    );
    vi.mocked(
        friendLogHistoryRepository.deleteFriendLogHistory
    ).mockResolvedValue(1);
});

afterEach(cleanup);

describe('friend log owner scope', () => {
    it('queries the focused account and re-queries when the scope changes', async () => {
        seedAccounts('usr_other');
        const { result, rerender } = renderHook(() =>
            useFriendLogRows(options)
        );

        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));
        expect(result.current.currentUserId).toBe('usr_other');
        expect(
            friendLogHistoryRepository.getFriendLogHistory
        ).toHaveBeenLastCalledWith('usr_other', expect.anything());

        act_unfocus();
        rerender();
        await waitFor(() =>
            expect(result.current.currentUserId).toBe('usr_owner')
        );
        expect(
            friendLogHistoryRepository.getFriendLogHistory
        ).toHaveBeenLastCalledWith('usr_owner', expect.anything());
    });

    it('keeps the active account for single-account users', async () => {
        const { result } = renderHook(() => useFriendLogRows(options));

        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));
        expect(result.current.currentUserId).toBe('usr_owner');
        expect(
            friendLogHistoryRepository.getFriendLogHistory
        ).toHaveBeenLastCalledWith('usr_owner', expect.anything());
    });
});

describe('friend log delete', () => {
    function renderActions(currentUserId: string, activeUserId = 'usr_owner') {
        return renderHook(() =>
            useFriendLogRowActions({
                activeUserId,
                currentUserId,
                loadStatus: 'ready',
                rowsOwnerUserId: currentUserId,
                rowsOwnerUserIdRef: { current: currentUserId },
                setDetail: vi.fn(),
                removeRow: vi.fn()
            })
        );
    }

    it('deletes the focused account row in focused mode', async () => {
        seedAccounts('usr_other');
        const { result } = renderActions('usr_other');

        await result.current.handleDeleteRow(row, { skipConfirm: true });

        expect(
            friendLogHistoryRepository.deleteFriendLogHistory
        ).toHaveBeenCalledWith('usr_other', row);
    });

    it('refuses to delete in aggregate mode', async () => {
        seedAccounts(null);
        const { result } = renderActions('usr_owner');

        await result.current.handleDeleteRow(row, { skipConfirm: true });

        expect(
            friendLogHistoryRepository.deleteFriendLogHistory
        ).not.toHaveBeenCalled();
    });
});

function act_unfocus() {
    useAccountScopeStore.setState({ focusedUserId: null });
}
