// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';

const mocks = vi.hoisted(() => ({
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
        markSeen: vi.fn(),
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

// 只测开关面板的收尾副作用：列表与弹窗都换成空壳。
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
    const [rows] = mocks.markVrcNotificationsRead.mock.calls[0];
    return rows.map((entry) => String(entry.id));
}

beforeEach(() => {
    mocks.markVrcNotificationsRead.mockClear();
    useVrcNotificationStore.getState().reset();
});

afterEach(() => {
    cleanup();
    useVrcNotificationStore.getState().reset();
});

describe('VrcNotificationCenterHost 关闭面板时的戳一戳已读', () => {
    it('marks only the unseen boops it showed as read when the center closes', async () => {
        seedRows();
        render(<VrcNotificationCenterHost />);
        expect(mocks.markVrcNotificationsRead).not.toHaveBeenCalled();

        await setCenterOpen(true);
        expect(mocks.markVrcNotificationsRead).not.toHaveBeenCalled();

        await setCenterOpen(false);

        expect(mocks.markVrcNotificationsRead).toHaveBeenCalledTimes(1);
        // 邀请 / 好友请求保持未读：只有戳一戳走旧 VRCX 的「看过即已读」。
        expect(markedIds()).toEqual(['notif_boop_unseen']);
    });

    it('does nothing while the center was never opened', () => {
        seedRows();
        render(<VrcNotificationCenterHost />);

        expect(mocks.markVrcNotificationsRead).not.toHaveBeenCalled();
    });

    it('marks again after the center is reopened', async () => {
        seedRows();
        render(<VrcNotificationCenterHost />);

        await setCenterOpen(true);
        await setCenterOpen(false);
        await setCenterOpen(true);
        await setCenterOpen(false);

        expect(mocks.markVrcNotificationsRead).toHaveBeenCalledTimes(2);
    });

    it('sends nothing when no unseen boop is loaded', async () => {
        const store = useVrcNotificationStore.getState();
        store.upsertNotification(
            row({ id: 'notif_invite_unseen', type: 'invite' }),
            'usr_me'
        );
        render(<VrcNotificationCenterHost />);

        await setCenterOpen(true);
        await setCenterOpen(false);

        expect(mocks.markVrcNotificationsRead).not.toHaveBeenCalled();
    });
});
