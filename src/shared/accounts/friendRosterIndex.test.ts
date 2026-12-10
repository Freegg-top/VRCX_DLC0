import { describe, expect, it } from 'vitest';

import {
    buildFriendEntriesByOwner,
    buildFriendRosterIndex,
    friendRosterIndexToRecord,
    isSameFriendEntriesByOwner,
    isSameFriendOwnersRecord
} from './friendRosterIndex';

describe('buildFriendRosterIndex', () => {
    it('flips account rosters into a friend to owners index', () => {
        const index = buildFriendRosterIndex([
            { ownerUserId: 'usr_self', friendUserIds: ['usr_a', 'usr_b'] },
            { ownerUserId: 'usr_other', friendUserIds: ['usr_b', 'usr_c'] }
        ]);

        expect(index.get('usr_a')).toEqual(['usr_self']);
        expect(index.get('usr_b')).toEqual(['usr_self', 'usr_other']);
        expect(index.get('usr_c')).toEqual(['usr_other']);
        expect(index.size).toBe(3);
    });

    it('merges the in-memory roster of the active account', () => {
        // 活跃账号的名册来自内存（friendRosterStore），与 Rust 快照同等并入。
        const index = buildFriendRosterIndex([
            { ownerUserId: 'usr_self', friendUserIds: ['usr_a'] },
            { ownerUserId: 'usr_other', friendUserIds: ['usr_a', 'usr_b'] },
            { ownerUserId: 'usr_active', friendUserIds: ['usr_b', 'usr_c'] }
        ]);

        expect(index.get('usr_a')).toEqual(['usr_self', 'usr_other']);
        expect(index.get('usr_b')).toEqual(['usr_other', 'usr_active']);
        expect(index.get('usr_c')).toEqual(['usr_active']);
    });

    it('keeps one entry per owner and drops blank ids', () => {
        const index = buildFriendRosterIndex([
            {
                ownerUserId: 'usr_self',
                friendUserIds: ['usr_a', 'usr_a', '  ', 'usr_b']
            },
            { ownerUserId: 'usr_self', friendUserIds: ['usr_a'] },
            { ownerUserId: '  ', friendUserIds: ['usr_a'] },
            { ownerUserId: 'usr_other', friendUserIds: 'nope' as never }
        ]);

        expect(index.get('usr_a')).toEqual(['usr_self']);
        expect(index.get('usr_b')).toEqual(['usr_self']);
        expect(index.size).toBe(2);
    });

    it('returns an empty index for missing rosters', () => {
        expect(buildFriendRosterIndex(null).size).toBe(0);
        expect(buildFriendRosterIndex(undefined).size).toBe(0);
        expect(buildFriendRosterIndex([]).size).toBe(0);
    });
});

describe('friendRosterIndexToRecord', () => {
    it('serializes the index for the registry store', () => {
        const record = friendRosterIndexToRecord(
            buildFriendRosterIndex([
                { ownerUserId: 'usr_self', friendUserIds: ['usr_a'] },
                { ownerUserId: 'usr_other', friendUserIds: ['usr_a'] }
            ])
        );

        expect(record).toEqual({ usr_a: ['usr_self', 'usr_other'] });
    });
});

describe('isSameFriendOwnersRecord', () => {
    it('treats records with the same owners as equal', () => {
        expect(
            isSameFriendOwnersRecord(
                { usr_a: ['usr_self'], usr_b: ['usr_other'] },
                { usr_b: ['usr_other'], usr_a: ['usr_self'] }
            )
        ).toBe(true);
    });

    it('detects added, removed and reordered owners', () => {
        expect(isSameFriendOwnersRecord({ usr_a: ['usr_self'] }, {})).toBe(
            false
        );
        expect(
            isSameFriendOwnersRecord(
                { usr_a: ['usr_self'] },
                { usr_a: ['usr_self', 'usr_other'] }
            )
        ).toBe(false);
        expect(
            isSameFriendOwnersRecord(
                { usr_a: ['usr_self', 'usr_other'] },
                { usr_a: ['usr_other', 'usr_self'] }
            )
        ).toBe(false);
    });
});

describe('buildFriendEntriesByOwner', () => {
    it('keeps the roster rows of every account', () => {
        const entries = buildFriendEntriesByOwner([
            {
                ownerUserId: 'usr_self',
                friends: [{ userId: 'usr_a', displayName: 'A' }]
            },
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_a', displayName: 'A' },
                    { userId: 'usr_b', displayName: 'B' }
                ]
            }
        ]);

        expect(entries).toEqual({
            usr_self: [{ userId: 'usr_a', displayName: 'A', avatarUrl: null }],
            usr_other: [
                { userId: 'usr_a', displayName: 'A', avatarUrl: null },
                { userId: 'usr_b', displayName: 'B', avatarUrl: null }
            ]
        });
    });

    it('carries the avatar url with each row and normalizes blanks', () => {
        const entries = buildFriendEntriesByOwner([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        avatarUrl: 'https://api.vrchat.cloud/1/file/file_a/1/64'
                    },
                    { userId: 'usr_b', displayName: 'B', avatarUrl: '' },
                    {
                        userId: 'usr_c',
                        displayName: 'C',
                        avatarUrl: '  '
                    }
                ]
            }
        ]);

        expect(entries).toEqual({
            usr_other: [
                {
                    userId: 'usr_a',
                    displayName: 'A',
                    avatarUrl: 'https://api.vrchat.cloud/1/file/file_a/1/64'
                },
                { userId: 'usr_b', displayName: 'B', avatarUrl: null },
                { userId: 'usr_c', displayName: 'C', avatarUrl: null }
            ]
        });
    });

    it('drops the excluded owner and blank or duplicated ids', () => {
        const entries = buildFriendEntriesByOwner(
            [
                {
                    ownerUserId: 'usr_self',
                    friends: [{ userId: 'usr_deleted', displayName: 'gone' }]
                },
                {
                    ownerUserId: 'usr_other',
                    friends: [
                        { userId: 'usr_a', displayName: 'A' },
                        { userId: 'usr_a', displayName: 'A again' },
                        { userId: '  ', displayName: 'blank' },
                        { userId: 'usr_b', displayName: '  ' }
                    ]
                },
                {
                    ownerUserId: '  ',
                    friends: [{ userId: 'usr_c', displayName: 'C' }]
                }
            ],
            { excludeOwnerUserId: 'usr_self' }
        );

        expect(entries).toEqual({
            usr_other: [
                { userId: 'usr_a', displayName: 'A', avatarUrl: null },
                { userId: 'usr_b', displayName: '', avatarUrl: null }
            ]
        });
    });

    it('returns an empty mirror for missing rosters', () => {
        expect(buildFriendEntriesByOwner(null)).toEqual({});
        expect(buildFriendEntriesByOwner(undefined)).toEqual({});
        expect(buildFriendEntriesByOwner([])).toEqual({});
        expect(buildFriendEntriesByOwner([{ ownerUserId: 'usr_a' }])).toEqual(
            {}
        );
    });
});

describe('isSameFriendEntriesByOwner', () => {
    it('treats mirrors with the same rows as equal', () => {
        expect(
            isSameFriendEntriesByOwner(
                { usr_other: [{ userId: 'usr_a', displayName: 'A' }] },
                { usr_other: [{ userId: 'usr_a', displayName: 'A' }] }
            )
        ).toBe(true);
    });

    it('detects changed names, rows and owners', () => {
        expect(
            isSameFriendEntriesByOwner(
                { usr_other: [{ userId: 'usr_a', displayName: 'A' }] },
                { usr_other: [{ userId: 'usr_a', displayName: 'B' }] }
            )
        ).toBe(false);
        expect(
            isSameFriendEntriesByOwner(
                { usr_other: [{ userId: 'usr_a', displayName: 'A' }] },
                {}
            )
        ).toBe(false);
        expect(
            isSameFriendEntriesByOwner(
                { usr_other: [{ userId: 'usr_a', displayName: 'A' }] },
                {
                    usr_other: [
                        { userId: 'usr_a', displayName: 'A' },
                        { userId: 'usr_b', displayName: 'B' }
                    ]
                }
            )
        ).toBe(false);
    });

    it('detects changed avatar urls so warmed avatars re-render', () => {
        expect(
            isSameFriendEntriesByOwner(
                {
                    usr_other: [
                        { userId: 'usr_a', displayName: 'A', avatarUrl: null }
                    ]
                },
                {
                    usr_other: [
                        { userId: 'usr_a', displayName: 'A', avatarUrl: null }
                    ]
                }
            )
        ).toBe(true);
        expect(
            isSameFriendEntriesByOwner(
                {
                    usr_other: [
                        { userId: 'usr_a', displayName: 'A', avatarUrl: null }
                    ]
                },
                {
                    usr_other: [
                        {
                            userId: 'usr_a',
                            displayName: 'A',
                            avatarUrl:
                                'https://api.vrchat.cloud/1/file/file_a/1/64'
                        }
                    ]
                }
            )
        ).toBe(false);
    });
});
