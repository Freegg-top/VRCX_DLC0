// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendLogHistoryRowOutput } from '../bindings';
import type { MobileScopeAccount } from '../state/mobileAccountScopeStore';

const historyQuery = vi.fn();
const historyDelete = vi.fn();
const currentList = vi.fn();
const namesResolve = vi.fn();
const namesCancel = vi.fn();
let hostAvailable = true;

vi.mock('../bindings', () => ({
    commands: {
        appFriendLogHistoryQuery: (...args: unknown[]) => historyQuery(...args),
        appFriendLogHistoryDelete: (...args: unknown[]) =>
            historyDelete(...args),
        appFriendLogCurrentList: (...args: unknown[]) => currentList(...args),
        appFriendLogNamesResolve: (...args: unknown[]) => namesResolve(...args),
        appFriendLogNamesCancel: (...args: unknown[]) => namesCancel(...args)
    }
}));

vi.mock('./mobileHost', () => ({
    isMobileHostAvailable: () => hostAvailable,
    ensureMobileUserTables: () => Promise.resolve(),
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '').trim()
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: {
        getState: () => ({
            auth: { currentUserId: 'usr_self', currentUserSnapshot: null }
        })
    }
}));

function rawRow(
    overrides: Partial<FriendLogHistoryRowOutput> = {}
): FriendLogHistoryRowOutput {
    return {
        ownerUserId: 'usr_self',
        rowId: 10,
        sourceRowId: 10,
        createdAt: '2026-12-13T05:00:00.000Z',
        type: 'Friend',
        userId: 'usr_alice',
        displayName: 'Alice',
        previousDisplayName: '',
        trustLevel: '',
        previousTrustLevel: '',
        friendNumber: 1,
        ...overrides
    };
}

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

type Controller = typeof import('./mobileFriendLogController');
type FriendLogStore = typeof import('../state/mobileFriendLogStore');
type ScopeStore = typeof import('../state/mobileAccountScopeStore');

/** 控制器有模块级状态（请求序号 / 名称种子），每个用例重新加载一份干净的。 */
async function loadController(): Promise<{
    controller: Controller;
    store: FriendLogStore['useMobileFriendLogStore'];
    scopeStore: ScopeStore['useMobileAccountScopeStore'];
}> {
    vi.resetModules();
    const controller = await import('./mobileFriendLogController');
    const { useMobileFriendLogStore } =
        await import('../state/mobileFriendLogStore');
    const { useMobileAccountScopeStore } =
        await import('../state/mobileAccountScopeStore');
    return {
        controller,
        store: useMobileFriendLogStore,
        scopeStore: useMobileAccountScopeStore
    };
}

function hydrateScope(
    scopeStore: ScopeStore['useMobileAccountScopeStore'],
    accounts: MobileScopeAccount[],
    focusedUserId: string | null = null
): void {
    scopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    scopeStore.getState().setFocusedUserId(focusedUserId);
}

beforeEach(() => {
    historyQuery.mockReset();
    historyDelete.mockReset();
    currentList.mockReset().mockResolvedValue([]);
    namesResolve.mockReset().mockResolvedValue([]);
    namesCancel.mockReset().mockResolvedValue(true);
    hostAvailable = true;
});

describe('mobileFriendLogController', () => {
    it('loads the first page for the session account and resolves names', async () => {
        historyQuery.mockResolvedValue([
            rawRow({ userId: 'usr_alice', displayName: 'Alice' }),
            rawRow({ userId: 'usr_bob', displayName: 'usr_bob', rowId: 11 })
        ]);
        currentList.mockResolvedValue([
            { userId: 'usr_carol', displayName: 'Carol' }
        ]);
        namesResolve.mockResolvedValue([
            { userId: 'usr_bob', displayName: 'Bob' }
        ]);

        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendLogLatest();

        expect(historyQuery).toHaveBeenCalledWith(
            {
                userId: 'usr_self',
                targetUserId: '',
                types: [],
                excludedTypes: [],
                dateFrom: '',
                dateTo: '',
                cursor: null,
                limit: 80
            },
            null
        );
        const state = store.getState();
        expect(state.status).toBe('ready');
        expect(state.rows.map((row) => row.userId)).toEqual([
            'usr_alice',
            'usr_bob'
        ]);
        expect(state.hasMore).toBe(false);
        expect(state.queryUserId).toBe('usr_self');

        // 名称：种子来自「当前快照」，行上脏值走 names_resolve。
        await vi.waitFor(() => {
            expect(store.getState().namesById.usr_bob).toBe('Bob');
        });
        expect(currentList).toHaveBeenCalledWith('usr_self');
        expect(namesResolve).toHaveBeenCalledWith(
            expect.objectContaining({ userIds: ['usr_bob'] })
        );
    });

    it('queries without a cursor in search mode', async () => {
        historyQuery.mockResolvedValue([rawRow()]);
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        controller.applyMobileFriendLogFilters({
            selectedTypes: ['Friend'],
            targetUser: { id: 'usr_alice', name: 'Alice' },
            searchQuery: 'ali',
            dateFrom: '',
            dateTo: ''
        });
        await vi.waitFor(() => {
            expect(historyQuery).toHaveBeenCalled();
        });

        expect(historyQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({
                targetUserId: 'usr_alice',
                types: ['Friend'],
                cursor: null,
                limit: null
            }),
            null
        );
        expect(store.getState().status).toBe('ready');
    });

    it('reports an empty history', async () => {
        historyQuery.mockResolvedValue([]);
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendLogLatest();

        expect(store.getState().status).toBe('ready');
        expect(store.getState().rows).toEqual([]);
        expect(store.getState().hasMore).toBe(false);
    });

    it('squashes a command failure into a one-line error', async () => {
        historyQuery.mockRejectedValue(
            new Error('Tauri command failed: friend log history query: boom')
        );
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendLogLatest();

        expect(store.getState().status).toBe('error');
        expect(store.getState().error).toBe(
            'Tauri command failed: friend log history query: boom'
        );
    });

    it('falls back to the host-unavailable state without calling the backend', async () => {
        hostAvailable = false;
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendLogLatest();

        expect(store.getState().status).toBe('host-unavailable');
        expect(historyQuery).not.toHaveBeenCalled();
    });

    it('merges every account in aggregate mode and queries the focused account when focused', async () => {
        historyQuery.mockResolvedValue([rawRow()]);
        const { controller, scopeStore } = await loadController();
        hydrateScope(scopeStore, [
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await controller.loadMobileFriendLogLatest();
        expect(historyQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({ userId: 'usr_self' }),
            ['usr_self', 'usr_other']
        );

        scopeStore.getState().setFocusedUserId('usr_other');
        await controller.loadMobileFriendLogLatest();
        expect(historyQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({ userId: 'usr_other' }),
            ['usr_other']
        );
    });

    it('pages older rows with the global cursor and de-duplicates by owner', async () => {
        const firstPage = Array.from({ length: 80 }, (_unused, index) =>
            rawRow({
                rowId: 200 - index,
                sourceRowId: 200 - index,
                createdAt: new Date(
                    Date.UTC(2026, 11, 13, 5, 0, 0) - index * 1000
                ).toISOString(),
                userId: `usr_${index}`
            })
        );
        historyQuery.mockResolvedValueOnce(firstPage).mockResolvedValueOnce([
            // 与第一页同一行的重复返回（不同账号撞号也必须按 owner 区分）。
            rawRow({ rowId: 120, sourceRowId: 120, userId: 'usr_80' }),
            rawRow({
                ownerUserId: 'usr_other',
                rowId: 99,
                sourceRowId: 120,
                userId: 'usr_81'
            })
        ]);

        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendLogLatest();
        expect(store.getState().hasMore).toBe(true);

        await controller.loadOlderMobileFriendLogRows();

        expect(historyQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({
                cursor: {
                    createdAt: firstPage[firstPage.length - 1].createdAt,
                    rowId: 121
                },
                limit: 80
            }),
            null
        );
        expect(store.getState().rows).toHaveLength(82);
        expect(store.getState().hasMore).toBe(false);
    });

    it('deletes a row with its own owner and the real row id', async () => {
        historyQuery.mockResolvedValue([
            rawRow({
                ownerUserId: 'usr_other',
                rowId: 4294967303,
                sourceRowId: 7
            })
        ]);
        historyDelete.mockResolvedValue(1);
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await controller.loadMobileFriendLogLatest();
        const row = store.getState().rows[0];
        await controller.deleteMobileFriendLogRow(row);

        expect(historyDelete).toHaveBeenCalledWith('usr_other', {
            rowId: 7,
            createdAt: '2026-12-13T05:00:00.000Z',
            type: 'Friend',
            userId: 'usr_alice',
            displayName: 'Alice',
            previousDisplayName: '',
            trustLevel: '',
            previousTrustLevel: '',
            friendNumber: 1
        });
        expect(store.getState().rows).toEqual([]);
    });

    it('refuses an aggregated row without an owner instead of falling back to the session', async () => {
        historyQuery.mockResolvedValue([
            rawRow({ ownerUserId: '', sourceRowId: 7 })
        ]);
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await controller.loadMobileFriendLogLatest();
        const row = store.getState().rows[0];

        await expect(controller.deleteMobileFriendLogRow(row)).rejects.toThrow(
            controller.MOBILE_FRIEND_LOG_ROW_OWNER_MISSING
        );
        expect(historyDelete).not.toHaveBeenCalled();
        expect(store.getState().rows).toHaveLength(1);
    });

    it('refuses to delete when the scope changed since the rows were loaded', async () => {
        historyQuery.mockResolvedValue([rawRow()]);
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await controller.loadMobileFriendLogLatest();
        const row = store.getState().rows[0];
        scopeStore.getState().setFocusedUserId('usr_other');

        await expect(controller.deleteMobileFriendLogRow(row)).rejects.toThrow(
            controller.MOBILE_FRIEND_LOG_SCOPE_CHANGED
        );
        expect(historyDelete).not.toHaveBeenCalled();
    });

    it('keeps the row when the backend deleted nothing', async () => {
        historyQuery.mockResolvedValue([rawRow()]);
        historyDelete.mockResolvedValue(0);
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendLogLatest();
        await expect(
            controller.deleteMobileFriendLogRow(store.getState().rows[0])
        ).rejects.toThrow(controller.MOBILE_FRIEND_LOG_DELETE_NONE);
        expect(store.getState().rows).toHaveLength(1);
        expect(store.getState().deletingRowKey).toBe('');
    });

    it('cancels an in-flight name resolution when a newer batch starts', async () => {
        historyQuery.mockResolvedValue([
            rawRow({ userId: 'usr_bob', displayName: 'usr_bob' })
        ]);
        let resolveFirst: (rows: unknown[]) => void = () => undefined;
        namesResolve.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveFirst = resolve;
                })
        );

        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendLogLatest();
        await vi.waitFor(() => {
            expect(namesResolve).toHaveBeenCalledTimes(1);
        });
        const firstRequestId = namesResolve.mock.calls[0][0].requestId;

        namesResolve.mockResolvedValue([]);
        await controller.loadMobileFriendLogLatest();

        expect(namesCancel).toHaveBeenCalledWith(firstRequestId);
        resolveFirst([]);
        expect(store.getState().rows).toHaveLength(1);
    });

    it('resets the mirror and the name state', async () => {
        historyQuery.mockResolvedValue([rawRow()]);
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);
        await controller.loadMobileFriendLogLatest();

        controller.resetMobileFriendLog();

        expect(store.getState().rows).toEqual([]);
        expect(store.getState().status).toBe('idle');
        expect(store.getState().namesById).toEqual({});
    });
});
