// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-i18next')>();
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string, options?: Record<string, unknown>) =>
                options && 'count' in options
                    ? `${key}:${String(options.count)}`
                    : key,
            i18n: { language: 'en', changeLanguage: () => Promise.resolve() },
            ready: true
        })
    };
});

const registryMocks = vi.hoisted(() => ({
    ensureAccountRegistryLoaded: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    refreshAccountSyncStates: vi.fn(() => Promise.resolve()),
    startAccountSyncStatusWatch: vi.fn(() => () => {})
}));

vi.mock('@/services/accountRegistryService', () => registryMocks);

// 单账号实时通道开关：按 (userId, enabled) 记录调用，默认关。
const realtimeMocks = vi.hoisted(() => ({
    readAccountRealtimeEnabled: vi.fn((_userId: string) =>
        Promise.resolve(false)
    ),
    writeAccountRealtimeEnabled: vi.fn((_userId: string, enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

vi.mock('@/services/accountRealtimeService', () => realtimeMocks);

// 「多账号模式」总开关：默认开；写失败用于回滚用例。
const multiAccountMocks = vi.hoisted(() => ({
    ensureMultiAccountSettingsLoaded: vi.fn(() => Promise.resolve()),
    readMultiAccountEnabled: vi.fn(() => Promise.resolve(true)),
    writeMultiAccountEnabled: vi.fn((enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

vi.mock('@/services/multiAccountSettingsService', () => multiAccountMocks);

import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { SettingsAccountsCard } from './SettingsAccountsCard';

function record(
    userId: string,
    overrides: Partial<AccountRecord> = {}
): AccountRecord {
    return {
        userId,
        displayName: userId.toUpperCase(),
        username: userId,
        avatarUrl: null,
        session: userId === 'usr_self' ? 'active' : 'offline',
        friendCount: 12,
        feedCount: 340,
        unreadNotificationCount: 3,
        ...overrides
    };
}

function seedRegistry(accounts: AccountRecord[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts,
        identities: accounts.map((account, index) => ({
            userId: account.userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: account.displayName.slice(0, 2).toUpperCase(),
            abbreviationKind: 'latin' as const
        })),
        order: accounts.map((account) => account.userId)
    });
}

describe('SettingsAccountsCard', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        realtimeMocks.readAccountRealtimeEnabled.mockImplementation(() =>
            Promise.resolve(false)
        );
        realtimeMocks.writeAccountRealtimeEnabled.mockImplementation(
            (_userId: string, enabled: boolean) => Promise.resolve(enabled)
        );
        multiAccountMocks.writeMultiAccountEnabled.mockImplementation(
            (enabled: boolean) => Promise.resolve(enabled)
        );
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useAccountRealtimeStore.getState().resetAccountRealtime();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        useAccountScopeStore.getState().restoreMergedView();
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useAccountRealtimeStore.getState().resetAccountRealtime();
    });

    it('lists every account with its local data summary', () => {
        seedRegistry([
            record('usr_self'),
            record('usr_other', {
                friendCount: 0,
                feedCount: 5,
                unreadNotificationCount: null
            })
        ]);

        const { container } = render(<SettingsAccountsCard />);

        const rows = container.querySelectorAll('[data-settings-account-row]');
        expect(rows).toHaveLength(2);
        expect(rows[0]?.textContent).toContain('USR_SELF');
        expect(rows[0]?.textContent).toContain('accounts.summary.friends:12');
        expect(rows[0]?.textContent).toContain('accounts.summary.feed:340');
        expect(rows[0]?.textContent).toContain('accounts.summary.unread:3');
        expect(rows[1]?.textContent).toContain('accounts.summary.unread:—');
    });

    it('focuses an account and restores the merged view', () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);

        // 每个账号一行；桩 t 不做插值，按行取按钮。
        const row = container.querySelector(
            '[data-settings-account-row="usr_other"]'
        );
        fireEvent.click(
            within(row as HTMLElement).getByRole('button', {
                name: 'accounts.focus_account'
            })
        );
        expect(useAccountScopeStore.getState().focusedUserId).toBe('usr_other');

        fireEvent.click(
            screen.getByRole('button', { name: 'accounts.restore_merged' })
        );
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    it('shows the empty state without accounts and reloads on demand', () => {
        seedRegistry([]);
        render(<SettingsAccountsCard />);

        expect(screen.getByText('accounts.settings.empty')).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', { name: 'accounts.settings.refresh' })
        );
        expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
    });

    it('shows a realtime switch on every account row (session account included)', async () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);

        // 所有账号平级：会话账号（usr_self）也有「在线」开关。
        const selfToggle = container.querySelector<HTMLElement>(
            '[data-settings-account-realtime="usr_self"]'
        );
        const toggle = container.querySelector<HTMLElement>(
            '[data-settings-account-realtime="usr_other"]'
        );
        expect(selfToggle).not.toBeNull();
        expect(toggle).not.toBeNull();
        // 行挂载时读一次 Rust 侧配置；默认关。
        await waitFor(() => {
            expect(
                realtimeMocks.readAccountRealtimeEnabled
            ).toHaveBeenCalledWith('usr_other');
        });
        expect(toggle?.getAttribute('data-checked')).toBeNull();

        // 手动刷新账号列表时各行重新读一次（两行 → 初始 2 次，刷新后累计 4 次）。
        fireEvent.click(
            screen.getByRole('button', { name: 'accounts.settings.refresh' })
        );
        await waitFor(() => {
            expect(
                realtimeMocks.readAccountRealtimeEnabled
            ).toHaveBeenCalledTimes(4);
        });
    });

    it('turns the realtime channel on for an inactive account', async () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);
        const toggle = container.querySelector<HTMLElement>(
            '[data-settings-account-realtime="usr_other"]'
        ) as HTMLElement;
        await waitFor(() => {
            expect(
                realtimeMocks.readAccountRealtimeEnabled
            ).toHaveBeenCalledWith('usr_other');
        });

        fireEvent.click(toggle);

        await waitFor(() => {
            expect(
                realtimeMocks.writeAccountRealtimeEnabled
            ).toHaveBeenCalledWith('usr_other', true);
        });
        await waitFor(() => {
            expect(toggle.getAttribute('data-checked')).not.toBeNull();
        });
        // 开关落库后立刻对齐一次同步态（realtime / idle）。
        expect(registryMocks.refreshAccountSyncStates).toHaveBeenCalled();
    });

    it('rolls the realtime switch back when the Rust side rejects the change', async () => {
        realtimeMocks.writeAccountRealtimeEnabled.mockRejectedValue(
            new Error('boom')
        );
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);
        const toggle = container.querySelector<HTMLElement>(
            '[data-settings-account-realtime="usr_other"]'
        ) as HTMLElement;
        await waitFor(() => {
            expect(
                realtimeMocks.readAccountRealtimeEnabled
            ).toHaveBeenCalledWith('usr_other');
        });

        fireEvent.click(toggle);

        await waitFor(() => {
            expect(
                realtimeMocks.writeAccountRealtimeEnabled
            ).toHaveBeenCalled();
        });
        // 写入失败回滚到切换前的值（关）。
        await waitFor(() => {
            expect(toggle.getAttribute('data-checked')).toBeNull();
        });
    });

    // —— 任务 5：「多账号模式」总开关 + 列表降级 ——
    it('shows the multi-account master switch on top, on by default', () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);

        const toggle = container.querySelector<HTMLElement>(
            '[data-settings-multi-account]'
        );
        expect(toggle).not.toBeNull();
        expect(toggle?.getAttribute('data-checked')).not.toBeNull();
        expect(
            screen.getByText('accounts.settings.master_toggle_description')
        ).toBeTruthy();
        // 多账号 UI 可见：聚焦动作与「在线」开关都在。
        expect(
            screen.getAllByRole('button', { name: 'accounts.focus_account' })
        ).toHaveLength(2);
        expect(
            container.querySelector(
                '[data-settings-account-realtime="usr_other"]'
            )
        ).not.toBeNull();
    });

    it('turning the master switch off degrades the list and clears focus', async () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        const { container } = render(<SettingsAccountsCard />);
        expect(
            screen.getByRole('button', { name: 'accounts.restore_merged' })
        ).toBeTruthy();

        const toggle = container.querySelector<HTMLElement>(
            '[data-settings-multi-account]'
        ) as HTMLElement;
        fireEvent.click(toggle);

        await waitFor(() => {
            expect(
                multiAccountMocks.writeMultiAccountEnabled
            ).toHaveBeenCalledWith(false);
        });
        // store 镜像关闭，聚焦被清掉。
        expect(useMultiAccountStore.getState().enabled).toBe(false);
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
        // 列表降级：没有聚焦按钮、没有「在线」开关、头像退回无色环。
        expect(
            screen.queryByRole('button', { name: 'accounts.focus_account' })
        ).toBeNull();
        expect(
            screen.queryByRole('button', { name: 'accounts.restore_merged' })
        ).toBeNull();
        expect(
            container.querySelector('[data-settings-account-realtime]')
        ).toBeNull();
        expect(
            container
                .querySelector('[data-account-avatar]')
                ?.getAttribute('style')
        ).toContain('0 0 0 1px var(--stroke-default)');
        // 账号行本身仍然列出（管理入口不消失）。
        expect(
            container.querySelectorAll('[data-settings-account-row]')
        ).toHaveLength(2);
        expect(
            screen.getByText('accounts.settings.master_toggle_disabled_hint')
        ).toBeTruthy();
    });

    it('rolls the master switch back when the write fails', async () => {
        multiAccountMocks.writeMultiAccountEnabled.mockRejectedValue(
            new Error('boom')
        );
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);
        const toggle = container.querySelector<HTMLElement>(
            '[data-settings-multi-account]'
        ) as HTMLElement;

        fireEvent.click(toggle);

        await waitFor(() => {
            expect(
                multiAccountMocks.writeMultiAccountEnabled
            ).toHaveBeenCalled();
        });
        await waitFor(() => {
            expect(useMultiAccountStore.getState().enabled).toBe(true);
        });
        expect(
            screen.getByText('accounts.settings.master_toggle_description')
        ).toBeTruthy();
    });

    // —— 任务 ①：与标题栏头像右键菜单共用同一份「在线」状态 ——
    it('shares the online state with the title bar context menu', async () => {
        // 菜单已把该账号切到在线：设置页开关读同一份 store。
        useAccountRealtimeStore.getState().setEnabled('usr_other', true);
        realtimeMocks.readAccountRealtimeEnabled.mockImplementation(() =>
            Promise.resolve(false)
        );
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);

        const toggle = container.querySelector<HTMLElement>(
            '[data-settings-account-realtime="usr_other"]'
        );
        expect(toggle?.getAttribute('data-checked')).not.toBeNull();

        // 在设置页关掉它 → store 同步（右键菜单随即显示「设为在线」）。
        fireEvent.click(toggle as HTMLElement);
        await waitFor(() => {
            expect(
                realtimeMocks.writeAccountRealtimeEnabled
            ).toHaveBeenCalledWith('usr_other', false);
        });
        await waitFor(() => {
            expect(
                useAccountRealtimeStore.getState().enabledByUserId.usr_other
            ).toBe(false);
        });
    });

    // —— 任务 ③：「默认账号」概念已移除 ——
    it('no longer renders any default-account entry or badge', () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);

        expect(container.innerHTML).not.toContain('accounts.set_default');
        expect(
            screen.queryByRole('button', { name: 'accounts.set_default' })
        ).toBeNull();
        // 账号行只保留头像 / 摘要 / 「在线」开关 / 聚焦动作，没有任何默认标记。
        const row = container.querySelector(
            '[data-settings-account-row="usr_other"]'
        );
        expect(row?.textContent).not.toContain('default');
        // 总开关行带深链锚点（任务 ④：「账号设置…」跳转后定位到账号卡）。
        expect(
            container.querySelector(
                '[data-setting-id="social.accounts.multi-account"]'
            )
        ).not.toBeNull();
    });
});
