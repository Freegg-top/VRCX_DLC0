// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';

import { openSender } from '../notificationCenterUtils';
import type { NotificationDrawerHandlers } from './NotificationDrawerList';
import { NotificationDrawerRow } from './NotificationDrawerRow';

vi.mock('../useNotificationActorImage', () => ({
    useNotificationActorImage: () => ''
}));

vi.mock('../notificationCenterUtils', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('../notificationCenterUtils')>();
    return { ...actual, openSender: vi.fn() };
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useRealTimers();
});

function createHandlers(): NotificationDrawerHandlers {
    return {
        onAcceptFriendRequest: vi.fn(),
        onAcceptRequestInvite: vi.fn(),
        onDeleteNotification: vi.fn(),
        onHideNotification: vi.fn(),
        onJoinQueueReady: vi.fn(),
        onMarkSeen: vi.fn(),
        onOpenGroupModeration: vi.fn(),
        onSendInviteResponseWithMessage: vi.fn(),
        onSendNotificationResponse: vi.fn()
    };
}

function renderNotification(notification: NotificationRow, isUnseen = true) {
    const handlers = createHandlers();
    render(
        <NotificationDrawerRow
            notification={notification}
            isUnseen={isUnseen}
            canInviteFromCurrentLocation={false}
            currentUserId="usr_me"
            handlers={handlers}
        />
    );
    return handlers;
}

function createQueueReadyNotification(
    index: number,
    expiresAt: string
): NotificationRow {
    return {
        id: `not_queue_${index}`,
        type: 'group.queueReady',
        expiresAt,
        seen: false
    };
}

describe('NotificationDrawerRow', () => {
    it('separates the announcement source, headline and body while preserving source navigation', () => {
        const notification: NotificationRow = {
            id: 'not_announcement',
            type: 'group.announcement',
            title: 'Maple Club: Weekly meetup',
            message: 'We meet on Friday at 21:00 JST.',
            data: {
                groupId: 'grp_maple',
                groupName: 'Maple Club',
                announcementTitle: 'Weekly meetup'
            }
        };
        renderNotification(notification);

        expect(screen.getAllByText('Weekly meetup')).toHaveLength(1);
        expect(screen.getAllByText(notification.message ?? '')).toHaveLength(1);
        expect(screen.queryByText(notification.title ?? '')).toBeNull();
        expect(screen.getByText('view.notification.feed.unread')).toBeTruthy();
        fireEvent.click(screen.getByText('Maple Club'));
        expect(openSender).toHaveBeenCalledWith(
            notification,
            expect.any(Function)
        );
    });

    it('keeps the original title when structured announcement data is absent', () => {
        renderNotification({
            id: 'not_partial',
            type: 'group.announcement',
            title: 'An announcement with limited metadata',
            message: 'The original body'
        });

        expect(
            screen.getByText('An announcement with limited metadata')
        ).toBeTruthy();
        expect(screen.getByText('The original body')).toBeTruthy();
        expect(
            screen.getByText('view.notification.feed.unknown_sender')
        ).toBeTruthy();
    });

    it('shows identical announcement headline and body only once', () => {
        renderNotification(
            {
                id: 'not_duplicate',
                type: 'group.announcement',
                title: 'Maple Club: Meetup starts now',
                message: 'Meetup starts now',
                data: {
                    groupName: 'Maple Club',
                    announcementTitle: 'Meetup starts now'
                }
            },
            false
        );

        expect(screen.getAllByText('Meetup starts now')).toHaveLength(1);
        expect(screen.queryByText('view.notification.feed.unread')).toBeNull();
    });

    it('orders friend request actions as accept, ignore, mark read', () => {
        const notification: NotificationRow = {
            id: 'not_friend',
            type: 'friendRequest',
            senderUserId: 'usr_friend',
            senderUsername: 'Maple',
            seen: false,
            version: 1
        };
        const handlers = renderNotification(notification);
        const actionLabels = [
            'view.notification.actions.accept',
            'view.notification.actions.ignore',
            'view.notification.action.mark_seen'
        ];

        expect(
            screen
                .getAllByRole('button')
                .map((button) => button.textContent ?? '')
                .filter((label) => actionLabels.includes(label))
        ).toEqual(actionLabels);
        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.notification.actions.accept'
            })
        );
        expect(handlers.onAcceptFriendRequest).toHaveBeenCalledWith(
            notification
        );
        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.notification.action.mark_seen'
            })
        );
        expect(handlers.onMarkSeen).toHaveBeenCalledWith(notification);
    });

    it('marks an announcement read from its relocated menu', async () => {
        const notification: NotificationRow = {
            id: 'not_menu',
            type: 'group.announcement',
            title: 'Weekly meetup',
            seen: false
        };
        const handlers = renderNotification(notification);

        fireEvent.click(
            screen.getByRole('button', {
                name: 'side_panel.notification_center.more_actions'
            })
        );
        fireEvent.click(
            await screen.findByRole('menuitem', {
                name: /^side_panel\.notification_center\.mark_as_read/
            })
        );
        expect(handlers.onMarkSeen).toHaveBeenCalledWith(notification);
    });

    it('titles a senderless instance-closed row with its type label', () => {
        renderNotification({
            id: 'not_instance_closed',
            type: 'instance.closed',
            message: 'Instance Closed',
            seen: false
        });

        expect(
            screen.getAllByText('view.notification.filters.instance.closed')
        ).toHaveLength(1);
        expect(screen.queryByText('instance.closed')).toBeNull();
        expect(screen.queryByText('Instance Closed')).toBeNull();
    });

    it('drops mark as read when the notification offers a dismiss response', async () => {
        const notification: NotificationRow = {
            id: 'not_dismissable',
            type: 'group.announcement',
            title: 'Weekly meetup',
            responses: [{ type: 'delete', icon: 'check', text: 'Dismiss' }],
            seen: false
        };
        renderNotification(notification);

        fireEvent.click(
            screen.getByRole('button', {
                name: 'side_panel.notification_center.more_actions'
            })
        );
        expect(
            await screen.findByRole('menuitem', {
                name: /^view\.notification\.actions\.delete_log/
            })
        ).toBeTruthy();
        expect(
            screen.queryByRole('menuitem', {
                name: /^side_panel\.notification_center\.mark_as_read/
            })
        ).toBeNull();
    });

    it.each(['group.announcement', 'group.event.created'])(
        'renders %s response actions as inline buttons',
        (type) => {
            const response = {
                type: 'link',
                text: 'View group',
                data: 'group:grp_maple'
            };
            const notification: NotificationRow = {
                id: 'not_broadcast',
                type,
                title: 'Weekly meetup',
                responses: [response],
                seen: true
            };
            const handlers = renderNotification(notification, false);

            fireEvent.click(screen.getByRole('button', { name: 'View group' }));
            expect(handlers.onSendNotificationResponse).toHaveBeenCalledWith(
                notification,
                response
            );
        }
    );

    it('shares one ticker interval across countdown rows and clears it on unmount', () => {
        const setIntervalSpy = vi.spyOn(window, 'setInterval');
        const clearIntervalSpy = vi.spyOn(window, 'clearInterval');
        const handlers = createHandlers();
        const expiresAt = new Date(Date.now() + 65_000).toISOString();
        const notifications = [1, 2, 3].map((index) =>
            createQueueReadyNotification(index, expiresAt)
        );

        const view = render(
            <>
                {notifications.map((notification) => (
                    <NotificationDrawerRow
                        key={notification.id}
                        notification={notification}
                        isUnseen={false}
                        canInviteFromCurrentLocation={false}
                        currentUserId="usr_me"
                        handlers={handlers}
                    />
                ))}
            </>
        );

        const oneSecondIntervals = setIntervalSpy.mock.calls
            .map(([, delay], index) => ({ delay, index }))
            .filter(({ delay }) => delay === 1000);
        expect(oneSecondIntervals).toHaveLength(1);
        const tickerId =
            setIntervalSpy.mock.results[oneSecondIntervals[0].index].value;

        view.unmount();
        expect(clearIntervalSpy).toHaveBeenCalledWith(tickerId);

        setIntervalSpy.mockClear();
        clearIntervalSpy.mockClear();
        render(
            <NotificationDrawerRow
                notification={createQueueReadyNotification(9, expiresAt)}
                isUnseen={false}
                canInviteFromCurrentLocation={false}
                currentUserId="usr_me"
                handlers={handlers}
            />
        );
        expect(
            setIntervalSpy.mock.calls.filter(([, delay]) => delay === 1000)
        ).toHaveLength(1);
    });

    it('keeps ticking the shared countdown once per second', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
        renderNotification(
            createQueueReadyNotification(
                1,
                new Date(Date.now() + 65_000).toISOString()
            ),
            false
        );

        expect(screen.getByText('1:05')).toBeTruthy();
        act(() => {
            vi.advanceTimersByTime(1000);
        });
        expect(screen.getByText('1:04')).toBeTruthy();
        act(() => {
            vi.advanceTimersByTime(1000);
        });
        expect(screen.getByText('1:03')).toBeTruthy();
    });
});
