import { describe, expect, it } from 'vitest';

import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';
import type { NotificationCategories } from '@/state/vrcNotificationStore';

import { mergeSessionReadBoops } from './sessionReadBoops';

function row(overrides: Partial<NotificationRow>): NotificationRow {
    return {
        id: 'notif_boop',
        type: 'boop',
        version: 2,
        seen: true,
        senderUserId: 'usr_sender',
        created_at: '2026-08-16T01:00:00.000Z',
        ...overrides
    };
}

function categories(
    friendRecent: NotificationRow[] = [],
    friendUnseen: NotificationRow[] = []
): NotificationCategories {
    return {
        friend: { unseen: friendUnseen, recent: friendRecent },
        group: { unseen: [], recent: [] },
        other: { unseen: [], recent: [] }
    };
}

function ids(rows: NotificationRow[]): string[] {
    return rows.map((entry) => String(entry.id));
}

describe('mergeSessionReadBoops', () => {
    it('merges the boops that were marked read during this session back into recent, newest first', () => {
        const recentNew = row({
            id: 'notif_recent_new',
            type: 'inviteResponse',
            created_at: '2026-08-16T01:05:00.000Z'
        });
        const recentOld = row({
            id: 'notif_recent_old',
            type: 'inviteResponse',
            created_at: '2026-08-16T01:01:00.000Z'
        });
        const sessionBoop = row({
            id: 'notif_boop_session',
            created_at: '2026-08-16T01:03:00.000Z'
        });
        const base = categories([recentNew, recentOld]);

        const merged = mergeSessionReadBoops(
            base,
            new Set(['notif_boop_session']),
            [recentNew, sessionBoop, recentOld]
        );

        expect(ids(merged.friend.recent)).toEqual([
            'notif_recent_new',
            'notif_boop_session',
            'notif_recent_old'
        ]);
        // 其它分类与 unseen 原样保留。
        expect(merged.group).toBe(base.group);
        expect(merged.other).toBe(base.other);
        expect(merged.friend.unseen).toBe(base.friend.unseen);
        // 不改原对象。
        expect(ids(base.friend.recent)).toEqual([
            'notif_recent_new',
            'notif_recent_old'
        ]);
    });

    it('orders rows with the same timestamp by id descending, like the store', () => {
        const first = row({
            id: 'notif_boop_a',
            created_at: '2026-08-16T01:00:00.000Z'
        });
        const second = row({
            id: 'notif_boop_b',
            created_at: '2026-08-16T01:00:00.000Z'
        });
        const existing = row({
            id: 'notif_boop_c',
            created_at: '2026-08-16T01:00:00.000Z'
        });

        const merged = mergeSessionReadBoops(
            categories([existing]),
            new Set(['notif_boop_a', 'notif_boop_b']),
            [first, second, existing]
        );

        expect(ids(merged.friend.recent)).toEqual([
            'notif_boop_c',
            'notif_boop_b',
            'notif_boop_a'
        ]);
    });

    it('leaves read boops that were not seen unread during this session out', () => {
        const oldBoop = row({ id: 'notif_boop_old' });
        const base = categories();

        const merged = mergeSessionReadBoops(
            base,
            new Set(['notif_boop_other']),
            [oldBoop]
        );

        expect(merged).toBe(base);
        expect(ids(merged.friend.recent)).toEqual([]);
    });

    it('keeps unseen rows untouched', () => {
        const unseenBoop = row({ id: 'notif_boop_unseen', seen: false });

        const merged = mergeSessionReadBoops(
            categories([], [unseenBoop]),
            new Set(['notif_boop_unseen']),
            [unseenBoop]
        );

        expect(merged.friend.unseen).toEqual([unseenBoop]);
        expect(ids(merged.friend.recent)).toEqual([]);
    });

    it('returns the store categories unchanged when the session set is empty', () => {
        const base = categories([row({ id: 'notif_recent' })]);

        const merged = mergeSessionReadBoops(base, new Set(), [
            row({ id: 'notif_boop_session' })
        ]);

        expect(merged).toBe(base);
    });

    it('does not merge expired boops', () => {
        const expiredBoop = row({
            id: 'notif_boop_expired',
            expiresAt: '2020-01-01T00:00:00.000Z'
        });
        const flaggedBoop = row({
            id: 'notif_boop_flagged',
            expired: true
        });

        const merged = mergeSessionReadBoops(
            categories(),
            new Set(['notif_boop_expired', 'notif_boop_flagged']),
            [expiredBoop, flaggedBoop]
        );

        expect(ids(merged.friend.recent)).toEqual([]);
    });

    it('never duplicates a boop that is already in recent', () => {
        const sessionBoop = row({ id: 'notif_boop_session' });

        const merged = mergeSessionReadBoops(
            categories([sessionBoop]),
            new Set(['notif_boop_session']),
            [sessionBoop]
        );

        expect(ids(merged.friend.recent)).toEqual(['notif_boop_session']);
    });

    it('ignores non-boop rows that are in the session set', () => {
        const invite = row({ id: 'notif_invite', type: 'invite' });

        const merged = mergeSessionReadBoops(
            categories(),
            new Set(['notif_invite']),
            [invite]
        );

        expect(ids(merged.friend.recent)).toEqual([]);
    });
});
