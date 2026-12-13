import { describe, expect, it } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import { parseLocation } from '@/shared/utils/location';

import type { FriendWorldRow } from '../../bindings';
import {
    buildMobileFriendWorldsOptions,
    buildMobileFriendWorldsRows,
    mobileFriendCurrentWorldId,
    mobileFriendWorldsSummaryIds,
    normalizeMobileFriendWorldsSort
} from './friendWorldsModel';

function row(overrides: Partial<FriendWorldRow>): FriendWorldRow {
    return {
        worldId: 'wrld_a',
        worldName: 'World A',
        visitCount: 1,
        totalTimeMs: 1000,
        firstSeenAt: '2026-12-01T00:00:00.000Z',
        lastSeenAt: '2026-12-10T00:00:00.000Z',
        ...overrides
    };
}

function onlineFriend(worldTag: string): FriendRecord {
    return {
        id: 'usr_friend',
        displayName: 'Friend',
        $presence: {
            kind: 'online',
            place: {
                location: parseLocation(worldTag),
                travelingTo: null
            },
            platform: '',
            onlineSinceMs: null
        }
    } as unknown as FriendRecord;
}

describe('buildMobileFriendWorldsRows', () => {
    it('当前所在世界置顶，其余按时长降序', () => {
        const rows = buildMobileFriendWorldsRows(
            [
                row({ worldId: 'wrld_a', totalTimeMs: 5000 }),
                row({ worldId: 'wrld_b', totalTimeMs: 9000 }),
                row({ worldId: 'wrld_current', totalTimeMs: 10 })
            ],
            'wrld_current',
            'time'
        );
        expect(rows.map((item) => item.worldId)).toEqual([
            'wrld_current',
            'wrld_b',
            'wrld_a'
        ]);
        expect(rows[0].isCurrent).toBe(true);
        expect(rows[1].isCurrent).toBe(false);
    });

    it('按次数排序时次数优先、时长次之', () => {
        const rows = buildMobileFriendWorldsRows(
            [
                row({ worldId: 'wrld_a', visitCount: 2, totalTimeMs: 9000 }),
                row({ worldId: 'wrld_b', visitCount: 5, totalTimeMs: 1000 }),
                row({ worldId: 'wrld_c', visitCount: 2, totalTimeMs: 8000 })
            ],
            '',
            'count'
        );
        expect(rows.map((item) => item.worldId)).toEqual([
            'wrld_b',
            'wrld_a',
            'wrld_c'
        ]);
    });

    it('世界名缺失时回退 worldId，空 worldId 不算当前世界', () => {
        const rows = buildMobileFriendWorldsRows(
            [row({ worldId: '', worldName: '' })],
            '',
            'time'
        );
        expect(rows[0].worldName).toBe('');
        expect(rows[0].isCurrent).toBe(false);
    });

    it('世界名回退到 worldId', () => {
        const rows = buildMobileFriendWorldsRows(
            [row({ worldId: 'wrld_x', worldName: '' })],
            '',
            'time'
        );
        expect(rows[0].worldName).toBe('wrld_x');
    });
});

describe('mobileFriendCurrentWorldId', () => {
    it('真实实例给出 worldId', () => {
        expect(
            mobileFriendCurrentWorldId(
                onlineFriend('wrld_live:12345~region(us)')
            )
        ).toBe('wrld_live');
    });

    it('传送中 / 私人世界 / 离线一律为空', () => {
        expect(mobileFriendCurrentWorldId(onlineFriend('traveling'))).toBe('');
        expect(mobileFriendCurrentWorldId(onlineFriend('private'))).toBe('');
        expect(
            mobileFriendCurrentWorldId({
                id: 'usr_friend',
                displayName: 'Friend',
                $presence: { kind: 'offline' }
            } as unknown as FriendRecord)
        ).toBe('');
        expect(mobileFriendCurrentWorldId(null)).toBe('');
    });
});

describe('buildMobileFriendWorldsOptions', () => {
    it('按展示名排序，丢掉没有 id / 没有名字的行', () => {
        const friendsById: FriendRosterById = {
            usr_b: { id: 'usr_b', displayName: 'Beta', iconUrl: 'b.png' },
            usr_a: { id: 'usr_a', displayName: 'Alpha' },
            usr_c: { id: 'usr_c', displayName: '' },
            usr_d: { id: '', displayName: 'No id' }
        } as unknown as FriendRosterById;
        expect(buildMobileFriendWorldsOptions(friendsById)).toEqual([
            { userId: 'usr_a', label: 'Alpha', iconUrl: '' },
            { userId: 'usr_b', label: 'Beta', iconUrl: 'b.png' }
        ]);
    });
});

describe('normalizeMobileFriendWorldsSort', () => {
    it('只有 count 才是按次数，其余一律按时长', () => {
        expect(normalizeMobileFriendWorldsSort('count')).toBe('count');
        expect(normalizeMobileFriendWorldsSort('time')).toBe('time');
        expect(normalizeMobileFriendWorldsSort('nope')).toBe('time');
        expect(normalizeMobileFriendWorldsSort(undefined)).toBe('time');
    });
});

describe('mobileFriendWorldsSummaryIds', () => {
    it('只取渲染窗口内的 worldId 并去重', () => {
        const rows = buildMobileFriendWorldsRows(
            [
                row({ worldId: 'wrld_a' }),
                row({ worldId: 'wrld_a' }),
                row({ worldId: 'wrld_b' }),
                row({ worldId: 'wrld_c' })
            ],
            '',
            'time'
        );
        // 同分按 worldId 排序：窗口取前 3 行 = wrld_a / wrld_a / wrld_b。
        expect(mobileFriendWorldsSummaryIds(rows, 3)).toEqual([
            'wrld_a',
            'wrld_b'
        ]);
        expect(mobileFriendWorldsSummaryIds(rows, 0)).toEqual([]);
    });
});
