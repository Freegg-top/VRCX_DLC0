// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import type { FriendGroupSnapshotOutput } from '../../bindings';
import {
    applyFriendSnapshot,
    buildFriendGroups,
    clampPage,
    filterFriendGroups,
    memberPageSlice,
    memberTotalPages,
    normalizeFriendGroupRefs,
    normalizeFriendGroupSnapshotRows,
    pageSlice,
    resolveGroupName,
    sortFriendGroups,
    totalPages,
    type FriendGroupEntry
} from './friendGroupsModel';

function snapshot(
    userId: string,
    groups: Array<{ id: string; name: string }>
): FriendGroupSnapshotOutput {
    return { userId, groups, updatedAt: '2026-12-13T05:00:00.000Z' };
}

function entry(
    id: string,
    name: string,
    friendIds: string[]
): FriendGroupEntry {
    return {
        id,
        name,
        friends: friendIds.map((userId) => ({ userId, displayName: userId }))
    };
}

describe('friendGroupsModel', () => {
    it('normalizes snapshot rows and both persisted group shapes', () => {
        const rows = normalizeFriendGroupSnapshotRows([
            snapshot('usr_alice', [{ id: 'grp_a', name: 'A' }]),
            snapshot('  ', []),
            {
                userId: 'usr_bob',
                groups: ['grp_b', 'grp_b', { groupId: 'grp_c', name: 'C' }],
                updatedAt: ''
            } as unknown as FriendGroupSnapshotOutput
        ]);

        expect(rows).toHaveLength(2);
        expect(rows[1]).toMatchObject({
            userId: 'usr_bob',
            groups: [
                { id: 'grp_b', name: '' },
                { id: 'grp_c', name: 'C' }
            ]
        });
        expect(normalizeFriendGroupRefs('nope')).toEqual([]);
    });

    it('builds groups from friends that are still in the roster', () => {
        const groups = buildFriendGroups({
            snapshots: [
                snapshot('usr_alice', [
                    { id: 'grp_a', name: 'A' },
                    { id: 'grp_b', name: '' }
                ]),
                snapshot('usr_gone', [{ id: 'grp_a', name: 'A' }]),
                snapshot('usr_bob', [{ id: 'grp_b', name: 'B' }])
            ],
            friendNames: new Map([
                ['usr_alice', 'Alice'],
                ['usr_bob', 'Bob']
            ])
        });

        expect([...groups.keys()].sort()).toEqual(['grp_a', 'grp_b']);
        expect(groups.get('grp_a')?.friends).toEqual([
            { userId: 'usr_alice', displayName: 'Alice' }
        ]);
        // 名字留空时由后来的快照补上，显示时用 id 兜底。
        expect(groups.get('grp_b')?.name).toBe('B');
        expect(resolveGroupName({ id: 'grp_x', name: '', friends: [] })).toBe(
            'grp_x'
        );
    });

    it('re-applies a friend snapshot: leaves old groups and drops empty ones', () => {
        const groups = new Map<string, FriendGroupEntry>([
            ['grp_a', entry('grp_a', 'A', ['usr_alice', 'usr_bob'])],
            ['grp_b', entry('grp_b', 'B', ['usr_alice'])]
        ]);

        applyFriendSnapshot(groups, {
            userId: 'usr_alice',
            displayName: 'Alice',
            groups: [{ id: 'grp_c', name: 'C' }]
        });

        expect(groups.has('grp_b')).toBe(false);
        expect(groups.get('grp_a')?.friends).toEqual([
            { userId: 'usr_bob', displayName: 'usr_bob' }
        ]);
        expect(groups.get('grp_c')?.friends).toEqual([
            { userId: 'usr_alice', displayName: 'Alice' }
        ]);
    });

    it('filters by name and sorts by friends then members', () => {
        const entries = [
            entry('grp_a', 'Alpha', ['usr_1']),
            entry('grp_b', 'Beta', ['usr_1', 'usr_2']),
            entry('grp_c', 'Gamma', ['usr_1', 'usr_2'])
        ];

        expect(
            filterFriendGroups(entries, 'bet').map((item) => item.id)
        ).toEqual(['grp_b']);
        expect(
            sortFriendGroups(entries, 'friends', new Map()).map(
                (item) => item.id
            )
        ).toEqual(['grp_b', 'grp_c', 'grp_a']);
        expect(
            sortFriendGroups(entries, 'members', new Map([['grp_a', 900]])).map(
                (item) => item.id
            )
        ).toEqual(['grp_a', 'grp_b', 'grp_c']);
    });

    it('pages members in fixed slices', () => {
        const big = entry(
            'grp_big',
            'Big',
            Array.from({ length: 120 }, (_unused, index) => `usr_${index}`)
        );

        expect(totalPages(0, 50)).toBe(1);
        expect(totalPages(120, 50)).toBe(3);
        expect(clampPage(9, 3)).toBe(3);
        expect(clampPage(0, 3)).toBe(1);
        expect(pageSlice([1, 2, 3, 4], 2, 2)).toEqual([3, 4]);
        expect(memberTotalPages(big)).toBe(3);
        expect(memberPageSlice(big, 3)).toHaveLength(20);
    });
});
