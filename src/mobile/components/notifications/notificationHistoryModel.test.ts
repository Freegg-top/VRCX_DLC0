import { describe, expect, it } from 'vitest';

import type { NotificationListItemOutput } from '../../bindings';
import {
    appendHistoryRows,
    buildNotificationHistoryActions,
    isStrictlyOlderHistoryCursor
} from './notificationHistoryModel';

function notification(
    overrides: Partial<NotificationListItemOutput> = {}
): NotificationListItemOutput {
    return {
        id: 'notif_1',
        version: 2,
        createdAt: '2026-12-13T05:00:00.000Z',
        created_at: '2026-12-13T05:00:00.000Z',
        type: 'invite',
        link: '',
        linkText: '',
        message: 'invited you',
        title: 'Alice',
        imageUrl: '',
        seen: false,
        senderUserId: 'usr_a',
        senderUsername: 'alice',
        data: null,
        responses: null,
        details: null,
        expired: false,
        ...overrides
    };
}

describe('appendHistoryRows', () => {
    it('appends unseen rows and keeps the list sorted newest first', () => {
        const current = [
            notification({ id: 'a', createdAt: '2026-12-13T05:00:00.000Z' })
        ];
        const next = appendHistoryRows(current, [
            notification({ id: 'b', createdAt: '2026-12-13T06:00:00.000Z' }),
            notification({ id: 'c', createdAt: '2026-12-13T04:00:00.000Z' })
        ]);
        expect(next.map((row) => row.id)).toEqual(['b', 'a', 'c']);
    });

    it('drops rows that are already loaded', () => {
        const current = [notification({ id: 'a' })];
        const next = appendHistoryRows(current, [
            notification({ id: 'a' }),
            notification({
                id: 'b',
                createdAt: '2026-12-13T04:00:00.000Z'
            })
        ]);
        expect(next.map((row) => row.id)).toEqual(['a', 'b']);
    });

    it('breaks ties on the same timestamp by id descending', () => {
        const next = appendHistoryRows(
            [],
            [notification({ id: 'a' }), notification({ id: 'b' })]
        );
        expect(next.map((row) => row.id)).toEqual(['b', 'a']);
    });

    it('returns a copy when nothing was appended', () => {
        const current = [notification({ id: 'a' })];
        const next = appendHistoryRows(current, []);
        expect(next).not.toBe(current);
        expect(next.map((row) => row.id)).toEqual(['a']);
    });
});

describe('isStrictlyOlderHistoryCursor', () => {
    it('accepts a cursor that moves to older records', () => {
        expect(
            isStrictlyOlderHistoryCursor(
                { createdAt: '2026-12-13T04:00:00.000Z', id: 'b' },
                { createdAt: '2026-12-13T05:00:00.000Z', id: 'a' }
            )
        ).toBe(true);
    });

    it('rejects a cursor that repeats or moves forward', () => {
        const previous = {
            createdAt: '2026-12-13T05:00:00.000Z',
            id: 'a'
        };
        expect(
            isStrictlyOlderHistoryCursor(
                { createdAt: '2026-12-13T05:00:00.000Z', id: 'a' },
                previous
            )
        ).toBe(false);
        expect(
            isStrictlyOlderHistoryCursor(
                { createdAt: '2026-12-13T06:00:00.000Z', id: 'z' },
                previous
            )
        ).toBe(false);
    });
});

describe('buildNotificationHistoryActions', () => {
    it('offers mark-read and hide for a live row', () => {
        expect(
            buildNotificationHistoryActions(notification(), 'usr_self').map(
                (action) => action.key
            )
        ).toEqual(['mark-read', 'hide']);
    });

    it('never offers accepting invites, friend requests or boop replies', () => {
        const keys = buildNotificationHistoryActions(
            notification({ type: 'friendRequest' }),
            'usr_self'
        ).map((action) => action.key);
        expect(keys).not.toContain('accept-friend-request');
        expect(keys).not.toContain('accept-invite');
        expect(keys).not.toContain('reply-boop');
    });

    it('offers nothing for an expired row', () => {
        expect(
            buildNotificationHistoryActions(
                notification({ expired: true, seen: true }),
                'usr_self'
            )
        ).toEqual([]);
    });

    it('offers hide only for an already read row', () => {
        expect(
            buildNotificationHistoryActions(
                notification({ seen: true, type: 'message' }),
                'usr_self'
            ).map((action) => action.key)
        ).toEqual(['hide']);
    });

    it('offers nothing for notifications the current user sent', () => {
        expect(
            buildNotificationHistoryActions(
                notification({ senderUserId: 'usr_self' }),
                'usr_self'
            )
        ).toEqual([]);
    });
});
