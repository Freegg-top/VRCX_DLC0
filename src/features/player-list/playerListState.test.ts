import { beforeEach, describe, expect, it } from 'vitest';

import {
    PLAYER_LIST_COLUMN_IDS,
    DEFAULT_PLAYER_LIST_SORTING,
    defaultPlayerListSorting,
    PLAYER_LIST_STORAGE_KEY,
    playerListMutualBadgeWeight,
    readPersistedPlayerListState,
    sanitizePlayerListColumnOrder,
    sanitizePlayerListColumnVisibility,
    sanitizePlayerListSorting,
    writePersistedPlayerListState
} from './playerListState';

describe('defaultPlayerListSorting', () => {
    it('sorts the player list by display name when instance users sort alphabetically', () => {
        expect(defaultPlayerListSorting(true)).toEqual([
            { id: 'displayName', desc: false }
        ]);
        expect(defaultPlayerListSorting(false)).toEqual(
            DEFAULT_PLAYER_LIST_SORTING
        );
        expect(sanitizePlayerListSorting(null, true)).toEqual([
            { id: 'displayName', desc: false }
        ]);
    });

    it('keeps a saved sorting choice over the alphabetical default', () => {
        expect(
            sanitizePlayerListSorting([{ id: 'timer', desc: true }], true)
        ).toEqual([{ id: 'timer', desc: true }]);
    });
});

describe('playerListState', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('uses the default player-list table shape when saved state is missing or invalid', () => {
        expect(readPersistedPlayerListState()).toEqual({});
        expect(sanitizePlayerListSorting(null)).toEqual(
            DEFAULT_PLAYER_LIST_SORTING
        );
        expect(sanitizePlayerListColumnOrder(null)).toEqual(
            PLAYER_LIST_COLUMN_IDS
        );
        expect(sanitizePlayerListColumnVisibility(null)).toEqual({
            groupRoles: false
        });
    });

    it('hides the group roles column until the user turns it on', () => {
        expect(sanitizePlayerListColumnVisibility({})).toEqual({
            groupRoles: false
        });
        expect(
            sanitizePlayerListColumnVisibility({ groupRoles: true })
        ).toEqual({ groupRoles: true });
    });

    it('keeps valid saved table choices and drops unknown columns', () => {
        expect(
            sanitizePlayerListSorting([
                { id: 'displayName', desc: false },
                { id: 'unknown', desc: true },
                null
            ])
        ).toEqual([{ id: 'displayName', desc: false }]);

        // icon 现为可排序列（迁移原版按共同好友数排序），合法选择应保留
        expect(sanitizePlayerListSorting([{ id: 'icon', desc: true }])).toEqual(
            [{ id: 'icon', desc: true }]
        );

        expect(
            sanitizePlayerListSorting([{ id: 'unknownIcon', desc: true }])
        ).toEqual(DEFAULT_PLAYER_LIST_SORTING);

        expect(
            sanitizePlayerListColumnVisibility({
                avatar: false,
                timer: true,
                unknown: false,
                displayName: 'yes',
                mutualFriends: true
            })
        ).toEqual({ avatar: false, groupRoles: false, timer: true });

        expect(
            sanitizePlayerListColumnOrder(['note', 'unknown', 'avatar', 'note'])
        ).toEqual([
            'note',
            'avatar',
            'timer',
            'displayName',
            'mutualFriends',
            'rank',
            'groupRoles',
            'status',
            'icon',
            'platform',
            'language',
            'bioLink'
        ]);
        expect(
            sanitizePlayerListColumnOrder(['displayName', 'timer', 'avatar'])
        ).toEqual([
            'displayName',
            'mutualFriends',
            'rank',
            'groupRoles',
            'status',
            'icon',
            'platform',
            'language',
            'bioLink',
            'note',
            'timer',
            'avatar'
        ]);
    });

    it('restores and updates persisted player-list table state without losing existing fields', () => {
        localStorage.setItem(
            PLAYER_LIST_STORAGE_KEY,
            JSON.stringify({
                sorting: [{ id: 'timer', desc: true }],
                columnVisibility: { avatar: false }
            })
        );

        expect(readPersistedPlayerListState()).toEqual({
            sorting: [{ id: 'timer', desc: true }],
            columnVisibility: { avatar: false }
        });

        writePersistedPlayerListState({
            columnOrder: ['avatar', 'timer']
        });

        const saved = JSON.parse(
            String(localStorage.getItem(PLAYER_LIST_STORAGE_KEY))
        );
        expect(saved.sorting).toEqual([{ id: 'timer', desc: true }]);
        expect(saved.columnVisibility).toEqual({ avatar: false });
        expect(saved.columnOrder).toEqual(['avatar', 'timer']);
        expect(Number.isFinite(saved.updatedAt)).toBe(true);
    });
});

describe('playerListMutualBadgeWeight', () => {
    it('treats unresolved badges as a neutral contribution', () => {
        // 角标未就绪（null）与「已知为 0」同档：不加分也不扣分，权重保持稳定。
        expect(playerListMutualBadgeWeight({ mutualBadges: null })).toBe(0);
        expect(playerListMutualBadgeWeight({})).toBe(0);
        expect(
            playerListMutualBadgeWeight({
                mutualBadges: { friends: 0, groups: 0 }
            })
        ).toBe(0);
    });

    it('ranks mutual friends above mutual groups and caps both tiers', () => {
        const withFriends = playerListMutualBadgeWeight({
            mutualBadges: { friends: 1, groups: 0 }
        });
        const withGroups = playerListMutualBadgeWeight({
            mutualBadges: { friends: 0, groups: 20 }
        });
        expect(withFriends).toBeGreaterThan(withGroups);
        expect(
            playerListMutualBadgeWeight({
                mutualBadges: { friends: 40, groups: 20 }
            })
        ).toBe(90 + 45);
        expect(
            playerListMutualBadgeWeight({
                mutualBadges: { friends: 400, groups: 400 }
            })
        ).toBe(90 + 45);
    });

    it('ignores mutual badges on friends', () => {
        expect(
            playerListMutualBadgeWeight({
                isFriend: true,
                mutualBadges: { friends: 30, groups: 10 }
            })
        ).toBe(0);
    });
});
