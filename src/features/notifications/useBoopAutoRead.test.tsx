// @vitest-environment jsdom

import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import { BOOP_AUTO_READ_DELAY_MS, useBoopAutoRead } from './useBoopAutoRead';

function row(overrides: Partial<NotificationRow>): NotificationRow {
    return {
        version: 2,
        seen: false,
        senderUserId: 'usr_sender',
        created_at: '2026-08-16T01:00:00.000Z',
        ...overrides
    };
}

function Harness({
    isOpen,
    markSeen
}: {
    isOpen: boolean;
    markSeen: (notification: NotificationRow) => void | Promise<void>;
}) {
    useBoopAutoRead(isOpen, markSeen);
    return null;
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

function markedIds(markSeen: ReturnType<typeof vi.fn>): string[] {
    return markSeen.mock.calls.map(([notification]) => String(notification.id));
}

/** jsdom 的 document.hidden 是原型上的 getter：这里盖一个实例属性来模拟窗口隐藏。 */
function setDocumentHidden(hidden: boolean) {
    Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => hidden
    });
}

function restoreDocumentVisibility() {
    delete (document as unknown as { hidden?: boolean }).hidden;
}

beforeEach(() => {
    vi.useFakeTimers();
    useVrcNotificationStore.getState().reset();
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    restoreDocumentVisibility();
    useVrcNotificationStore.getState().reset();
});

describe('useBoopAutoRead', () => {
    it('marks the unread boops as read the moment the panel opens and leaves other types alone', async () => {
        seedRows();
        const markSeen = vi.fn(async () => undefined);

        const { rerender } = render(
            <Harness isOpen={false} markSeen={markSeen} />
        );
        expect(markSeen).not.toHaveBeenCalled();

        await act(async () => {
            rerender(<Harness isOpen markSeen={markSeen} />);
        });

        // 只有未读的戳一戳；邀请 / 好友申请仍然要用户自己点「标记已读」。
        expect(markedIds(markSeen)).toEqual(['notif_boop_unseen']);
    });

    it('marks a boop that arrives while the panel is open within a second', async () => {
        const markSeen = vi.fn(async () => undefined);
        render(<Harness isOpen markSeen={markSeen} />);

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_boop_new', type: 'boop' }),
                    'usr_me'
                );
        });
        expect(markSeen).not.toHaveBeenCalled();

        act(() => {
            vi.advanceTimersByTime(BOOP_AUTO_READ_DELAY_MS - 1);
        });
        expect(markSeen).not.toHaveBeenCalled();

        await act(async () => {
            vi.advanceTimersByTime(1000 - (BOOP_AUTO_READ_DELAY_MS - 1));
        });
        expect(markedIds(markSeen)).toEqual(['notif_boop_new']);
    });

    it('leaves other types that arrive while the panel is open alone', async () => {
        const markSeen = vi.fn(async () => undefined);
        render(<Harness isOpen markSeen={markSeen} />);

        await act(async () => {
            const store = useVrcNotificationStore.getState();
            store.upsertNotification(
                row({ id: 'notif_invite_new', type: 'invite' }),
                'usr_me'
            );
            store.upsertNotification(
                row({ id: 'notif_boop_new', type: 'boop' }),
                'usr_me'
            );
        });
        await act(async () => {
            vi.advanceTimersByTime(1000);
        });

        expect(markedIds(markSeen)).toEqual(['notif_boop_new']);
    });

    it('does nothing while the panel is closed', async () => {
        seedRows();
        const markSeen = vi.fn(async () => undefined);
        render(<Harness isOpen={false} markSeen={markSeen} />);

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_boop_new', type: 'boop' }),
                    'usr_me'
                );
            vi.advanceTimersByTime(5000);
        });

        expect(markSeen).not.toHaveBeenCalled();
    });

    it('drops a pending mark when the panel closes before the delay runs out', async () => {
        const markSeen = vi.fn(async () => undefined);
        const { rerender } = render(<Harness isOpen markSeen={markSeen} />);

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_boop_new', type: 'boop' }),
                    'usr_me'
                );
        });
        await act(async () => {
            rerender(<Harness isOpen={false} markSeen={markSeen} />);
        });
        await act(async () => {
            vi.advanceTimersByTime(5000);
        });

        expect(markSeen).not.toHaveBeenCalled();
    });

    it('marks each boop once per open and tries again after reopening', async () => {
        seedRows();
        // 标记失败：行仍然是未读，store 里的行会继续变。
        const markSeen = vi.fn(async () => undefined);
        const { rerender } = render(<Harness isOpen markSeen={markSeen} />);

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_invite_new', type: 'invite' }),
                    'usr_me'
                );
        });
        await act(async () => {
            vi.advanceTimersByTime(1000);
        });
        expect(markedIds(markSeen)).toEqual(['notif_boop_unseen']);

        await act(async () => {
            rerender(<Harness isOpen={false} markSeen={markSeen} />);
        });
        await act(async () => {
            rerender(<Harness isOpen markSeen={markSeen} />);
        });

        expect(markedIds(markSeen)).toEqual([
            'notif_boop_unseen',
            'notif_boop_unseen'
        ]);
    });

    it('leaves the boops unread while the window is hidden', async () => {
        setDocumentHidden(true);
        const markSeen = vi.fn(async () => undefined);
        renderHook(() => useBoopAutoRead(true, markSeen));

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_boop_hidden', type: 'boop' }),
                    'usr_me'
                );
        });
        await act(async () => {
            vi.advanceTimersByTime(5000);
        });

        expect(markSeen).not.toHaveBeenCalled();
    });

    it('marks the boops as read as soon as the window becomes visible again', async () => {
        setDocumentHidden(true);
        const markSeen = vi.fn(async () => undefined);
        renderHook(() => useBoopAutoRead(true, markSeen));

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_boop_hidden', type: 'boop' }),
                    'usr_me'
                );
        });
        await act(async () => {
            vi.advanceTimersByTime(5000);
        });
        expect(markSeen).not.toHaveBeenCalled();

        await act(async () => {
            setDocumentHidden(false);
            document.dispatchEvent(new Event('visibilitychange'));
        });

        // 隐藏期间不记进 attempted：重新可见时照常标记。
        expect(markedIds(markSeen)).toEqual(['notif_boop_hidden']);
    });

    it('still marks the unread boops right away while the window is visible', async () => {
        seedRows();
        const markSeen = vi.fn(async () => undefined);

        await act(async () => {
            renderHook(() => useBoopAutoRead(true, markSeen));
        });

        expect(markedIds(markSeen)).toEqual(['notif_boop_unseen']);
    });

    it('stops listening for visibility changes once the panel closes', async () => {
        setDocumentHidden(true);
        const markSeen = vi.fn(async () => undefined);
        const { rerender } = renderHook(
            ({ isOpen }: { isOpen: boolean }) =>
                useBoopAutoRead(isOpen, markSeen),
            { initialProps: { isOpen: true } }
        );

        await act(async () => {
            useVrcNotificationStore
                .getState()
                .upsertNotification(
                    row({ id: 'notif_boop_hidden', type: 'boop' }),
                    'usr_me'
                );
        });
        await act(async () => {
            rerender({ isOpen: false });
        });
        await act(async () => {
            setDocumentHidden(false);
            document.dispatchEvent(new Event('visibilitychange'));
        });

        expect(markSeen).not.toHaveBeenCalled();
    });
});
