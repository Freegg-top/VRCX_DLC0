// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const registryMocks = vi.hoisted(() => ({
    ensureAccountRegistryLoaded: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    refreshAccountSyncStates: vi.fn(() => Promise.resolve()),
    startAccountSyncStatusWatch: vi.fn(() => () => {})
}));
vi.mock('@/services/accountRegistryService', () => registryMocks);

vi.mock('@/services/multiAccountSettingsService', () => ({
    ensureMultiAccountSettingsLoaded: vi.fn(() => Promise.resolve()),
    readMultiAccountEnabled: vi.fn(() => Promise.resolve(true)),
    writeMultiAccountEnabled: vi.fn((enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

const presenceMocks = vi.hoisted(() => {
    let snapshot: Record<string, unknown> = {};
    return {
        startAccountPresenceWatch: vi.fn(() => () => {}),
        subscribeAccountPresences: () => () => {},
        getAccountPresenceSnapshot: () => snapshot,
        setRows(rows: Record<string, unknown>[]) {
            snapshot = Object.fromEntries(
                rows.map((row) => [row.ownerUserId as string, row])
            );
        },
        reset() {
            snapshot = {};
        }
    };
});
vi.mock('@/services/accountPresenceService', () => presenceMocks);

// 通知动作：只替换这两个入口，其余导出保持原样（模块图里还有别的调用方）。
const notificationActionMocks = vi.hoisted(() => ({
    openVrcNotificationCenter: vi.fn(),
    markAllNotificationsSeenWithFeedback: vi.fn(() => Promise.resolve())
}));
vi.mock('@/services/vrcNotificationService', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('@/services/vrcNotificationService')
    >()),
    openVrcNotificationCenter: notificationActionMocks.openVrcNotificationCenter
}));
vi.mock(
    '@/services/notificationMarkAllSeenService',
    async (importOriginal) => ({
        ...(await importOriginal<
            typeof import('@/services/notificationMarkAllSeenService')
        >()),
        markAllNotificationsSeenWithFeedback:
            notificationActionMocks.markAllNotificationsSeenWithFeedback
    })
);

import { useAggregateIdentityPanelStore } from '@/components/accounts/aggregateIdentityPanelStore';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { usePreferencesStore } from '@/state/preferencesStore';

import {
    AggregateIdentityPanel,
    aggregateMemberKey
} from './AggregateIdentityPanel';

function record(
    userId: string,
    overrides: Partial<AccountRecord> = {}
): AccountRecord {
    return {
        userId,
        displayName: userId.toUpperCase(),
        username: userId,
        avatarUrl: null,
        session: 'active',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        ...overrides
    };
}

function seedRegistry(accounts: AccountRecord[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts,
        identities: accounts.map((account, index) => ({
            userId: account.userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: account.displayName.slice(0, 2),
            abbreviationKind: 'latin' as const
        })),
        order: accounts.map((account) => account.userId)
    });
}

describe('AggregateIdentityPanel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        presenceMocks.reset();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useAccountScopeStore.getState().restoreMergedView();
        useAggregateIdentityPanelStore.getState().setOpen(false);
        // 聚合动效冻结：断言可复现。
        usePreferencesStore.setState({ reducedMotionAndBlur: true });
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useAggregateIdentityPanelStore.getState().setOpen(false);
        usePreferencesStore.setState({ reducedMotionAndBlur: false });
    });

    it('renders nothing while closed', () => {
        seedRegistry([record('usr_a'), record('usr_b')]);
        const { container } = render(<AggregateIdentityPanel />);
        expect(
            container.querySelector('[data-aggregate-identity-panel]')
        ).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('lists every account as mark + real name, with no masking stream', () => {
        seedRegistry([
            record('usr_a', { displayName: 'Alice', username: 'alice' }),
            record('usr_b', { displayName: 'Bob', username: 'bob' })
        ]);
        useAggregateIdentityPanelStore.getState().setOpen(true);

        const { container } = render(<AggregateIdentityPanel />);
        const dialog = screen.getByRole('dialog');
        // 面板内容走 portal：节点查询统一在 document.body 上做。
        const panel = document.body;

        expect(dialog.textContent).toContain('accounts.aggregate.panel.title');
        expect(dialog.textContent).toContain(
            'accounts.aggregate.panel.subtitle'
        );
        // 每行一枚标识 + 一个真实显示名。
        expect(
            panel.querySelectorAll('[data-account-mark-variant]')
        ).toHaveLength(2);
        const rows = panel.querySelectorAll('[data-aggregate-member]');
        expect(rows).toHaveLength(2);
        expect(rows[0].textContent).toContain('Alice');
        expect(rows[1].textContent).toContain('Bob');
        // 标题下是全部账号的显示名。
        expect(dialog.textContent).toContain('Alice · Bob');
        // 变动字符流整体下线。
        expect(panel.querySelectorAll('[data-aggregate-stream]')).toHaveLength(
            0
        );
        // 显示名优先于用户名；真实 ID 仍不进 DOM（data 属性只放哈希）。
        const html = document.body.innerHTML;
        expect(html).not.toContain('alice');
        expect(html).not.toContain('bob');
        expect(html).not.toContain('usr_a');
        expect(html).not.toContain('usr_b');
        expect(container.innerHTML).toBe('');
    });

    it('falls back to username and then user id when the display name is empty', () => {
        seedRegistry([
            record('usr_a', { displayName: '', username: 'alice' }),
            record('usr_b', { displayName: '', username: '' })
        ]);
        useAggregateIdentityPanelStore.getState().setOpen(true);

        render(<AggregateIdentityPanel />);
        const panel = document.body;
        const rows = panel.querySelectorAll('[data-aggregate-member]');

        expect(rows[0].textContent).toContain('alice');
        expect(rows[1].textContent).toContain('usr_b');
        expect(panel.querySelectorAll('[data-aggregate-stream]')).toHaveLength(
            0
        );
    });

    it('sums the merged data into the stat cells', () => {
        seedRegistry([
            record('usr_a', { feedCount: 10, unreadNotificationCount: 2 }),
            record('usr_b', { feedCount: 5, unreadNotificationCount: 3 })
        ]);
        useAggregateIdentityPanelStore.getState().setOpen(true);

        render(<AggregateIdentityPanel />);
        const dialog = screen.getByRole('dialog');

        expect(dialog.textContent).toContain(
            'accounts.aggregate.panel.stat.feed'
        );
        expect(dialog.textContent).toContain('15');
        expect(dialog.textContent).toContain('5');
    });

    it('focuses an account from its row and closes the panel', () => {
        seedRegistry([record('usr_a'), record('usr_b')]);
        useAggregateIdentityPanelStore.getState().setOpen(true);

        render(<AggregateIdentityPanel />);
        fireEvent.click(
            document.querySelector(
                `[data-aggregate-member-focus="${aggregateMemberKey('usr_b')}"]`
            ) as HTMLElement
        );

        expect(useAccountScopeStore.getState().focusedUserId).toBe('usr_b');
        expect(useAggregateIdentityPanelStore.getState().open).toBe(false);
    });

    it('stays hidden for a single account or when the master switch is off', () => {
        seedRegistry([record('usr_a')]);
        const single = render(<AggregateIdentityPanel />);
        expect(single.container.innerHTML).toBe('');
        cleanup();

        seedRegistry([record('usr_a'), record('usr_b')]);
        useMultiAccountStore.getState().setEnabled(false);
        const off = render(<AggregateIdentityPanel />);
        expect(off.container.innerHTML).toBe('');
    });

    it('opens the notification center from the unread stat cell', () => {
        seedRegistry([
            record('usr_a', { unreadNotificationCount: 2 }),
            record('usr_b', { unreadNotificationCount: 3 })
        ]);
        useAggregateIdentityPanelStore.getState().setOpen(true);

        render(<AggregateIdentityPanel />);
        const unreadCell = document.querySelector<HTMLButtonElement>(
            '[data-aggregate-stat-unread]'
        );

        expect(unreadCell).not.toBeNull();
        fireEvent.click(unreadCell as HTMLButtonElement);
        expect(
            notificationActionMocks.openVrcNotificationCenter
        ).toHaveBeenCalledTimes(1);
    });

    it('offers a visible mark-all-read action and keeps it disabled without unread rows', () => {
        seedRegistry([
            record('usr_a', { unreadNotificationCount: 2 }),
            record('usr_b', { unreadNotificationCount: 3 })
        ]);
        useAggregateIdentityPanelStore.getState().setOpen(true);

        render(<AggregateIdentityPanel />);
        const markAllRead = document.querySelector<HTMLButtonElement>(
            '[data-aggregate-mark-all-read]'
        );

        expect(markAllRead).not.toBeNull();
        expect((markAllRead as HTMLButtonElement).disabled).toBe(false);
        fireEvent.click(markAllRead as HTMLButtonElement);
        expect(
            notificationActionMocks.markAllNotificationsSeenWithFeedback
        ).toHaveBeenCalledTimes(1);

        cleanup();
        seedRegistry([record('usr_a'), record('usr_b')]);
        useAggregateIdentityPanelStore.getState().setOpen(true);
        render(<AggregateIdentityPanel />);

        expect(
            (
                document.querySelector(
                    '[data-aggregate-mark-all-read]'
                ) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });
});
