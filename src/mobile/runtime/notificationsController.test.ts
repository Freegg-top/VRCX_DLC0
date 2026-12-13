import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileNotificationsStore } from '../state/mobileNotificationsStore';

const appNotificationListQuery = vi.fn();
const appNotificationMarkSeenBatch = vi.fn();
const appNotificationInviteResponseSend = vi.fn();
const appNotificationHideAndExpire = vi.fn();
const appSocialFriendRequestNotificationAccept = vi.fn();
const appAccountOverviewList = vi.fn();
const appUserTablesEnsure = vi.fn();
const refreshMobileFriendRoster = vi.fn();

vi.mock('../bindings', () => ({
    commands: {
        appNotificationListQuery: (...args: unknown[]) =>
            appNotificationListQuery(...args),
        appNotificationMarkSeenBatch: (...args: unknown[]) =>
            appNotificationMarkSeenBatch(...args),
        appNotificationInviteResponseSend: (...args: unknown[]) =>
            appNotificationInviteResponseSend(...args),
        appNotificationHideAndExpire: (...args: unknown[]) =>
            appNotificationHideAndExpire(...args),
        appSocialFriendRequestNotificationAccept: (...args: unknown[]) =>
            appSocialFriendRequestNotificationAccept(...args),
        appAccountOverviewList: (...args: unknown[]) =>
            appAccountOverviewList(...args),
        appUserTablesEnsure: (...args: unknown[]) =>
            appUserTablesEnsure(...args)
    }
}));

vi.mock('./mobileFriendRosterController', () => ({
    refreshMobileFriendRoster: (...args: unknown[]) =>
        refreshMobileFriendRoster(...args)
}));

const {
    ingestMobileNotificationProjection,
    loadMobileNotifications,
    markAllMobileNotificationsRead,
    markMobileNotificationRead,
    MOBILE_NOTIFICATION_ROW_OWNER_MISSING,
    runMobileNotificationAction
} = await import('./notificationsController');
const { resetMobileUserTablesCache } = await import('./mobileHost');

function scopeAccount(
    userId: string,
    unreadNotificationCount: number
): MobileScopeAccount {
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
        feedCount: 10,
        unreadNotificationCount,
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

function notification(overrides: Record<string, unknown> = {}) {
    return {
        id: 'notif_1',
        version: 2,
        createdAt: '2026-12-13T05:00:00.000Z',
        created_at: '2026-12-13T05:00:00.000Z',
        type: 'invite',
        message: 'invited you',
        title: 'Alice',
        seen: false,
        senderUserId: 'usr_a',
        senderUsername: 'alice',
        details: { responseSlot: 1 },
        expired: false,
        ...overrides
    };
}

function page(
    items: Array<ReturnType<typeof notification>>,
    nextCursor: unknown = null,
    hasMore = false
) {
    return { items, nextCursor, hasMore };
}

describe('notificationsController', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
        appNotificationListQuery.mockReset();
        appNotificationMarkSeenBatch.mockReset();
        appNotificationInviteResponseSend.mockReset();
        appNotificationHideAndExpire.mockReset();
        appSocialFriendRequestNotificationAccept.mockReset();
        appAccountOverviewList.mockReset();
        appUserTablesEnsure.mockReset();
        refreshMobileFriendRoster.mockReset();
        appUserTablesEnsure.mockResolvedValue(null);
        appAccountOverviewList.mockResolvedValue([
            { ownerUserId: 'usr_self', unreadNotificationCount: 3 }
        ]);
        appNotificationMarkSeenBatch.mockResolvedValue({
            total: 1,
            succeeded: 1,
            failed: 0,
            items: [
                { id: 'notif_1', state: 'succeeded', attempts: 1, message: '' }
            ],
            lastError: null
        });
        resetMobileUserTablesCache();
        useMobileNotificationsStore.getState().reset();
        useMobileAccountScopeStore.getState().reset();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_self' });
    });

    it('falls back to the host-unavailable state without a Tauri host', async () => {
        await loadMobileNotifications();
        expect(useMobileNotificationsStore.getState().status).toBe(
            'host-unavailable'
        );
        expect(appNotificationListQuery).not.toHaveBeenCalled();
    });

    it('loads the first page and the backend unread count', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appNotificationListQuery.mockResolvedValue(
            page([notification()], { createdAt: 'x', id: 'notif_1' }, true)
        );

        await loadMobileNotifications();
        await vi.waitFor(() =>
            expect(useMobileNotificationsStore.getState().unreadCount).toBe(3)
        );

        expect(appNotificationListQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'usr_self',
                includeUnseen: true,
                cursor: null
            })
        );
        const state = useMobileNotificationsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.rows).toHaveLength(1);
        expect(state.hasMore).toBe(true);
    });

    it('marks a single row read and refreshes the count', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appNotificationListQuery.mockResolvedValue(page([notification()]));
        await loadMobileNotifications();

        await markMobileNotificationRead('notif_1');

        expect(appNotificationMarkSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_1', version: 2 }]
        });
        expect(useMobileNotificationsStore.getState().rows[0]?.seen).toBe(true);
    });

    it('marks all read across unloaded pages (backend counting scope)', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        // 首屏只有一条已读行；未读行藏在更早的两页里。
        appNotificationListQuery.mockResolvedValueOnce(
            page([notification({ id: 'notif_loaded', seen: true })])
        );
        await loadMobileNotifications();

        appNotificationListQuery.mockReset();
        appNotificationListQuery
            .mockResolvedValueOnce(
                page(
                    [notification({ id: 'notif_a' })],
                    { createdAt: '2026-12-13T04:00:00.000Z', id: 'notif_a' },
                    true
                )
            )
            .mockResolvedValueOnce(
                page([
                    notification({
                        id: 'notif_b',
                        createdAt: '2026-12-13T03:00:00.000Z'
                    }),
                    notification({ id: 'notif_seen', seen: true })
                ])
            );

        await markAllMobileNotificationsRead();

        const marked = appNotificationMarkSeenBatch.mock.calls.flatMap(
            (call) => (call[0] as { items: Array<{ id: string }> }).items
        );
        expect(marked.map((item) => item.id).sort()).toEqual([
            'notif_a',
            'notif_b'
        ]);
        expect(appNotificationListQuery).toHaveBeenCalledTimes(2);
    });

    it('sends an invite response and drops the row', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appNotificationListQuery.mockResolvedValue(page([notification()]));
        await loadMobileNotifications();
        appNotificationInviteResponseSend.mockResolvedValue({
            status: 'applied',
            expiredIds: ['notif_1'],
            sentPhoto: false,
            remoteError: null,
            localError: null
        });

        const row = useMobileNotificationsStore.getState().rows[0];
        await runMobileNotificationAction(row!, 'accept-invite');

        expect(appNotificationInviteResponseSend).toHaveBeenCalledWith(
            expect.objectContaining({
                ownerUserId: 'usr_self',
                responseSlot: 1,
                target: expect.objectContaining({ id: 'notif_1' })
            })
        );
        expect(useMobileNotificationsStore.getState().rows).toHaveLength(0);
    });

    it('refreshes the friend roster after accepting a friend request', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appNotificationListQuery.mockResolvedValue(
            page([notification({ type: 'friendRequest' })])
        );
        await loadMobileNotifications();
        appSocialFriendRequestNotificationAccept.mockResolvedValue({
            status: 'accepted',
            outcome: null
        });

        const row = useMobileNotificationsStore.getState().rows[0];
        await runMobileNotificationAction(row!, 'accept-friend-request');

        expect(appSocialFriendRequestNotificationAccept).toHaveBeenCalledWith(
            expect.objectContaining({
                notificationId: 'notif_1',
                targetUserId: 'usr_a'
            })
        );
        expect(refreshMobileFriendRoster).toHaveBeenCalledTimes(1);
    });

    it('does not refresh the roster when the request was already resolved', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appNotificationListQuery.mockResolvedValue(
            page([notification({ type: 'friendRequest' })])
        );
        await loadMobileNotifications();
        appSocialFriendRequestNotificationAccept.mockResolvedValue({
            status: 'notFound'
        });

        const row = useMobileNotificationsStore.getState().rows[0];
        await runMobileNotificationAction(row!, 'accept-friend-request');

        expect(refreshMobileFriendRoster).not.toHaveBeenCalled();
    });

    it('keeps the row when the remote call fails', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appNotificationListQuery.mockResolvedValue(page([notification()]));
        await loadMobileNotifications();
        appNotificationHideAndExpire.mockResolvedValue({
            status: 'remoteFailed',
            expiredIds: [],
            sentPhoto: false,
            remoteError: 'nope',
            localError: null
        });

        const row = useMobileNotificationsStore.getState().rows[0];
        await expect(
            runMobileNotificationAction(row!, 'decline')
        ).rejects.toThrow('nope');
        expect(useMobileNotificationsStore.getState().rows).toHaveLength(1);
    });

    it('applies realtime upserts, seen and expired ids', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appNotificationListQuery.mockResolvedValue(
            page([notification({ id: 'notif_1' })])
        );
        await loadMobileNotifications();

        ingestMobileNotificationProjection({
            generation: 1,
            ownerUserId: 'usr_self',
            upserts: [
                {
                    notification: {
                        id: 'notif_2',
                        version: 2,
                        created_at: '2026-12-13T06:00:00.000Z',
                        createdAt: '2026-12-13T06:00:00.000Z',
                        type: 'boop',
                        senderUserId: 'usr_b',
                        senderUsername: 'bob',
                        seen: false,
                        expired: false
                    },
                    notifyMenu: false,
                    deliverRuntime: false,
                    runAutomation: false
                }
            ],
            expiredIds: ['notif_1'],
            seenIds: [],
            clearMenuIfNoUnseen: false
        } as never);

        const state = useMobileNotificationsStore.getState();
        expect(state.rows[0]?.id).toBe('notif_2');
        expect(state.rows[1]?.expired).toBe(true);
    });

    it('sends no owner range for a single account', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appNotificationListQuery.mockResolvedValue(page([notification()]));
        await loadMobileNotifications();
        const payload = appNotificationListQuery.mock.calls[0]?.[0] as Record<
            string,
            unknown
        >;
        expect('ownerUserIds' in payload).toBe(false);
    });

    it('queries every account in aggregate mode and sums the unread counts', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 3),
            scopeAccount('usr_other', 7)
        ]);
        appAccountOverviewList.mockResolvedValue([
            { ownerUserId: 'usr_self', unreadNotificationCount: 3 },
            { ownerUserId: 'usr_other', unreadNotificationCount: 7 },
            { ownerUserId: 'usr_third', unreadNotificationCount: 99 }
        ]);
        appNotificationListQuery.mockResolvedValue(
            page([notification({ ownerUserId: 'usr_other' })])
        );

        await loadMobileNotifications();

        expect(appNotificationListQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'usr_self',
                ownerUserIds: ['usr_self', 'usr_other']
            })
        );
        await vi.waitFor(() =>
            expect(useMobileNotificationsStore.getState().unreadCount).toBe(10)
        );
    });

    it('marks every account read with that account as the acting identity', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 3),
            scopeAccount('usr_other', 7)
        ]);
        appNotificationListQuery.mockResolvedValueOnce(page([notification()]));
        await loadMobileNotifications();

        appNotificationListQuery.mockReset();
        appNotificationListQuery.mockResolvedValueOnce(
            page([
                notification({ id: 'notif_self', ownerUserId: 'usr_self' }),
                notification({ id: 'notif_other', ownerUserId: 'usr_other' })
            ])
        );

        await markAllMobileNotificationsRead();

        const calls = appNotificationMarkSeenBatch.mock.calls.map(
            (call) =>
                call[0] as {
                    items: Array<{ id: string }>;
                    actingUserId?: string;
                }
        );
        expect(calls).toHaveLength(2);
        const byActing = new Map(
            calls.map((call) => [
                call.actingUserId ?? '',
                call.items.map((item) => item.id)
            ])
        );
        // 当前会话账号：不传 actingUserId（主会话原路径）。
        expect(byActing.get('')?.sort()).toEqual(['notif_self']);
        expect(byActing.get('usr_other')).toEqual(['notif_other']);
    });

    it('refuses mark-all rows without an owner in aggregate mode', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 3),
            scopeAccount('usr_other', 7)
        ]);
        appNotificationListQuery.mockResolvedValueOnce(page([notification()]));
        await loadMobileNotifications();

        appNotificationListQuery.mockReset();
        appNotificationListQuery.mockResolvedValueOnce(
            page([notification({ id: 'notif_ownerless' })])
        );

        await expect(markAllMobileNotificationsRead()).rejects.toThrow('1');
        expect(appNotificationMarkSeenBatch).not.toHaveBeenCalled();
    });

    it('runs a row action as the row owner', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 3),
            scopeAccount('usr_other', 7)
        ]);
        appNotificationListQuery.mockResolvedValue(
            page([notification({ ownerUserId: 'usr_other' })])
        );
        await loadMobileNotifications();
        appNotificationInviteResponseSend.mockResolvedValue({
            status: 'applied',
            expiredIds: ['notif_1'],
            sentPhoto: false,
            remoteError: null,
            localError: null
        });

        const row = useMobileNotificationsStore.getState().rows[0];
        await runMobileNotificationAction(row!, 'accept-invite');

        expect(appNotificationInviteResponseSend).toHaveBeenCalledWith(
            expect.objectContaining({
                ownerUserId: 'usr_other',
                actingUserId: 'usr_other'
            })
        );
    });

    it('refuses a row action without an owner in aggregate mode', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 3),
            scopeAccount('usr_other', 7)
        ]);
        appNotificationListQuery.mockResolvedValue(page([notification()]));
        await loadMobileNotifications();

        const row = useMobileNotificationsStore.getState().rows[0];
        await expect(
            runMobileNotificationAction(row!, 'accept-invite')
        ).rejects.toThrow(MOBILE_NOTIFICATION_ROW_OWNER_MISSING);
        expect(appNotificationInviteResponseSend).not.toHaveBeenCalled();
    });

    it('accepts realtime projections of every in-scope account', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        seedScopeAccounts([
            scopeAccount('usr_self', 3),
            scopeAccount('usr_other', 7)
        ]);
        appNotificationListQuery.mockResolvedValue(page([notification()]));
        await loadMobileNotifications();

        ingestMobileNotificationProjection({
            generation: 1,
            ownerUserId: 'usr_other',
            upserts: [
                {
                    notification: {
                        id: 'notif_2',
                        version: 2,
                        created_at: '2026-12-13T06:00:00.000Z',
                        createdAt: '2026-12-13T06:00:00.000Z',
                        type: 'boop',
                        senderUserId: 'usr_b',
                        senderUsername: 'bob',
                        seen: false,
                        expired: false
                    },
                    notifyMenu: false,
                    deliverRuntime: false,
                    runAutomation: false
                }
            ],
            expiredIds: [],
            seenIds: [],
            clearMenuIfNoUnseen: false
        } as never);

        const rows = useMobileNotificationsStore.getState().rows;
        expect(rows[0]?.id).toBe('notif_2');
        expect(rows[0]?.ownerUserId).toBe('usr_other');
    });
});
