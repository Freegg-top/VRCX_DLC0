import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFeedStore } from '../state/mobileFeedStore';

const appFeedLatestQuery = vi.fn();
const appFeedRowsQuery = vi.fn();
const appConfigListValues = vi.fn();
const appConfigSetValues = vi.fn();
const appUserTablesEnsure = vi.fn();

vi.mock('../bindings', () => ({
    commands: {
        appFeedLatestQuery: (...args: unknown[]) => appFeedLatestQuery(...args),
        appFeedRowsQuery: (...args: unknown[]) => appFeedRowsQuery(...args),
        appConfigListValues: (...args: unknown[]) =>
            appConfigListValues(...args),
        appConfigSetValues: (...args: unknown[]) => appConfigSetValues(...args),
        appUserTablesEnsure: (...args: unknown[]) =>
            appUserTablesEnsure(...args)
    }
}));

const {
    hydrateMobileFeedExclusions,
    ingestMobileFeedProjection,
    loadMobileFeedLatest,
    loadMoreMobileFeedRows,
    MOBILE_FEED_ROW_OWNER_MISSING,
    setMobileFeedRowUserExcluded,
    setMobileFeedUserExcluded,
    setMobileFeedViewingTop,
    toggleMobileFeedFilterKey
} = await import('./feedController');
const { resetMobileUserTablesCache } = await import('./mobileHost');

function feedRow(overrides: Record<string, unknown> = {}) {
    return {
        type: 'GPS',
        created_at: '2026-12-13T05:00:00.000Z',
        userId: 'usr_a',
        displayName: 'Alice',
        rowId: 1,
        sourceRank: 1,
        ...overrides
    };
}

function scopeAccount(userId: string, feedCount: number): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent: userId === 'usr_self',
        presenceState: 'online',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: 10,
        feedCount,
        unreadNotificationCount: 0,
        syncStatus: 'realtime',
        syncMode: 'realtime'
    };
}

/** 灌一份多账号范围镜像（聚合态）。 */
function seedScopeAccounts(accounts: MobileScopeAccount[]): void {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
}

function liveProjection(
    upserts: Array<{ sequence: number; entry: unknown }>,
    ownerUserId = 'usr_self'
) {
    return {
        generation: 1,
        ownerUserId,
        upserts,
        patches: []
    } as never;
}

describe('feedController', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
        appFeedLatestQuery.mockReset();
        appFeedRowsQuery.mockReset();
        appConfigListValues.mockReset();
        appConfigSetValues.mockReset();
        appUserTablesEnsure.mockReset();
        appUserTablesEnsure.mockResolvedValue(null);
        appConfigListValues.mockResolvedValue([]);
        appConfigSetValues.mockResolvedValue(null);
        resetMobileUserTablesCache();
        useMobileFeedStore.getState().reset();
        useMobileAccountScopeStore.getState().reset();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_self' });
    });

    it('falls back to the host-unavailable state without a Tauri host', async () => {
        await loadMobileFeedLatest();
        expect(useMobileFeedStore.getState().status).toBe('host-unavailable');
        expect(appFeedLatestQuery).not.toHaveBeenCalled();
    });

    it('loads the latest page with filters and exclusions', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow()],
            maxSequence: 10,
            persistedCursor: {
                createdAt: '2026-12-13T05:00:00.000Z',
                sourceRank: 1,
                rowId: 1
            },
            persistedHasMore: true
        });

        toggleMobileFeedFilterKey('GPS');
        await vi.waitFor(() =>
            expect(useMobileFeedStore.getState().status).toBe('ready')
        );

        expect(appFeedLatestQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'usr_self',
                filters: ['GPS'],
                excludedUserIds: [],
                locationHiddenUserIds: []
            })
        );
        expect(useMobileFeedStore.getState().rows).toHaveLength(1);
        expect(useMobileFeedStore.getState().hasMore).toBe(true);
    });

    it('prepends live rows while the list is at the top', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow()],
            maxSequence: 10,
            persistedCursor: null,
            persistedHasMore: false
        });
        await loadMobileFeedLatest();

        ingestMobileFeedProjection(
            liveProjection([
                {
                    sequence: 11,
                    entry: {
                        type: 'Online',
                        created_at: '2026-12-13T06:00:00.000Z',
                        userId: 'usr_b',
                        displayName: 'Bob',
                        location: 'wrld_1:1',
                        worldName: 'World One',
                        groupName: ''
                    }
                }
            ])
        );

        const state = useMobileFeedStore.getState();
        expect(state.rows).toHaveLength(2);
        expect(state.rows[0]?.displayName).toBe('Bob');
        expect(state.pendingRows).toHaveLength(0);
    });

    it('buffers live rows while the user is scrolled away and flushes on return', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow()],
            maxSequence: 10,
            persistedCursor: null,
            persistedHasMore: false
        });
        await loadMobileFeedLatest();
        setMobileFeedViewingTop(false);

        ingestMobileFeedProjection(
            liveProjection([
                {
                    sequence: 11,
                    entry: {
                        type: 'Offline',
                        created_at: '2026-12-13T06:00:00.000Z',
                        userId: 'usr_b',
                        displayName: 'Bob',
                        location: 'offline',
                        worldName: '',
                        groupName: ''
                    }
                }
            ])
        );

        expect(useMobileFeedStore.getState().rows).toHaveLength(1);
        expect(useMobileFeedStore.getState().pendingRows).toHaveLength(1);

        setMobileFeedViewingTop(true);
        expect(useMobileFeedStore.getState().rows).toHaveLength(2);
        expect(useMobileFeedStore.getState().pendingRows).toHaveLength(0);
    });

    it('drops live entries the backend never persists and other accounts', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow()],
            maxSequence: 10,
            persistedCursor: null,
            persistedHasMore: false
        });
        await loadMobileFeedLatest();

        ingestMobileFeedProjection(
            liveProjection([
                {
                    sequence: 11,
                    entry: {
                        type: 'OnPlayerJoining',
                        created_at: '2026-12-13T06:00:00.000Z',
                        userId: 'usr_b',
                        displayName: 'Bob',
                        location: 'wrld_1:1',
                        travelingToLocation: ''
                    }
                }
            ])
        );
        expect(useMobileFeedStore.getState().rows).toHaveLength(1);

        ingestMobileFeedProjection(
            liveProjection(
                [
                    {
                        sequence: 12,
                        entry: {
                            type: 'Online',
                            created_at: '2026-12-13T06:00:00.000Z',
                            userId: 'usr_b',
                            displayName: 'Bob',
                            location: 'wrld_1:1',
                            worldName: 'World One',
                            groupName: ''
                        }
                    }
                ],
                'usr_other'
            )
        );
        expect(useMobileFeedStore.getState().rows).toHaveLength(1);
    });

    it('hides excluded users from live rows', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow()],
            maxSequence: 10,
            persistedCursor: null,
            persistedHasMore: false
        });
        await loadMobileFeedLatest();
        useMobileFeedStore.getState().setExclusions({
            excludedUserIds: ['usr_b'],
            excludeHideAll: true,
            excludeReady: true
        });

        ingestMobileFeedProjection(
            liveProjection([
                {
                    sequence: 11,
                    entry: {
                        type: 'Online',
                        created_at: '2026-12-13T06:00:00.000Z',
                        userId: 'usr_b',
                        displayName: 'Bob',
                        location: 'wrld_1:1',
                        worldName: 'World One',
                        groupName: ''
                    }
                }
            ])
        );
        expect(useMobileFeedStore.getState().rows).toHaveLength(1);
    });

    it('pages the loaded window first and then the backend cursor', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [
                feedRow({ rowId: 1 }),
                feedRow({ rowId: 2, created_at: '2026-12-13T04:00:00.000Z' })
            ],
            maxSequence: 10,
            persistedCursor: { createdAt: 'x', sourceRank: 1, rowId: 2 },
            persistedHasMore: true
        });
        await loadMobileFeedLatest();
        useMobileFeedStore.getState().setVisibleCount(1);

        await loadMoreMobileFeedRows();
        expect(useMobileFeedStore.getState().visibleCount).toBe(2);
        expect(appFeedRowsQuery).not.toHaveBeenCalled();

        appFeedRowsQuery.mockResolvedValue({
            rows: [
                feedRow({ rowId: 3, created_at: '2026-12-13T03:00:00.000Z' })
            ],
            cursor: { createdAt: 'y', sourceRank: 1, rowId: 3 },
            hasMore: false
        });
        await loadMoreMobileFeedRows();

        expect(appFeedRowsQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                mode: 'lookup',
                cursor: { createdAt: 'x', sourceRank: 1, rowId: 2 }
            })
        );
        expect(useMobileFeedStore.getState().rows).toHaveLength(3);
        expect(useMobileFeedStore.getState().hasMore).toBe(false);
    });

    it('writes the shared exclusion config and reloads', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [],
            maxSequence: 0,
            persistedCursor: null,
            persistedHasMore: false
        });
        await hydrateMobileFeedExclusions();
        expect(useMobileFeedStore.getState().excludeReady).toBe(true);

        await setMobileFeedUserExcluded('usr_b', true);

        expect(appConfigSetValues).toHaveBeenCalledWith([
            {
                key: 'config:vrcx_feedhiddenusers',
                value: JSON.stringify(['usr_b'])
            },
            { key: 'config:vrcx_feedhiddenusershideall', value: 'false' }
        ]);
        expect(useMobileFeedStore.getState().excludedUserIds).toEqual([
            'usr_b'
        ]);
    });

    it('sends no owner range for a single account', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow()],
            maxSequence: 1,
            persistedCursor: null,
            persistedHasMore: false
        });
        await loadMobileFeedLatest();
        const payload = appFeedLatestQuery.mock.calls[0]?.[0] as Record<
            string,
            unknown
        >;
        expect('ownerUserIds' in payload).toBe(false);
    });

    it('queries every account in aggregate mode', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 20),
            scopeAccount('usr_other', 5)
        ]);
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow({ ownerUserId: 'usr_other' })],
            maxSequence: 1,
            persistedCursor: null,
            persistedHasMore: false
        });

        await loadMobileFeedLatest();

        expect(appFeedLatestQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'usr_self',
                ownerUserIds: ['usr_self', 'usr_other']
            })
        );
        expect(useMobileFeedStore.getState().scopeOwnerKey).toBe(
            'usr_self\u0000usr_other'
        );
    });

    it('keeps the loaded rows and marks the page failed when an aggregate reload fails', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 20),
            scopeAccount('usr_other', 5)
        ]);
        appFeedLatestQuery.mockResolvedValueOnce({
            rows: [feedRow({ ownerUserId: 'usr_other' })],
            maxSequence: 1,
            persistedCursor: null,
            persistedHasMore: false
        });
        await loadMobileFeedLatest();
        expect(useMobileFeedStore.getState().rows).toHaveLength(1);

        appFeedLatestQuery.mockRejectedValueOnce(new Error('offline'));
        await loadMobileFeedLatest();

        const state = useMobileFeedStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('offline');
        expect(state.rows).toHaveLength(1);
    });

    it('refuses a row action without an owner in aggregate mode', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 20),
            scopeAccount('usr_other', 5)
        ]);
        appFeedLatestQuery.mockResolvedValue({
            rows: [],
            maxSequence: 0,
            persistedCursor: null,
            persistedHasMore: false
        });

        await expect(
            setMobileFeedRowUserExcluded(feedRow(), true)
        ).rejects.toThrow(MOBILE_FEED_ROW_OWNER_MISSING);
        expect(appConfigSetValues).not.toHaveBeenCalled();

        await setMobileFeedRowUserExcluded(
            feedRow({ ownerUserId: 'usr_other' }),
            true
        );
        expect(appConfigSetValues).toHaveBeenCalledTimes(1);
    });

    it('reloads the first page when the account scope changed between pages', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow({ rowId: 1 })],
            maxSequence: 1,
            persistedCursor: { createdAt: 'x', sourceRank: 1, rowId: 1 },
            persistedHasMore: true
        });
        await loadMobileFeedLatest();
        appFeedLatestQuery.mockClear();

        seedScopeAccounts([
            scopeAccount('usr_self', 20),
            scopeAccount('usr_other', 5)
        ]);
        await loadMoreMobileFeedRows();

        expect(appFeedRowsQuery).not.toHaveBeenCalled();
        await vi.waitFor(() =>
            expect(appFeedLatestQuery).toHaveBeenCalledTimes(1)
        );
    });

    it('accepts live rows of every in-scope account and stamps the owner', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 20),
            scopeAccount('usr_other', 5)
        ]);
        appFeedLatestQuery.mockResolvedValue({
            rows: [feedRow()],
            maxSequence: 10,
            persistedCursor: null,
            persistedHasMore: false
        });
        await loadMobileFeedLatest();

        ingestMobileFeedProjection(
            liveProjection(
                [
                    {
                        sequence: 11,
                        entry: {
                            type: 'Online',
                            created_at: '2026-12-13T06:00:00.000Z',
                            userId: 'usr_b',
                            displayName: 'Bob',
                            location: 'wrld_1:1',
                            worldName: 'World One',
                            groupName: ''
                        }
                    }
                ],
                'usr_other'
            )
        );

        const rows = useMobileFeedStore.getState().rows;
        expect(rows).toHaveLength(2);
        expect(rows[0]?.ownerUserId).toBe('usr_other');
    });
});
