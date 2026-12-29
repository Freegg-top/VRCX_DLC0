// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';

const mocks = vi.hoisted(() => ({
    markSeen: vi.fn(async (_notification: NotificationRow) => undefined),
    markVrcNotificationsRead: vi.fn(
        async (_notifications: readonly NotificationRow[]) => undefined
    )
}));

vi.mock('react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/services/vrcNotificationService', () => ({
    markVrcNotificationsRead: mocks.markVrcNotificationsRead,
    refreshVrcNotificationsForCurrentUser: vi.fn(async () => undefined),
    setVrcNotificationCenterOpen: vi.fn()
}));

vi.mock('@/services/dialogService', () => ({
    openWorldDialog: vi.fn()
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

vi.mock('@/features/notifications/useNotificationActions', () => ({
    useNotificationActions: () => ({
        acceptFriendRequest: vi.fn(),
        acceptRequestInvite: vi.fn(),
        deleteNotification: vi.fn(),
        hideNotification: vi.fn(),
        markAllSeen: vi.fn(),
        markSeen: mocks.markSeen,
        pendingNotificationKeys: new Set<string>(),
        sendBoopReply: vi.fn(),
        sendInviteResponseSlot: vi.fn(),
        sendInviteResponseWithMessage: vi.fn(),
        sendNotificationResponse: vi.fn()
    })
}));

vi.mock('@/features/notifications/useNotificationRuntime', () => ({
    useNotificationRuntime: () => ({
        canInviteFromCurrentLocation: false,
        currentInviteLocation: '',
        currentUserId: 'usr_me',
        endpoint: 'https://api.example.test/api/1',
        isLocalUserVrcPlusSupporter: false
    })
}));

// 只测开关面板的自动已读：列表与弹窗都换成空壳。
vi.mock('@/features/notifications/drawer/NotificationDrawerList', () => ({
    NotificationDrawerList: () => null
}));

vi.mock('@/components/dialogs/InviteMessageDialog', () => ({
    InviteMessageDialog: () => null
}));

vi.mock('@/features/notifications/components/NotificationViewParts', () => ({
    BoopReplyDialog: () => null
}));

vi.mock('@/ui/shadcn/sheet', () => ({
    Sheet: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    SheetClose: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    SheetContent: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    SheetHeader: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    SheetTitle: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    )
}));

import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import { VrcNotificationCenterHost } from './VrcNotificationCenterHost';

function row(overrides: Partial<NotificationRow>): NotificationRow {
    return {
        version: 2,
        seen: false,
        senderUserId: 'usr_sender',
        created_at: '2026-08-16T01:00:00.000Z',
        ...overrides
    };
}

function seedRows() {
    const store = useVrcNotificationStore.getState();
    store.upsertNotification(
        row({ id: 'notif_boop_unseen', type: 'boop' }),
        'usr_me'
    );
    store.upsertNotification(
        row({ id: 'notif_boop_seen', type: 'boop', seen: true }),
        'usr_me'
    );
    store.upsertNotification(
        row({ id: 'notif_invite_unseen', type: 'invite' }),
        'usr_me'
    );
    store.upsertNotification(
        row({ id: 'notif_friend_request', type: 'friendRequest', version: 1 }),
        'usr_me'
    );
}

function setCenterOpen(isCenterOpen: boolean) {
    return act(async () => {
        useVrcNotificationStore.getState().setCenterOpen(isCenterOpen);
    });
}

function markedIds(): string[] {
    return mocks.markSeen.mock.calls.map(([notification]) =>
        String(notification.id)
    );
}

beforeEach(() => {
    vi.useFakeTimers();
    mocks.markSeen.mockClear();
    mocks.markVrcNotificationsRead.mockClear();
    useVrcNotificationStore.getState().reset();
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useVrcNotificationStore.getState().reset();
});

describe('VrcNotificationCenterHost 打开面板时的戳一戳自动已读', () => {
    it('marks the unread boops as read when the center opens and leaves other types alone', async () => {
        seedRows();
        render(<VrcNotificationCenterHost />);
        expect(mocks.markSeen).not.toHaveBeenCalled();

        await setCenterOpen(true);

        // 走的是「标记已读」按钮的同一个处理函数；邀请 / 好友申请不碰。
        expect(markedIds()).toEqual(['notif_boop_unseen']);
    });

    it('marks a boop that arrives while the center is open within a second', async () => {
        render(<VrcNotificationCenterHost />);
        await setCenterOpen(true);
        expect(mocks.markSeen).not.toHaveBeenCalled();

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_boop_new', type: 'boop' }),
                    'usr_me'
                );
        });
        expect(mocks.markSeen).not.toHaveBeenCalled();

        await act(async () => {
            vi.advanceTimersByTime(1000);
        });

        expect(markedIds()).toEqual(['notif_boop_new']);
    });

    it('does nothing while the center stays closed', async () => {
        seedRows();
        render(<VrcNotificationCenterHost />);

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_boop_new', type: 'boop' }),
                    'usr_me'
                );
            vi.advanceTimersByTime(5000);
        });

        expect(mocks.markSeen).not.toHaveBeenCalled();
    });
});
