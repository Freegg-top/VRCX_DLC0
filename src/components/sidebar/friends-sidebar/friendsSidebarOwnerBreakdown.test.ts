import { describe, expect, it } from 'vitest';

import type { AccountRecord } from '@/shared/accounts/identity';

import { buildOwnerBreakdownText } from './friendsSidebarOwnerBreakdown';

function account(userId: string, displayName: string): AccountRecord {
    return {
        userId,
        displayName,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: 1,
        feedCount: 1,
        unreadNotificationCount: 0
    };
}

const accountsById = {
    usr_self: account('usr_self', 'bgsxbz'),
    usr_other: account('usr_other', '虚夢')
};

describe('buildOwnerBreakdownText', () => {
    it('splits the section rows per owning account', () => {
        const text = buildOwnerBreakdownText({
            rows: [
                { id: 'usr_a' },
                { id: 'usr_b' },
                { id: 'usr_c' },
                { id: 'usr_d' }
            ],
            ownersByFriendId: {
                usr_a: ['usr_self'],
                usr_b: ['usr_self'],
                usr_c: ['usr_other'],
                // 共友同时计入两个账号。
                usr_d: ['usr_self', 'usr_other']
            },
            accountsById,
            accountOrder: ['usr_self', 'usr_other']
        });

        expect(text).toBe('bgsxbz 3 · 虚夢 2');
    });

    it('returns no tooltip without owners or rows', () => {
        expect(
            buildOwnerBreakdownText({
                rows: [{ id: 'usr_a' }],
                ownersByFriendId: null,
                accountsById,
                accountOrder: ['usr_self']
            })
        ).toBe('');
        expect(
            buildOwnerBreakdownText({
                rows: [],
                ownersByFriendId: { usr_a: ['usr_self'] },
                accountsById,
                accountOrder: ['usr_self']
            })
        ).toBe('');
    });

    it('falls back to the account id when the profile is unknown', () => {
        const text = buildOwnerBreakdownText({
            rows: [{ id: 'usr_a' }],
            ownersByFriendId: { usr_a: ['usr_ghost'] },
            accountsById,
            accountOrder: ['usr_self']
        });

        expect(text).toBe('usr_ghost 1');
    });
});
