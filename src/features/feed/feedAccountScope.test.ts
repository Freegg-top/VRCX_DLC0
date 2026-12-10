import { describe, expect, it } from 'vitest';

import type { FeedRow } from '@/components/feed/feedTypes';
import type { AccountRecord } from '@/shared/accounts/identity';

import {
    accountHasFeedData,
    compareFeedRowsByRecency,
    fillSingleScopeRowOwners,
    mergeFeedRowsByRecency,
    resolveFeedAccountScope,
    resolveFeedRowOwnerId
} from './feedAccountScope';

function row(overrides: Partial<FeedRow> = {}): FeedRow {
    return {
        rowId: 1,
        created_at: '2026-02-03T04:05:06Z',
        userId: 'usr_friend',
        displayName: 'Friend',
        type: 'Online',
        ...overrides
    };
}

function account(overrides: Partial<AccountRecord> = {}): AccountRecord {
    return {
        userId: 'usr_a',
        displayName: 'Account A',
        username: 'a',
        avatarUrl: null,
        session: 'offline',
        friendCount: 1,
        feedCount: 10,
        unreadNotificationCount: 0,
        ...overrides
    };
}

describe('resolveFeedRowOwnerId', () => {
    it('uses the row owner when present', () => {
        expect(
            resolveFeedRowOwnerId(row({ ownerUserId: 'usr_other' }), 'usr_me')
        ).toBe('usr_other');
    });

    it('treats single-account rows without an owner as the current account', () => {
        expect(resolveFeedRowOwnerId(row(), 'usr_me')).toBe('usr_me');
        expect(
            resolveFeedRowOwnerId(row({ ownerUserId: '  ' }), 'usr_me')
        ).toBe('usr_me');
    });
});

describe('accountHasFeedData', () => {
    it('treats unknown counts as having data', () => {
        expect(accountHasFeedData(account({ feedCount: null }))).toBe(true);
        expect(accountHasFeedData(account({ feedCount: 0 }))).toBe(false);
        expect(accountHasFeedData(account({ feedCount: 3 }))).toBe(true);
    });
});

describe('resolveFeedAccountScope', () => {
    const accounts = [
        account({ userId: 'usr_self', session: 'active' }),
        account({ userId: 'usr_other' })
    ];

    it('keeps the single-account query with fewer than two accounts', () => {
        expect(
            resolveFeedAccountScope({
                accounts: [accounts[0]],
                focusedUserId: null,
                currentUserId: 'usr_self'
            })
        ).toEqual({ kind: 'single' });
    });

    it('merges every account that has data in the merged view', () => {
        expect(
            resolveFeedAccountScope({
                accounts,
                focusedUserId: null,
                currentUserId: 'usr_self'
            })
        ).toEqual({ kind: 'multi', ownerUserIds: ['usr_self', 'usr_other'] });
    });

    it('skips accounts without feed data but always keeps the active account', () => {
        expect(
            resolveFeedAccountScope({
                accounts: [
                    accounts[0],
                    account({ userId: 'usr_empty', feedCount: 0 })
                ],
                focusedUserId: null,
                currentUserId: 'usr_self'
            })
        ).toEqual({ kind: 'multi', ownerUserIds: ['usr_self'] });
    });

    it('always keeps the active account so realtime rows stay scoped', () => {
        expect(
            resolveFeedAccountScope({
                accounts: [
                    account({ userId: 'usr_self', feedCount: 0 }),
                    account({ userId: 'usr_other', feedCount: 0 })
                ],
                focusedUserId: null,
                currentUserId: 'usr_self'
            })
        ).toEqual({ kind: 'multi', ownerUserIds: ['usr_self'] });
    });

    it('falls back to the single query without an active account', () => {
        expect(
            resolveFeedAccountScope({
                accounts: [account({ userId: 'usr_a', feedCount: 0 })],
                focusedUserId: null,
                currentUserId: null
            })
        ).toEqual({ kind: 'single' });
    });

    it('queries only the focused account', () => {
        expect(
            resolveFeedAccountScope({
                accounts,
                focusedUserId: 'usr_other',
                currentUserId: 'usr_self'
            })
        ).toEqual({ kind: 'multi', ownerUserIds: ['usr_other'] });
    });

    it('keeps the existing single query when focusing the active account', () => {
        expect(
            resolveFeedAccountScope({
                accounts,
                focusedUserId: 'usr_self',
                currentUserId: 'usr_self'
            })
        ).toEqual({ kind: 'single' });
    });
});

describe('fillSingleScopeRowOwners', () => {
    it('fills empty owners with the account id for display', () => {
        const filled = fillSingleScopeRowOwners(
            [
                row(),
                row({ ownerUserId: null }),
                row({ ownerUserId: '' }),
                row({ ownerUserId: '  ' })
            ],
            'usr_me'
        );

        expect(filled.map((entry) => entry.ownerUserId)).toEqual([
            'usr_me',
            'usr_me',
            'usr_me',
            'usr_me'
        ]);
    });

    it('keeps rows that already carry an owner (merged mode passthrough)', () => {
        const filled = fillSingleScopeRowOwners(
            [
                row({ ownerUserId: 'usr_other' }),
                row({ ownerUserId: 'usr_self' })
            ],
            'usr_me'
        );

        expect(filled.map((entry) => entry.ownerUserId)).toEqual([
            'usr_other',
            'usr_self'
        ]);
    });

    it('returns the rows untouched without an owner to fill', () => {
        const rows = [row()];

        expect(fillSingleScopeRowOwners(rows, null)).toEqual(rows);
        expect(fillSingleScopeRowOwners(rows, undefined)).toEqual(rows);
        expect(fillSingleScopeRowOwners(rows, '')).toEqual(rows);
        expect(fillSingleScopeRowOwners(rows, '   ')).toEqual(rows);
    });

    it('does not mutate the input rows', () => {
        const rows = [row()];
        const filled = fillSingleScopeRowOwners(rows, 'usr_me');

        expect(rows[0].ownerUserId).toBeUndefined();
        expect(filled[0]).not.toBe(rows[0]);
    });
});

describe('mergeFeedRowsByRecency', () => {
    it('orders rows by created_at descending across accounts', () => {
        const merged = mergeFeedRowsByRecency([
            row({
                rowId: 1,
                ownerUserId: 'usr_self',
                created_at: '2026-02-03T04:00:00Z'
            }),
            row({
                rowId: 2,
                ownerUserId: 'usr_other',
                created_at: '2026-02-03T05:00:00Z'
            }),
            row({
                rowId: 3,
                ownerUserId: 'usr_self',
                created_at: '2026-02-03T03:00:00Z'
            })
        ]);

        expect(merged.map((entry) => entry.rowId)).toEqual([2, 1, 3]);
    });

    it('breaks ties on the row id and does not mutate the input', () => {
        const rows = [
            row({
                rowId: 5,
                ownerUserId: 'usr_self',
                created_at: '2026-02-03T04:00:00Z'
            }),
            row({
                rowId: 9,
                ownerUserId: 'usr_other',
                created_at: '2026-02-03T04:00:00Z'
            })
        ];
        const merged = mergeFeedRowsByRecency(rows);

        expect(merged.map((entry) => entry.rowId)).toEqual([9, 5]);
        expect(rows.map((entry) => entry.rowId)).toEqual([5, 9]);
        expect(compareFeedRowsByRecency(rows[0], rows[1])).toBeGreaterThan(0);
    });
});

/**
 * 会话轮换（后端换掉「正在提供会话的账号」）下的 Feed 账号范围。
 *
 * 聚焦账号的数据按账号分表，不随会话变化；变的只是「谁在提供会话」，
 * 因此聚焦态必须继续只查聚焦账号，不能被新的会话账号带偏。
 */
describe('resolveFeedAccountScope（会话轮换）', () => {
    const accounts = [
        account({ userId: 'usr_a' }),
        account({ userId: 'usr_b' })
    ];

    it('聚焦账号在会话轮换后仍只查聚焦账号', () => {
        expect(
            resolveFeedAccountScope({
                accounts,
                focusedUserId: 'usr_a',
                currentUserId: 'usr_a'
            })
        ).toEqual({ kind: 'single' });

        expect(
            resolveFeedAccountScope({
                accounts,
                focusedUserId: 'usr_a',
                currentUserId: 'usr_b'
            })
        ).toEqual({ kind: 'multi', ownerUserIds: ['usr_a'] });
    });

    it('聚焦新会话账号时回到单账号查询', () => {
        expect(
            resolveFeedAccountScope({
                accounts,
                focusedUserId: 'usr_b',
                currentUserId: 'usr_b'
            })
        ).toEqual({ kind: 'single' });
    });

    it('无会话（全部下线）时聚焦态仍查聚焦账号', () => {
        expect(
            resolveFeedAccountScope({
                accounts,
                focusedUserId: 'usr_b',
                currentUserId: null
            })
        ).toEqual({ kind: 'multi', ownerUserIds: ['usr_b'] });
    });
});
