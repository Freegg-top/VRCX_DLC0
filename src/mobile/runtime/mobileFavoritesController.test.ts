// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type { FavoriteBaselineSnapshot } from '../bindings';
import type { MobileFavoriteItem } from '../components/favorites/favoritesModel';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFavoritesStore } from '../state/mobileFavoritesStore';
import {
    applyMobileFavoriteToggle,
    bulkRemoveMobileFavorites,
    createMobileLocalFavoriteGroup,
    loadMobileFavoriteCustomOrder,
    loadMobileFavoriteToggleState,
    loadMobileFavorites,
    removeMobileFavorite,
    reorderMobileLocalFavoriteGroups,
    requestMobileFavoriteDetails,
    resetMobileFavorites,
    saveMobileFavoriteOrder,
    setMobileFavoritesSort,
    toggleMobileFavorite,
    transferMobileFavorites
} from './mobileFavoritesController';

/**
 * 收藏页控制器：取数口径（单账号 / 聚焦副号 / 聚合态 / 宿主不可用）、失败保留已加载
 * 数据、迟到的结果丢弃、详情水合去重、写动作的身份传法、乐观更新与回滚。
 */
const mocks = vi.hoisted(() => ({
    appSocialFavoritesBaselineGet: vi.fn(),
    appFavoriteLocalSnapshot: vi.fn(),
    appFavoriteLocalCustomOrder: vi.fn(),
    appFavoriteLocalWorldDetailsRefresh: vi.fn(),
    appAvatarHistoryList: vi.fn(),
    appAvatarHistoryClear: vi.fn(),
    appFavoriteDetailsHydrate: vi.fn(),
    appAvatarResolveSummaries: vi.fn(),
    appVrchatUsersGetCached: vi.fn(),
    appVrchatUserGet: vi.fn(),
    appLocalFavoriteAdd: vi.fn(),
    appLocalFavoriteRemove: vi.fn(),
    appLocalFavoriteGroupCreate: vi.fn(),
    appLocalFavoriteGroupRename: vi.fn(),
    appLocalFavoriteGroupDelete: vi.fn(),
    appLocalFavoriteGroupReorder: vi.fn(),
    appLocalFavoriteReorder: vi.fn(),
    appVrchatFavoriteAdd: vi.fn(),
    appVrchatFavoriteDelete: vi.fn(),
    appVrchatFavoriteGroupSave: vi.fn(),
    appVrchatFavoriteGroupClear: vi.fn(),
    appFavoritesRemoveSelection: vi.fn(),
    appFavoritesTransferSelection: vi.fn(),
    appFavoriteCacheSnapshot: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appSocialFavoritesBaselineGet: (...args: unknown[]) =>
            mocks.appSocialFavoritesBaselineGet(...args),
        appFavoriteLocalSnapshot: (...args: unknown[]) =>
            mocks.appFavoriteLocalSnapshot(...args),
        appFavoriteLocalCustomOrder: (...args: unknown[]) =>
            mocks.appFavoriteLocalCustomOrder(...args),
        appFavoriteLocalWorldDetailsRefresh: (...args: unknown[]) =>
            mocks.appFavoriteLocalWorldDetailsRefresh(...args),
        appAvatarHistoryList: (...args: unknown[]) =>
            mocks.appAvatarHistoryList(...args),
        appAvatarHistoryClear: (...args: unknown[]) =>
            mocks.appAvatarHistoryClear(...args),
        appFavoriteDetailsHydrate: (...args: unknown[]) =>
            mocks.appFavoriteDetailsHydrate(...args),
        appAvatarResolveSummaries: (...args: unknown[]) =>
            mocks.appAvatarResolveSummaries(...args),
        appVrchatUsersGetCached: (...args: unknown[]) =>
            mocks.appVrchatUsersGetCached(...args),
        appVrchatUserGet: (...args: unknown[]) =>
            mocks.appVrchatUserGet(...args),
        appLocalFavoriteAdd: (...args: unknown[]) =>
            mocks.appLocalFavoriteAdd(...args),
        appLocalFavoriteRemove: (...args: unknown[]) =>
            mocks.appLocalFavoriteRemove(...args),
        appLocalFavoriteGroupCreate: (...args: unknown[]) =>
            mocks.appLocalFavoriteGroupCreate(...args),
        appLocalFavoriteGroupRename: (...args: unknown[]) =>
            mocks.appLocalFavoriteGroupRename(...args),
        appLocalFavoriteGroupDelete: (...args: unknown[]) =>
            mocks.appLocalFavoriteGroupDelete(...args),
        appLocalFavoriteGroupReorder: (...args: unknown[]) =>
            mocks.appLocalFavoriteGroupReorder(...args),
        appLocalFavoriteReorder: (...args: unknown[]) =>
            mocks.appLocalFavoriteReorder(...args),
        appVrchatFavoriteAdd: (...args: unknown[]) =>
            mocks.appVrchatFavoriteAdd(...args),
        appVrchatFavoriteDelete: (...args: unknown[]) =>
            mocks.appVrchatFavoriteDelete(...args),
        appVrchatFavoriteGroupSave: (...args: unknown[]) =>
            mocks.appVrchatFavoriteGroupSave(...args),
        appVrchatFavoriteGroupClear: (...args: unknown[]) =>
            mocks.appVrchatFavoriteGroupClear(...args),
        appFavoritesRemoveSelection: (...args: unknown[]) =>
            mocks.appFavoritesRemoveSelection(...args),
        appFavoritesTransferSelection: (...args: unknown[]) =>
            mocks.appFavoritesTransferSelection(...args),
        appFavoriteCacheSnapshot: (...args: unknown[]) =>
            mocks.appFavoriteCacheSnapshot(...args)
    }
}));

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: `${userId} name`,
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

function hydrateScope(accounts: MobileScopeAccount[], focusedUserId = '') {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function baselineSnapshot(
    overrides: Partial<FavoriteBaselineSnapshot> = {}
): FavoriteBaselineSnapshot {
    return {
        currentUserId: 'usr_self',
        favoriteLimits: {},
        favoritesSortOrder: [],
        remoteFavoritesById: {},
        favoriteFriendIds: [],
        groupedFavoriteFriendIdsByGroupKey: {},
        favoriteWorldIds: [],
        groupedFavoriteWorldIdsByGroupKey: {},
        favoriteAvatarIds: [],
        cachedFavoriteGroupsById: {},
        favoriteFriendGroups: [],
        favoriteWorldGroups: [],
        favoriteAvatarGroups: [],
        localAvatarFavorites: {},
        localFriendFavorites: {},
        localAvatarFavoriteGroups: [],
        localFriendFavoriteGroups: [],
        localAvatarFavoritesList: [],
        localFriendFavoritesList: [],
        detail: '',
        ...overrides
    };
}

function baseline(
    snapshot: FavoriteBaselineSnapshot | null = baselineSnapshot()
) {
    return {
        userId: 'usr_self',
        stale: false,
        count: 0,
        snapshot
    };
}

function item(overrides: Partial<MobileFavoriteItem>): MobileFavoriteItem {
    return {
        key: 'remote:world:worlds1:wrld_a',
        id: 'wrld_a',
        kind: 'world',
        source: 'remote',
        groupKey: 'world:worlds1',
        groupLabel: 'Worlds 1',
        title: 'World A',
        ...overrides
    };
}

describe('mobileFavoritesController', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.appFavoriteLocalSnapshot.mockResolvedValue({
            favorites: [],
            groups: []
        });
        mocks.appFavoriteLocalCustomOrder.mockResolvedValue([]);
        mocks.appAvatarHistoryList.mockResolvedValue([]);
        mocks.appVrchatUsersGetCached.mockResolvedValue({});
        window.__TAURI_INTERNALS__ = {};
        resetMobileFavorites();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.vrchat.cloud/api/1',
                currentUserSnapshot: {
                    id: 'usr_self',
                    displayName: 'Self'
                } as never
            }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('单账号：按当前会话取基线，不传 actingUserId', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());

        await loadMobileFavorites();

        const [input, actingUserId] =
            mocks.appSocialFavoritesBaselineGet.mock.calls[0];
        expect(input.userId).toBe('usr_self');
        expect(input.endpoint).toBe('https://api.vrchat.cloud/api/1');
        expect(input.currentUserSnapshot).toEqual({
            id: 'usr_self',
            displayName: 'Self'
        });
        expect(actingUserId).toBeNull();
        expect(useMobileFavoritesStore.getState().status).toBe('ready');
        expect(useMobileFavoritesStore.getState().snapshot).toBeTruthy();
    });

    it('聚焦副号：以聚焦账号身份取数，名册传空、快照按账号合成', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());

        await loadMobileFavorites();

        const [input, actingUserId] =
            mocks.appSocialFavoritesBaselineGet.mock.calls[0];
        expect(input.userId).toBe('usr_other');
        expect(input.friendRosterById).toEqual({});
        expect(input.currentUserSnapshot).toEqual({
            id: 'usr_other',
            displayName: 'usr_other name',
            username: 'usr_other'
        });
        expect(actingUserId).toBe('usr_other');
        expect(useMobileFavoritesStore.getState().ownerUserId).toBe(
            'usr_other'
        );
    });

    it('聚合态：不发任何命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileFavorites();

        expect(mocks.appSocialFavoritesBaselineGet).not.toHaveBeenCalled();
        expect(useMobileFavoritesStore.getState().status).toBe('idle');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileFavorites();

        expect(mocks.appSocialFavoritesBaselineGet).not.toHaveBeenCalled();
        expect(useMobileFavoritesStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('失败保留已加载的快照', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        await loadMobileFavorites();

        mocks.appSocialFavoritesBaselineGet.mockRejectedValue(
            new Error('boom')
        );
        await loadMobileFavorites();

        const state = useMobileFavoritesStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(state.snapshot).toBeTruthy();
    });

    it('迟到的旧结果被丢弃', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        mocks.appSocialFavoritesBaselineGet
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce(
                baseline(baselineSnapshot({ detail: 'second' }))
            );

        const first = loadMobileFavorites();
        const second = loadMobileFavorites();
        await second;
        resolveFirst(baseline(baselineSnapshot({ detail: 'first' })));
        await first;

        expect(useMobileFavoritesStore.getState().snapshot?.detail).toBe(
            'second'
        );
    });

    it('世界类顺带拉本地世界收藏，模型类拉本地历史', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        mocks.appFavoriteLocalSnapshot.mockResolvedValue({
            favorites: [
                {
                    createdAt: '',
                    groupId: 7,
                    groupName: '本地',
                    worldId: 'wrld_local'
                }
            ],
            groups: [{ id: 7, kind: 'world', name: '本地', shared: false }]
        });

        await loadMobileFavorites({ kind: 'world' });

        expect(mocks.appFavoriteLocalSnapshot).toHaveBeenCalledWith(
            'world',
            null
        );
        const state = useMobileFavoritesStore.getState();
        expect(state.localWorldGroups).toHaveLength(1);
        expect(state.localWorldFavoritesByGroup['7']).toEqual(['wrld_local']);

        mocks.appAvatarHistoryList.mockResolvedValue([
            { id: 'avtr_a', name: 'Avatar A' }
        ]);
        await loadMobileFavorites({ kind: 'avatar' });
        expect(mocks.appAvatarHistoryList).toHaveBeenCalledWith(
            'usr_self',
            500
        );
        expect(useMobileFavoritesStore.getState().avatarHistory).toHaveLength(
            1
        );
    });

    it('详情水合：按请求发一次并合并结果，同一请求不重复发', async () => {
        mocks.appFavoriteDetailsHydrate.mockResolvedValue({
            detailsById: { wrld_a: { id: 'wrld_a', name: 'World A' } },
            availabilityById: { wrld_b: 'deleted' },
            cachedCount: 1,
            fetchedAt: '2026-12-13T00:00:00.000Z'
        });
        const request = {
            kind: 'world' as const,
            favoriteIds: ['wrld_a'],
            requestedIds: ['wrld_a', 'wrld_b'],
            avatarTags: [],
            groupTags: ['worlds1']
        };

        requestMobileFavoriteDetails(request);
        requestMobileFavoriteDetails(request);
        await vi.waitFor(() =>
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1)
        );
        await vi.waitFor(() =>
            expect(
                useMobileFavoritesStore.getState().detailsById.wrld_a?.name
            ).toBe('World A')
        );
        expect(useMobileFavoritesStore.getState().availabilityById.wrld_b).toBe(
            'deleted'
        );
        expect(useMobileFavoritesStore.getState().detailsStatus).toBe('ready');
    });

    it('单条移出：本地走 ownerUserId，远端走 actingUserId', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        mocks.appLocalFavoriteRemove.mockResolvedValue(1);
        mocks.appVrchatFavoriteDelete.mockResolvedValue({
            status: 200,
            data: ''
        });

        await removeMobileFavorite(
            item({ source: 'local', groupKey: '7', key: 'local:7:wrld_a' })
        );
        expect(mocks.appLocalFavoriteRemove).toHaveBeenCalledWith(
            { kind: 'world', entityId: 'wrld_a', groupId: 7 },
            null
        );

        await removeMobileFavorite(item({}));
        expect(mocks.appVrchatFavoriteDelete).toHaveBeenCalledWith(
            { objectId: 'wrld_a' },
            null
        );
    });

    it('批量移出：按选中项组输入，成功后清掉对应选中键', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        mocks.appFavoritesRemoveSelection.mockResolvedValue({
            ownerUserId: 'usr_self',
            kind: 'world',
            total: 1,
            succeeded: 1,
            failed: 0,
            localChanged: false,
            remoteChanged: true,
            items: [
                {
                    key: 'remote:world:worlds1:wrld_a',
                    source: 'remote',
                    entityId: 'wrld_a',
                    state: 'removed',
                    localAffected: 0,
                    message: ''
                }
            ],
            lastError: null
        });
        useMobileFavoritesStore
            .getState()
            .setSelectedKeys(['remote:world:worlds1:wrld_a']);

        const result = await bulkRemoveMobileFavorites([item({})]);

        expect(result.ok).toBe(true);
        expect(mocks.appFavoritesRemoveSelection).toHaveBeenCalledWith(
            {
                kind: 'world',
                items: [
                    {
                        key: 'remote:world:worlds1:wrld_a',
                        source: 'remote',
                        entityId: 'wrld_a',
                        groupId: null
                    }
                ]
            },
            null
        );
        expect(useMobileFavoritesStore.getState().selectedKeys).toEqual([]);
    });

    it('批量移动：按来源分组拆批，失败时给出失败明细', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        mocks.appFavoritesTransferSelection.mockResolvedValue({
            total: 1,
            succeeded: 0,
            failed: 1,
            localChanged: false,
            remoteChanged: false,
            items: [
                {
                    key: 'remote:world:worlds1:wrld_a',
                    entityId: 'wrld_a',
                    status: 'failed',
                    stage: 'addRemote',
                    message: 'nope',
                    remoteFavorite: null,
                    localAffected: 0
                }
            ],
            lastError: 'nope'
        });

        const result = await transferMobileFavorites({
            items: [item({})],
            targetGroup: {
                key: '7',
                source: 'local',
                label: '本地'
            },
            mode: 'move',
            remoteGroups: [
                {
                    key: 'world:worlds1',
                    source: 'remote',
                    label: 'Worlds 1',
                    name: 'worlds1',
                    type: 'world'
                }
            ],
            localGroups: [{ key: '7', source: 'local', label: '本地' }]
        });

        expect(result.ok).toBe(false);
        expect(result.summary.failed).toBe(1);
        expect(result.failureDescription).toContain('nope');
        const [input] = mocks.appFavoritesTransferSelection.mock.calls[0];
        expect(input.batches).toHaveLength(1);
        expect(input.batches[0].target).toEqual({
            location: 'local',
            group: '7',
            favoriteType: null
        });
    });

    it('新建本地分组：重名直接拒绝', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        mocks.appFavoriteLocalSnapshot.mockResolvedValue({
            favorites: [],
            groups: [{ id: 7, kind: 'world', name: '本地', shared: false }]
        });
        await loadMobileFavorites({ kind: 'world' });

        const result = await createMobileLocalFavoriteGroup('本地');

        expect(result.ok).toBe(false);
        expect(result.notice?.messageKey).toBe(
            'favorites.error.group_name_exists'
        );
        expect(mocks.appLocalFavoriteGroupCreate).not.toHaveBeenCalled();
    });

    it('本地分组排序：失败时回滚成服务端顺序', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        mocks.appLocalFavoriteGroupReorder.mockRejectedValue(new Error('nope'));

        const result = await reorderMobileLocalFavoriteGroups(['7', '8']);

        expect(result.ok).toBe(false);
        expect(mocks.appLocalFavoriteGroupReorder).toHaveBeenCalledWith({
            kind: 'world',
            groupIds: [7, 8]
        });
        // 回滚会重拉一次基线。
        expect(mocks.appSocialFavoritesBaselineGet).toHaveBeenCalled();
    });

    it('自定义顺序：先乐观落镜像，失败时回滚', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        useMobileFavoritesStore.getState().setSortValue('custom');
        mocks.appFavoriteLocalCustomOrder.mockResolvedValue([
            {
                createdAt: '',
                groupId: 7,
                groupName: '本地',
                worldId: 'wrld_a'
            }
        ]);
        await loadMobileFavoriteCustomOrder();
        expect(
            useMobileFavoritesStore.getState().customOrderByGroup?.['7']
        ).toEqual(['wrld_a']);

        mocks.appLocalFavoriteReorder.mockRejectedValue(new Error('nope'));
        const result = await saveMobileFavoriteOrder('7', ['wrld_b', 'wrld_a']);

        expect(result.ok).toBe(false);
        expect(mocks.appLocalFavoriteReorder).toHaveBeenCalledWith({
            kind: 'world',
            groupId: 7,
            entityIds: ['wrld_b', 'wrld_a']
        });
        // 回滚：重新拉一次服务端顺序。
        await vi.waitFor(() =>
            expect(
                useMobileFavoritesStore.getState().customOrderByGroup?.['7']
            ).toEqual(['wrld_a'])
        );
    });

    it('切换排序：非 custom 时不拉自定义顺序', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());

        setMobileFavoritesSort('name');
        await vi.waitFor(() =>
            expect(useMobileFavoritesStore.getState().sortValue).toBe('name')
        );
        expect(mocks.appFavoriteLocalCustomOrder).not.toHaveBeenCalled();
    });

    it('添加到收藏：未收藏时放进第一个远端分组，并写缓存快照', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(
            baseline(
                baselineSnapshot({
                    favoriteWorldGroups: [
                        {
                            assign: true,
                            key: 'world:worlds1',
                            type: 'world',
                            name: 'worlds1',
                            displayName: 'Worlds 1',
                            capacity: 100,
                            count: 0,
                            visibility: 'public'
                        }
                    ]
                })
            )
        );
        mocks.appVrchatFavoriteAdd.mockResolvedValue({ status: 200, data: '' });
        mocks.appFavoriteCacheSnapshot.mockResolvedValue(true);

        const state = await loadMobileFavoriteToggleState({
            kind: 'world',
            targetId: 'wrld_a'
        });
        expect(state?.favorited).toBe(false);

        const result = await applyMobileFavoriteToggle({
            kind: 'world',
            targetId: 'wrld_a',
            entity: { id: 'wrld_a', name: 'World A' },
            target: {
                location: 'remote',
                group: state!.remoteGroups[0]
            },
            state
        });

        expect(result.ok).toBe(true);
        expect(mocks.appVrchatFavoriteAdd).toHaveBeenCalledWith(
            { type: 'world', favoriteId: 'wrld_a', tags: 'worlds1' },
            null
        );
        expect(mocks.appFavoriteCacheSnapshot).toHaveBeenCalledWith({
            kind: 'world',
            entity: { id: 'wrld_a', name: 'World A' },
            fallbackEntityId: 'wrld_a'
        });
    });

    it('添加到收藏：远端移动失败时回滚到原分组', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(
            baseline(
                baselineSnapshot({
                    favoriteWorldGroups: [
                        {
                            assign: true,
                            key: 'world:worlds1',
                            type: 'world',
                            name: 'worlds1',
                            displayName: 'Worlds 1',
                            capacity: 100,
                            count: 1,
                            visibility: 'public'
                        },
                        {
                            assign: true,
                            key: 'world:worlds2',
                            type: 'world',
                            name: 'worlds2',
                            displayName: 'Worlds 2',
                            capacity: 100,
                            count: 0,
                            visibility: 'public'
                        }
                    ],
                    remoteFavoritesById: {
                        fav_1: {
                            id: 'fav_1',
                            type: 'world',
                            favoriteId: 'wrld_a',
                            tags: ['worlds1'],
                            $groupKey: 'world:worlds1'
                        }
                    }
                })
            )
        );
        mocks.appVrchatFavoriteDelete.mockResolvedValue({
            status: 200,
            data: ''
        });
        mocks.appVrchatFavoriteAdd
            .mockRejectedValueOnce(new Error('add failed'))
            .mockResolvedValueOnce({ status: 200, data: '' });

        const state = await loadMobileFavoriteToggleState({
            kind: 'world',
            targetId: 'wrld_a'
        });
        expect(state?.favorited).toBe(true);
        expect(state?.remoteGroup?.key).toBe('world:worlds1');

        const result = await applyMobileFavoriteToggle({
            kind: 'world',
            targetId: 'wrld_a',
            target: { location: 'remote', group: state!.remoteGroups[1] },
            state
        });

        expect(result.ok).toBe(false);
        expect(result.restored).toBe(true);
        expect(result.notice.messageKey).toBe(
            'favorites.toggle.move_failed_restored'
        );
        // 第二次 add 是回滚到原分组。
        expect(mocks.appVrchatFavoriteAdd).toHaveBeenLastCalledWith(
            { type: 'world', favoriteId: 'wrld_a', tags: 'worlds1' },
            null
        );
    });

    it('一键切换：已收藏时取消远端 + 所在的本地分组', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(
            baseline(
                baselineSnapshot({
                    favoriteWorldGroups: [
                        {
                            assign: true,
                            key: 'world:worlds1',
                            type: 'world',
                            name: 'worlds1',
                            displayName: 'Worlds 1',
                            capacity: 100,
                            count: 1,
                            visibility: 'public'
                        }
                    ],
                    remoteFavoritesById: {
                        fav_1: {
                            id: 'fav_1',
                            type: 'world',
                            favoriteId: 'wrld_a',
                            tags: ['worlds1'],
                            $groupKey: 'world:worlds1'
                        }
                    }
                })
            )
        );
        mocks.appFavoriteLocalSnapshot.mockResolvedValue({
            favorites: [
                {
                    createdAt: '',
                    groupId: 7,
                    groupName: '本地',
                    worldId: 'wrld_a'
                }
            ],
            groups: [{ id: 7, kind: 'world', name: '本地', shared: false }]
        });
        mocks.appVrchatFavoriteDelete.mockResolvedValue({
            status: 200,
            data: ''
        });
        mocks.appLocalFavoriteRemove.mockResolvedValue(1);

        const result = await toggleMobileFavorite({
            kind: 'world',
            targetId: 'wrld_a'
        });

        expect(result.ok).toBe(true);
        expect(mocks.appVrchatFavoriteDelete).toHaveBeenCalledWith(
            { objectId: 'wrld_a' },
            null
        );
        expect(mocks.appLocalFavoriteRemove).toHaveBeenCalledWith(
            { kind: 'world', entityId: 'wrld_a', groupId: 7 },
            null
        );
    });

    it('一键切换：没有任何分组时新建本地分组再收藏', async () => {
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue(baseline());
        mocks.appFavoriteLocalSnapshot.mockResolvedValue({
            favorites: [],
            groups: []
        });
        mocks.appLocalFavoriteGroupCreate.mockResolvedValue({
            id: 9,
            kind: 'world',
            name: 'Favorites',
            shared: false
        });
        mocks.appLocalFavoriteAdd.mockResolvedValue(1);

        const result = await toggleMobileFavorite({
            kind: 'world',
            targetId: 'wrld_a'
        });

        expect(result.ok).toBe(true);
        expect(mocks.appLocalFavoriteGroupCreate).toHaveBeenCalledWith({
            kind: 'world',
            name: 'Favorites'
        });
        expect(mocks.appLocalFavoriteAdd).toHaveBeenCalledWith(
            { kind: 'world', entityId: 'wrld_a', groupId: 9 },
            null
        );
    });
});
