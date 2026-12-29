// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';

const mocks = vi.hoisted(() => ({
    markSeen: vi.fn(async (_notification: NotificationRow) => undefined)
}));

vi.mock('react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('./useNotificationActions', () => ({
    useNotificationActions: () => {
        const actions: Record<string, unknown> = {
            markSeen: mocks.markSeen,
            pendingNotificationKeys: new Set<string>()
        };
        return new Proxy(actions, {
            get: (target, key) => target[key as string] ?? vi.fn()
        });
    }
}));

vi.mock('./useNotificationRows', () => ({
    useNotificationRows: () => ({ reload: vi.fn() })
}));

vi.mock('./useNotificationFilters', () => ({
    useNotificationFilters: () => ({
        activeTypes: [],
        clearFilters: vi.fn(),
        deferredSearchQuery: '',
        filtersReady: true,
        quickFilter: 'all',
        searchQuery: '',
        setActiveTypes: vi.fn(),
        setQuickFilter: vi.fn(),
        setSearchQuery: vi.fn()
    })
}));

vi.mock('./useNotificationRuntime', () => ({
    useNotificationRuntime: () => ({
        canInviteFromCurrentLocation: false,
        currentInviteLocation: '',
        currentUserId: 'usr_me',
        endpoint: 'https://api.example.test/api/1',
        isLocalUserVrcPlusSupporter: false
    })
}));

vi.mock('./useNotificationDialogs', () => ({
    useNotificationDialogs: () => ({
        boopReplyRequest: null,
        inviteResponseRequest: null,
        setBoopReplyRequest: vi.fn(),
        setInviteResponseRequest: vi.fn()
    })
}));

vi.mock('./useNotificationTypeLabel', () => ({
    useNotificationTypeLabel: () => vi.fn()
}));

import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import { useVrcNotificationPageController } from './useVrcNotificationPageController';

function row(overrides: Partial<NotificationRow>): NotificationRow {
    return {
        version: 2,
        seen: false,
        senderUserId: 'usr_sender',
        created_at: '2026-08-16T01:00:00.000Z',
        ...overrides
    };
}

function Harness() {
    useVrcNotificationPageController();
    return null;
}

function markedIds(): string[] {
    return mocks.markSeen.mock.calls.map(([notification]) =>
        String(notification.id)
    );
}

beforeEach(() => {
    vi.useFakeTimers();
    mocks.markSeen.mockClear();
    useVrcNotificationStore.getState().reset();
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useVrcNotificationStore.getState().reset();
});

describe('通知历史页打开时的戳一戳自动已读', () => {
    it('marks the unread boops as read when the page opens and leaves other types alone', async () => {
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

        await act(async () => {
            render(<Harness />);
        });

        expect(markedIds()).toEqual(['notif_boop_unseen']);
    });

    it('marks a boop that arrives while the page is open within a second', async () => {
        await act(async () => {
            render(<Harness />);
        });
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
});
