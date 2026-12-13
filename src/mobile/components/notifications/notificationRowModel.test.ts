import { describe, expect, it } from 'vitest';

import type { NotificationListItemOutput } from '../../bindings';
import {
    buildMobileNotificationActions,
    canMarkMobileNotificationRead,
    isBackendUnreadNotification,
    notificationResponseSlot,
    notificationSenderName,
    notificationTypeLabelKey,
    sortNotificationRowsDescending
} from './notificationRowModel';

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

describe('isBackendUnreadNotification', () => {
    it('counts every unseen, unexpired row regardless of version', () => {
        expect(isBackendUnreadNotification(notification({ version: 1 }))).toBe(
            true
        );
        expect(isBackendUnreadNotification(notification({ version: 2 }))).toBe(
            true
        );
    });

    it('excludes seen and expired rows', () => {
        expect(isBackendUnreadNotification(notification({ seen: true }))).toBe(
            false
        );
        expect(
            isBackendUnreadNotification(notification({ expired: true }))
        ).toBe(false);
    });
});

describe('canMarkMobileNotificationRead', () => {
    it('allows v2 unseen rows and unread invites', () => {
        expect(canMarkMobileNotificationRead(notification())).toBe(true);
        expect(
            canMarkMobileNotificationRead(
                notification({ type: 'message', version: 1 })
            )
        ).toBe(false);
        expect(
            canMarkMobileNotificationRead(
                notification({ type: 'friendRequest', version: 1 })
            )
        ).toBe(true);
    });
});

describe('buildMobileNotificationActions', () => {
    it('offers accept and decline for invites', () => {
        expect(
            buildMobileNotificationActions(notification(), 'usr_self').map(
                (action) => action.key
            )
        ).toEqual(['accept-invite', 'decline', 'mark-read']);
    });

    it('offers accept and ignore for friend requests', () => {
        expect(
            buildMobileNotificationActions(
                notification({ type: 'friendRequest' }),
                'usr_self'
            ).map((action) => action.key)
        ).toEqual(['accept-friend-request', 'hide', 'mark-read']);
    });

    it('offers reply and ignore for boops', () => {
        expect(
            buildMobileNotificationActions(
                notification({ type: 'boop' }),
                'usr_self'
            ).map((action) => action.key)
        ).toEqual(['reply-boop', 'hide', 'mark-read']);
    });

    it('never offers actions on rows the current user sent', () => {
        expect(
            buildMobileNotificationActions(
                notification({ senderUserId: 'usr_self' }),
                'usr_self'
            )
        ).toEqual([]);
    });

    it('keeps the boop actions on expired rows but drops everything else', () => {
        // 与桌面一致：过期的 boop 仍可回应 / 忽略，其余类型过期后不给动作。
        expect(
            buildMobileNotificationActions(
                notification({ type: 'boop', expired: true }),
                'usr_self'
            ).map((action) => action.key)
        ).toEqual(['reply-boop', 'hide']);
        expect(
            buildMobileNotificationActions(
                notification({ expired: true }),
                'usr_self'
            )
        ).toEqual([]);
    });
});

describe('notificationTypeLabelKey', () => {
    it('maps group and moderation prefixes', () => {
        expect(notificationTypeLabelKey('group.invite')).toBe(
            'notifications.type.group_invite'
        );
        expect(notificationTypeLabelKey('group.event.created')).toBe(
            'notifications.type.group_event'
        );
        expect(notificationTypeLabelKey('moderation.warn')).toBe(
            'notifications.type.moderation'
        );
        expect(notificationTypeLabelKey('invite')).toBe(
            'notifications.type.invite'
        );
        expect(notificationTypeLabelKey('')).toBe('notifications.type.unknown');
    });
});

describe('notificationSenderName', () => {
    it('prefers the display name from details, then the username', () => {
        expect(
            notificationSenderName(
                notification({ details: { senderDisplayName: 'Alice' } })
            )
        ).toBe('Alice');
        expect(notificationSenderName(notification({ title: '' }))).toBe(
            'alice'
        );
    });
});

describe('notificationResponseSlot', () => {
    it('reads the slot from details and falls back to 0', () => {
        expect(
            notificationResponseSlot(
                notification({ details: { responseSlot: 2 } })
            )
        ).toBe(2);
        expect(notificationResponseSlot(notification())).toBe(0);
    });
});

describe('sortNotificationRowsDescending', () => {
    it('sorts newest first', () => {
        const rows = [
            notification({ id: 'a', createdAt: '2026-12-13T04:00:00.000Z' }),
            notification({ id: 'b', createdAt: '2026-12-13T06:00:00.000Z' })
        ];
        expect(
            sortNotificationRowsDescending(rows).map((row) => row.id)
        ).toEqual(['b', 'a']);
    });
});
