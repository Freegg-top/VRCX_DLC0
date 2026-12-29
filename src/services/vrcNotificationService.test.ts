import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    NotificationListCursor,
    NotificationRow
} from '@/repositories/notificationPersistenceRepository';
import i18n from '@/services/i18nService';

type Deferred<T> = {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(reason?: unknown): void;
};

function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

/**
 * `app__notification_list_query` 的一页结果（items + nextCursor + hasMore）。
 *
 * 单账号用例只关心行，默认 `nextCursor: null` / `hasMore: false`（单账号路径仍按
 * 「本页是否装满」推导游标）；聚合用例显式传 `nextCursor` / `hasMore`。
 */
function notificationPage(
    items: NotificationRow[],
    overrides: {
        nextCursor?: NotificationListCursor | null;
        hasMore?: boolean;
    } = {}
) {
    return {
        items,
        nextCursor: overrides.nextCursor ?? null,
        hasMore: overrides.hasMore ?? false
    };
}

const notificationRepositoryMock = vi.hoisted(() => ({
    queryNotificationsPage: vi.fn(),
    seenNotificationV2: vi.fn(async () => undefined)
}));

const commandMocks = vi.hoisted(() => ({
    markSeenBatch: vi.fn(),
    sync: vi.fn(),
    overviewList: vi.fn()
}));

const notificationActionMocks = vi.hoisted(() => ({
    sendNotificationButtonResponse: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appNotificationMarkSeenBatch: commandMocks.markSeenBatch,
        appNotificationSync: commandMocks.sync,
        appAccountOverviewList: commandMocks.overviewList
    }
}));

vi.mock(
    '@/repositories/notificationPersistenceRepository',
    async (importOriginal) => ({
        ...(await importOriginal<
            typeof import('@/repositories/notificationPersistenceRepository')
        >()),
        default: notificationRepositoryMock
    })
);

vi.mock('@/services/notificationActionService', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('@/services/notificationActionService')
    >()),
    sendNotificationButtonResponse:
        notificationActionMocks.sendNotificationButtonResponse
}));

vi.mock('@/services/shellIntegrationService', () => ({
    setTrayIconNotification: vi.fn(() => Promise.resolve()),
    setTaskbarOverlayNotification: vi.fn(() => Promise.resolve())
}));

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useShellStore } from '@/state/shellStore';
import {
    selectCanMarkAllSeen,
    selectMarkAllSeenRowState,
    useVrcNotificationStore
} from '@/state/vrcNotificationStore';

import {
    expireVrcNotifications,
    hideVrcNotificationsFromDrawer,
    loadOlderVrcNotificationsForCurrentUser,
    loadVrcNotificationsForCurrentUser,
    markAllVrcNotificationsSeen,
    markVrcNotificationRead,
    markVrcNotificationsRead,
    markVrcNotificationsSeen,
    openVrcNotificationCenter,
    patchVrcNotification,
    refreshVrcNotificationsForCurrentUser,
    resetVrcNotificationState,
    resolveNotificationAccountScope,
    setVrcNotificationCenterOpen,
    upsertVrcNotification
} from './vrcNotificationService';

describe('vrcNotificationStore', () => {
    beforeEach(() => {
        notificationRepositoryMock.queryNotificationsPage.mockReset();
        notificationRepositoryMock.seenNotificationV2.mockReset();
        notificationRepositoryMock.seenNotificationV2.mockResolvedValue(
            undefined
        );
        commandMocks.markSeenBatch.mockReset();
        commandMocks.sync.mockReset();
        notificationActionMocks.sendNotificationButtonResponse.mockReset();
        notificationActionMocks.sendNotificationButtonResponse.mockResolvedValue(
            undefined
        );
        commandMocks.markSeenBatch.mockImplementation(
            async ({
                items
            }: {
                items: Array<{ id: string; version: number }>;
            }) => ({
                total: items.length,
                succeeded: items.length,
                failed: 0,
                items: items.map((item) => ({
                    id: item.id,
                    state: 'succeeded',
                    attempts: 1,
                    message: ''
                })),
                lastError: null
            })
        );
        commandMocks.sync.mockResolvedValue({
            v1Count: 0,
            v2Count: 0,
            hiddenFriendRequestCount: 0,
            truncated: false
        });
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_me',
            currentUserEndpoint: 'https://api.example.test/api/1'
        });
        resetVrcNotificationState();
    });

    async function loadRowsAtCap() {
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage(
                Array.from({ length: 2000 }, (_, index) => ({
                    id: `notif_${index}`,
                    type: 'inviteResponse',
                    version: 2,
                    seen: true,
                    created_at: new Date(1700000000000 + index).toISOString()
                }))
            )
        );
        await loadVrcNotificationsForCurrentUser();
        expect(useVrcNotificationStore.getState().rows).toHaveLength(2000);
    }

    it('caps live upserts so a long session cannot grow rows without bound', async () => {
        await loadRowsAtCap();
        for (let index = 2000; index < 2050; index += 1) {
            upsertVrcNotification({
                id: `notif_${index}`,
                type: 'inviteResponse',
                version: 2,
                seen: true,
                created_at: new Date(1700000000000 + index).toISOString()
            });
        }

        const { rows } = useVrcNotificationStore.getState();
        expect(rows).toHaveLength(2000);
        expect(rows[0].id).toBe('notif_2049');
        expect(rows.some((row) => row.id === 'notif_0')).toBe(false);
    });

    it('keeps an upserted notification even when it sorts past the cap', async () => {
        await loadRowsAtCap();

        upsertVrcNotification({
            id: 'notif_backfill',
            type: 'inviteResponse',
            version: 2,
            seen: true
        });

        const { rows } = useVrcNotificationStore.getState();
        expect(rows).toHaveLength(2000);
        expect(rows.some((row) => row.id === 'notif_backfill')).toBe(true);
        expect(rows.some((row) => row.id === 'notif_0')).toBe(false);
    });

    function pagedRows(prefix: string, start: number, count: number) {
        return Array.from({ length: count }, (_, index) => ({
            id: `${prefix}_${start + index}`,
            type: 'inviteResponse',
            version: 2,
            seen: true,
            createdAt: new Date(
                1800000000000 - (start + index) * 1000
            ).toISOString()
        }));
    }

    it('reloads as deep as the reader scrolled and restarts from the top on entry', async () => {
        const firstPage = pagedRows('notif', 0, 500);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(firstPage)
        );
        await loadVrcNotificationsForCurrentUser();
        expect(useVrcNotificationStore.getState().olderCursor).toEqual({
            createdAt: firstPage[499].createdAt,
            id: 'notif_499'
        });

        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(pagedRows('notif', 500, 100))
        );
        await loadOlderVrcNotificationsForCurrentUser();
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenLastCalledWith({
            userId: 'usr_me',
            cursor: { createdAt: firstPage[499].createdAt, id: 'notif_499' },
            limit: 100
        });
        expect(useVrcNotificationStore.getState().rows).toHaveLength(600);

        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(pagedRows('notif', 0, 600))
        );
        await loadVrcNotificationsForCurrentUser();
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenLastCalledWith({ userId: 'usr_me', limit: 600 });

        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(pagedRows('notif', 0, 500))
        );
        await loadVrcNotificationsForCurrentUser({ fromTop: true });
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenLastCalledWith({ userId: 'usr_me', limit: 500 });
        expect(useVrcNotificationStore.getState().rows).toHaveLength(500);
    });

    it('keeps unchanged row objects when a reload returns the same data', async () => {
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(pagedRows('notif', 0, 2))
        );
        await loadVrcNotificationsForCurrentUser();
        const [first, second] = useVrcNotificationStore.getState().rows;

        const reloaded = pagedRows('notif', 0, 2);
        reloaded[1] = { ...reloaded[1], seen: false };
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(reloaded)
        );
        await loadVrcNotificationsForCurrentUser();

        const rows = useVrcNotificationStore.getState().rows;
        expect(rows[0]).toBe(first);
        expect(rows[1]).not.toBe(second);
        expect(rows[1].seen).toBe(false);
    });

    it('never truncates a list that was loaded from the database', async () => {
        const loaded = Array.from({ length: 2400 }, (_, index) => ({
            id: `notif_loaded_${index}`,
            type: 'inviteResponse',
            version: 2,
            seen: true,
            created_at: new Date(1700000000000 + index).toISOString()
        }));
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage(loaded)
        );

        await loadVrcNotificationsForCurrentUser();
        expect(useVrcNotificationStore.getState().rows).toHaveLength(2400);

        upsertVrcNotification({
            id: 'notif_live',
            type: 'inviteResponse',
            version: 2,
            seen: true,
            created_at: new Date(1800000000000).toISOString()
        });

        const { rows } = useVrcNotificationStore.getState();
        expect(rows).toHaveLength(2400);
        expect(rows[0].id).toBe('notif_live');
    });

    it('ignores a previous account load that finishes after the new account', async () => {
        const previousLoad = createDeferred<NotificationRow[]>();
        notificationRepositoryMock.queryNotificationsPage
            .mockReturnValueOnce(previousLoad.promise.then(notificationPage))
            .mockResolvedValueOnce(
                notificationPage([
                    {
                        id: 'notif_current_account',
                        type: 'inviteResponse',
                        version: 2,
                        seen: false,
                        created_at: '2026-08-16T01:00:00.000Z'
                    }
                ])
            );

        const previousLoadPromise = loadVrcNotificationsForCurrentUser();
        resetVrcNotificationState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_other',
            currentUserEndpoint: 'https://api.example.test/api/1'
        });
        await loadVrcNotificationsForCurrentUser();

        previousLoad.resolve([
            {
                id: 'notif_previous_account',
                type: 'inviteResponse',
                version: 2,
                seen: true,
                created_at: '2026-08-16T02:00:00.000Z'
            }
        ]);
        await previousLoadPromise;

        expect(useVrcNotificationStore.getState()).toMatchObject({
            rows: [expect.objectContaining({ id: 'notif_current_account' })],
            unseenCount: 1,
            loadStatus: 'ready'
        });
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledWith({ userId: 'usr_me', limit: 500 });
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledWith({ userId: 'usr_other', limit: 500 });
    });

    it('preserves a realtime notification received while persisted rows load', async () => {
        const persistedRows = createDeferred<NotificationRow[]>();
        notificationRepositoryMock.queryNotificationsPage.mockReturnValueOnce(
            persistedRows.promise.then(notificationPage)
        );
        const load = loadVrcNotificationsForCurrentUser();
        upsertVrcNotification({
            id: 'notif_live',
            type: 'invite',
            version: 2,
            seen: false,
            created_at: '2026-09-01T00:01:00.000Z',
            message: 'Live update'
        });

        persistedRows.resolve([
            {
                id: 'notif_live',
                type: 'invite',
                version: 2,
                seen: true,
                created_at: '2026-09-01T00:00:30.000Z',
                senderUsername: 'Persisted Sender'
            },
            {
                id: 'notif_persisted',
                type: 'friendRequest',
                version: 1,
                seen: false,
                created_at: '2026-09-01T00:00:00.000Z'
            }
        ]);
        await load;

        expect(useVrcNotificationStore.getState()).toMatchObject({
            rows: [
                expect.objectContaining({
                    id: 'notif_live',
                    seen: false,
                    message: 'Live update',
                    senderUsername: 'Persisted Sender'
                }),
                expect.objectContaining({ id: 'notif_persisted' })
            ],
            unseenCount: 2,
            loadStatus: 'ready'
        });
    });

    it('preserves a realtime notification when the concurrent persisted load fails', async () => {
        const persistedRows = createDeferred<NotificationRow[]>();
        notificationRepositoryMock.queryNotificationsPage.mockReturnValueOnce(
            persistedRows.promise.then(notificationPage)
        );
        const load = loadVrcNotificationsForCurrentUser();
        upsertVrcNotification({
            id: 'notif_live',
            type: 'invite',
            version: 2,
            seen: false,
            created_at: '2026-09-01T00:01:00.000Z'
        });

        persistedRows.reject(new Error('query failed'));
        await expect(load).rejects.toThrow('query failed');

        expect(useVrcNotificationStore.getState()).toMatchObject({
            rows: [expect.objectContaining({ id: 'notif_live' })],
            unseenCount: 1,
            loadStatus: 'error',
            detail: 'query failed'
        });
    });

    it('ignores a refresh error from a previous account', async () => {
        const previousSync = createDeferred<{
            v1Count: number;
            v2Count: number;
            hiddenFriendRequestCount: number;
            truncated: boolean;
        }>();
        commandMocks.sync.mockReturnValueOnce(previousSync.promise);

        const previousRefreshPromise = refreshVrcNotificationsForCurrentUser();
        resetVrcNotificationState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_other',
            currentUserEndpoint: 'https://api.example.test/api/1'
        });
        upsertVrcNotification({
            id: 'notif_current_account',
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: '2026-08-16T02:00:00.000Z'
        });

        previousSync.reject(new Error('Previous account sync failed'));
        await expect(previousRefreshPromise).resolves.toEqual([]);

        expect(useVrcNotificationStore.getState()).toMatchObject({
            rows: [expect.objectContaining({ id: 'notif_current_account' })],
            unseenCount: 1,
            loadStatus: 'idle',
            detail: ''
        });
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).not.toHaveBeenCalled();
    });

    it('marks old v1 friend requests seen after mark-all-seen', async () => {
        const friendRequest = {
            id: 'notif_friend_request',
            type: 'friendRequest',
            version: 1,
            seen: false,
            created_at: '2020-01-01T00:00:00.000Z'
        };
        upsertVrcNotification(friendRequest);
        // 该账号从未加载过：补拉一次（从顶部起查），没有更多未读行。
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );

        await markAllVrcNotificationsSeen();

        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: 'notif_friend_request',
            seen: true
        });
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                {
                    id: 'notif_friend_request',
                    version: 1
                }
            ]
        });
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledWith({ userId: 'usr_me', limit: 100, cursor: null });
    });

    it('marks a v1 friend request seen', async () => {
        const friendRequest = {
            id: 'notif_friend_request',
            type: 'friendRequest',
            version: 1,
            seen: false,
            created_at: '2020-01-01T00:00:00.000Z'
        };
        upsertVrcNotification(friendRequest);

        await expect(markVrcNotificationRead(friendRequest)).resolves.toEqual({
            remoteFailed: false,
            message: ''
        });

        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                {
                    id: 'notif_friend_request',
                    version: 1
                }
            ]
        });
        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: 'notif_friend_request',
            seen: true
        });
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).not.toHaveBeenCalled();
    });

    it('keeps a v1 friend request read locally when VRChat rejects mark-all-seen', async () => {
        const friendRequest = {
            id: 'notif_friend_request',
            type: 'friendRequest',
            version: 1,
            seen: false,
            created_at: '2020-01-01T00:00:00.000Z'
        };
        commandMocks.markSeenBatch.mockResolvedValue({
            total: 1,
            succeeded: 0,
            failed: 1,
            items: [
                {
                    id: friendRequest.id,
                    state: 'remoteFailed',
                    attempts: 4,
                    message: 'Too many requests'
                }
            ],
            lastError: 'Too many requests'
        });
        upsertVrcNotification(friendRequest);

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 1
        });

        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                {
                    id: friendRequest.id,
                    version: 1
                }
            ]
        });
        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: friendRequest.id,
            seen: true
        });
        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
        expect(
            selectMarkAllSeenRowState(
                useVrcNotificationStore.getState(),
                friendRequest.id
            )
        ).toBe('failed');
    });

    it('keeps a single read local and flags the row when VRChat rejects it', async () => {
        const boop = {
            id: 'notif_boop',
            type: 'boop',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
        commandMocks.markSeenBatch.mockResolvedValue({
            total: 1,
            succeeded: 0,
            failed: 1,
            items: [
                {
                    id: boop.id,
                    state: 'remoteFailed',
                    attempts: 1,
                    message: 'HTTP 500'
                }
            ],
            lastError: 'HTTP 500'
        });
        upsertVrcNotification(boop);

        await expect(markVrcNotificationRead(boop)).resolves.toEqual({
            remoteFailed: true,
            message: 'HTTP 500'
        });

        const state = useVrcNotificationStore.getState();
        expect(state.rows[0]).toMatchObject({ id: boop.id, seen: true });
        expect(state.unseenCount).toBe(0);
        expect(selectMarkAllSeenRowState(state, boop.id)).toBe('failed');
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).not.toHaveBeenCalled();
    });

    it('marks a pending invite read on VRChat and clears it from pending invites', async () => {
        const invite = {
            id: 'notif_invite',
            type: 'invite',
            version: 1,
            seen: false,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(invite);
        expect(useVrcNotificationStore.getState().unreadInviteCount).toBe(1);

        await markVrcNotificationRead(invite);

        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_invite', version: 1 }]
        });
        const state = useVrcNotificationStore.getState();
        expect(state.unreadInviteCount).toBe(0);
        expect(state.rows[0]).toMatchObject({ id: 'notif_invite', seen: true });
        expect(state.rows[0].expired).toBeUndefined();
        expect(state.categories.friend.recent).toEqual([]);
    });

    it('keeps every row read locally when part of mark-all-seen fails remotely', async () => {
        const friendRequest = {
            id: 'notif_friend_request',
            type: 'friendRequest',
            version: 1,
            seen: false,
            created_at: '2020-01-01T00:00:00.000Z'
        };
        const failedNotification = {
            id: 'notif_failed',
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: '2020-01-01T00:00:01.000Z'
        };
        commandMocks.markSeenBatch.mockResolvedValue({
            total: 2,
            succeeded: 1,
            failed: 1,
            items: [
                {
                    id: friendRequest.id,
                    state: 'succeeded',
                    attempts: 1,
                    message: ''
                },
                {
                    id: failedNotification.id,
                    state: 'remoteFailed',
                    attempts: 4,
                    message: 'Too many requests'
                }
            ],
            lastError: 'Too many requests'
        });
        upsertVrcNotification(friendRequest);
        upsertVrcNotification(failedNotification);

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 1
        });

        expect(
            useVrcNotificationStore
                .getState()
                .rows.find((row) => row.id === friendRequest.id)
        ).toMatchObject({ seen: true });
        expect(
            useVrcNotificationStore
                .getState()
                .rows.find((row) => row.id === failedNotification.id)
        ).toMatchObject({ seen: true });
        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
    });

    it('excludes expired friend requests from the notification center', () => {
        upsertVrcNotification({
            id: 'notif_expired_friend_request',
            type: 'friendRequest',
            version: 1,
            seen: false,
            expired: true,
            created_at: '2020-01-01T00:00:00.000Z'
        });

        const state = useVrcNotificationStore.getState();
        expect(state.unseenCount).toBe(0);
        expect(state.categories.friend).toEqual({
            unseen: [],
            recent: []
        });
    });

    it('syncs remote notifications before loading persisted rows', async () => {
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([
                {
                    id: 'notif_offline',
                    type: 'invite',
                    version: 1,
                    seen: false,
                    created_at: new Date().toISOString()
                }
            ])
        );

        await refreshVrcNotificationsForCurrentUser();

        expect(commandMocks.sync).toHaveBeenCalledTimes(1);
        expect(commandMocks.sync.mock.invocationCallOrder[0]).toBeLessThan(
            notificationRepositoryMock.queryNotificationsPage.mock
                .invocationCallOrder[0]
        );
        expect(useVrcNotificationStore.getState().rows[0]?.id).toBe(
            'notif_offline'
        );
    });

    it('keeps local rows available when remote sync fails', async () => {
        commandMocks.sync.mockRejectedValue(new Error('Network unavailable'));
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([
                {
                    id: 'notif_local',
                    type: 'invite',
                    version: 1,
                    seen: false,
                    created_at: new Date().toISOString()
                }
            ])
        );

        await expect(refreshVrcNotificationsForCurrentUser()).rejects.toThrow(
            'Network unavailable'
        );

        expect(useVrcNotificationStore.getState().rows[0]?.id).toBe(
            'notif_local'
        );
        expect(useVrcNotificationStore.getState()).toMatchObject({
            loadStatus: 'error',
            detail: 'Network unavailable'
        });
    });

    it('marks system v2 notifications read after mark-all-seen', async () => {
        const systemNotification = {
            id: 'notif_system',
            type: 'event.announcement',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(systemNotification);

        await markAllVrcNotificationsSeen();

        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: 'notif_system',
            seen: true
        });
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                {
                    id: 'notif_system',
                    version: 2
                }
            ]
        });
    });

    it('dismisses notifications that offer a dismiss response on mark-all-seen', async () => {
        const dismissResponse = {
            type: 'delete',
            icon: 'check',
            text: 'Acknowledge and dismiss this notification'
        };
        const announcement = {
            id: 'notif_announcement',
            type: 'group.announcement',
            version: 2,
            seen: false,
            responses: [dismissResponse],
            created_at: new Date().toISOString()
        };
        const plain = {
            id: 'notif_plain',
            type: 'event.announcement',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(announcement);
        upsertVrcNotification(plain);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );

        await markAllVrcNotificationsSeen();

        expect(
            notificationActionMocks.sendNotificationButtonResponse
        ).toHaveBeenCalledTimes(1);
        expect(
            notificationActionMocks.sendNotificationButtonResponse
        ).toHaveBeenCalledWith({
            currentUserId: 'usr_me',
            notification: expect.objectContaining({
                id: 'notif_announcement'
            }),
            response: dismissResponse
        });
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                {
                    id: 'notif_plain',
                    version: 2
                }
            ]
        });
    });

    it('marks pending invites read on VRChat during mark-all-seen', async () => {
        const invite = {
            id: 'notif_invite',
            type: 'invite',
            seen: false,
            created_at: new Date().toISOString()
        };
        const requestInvite = {
            id: 'notif_request_invite',
            type: 'requestInvite',
            seen: false,
            created_at: new Date().toISOString()
        };
        const expiredInvite = {
            id: 'notif_expired_invite',
            type: 'invite',
            seen: true,
            expired: true,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(invite);
        upsertVrcNotification(requestInvite);
        upsertVrcNotification(expiredInvite);
        expect(useVrcNotificationStore.getState()).toMatchObject({
            unseenCount: 0,
            unreadInviteCount: 2
        });

        await markAllVrcNotificationsSeen();

        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(1);
        expect(
            commandMocks.markSeenBatch.mock.calls[0][0].items
                .map((item: { id: string }) => item.id)
                .sort()
        ).toEqual(['notif_invite', 'notif_request_invite']);
        expect(useVrcNotificationStore.getState()).toMatchObject({
            unreadInviteCount: 0
        });
        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            false
        );
    });

    it('clears local group changes from the drawer on mark-all-seen but keeps them in the list', async () => {
        const groupChange = {
            id: 'groupChange:grp_1:2026-10-30T00:00:00Z',
            type: 'groupChange',
            version: 1,
            seen: true,
            responses: [],
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(groupChange);
        expect(
            useVrcNotificationStore.getState().categories.group.recent
        ).toHaveLength(1);
        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            true
        );

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        expect(commandMocks.markSeenBatch).not.toHaveBeenCalled();
        let state = useVrcNotificationStore.getState();
        expect(state.categories.group.recent).toEqual([]);
        expect(state.rows.map((row) => row.id)).toEqual([groupChange.id]);
        expect(selectCanMarkAllSeen(state)).toBe(false);

        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([groupChange])
        );
        await loadVrcNotificationsForCurrentUser();

        state = useVrcNotificationStore.getState();
        expect(state.rows.map((row) => row.id)).toEqual([groupChange.id]);
        expect(state.categories.group.recent).toEqual([]);
    });

    it('clears a single local group change from the drawer', () => {
        const createdAt = new Date().toISOString();
        upsertVrcNotification({
            id: 'groupChange:grp_1:a',
            type: 'groupChange',
            seen: true,
            created_at: createdAt
        });
        upsertVrcNotification({
            id: 'groupChange:grp_2:b',
            type: 'groupChange',
            seen: true,
            created_at: createdAt
        });

        hideVrcNotificationsFromDrawer('groupChange:grp_1:a');

        expect(
            useVrcNotificationStore
                .getState()
                .categories.group.recent.map((row) => row.id)
        ).toEqual(['groupChange:grp_2:b']);
    });

    it('keeps mark-all enabled for a read dismissible boop hidden from the drawer', () => {
        upsertVrcNotification({
            id: 'notif_read_dismissible_boop',
            type: 'boop',
            version: 2,
            seen: true,
            responses: [{ type: 'delete', data: '' }],
            created_at: new Date().toISOString()
        });

        const state = useVrcNotificationStore.getState();
        expect(state.categories.friend.recent).toEqual([]);
        expect(selectCanMarkAllSeen(state)).toBe(true);
    });

    it('keeps read pending actions in the list but out of the drawer', async () => {
        const readBoop = {
            id: 'notif_read_boop',
            type: 'boop',
            version: 2,
            seen: true,
            responses: [],
            created_at: new Date().toISOString()
        };
        const groupInvite = {
            id: 'notif_group_invite',
            type: 'group.invite',
            version: 2,
            seen: false,
            responses: [
                { type: 'accept', data: 'grp_a' },
                { type: 'decline', data: 'grp_a' },
                { type: 'block', data: 'grp_a' }
            ],
            created_at: new Date().toISOString()
        };
        const friendRequest = {
            id: 'notif_friend_request_recent',
            type: 'friendRequest',
            version: 1,
            seen: false,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(groupInvite);
        upsertVrcNotification(friendRequest);
        upsertVrcNotification(readBoop);

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        expect(
            notificationActionMocks.sendNotificationButtonResponse
        ).not.toHaveBeenCalled();
        const state = useVrcNotificationStore.getState();
        for (const id of [groupInvite.id, friendRequest.id]) {
            const row = state.rows.find((entry) => entry.id === id);
            expect(row).toMatchObject({ seen: true });
            expect(row?.expired).toBeUndefined();
        }
        expect(state.unseenCount).toBe(0);
        expect(state.categories.group).toEqual({ unseen: [], recent: [] });
        expect(state.categories.friend).toEqual({ unseen: [], recent: [] });
    });

    it('marks non-system v2 notifications read after mark-all-seen', async () => {
        const activityNotification = {
            id: 'notif_activity',
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(activityNotification);

        await markAllVrcNotificationsSeen();

        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: 'notif_activity',
            seen: true
        });
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                {
                    id: 'notif_activity',
                    version: 2
                }
            ]
        });
    });

    it('marks system and activity notifications on VRChat in one batch', async () => {
        const systemNotification = {
            id: 'notif_group_announcement',
            type: 'group.announcement',
            version: 2,
            seen: false,
            created_at: '2020-01-01T00:00:00.000Z'
        };
        const activityNotification = {
            id: 'notif_activity',
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: '2020-01-01T00:00:00.000Z'
        };
        upsertVrcNotification(systemNotification);
        upsertVrcNotification(activityNotification);

        await markAllVrcNotificationsSeen();

        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                {
                    id: 'notif_group_announcement',
                    version: 2
                },
                {
                    id: 'notif_activity',
                    version: 2
                }
            ]
        });
    });

    it('keeps notifications read locally and reports the failure when the server call fails', async () => {
        const activityNotification = {
            id: 'notif_failing',
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
        commandMocks.markSeenBatch.mockResolvedValue({
            total: 1,
            succeeded: 0,
            failed: 1,
            items: [
                {
                    id: 'notif_failing',
                    state: 'remoteFailed',
                    attempts: 4,
                    message: 'Too many requests'
                }
            ],
            lastError: 'Too many requests'
        });

        upsertVrcNotification(activityNotification);

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 1
        });

        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(1);
        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
        expect(
            selectMarkAllSeenRowState(
                useVrcNotificationStore.getState(),
                'notif_failing'
            )
        ).toBe('failed');
        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: 'notif_failing',
            seen: true
        });
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
    });

    it('reloads the persisted unread state when the batch command rejects', async () => {
        const notification = {
            id: 'notif_transport_failure',
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
        commandMocks.markSeenBatch.mockRejectedValue(new Error('IPC failed'));
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([notification])
        );
        upsertVrcNotification(notification);

        await expect(markAllVrcNotificationsSeen()).rejects.toThrow(
            'IPC failed'
        );

        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalled();
        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: notification.id,
            seen: false
        });
        expect(useVrcNotificationStore.getState().unseenCount).toBe(1);
    });

    it('marks plain notifications seen before dismissing the rest one by one', async () => {
        const dismissResponse = {
            type: 'delete',
            icon: 'check',
            text: 'Acknowledge and dismiss this notification'
        };
        const first = {
            id: 'notif_dismiss_first',
            type: 'group.announcement',
            version: 2,
            seen: false,
            responses: [dismissResponse],
            created_at: new Date().toISOString()
        };
        const second = {
            id: 'notif_dismiss_second',
            type: 'group.announcement',
            version: 2,
            seen: false,
            responses: [dismissResponse],
            created_at: new Date().toISOString()
        };
        const plain = {
            id: 'notif_plain',
            type: 'event.announcement',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(first);
        upsertVrcNotification(second);
        upsertVrcNotification(plain);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );
        const dismissCalls: Deferred<void>[] = [];
        notificationActionMocks.sendNotificationButtonResponse.mockImplementation(
            () => {
                const deferred = createDeferred<void>();
                dismissCalls.push(deferred);
                return deferred.promise;
            }
        );

        const marking = markAllVrcNotificationsSeen();
        await vi.waitFor(() => expect(dismissCalls).toHaveLength(1));

        const activeId =
            notificationActionMocks.sendNotificationButtonResponse.mock
                .calls[0][0].notification.id;
        const queuedId = activeId === first.id ? second.id : first.id;
        let state = useVrcNotificationStore.getState();
        expect(state.markAllSeenProgress).toEqual({
            total: 3,
            done: 1,
            activeId,
            queuedIds: [queuedId]
        });
        expect(state.rows.find((row) => row.id === plain.id)).toMatchObject({
            seen: true
        });
        expect(selectMarkAllSeenRowState(state, activeId)).toBe('active');
        expect(selectMarkAllSeenRowState(state, queuedId)).toBe('queued');
        expect(selectCanMarkAllSeen(state)).toBe(false);

        dismissCalls[0].resolve();
        await vi.waitFor(() => expect(dismissCalls).toHaveLength(2));
        state = useVrcNotificationStore.getState();
        expect(state.markAllSeenProgress).toMatchObject({
            done: 2,
            activeId: queuedId,
            queuedIds: []
        });
        expect(state.unseenCount).toBe(1);

        dismissCalls[1].resolve();
        await expect(marking).resolves.toEqual({ failedCount: 0 });
        expect(useVrcNotificationStore.getState().markAllSeenProgress).toBe(
            null
        );
    });

    it('dismisses recent seen notifications that still offer a dismiss response', async () => {
        const dismissResponse = {
            type: 'delete',
            icon: 'check',
            text: 'Acknowledge and dismiss this notification'
        };
        const recentSeen = {
            id: 'notif_recent_seen',
            type: 'group.announcement',
            version: 2,
            seen: true,
            responses: [dismissResponse],
            created_at: new Date().toISOString()
        };
        const oldSeen = {
            ...recentSeen,
            id: 'notif_old_seen',
            created_at: '2020-01-01T00:00:00.000Z'
        };
        const recentWithoutDismiss = {
            id: 'notif_recent_plain',
            type: 'group.announcement',
            version: 2,
            seen: true,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(recentSeen);
        upsertVrcNotification(oldSeen);
        upsertVrcNotification(recentWithoutDismiss);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );
        expect(useVrcNotificationStore.getState().unseenCount).toBe(0);
        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            true
        );

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        expect(
            notificationActionMocks.sendNotificationButtonResponse
        ).toHaveBeenCalledTimes(1);
        expect(
            notificationActionMocks.sendNotificationButtonResponse
        ).toHaveBeenCalledWith(
            expect.objectContaining({
                notification: expect.objectContaining({ id: recentSeen.id }),
                response: dismissResponse
            })
        );
        expect(commandMocks.markSeenBatch).not.toHaveBeenCalled();
    });

    it('reports a failed dismissal of a seen notification without marking it read', async () => {
        const recentSeen = {
            id: 'notif_recent_seen',
            type: 'group.announcement',
            version: 2,
            seen: true,
            responses: [{ type: 'delete', icon: 'check', text: 'Dismiss' }],
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(recentSeen);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([recentSeen])
        );
        notificationActionMocks.sendNotificationButtonResponse.mockRejectedValue(
            new Error('Too many requests')
        );

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 1
        });

        expect(commandMocks.markSeenBatch).not.toHaveBeenCalled();
        expect(
            selectMarkAllSeenRowState(
                useVrcNotificationStore.getState(),
                recentSeen.id
            )
        ).toBe('failed');
    });

    it('keeps mark-all-seen running once and marks failed dismissals read instead', async () => {
        const announcement = {
            id: 'notif_announcement',
            type: 'group.announcement',
            version: 2,
            seen: false,
            responses: [{ type: 'delete', icon: 'check', text: 'Dismiss' }],
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(announcement);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([{ ...announcement, seen: true }])
        );
        const dismissal = createDeferred<void>();
        notificationActionMocks.sendNotificationButtonResponse.mockReturnValue(
            dismissal.promise
        );

        const marking = markAllVrcNotificationsSeen();
        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });
        dismissal.reject(new Error('Too many requests'));

        await expect(marking).resolves.toEqual({ failedCount: 0 });
        expect(
            notificationActionMocks.sendNotificationButtonResponse
        ).toHaveBeenCalledTimes(1);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                {
                    id: announcement.id,
                    version: 2
                }
            ]
        });
        const state = useVrcNotificationStore.getState();
        expect(state.markAllSeenProgress).toBe(null);
        expect(
            state.rows.find((row) => row.id === announcement.id)
        ).toMatchObject({ seen: true });
        expect(selectMarkAllSeenRowState(state, announcement.id)).toBe(null);
    });

    it('drops a same-account load that finishes after a direct reset', async () => {
        const staleLoad = createDeferred<NotificationRow[]>();
        notificationRepositoryMock.queryNotificationsPage.mockReturnValueOnce(
            staleLoad.promise.then(notificationPage)
        );

        const load = loadVrcNotificationsForCurrentUser();
        resetVrcNotificationState();
        staleLoad.resolve([
            {
                id: 'notif_stale',
                type: 'inviteResponse',
                version: 2,
                seen: false,
                created_at: '2026-08-16T02:00:00.000Z'
            }
        ]);
        await expect(load).resolves.toEqual([
            expect.objectContaining({ id: 'notif_stale' })
        ]);

        expect(useVrcNotificationStore.getState()).toMatchObject({
            rows: [],
            unseenCount: 0,
            loadStatus: 'idle'
        });
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
    });

    it('drops a same-account load failure that lands after a direct reset', async () => {
        const staleLoad = createDeferred<NotificationRow[]>();
        notificationRepositoryMock.queryNotificationsPage.mockReturnValueOnce(
            staleLoad.promise.then(notificationPage)
        );

        const load = loadVrcNotificationsForCurrentUser();
        resetVrcNotificationState();
        staleLoad.reject(new Error('stale failure'));

        await expect(load).resolves.toEqual([]);
        expect(useVrcNotificationStore.getState()).toMatchObject({
            loadStatus: 'idle',
            detail: ''
        });
    });

    it('clears rows and reports the missing session when no user is signed in', async () => {
        upsertVrcNotification({
            id: 'notif_unseen',
            type: 'invite',
            version: 2,
            seen: false
        });
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(1);
        useRuntimeStore.getState().setAuthBootstrap({ currentUserId: '' });

        await expect(loadVrcNotificationsForCurrentUser()).resolves.toEqual([]);

        expect(useVrcNotificationStore.getState()).toMatchObject({
            rows: [],
            unseenCount: 0,
            loadStatus: 'idle',
            detail: i18n.t('view.notifications.toast.no_current_user_session')
        });
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).not.toHaveBeenCalled();
    });

    it('falls back to a plain load when refreshing without a session', async () => {
        useRuntimeStore.getState().setAuthBootstrap({ currentUserId: '' });

        await expect(refreshVrcNotificationsForCurrentUser()).resolves.toEqual(
            []
        );

        expect(commandMocks.sync).not.toHaveBeenCalled();
    });

    it('refreshes from VRChat when the center opens but not when it closes', async () => {
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );

        setVrcNotificationCenterOpen(false);
        expect(useVrcNotificationStore.getState().isCenterOpen).toBe(false);
        expect(commandMocks.sync).not.toHaveBeenCalled();

        openVrcNotificationCenter();
        expect(useVrcNotificationStore.getState()).toMatchObject({
            isCenterOpen: true,
            loadStatus: 'running'
        });
        await vi.waitFor(() =>
            expect(useVrcNotificationStore.getState().loadStatus).toBe('ready')
        );
        expect(commandMocks.sync).toHaveBeenCalledOnce();
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledWith({ userId: 'usr_me', limit: 500 });
    });

    it('swallows a refresh failure triggered by opening the center', async () => {
        commandMocks.sync.mockRejectedValue(new Error('sync failed'));
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );

        setVrcNotificationCenterOpen(true);

        await vi.waitFor(() =>
            expect(useVrcNotificationStore.getState()).toMatchObject({
                loadStatus: 'error',
                detail: 'sync failed'
            })
        );
    });

    it('mirrors the unseen count into the shell as rows change', () => {
        upsertVrcNotification({
            id: 'notif_a',
            type: 'invite',
            version: 2,
            seen: false
        });
        upsertVrcNotification({
            id: 'notif_b',
            type: 'invite',
            version: 2,
            seen: false
        });
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(2);

        markVrcNotificationsSeen(' notif_a ');
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(1);

        expireVrcNotifications(['notif_b']);
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
        expect(
            useVrcNotificationStore
                .getState()
                .rows.find((row) => row.id === 'notif_b')
        ).toMatchObject({ expired: true, seen: true });

        upsertVrcNotification({
            id: 'notif_c',
            type: 'invite',
            version: 2,
            seen: false
        });
        resetVrcNotificationState();
        expect(useShellStore.getState().vrcUnseenNotificationCount).toBe(0);
    });

    it('ignores upserts without an id and blank id lists', () => {
        upsertVrcNotification({ id: '', type: 'invite', seen: false });
        markVrcNotificationsSeen(['', '  ']);
        expireVrcNotifications([]);
        patchVrcNotification('  ', { worldName: 'World' });

        expect(useVrcNotificationStore.getState().rows).toEqual([]);
    });

    it('patches non-empty display fields and mirrors world fields into details', () => {
        upsertVrcNotification({
            id: 'notif_patch',
            type: 'invite',
            version: 2,
            seen: true,
            senderDisplayName: 'Old Name',
            details: { worldId: 'wrld_1' }
        });

        patchVrcNotification(' notif_patch ', {
            senderDisplayName: 'New Name',
            senderUsername: '  ',
            worldName: 'World One',
            displayLocation: 'World One #123'
        });

        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            senderDisplayName: 'New Name',
            worldName: 'World One',
            displayLocation: 'World One #123',
            details: {
                worldId: 'wrld_1',
                worldName: 'World One',
                displayLocation: 'World One #123'
            }
        });
        expect(
            useVrcNotificationStore.getState().rows[0].senderUsername
        ).toBeUndefined();
    });

    it('keeps the same rows when a patch carries only blank fields', () => {
        upsertVrcNotification({
            id: 'notif_patch',
            type: 'invite',
            version: 2,
            seen: true
        });
        const rows = useVrcNotificationStore.getState().rows;

        patchVrcNotification('notif_patch', { worldName: '   ' });

        expect(useVrcNotificationStore.getState().rows).toBe(rows);
    });

    it('clears a failed flag once the row is later seen or expired', async () => {
        const first = {
            id: 'notif_first',
            type: 'invite',
            version: 2,
            seen: false
        };
        const second = { ...first, id: 'notif_second' };
        upsertVrcNotification(first);
        upsertVrcNotification(second);
        useVrcNotificationStore.setState({
            markAllSeenFailedIds: [first.id, second.id]
        });

        markVrcNotificationsSeen(first.id);
        expireVrcNotifications(second.id);

        expect(useVrcNotificationStore.getState().markAllSeenFailedIds).toEqual(
            []
        );
    });

    it('treats a read of a missing, already read or unscoped notification as a no-op', async () => {
        const seenRow = {
            id: 'notif_seen',
            type: 'inviteResponse',
            version: 2,
            seen: true
        };

        await expect(markVrcNotificationRead(null)).resolves.toEqual({
            remoteFailed: false,
            message: ''
        });
        await expect(markVrcNotificationRead(seenRow)).resolves.toEqual({
            remoteFailed: false,
            message: ''
        });
        useRuntimeStore.getState().setAuthBootstrap({ currentUserId: '' });
        await expect(
            markVrcNotificationRead({
                ...seenRow,
                seen: false
            })
        ).resolves.toEqual({ remoteFailed: false, message: '' });

        expect(commandMocks.markSeenBatch).not.toHaveBeenCalled();
    });

    it('keeps a pending optimistic read applied to rows loaded mid-batch', async () => {
        const unseen = {
            id: 'notif_pending',
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
        upsertVrcNotification(unseen);
        const batch = createDeferred<unknown>();
        commandMocks.markSeenBatch.mockReturnValueOnce(batch.promise);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([unseen])
        );

        const reading = markVrcNotificationRead(unseen);
        await loadVrcNotificationsForCurrentUser();

        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: unseen.id,
            seen: true
        });
        batch.resolve({
            total: 1,
            succeeded: 1,
            failed: 0,
            items: [
                {
                    id: unseen.id,
                    state: 'succeeded',
                    attempts: 1,
                    message: ''
                }
            ],
            lastError: null
        });
        await expect(reading).resolves.toEqual({
            remoteFailed: false,
            message: ''
        });
    });

    it('stops dismissing and leaves progress alone after a reset mid mark-all-seen', async () => {
        const responses = [{ type: 'delete', icon: 'check', text: 'Dismiss' }];
        const now = new Date().toISOString();
        upsertVrcNotification({
            id: 'notif_one',
            type: 'group.announcement',
            version: 2,
            seen: false,
            responses,
            created_at: now
        });
        upsertVrcNotification({
            id: 'notif_two',
            type: 'group.announcement',
            version: 2,
            seen: false,
            responses,
            created_at: now
        });
        const dismissal = createDeferred<void>();
        notificationActionMocks.sendNotificationButtonResponse.mockReturnValueOnce(
            dismissal.promise
        );
        // 该账号从未加载过：只有开头那一次补拉，reset 之后不得再重查。
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );

        const marking = markAllVrcNotificationsSeen();
        await vi.waitFor(() =>
            expect(
                notificationActionMocks.sendNotificationButtonResponse
            ).toHaveBeenCalledOnce()
        );
        resetVrcNotificationState();
        dismissal.resolve();

        await expect(marking).resolves.toEqual({ failedCount: 0 });
        expect(
            notificationActionMocks.sendNotificationButtonResponse
        ).toHaveBeenCalledOnce();
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledTimes(1);
        expect(useVrcNotificationStore.getState()).toMatchObject({
            rows: [],
            markAllSeenProgress: null,
            markAllSeenFailedIds: []
        });
    });
});

describe('多账号通知范围（per-owner）', () => {
    function seedAccounts(userIds: string[]) {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: userIds.map((userId) => ({
                userId,
                displayName: userId,
                username: userId,
                avatarUrl: null,
                session: 'offline' as const,
                friendCount: null,
                feedCount: null,
                unreadNotificationCount: null
            })),
            identities: [],
            order: userIds
        });
    }

    function row(id: string, createdAt: string, seen = false) {
        return {
            id,
            type: 'inviteResponse',
            version: 2,
            seen,
            created_at: createdAt
        };
    }

    /** 合流行：带账号归属（后端 `owner_user_id`）。 */
    function ownedRow(
        id: string,
        createdAt: string,
        ownerUserId: string,
        seen = false
    ) {
        return { ...row(id, createdAt, seen), ownerUserId };
    }

    beforeEach(() => {
        notificationRepositoryMock.queryNotificationsPage.mockReset();
        notificationRepositoryMock.seenNotificationV2.mockReset();
        notificationRepositoryMock.seenNotificationV2.mockResolvedValue(
            undefined
        );
        commandMocks.markSeenBatch.mockReset();
        commandMocks.sync.mockReset();
        notificationActionMocks.sendNotificationButtonResponse.mockReset();
        commandMocks.markSeenBatch.mockImplementation(
            async ({ items }: { items: Array<{ id: string }> }) => ({
                total: items.length,
                succeeded: items.length,
                failed: 0,
                items: items.map((item) => ({
                    id: item.id,
                    state: 'succeeded',
                    attempts: 1,
                    message: ''
                })),
                lastError: null
            })
        );
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_me',
            currentUserEndpoint: 'https://api.example.test/api/1'
        });
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        resetVrcNotificationState();
    });

    afterEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        resetVrcNotificationState();
    });

    it('issues one merged query and stores rows by their owner', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage(
                [
                    ownedRow(
                        'notif_other',
                        '2026-08-16T03:00:00.000Z',
                        'usr_other'
                    ),
                    ownedRow('notif_me', '2026-08-16T01:00:00.000Z', 'usr_me'),
                    ownedRow(
                        'notif_other_old',
                        '2026-08-16T00:30:00.000Z',
                        'usr_other'
                    )
                ],
                { hasMore: false }
            )
        );

        await loadVrcNotificationsForCurrentUser();

        // 聚合态只发一次跨账号查询（账号列表整包传入）。
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledTimes(1);
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledWith({
            userId: 'usr_me',
            ownerUserIds: ['usr_me', 'usr_other'],
            limit: 500
        });
        const state = useVrcNotificationStore.getState();
        // 视图按时间归并；各账号的行各自留在自己的桶里。
        expect(state.rows.map((entry) => entry.id)).toEqual([
            'notif_other',
            'notif_me',
            'notif_other_old'
        ]);
        expect(Object.keys(state.rowsByOwner).sort()).toEqual([
            'usr_me',
            'usr_other'
        ]);
        // 红点：合流 = 全部账号之和。
        expect(state.unseenCount).toBe(3);
        expect(state.totalUnseen).toBe(3);
        expect(state.unseenByOwner).toEqual({ usr_me: 1, usr_other: 2 });
    });

    it('pages older notifications with the merged cursor kept verbatim', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const nextCursor = {
            createdAt: '2026-08-16T00:30:00.000Z',
            id: 'notif_other_old',
            ownerUserId: 'usr_other'
        };
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(
                [
                    ownedRow(
                        'notif_other',
                        '2026-08-16T03:00:00.000Z',
                        'usr_other'
                    ),
                    ownedRow(
                        'notif_other_old',
                        '2026-08-16T00:30:00.000Z',
                        'usr_other'
                    )
                ],
                { nextCursor, hasMore: true }
            )
        );

        await loadVrcNotificationsForCurrentUser();
        expect(useVrcNotificationStore.getState().olderCursor).toEqual(
            nextCursor
        );

        const olderCursor = {
            createdAt: '2026-08-15T00:00:00.000Z',
            id: 'notif_me_old',
            ownerUserId: 'usr_me'
        };
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(
                [
                    ownedRow(
                        'notif_me_old',
                        '2026-08-15T00:00:00.000Z',
                        'usr_me'
                    ),
                    // 归属解析不出的行不得落进任何账号桶（否则写操作会以错误账号执行）。
                    row('notif_orphan', '2026-08-14T00:00:00.000Z')
                ],
                { nextCursor: olderCursor, hasMore: false }
            )
        );

        await loadOlderVrcNotificationsForCurrentUser();

        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledTimes(2);
        const olderCall =
            notificationRepositoryMock.queryNotificationsPage.mock
                .calls[1]?.[0];
        expect(olderCall).toMatchObject({
            userId: 'usr_me',
            ownerUserIds: ['usr_me', 'usr_other'],
            limit: 100
        });
        // 游标原样回传（同一个对象，含 ownerUserId）。
        expect(olderCall?.cursor).toBe(nextCursor);

        const state = useVrcNotificationStore.getState();
        expect(state.rowsByOwner.usr_me?.map((entry) => entry.id)).toEqual([
            'notif_me_old'
        ]);
        expect(state.rowsByOwner.usr_other?.map((entry) => entry.id)).toEqual([
            'notif_other',
            'notif_other_old'
        ]);
        expect(state.rows.some((entry) => entry.id === 'notif_orphan')).toBe(
            false
        );

        // 后端 has_more=false：停止翻页，不再发查询。
        await loadOlderVrcNotificationsForCurrentUser();
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledTimes(2);
    });

    it('resets the merged cursor when the account set changes', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const staleCursor = {
            createdAt: '2026-08-16T00:30:00.000Z',
            id: 'notif_other_old',
            ownerUserId: 'usr_other'
        };
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage(
                [
                    ownedRow(
                        'notif_other_old',
                        '2026-08-16T00:30:00.000Z',
                        'usr_other'
                    )
                ],
                { nextCursor: staleCursor, hasMore: true }
            )
        );
        await loadVrcNotificationsForCurrentUser();

        // 账号集合变化（新增账号）：旧游标的账号位次失效。
        seedAccounts(['usr_me', 'usr_other', 'usr_third']);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([
                ownedRow('notif_third', '2026-08-16T04:00:00.000Z', 'usr_third')
            ])
        );

        await loadOlderVrcNotificationsForCurrentUser();

        const reloadCall =
            notificationRepositoryMock.queryNotificationsPage.mock
                .calls[1]?.[0];
        expect(reloadCall).toMatchObject({
            userId: 'usr_me',
            ownerUserIds: ['usr_me', 'usr_other', 'usr_third'],
            limit: 500
        });
        // 从顶部重查，绝不带着旧游标翻页。
        expect(reloadCall).not.toHaveProperty('cursor');
        expect(
            useVrcNotificationStore.getState().rows.map((entry) => entry.id)
        ).toEqual(['notif_third']);
    });

    it('queries only the focused account and scopes the red dot to it', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        notificationRepositoryMock.queryNotificationsPage.mockImplementation(
            async ({
                userId,
                ownerUserIds
            }: {
                userId: string;
                ownerUserIds?: string[];
            }) =>
                ownerUserIds
                    ? notificationPage([
                          ownedRow(
                              'notif_other',
                              '2026-08-16T03:00:00.000Z',
                              'usr_other'
                          ),
                          ownedRow(
                              'notif_me',
                              '2026-08-16T01:00:00.000Z',
                              'usr_me'
                          )
                      ])
                    : notificationPage(
                          userId === 'usr_other'
                              ? [row('notif_other', '2026-08-16T03:00:00.000Z')]
                              : [row('notif_me', '2026-08-16T01:00:00.000Z')]
                      )
        );
        // 先在合流态把两个账号都读进来。
        await loadVrcNotificationsForCurrentUser();

        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        notificationRepositoryMock.queryNotificationsPage.mockClear();
        await loadVrcNotificationsForCurrentUser();

        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledTimes(1);
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledWith({ userId: 'usr_other', limit: 500 });
        const state = useVrcNotificationStore.getState();
        expect(state.rows.map((entry) => entry.id)).toEqual(['notif_other']);
        expect(state.unseenCount).toBe(1);
        // 另一账号的行仍在 store 里（切回合流时不必重查），只是不进视图。
        expect(state.totalUnseen).toBe(2);
    });

    it('resolves the focused scope even when the focused account is the active one', () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_me');

        // 聚焦的就是活跃账号：仍然是聚焦态，绝不能落进聚合分支。
        expect(resolveNotificationAccountScope('usr_me')).toEqual({
            mode: 'focused',
            ownerUserIds: ['usr_me']
        });

        useAccountScopeStore.getState().restoreMergedView();
        expect(resolveNotificationAccountScope('usr_me')).toEqual({
            mode: 'aggregate',
            ownerUserIds: ['usr_me', 'usr_other']
        });
    });

    it('keeps a single-account view when the focused account is the active one', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        notificationRepositoryMock.queryNotificationsPage.mockImplementation(
            async ({ userId }: { userId: string }) =>
                notificationPage(
                    userId === 'usr_me'
                        ? [row('notif_me', '2026-08-16T01:00:00.000Z')]
                        : [row('notif_other', '2026-08-16T03:00:00.000Z')]
                )
        );

        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        await loadVrcNotificationsForCurrentUser();

        // 只查聚焦账号（不带 ownerUserIds）；另一账号的通知不得混进视图。
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledTimes(1);
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledWith({ userId: 'usr_me', limit: 500 });
        const state = useVrcNotificationStore.getState();
        expect(state.viewScope).toEqual({
            kind: 'owner',
            ownerUserId: 'usr_me'
        });
        expect(state.rows.map((entry) => entry.id)).toEqual(['notif_me']);
        expect(state.unseenCount).toBe(1);
    });

    it('routes a realtime upsert to the account that owns the projection', () => {
        seedAccounts(['usr_me', 'usr_other']);
        upsertVrcNotification(
            row('notif_other_live', '2026-08-16T05:00:00.000Z'),
            'usr_other'
        );

        const state = useVrcNotificationStore.getState();
        expect(state.rowsByOwner.usr_other?.map((entry) => entry.id)).toEqual([
            'notif_other_live'
        ]);
        expect(state.rowsByOwner.usr_me).toBeUndefined();
        expect(state.unseenByOwner).toEqual({ usr_other: 1 });
        expect(state.totalUnseen).toBe(1);
    });

    it('keeps the single-account path untouched', async () => {
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([row('notif_me', '2026-08-16T01:00:00.000Z')])
        );

        await loadVrcNotificationsForCurrentUser();

        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledTimes(1);
        const state = useVrcNotificationStore.getState();
        expect(state.rows.map((entry) => entry.id)).toEqual(['notif_me']);
        expect(state.viewScope).toEqual({
            kind: 'owner',
            ownerUserId: 'usr_me'
        });
    });

    it('marks a secondary account row read as that account (v1 and v2)', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const otherV2Row = row('notif_other', '2026-08-16T03:00:00.000Z');
        const otherV1Row = {
            id: 'notif_other_v1',
            type: 'friendRequest',
            version: 1,
            seen: false,
            created_at: '2026-08-16T02:00:00.000Z'
        };
        upsertVrcNotification(otherV2Row, 'usr_other');
        upsertVrcNotification(otherV1Row, 'usr_other');

        await markVrcNotificationRead(otherV2Row);
        await markVrcNotificationRead(otherV1Row);

        // 副账号的行必须以该账号身份走命令（远端 + 本地），v1 行不再被前端跳过。
        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(2);
        expect(commandMocks.markSeenBatch).toHaveBeenNthCalledWith(1, {
            items: [{ id: 'notif_other', version: 2 }],
            actingUserId: 'usr_other'
        });
        expect(commandMocks.markSeenBatch).toHaveBeenNthCalledWith(2, {
            items: [{ id: 'notif_other_v1', version: 1 }],
            actingUserId: 'usr_other'
        });
        expect(
            notificationRepositoryMock.seenNotificationV2
        ).not.toHaveBeenCalled();
        expect(
            useVrcNotificationStore
                .getState()
                .rowsByOwner.usr_other?.map((entry) => entry.seen)
        ).toEqual([true, true]);
    });

    it('keeps the field out of the batch for the session account rows', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const myRow = row('notif_me', '2026-08-16T01:00:00.000Z');
        upsertVrcNotification(myRow, 'usr_me');

        await markVrcNotificationRead(myRow);

        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_me', version: 2 }]
        });
        expect(commandMocks.markSeenBatch.mock.calls[0][0]).not.toHaveProperty(
            'actingUserId'
        );
    });

    it('keeps the field out of the batch when the focused account is the session one', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        const myRow = row('notif_me', '2026-08-16T01:00:00.000Z');
        upsertVrcNotification(myRow, 'usr_me');

        await markVrcNotificationRead(myRow);

        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_me', version: 2 }]
        });
    });

    it('marks the focused secondary account rows as that account', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        const otherRow = row('notif_other', '2026-08-16T03:00:00.000Z');
        upsertVrcNotification(otherRow, 'usr_other');

        await markVrcNotificationRead(otherRow);

        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_other', version: 2 }],
            actingUserId: 'usr_other'
        });
    });

    it('never mixes accounts in one mark-all-seen batch', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        upsertVrcNotification(
            row('notif_me', '2026-08-16T01:00:00.000Z'),
            'usr_me'
        );
        upsertVrcNotification(
            row('notif_other', '2026-08-16T03:00:00.000Z'),
            'usr_other'
        );
        upsertVrcNotification(
            row('notif_other_2', '2026-08-16T02:00:00.000Z'),
            'usr_other'
        );
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );

        await markAllVrcNotificationsSeen();

        // 每个账号各发一批：不同账号绝不混进同一个 batch。
        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(2);
        const batches = commandMocks.markSeenBatch.mock.calls.map(
            (call) =>
                call[0] as {
                    items: Array<{ id: string }>;
                    actingUserId?: string;
                }
        );
        const meBatch = batches.find((batch) =>
            batch.items.some((item) => item.id === 'notif_me')
        );
        const otherBatch = batches.find((batch) =>
            batch.items.some((item) => item.id === 'notif_other')
        );
        expect(meBatch?.items.map((item) => item.id)).toEqual(['notif_me']);
        expect(otherBatch?.items.map((item) => item.id).sort()).toEqual([
            'notif_other',
            'notif_other_2'
        ]);
        // 主会话账号不带字段；副账号带自己的身份。
        expect(meBatch).not.toHaveProperty('actingUserId');
        expect(otherBatch).toMatchObject({ actingUserId: 'usr_other' });
    });

    it('keeps marking the other accounts when a secondary account batch fails', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        upsertVrcNotification(
            row('notif_me', '2026-08-16T01:00:00.000Z'),
            'usr_me'
        );
        upsertVrcNotification(
            row('notif_other', '2026-08-16T03:00:00.000Z'),
            'usr_other'
        );
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );
        commandMocks.markSeenBatch.mockImplementation(
            async ({
                items,
                actingUserId
            }: {
                items: Array<{ id: string; version: number }>;
                actingUserId?: string;
            }) => {
                if (actingUserId) {
                    throw new Error('该账号凭据已过期，请重新登录');
                }
                return {
                    total: items.length,
                    succeeded: items.length,
                    failed: 0,
                    items: items.map((item) => ({
                        id: item.id,
                        state: 'succeeded',
                        attempts: 1,
                        message: ''
                    })),
                    lastError: null
                };
            }
        );

        // 副账号批次失败不牵连主会话账号；收尾原样抛出后端文案。
        await expect(markAllVrcNotificationsSeen()).rejects.toThrow(
            '该账号凭据已过期，请重新登录'
        );

        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(2);
        expect(
            useVrcNotificationStore.getState().markAllSeenFailedIds
        ).toContain('notif_other');
    });
});

/**
 * 「全部已读」必须覆盖作用域内**尚未加载**的未读行。
 *
 * 聚合卡片的「未读 M」是后端全量计数（v1+v2 里 `seen = 0` 且未过期的全部行），
 * 而标记过去只遍历已加载的 `store.rows` —— 没翻到的未读永远清不掉。
 */
describe('全部已读：先补拉尚未加载的未读行', () => {
    function seedAccounts(userIds: string[]) {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: userIds.map((userId) => ({
                userId,
                displayName: userId,
                username: userId,
                avatarUrl: null,
                session: 'offline' as const,
                friendCount: null,
                feedCount: null,
                unreadNotificationCount: null
            })),
            identities: [],
            order: userIds
        });
    }

    /** 未读行（v2 未读 = 已读判定里最常见的一档），带后端会同时给出的两个时间字段。 */
    function unreadRow(
        id: string,
        createdAt: string,
        overrides: Record<string, unknown> = {}
    ) {
        return {
            id,
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: createdAt,
            createdAt,
            ...overrides
        };
    }

    /** 合流行：带账号归属（后端 `owner_user_id`）。 */
    function ownedRow(
        id: string,
        createdAt: string,
        ownerUserId: string,
        overrides: Record<string, unknown> = {}
    ) {
        return { ...unreadRow(id, createdAt, overrides), ownerUserId };
    }

    type NotificationQuery = {
        userId?: string;
        ownerUserIds?: string[];
        limit?: number;
        cursor?: NotificationListCursor | null;
    };

    function queryCalls(): NotificationQuery[] {
        return notificationRepositoryMock.queryNotificationsPage.mock.calls.map(
            (call) => call[0] as NotificationQuery
        );
    }

    beforeEach(() => {
        notificationRepositoryMock.queryNotificationsPage.mockReset();
        notificationRepositoryMock.seenNotificationV2.mockReset();
        notificationRepositoryMock.seenNotificationV2.mockResolvedValue(
            undefined
        );
        commandMocks.markSeenBatch.mockReset();
        commandMocks.sync.mockReset();
        notificationActionMocks.sendNotificationButtonResponse.mockReset();
        notificationActionMocks.sendNotificationButtonResponse.mockResolvedValue(
            undefined
        );
        commandMocks.markSeenBatch.mockImplementation(
            async ({ items }: { items: Array<{ id: string }> }) => ({
                total: items.length,
                succeeded: items.length,
                failed: 0,
                items: items.map((item) => ({
                    id: item.id,
                    state: 'succeeded',
                    attempts: 1,
                    message: ''
                })),
                lastError: null
            })
        );
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_me',
            currentUserEndpoint: 'https://api.example.test/api/1'
        });
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        resetVrcNotificationState();
    });

    afterEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        resetVrcNotificationState();
    });

    /** 聚合首屏：每个账号一行未读，后端说还有更早的页（留下「还有未加载数据」的游标）。 */
    function mergedFirstPage() {
        return notificationPage(
            [
                ownedRow(
                    'notif_other_loaded',
                    '2026-08-16T02:00:00.000Z',
                    'usr_other'
                ),
                ownedRow(
                    'notif_me_loaded',
                    '2026-08-16T01:00:00.000Z',
                    'usr_me'
                )
            ],
            {
                nextCursor: {
                    createdAt: '2026-08-16T01:00:00.000Z',
                    id: 'notif_me_loaded',
                    ownerUserId: 'usr_me'
                },
                hasMore: true
            }
        );
    }

    it('backfills unloaded unread rows for every account in scope before marking them', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        notificationRepositoryMock.queryNotificationsPage.mockImplementation(
            async (query: NotificationQuery) => {
                if (query.ownerUserIds) {
                    return mergedFirstPage();
                }
                // 补拉：单账号、更早一页。
                return notificationPage([
                    unreadRow(
                        query.userId === 'usr_me'
                            ? 'notif_me_unloaded'
                            : 'notif_other_unloaded',
                        '2026-08-15T00:00:00.000Z'
                    )
                ]);
            }
        );

        await loadVrcNotificationsForCurrentUser();
        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        // 聚合态：范围内每个账号各补拉一次，起点是该账号自己已加载的最后一行。
        expect(queryCalls().slice(1)).toEqual([
            {
                userId: 'usr_me',
                limit: 100,
                cursor: {
                    createdAt: '2026-08-16T01:00:00.000Z',
                    id: 'notif_me_loaded'
                }
            },
            {
                userId: 'usr_other',
                limit: 100,
                cursor: {
                    createdAt: '2026-08-16T02:00:00.000Z',
                    id: 'notif_other_loaded'
                }
            }
        ]);
        // 补拉必须发生在任何已读批次之前。
        const firstBatchOrder =
            commandMocks.markSeenBatch.mock.invocationCallOrder[0];
        for (const order of notificationRepositoryMock.queryNotificationsPage.mock.invocationCallOrder.slice(
            1
        )) {
            expect(order).toBeLessThan(firstBatchOrder);
        }

        // 补拉到的未读行与已加载的行一起、按账号分批标掉。
        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(2);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                { id: 'notif_me_loaded', version: 2 },
                { id: 'notif_me_unloaded', version: 2 }
            ]
        });
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                { id: 'notif_other_loaded', version: 2 },
                { id: 'notif_other_unloaded', version: 2 }
            ],
            actingUserId: 'usr_other'
        });
    });

    it('keeps paging an account until there are no more pages', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const fullPageRows = [
            unreadRow('notif_me_unloaded_1', '2026-08-15T02:00:00.000Z'),
            ...Array.from({ length: 99 }, (_, index) =>
                unreadRow(
                    `notif_me_read_${index}`,
                    new Date(
                        Date.parse('2026-08-15T01:00:00.000Z') - index * 1000
                    ).toISOString(),
                    { seen: true }
                )
            )
        ];
        let meBackfillCalls = 0;
        notificationRepositoryMock.queryNotificationsPage.mockImplementation(
            async (query: NotificationQuery) => {
                if (query.ownerUserIds) {
                    return mergedFirstPage();
                }
                if (query.userId !== 'usr_me') {
                    return notificationPage([]);
                }
                meBackfillCalls += 1;
                return meBackfillCalls === 1
                    ? notificationPage(fullPageRows)
                    : notificationPage([
                          unreadRow(
                              'notif_me_unloaded_2',
                              '2026-08-14T00:00:00.000Z'
                          )
                      ]);
            }
        );

        await loadVrcNotificationsForCurrentUser();
        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        // 本页装满才继续翻；游标跟着本页最后一行走。
        expect(queryCalls().slice(1)).toEqual([
            {
                userId: 'usr_me',
                limit: 100,
                cursor: {
                    createdAt: '2026-08-16T01:00:00.000Z',
                    id: 'notif_me_loaded'
                }
            },
            {
                userId: 'usr_me',
                limit: 100,
                cursor: {
                    createdAt: fullPageRows[99].createdAt,
                    id: 'notif_me_read_98'
                }
            },
            { userId: 'usr_other', limit: 100, cursor: expect.anything() }
        ]);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                { id: 'notif_me_loaded', version: 2 },
                { id: 'notif_me_unloaded_1', version: 2 },
                { id: 'notif_me_unloaded_2', version: 2 }
            ]
        });
    });

    it('only backfills and marks the focused account', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const focusedRows = Array.from({ length: 500 }, (_, index) =>
            unreadRow(
                `notif_other_focused_${index}`,
                new Date(
                    Date.parse('2026-08-16T03:00:00.000Z') - index * 1000
                ).toISOString(),
                { seen: index > 0 }
            )
        );
        notificationRepositoryMock.queryNotificationsPage
            .mockResolvedValueOnce(mergedFirstPage())
            // 聚焦态重新加载：满页才会留下「还有更早数据」的游标。
            .mockResolvedValueOnce(notificationPage(focusedRows))
            .mockResolvedValueOnce(
                notificationPage([
                    unreadRow(
                        'notif_other_unloaded',
                        '2026-08-15T00:00:00.000Z'
                    )
                ])
            );
        await loadVrcNotificationsForCurrentUser();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        await loadVrcNotificationsForCurrentUser();

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        // 只补拉聚焦账号，范围外的账号一次都不查。
        expect(queryCalls().slice(2)).toEqual([
            {
                userId: 'usr_other',
                limit: 100,
                cursor: {
                    createdAt: focusedRows[499].createdAt,
                    id: 'notif_other_focused_499'
                }
            }
        ]);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(1);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                { id: 'notif_other_focused_0', version: 2 },
                { id: 'notif_other_unloaded', version: 2 }
            ],
            actingUserId: 'usr_other'
        });
        // 聚焦账号之外的未读行原封不动。
        expect(
            useVrcNotificationStore
                .getState()
                .rowsByOwner.usr_me?.find((row) => row.id === 'notif_me_loaded')
        ).toMatchObject({ seen: false });
    });

    it('never marks an account read when its backfill fails', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        notificationRepositoryMock.queryNotificationsPage
            .mockResolvedValueOnce(mergedFirstPage())
            .mockResolvedValueOnce(
                notificationPage([
                    unreadRow('notif_me_unloaded', '2026-08-15T00:00:00.000Z')
                ])
            )
            .mockRejectedValueOnce(new Error('database is locked'));
        await loadVrcNotificationsForCurrentUser();

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 1
        });

        // 补拉失败的账号：一行都不标（已加载的也不标），也不发它的批次。
        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(1);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                { id: 'notif_me_loaded', version: 2 },
                { id: 'notif_me_unloaded', version: 2 }
            ]
        });
        const state = useVrcNotificationStore.getState();
        expect(
            state.rowsByOwner.usr_other?.find(
                (row) => row.id === 'notif_other_loaded'
            )
        ).toMatchObject({ seen: false });
        // 失败要让用户看得见：行标成失败，计数不为零（聚合卡不会假装归零）。
        expect(state.markAllSeenFailedIds).toContain('notif_other_loaded');
    });

    it('marks every backend-unread row it backfills and skips seen or expired ones', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        notificationRepositoryMock.queryNotificationsPage
            .mockResolvedValueOnce(mergedFirstPage())
            .mockResolvedValueOnce(
                notificationPage([
                    unreadRow('notif_me_unread', '2026-08-15T04:00:00.000Z'),
                    unreadRow('notif_me_seen', '2026-08-15T03:00:00.000Z', {
                        seen: true
                    }),
                    unreadRow('notif_me_expired', '2026-08-15T02:00:00.000Z', {
                        expired: true
                    }),
                    unreadRow(
                        'notif_me_v1_message',
                        '2026-08-15T01:00:00.000Z',
                        {
                            version: 1,
                            type: 'message'
                        }
                    ),
                    unreadRow(
                        'notif_me_v1_friend',
                        '2026-08-15T00:00:00.000Z',
                        {
                            version: 1,
                            type: 'friendRequest'
                        }
                    )
                ])
            )
            .mockResolvedValueOnce(notificationPage([]));
        await loadVrcNotificationsForCurrentUser();

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        // 批量目标 = 后端计数口径：seen=0 且未过期的行全标（v1 message 也在内）；
        // 已读 / 过期行不算。
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                { id: 'notif_me_loaded', version: 2 },
                { id: 'notif_me_unread', version: 2 },
                { id: 'notif_me_v1_message', version: 1 },
                { id: 'notif_me_v1_friend', version: 1 }
            ]
        });
    });

    it('marks backend-unread v1 rows the single row action does not cover', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const message = {
            id: 'notif_v1_message',
            type: 'message',
            version: 1,
            seen: false,
            created_at: '2026-08-16T03:00:00.000Z'
        };
        const boop = {
            id: 'notif_v1_boop',
            type: 'boop',
            version: 1,
            seen: false,
            created_at: '2026-08-16T02:00:00.000Z'
        };
        const groupInvite = {
            id: 'notif_v1_group_invite',
            type: 'group.invite',
            version: 1,
            seen: false,
            created_at: '2026-08-16T01:00:00.000Z'
        };
        const seenV1 = {
            id: 'notif_v1_seen',
            type: 'message',
            version: 1,
            seen: true,
            created_at: '2026-08-16T00:30:00.000Z'
        };
        const expiredV1 = {
            id: 'notif_v1_expired',
            type: 'message',
            version: 1,
            seen: false,
            expired: true,
            created_at: '2026-08-16T00:00:00.000Z'
        };
        for (const notification of [
            message,
            boop,
            groupInvite,
            seenV1,
            expiredV1
        ]) {
            upsertVrcNotification(notification, 'usr_me');
        }
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        // v1 message / boop / group.invite 的 seen=0 行全部走已读批次（seeNotification）；
        // 已读行与过期行不算未读。
        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(1);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [
                { id: 'notif_v1_message', version: 1 },
                { id: 'notif_v1_boop', version: 1 },
                { id: 'notif_v1_group_invite', version: 1 }
            ]
        });
    });

    it('keeps the single row read action limited to its original types', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const message = {
            id: 'notif_v1_message',
            type: 'message',
            version: 1,
            seen: false,
            created_at: '2026-08-16T03:00:00.000Z'
        };
        const boop = {
            id: 'notif_v1_boop',
            type: 'boop',
            version: 1,
            seen: false,
            created_at: '2026-08-16T02:00:00.000Z'
        };
        const groupInvite = {
            id: 'notif_v1_group_invite',
            type: 'group.invite',
            version: 1,
            seen: false,
            created_at: '2026-08-16T01:00:00.000Z'
        };
        const friendRequest = {
            id: 'notif_v1_friend',
            type: 'friendRequest',
            version: 1,
            seen: false,
            created_at: '2026-08-16T00:00:00.000Z'
        };
        for (const notification of [
            message,
            boop,
            groupInvite,
            friendRequest
        ]) {
            upsertVrcNotification(notification, 'usr_me');
        }

        // 单行「标为已读」的口径不变：这三类不触发任何批次，也不补拉。
        for (const notification of [message, boop, groupInvite]) {
            await expect(
                markVrcNotificationRead(notification)
            ).resolves.toEqual({ remoteFailed: false, message: '' });
        }
        expect(commandMocks.markSeenBatch).not.toHaveBeenCalled();
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).not.toHaveBeenCalled();

        // v1 好友请求仍是单行动作认的类型。
        await expect(markVrcNotificationRead(friendRequest)).resolves.toEqual({
            remoteFailed: false,
            message: ''
        });
        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(1);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_v1_friend', version: 1 }]
        });
    });

    it('backfills an account that was never loaded into the store', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        // 只加载过 usr_me（且已到底）；usr_other 从未加载过。
        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage([
                unreadRow('notif_me_loaded', '2026-08-16T01:00:00.000Z')
            ])
        );
        await loadVrcNotificationsForCurrentUser();
        useAccountScopeStore.getState().restoreMergedView();
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValueOnce(
            notificationPage([
                unreadRow('notif_other_unloaded', '2026-08-15T00:00:00.000Z')
            ])
        );

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        // 从未加载过的账号从顶部起查一次；已加载到底的账号零查询。
        expect(queryCalls().slice(1)).toEqual([
            { userId: 'usr_other', limit: 100, cursor: null }
        ]);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_me_loaded', version: 2 }]
        });
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_other_unloaded', version: 2 }],
            actingUserId: 'usr_other'
        });
    });

    it('does not query accounts that are already loaded to the end', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage(
                [
                    ownedRow(
                        'notif_other_loaded',
                        '2026-08-16T02:00:00.000Z',
                        'usr_other'
                    ),
                    ownedRow(
                        'notif_me_loaded',
                        '2026-08-16T01:00:00.000Z',
                        'usr_me'
                    )
                ],
                { hasMore: false }
            )
        );
        await loadVrcNotificationsForCurrentUser();

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 0
        });

        // 游标为 null = 已加载到底：补拉零查询（不会因为「全部已读」多打后端）。
        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).toHaveBeenCalledTimes(1);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(2);
    });

    it('keeps a single row read free of backfill queries', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const otherRow = ownedRow(
            'notif_other_loaded',
            '2026-08-16T02:00:00.000Z',
            'usr_other'
        );
        upsertVrcNotification(otherRow, 'usr_other');

        await expect(markVrcNotificationRead(otherRow)).resolves.toEqual({
            remoteFailed: false,
            message: ''
        });

        expect(
            notificationRepositoryMock.queryNotificationsPage
        ).not.toHaveBeenCalled();
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_other_loaded', version: 2 }],
            actingUserId: 'usr_other'
        });
    });
});

describe('已读后立刻刷新注册表未读计数', () => {
    function seedSingleAccount(unreadNotificationCount: number) {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [
                {
                    userId: 'usr_me',
                    displayName: 'usr_me',
                    username: 'usr_me',
                    avatarUrl: null,
                    session: 'active' as const,
                    friendCount: null,
                    feedCount: null,
                    unreadNotificationCount
                }
            ],
            identities: [],
            order: ['usr_me']
        });
    }

    function overview(unreadNotificationCount: number) {
        return [
            {
                ownerUserId: 'usr_me',
                friendCount: 7,
                feedCount: 11,
                unreadNotificationCount,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            }
        ];
    }

    function unreadRow(id: string) {
        return {
            id,
            type: 'inviteResponse',
            version: 2,
            seen: false,
            created_at: new Date().toISOString()
        };
    }

    beforeEach(() => {
        notificationRepositoryMock.queryNotificationsPage.mockReset();
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );
        commandMocks.markSeenBatch.mockReset();
        commandMocks.markSeenBatch.mockImplementation(
            async ({ items }: { items: Array<{ id: string }> }) => ({
                total: items.length,
                succeeded: items.length,
                failed: 0,
                items: items.map((item) => ({
                    id: item.id,
                    state: 'succeeded',
                    attempts: 1,
                    message: ''
                })),
                lastError: null
            })
        );
        commandMocks.sync.mockReset();
        commandMocks.overviewList.mockReset();
        notificationActionMocks.sendNotificationButtonResponse.mockReset();
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_me',
            currentUserEndpoint: 'https://api.example.test/api/1'
        });
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        resetVrcNotificationState();
        seedSingleAccount(3);
    });

    afterEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        resetVrcNotificationState();
    });

    it('marks the registry unread count down after mark-all-seen', async () => {
        commandMocks.overviewList.mockResolvedValue(overview(0));
        upsertVrcNotification(unreadRow('notif_a'));

        await markAllVrcNotificationsSeen();

        expect(commandMocks.overviewList).toHaveBeenCalled();
        expect(
            useAccountRegistryStore.getState().accountsById.usr_me
        ).toMatchObject({
            unreadNotificationCount: 0,
            friendCount: 7,
            feedCount: 11
        });
        // 通知 store 的后端未读镜像同步归零：按钮与卡片数字同源。
        expect(useVrcNotificationStore.getState().backendUnreadTotal).toBe(0);
        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            false
        );
    });

    it('refreshes the registry unread count after a single row read', async () => {
        commandMocks.overviewList.mockResolvedValue(overview(2));
        const row = unreadRow('notif_single');
        upsertVrcNotification(row);

        await expect(markVrcNotificationRead(row)).resolves.toEqual({
            remoteFailed: false,
            message: ''
        });

        expect(commandMocks.overviewList).toHaveBeenCalledTimes(1);
        expect(
            useAccountRegistryStore.getState().accountsById.usr_me
                .unreadNotificationCount
        ).toBe(2);
        expect(useVrcNotificationStore.getState().backendUnreadTotal).toBe(2);
    });

    it('keeps the number visible when the backend still reports unread rows', async () => {
        // 标记失败（本地 seen 写不进去 / 账号被跳过）时计数如实保留，
        // 用户在卡片上直接看到「没清干净」，按钮也仍可点。
        commandMocks.overviewList.mockResolvedValue(overview(3));
        upsertVrcNotification(unreadRow('notif_failed'));
        commandMocks.markSeenBatch.mockResolvedValue({
            total: 1,
            succeeded: 0,
            failed: 1,
            items: [
                {
                    id: 'notif_failed',
                    state: 'remoteFailed',
                    attempts: 4,
                    message: 'Too many requests'
                }
            ],
            lastError: 'Too many requests'
        });

        await expect(markAllVrcNotificationsSeen()).resolves.toEqual({
            failedCount: 1
        });

        expect(
            useAccountRegistryStore.getState().accountsById.usr_me
                .unreadNotificationCount
        ).toBe(3);
        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            true
        );
    });

    it('skips the refresh once the session scope changed', async () => {
        commandMocks.overviewList.mockResolvedValue(overview(0));
        upsertVrcNotification(unreadRow('notif_scope'));
        const marking = markAllVrcNotificationsSeen();
        resetVrcNotificationState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_other',
            currentUserEndpoint: 'https://api.example.test/api/1'
        });
        await marking;

        expect(commandMocks.overviewList).not.toHaveBeenCalled();
        expect(
            useAccountRegistryStore.getState().accountsById.usr_me
                .unreadNotificationCount
        ).toBe(3);
    });
});

describe('markVrcNotificationsRead（一次标多行已读）', () => {
    function seedAccounts(userIds: string[]) {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: userIds.map((userId) => ({
                userId,
                displayName: userId,
                username: userId,
                avatarUrl: null,
                session: 'offline' as const,
                friendCount: null,
                feedCount: null,
                unreadNotificationCount: null
            })),
            identities: [],
            order: userIds
        });
    }

    function boopRow(id: string, seen = false): NotificationRow {
        return {
            id,
            type: 'boop',
            version: 2,
            seen,
            senderUserId: 'usr_sender',
            created_at: '2026-08-16T01:00:00.000Z'
        };
    }

    beforeEach(() => {
        notificationRepositoryMock.queryNotificationsPage.mockReset();
        notificationRepositoryMock.queryNotificationsPage.mockResolvedValue(
            notificationPage([])
        );
        notificationRepositoryMock.seenNotificationV2.mockReset();
        notificationRepositoryMock.seenNotificationV2.mockResolvedValue(
            undefined
        );
        commandMocks.markSeenBatch.mockReset();
        commandMocks.markSeenBatch.mockImplementation(
            async ({ items }: { items: Array<{ id: string }> }) => ({
                total: items.length,
                succeeded: items.length,
                failed: 0,
                items: items.map((item) => ({
                    id: item.id,
                    state: 'succeeded',
                    attempts: 1,
                    message: ''
                })),
                lastError: null
            })
        );
        commandMocks.sync.mockReset();
        commandMocks.overviewList.mockReset();
        commandMocks.overviewList.mockResolvedValue([]);
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_me',
            currentUserEndpoint: 'https://api.example.test/api/1'
        });
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        resetVrcNotificationState();
    });

    afterEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        resetVrcNotificationState();
    });

    it('sends one batch per owner and never mixes accounts', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const myBoop = boopRow('notif_boop_me');
        const otherBoop = boopRow('notif_boop_other');
        upsertVrcNotification(myBoop, 'usr_me');
        upsertVrcNotification(otherBoop, 'usr_other');

        await markVrcNotificationsRead([myBoop, otherBoop]);

        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(2);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_boop_me', version: 2 }]
        });
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_boop_other', version: 2 }],
            actingUserId: 'usr_other'
        });
        expect(
            useVrcNotificationStore.getState().rows.map((row) => row.seen)
        ).toEqual([true, true]);
    });

    it('skips rows that are already read', async () => {
        const seenBoop = boopRow('notif_boop_seen', true);
        const unseenBoop = boopRow('notif_boop_unseen');
        upsertVrcNotification(seenBoop);
        upsertVrcNotification(unseenBoop);

        await markVrcNotificationsRead([seenBoop, unseenBoop]);

        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(1);
        expect(commandMocks.markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'notif_boop_unseen', version: 2 }]
        });
    });

    it('sends no request when nothing is markable', async () => {
        const seenBoop = boopRow('notif_boop_seen', true);
        upsertVrcNotification(seenBoop);

        await markVrcNotificationsRead([seenBoop]);
        await markVrcNotificationsRead([]);

        expect(commandMocks.markSeenBatch).not.toHaveBeenCalled();
        expect(commandMocks.overviewList).not.toHaveBeenCalled();
    });

    it('keeps marking the other owners when one owner batch fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        seedAccounts(['usr_me', 'usr_other']);
        const myBoop = boopRow('notif_boop_me');
        const otherBoop = boopRow('notif_boop_other');
        upsertVrcNotification(myBoop, 'usr_me');
        upsertVrcNotification(otherBoop, 'usr_other');
        commandMocks.markSeenBatch.mockImplementation(
            async ({
                items,
                actingUserId
            }: {
                items: Array<{ id: string }>;
                actingUserId?: string;
            }) => {
                if (actingUserId) {
                    throw new Error('credentials expired');
                }
                return {
                    total: items.length,
                    succeeded: items.length,
                    failed: 0,
                    items: items.map((item) => ({
                        id: item.id,
                        state: 'succeeded',
                        attempts: 1,
                        message: ''
                    })),
                    lastError: null
                };
            }
        );

        await markVrcNotificationsRead([otherBoop, myBoop]);

        expect(commandMocks.markSeenBatch).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});
