import { describe, expect, it } from 'vitest';

import type { WatchedUser } from '../../bindings';
import {
    addedAtTimestamp,
    canReadWatchedMutualSnapshot,
    extractWatchedUserId,
    filterWatchedRows,
    mergeWatchedOwnerSlices,
    normalizeWatchedMutualSnapshot,
    normalizeWatchedUser,
    resolveWatchedAddOwner,
    resolveWatchedRowActingUserId,
    resolveWatchedRowOwner,
    sortWatchedRows,
    toWatchedRows,
    watchedActionFailureKey,
    watchedActionMode
} from './watchedModel';

function watchedUser(
    userId: string,
    displayName: string,
    addedAt: string
): WatchedUser {
    return { userId, displayName, addedAt };
}

describe('watchedModel rows', () => {
    it('drops rows without a user id and trims the text fields', () => {
        expect(normalizeWatchedUser(null)).toBeNull();
        expect(normalizeWatchedUser({ displayName: 'x' })).toBeNull();
        expect(
            normalizeWatchedUser({
                userId: ' usr_a ',
                displayName: ' Alice ',
                addedAt: ' 2026-01-01T00:00:00Z '
            })
        ).toEqual({
            userId: 'usr_a',
            displayName: 'Alice',
            addedAt: '2026-01-01T00:00:00Z'
        });
    });

    it('keeps the first row per user id and attaches the owner', () => {
        const rows = toWatchedRows(
            [
                watchedUser('usr_a', 'Alice', '2026-01-01T00:00:00Z'),
                watchedUser('usr_a', 'Alice again', '2026-02-01T00:00:00Z'),
                watchedUser('usr_b', 'Bob', '2026-01-02T00:00:00Z')
            ],
            ['usr_owner']
        );

        expect(rows).toHaveLength(2);
        expect(rows[0]).toEqual({
            userId: 'usr_a',
            displayName: 'Alice',
            addedAt: '2026-01-01T00:00:00Z',
            ownerUserIds: ['usr_owner']
        });
    });

    it('merges per-account slices like the backend: earliest added wins, all owners kept', () => {
        const rows = mergeWatchedOwnerSlices([
            {
                ownerUserId: 'usr_self',
                rows: [
                    watchedUser(
                        'usr_a',
                        'Alice (self)',
                        '2026-02-01T00:00:00Z'
                    ),
                    watchedUser('usr_only_self', 'Solo', '2026-03-01T00:00:00Z')
                ]
            },
            {
                ownerUserId: 'usr_other',
                rows: [
                    watchedUser(
                        'usr_a',
                        'Alice (other)',
                        '2026-01-01T00:00:00Z'
                    ),
                    watchedUser(
                        'usr_only_other',
                        'Other',
                        '2026-01-05T00:00:00Z'
                    )
                ]
            }
        ]);

        const byId = new Map(rows.map((row) => [row.userId, row]));
        // 同一玩家只出一行；展示名 / 时间取最早加入的那条；归属账号记全。
        expect(byId.get('usr_a')).toEqual({
            userId: 'usr_a',
            displayName: 'Alice (other)',
            addedAt: '2026-01-01T00:00:00Z',
            ownerUserIds: ['usr_self', 'usr_other']
        });
        expect(byId.get('usr_only_self')?.ownerUserIds).toEqual(['usr_self']);
        expect(byId.get('usr_only_other')?.ownerUserIds).toEqual(['usr_other']);
    });

    it('keeps the first owner name when both accounts added at the same time', () => {
        const rows = mergeWatchedOwnerSlices([
            {
                ownerUserId: 'usr_self',
                rows: [watchedUser('usr_a', 'First', '2026-01-01T00:00:00Z')]
            },
            {
                ownerUserId: 'usr_other',
                rows: [watchedUser('usr_a', 'Second', '2026-01-01T00:00:00Z')]
            }
        ]);

        expect(rows[0]?.displayName).toBe('First');
        expect(rows[0]?.ownerUserIds).toEqual(['usr_self', 'usr_other']);
    });

    it('sorts newest first and treats unparseable dates as the oldest', () => {
        const rows = sortWatchedRows([
            {
                userId: 'usr_old',
                displayName: '',
                addedAt: '2026-01-01T00:00:00Z',
                ownerUserIds: []
            },
            {
                userId: 'usr_bad',
                displayName: '',
                addedAt: 'not-a-date',
                ownerUserIds: []
            },
            {
                userId: 'usr_new',
                displayName: '',
                addedAt: '2026-05-01T00:00:00Z',
                ownerUserIds: []
            }
        ]);

        expect(rows.map((row) => row.userId)).toEqual([
            'usr_new',
            'usr_old',
            'usr_bad'
        ]);
        expect(addedAtTimestamp('not-a-date')).toBe(0);
    });

    it('filters by display name (live name resolver) or user id', () => {
        const rows = [
            {
                userId: 'usr_a',
                displayName: 'Alice',
                addedAt: '',
                ownerUserIds: []
            },
            {
                userId: 'usr_b',
                displayName: 'Bob',
                addedAt: '',
                ownerUserIds: []
            }
        ];

        expect(filterWatchedRows(rows, '')).toHaveLength(2);
        expect(filterWatchedRows(rows, 'ALI')).toHaveLength(1);
        expect(filterWatchedRows(rows, 'usr_b')).toHaveLength(1);
        // 实时档案里改过名：按解析出的名字命中。
        expect(
            filterWatchedRows(rows, 'renamed', (row) =>
                row.userId === 'usr_a' ? 'Renamed Alice' : row.displayName
            )
        ).toHaveLength(1);
    });
});

describe('watchedModel input parsing', () => {
    it('extracts usr ids from ids, links and share text', () => {
        expect(
            extractWatchedUserId('usr_0f8d1a2b-3c4d-5e6f-7a8b-9c0d1e2f3a4b')
        ).toBe('usr_0f8d1a2b-3c4d-5e6f-7a8b-9c0d1e2f3a4b');
        expect(
            extractWatchedUserId(
                'https://vrchat.com/home/user/usr_0f8d1a2b-3c4d-5e6f-7a8b-9c0d1e2f3a4b'
            )
        ).toBe('usr_0f8d1a2b-3c4d-5e6f-7a8b-9c0d1e2f3a4b');
        expect(extractWatchedUserId('  usr_short  ')).toBe('usr_short');
        expect(extractWatchedUserId('Alice')).toBe('');
        expect(extractWatchedUserId('')).toBe('');
    });
});

describe('watchedModel action identity', () => {
    const single = {
        mode: 'single' as const,
        focusedUserId: null,
        activeUserId: 'usr_self'
    };

    it('collapses scopes that only contain the session account to the single-account path', () => {
        expect(
            watchedActionMode({ mode: 'aggregate', ownerUserIds: null })
        ).toBe('single');
        expect(watchedActionMode({ mode: 'focused', ownerUserIds: null })).toBe(
            'single'
        );
        expect(
            watchedActionMode({
                mode: 'aggregate',
                ownerUserIds: ['usr_self', 'usr_other']
            })
        ).toBe('aggregate');
    });

    it('writes to the session account in single mode and to the focused account when focused', () => {
        expect(resolveWatchedAddOwner(single)).toEqual({
            ok: true,
            ownerUserId: null
        });
        expect(
            resolveWatchedAddOwner({
                mode: 'focused',
                focusedUserId: 'usr_other',
                activeUserId: 'usr_self'
            })
        ).toEqual({ ok: true, ownerUserId: 'usr_other' });
        // 聚焦的就是活跃账号：走主会话原路径。
        expect(
            resolveWatchedAddOwner({
                mode: 'focused',
                focusedUserId: 'usr_self',
                activeUserId: 'usr_self'
            })
        ).toEqual({ ok: true, ownerUserId: null });
    });

    it('refuses to add in the merged view instead of falling back to the session account', () => {
        expect(
            resolveWatchedAddOwner({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self'
            })
        ).toEqual({ ok: false, reason: 'missing-owner' });
    });

    it('runs row actions with the row owner in the merged view', () => {
        expect(
            resolveWatchedRowOwner({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserIds: ['usr_other']
            })
        ).toEqual({ ok: true, ownerUserId: 'usr_other' });
        // 行属于活跃账号自己：不传 owner（主会话）。
        expect(
            resolveWatchedRowOwner({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserIds: ['usr_self']
            })
        ).toEqual({ ok: true, ownerUserId: null });
    });

    it('refuses rows without an owner or watched by several accounts', () => {
        expect(
            resolveWatchedRowOwner({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserIds: []
            })
        ).toEqual({ ok: false, reason: 'missing-owner' });
        expect(
            resolveWatchedRowOwner({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserIds: ['usr_self', 'usr_other']
            })
        ).toEqual({ ok: false, reason: 'ambiguous-owner' });
    });

    it('picks the row owner as the acting identity for profile reads', () => {
        // 多个 owner 时取显示顺序里的第一个；它就是活跃账号时走主会话（null）。
        expect(
            resolveWatchedRowActingUserId({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserIds: ['usr_self', 'usr_other']
            })
        ).toBeNull();
        expect(
            resolveWatchedRowActingUserId({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserIds: ['usr_other']
            })
        ).toBe('usr_other');
        expect(
            resolveWatchedRowActingUserId({
                mode: 'focused',
                focusedUserId: 'usr_other',
                activeUserId: 'usr_self',
                rowOwnerUserIds: []
            })
        ).toBe('usr_other');
        expect(
            resolveWatchedRowActingUserId({
                ...single,
                rowOwnerUserIds: []
            })
        ).toBeNull();
    });

    it('only allows the mutual snapshot when it belongs to the account in view', () => {
        expect(canReadWatchedMutualSnapshot(single)).toBe(true);
        expect(
            canReadWatchedMutualSnapshot({
                mode: 'focused',
                focusedUserId: 'usr_self',
                activeUserId: 'usr_self'
            })
        ).toBe(true);
        expect(
            canReadWatchedMutualSnapshot({
                mode: 'focused',
                focusedUserId: 'usr_other',
                activeUserId: 'usr_self'
            })
        ).toBe(false);
        expect(
            canReadWatchedMutualSnapshot({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self'
            })
        ).toBe(false);
    });

    it('maps failure reasons to localized keys', () => {
        expect(watchedActionFailureKey('host-unavailable')).toBe(
            'watched.action_failed.host_unavailable'
        );
        expect(watchedActionFailureKey('invalid-id')).toBe(
            'watched.add.invalid'
        );
        expect(watchedActionFailureKey('missing-owner')).toBe(
            'watched.action_failed.owner_missing'
        );
        expect(watchedActionFailureKey('ambiguous-owner')).toBe(
            'watched.action_failed.owner_ambiguous'
        );
        expect(watchedActionFailureKey('failed')).toBe(
            'watched.action_failed.generic'
        );
    });
});

describe('watchedModel mutual snapshot', () => {
    it('normalizes id lists and tolerates a missing payload', () => {
        expect(
            normalizeWatchedMutualSnapshot('usr_target', {
                userId: 'usr_target',
                mutualFriendIds: ['usr_f1', 'usr_f1', ' usr_f2 ', ''],
                watchedMutualUserIds: null,
                lastRefreshedAt: ' 2026-05-01T00:00:00Z '
            })
        ).toEqual({
            userId: 'usr_target',
            mutualFriendIds: ['usr_f1', 'usr_f2'],
            watchedMutualUserIds: [],
            lastRefreshedAt: '2026-05-01T00:00:00Z'
        });
        expect(normalizeWatchedMutualSnapshot('usr_target', null)).toEqual({
            userId: 'usr_target',
            mutualFriendIds: [],
            watchedMutualUserIds: [],
            lastRefreshedAt: ''
        });
    });
});
