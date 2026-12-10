import { describe, expect, it } from 'vitest';

import type { FriendRosterById } from '@/domain/friends/types';
import type { FriendNetworkMetUserRow } from '@/repositories/friendNetworkRepository';

import { deriveOwnerCandidates, mergeMetPool } from './friendNetworkPool';

function logRow(
    overrides: Partial<FriendNetworkMetUserRow> = {}
): FriendNetworkMetUserRow {
    return {
        userId: 'usr_stranger',
        displayName: 'Stranger',
        joinCount: 2,
        lastSeen: '2026-01-02T03:04:05.000Z',
        ...overrides
    };
}

function friend(id: string, location = '') {
    return {
        id,
        displayName: id,
        location
    } as unknown as FriendRosterById[string];
}

describe('mergeMetPool', () => {
    it('keeps one row per user id and sorts by last seen descending', () => {
        const pool = mergeMetPool({
            logRows: [
                logRow({
                    userId: 'usr_a',
                    lastSeen: '2026-01-01T00:00:00.000Z'
                }),
                logRow({
                    userId: 'usr_b',
                    lastSeen: '2026-02-01T00:00:00.000Z'
                })
            ],
            ownerRows: [],
            knownFriendIds: new Set()
        });

        expect(pool.map((row) => row.userId)).toEqual(['usr_b', 'usr_a']);
        expect(pool.every((row) => row.isOwner === false)).toBe(true);
    });

    it('drops players that are already friends', () => {
        const pool = mergeMetPool({
            logRows: [logRow({ userId: 'usr_a' }), logRow({ userId: 'usr_b' })],
            ownerRows: [],
            knownFriendIds: new Set(['usr_a'])
        });

        expect(pool.map((row) => row.userId)).toEqual(['usr_b']);
    });

    it('marks instance hosts and fills their log stats from the log row', () => {
        const pool = mergeMetPool({
            logRows: [
                logRow({
                    userId: 'usr_host',
                    displayName: 'Host',
                    joinCount: 5,
                    lastSeen: '2026-03-01T00:00:00.000Z'
                })
            ],
            ownerRows: [{ userId: 'usr_host', displayName: '' }],
            knownFriendIds: new Set()
        });

        expect(pool).toEqual([
            {
                userId: 'usr_host',
                displayName: 'Host',
                joinCount: 5,
                lastSeen: '2026-03-01T00:00:00.000Z',
                isOwner: true
            }
        ]);
    });

    it('keeps host-only candidates without log rows at the end of the pool', () => {
        const pool = mergeMetPool({
            logRows: [logRow({ userId: 'usr_a' })],
            ownerRows: [{ userId: 'usr_owner_only', displayName: '' }],
            knownFriendIds: new Set()
        });

        expect(pool.map((row) => row.userId)).toEqual([
            'usr_a',
            'usr_owner_only'
        ]);
        expect(pool[1]).toMatchObject({
            displayName: 'usr_owner_only',
            joinCount: 0,
            lastSeen: '',
            isOwner: true
        });
    });
});

describe('deriveOwnerCandidates', () => {
    it('collects hosts of friends and friends+ instances', () => {
        const friendsById = {
            usr_friend_a: friend(
                'usr_friend_a',
                'wrld_1:12345~friends(usr_host_a)'
            ),
            usr_friend_b: friend(
                'usr_friend_b',
                'wrld_2:22222~hidden(usr_host_b)'
            ),
            usr_friend_c: friend('usr_friend_c', 'wrld_3:33333~group(grp_1)')
        } as unknown as FriendRosterById;

        expect(
            deriveOwnerCandidates(friendsById, 'usr_self').map(
                (row) => row.userId
            )
        ).toEqual(['usr_host_a', 'usr_host_b']);
    });

    it('skips the current user, friends and the friend itself', () => {
        const friendsById = {
            usr_friend_a: friend(
                'usr_friend_a',
                'wrld_1:12345~friends(usr_self)'
            ),
            usr_friend_b: friend(
                'usr_friend_b',
                'wrld_2:22222~friends(usr_friend_a)'
            ),
            usr_friend_c: friend(
                'usr_friend_c',
                'wrld_3:33333~friends(usr_known_friend)'
            ),
            usr_known_friend: friend('usr_known_friend')
        } as unknown as FriendRosterById;

        expect(deriveOwnerCandidates(friendsById, 'usr_self')).toEqual([]);
    });

    it('ignores friends without a location', () => {
        const friendsById = {
            usr_friend_a: friend('usr_friend_a')
        } as unknown as FriendRosterById;

        expect(deriveOwnerCandidates(friendsById, 'usr_self')).toEqual([]);
    });
});
