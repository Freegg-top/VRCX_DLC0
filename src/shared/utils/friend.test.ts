import { describe, expect, it } from 'vitest';

import {
    activePresence,
    offlinePresence,
    onlinePresence,
    pendingPresence,
    travelingPresence
} from '@/test/presenceFixtures';

import { getFriendsSortFunction } from './friend';

function sortedIds(
    rows: Record<string, unknown>[],
    methods: Parameters<typeof getFriendsSortFunction>[0],
    context?: Parameters<typeof getFriendsSortFunction>[1]
) {
    return [...rows]
        .sort(getFriendsSortFunction(methods, context))
        .map((row) => row.id);
}

describe('Sort by Time in Instance', () => {
    it('orders by the stay clock, newest first', () => {
        const rows = [
            { id: 'usr_long', $presence: onlinePresence('wrld_a:1') },
            { id: 'usr_short', $presence: onlinePresence('wrld_a:1') }
        ];

        expect(
            sortedIds(rows, ['Sort by Time in Instance'], {
                staySinceMs: (id) => (id === 'usr_long' ? 1_000 : 5_000)
            })
        ).toEqual(['usr_short', 'usr_long']);
    });

    it('compares rows that are not online, like the legacy $location_at', () => {
        const rows = [
            {
                id: 'usr_offline_old',
                $presence: offlinePresence,
                $location_at: 1_000
            },
            {
                id: 'usr_active_new',
                $presence: activePresence(),
                $location_at: 9_000
            },
            {
                id: 'usr_online_middle',
                $presence: onlinePresence('wrld_a:1'),
                $location_at: 5_000
            }
        ];

        expect(sortedIds(rows, ['Sort by Time in Instance'])).toEqual([
            'usr_active_new',
            'usr_online_middle',
            'usr_offline_old'
        ]);
    });

    it('keeps possibly-offline friends at the bottom even with the newest timestamp', () => {
        const rows = [
            { id: 'usr_pending', $presence: pendingPresence('wrld_a:1') },
            { id: 'usr_offline', $presence: offlinePresence },
            { id: 'usr_online', $presence: onlinePresence('wrld_a:1') }
        ];

        expect(
            sortedIds(rows, ['Sort by Time in Instance'], {
                staySinceMs: (id) =>
                    id === 'usr_pending'
                        ? 9_000
                        : id === 'usr_offline'
                          ? 8_000
                          : 1_000
            })
        ).toEqual(['usr_offline', 'usr_online', 'usr_pending']);
    });

    it('does not sink traveling friends on its own', () => {
        const rows = [
            {
                id: 'usr_traveling_old',
                $presence: travelingPresence('wrld_a:1')
            },
            { id: 'usr_present_new', $presence: onlinePresence('wrld_a:1') }
        ];

        expect(
            sortedIds(rows, ['Sort by Time in Instance'], {
                staySinceMs: (id) =>
                    id === 'usr_traveling_old' ? 1_000 : 5_000
            })
        ).toEqual(['usr_present_new', 'usr_traveling_old']);
        expect(
            sortedIds(rows, ['Sort by Time in Instance'], {
                staySinceMs: (id) =>
                    id === 'usr_traveling_old' ? 9_000 : 5_000
            })
        ).toEqual(['usr_traveling_old', 'usr_present_new']);
    });

    it('falls back to the online start when no stay clock is known', () => {
        const rows = [
            {
                id: 'usr_private_old',
                $presence: onlinePresence('private', 'standalonewindows', 1_000)
            },
            {
                id: 'usr_private_new',
                $presence: onlinePresence('private', 'standalonewindows', 7_000)
            }
        ];

        expect(sortedIds(rows, ['Sort by Time in Instance'])).toEqual([
            'usr_private_new',
            'usr_private_old'
        ]);
    });

    it('treats rows without any location timestamp as tied', () => {
        const rows = [
            { id: 'usr_b', $presence: offlinePresence },
            { id: 'usr_a', $presence: offlinePresence }
        ];

        expect(sortedIds(rows, ['Sort by Time in Instance'])).toEqual([
            'usr_b',
            'usr_a'
        ]);
    });
});

describe('Sort Alphabetically', () => {
    it('sorts by display name, not by a location row name', () => {
        const rows = [
            { id: 'usr_1', displayName: 'Zulu', name: 'Aaa World' },
            { id: 'usr_2', displayName: 'Alpha', name: 'Zzz World' }
        ];

        expect(sortedIds(rows, ['Sort Alphabetically'])).toEqual([
            'usr_2',
            'usr_1'
        ]);
    });
});
