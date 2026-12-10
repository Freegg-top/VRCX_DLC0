import { beforeEach, describe, expect, it } from 'vitest';

import { onlinePresence } from '@/test/presenceFixtures';

import { useSecondaryFriendRosterStore } from './secondaryFriendRosterStore';

function row(userId: string) {
    return useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
        ?.rowsById[userId];
}

describe('secondaryFriendRosterStore', () => {
    beforeEach(() => {
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
    });

    it('hydrates roster rows with no presence data and skips the active account', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters(
            [
                {
                    ownerUserId: 'usr_other',
                    friends: [
                        {
                            userId: 'usr_a',
                            displayName: 'A',
                            avatarUrl: 'https://img.test/a.png'
                        }
                    ]
                },
                {
                    ownerUserId: 'usr_self',
                    friends: [{ userId: 'usr_b', displayName: 'B' }]
                }
            ],
            { excludeOwnerUserId: 'usr_self' }
        );

        expect(
            Object.keys(useSecondaryFriendRosterStore.getState().rostersByOwner)
        ).toEqual(['usr_other']);
        // 落库行没有在场字段 → presence 为 null（合流时按离线归桶，但仍显示记录）。
        expect(row('usr_a')).toEqual({
            userId: 'usr_a',
            displayName: 'A',
            avatarUrl: 'https://img.test/a.png',
            presence: null
        });
    });

    it('reads the presence columns once the backend ships them', () => {
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        avatarUrl: null,
                        state: 'online',
                        location: 'wrld_1:123',
                        lastSeenAt: '2026-05-15T00:00:00Z'
                    },
                    {
                        userId: 'usr_b',
                        displayName: 'B',
                        avatarUrl: null,
                        state: 'offline',
                        location: null,
                        lastSeenAt: null
                    }
                ]
            }
        ]);

        expect(row('usr_a')?.presence).toEqual({
            kind: 'online',
            location: 'wrld_1:123',
            updatedAt: '2026-05-15T00:00:00Z'
        });
        expect(row('usr_b')?.presence).toEqual({
            kind: 'offline',
            location: null,
            updatedAt: null
        });
    });

    it('applies realtime patches and keeps the hydrated display name', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_a', displayName: 'Hydrated' }]
            }
        ]);

        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a' },
                    presence: { rev: 3, view: onlinePresence('wrld_2:456') }
                }
            ],
            7
        );

        expect(row('usr_a')?.displayName).toBe('Hydrated');
        expect(row('usr_a')?.presence).toMatchObject({
            kind: 'online',
            location: 'wrld_2:456'
        });
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.lastGeneration
        ).toBe(7);
    });

    it('creates a minimal row for a friend that only the realtime patch knows', () => {
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_new',
                    record: {},
                    presence: { rev: 1, view: { kind: 'offline' } }
                }
            ],
            1
        );

        // 补丁里没有 displayName：先建最小行（回落 id），等水合补齐。
        expect(row('usr_new')).toMatchObject({
            userId: 'usr_new',
            displayName: 'usr_new',
            presence: { kind: 'offline' }
        });
    });

    it('drops a batch whose generation went backwards for that owner only', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'New' },
                    presence: { rev: 2, view: onlinePresence() }
                }
            ],
            9
        );
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'Stale' },
                    presence: { rev: 1, view: { kind: 'offline' } }
                }
            ],
            4
        );

        expect(row('usr_a')?.displayName).toBe('New');
        expect(row('usr_a')?.presence?.kind).toBe('online');

        // 另一条通道的 generation 与主通道不同源：各记各的，不受上面影响。
        store.applyPatches(
            'usr_third',
            [
                {
                    userId: 'usr_b',
                    record: { id: 'usr_b', displayName: 'Third' }
                }
            ],
            2
        );
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_third
                ?.rowsById.usr_b.displayName
        ).toBe('Third');
    });

    it('does not let a re-hydration wipe the fresher realtime presence', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'A' },
                    presence: { rev: 1, view: onlinePresence() }
                }
            ],
            1
        );

        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_a', displayName: 'A (db)' }]
            }
        ]);

        expect(row('usr_a')?.displayName).toBe('A (db)');
        expect(row('usr_a')?.presence?.kind).toBe('online');
    });

    it('removes friends and prunes owners that left the registry', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_a', displayName: 'A' },
                    { userId: 'usr_b', displayName: 'B' }
                ]
            },
            {
                ownerUserId: 'usr_removed',
                friends: [{ userId: 'usr_c', displayName: 'C' }]
            }
        ]);

        store.removeFriends('usr_other', ['usr_a']);
        expect(
            Object.keys(
                useSecondaryFriendRosterStore.getState().rostersByOwner
                    .usr_other?.rowsById ?? {}
            )
        ).toEqual(['usr_b']);

        store.pruneOwners(['usr_other']);
        expect(
            Object.keys(useSecondaryFriendRosterStore.getState().rostersByOwner)
        ).toEqual(['usr_other']);
    });

    it('clears a single owner slice', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_a', displayName: 'A' }]
            }
        ]);

        store.clearOwner('usr_other');
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
        ).toBeUndefined();
    });
});
