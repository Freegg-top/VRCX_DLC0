// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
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

vi.mock('@/features/notifications/useNotificationActorImage', () => ({
    useNotificationActorImage: () => ''
}));

// 弹窗换成空壳；抽屉列表用真的，才能看到行到底渲染没渲染。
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
        senderUsername: 'Alice',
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
}

function setCenterOpen(isCenterOpen: boolean) {
    return act(async () => {
        useVrcNotificationStore.getState().setCenterOpen(isCenterOpen);
    });
}

function texts(value: string): HTMLElement[] {
    return screen.queryAllByText(value);
}

beforeEach(() => {
    vi.useFakeTimers();
    mocks.markSeen.mockClear();
    mocks.markVrcNotificationsRead.mockClear();
    // 与真实 markSeen 一样把行标成已读（服务层最终写回 store）。
    mocks.markSeen.mockImplementation(async (notification: NotificationRow) => {
        useVrcNotificationStore
            .getState()
            .markNotificationsSeen(new Set([String(notification.id)]));
    });
    useVrcNotificationStore.getState().reset();
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useVrcNotificationStore.getState().reset();
});

describe('VrcNotificationCenterHost 本次打开期间标已读的戳一戳', () => {
    it('keeps a boop that was auto-marked read while the center is open in the drawer', async () => {
        seedRows();
        render(<VrcNotificationCenterHost />);

        await setCenterOpen(true);

        expect(mocks.markSeen).toHaveBeenCalledTimes(1);
        // 标已读之后这一行仍然留在抽屉里（否则用户只会看到抽屉是空的）。
        expect(texts('Alice').length).toBeGreaterThan(0);
        // 已读样式：有「发送戳一戳」，没有「标记已读」，也没有未读点。
        expect(
            texts('view.notification.action.send_boop').length
        ).toBeGreaterThan(0);
        expect(texts('view.notification.action.mark_seen')).toEqual([]);
        expect(texts('view.notification.feed.unread')).toEqual([]);
    });

    it('drops the read boop again once the center is closed', async () => {
        seedRows();
        render(<VrcNotificationCenterHost />);

        await setCenterOpen(true);
        expect(texts('Alice').length).toBeGreaterThan(0);

        await setCenterOpen(false);

        expect(texts('Alice')).toEqual([]);
        expect(
            texts('side_panel.notification_center.no_new_notifications').length
        ).toBeGreaterThan(0);
    });

    it('never shows a boop that was already read before the center opened', async () => {
        useVrcNotificationStore.getState().upsertNotification(
            row({
                id: 'notif_boop_seen',
                type: 'boop',
                seen: true,
                senderUsername: 'Bob'
            }),
            'usr_me'
        );
        render(<VrcNotificationCenterHost />);

        await setCenterOpen(true);

        expect(mocks.markSeen).not.toHaveBeenCalled();
        expect(texts('Bob')).toEqual([]);
    });
});
