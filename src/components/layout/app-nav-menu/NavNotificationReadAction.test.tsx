// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    selectCanMarkAllSeen,
    useVrcNotificationStore
} from '@/state/vrcNotificationStore';

import { NavNotificationReadAction } from './NavNotificationReadAction';

function actionButton(container: HTMLElement) {
    return container.querySelector<HTMLButtonElement>(
        '[data-nav-notification-mark-all-read]'
    );
}

function spinnerIn(container: HTMLElement) {
    return actionButton(container)?.querySelector('[data-slot="spinner"]');
}

/** 已读 + 最近 + 可忽略：只喂 recentDismissibleCount，不该让按钮常驻。 */
const RECENT_READ_ROW = {
    id: 'notif_recent_read',
    type: 'invite',
    seen: true,
    createdAt: new Date().toISOString(),
    responses: [{ type: 'delete', text: 'Decline' }]
};

describe('NavNotificationReadAction', () => {
    beforeEach(() => {
        const store = useVrcNotificationStore.getState();
        store.reset();
        store.setViewScope({ kind: 'all' });
        // reset 不清后端未读镜像（切账号时不能灰掉），测试里要显式清零。
        store.setBackendUnreadCounts({});
    });

    afterEach(() => {
        cleanup();
    });

    it('renders nothing when there is nothing unread', () => {
        const { container } = render(
            <NavNotificationReadAction onMarkAllRead={vi.fn()} />
        );

        expect(actionButton(container)).toBeNull();
    });

    it('shows up when the backend still reports unread rows', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });

        const { container } = render(
            <NavNotificationReadAction onMarkAllRead={vi.fn()} />
        );

        expect(actionButton(container)).toBeTruthy();
    });

    it('stays hidden when only already-read dismissible rows are recent', () => {
        // 用户反馈的根因：可忽略的已读行让按钮常驻，点了也没变化。
        useVrcNotificationStore
            .getState()
            .setLoadedRowsForOwner('usr_me', [RECENT_READ_ROW], null, 500);
        const state = useVrcNotificationStore.getState();
        expect(state.recentDismissibleCount).toBe(1);
        expect(selectCanMarkAllSeen(state)).toBe(true);

        const { container } = render(
            <NavNotificationReadAction onMarkAllRead={vi.fn()} />
        );

        expect(actionButton(container)).toBeNull();
    });

    it('spins and stays disabled for the whole pending run', async () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });
        let finishRun: (() => void) | undefined;
        const onMarkAllRead = vi.fn(
            () =>
                new Promise<void>((resolve) => {
                    finishRun = resolve;
                })
        );
        const { container } = render(
            <NavNotificationReadAction onMarkAllRead={onMarkAllRead} />
        );

        fireEvent.click(actionButton(container)!);

        // 收集行阶段 store 的 progress 仍是 null：转圈只能来自本地 pending。
        expect(
            useVrcNotificationStore.getState().markAllSeenProgress
        ).toBeNull();
        await waitFor(() => {
            expect(actionButton(container)?.hasAttribute('disabled')).toBe(
                true
            );
        });
        expect(spinnerIn(container)).toBeTruthy();
        expect(onMarkAllRead).toHaveBeenCalledTimes(1);

        await act(async () => {
            finishRun?.();
        });

        await waitFor(
            () => {
                expect(spinnerIn(container)).toBeNull();
            },
            { timeout: 3000 }
        );
        expect(actionButton(container)?.hasAttribute('disabled')).toBe(false);
    });

    it('keeps the spinner on screen for the minimum duration when the run returns at once', async () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });
        const onMarkAllRead = vi.fn(() => Promise.resolve());
        const { container } = render(
            <NavNotificationReadAction onMarkAllRead={onMarkAllRead} />
        );
        const startedAt = Date.now();

        fireEvent.click(actionButton(container)!);

        expect(spinnerIn(container)).toBeTruthy();

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 300));
        });
        expect(spinnerIn(container)).toBeTruthy();

        await waitFor(
            () => {
                expect(spinnerIn(container)).toBeNull();
            },
            { timeout: 3000 }
        );
        expect(Date.now() - startedAt).toBeGreaterThanOrEqual(550);
    });

    it('keeps spinning until the run ends even when the unread rows are already gone', async () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });
        const onMarkAllRead = vi.fn(async () => {
            useVrcNotificationStore.getState().setBackendUnreadCounts({});
        });
        const { container } = render(
            <NavNotificationReadAction onMarkAllRead={onMarkAllRead} />
        );

        await act(async () => {
            fireEvent.click(actionButton(container)!);
        });

        expect(spinnerIn(container)).toBeTruthy();

        await waitFor(
            () => {
                expect(actionButton(container)).toBeNull();
            },
            { timeout: 3000 }
        );
    });

    it('dims by default and brightens on row or button hover', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });
        const { container, rerender } = render(
            <NavNotificationReadAction onMarkAllRead={vi.fn()} />
        );

        const topLevel = actionButton(container)!;
        expect(topLevel.className).toContain('text-sidebar-foreground/60');
        // 基类的提亮变体不能被压暗的默认色挤掉。
        expect(topLevel.className).toContain(
            'hover:text-sidebar-accent-foreground'
        );
        expect(topLevel.className).toContain(
            'peer-hover/menu-button:text-sidebar-accent-foreground'
        );
        expect(topLevel.className.split(/\s+/)).not.toContain(
            'text-sidebar-foreground'
        );

        rerender(<NavNotificationReadAction compact onMarkAllRead={vi.fn()} />);

        const compactButton = actionButton(container)!;
        expect(compactButton.className).toContain('text-sidebar-foreground/60');
        expect(compactButton.className).toContain(
            'group-hover/menu-sub-item:text-sidebar-accent-foreground'
        );
        expect(compactButton.className).toContain(
            'hover:text-sidebar-accent-foreground'
        );
    });
});
