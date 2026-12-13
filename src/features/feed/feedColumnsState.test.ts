import { describe, expect, it } from 'vitest';

import {
    FEED_COLUMNS_DEFAULT_CONFIG,
    MAX_FEED_COLUMNS,
    copyFeedColumnExclusion,
    sanitizeFeedColumnConfig,
    sanitizeFeedColumnsConfig,
    sanitizeFeedViewMode
} from './feedColumnsState';

/** 当前全部类型（写死：升级后的列必须恰好是这一份，顺序同 FEED_FILTER_TYPES）。 */
const ALL_FEED_TYPES = [
    'GPS',
    'Online',
    'Offline',
    'Status',
    'Avatar',
    'Bio',
    'GroupChange',
    'MutualFriend',
    'MutualFriendshipStart',
    'MutualFriendshipEnd',
    'MutualOptOut'
];

const MUTUAL_FEED_TYPES = [
    'MutualFriend',
    'MutualFriendshipStart',
    'MutualFriendshipEnd',
    'MutualOptOut'
];

describe('feed columns state helpers', () => {
    it('keeps table as the fallback view mode', () => {
        expect(sanitizeFeedViewMode('columns')).toBe('columns');
        expect(sanitizeFeedViewMode('table')).toBe('table');
        expect(sanitizeFeedViewMode('bad')).toBe('table');
    });

    it('provides the accepted default columns and scopes', () => {
        expect(
            FEED_COLUMNS_DEFAULT_CONFIG.map((column) => column.title)
        ).toEqual(['Favorites', 'Location', 'Profile', 'Presence']);
        expect(FEED_COLUMNS_DEFAULT_CONFIG[0]).toMatchObject({
            friendScope: { kind: 'favorites', groupKeys: 'all' }
        });
        expect(
            FEED_COLUMNS_DEFAULT_CONFIG.slice(1).map(
                (column) => column.friendScope
            )
        ).toEqual([
            { kind: 'all', excludedFavoriteGroupKeys: 'all' },
            { kind: 'all', excludedFavoriteGroupKeys: 'all' },
            { kind: 'all', excludedFavoriteGroupKeys: 'all' }
        ]);
    });

    it('sanitizes column scope, types, and width', () => {
        expect(
            sanitizeFeedColumnConfig({
                id: ' bad id ',
                title: '  Custom  ',
                width: 9999,
                friendScope: {
                    kind: 'favorites',
                    groupKeys: ['group-a', '', 'group-a', 'group-b']
                },
                feedTypes: ['GPS', 'Bad', 'Online', 'GPS']
            })
        ).toEqual({
            id: expect.any(String),
            title: 'Custom',
            width: 420,
            friendScope: {
                kind: 'favorites',
                groupKeys: ['group-a', 'group-b']
            },
            feedTypes: ['GPS', 'Online']
        });
    });

    it('expands the legacy Favorites column title', () => {
        expect(
            sanitizeFeedColumnConfig({
                id: 'fav',
                title: 'Fav',
                friendScope: { kind: 'favorites', groupKeys: 'all' },
                feedTypes: ['GPS']
            })
        ).toMatchObject({
            id: 'fav',
            title: 'Favorites'
        });
    });

    it('preserves an explicitly empty selected favorite group scope', () => {
        expect(
            sanitizeFeedColumnConfig({
                id: 'empty-favorites',
                title: 'Empty Favorites',
                friendScope: {
                    kind: 'favorites',
                    groupKeys: []
                },
                feedTypes: ['GPS']
            })
        ).toMatchObject({
            friendScope: {
                kind: 'favorites',
                groupKeys: []
            }
        });
    });

    it('sanitizes selected favorite group exclusions', () => {
        expect(
            sanitizeFeedColumnConfig({
                id: 'excluded-favorites',
                title: 'Excluded Favorites',
                friendScope: {
                    kind: 'all',
                    excludedFavoriteGroupKeys: [
                        'group-a',
                        '',
                        'group-a',
                        'local:group-b'
                    ]
                },
                feedTypes: ['GPS']
            })
        ).toMatchObject({
            friendScope: {
                kind: 'all',
                excludedFavoriteGroupKeys: ['group-a', 'local:group-b']
            }
        });
    });

    it('adds favorite exclusions to legacy default profile and presence presets', () => {
        expect(
            sanitizeFeedColumnsConfig([
                {
                    id: 'profile',
                    title: 'Profile',
                    width: 320,
                    friendScope: { kind: 'all' },
                    feedTypes: ['Status', 'Avatar', 'Bio']
                },
                {
                    id: 'presence',
                    title: 'Presence',
                    width: 320,
                    friendScope: { kind: 'all' },
                    feedTypes: ['Online', 'Offline']
                }
            ]).map((column) => column.friendScope)
        ).toEqual([
            { kind: 'all', excludedFavoriteGroupKeys: 'all' },
            { kind: 'all', excludedFavoriteGroupKeys: 'all' }
        ]);
    });

    it('does not force favorite exclusions onto edited preset-derived columns', () => {
        expect(
            sanitizeFeedColumnConfig({
                id: 'profile',
                title: 'Profile',
                width: 320,
                friendScope: { kind: 'all' },
                feedTypes: ['Status']
            })
        ).toMatchObject({
            friendScope: { kind: 'all' },
            feedTypes: ['Status']
        });
    });

    it('copies exclusions when replacing a column scope base', () => {
        const sourceScope = {
            kind: 'all' as const,
            excludedFavoriteGroupKeys: ['group-a']
        };
        const nextScope = copyFeedColumnExclusion(sourceScope, {
            kind: 'favorites',
            groupKeys: 'all'
        });

        expect(nextScope).toEqual({
            kind: 'favorites',
            groupKeys: 'all',
            excludedFavoriteGroupKeys: ['group-a']
        });
        sourceScope.excludedFavoriteGroupKeys.push('group-b');
        expect(nextScope).toEqual({
            kind: 'favorites',
            groupKeys: 'all',
            excludedFavoriteGroupKeys: ['group-a']
        });
    });

    it('falls back to defaults when persisted columns are unusable', () => {
        expect(sanitizeFeedColumnsConfig([])).toEqual(
            FEED_COLUMNS_DEFAULT_CONFIG
        );
        expect(
            sanitizeFeedColumnsConfig([{ title: '', feedTypes: [] }])
        ).toEqual(FEED_COLUMNS_DEFAULT_CONFIG);
    });

    it('caps persisted columns before they can fan out feed queries', () => {
        const columns = Array.from(
            { length: MAX_FEED_COLUMNS + 2 },
            (_, index) => ({
                id: `column-${index}`,
                title: `Column ${index}`,
                width: 320,
                friendScope: { kind: 'all' },
                feedTypes: ['GPS']
            })
        );

        expect(sanitizeFeedColumnsConfig(columns)).toHaveLength(
            MAX_FEED_COLUMNS
        );
    });

    it('upgrades legacy full-type columns so GroupChange is not swallowed', () => {
        // 旧版「全部类型」= GroupChange 接入前的 6 类，顺序不限；升级后是当前全部类型。
        const upgraded = sanitizeFeedColumnConfig({
            id: 'fav',
            title: 'Favorites',
            width: 320,
            friendScope: { kind: 'favorites', groupKeys: 'all' },
            feedTypes: ['GPS', 'Online', 'Offline', 'Status', 'Avatar', 'Bio']
        })?.feedTypes;
        expect(upgraded).toEqual(ALL_FEED_TYPES);
        for (const type of MUTUAL_FEED_TYPES) {
            expect(upgraded).toContain(type);
        }
        expect(
            sanitizeFeedColumnConfig({
                id: 'shuffled',
                title: 'Shuffled',
                width: 320,
                friendScope: { kind: 'all' },
                feedTypes: [
                    'Bio',
                    'Avatar',
                    'Status',
                    'Offline',
                    'Online',
                    'GPS'
                ]
            })?.feedTypes
        ).toEqual(ALL_FEED_TYPES);
        expect(
            sanitizeFeedColumnsConfig([
                {
                    id: 'fav',
                    title: 'Favorites',
                    width: 320,
                    friendScope: { kind: 'favorites', groupKeys: 'all' },
                    feedTypes: [
                        'GPS',
                        'Online',
                        'Offline',
                        'Status',
                        'Avatar',
                        'Bio'
                    ]
                }
            ])[0].feedTypes
        ).toEqual(ALL_FEED_TYPES);
    });

    it('upgrades GroupChange-era full-type columns so mutual friend types are not swallowed', () => {
        // 共同好友接入前保存的「全部类型」= 当时的 7 类；用户不可能手动取消还不存在的类型。
        const upgraded = sanitizeFeedColumnConfig({
            id: 'fav',
            title: 'Favorites',
            width: 320,
            friendScope: { kind: 'favorites', groupKeys: 'all' },
            feedTypes: [
                'GPS',
                'Online',
                'Offline',
                'Status',
                'Avatar',
                'Bio',
                'GroupChange'
            ]
        })?.feedTypes;
        expect(upgraded).toEqual(ALL_FEED_TYPES);
        for (const type of MUTUAL_FEED_TYPES) {
            expect(upgraded).toContain(type);
        }
        // 顺序不限。
        expect(
            sanitizeFeedColumnConfig({
                id: 'shuffled',
                title: 'Shuffled',
                width: 320,
                friendScope: { kind: 'all' },
                feedTypes: [
                    'GroupChange',
                    'Bio',
                    'Avatar',
                    'Status',
                    'Offline',
                    'Online',
                    'GPS'
                ]
            })?.feedTypes
        ).toEqual(ALL_FEED_TYPES);
    });

    it('keeps partial and already-upgraded type selections untouched', () => {
        // 少一类的旧配置是用户的真实筛选：不做升级。
        expect(
            sanitizeFeedColumnConfig({
                id: 'partial',
                title: 'Partial',
                width: 320,
                friendScope: { kind: 'all' },
                feedTypes: ['GPS', 'Online', 'Offline', 'Status', 'Avatar']
            })?.feedTypes
        ).toEqual(['GPS', 'Online', 'Offline', 'Status', 'Avatar']);
        // 已含 GroupChange 的配置保持原样（不重排）。
        expect(
            sanitizeFeedColumnConfig({
                id: 'current',
                title: 'Current',
                width: 320,
                friendScope: { kind: 'all' },
                feedTypes: ['GroupChange', 'GPS']
            })?.feedTypes
        ).toEqual(['GroupChange', 'GPS']);
        // 当前全部类型（含共同好友）保持原样：不属于任何历史全集，不重排。
        expect(
            sanitizeFeedColumnConfig({
                id: 'full',
                title: 'Full',
                width: 320,
                friendScope: { kind: 'all' },
                feedTypes: [...ALL_FEED_TYPES].reverse()
            })?.feedTypes
        ).toEqual([...ALL_FEED_TYPES].reverse());
    });
});
