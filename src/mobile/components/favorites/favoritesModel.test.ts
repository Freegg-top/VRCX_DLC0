import { describe, expect, it } from 'vitest';

import type {
    FavoriteBaselineSnapshot,
    FavoriteGroupOutput
} from '../../bindings';
import {
    buildMobileFavoriteBulkRemoveInput,
    buildMobileFavoriteCopyTargets,
    buildMobileFavoriteDetailRequest,
    buildMobileFavoriteMoveTargets,
    buildMobileFavoriteTransferBatches,
    buildMobileFavoriteView,
    buildMobileLocalWorldFavorites,
    buildMobileRemoteFavoritesByObjectId,
    moveMobileFavoritesToEdge,
    normalizeMobileFavoriteRecords,
    normalizeMobileFavoriteSortValue,
    resolveMobileFavoriteAutoGroup,
    resolveMobileRemoteFavoriteGroup,
    sortMobileFavoriteItems,
    type MobileFavoriteItem
} from './favoritesModel';

/**
 * 收藏页纯模型：分组 / 条目 / 排序 / 筛选 / 批量输入 / 详情水合请求。
 */
const t = (key: string) => key;

function group(overrides: Partial<FavoriteGroupOutput>): FavoriteGroupOutput {
    return {
        assign: true,
        key: 'world:worlds1',
        type: 'world',
        name: 'worlds1',
        displayName: 'Worlds 1',
        capacity: 100,
        count: 0,
        visibility: 'public',
        ...overrides
    };
}

function snapshot(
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

describe('favoritesModel 排序与归一化', () => {
    it('players 只在世界类可用，其余类别回落到 date', () => {
        expect(normalizeMobileFavoriteSortValue('world', 'players')).toBe(
            'players'
        );
        expect(normalizeMobileFavoriteSortValue('avatar', 'players')).toBe(
            'date'
        );
        expect(normalizeMobileFavoriteSortValue('friend', 'custom')).toBe(
            'custom'
        );
        expect(normalizeMobileFavoriteSortValue('world', 'bogus')).toBe('date');
    });

    it('按名称 / 收藏顺序 / 人数排序', () => {
        const items = [
            item({
                id: 'wrld_b',
                title: 'Beta',
                orderIndex: 1,
                playerCount: 5
            }),
            item({
                id: 'wrld_a',
                title: 'Alpha',
                orderIndex: 2,
                playerCount: 9
            })
        ];
        expect(
            sortMobileFavoriteItems(items, 'name').map((entry) => entry.id)
        ).toEqual(['wrld_a', 'wrld_b']);
        expect(
            sortMobileFavoriteItems(items, 'date').map((entry) => entry.id)
        ).toEqual(['wrld_b', 'wrld_a']);
        expect(
            sortMobileFavoriteItems(items, 'players').map((entry) => entry.id)
        ).toEqual(['wrld_a', 'wrld_b']);
    });

    it('自定义顺序优先于收藏顺序', () => {
        const items = [
            item({
                id: 'wrld_a',
                title: 'Alpha',
                orderIndex: 0,
                customIndex: 1
            }),
            item({ id: 'wrld_b', title: 'Beta', orderIndex: 1, customIndex: 0 })
        ];
        expect(
            sortMobileFavoriteItems(items, 'custom').map((entry) => entry.id)
        ).toEqual(['wrld_b', 'wrld_a']);
    });
});

describe('buildMobileFavoriteView', () => {
    it('远端分组按收藏记录现算计数，并按分组出条目', () => {
        const view = buildMobileFavoriteView({
            kind: 'world',
            snapshot: snapshot({
                favoriteWorldGroups: [group({})],
                remoteFavoritesById: {
                    fav_1: {
                        id: 'fav_1',
                        type: 'world',
                        favoriteId: 'wrld_a',
                        tags: ['worlds1'],
                        $groupKey: 'world:worlds1'
                    }
                },
                favoritesSortOrder: ['wrld_a']
            }),
            localWorldGroups: [],
            localWorldFavoritesByGroup: {},
            avatarHistory: [],
            detailsById: {
                wrld_a: { id: 'wrld_a', name: 'World A', authorName: 'Author' }
            },
            avatarFallbacksById: {},
            availabilityById: {},
            detailsStatus: 'ready',
            friendsById: {},
            knownUsersById: {},
            selectedSource: 'remote',
            selectedGroupKey: 'world:worlds1',
            sortValue: 'date',
            searchQuery: '',
            searchMode: 'name',
            endpointDomain: null,
            t
        });

        expect(view.remoteGroups).toHaveLength(1);
        expect(view.remoteGroups[0].count).toBe(1);
        expect(view.contentItems).toHaveLength(1);
        expect(view.contentItems[0].title).toBe('World A');
        expect(view.contentItems[0].subtitle).toBe('Author');
    });

    it('搜索词不足 3 个字符不生效，超过后跨分组过滤', () => {
        const base = {
            kind: 'world' as const,
            snapshot: snapshot({
                favoriteWorldGroups: [
                    group({}),
                    group({ key: 'world:worlds2', name: 'worlds2' })
                ],
                remoteFavoritesById: {
                    fav_1: {
                        id: 'fav_1',
                        type: 'world',
                        favoriteId: 'wrld_a',
                        $groupKey: 'world:worlds1'
                    },
                    fav_2: {
                        id: 'fav_2',
                        type: 'world',
                        favoriteId: 'wrld_b',
                        $groupKey: 'world:worlds2'
                    }
                }
            }),
            localWorldGroups: [],
            localWorldFavoritesByGroup: {},
            avatarHistory: [],
            detailsById: {
                wrld_a: { id: 'wrld_a', name: 'Alpha world' },
                wrld_b: { id: 'wrld_b', name: 'Beta world' }
            },
            avatarFallbacksById: {},
            availabilityById: {},
            detailsStatus: 'ready' as const,
            friendsById: {},
            knownUsersById: {},
            selectedSource: 'remote' as const,
            selectedGroupKey: 'world:worlds1',
            sortValue: 'date' as const,
            searchMode: 'name' as const,
            endpointDomain: null,
            t
        };

        const short = buildMobileFavoriteView({
            ...base,
            searchQuery: 'al'
        });
        expect(short.isSearchActive).toBe(false);
        expect(short.contentItems).toHaveLength(1);

        const long = buildMobileFavoriteView({
            ...base,
            searchQuery: 'beta'
        });
        expect(long.isSearchActive).toBe(true);
        expect(long.contentItems.map((entry) => entry.id)).toEqual(['wrld_b']);
    });

    it('世界按标签搜索只看 author_tag_ 前缀', () => {
        const view = buildMobileFavoriteView({
            kind: 'world',
            snapshot: snapshot({
                favoriteWorldGroups: [group({})],
                remoteFavoritesById: {
                    fav_1: {
                        id: 'fav_1',
                        type: 'world',
                        favoriteId: 'wrld_a',
                        $groupKey: 'world:worlds1'
                    }
                }
            }),
            localWorldGroups: [],
            localWorldFavoritesByGroup: {},
            avatarHistory: [],
            detailsById: {
                wrld_a: {
                    id: 'wrld_a',
                    name: 'Alpha',
                    tags: ['author_tag_cute']
                }
            },
            avatarFallbacksById: {},
            availabilityById: {},
            detailsStatus: 'ready',
            friendsById: {},
            knownUsersById: {},
            selectedSource: 'remote',
            selectedGroupKey: 'world:worlds1',
            sortValue: 'date',
            searchQuery: 'cute',
            searchMode: 'tag',
            endpointDomain: null,
            t
        });

        expect(view.contentItems.map((entry) => entry.id)).toEqual(['wrld_a']);
    });

    it('好友条目：名册没有的人落到已知用户，再没有就标成非好友', () => {
        const view = buildMobileFavoriteView({
            kind: 'friend',
            snapshot: snapshot({
                favoriteFriendGroups: [
                    group({
                        key: 'friend:friends1',
                        type: 'friend',
                        name: 'friends1'
                    })
                ],
                remoteFavoritesById: {
                    fav_1: {
                        id: 'fav_1',
                        type: 'friend',
                        favoriteId: 'usr_a',
                        tags: ['friends1'],
                        $groupKey: 'friend:friends1'
                    },
                    fav_2: {
                        id: 'fav_2',
                        type: 'friend',
                        favoriteId: 'usr_b',
                        tags: ['friends1'],
                        $groupKey: 'friend:friends1'
                    }
                }
            }),
            localWorldGroups: [],
            localWorldFavoritesByGroup: {},
            avatarHistory: [],
            detailsById: {},
            avatarFallbacksById: {},
            availabilityById: {},
            detailsStatus: 'ready',
            friendsById: {
                usr_a: { id: 'usr_a', displayName: 'Alpha' }
            },
            knownUsersById: {
                usr_b: { id: 'usr_b', displayName: 'Beta' }
            },
            selectedSource: 'remote',
            selectedGroupKey: 'friend:friends1',
            sortValue: 'name',
            searchQuery: '',
            searchMode: 'name',
            endpointDomain: null,
            t
        });

        const byId = new Map(
            view.contentItems.map((entry) => [entry.id, entry])
        );
        expect(byId.get('usr_a')?.title).toBe('Alpha');
        expect(byId.get('usr_a')?.isNonFriend).toBe(false);
        expect(byId.get('usr_b')?.title).toBe('Beta');
        expect(byId.get('usr_b')?.isNonFriend).toBe(true);
    });

    it('本地世界收藏按分组出条目', () => {
        const view = buildMobileFavoriteView({
            kind: 'world',
            snapshot: snapshot(),
            localWorldGroups: [
                { id: 7, kind: 'world', name: '本地', shared: false }
            ],
            localWorldFavoritesByGroup: { '7': ['wrld_local'] },
            avatarHistory: [],
            detailsById: { wrld_local: { id: 'wrld_local', name: 'Local' } },
            avatarFallbacksById: {},
            availabilityById: {},
            detailsStatus: 'ready',
            friendsById: {},
            knownUsersById: {},
            selectedSource: 'local',
            selectedGroupKey: '7',
            sortValue: 'date',
            searchQuery: '',
            searchMode: 'name',
            endpointDomain: null,
            t
        });

        expect(view.localGroups[0].count).toBe(1);
        expect(view.contentItems[0].key).toBe('local:7:wrld_local');
    });
});

describe('resolveMobileFavoriteAutoGroup', () => {
    it('当前分组还有效时不动', () => {
        const remote = [
            {
                key: 'world:worlds1',
                source: 'remote' as const,
                label: 'Worlds 1',
                count: 1
            }
        ];
        expect(
            resolveMobileFavoriteAutoGroup({
                remoteGroups: remote,
                localGroups: [],
                historyGroups: [],
                selectedSource: 'remote',
                selectedGroupKey: 'world:worlds1'
            })
        ).toBeNull();
    });

    it('失效时优先落到有内容的分组', () => {
        expect(
            resolveMobileFavoriteAutoGroup({
                remoteGroups: [
                    {
                        key: 'world:empty',
                        source: 'remote',
                        label: 'Empty',
                        count: 0
                    },
                    {
                        key: 'world:full',
                        source: 'remote',
                        label: 'Full',
                        count: 3
                    }
                ],
                localGroups: [],
                historyGroups: [],
                selectedSource: 'remote',
                selectedGroupKey: 'gone'
            })
        ).toEqual({ source: 'remote', key: 'world:full' });
    });
});

describe('批量输入', () => {
    it('批量移出：本地条目带 groupId，历史条目直接拒绝', () => {
        const input = buildMobileFavoriteBulkRemoveInput({
            items: [
                item({
                    key: 'remote:1',
                    source: 'remote',
                    groupKey: 'world:1'
                }),
                item({
                    key: 'local:7',
                    source: 'local',
                    groupKey: '7',
                    id: 'wrld_b'
                })
            ],
            kind: 'world'
        });
        expect(input.items).toEqual([
            {
                key: 'remote:1',
                source: 'remote',
                entityId: 'wrld_a',
                groupId: null
            },
            {
                key: 'local:7',
                source: 'local',
                entityId: 'wrld_b',
                groupId: 7
            }
        ]);
        expect(() =>
            buildMobileFavoriteBulkRemoveInput({
                items: [item({ source: 'history' })],
                kind: 'world'
            })
        ).toThrow();
    });

    it('移动 / 复制按来源分组拆批，目标带 favoriteType', () => {
        const remoteGroups = [
            {
                key: 'world:worlds1',
                source: 'remote' as const,
                label: 'W1',
                name: 'worlds1',
                type: 'world'
            },
            {
                key: 'world:worlds2',
                source: 'remote' as const,
                label: 'W2',
                name: 'worlds2',
                type: 'world'
            }
        ];
        const localGroups = [
            { key: '7', source: 'local' as const, label: '本地' }
        ];
        const batches = buildMobileFavoriteTransferBatches({
            kind: 'world',
            mode: 'move',
            items: [
                item({
                    key: 'remote:1',
                    groupKey: 'world:worlds1',
                    id: 'wrld_a'
                }),
                item({
                    key: 'local:7',
                    source: 'local',
                    groupKey: '7',
                    id: 'wrld_b'
                })
            ],
            targetGroup: remoteGroups[1],
            remoteGroups,
            localGroups
        });

        expect(batches).toHaveLength(2);
        expect(batches[0].source).toEqual({
            location: 'remote',
            group: 'worlds1'
        });
        expect(batches[0].target).toEqual({
            location: 'remote',
            group: 'worlds2',
            favoriteType: 'world'
        });
        expect(batches[1].source).toEqual({ location: 'local', group: '7' });
        expect(batches[1].target.favoriteType).toBe('world');
    });

    it('已经在别处被远端收藏的条目：移动 / 复制都只给本地目标', () => {
        const remoteGroups = [
            {
                key: 'world:worlds1',
                source: 'remote' as const,
                label: 'W1',
                name: 'worlds1'
            },
            {
                key: 'world:worlds2',
                source: 'remote' as const,
                label: 'W2',
                name: 'worlds2'
            }
        ];
        const localGroups = [
            { key: '7', source: 'local' as const, label: '本地' }
        ];
        const remoteFavoritesByObjectId = buildMobileRemoteFavoritesByObjectId(
            normalizeMobileFavoriteRecords({
                fav_1: {
                    id: 'fav_1',
                    type: 'world',
                    favoriteId: 'wrld_a',
                    $groupKey: 'world:worlds1'
                }
            })
        );
        const selectedItems = [
            item({ source: 'local', groupKey: '7', id: 'wrld_a' })
        ];

        const moveTargets = buildMobileFavoriteMoveTargets({
            remoteGroups,
            localGroups,
            selectedSource: 'local',
            selectedGroupKey: '7',
            selectedItems,
            remoteFavoritesByObjectId
        });
        // 远端收藏唯一：这一条已经在远端，移动 / 复制都不能再指向远端分组。
        expect(moveTargets).toEqual([]);

        const copyTargets = buildMobileFavoriteCopyTargets({
            remoteGroups,
            localGroups,
            selectedSource: 'local',
            selectedGroupKey: '7',
            selectedItems,
            remoteFavoritesByObjectId
        });
        expect(copyTargets).toEqual([]);

        // 没有远端冲突时，除当前分组外的目标都可选。
        const freeTargets = buildMobileFavoriteMoveTargets({
            remoteGroups,
            localGroups,
            selectedSource: 'local',
            selectedGroupKey: '7',
            selectedItems: [
                item({ source: 'local', groupKey: '7', id: 'wrld_c' })
            ],
            remoteFavoritesByObjectId
        });
        expect(freeTargets.map((target) => target.key)).toEqual([
            'world:worlds1',
            'world:worlds2'
        ]);
    });
});

describe('详情水合请求', () => {
    it('世界：远端只要当前分组的 id，本地只要渲染出来的', () => {
        const request = buildMobileFavoriteDetailRequest({
            kind: 'world',
            snapshot: snapshot({
                favoriteWorldGroups: [
                    group({}),
                    group({ key: 'world:worlds2', name: 'worlds2' })
                ],
                remoteFavoritesById: {
                    fav_1: {
                        id: 'fav_1',
                        type: 'world',
                        favoriteId: 'wrld_a',
                        tags: ['worlds1'],
                        $groupKey: 'world:worlds1'
                    },
                    fav_2: {
                        id: 'fav_2',
                        type: 'world',
                        favoriteId: 'wrld_b',
                        tags: ['worlds2'],
                        $groupKey: 'world:worlds2'
                    }
                }
            }),
            localWorldFavoritesByGroup: { '7': ['wrld_local'] },
            selectedSource: 'remote',
            selectedGroupKey: 'world:worlds1',
            visibleWorldIds: ['wrld_local'],
            loadAllRemoteDetails: false
        });

        expect(request?.favoriteIds.sort()).toEqual(['wrld_a', 'wrld_b']);
        expect(request?.requestedIds.sort()).toEqual(['wrld_a', 'wrld_local']);
        expect(request?.groupTags).toEqual(['worlds1', 'worlds2']);
    });

    it('模型：请求全部收藏 id，并带上标签', () => {
        const request = buildMobileFavoriteDetailRequest({
            kind: 'avatar',
            snapshot: snapshot({
                remoteFavoritesById: {
                    fav_1: {
                        id: 'fav_1',
                        type: 'avatar',
                        favoriteId: 'avtr_a',
                        tags: ['avatars1'],
                        $groupKey: 'avatar:avatars1'
                    }
                }
            }),
            localWorldFavoritesByGroup: {},
            selectedSource: 'local',
            selectedGroupKey: '3',
            visibleWorldIds: [],
            loadAllRemoteDetails: false
        });

        expect(request?.requestedIds).toEqual(['avtr_a']);
        expect(request?.avatarTags).toEqual(['avatars1']);
    });

    it('好友类不发详情请求', () => {
        expect(
            buildMobileFavoriteDetailRequest({
                kind: 'friend',
                snapshot: snapshot(),
                localWorldFavoritesByGroup: {},
                selectedSource: 'remote',
                selectedGroupKey: '',
                visibleWorldIds: [],
                loadAllRemoteDetails: false
            })
        ).toBeNull();
    });
});

describe('本地世界收藏与顺序', () => {
    it('快照转分组表：后读到的行插到前面（桌面同口径）', () => {
        const local = buildMobileLocalWorldFavorites({
            groups: [{ id: 7, kind: 'world', name: '本地', shared: false }],
            favorites: [
                {
                    createdAt: '',
                    groupId: 7,
                    groupName: '本地',
                    worldId: 'wrld_a'
                },
                {
                    createdAt: '',
                    groupId: 7,
                    groupName: '本地',
                    worldId: 'wrld_b'
                }
            ]
        });
        expect(local.favoritesByGroup['7']).toEqual(['wrld_b', 'wrld_a']);
    });

    it('置顶 / 置底', () => {
        expect(
            moveMobileFavoritesToEdge(['a', 'b', 'c'], new Set(['c']), 'top')
        ).toEqual(['c', 'a', 'b']);
        expect(
            moveMobileFavoritesToEdge(['a', 'b', 'c'], new Set(['a']), 'bottom')
        ).toEqual(['b', 'c', 'a']);
    });
});

describe('resolveMobileRemoteFavoriteGroup', () => {
    it('按 $groupKey / 标签匹配远端分组', () => {
        const groups = [
            {
                key: 'world:worlds1',
                source: 'remote' as const,
                label: 'W1',
                name: 'worlds1'
            }
        ];
        expect(
            resolveMobileRemoteFavoriteGroup(
                {
                    $groupKey: 'world:worlds1',
                    tags: ['worlds1'],
                    type: 'world'
                },
                groups
            )?.key
        ).toBe('world:worlds1');
        expect(
            resolveMobileRemoteFavoriteGroup(
                { tags: ['worlds1'], type: 'world' },
                groups
            )?.key
        ).toBe('world:worlds1');
        expect(resolveMobileRemoteFavoriteGroup(null, groups)).toBeNull();
    });
});
