import { describe, expect, it } from 'vitest';

import {
    applyFriendSnapshot,
    buildFriendGroups,
    clampPage,
    filterFriendGroups,
    MEMBER_PAGE_SIZE,
    memberPageSlice,
    memberTotalPages,
    pageSlice,
    resolveGroupName,
    sortFriendGroups,
    totalPages,
    type FriendGroupEntry
} from './friendGroupsModel';

function entry(
    id: string,
    name: string,
    friendIds: string[]
): FriendGroupEntry {
    return {
        id,
        name,
        friends: friendIds.map((userId) => ({
            userId,
            displayName: `Name ${userId}`
        }))
    };
}

describe('buildFriendGroups', () => {
    it('rebuilds groups from snapshots and skips users who are no longer friends', () => {
        const groups = buildFriendGroups({
            snapshots: [
                {
                    userId: 'usr_a',
                    groups: [
                        { id: 'grp_1', name: 'Group One' },
                        { id: 'grp_2', name: '' }
                    ],
                    updatedAt: '2026-01-01T00:00:00.000Z'
                },
                {
                    userId: 'usr_ghost',
                    groups: [{ id: 'grp_3', name: 'Ghost Group' }],
                    updatedAt: ''
                }
            ],
            friendNames: new Map([['usr_a', 'Friend A']])
        });

        expect([...groups.keys()]).toEqual(['grp_1', 'grp_2']);
        expect(groups.get('grp_1')?.friends).toEqual([
            { userId: 'usr_a', displayName: 'Friend A' }
        ]);
        // 快照里没存名字时用 id 兜底。
        expect(resolveGroupName(groups.get('grp_2')!)).toBe('grp_2');
    });

    it('does not add the same friend twice to one group', () => {
        const groups = buildFriendGroups({
            snapshots: [
                {
                    userId: 'usr_a',
                    groups: [
                        { id: 'grp_1', name: 'Group One' },
                        { id: 'grp_1', name: 'Group One' }
                    ],
                    updatedAt: ''
                }
            ],
            friendNames: new Map([['usr_a', 'Friend A']])
        });

        expect(groups.get('grp_1')?.friends).toHaveLength(1);
    });

    it('fills a missing group name from a later snapshot', () => {
        const groups = buildFriendGroups({
            snapshots: [
                {
                    userId: 'usr_a',
                    groups: [{ id: 'grp_1', name: '' }],
                    updatedAt: ''
                },
                {
                    userId: 'usr_b',
                    groups: [{ id: 'grp_1', name: 'Group One' }],
                    updatedAt: ''
                }
            ],
            friendNames: new Map([
                ['usr_a', 'Friend A'],
                ['usr_b', 'Friend B']
            ])
        });

        expect(groups.get('grp_1')?.name).toBe('Group One');
        expect(groups.get('grp_1')?.friends).toHaveLength(2);
    });
});

describe('applyFriendSnapshot', () => {
    it('moves a friend between groups and prunes groups left without friends', () => {
        const groups = new Map<string, FriendGroupEntry>([
            ['grp_1', entry('grp_1', 'Group One', ['usr_a'])],
            ['grp_2', entry('grp_2', 'Group Two', ['usr_a', 'usr_b'])]
        ]);

        applyFriendSnapshot(groups, {
            userId: 'usr_a',
            displayName: 'Friend A',
            groups: [{ id: 'grp_2', name: 'Group Two' }]
        });

        expect(groups.has('grp_1')).toBe(false);
        expect(groups.get('grp_2')?.friends.map((f) => f.userId)).toEqual([
            'usr_b',
            'usr_a'
        ]);
    });

    it('adds a friend to a group that has no name yet', () => {
        const groups = new Map<string, FriendGroupEntry>();

        applyFriendSnapshot(groups, {
            userId: 'usr_a',
            displayName: 'Friend A',
            groups: [{ id: 'grp_1', name: 'Group One' }]
        });

        expect(groups.get('grp_1')?.name).toBe('Group One');
        expect(groups.get('grp_1')?.friends).toEqual([
            { userId: 'usr_a', displayName: 'Friend A' }
        ]);
    });
});

describe('filter and sort', () => {
    const entries = [
        entry('grp_1', 'Alpha Club', ['usr_a']),
        entry('grp_2', 'Beta Club', ['usr_a', 'usr_b', 'usr_c']),
        entry('grp_3', 'Gamma Club', ['usr_a', 'usr_b'])
    ];

    it('filters by group name, case-insensitively', () => {
        expect(filterFriendGroups(entries, '  beta ')).toEqual([entries[1]]);
        expect(filterFriendGroups(entries, '')).toHaveLength(3);
        expect(filterFriendGroups(entries, 'nope')).toEqual([]);
    });

    it('sorts by friend count by default', () => {
        expect(
            sortFriendGroups(entries, 'friends', new Map()).map((g) => g.id)
        ).toEqual(['grp_2', 'grp_3', 'grp_1']);
    });

    it('sorts by member count and falls back to friend count', () => {
        const memberCounts = new Map([
            ['grp_1', 500],
            ['grp_2', 20]
        ]);

        expect(
            sortFriendGroups(entries, 'members', memberCounts).map((g) => g.id)
        ).toEqual(['grp_1', 'grp_2', 'grp_3']);
    });

    it('breaks ties by name', () => {
        const tied = [
            entry('grp_b', 'Beta', ['usr_a']),
            entry('grp_a', 'Alpha', ['usr_b'])
        ];

        expect(
            sortFriendGroups(tied, 'friends', new Map()).map((g) => g.id)
        ).toEqual(['grp_a', 'grp_b']);
    });
});

describe('pagination helpers', () => {
    it('computes page counts and clamps out-of-range pages', () => {
        expect(totalPages(0, 10)).toBe(1);
        expect(totalPages(11, 10)).toBe(2);
        expect(clampPage(5, 2)).toBe(2);
        expect(clampPage(0, 2)).toBe(1);
        expect(pageSlice([1, 2, 3, 4, 5], 2, 2)).toEqual([3, 4]);
    });

    it('slices expanded members by a fixed page size', () => {
        const friends = Array.from(
            { length: MEMBER_PAGE_SIZE + 1 },
            (_, i) => ({
                userId: `usr_${i}`,
                displayName: `User ${i}`
            })
        );
        const group: FriendGroupEntry = { id: 'grp_1', name: 'G', friends };

        expect(memberTotalPages(group)).toBe(2);
        expect(memberPageSlice(group, 1)).toHaveLength(MEMBER_PAGE_SIZE);
        expect(memberPageSlice(group, 2)).toHaveLength(1);
    });
});
