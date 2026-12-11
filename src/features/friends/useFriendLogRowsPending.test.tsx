// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import friendLogHistoryRepository from '@/repositories/friendLogHistoryRepository';
import { useFriendLogStore } from '@/state/friendLogStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import type { FriendLogRow } from './friendLogRows';
import { useFriendLogRows } from './useFriendLogRows';

vi.mock('@/repositories/friendLogHistoryRepository', () => ({
    default: { getFriendLogHistory: vi.fn() }
}));
vi.mock('./useFriendLogResolvedNames', () => ({
    useFriendLogResolvedNames: () => (row: FriendLogRow) => row.displayName
}));

const options = {
    refreshToken: 0,
    searchQuery: '',
    selectedTypes: [] as string[],
    dateFrom: '',
    dateTo: ''
};

/** 引用稳定的筛选参数（hook 把 selectedTypes 放进 effect 依赖）。 */
const typeFilteredOptions = { ...options, selectedTypes: ['Friend'] };
const searchModeOptions = { ...options, searchQuery: 'Friend' };

function row(overrides: Partial<FriendLogRow> = {}): FriendLogRow {
    return {
        rowId: 1,
        created_at: '2026-09-01T00:00:00.000Z',
        type: 'Friend',
        userId: 'usr_friend',
        displayName: 'Friend',
        friendNumber: 0,
        ...overrides
    };
}

function setActiveUser(userId: string) {
    useRuntimeStore.setState((state) => ({
        auth: {
            ...state.auth,
            currentUserId: userId,
            currentUserEndpoint: 'default'
        }
    }));
}

function queryCalls() {
    return vi.mocked(friendLogHistoryRepository.getFriendLogHistory).mock.calls;
}

/** 探测请求不带 types / excludedTypes（主查询一定带），用它区分两者。 */
function isProbeQuery(queryOptions: { types?: string[] } = {}) {
    return queryOptions.types === undefined;
}

/** 只数主查询（探测查询是纯读的附带请求，不算重查）。 */
function mainQueryCalls() {
    return queryCalls().filter(
        ([, queryOptions]) => !isProbeQuery(queryOptions)
    );
}

beforeEach(() => {
    vi.resetAllMocks();
    resetOwnerScopeStores();
    useFriendLogStore.setState({ revision: 0, pendingOwnerUserIds: [] });
    setActiveUser('usr_self');
    usePreferencesStore.setState((state) => ({
        hideUnfriends: false,
        friendLogNotificationDot: true,
        tableLimits: { ...state.tableLimits, maxTableSize: 160 }
    }));
    vi.mocked(friendLogHistoryRepository.getFriendLogHistory).mockResolvedValue(
        [row()]
    );
});

afterEach(() => {
    cleanup();
    resetOwnerScopeStores();
});

describe('friend log pending owners by displayed scope', () => {
    it('clears only the focused account after its history query succeeds', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        useFriendLogStore.setState({
            pendingOwnerUserIds: ['usr_self', 'usr_other']
        });

        const { result } = renderHook(() => useFriendLogRows(options));
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));

        expect(result.current.currentUserId).toBe('usr_other');
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self'
        ]);
    });

    it('clears every queried account in the merged view and keeps unknown owners', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useFriendLogStore.setState({
            pendingOwnerUserIds: ['usr_self', 'usr_other', 'usr_removed']
        });

        const { result } = renderHook(() => useFriendLogRows(options));
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));

        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_removed'
        ]);
    });

    it('clears the active account for single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        useFriendLogStore.setState({
            pendingOwnerUserIds: ['usr_self', 'usr_other']
        });

        const { result } = renderHook(() => useFriendLogRows(options));
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));

        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_other'
        ]);
    });

    it('keeps the pending owners when the history query fails', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useFriendLogStore.setState({
            pendingOwnerUserIds: ['usr_self', 'usr_other']
        });
        vi.mocked(
            friendLogHistoryRepository.getFriendLogHistory
        ).mockRejectedValue(new Error('query failed'));

        const { result } = renderHook(() => useFriendLogRows(options));
        await waitFor(() => expect(result.current.loadStatus).toBe('error'));

        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self',
            'usr_other'
        ]);
    });

    it('keeps the pending owners when a newer signal arrived while a search query was running', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        useFriendLogStore.setState({ pendingOwnerUserIds: ['usr_other'] });

        const finishes: Array<(rows: FriendLogRow[]) => void> = [];
        vi.mocked(
            friendLogHistoryRepository.getFriendLogHistory
        ).mockImplementation(
            () =>
                new Promise((resolve) => {
                    finishes.push(resolve);
                })
        );

        const { result } = renderHook(() =>
            useFriendLogRows(searchModeOptions)
        );
        expect(finishes).toHaveLength(1);

        act(() => {
            useFriendLogStore.getState().bumpRevision();
            useFriendLogStore.getState().markOwnerPending('usr_other');
        });
        // 搜索态同样就地重查：信号之后发起的这一轮才有资格清待读。
        expect(finishes).toHaveLength(2);

        // 作废的那份结果（信号之前发起）绝不能清待读：它已经不是「最新」。
        await act(async () => finishes[0]([row()]));
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_other'
        ]);

        // 留给下一轮：信号之后发起的查询成功才清。
        await act(async () => finishes[1]([row()]));
        expect(result.current.loadStatus).toBe('ready');
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([]);
    });

    it('keeps the pending owners when a newer signal arrives while viewing an older window', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        const { result, rerender } = renderHook(
            (props: typeof options) => useFriendLogRows(props),
            { initialProps: options }
        );
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));
        // 初始查询没有待读可清，所以不会触发探测查询（后面的受控查询不会被抢走）。
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([]);
        // 用户往下翻到了更早的窗口：新信号只标记「有更新的行没加载」，不重查。
        act(() => result.current.setViewingLatest(false));
        act(() => {
            useFriendLogStore.getState().markOwnerPending('usr_self');
        });

        let finish: (rows: FriendLogRow[]) => void = () => {};
        vi.mocked(
            friendLogHistoryRepository.getFriendLogHistory
        ).mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        rerender({ ...options, refreshToken: 1 });
        act(() => {
            useFriendLogStore.getState().bumpRevision();
        });
        await act(async () => finish([row()]));

        // 这份结果的信号水位已经过期：待读留给用户回到最新窗口的那一轮。
        expect(result.current.loadStatus).toBe('ready');
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self'
        ]);
    });

    it('re-queries the open page when a change arrives for the displayed account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const { result } = renderHook(() => useFriendLogRows(options));
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));
        const before = queryCalls().length;

        act(() => {
            useFriendLogStore.getState().bumpRevision();
            useFriendLogStore.getState().markOwnerPending('usr_other');
        });

        await waitFor(() =>
            expect(queryCalls().length).toBeGreaterThan(before)
        );
        await waitFor(() =>
            expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([])
        );
    });

    it('clears every queried account after a search-mode query succeeds', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useFriendLogStore.setState({
            pendingOwnerUserIds: ['usr_self', 'usr_other', 'usr_removed']
        });

        const { result } = renderHook(() =>
            useFriendLogRows(searchModeOptions)
        );
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));

        expect(result.current.searchMode).toBe(true);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_removed'
        ]);
    });

    it('clears only the focused account after a search-mode query succeeds', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        useFriendLogStore.setState({
            pendingOwnerUserIds: ['usr_self', 'usr_other']
        });

        const { result } = renderHook(() =>
            useFriendLogRows(searchModeOptions)
        );
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));

        expect(result.current.currentUserId).toBe('usr_other');
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self'
        ]);
    });

    it('keeps the pending owners when a search-mode query fails', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useFriendLogStore.setState({
            pendingOwnerUserIds: ['usr_self', 'usr_other']
        });
        vi.mocked(
            friendLogHistoryRepository.getFriendLogHistory
        ).mockRejectedValue(new Error('query failed'));

        const { result } = renderHook(() =>
            useFriendLogRows(searchModeOptions)
        );
        await waitFor(() => expect(result.current.loadStatus).toBe('error'));

        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self',
            'usr_other'
        ]);
    });

    it('re-queries the open search results when a change arrives for the displayed account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const { result } = renderHook(() =>
            useFriendLogRows(searchModeOptions)
        );
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));
        const before = mainQueryCalls().length;

        act(() => {
            useFriendLogStore.getState().bumpRevision();
            useFriendLogStore.getState().markOwnerPending('usr_other');
        });

        // 停在搜索结果上时来新变化：自己重查，红点不必等用户手动刷新。
        await waitFor(() =>
            expect(mainQueryCalls().length).toBeGreaterThan(before)
        );
        await waitFor(() =>
            expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([])
        );
    });
});

describe('friend log rows hidden by the current filters', () => {
    it('reports newer rows hidden by a page type filter without touching the filters', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        useFriendLogStore.setState({ pendingOwnerUserIds: ['usr_self'] });
        const visible = row({
            rowId: 1,
            created_at: '2026-09-01T00:00:00.000Z'
        });
        const hidden = row({
            rowId: 2,
            created_at: '2026-09-02T00:00:00.000Z',
            type: 'Unfriend',
            userId: 'usr_unfriended'
        });
        vi.mocked(
            friendLogHistoryRepository.getFriendLogHistory
        ).mockImplementation(async (_userId, queryOptions = {}) =>
            isProbeQuery(queryOptions) ? [hidden, visible] : [visible]
        );

        const { result } = renderHook(() =>
            useFriendLogRows(typeFilteredOptions)
        );
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));

        await waitFor(() =>
            expect(result.current.hiddenNewRows).toEqual({
                total: 1,
                hiddenByHideUnfriends: 0
            })
        );
        // 探测是纯读：不改类型筛选，也不改偏好。
        expect(usePreferencesStore.getState().hideUnfriends).toBe(false);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([]);
    });

    it('attributes rows hidden by the hide-unfriends preference separately', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        usePreferencesStore.setState({ hideUnfriends: true });
        useFriendLogStore.setState({ pendingOwnerUserIds: ['usr_self'] });
        const visible = row({
            rowId: 1,
            created_at: '2026-09-01T00:00:00.000Z'
        });
        const hidden = row({
            rowId: 2,
            created_at: '2026-09-02T00:00:00.000Z',
            type: 'Unfriend',
            userId: 'usr_unfriended'
        });
        vi.mocked(
            friendLogHistoryRepository.getFriendLogHistory
        ).mockImplementation(async (_userId, queryOptions = {}) =>
            isProbeQuery(queryOptions) ? [hidden, visible] : [visible]
        );

        const { result } = renderHook(() => useFriendLogRows(options));
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));

        await waitFor(() =>
            expect(result.current.hiddenNewRows).toEqual({
                total: 1,
                hiddenByHideUnfriends: 1
            })
        );
        // 绝不为消红点去关掉用户的「隐藏删除好友」。
        expect(usePreferencesStore.getState().hideUnfriends).toBe(true);
    });

    it('stays silent when the newest rows are on screen', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        useFriendLogStore.setState({ pendingOwnerUserIds: ['usr_self'] });

        const { result } = renderHook(() => useFriendLogRows(options));
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));
        await waitFor(() =>
            expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([])
        );

        expect(result.current.hiddenNewRows).toBeNull();
    });

    it('ignores older filtered-out rows that are not newer than what is shown', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        useFriendLogStore.setState({ pendingOwnerUserIds: ['usr_self'] });
        const visible = row({
            rowId: 2,
            created_at: '2026-09-02T00:00:00.000Z'
        });
        const olderHidden = row({
            rowId: 1,
            created_at: '2026-09-01T00:00:00.000Z',
            type: 'Unfriend'
        });
        vi.mocked(
            friendLogHistoryRepository.getFriendLogHistory
        ).mockImplementation(async (_userId, queryOptions = {}) =>
            isProbeQuery(queryOptions) ? [visible, olderHidden] : [visible]
        );

        const { result } = renderHook(() =>
            useFriendLogRows(typeFilteredOptions)
        );
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));
        await waitFor(() =>
            expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([])
        );

        expect(result.current.hiddenNewRows).toBeNull();
    });

    it('does not probe when nothing was acknowledged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        const { result } = renderHook(() => useFriendLogRows(options));
        await waitFor(() => expect(result.current.loadStatus).toBe('ready'));

        expect(result.current.hiddenNewRows).toBeNull();
        expect(
            queryCalls().every(
                ([, queryOptions]) => !isProbeQuery(queryOptions)
            )
        ).toBe(true);
    });
});
