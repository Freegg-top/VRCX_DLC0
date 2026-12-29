import { beforeEach, describe, expect, it, vi } from 'vitest';

import { onlineFeedEntry } from '@/components/feed/feedLiveTestEntries';
import { onlinePresence } from '@/test/presenceFixtures';

const serviceMocks = vi.hoisted(() => ({
    configRepository: {
        getString: vi.fn()
    },
    recordCurrentUserSnapshot: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: serviceMocks.configRepository
}));

vi.mock('./domainIngestionService', () => ({
    recordCurrentUserSnapshot: serviceMocks.recordCurrentUserSnapshot
}));

vi.mock('./shellIntegrationService', () => ({
    setTrayIconNotification: vi.fn(async () => undefined),
    setTaskbarOverlayNotification: vi.fn(async () => undefined)
}));

describe('realtimePresenceService projection boundary', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        serviceMocks.configRepository.getString.mockResolvedValue('[]');

        const { useFriendRosterStore } =
            await import('@/state/friendRosterStore');
        const { useFriendLocationTimeStore } =
            await import('@/state/friendLocationTimeStore');
        const { useRuntimeStore } = await import('@/state/runtimeStore');
        const { useFeedLiveStore } = await import('@/state/feedLiveStore');
        const { useSecondaryFriendRosterStore } =
            await import('@/state/secondaryFriendRosterStore');
        const { useShellStore } = await import('@/state/shellStore');
        const { useFriendLogStore } = await import('@/state/friendLogStore');
        const { resetVrcNotificationState } =
            await import('./vrcNotificationService');

        useFriendRosterStore.getState().resetRoster();
        useFriendLocationTimeStore.getState().reset();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.example.test',
            currentUserWebsocket: 'wss://ws.example.test',
            currentUserSnapshot: {
                id: 'usr_self',
                friends: ['usr_friend'],
                onlineFriends: [],
                activeFriends: [],
                offlineFriends: ['usr_friend']
            }
        });
        useFeedLiveStore.getState().resetFeedLive();
        useShellStore.getState().clearAllNotifications();
        useFriendLogStore.setState({ pendingOwnerUserIds: [] });
        resetVrcNotificationState();

        const { resetRealtimeRosterUpdates } =
            await import('./realtimeRosterUpdateQueue');
        resetRealtimeRosterUpdates();
    });

    it('replaces cached user facts from the typed runtime projection', async () => {
        const { useUserFactsStore } = await import('@/state/userFactsStore');
        const { handleRealtimeUserCacheProjection } =
            await import('./realtimePresenceService');
        useUserFactsStore.getState().resetUserFacts();

        handleRealtimeUserCacheProjection({
            users: [
                {
                    id: 'usr_friend',
                    endpoint: 'https://api.example.test',
                    displayName: 'Friend'
                }
            ]
        });

        expect(
            useUserFactsStore.getState().usersByKey[
                'https://api.example.test::usr_friend'
            ]
        ).toMatchObject({
            id: 'usr_friend',
            displayName: 'Friend'
        });
    });

    it('applies friend patches to the roster without touching current-user friend buckets', async () => {
        const { useFriendRosterStore } =
            await import('@/state/friendRosterStore');
        const { useRuntimeStore } = await import('@/state/runtimeStore');
        const { useFriendLogStore } = await import('@/state/friendLogStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');

        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            patches: [
                {
                    userId: 'usr_friend',
                    presence: { rev: 1, view: onlinePresence('wrld_1:123') },
                    record: {
                        id: 'usr_friend',
                        displayName: 'Friend'
                    }
                }
            ],
            removals: [],
            friendLogChanged: true
        });

        expect(useFriendRosterStore.getState().onlineIds).toEqual([
            'usr_friend'
        ]);
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            friends: ['usr_friend'],
            onlineFriends: [],
            activeFriends: [],
            offlineFriends: ['usr_friend']
        });
        // 待读按归属账号记（主通道 = 活跃账号），不再写全局 notifiedMenus。
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self'
        ]);
    });

    it('replaces the location-time snapshot only when the projection includes it', async () => {
        const { useFriendLocationTimeStore } =
            await import('@/state/friendLocationTimeStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');
        const { flushRealtimeRosterUpdates } =
            await import('./realtimeRosterUpdateQueue');

        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            patches: [],
            removals: [],
            friendLogChanged: false,
            locationTimeSnapshot: [
                {
                    userId: 'usr_friend',
                    location: 'wrld_test:1',
                    source: 'realtime',
                    sinceMs: 1_700_000_000_000
                }
            ]
        });
        expect(useFriendLocationTimeStore.getState().byUserId).toEqual({
            usr_friend: {
                location: 'wrld_test:1',
                source: 'realtime',
                sinceMs: 1_700_000_000_000
            }
        });

        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            patches: [],
            removals: [],
            friendLogChanged: false
        });
        flushRealtimeRosterUpdates();
        expect(
            useFriendLocationTimeStore.getState().byUserId.usr_friend
        ).toEqual({
            location: 'wrld_test:1',
            source: 'realtime',
            sinceMs: 1_700_000_000_000
        });

        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            patches: [],
            removals: [],
            friendLogChanged: false,
            locationTimeSnapshot: []
        });
        flushRealtimeRosterUpdates();
        expect(useFriendLocationTimeStore.getState().byUserId).toEqual({});
    });

    it('applies the dedicated Rust Feed projection', async () => {
        const { useFeedLiveStore } = await import('@/state/feedLiveStore');
        const { handleRealtimeFeedProjection } =
            await import('./realtimePresenceService');

        await handleRealtimeFeedProjection({
            generation: 7,
            ownerUserId: 'usr_self',
            upserts: [
                {
                    sequence: 11,
                    entry: onlineFeedEntry({
                        userId: 'usr_friend',
                        ownerUserId: 'usr_self'
                    })
                }
            ],
            patches: []
        });

        expect(useFeedLiveStore.getState()).toMatchObject({
            version: 11,
            entries: [
                {
                    sequence: 11,
                    ownerUserId: 'usr_self',
                    entry: {
                        type: 'Online',
                        userId: 'usr_friend',
                        ownerUserId: 'usr_self'
                    }
                }
            ]
        });
    });

    it('keeps a secondary account feed projection instead of dropping it', async () => {
        const { useFeedLiveStore } = await import('@/state/feedLiveStore');
        const { handleRealtimeFeedProjection } =
            await import('./realtimePresenceService');

        // 主通道已经把水位推到 11：副账号通道的 sequence 空间独立且更低，
        // 旧实现既按 owner 丢弃、又会被主通道水位吞掉。
        await handleRealtimeFeedProjection({
            generation: 7,
            ownerUserId: 'usr_self',
            upserts: [
                {
                    sequence: 11,
                    entry: onlineFeedEntry({
                        userId: 'usr_friend',
                        ownerUserId: 'usr_self'
                    })
                }
            ],
            patches: []
        });
        await handleRealtimeFeedProjection({
            generation: 3,
            ownerUserId: 'usr_other',
            upserts: [
                {
                    sequence: 2,
                    entry: onlineFeedEntry({
                        userId: 'usr_friend2',
                        ownerUserId: 'usr_other'
                    })
                }
            ],
            patches: []
        });

        const state = useFeedLiveStore.getState();
        expect(
            state.entries.map((entry) => [entry.ownerUserId, entry.sequence])
        ).toEqual([
            ['usr_self', 11],
            ['usr_other', 2]
        ]);
        // 各通道各自去重：同一账号重复推送的旧 sequence 不会重复入队。
        await handleRealtimeFeedProjection({
            generation: 3,
            ownerUserId: 'usr_other',
            upserts: [
                {
                    sequence: 2,
                    entry: onlineFeedEntry({
                        userId: 'usr_friend2',
                        ownerUserId: 'usr_other'
                    })
                }
            ],
            patches: []
        });
        expect(useFeedLiveStore.getState().entries).toHaveLength(2);
    });

    it('routes a secondary account friend projection to the secondary roster and signals its own owner', async () => {
        const { useFriendRosterStore } =
            await import('@/state/friendRosterStore');
        const { useSecondaryFriendRosterStore } =
            await import('@/state/secondaryFriendRosterStore');
        const { useFriendLogStore } = await import('@/state/friendLogStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');

        const logRevision = useFriendLogStore.getState().revision;
        handleRealtimeFriendProjection({
            generation: 5,
            baselineRevision: 1,
            ownerUserId: 'usr_other',
            patches: [
                {
                    userId: 'usr_friend',
                    presence: { rev: 1, view: onlinePresence('wrld_9:1') },
                    record: { id: 'usr_friend', displayName: 'Friend' }
                }
            ],
            removals: [],
            friendLogChanged: true
        });

        // 副账号通道：只落到副名册，主名册 / 位置时间都不动。
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.rowsById.usr_friend
        ).toMatchObject({
            displayName: 'Friend',
            presence: { kind: 'online', location: 'wrld_9:1' }
        });
        expect(useFriendRosterStore.getState().friendsById).toEqual({});
        // 好友日志信号照发，但归属是副账号自己：聚合页 / 聚焦它时该亮、该刷新，
        // 活跃账号的待读不被污染。
        expect(useFriendLogStore.getState().revision).toBe(logRevision + 1);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_other'
        ]);
    });

    it('keeps a secondary account projection without a friend-log change silent', async () => {
        const { useFriendLogStore } = await import('@/state/friendLogStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');

        const logRevision = useFriendLogStore.getState().revision;
        handleRealtimeFriendProjection({
            generation: 5,
            baselineRevision: 1,
            ownerUserId: 'usr_other',
            patches: [
                {
                    userId: 'usr_friend',
                    presence: { rev: 1, view: onlinePresence('wrld_9:1') },
                    record: { id: 'usr_friend', displayName: 'Friend' }
                }
            ],
            removals: [],
            friendLogChanged: false
        });

        expect(useFriendLogStore.getState().revision).toBe(logRevision);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([]);
    });

    it('keeps the active account friend projection on the existing path', async () => {
        const { useFriendRosterStore } =
            await import('@/state/friendRosterStore');
        const { useSecondaryFriendRosterStore } =
            await import('@/state/secondaryFriendRosterStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');

        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            ownerUserId: 'usr_self',
            patches: [
                {
                    userId: 'usr_friend',
                    presence: { rev: 1, view: onlinePresence('wrld_1:123') },
                    record: { id: 'usr_friend', displayName: 'Friend' }
                }
            ],
            removals: [],
            friendLogChanged: false
        });

        expect(useFriendRosterStore.getState().onlineIds).toEqual([
            'usr_friend'
        ]);
        expect(useSecondaryFriendRosterStore.getState().rostersByOwner).toEqual(
            {}
        );
    });

    it('removes a friend from the secondary roster of its own owner', async () => {
        const { useSecondaryFriendRosterStore } =
            await import('@/state/secondaryFriendRosterStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');

        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_friend', displayName: 'Friend' },
                    { userId: 'usr_keep', displayName: 'Keep' }
                ]
            }
        ]);

        // 合并窗口里先缓冲一条补丁，再来一条删除：删除必须先落地缓冲。
        handleRealtimeFriendProjection({
            generation: 2,
            baselineRevision: 1,
            ownerUserId: 'usr_other',
            patches: [
                {
                    userId: 'usr_friend',
                    presence: { rev: 1, view: onlinePresence() },
                    record: { id: 'usr_friend', displayName: 'Friend' }
                }
            ],
            removals: [],
            friendLogChanged: false
        });
        handleRealtimeFriendProjection({
            generation: 2,
            baselineRevision: 1,
            ownerUserId: 'usr_other',
            patches: [],
            removals: ['usr_friend'],
            friendLogChanged: false
        });

        const slice =
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other;
        expect(Object.keys(slice?.rowsById ?? {})).toEqual(['usr_keep']);
    });

    it('bumps the friend-log revision so the active friend-log page refreshes in place', async () => {
        const { useFriendLogStore } = await import('@/state/friendLogStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');

        const before = useFriendLogStore.getState().revision;
        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            patches: [],
            removals: [],
            friendLogChanged: true
        });
        expect(useFriendLogStore.getState().revision).toBe(before + 1);

        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            patches: [],
            removals: [],
            friendLogChanged: false
        });
        expect(useFriendLogStore.getState().revision).toBe(before + 1);
    });

    it('applies runtime friend removals only to the roster', async () => {
        const { useFriendRosterStore } =
            await import('@/state/friendRosterStore');
        const { useRuntimeStore } = await import('@/state/runtimeStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');

        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_friend: {
                    id: 'usr_friend',
                    displayName: 'Friend',
                    state: 'online'
                }
            }
        });

        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            removals: ['usr_friend'],
            patches: [],
            friendLogChanged: true
        });

        expect(
            useFriendRosterStore.getState().friendsById.usr_friend
        ).toBeUndefined();
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot?.friends
        ).toEqual(['usr_friend']);
    });

    it('keeps a coalesced patch from resurrecting a removed friend', async () => {
        const { useFriendRosterStore } =
            await import('@/state/friendRosterStore');
        const { handleRealtimeFriendProjection } =
            await import('./realtimePresenceService');
        const { flushRealtimeRosterUpdates } =
            await import('./realtimeRosterUpdateQueue');

        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_friend: {
                    id: 'usr_friend',
                    displayName: 'Friend',
                    state: 'online'
                }
            }
        });

        for (const displayName of ['Leading', 'Buffered']) {
            handleRealtimeFriendProjection({
                generation: 7,
                baselineRevision: 1,
                patches: [
                    {
                        userId: 'usr_friend',
                        record: { id: 'usr_friend', displayName },
                        presence: {
                            rev: 1,
                            view: { kind: 'offline', sinceMs: null }
                        }
                    }
                ],
                removals: [],
                friendLogChanged: false
            });
        }

        handleRealtimeFriendProjection({
            generation: 7,
            baselineRevision: 1,
            patches: [],
            removals: ['usr_friend'],
            friendLogChanged: false
        });
        flushRealtimeRosterUpdates();

        expect(
            useFriendRosterStore.getState().friendsById.usr_friend
        ).toBeUndefined();
    });

    it('stores a notification projection upsert and flags the notification menu', async () => {
        const { useShellStore } = await import('@/state/shellStore');
        const { useVrcNotificationStore } =
            await import('@/state/vrcNotificationStore');
        const { handleRealtimeNotificationProjection } =
            await import('./realtimePresenceService');

        await handleRealtimeNotificationProjection({
            generation: 7,
            upserts: [
                {
                    notification: {
                        id: 'not_1',
                        version: 2,
                        type: 'invite',
                        seen: false,
                        createdAt: '2026-05-15T00:00:00Z'
                    },
                    notifyMenu: true,
                    deliverRuntime: true,
                    runAutomation: true
                }
            ],
            expiredIds: [],
            seenIds: [],
            clearMenuIfNoUnseen: false
        });

        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: 'not_1',
            type: 'invite'
        });
        expect(useShellStore.getState().notifiedMenus).toContain(
            'notification'
        );
    });

    it('uses the merged notification row for v2 update menu decisions', async () => {
        const { useShellStore } = await import('@/state/shellStore');
        const { useVrcNotificationStore } =
            await import('@/state/vrcNotificationStore');
        const { upsertVrcNotification } =
            await import('./vrcNotificationService');
        const { handleRealtimeNotificationProjection } =
            await import('./realtimePresenceService');

        upsertVrcNotification({
            id: 'not_1',
            version: 2,
            type: 'invite',
            seen: false,
            createdAt: '2026-05-15T00:00:00Z'
        });
        useShellStore.getState().clearAllNotifications();

        await handleRealtimeNotificationProjection({
            generation: 7,
            upserts: [
                {
                    notification: {
                        id: 'not_1',
                        version: 2,
                        message: 'Updated'
                    },
                    notifyMenu: true,
                    deliverRuntime: false,
                    runAutomation: false
                }
            ],
            expiredIds: [],
            seenIds: [],
            clearMenuIfNoUnseen: false
        });

        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: 'not_1',
            seen: false,
            message: 'Updated'
        });
        expect(useShellStore.getState().notifiedMenus).toContain(
            'notification'
        );
    });

    it('keeps a read notification read when the realtime feed pushes it again as unseen', async () => {
        const { useShellStore } = await import('@/state/shellStore');
        const { useVrcNotificationStore } =
            await import('@/state/vrcNotificationStore');
        const { upsertVrcNotification } =
            await import('./vrcNotificationService');
        const { handleRealtimeNotificationProjection } =
            await import('./realtimePresenceService');

        upsertVrcNotification({
            id: 'not_read',
            version: 2,
            type: 'group.invite',
            seen: true,
            createdAt: '2026-05-15T00:00:00Z'
        });
        useShellStore.getState().clearAllNotifications();

        await handleRealtimeNotificationProjection({
            generation: 7,
            upserts: [
                {
                    notification: {
                        id: 'not_read',
                        version: 2,
                        type: 'group.invite',
                        seen: false,
                        message: 'Pushed again',
                        createdAt: '2026-05-15T00:00:00Z'
                    },
                    notifyMenu: true,
                    deliverRuntime: false,
                    runAutomation: false
                }
            ],
            expiredIds: [],
            seenIds: [],
            clearMenuIfNoUnseen: false
        });

        const state = useVrcNotificationStore.getState();
        expect(state.rows[0]).toMatchObject({
            id: 'not_read',
            seen: true,
            message: 'Pushed again'
        });
        expect(state.unseenCount).toBe(0);
        expect(useShellStore.getState().notifiedMenus).not.toContain(
            'notification'
        );
    });

    it('does not sync roster buckets from complete current-user projection', async () => {
        const { useFriendRosterStore } =
            await import('@/state/friendRosterStore');
        const { useRuntimeStore } = await import('@/state/runtimeStore');
        const { handleRealtimeCurrentUserProjection } =
            await import('./realtimePresenceService');

        useRuntimeStore.getState().setAuthBootstrap({
            currentUserDisplayName: 'Self',
            currentUserSnapshot: {
                id: 'usr_self',
                displayName: 'Self',
                friends: ['usr_friend'],
                onlineFriends: [],
                activeFriends: [],
                offlineFriends: ['usr_friend']
            }
        });
        useFriendRosterStore.getState().applyFriendPatch({
            userId: 'usr_friend',
            patch: {
                id: 'usr_friend',
                displayName: 'Friend',
                state: 'offline'
            }
        });
        handleRealtimeCurrentUserProjection({
            generation: 7,
            patch: {
                id: 'usr_self',
                displayName: 'New Self',
                status: 'active',
                friends: ['usr_friend'],
                onlineFriends: ['usr_friend'],
                activeFriends: [],
                offlineFriends: []
            },
            gameStatePatch: {
                currentLocation: 'wrld_1:123',
                currentWorldId: 'wrld_1'
            }
        });

        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot?.status
        ).toBe('active');
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot?.friends
        ).toEqual(['usr_friend']);
        expect(useFriendRosterStore.getState()).toMatchObject({
            onlineIds: [],
            offlineIds: ['usr_friend'],
            friendsById: {
                usr_friend: {
                    state: 'offline'
                }
            }
        });
        expect(useRuntimeStore.getState().auth.currentUserDisplayName).toBe(
            'New Self'
        );
        expect(useRuntimeStore.getState().gameState.currentLocation).toBe(
            'wrld_1:123'
        );
        expect(serviceMocks.recordCurrentUserSnapshot).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'usr_self',
                status: 'active'
            }),
            expect.objectContaining({
                source: 'currentUser'
            })
        );
    });

    it('keeps the existing current-user friend buckets when a partial patch omits them', async () => {
        const { useRuntimeStore } = await import('@/state/runtimeStore');
        const { handleRealtimeCurrentUserProjection } =
            await import('./realtimePresenceService');

        useRuntimeStore.getState().setAuthBootstrap({
            currentUserDisplayName: 'Self',
            currentUserSnapshot: {
                id: 'usr_self',
                displayName: 'Self',
                friends: ['usr_friend'],
                onlineFriends: ['usr_friend'],
                activeFriends: [],
                offlineFriends: []
            }
        });

        handleRealtimeCurrentUserProjection({
            generation: 7,
            patch: {
                id: 'usr_self',
                displayName: 'New Self',
                status: 'active'
            }
        });

        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            displayName: 'New Self',
            status: 'active',
            friends: ['usr_friend'],
            onlineFriends: ['usr_friend'],
            activeFriends: [],
            offlineFriends: []
        });
    });

    it('applies Rust current-user location authority patch', async () => {
        const { useRuntimeStore } = await import('@/state/runtimeStore');
        const { handleRealtimeCurrentUserProjection } =
            await import('./realtimePresenceService');

        handleRealtimeCurrentUserProjection({
            generation: 7,
            patch: {
                id: 'usr_self',
                location: 'wrld_game:456',
                worldId: 'wrld_game',
                worldName: 'Game World'
            }
        });

        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot?.location
        ).toBe('wrld_game:456');
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot?.worldName
        ).toBe('Game World');
    });

    it('routes a notification projection to the account that owns it', async () => {
        const { useVrcNotificationStore } =
            await import('@/state/vrcNotificationStore');
        const { handleRealtimeNotificationProjection } =
            await import('./realtimePresenceService');

        await handleRealtimeNotificationProjection({
            generation: 3,
            ownerUserId: 'usr_other',
            upserts: [
                {
                    notification: {
                        id: 'not_other',
                        version: 2,
                        type: 'invite',
                        seen: false,
                        createdAt: '2026-05-15T00:00:00Z'
                    },
                    notifyMenu: true,
                    deliverRuntime: true,
                    runAutomation: true
                }
            ],
            expiredIds: [],
            seenIds: [],
            clearMenuIfNoUnseen: false
        });

        const state = useVrcNotificationStore.getState();
        // 副账号的通知进自己的桶；主会话账号的桶不受影响。
        expect(state.rowsByOwner.usr_other?.map((row) => row.id)).toEqual([
            'not_other'
        ]);
        expect(state.rowsByOwner.usr_self).toBeUndefined();
        // 红点按归属账号累计（合流 = 总和）。
        expect(state.unseenByOwner).toEqual({ usr_other: 1 });
        expect(state.totalUnseen).toBe(1);
    });

    it('applies runtime instance-closed projection', async () => {
        const { useShellStore } = await import('@/state/shellStore');
        const { useVrcNotificationStore } =
            await import('@/state/vrcNotificationStore');
        const { handleRealtimeInstanceClosedProjection } =
            await import('./realtimePresenceService');

        await handleRealtimeInstanceClosedProjection({
            generation: 7,
            notification: {
                id: 'instance.closed:wrld_1:1',
                type: 'instance.closed',
                location: 'wrld_1:1'
            }
        });

        expect(useVrcNotificationStore.getState().rows[0]).toMatchObject({
            id: 'instance.closed:wrld_1:1'
        });
        expect(useShellStore.getState().notifiedMenus).toContain(
            'notification'
        );
    });
});
