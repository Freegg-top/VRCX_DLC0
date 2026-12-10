import { describe, expect, it } from 'vitest';

import type { FriendRecord } from '@/domain/friends/types';
import type { FriendWorldRow } from '@/platform/tauri/bindings';
import { parseLocation } from '@/shared/utils/location';

import {
    buildFriendOptions,
    buildFriendWorldsRows,
    friendCurrentWorldId,
    normalizeFriendWorldsSort
} from './friendWorldsModel';

function worldRow(overrides: Partial<FriendWorldRow>): FriendWorldRow {
    return {
        worldId: 'wrld_alpha',
        worldName: 'Alpha',
        visitCount: 1,
        totalTimeMs: 60_000,
        firstSeenAt: '2026-11-01T00:00:00.000Z',
        lastSeenAt: '2026-11-02T00:00:00.000Z',
        ...overrides
    };
}

function friendRecord(overrides: Partial<FriendRecord> = {}): FriendRecord {
    return {
        id: 'usr_alice',
        displayName: 'Alice',
        tags: [],
        $presence: {
            kind: 'online',
            place: {
                location: parseLocation('wrld_alpha:1'),
                travelingTo: null
            },
            platform: 'pc',
            onlineSinceMs: null
        },
        $trustLevel: '',
        $friendNumber: 1,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: 'pc',
        ...overrides
    } as FriendRecord;
}

describe('buildFriendWorldsRows', () => {
    it('pins the current world first and sorts the rest by time', () => {
        const rows = buildFriendWorldsRows(
            [
                worldRow({ worldId: 'wrld_old', totalTimeMs: 1000 }),
                worldRow({ worldId: 'wrld_current', totalTimeMs: 500 }),
                worldRow({ worldId: 'wrld_big', totalTimeMs: 9999 })
            ],
            'wrld_current',
            'time'
        );
        expect(rows[0]?.worldId).toBe('wrld_current');
        expect(rows[0]?.isCurrent).toBe(true);
        expect(rows.map((row) => row.worldId).slice(1)).toEqual([
            'wrld_big',
            'wrld_old'
        ]);
    });

    it('sorts by visit count when sort is count', () => {
        const rows = buildFriendWorldsRows(
            [
                worldRow({
                    worldId: 'wrld_a',
                    visitCount: 1,
                    totalTimeMs: 5000
                }),
                worldRow({ worldId: 'wrld_b', visitCount: 3, totalTimeMs: 100 })
            ],
            '',
            'count'
        );
        expect(rows.map((row) => row.worldId)).toEqual(['wrld_b', 'wrld_a']);
        expect(rows.every((row) => row.isCurrent === false)).toBe(true);
    });

    it('falls back to worldId when worldName is empty', () => {
        const rows = buildFriendWorldsRows(
            [worldRow({ worldId: 'wrld_x', worldName: '' })],
            '',
            'time'
        );
        expect(rows[0]?.worldName).toBe('wrld_x');
    });

    it('does not flag empty world ids as current', () => {
        const rows = buildFriendWorldsRows(
            [worldRow({ worldId: '' })],
            '',
            'time'
        );
        expect(rows[0]?.isCurrent).toBe(false);
    });
});

describe('friendCurrentWorldId', () => {
    it('reads the world id from an online friend presence', () => {
        expect(friendCurrentWorldId(friendRecord())).toBe('wrld_alpha');
    });

    it('returns empty for offline friends and null input', () => {
        const offline = friendRecord({
            $presence: { kind: 'offline' } as FriendRecord['$presence']
        });
        expect(friendCurrentWorldId(offline)).toBe('');
        expect(friendCurrentWorldId(null)).toBe('');
    });

    it('returns empty when traveling', () => {
        const traveling = friendRecord({
            $presence: {
                kind: 'online',
                place: {
                    location: parseLocation('traveling'),
                    travelingTo: null
                },
                platform: 'pc',
                onlineSinceMs: null
            } as FriendRecord['$presence']
        });
        expect(friendCurrentWorldId(traveling)).toBe('');
    });
});

describe('buildFriendOptions', () => {
    it('builds sorted options by display name', () => {
        const options = buildFriendOptions({
            usr_bob: friendRecord({
                id: 'usr_bob',
                displayName: 'Bob'
            }),
            usr_alice: friendRecord({ id: 'usr_alice', displayName: 'Alice' })
        });
        expect(options.map((option) => option.label)).toEqual(['Alice', 'Bob']);
        expect(options.map((option) => option.userId)).toEqual([
            'usr_alice',
            'usr_bob'
        ]);
    });

    it('skips friends without id or display name', () => {
        const options = buildFriendOptions({
            usr_none: friendRecord({ id: '', displayName: '' })
        });
        expect(options).toHaveLength(0);
    });
});

describe('normalizeFriendWorldsSort', () => {
    it('accepts count and falls back to time', () => {
        expect(normalizeFriendWorldsSort('count')).toBe('count');
        expect(normalizeFriendWorldsSort('time')).toBe('time');
        expect(normalizeFriendWorldsSort('bogus')).toBe('time');
        expect(normalizeFriendWorldsSort(null)).toBe('time');
    });
});
