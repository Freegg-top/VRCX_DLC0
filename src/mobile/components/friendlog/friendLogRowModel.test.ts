// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import type { FriendLogHistoryRowOutput } from '../../bindings';
import {
    buildMobileFriendLogQuery,
    collectUnresolvedFriendLogUserIds,
    countMobileFriendLogFilters,
    filterMobileFriendLogRowsByName,
    getMobileFriendLogRowKey,
    isMobileFriendLogSearchMode,
    mobileFriendLogCursorOf,
    normalizeMobileFriendLogRow,
    normalizeMobileFriendLogRows,
    resolveFriendLogDisplayNameCandidate,
    resolveMobileFriendLogDisplayName,
    sortMobileFriendLogRows,
    toMobileFriendLogDeleteEntry
} from './friendLogRowModel';

function rawRow(
    overrides: Partial<FriendLogHistoryRowOutput> = {}
): FriendLogHistoryRowOutput {
    return {
        ownerUserId: 'usr_self',
        rowId: 12,
        sourceRowId: 12,
        createdAt: '2026-12-13T05:00:00.000Z',
        type: 'Friend',
        userId: 'usr_alice',
        displayName: 'Alice',
        previousDisplayName: '',
        trustLevel: '',
        previousTrustLevel: '',
        friendNumber: 3,
        ...overrides
    };
}

describe('friendLogRowModel', () => {
    it('normalizes backend rows and drops rows without a user id', () => {
        const rows = normalizeMobileFriendLogRows([
            rawRow({ sourceRowId: 7, rowId: 4294967303 }),
            rawRow({ userId: '   ' })
        ]);

        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            rowId: 4294967303,
            sourceRowId: 7,
            ownerUserId: 'usr_self',
            userId: 'usr_alice'
        });
        expect(normalizeMobileFriendLogRow(null)).toBeNull();
    });

    it('keys rows by owner and real row id so aggregated rows cannot collide', () => {
        const left = normalizeMobileFriendLogRow(
            rawRow({ ownerUserId: 'usr_a', sourceRowId: 5, rowId: 9 })
        );
        const right = normalizeMobileFriendLogRow(
            rawRow({ ownerUserId: 'usr_b', sourceRowId: 5, rowId: 9 })
        );
        expect(left && right).toBeTruthy();
        if (!left || !right) {
            return;
        }
        expect(getMobileFriendLogRowKey(left)).toBe('usr_a:row:5');
        expect(getMobileFriendLogRowKey(right)).toBe('usr_b:row:5');

        // 没有真实 row id 时退回复合键。
        const composite = normalizeMobileFriendLogRow(
            rawRow({ sourceRowId: 0 })
        );
        expect(composite).not.toBeNull();
        if (composite) {
            expect(getMobileFriendLogRowKey(composite)).toBe(
                'usr_self:composite:2026-12-13T05:00:00.000Z:Friend:usr_alice'
            );
        }
    });

    it('pages with the global row id but deletes with the real row id', () => {
        const row = normalizeMobileFriendLogRow(
            rawRow({ rowId: 4294967303, sourceRowId: 7 })
        );
        expect(row).not.toBeNull();
        if (!row) {
            return;
        }
        expect(mobileFriendLogCursorOf(row)).toEqual({
            createdAt: '2026-12-13T05:00:00.000Z',
            rowId: 4294967303
        });
        expect(toMobileFriendLogDeleteEntry(row)).toMatchObject({
            rowId: 7,
            createdAt: '2026-12-13T05:00:00.000Z',
            type: 'Friend',
            userId: 'usr_alice'
        });

        const composite = normalizeMobileFriendLogRow(
            rawRow({ sourceRowId: 0 })
        );
        expect(composite && toMobileFriendLogDeleteEntry(composite).rowId).toBe(
            0
        );
    });

    it('treats user-id-like and placeholder display names as missing', () => {
        expect(
            resolveFriendLogDisplayNameCandidate('usr_alice', 'usr_alice')
        ).toBe('');
        expect(
            resolveFriendLogDisplayNameCandidate(
                'usr_00000000-0000-0000-0000-000000000000',
                'usr_alice'
            )
        ).toBe('');
        expect(
            resolveFriendLogDisplayNameCandidate('Unknown', 'usr_alice')
        ).toBe('');
        expect(resolveFriendLogDisplayNameCandidate('  ', 'usr_alice')).toBe(
            ''
        );
        expect(
            resolveFriendLogDisplayNameCandidate(' Alice ', 'usr_alice')
        ).toBe('Alice');
    });

    it('resolves display names from the row first, then the name table', () => {
        const own = normalizeMobileFriendLogRow(rawRow());
        const dirty = normalizeMobileFriendLogRow(
            rawRow({ displayName: 'usr_alice' })
        );
        expect(own && resolveMobileFriendLogDisplayName(own, {})).toBe('Alice');
        expect(
            dirty &&
                resolveMobileFriendLogDisplayName(dirty, {
                    usr_alice: 'Alice (resolved)'
                })
        ).toBe('Alice (resolved)');
        expect(dirty && resolveMobileFriendLogDisplayName(dirty, {})).toBe('');
    });

    it('collects only unresolved user ids once', () => {
        const rows = normalizeMobileFriendLogRows([
            rawRow({ userId: 'usr_alice', displayName: 'Alice' }),
            rawRow({ userId: 'usr_bob', displayName: 'usr_bob' }),
            rawRow({ userId: 'usr_bob', displayName: '' }),
            rawRow({ userId: 'usr_carol', displayName: '' })
        ]);

        expect(collectUnresolvedFriendLogUserIds(rows, {})).toEqual([
            'usr_bob',
            'usr_carol'
        ]);
        expect(
            collectUnresolvedFriendLogUserIds(rows, { usr_carol: 'Carol' })
        ).toEqual(['usr_bob']);
    });

    it('filters by the resolved name and sorts newest first', () => {
        const rows = normalizeMobileFriendLogRows([
            rawRow({
                userId: 'usr_bob',
                displayName: '',
                createdAt: '2026-12-13T04:00:00.000Z',
                rowId: 2
            }),
            rawRow({
                userId: 'usr_alice',
                displayName: 'Alice',
                createdAt: '2026-12-13T06:00:00.000Z',
                rowId: 3
            })
        ]);

        expect(
            filterMobileFriendLogRowsByName(rows, 'ali', {}).map(
                (row) => row.userId
            )
        ).toEqual(['usr_alice']);
        expect(
            filterMobileFriendLogRowsByName(rows, 'bob', {
                usr_bob: 'Bob'
            }).map((row) => row.userId)
        ).toEqual(['usr_bob']);
        expect(sortMobileFriendLogRows(rows).map((row) => row.userId)).toEqual([
            'usr_alice',
            'usr_bob'
        ]);
    });

    it('builds the backend query from the filters', () => {
        const query = buildMobileFriendLogQuery({
            userId: ' usr_self ',
            targetUserId: 'usr_alice',
            selectedTypes: ['Friend', 'Friend', ' Unfriend '],
            dateFrom: '2026-12-01',
            dateTo: '2026-12-13',
            cursor: { createdAt: '2026-12-13T05:00:00.000Z', rowId: 4 },
            limit: 80
        });

        expect(query.userId).toBe('usr_self');
        expect(query.targetUserId).toBe('usr_alice');
        expect(query.types).toEqual(['Friend', 'Unfriend']);
        expect(query.excludedTypes).toEqual([]);
        expect(query.dateFrom).toBe(
            new Date('2026-12-01T00:00:00').toISOString()
        );
        expect(query.dateTo).toBe(
            new Date('2026-12-13T23:59:59.999').toISOString()
        );
        expect(query.cursor).toEqual({
            createdAt: '2026-12-13T05:00:00.000Z',
            rowId: 4
        });
        expect(query.limit).toBe(80);
    });

    it('knows when the page is in search mode and counts active filters', () => {
        expect(
            isMobileFriendLogSearchMode({
                searchQuery: '',
                dateFrom: '',
                dateTo: ''
            })
        ).toBe(false);
        expect(
            isMobileFriendLogSearchMode({
                searchQuery: ' ',
                dateFrom: '2026-12-01',
                dateTo: ''
            })
        ).toBe(true);

        expect(
            countMobileFriendLogFilters({
                selectedTypes: [],
                targetUserId: '',
                searchQuery: '',
                dateFrom: '',
                dateTo: ''
            })
        ).toBe(0);
        expect(
            countMobileFriendLogFilters({
                selectedTypes: ['Friend'],
                targetUserId: 'usr_alice',
                searchQuery: 'ali',
                dateFrom: '',
                dateTo: ''
            })
        ).toBe(3);
    });
});
