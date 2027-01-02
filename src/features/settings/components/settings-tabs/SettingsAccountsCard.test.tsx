// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 示例账号的标注与切换入口只在内部测试构建（VITE_DEMO_ACCOUNT=1）里显示。
vi.hoisted(() => {
    vi.stubEnv('VITE_DEMO_ACCOUNT', '1');
});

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
    startAccountSyncStatusWatch: vi.fn(() => () => {}),
    persistAccountOrder: vi.fn((order: readonly string[]) =>
        Promise.resolve([...order])
    )
}));

vi.mock('@/services/accountRegistryService', () => registryMocks);

// 排序写回失败的提示走 toast（断言用，不渲染真实 toast 管理器）。
const toastMocks = vi.hoisted(() => ({
    add: vi.fn(() => 'toast-id'),
    close: vi.fn()
}));

vi.mock('@/services/toastService', () => ({ toast: toastMocks }));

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

const demoAccountMocks = vi.hoisted(() => ({
    enterDemoAccountWithFeedback: vi.fn(() => Promise.resolve(true)),
    exitDemoAccountWithFeedback: vi.fn(() => Promise.resolve(true))
}));

vi.mock('@/services/demoAccountService', () => demoAccountMocks);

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

/** 行高（px）：拖拽测试里给 jsdom 补上真实的行矩形。 */
const ROW_HEIGHT = 40;

/**
 * jsdom 的 getBoundingClientRect 一律返回 0×0，dnd-kit 的碰撞检测就没法算。
 * 这里按 DOM 顺序给账号行造矩形（行 i → top = i × 40）。
 */
function stubRowRects() {
    return vi
        .spyOn(Element.prototype, 'getBoundingClientRect')
        .mockImplementation(function getBoundingClientRect(this: Element) {
            const row = this.closest('[data-settings-account-row]');
            if (row?.parentElement) {
                const index = Array.from(row.parentElement.children).indexOf(
                    row
                );
                return new DOMRect(0, index * ROW_HEIGHT, 320, ROW_HEIGHT);
            }
            return new DOMRect(0, 0, 320, ROW_HEIGHT * 2);
        });
}

/** jsdom 没有 PointerEvent：用 MouseEvent 伪造（dnd-kit 只读 clientX/Y、button、isPrimary）。 */
function dispatchPointer(
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    target: EventTarget,
    clientY: number
) {
    const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        button: 0,
        clientX: 10,
        clientY
    });
    Object.defineProperty(event, 'isPrimary', { value: true });
    act(() => {
        target.dispatchEvent(event);
    });
}

function rowOrder(container: HTMLElement) {
    return Array.from(
        container.querySelectorAll('[data-settings-account-row]')
    ).map((row) => row.getAttribute('data-settings-account-row'));
}

/**
 * 模拟真实 `persistAccountOrder`：先乐观更新注册表镜像的 order，再异步落库。
 * 失败用例单独覆盖成 reject（不碰 store，模拟「写配置失败 + 服务侧回滚」）。
 */
function applyOrderToRegistry(order: readonly string[]) {
    const registry = useAccountRegistryStore.getState();
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: registry.accounts,
        identities: registry.identities,
        order: [...order],
        activeSessionUserId: registry.activeSessionUserId
    });
    return Promise.resolve([...order]);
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
        registryMocks.persistAccountOrder.mockImplementation(
            (order: readonly string[]) => applyOrderToRegistry(order)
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

    it('labels the demo account and offers a direct demo switch', () => {
        demoAccountMocks.enterDemoAccountWithFeedback.mockClear();
        seedRegistry([
            record('usr_self'),
            record('usr_demo_0001', {
                displayName: '示例用户 · 星野',
                username: 'demo_user'
            })
        ]);
        const { container } = render(<SettingsAccountsCard />);

        const row = container.querySelector(
            '[data-settings-account-row="usr_demo_0001"]'
        ) as HTMLElement;
        expect(row.textContent).toContain('accounts.demo.badge');
        // 示例账号不连真实实时通道：不出在线开关。
        expect(
            row.querySelector(
                '[data-settings-account-realtime="usr_demo_0001"]'
            )
        ).toBeNull();
        const switchButton = row.querySelector(
            '[data-settings-account-demo-switch="usr_demo_0001"]'
        ) as HTMLButtonElement | null;
        expect(switchButton).not.toBeNull();
        fireEvent.click(switchButton as HTMLButtonElement);
        expect(
            demoAccountMocks.enterDemoAccountWithFeedback
        ).toHaveBeenCalledTimes(1);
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

    // —— 账号顺序：拖拽 / 键盘排序 ——
    it('renders a drag handle on every row when two or more accounts are saved', () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);

        expect(
            container.querySelectorAll('[data-settings-account-handle]')
        ).toHaveLength(2);
        expect(
            container
                .querySelector('[data-settings-account-handle="usr_self"]')
                ?.getAttribute('aria-label')
        ).toBe('accounts.settings.reorder_handle');
        // 现有功能不回退：在线开关 / 聚焦动作仍在。
        expect(
            container.querySelector(
                '[data-settings-account-realtime="usr_other"]'
            )
        ).not.toBeNull();
        expect(
            screen.getAllByRole('button', { name: 'accounts.focus_account' })
        ).toHaveLength(2);
    });

    it('hides the drag handle when only one account is saved', () => {
        seedRegistry([record('usr_self')]);
        const { container } = render(<SettingsAccountsCard />);

        expect(
            container.querySelector('[data-settings-account-handle]')
        ).toBeNull();
        expect(registryMocks.persistAccountOrder).not.toHaveBeenCalled();
    });

    it('hides the drag handle when the multi-account master switch is off', () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        useMultiAccountStore.getState().setEnabled(false);
        const { container } = render(<SettingsAccountsCard />);

        expect(
            container.querySelector('[data-settings-account-handle]')
        ).toBeNull();
        // 列表保持现状：账号行照常列出。
        expect(rowOrder(container)).toEqual(['usr_self', 'usr_other']);
    });

    it('moves an account down / up with the keyboard and persists the order', async () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);
        const handle = container.querySelector<HTMLElement>(
            '[data-settings-account-handle="usr_self"]'
        ) as HTMLElement;

        fireEvent.keyDown(handle, { key: 'ArrowDown' });

        // 列表立刻按新顺序渲染，焦点仍停在被移动账号的手柄上。
        expect(rowOrder(container)).toEqual(['usr_other', 'usr_self']);
        expect(document.activeElement).toBe(handle);
        await waitFor(() => {
            expect(registryMocks.persistAccountOrder).toHaveBeenCalledWith([
                'usr_other',
                'usr_self'
            ]);
        });

        fireEvent.keyDown(handle, { key: 'ArrowUp' });

        expect(rowOrder(container)).toEqual(['usr_self', 'usr_other']);
        await waitFor(() => {
            expect(registryMocks.persistAccountOrder).toHaveBeenLastCalledWith([
                'usr_self',
                'usr_other'
            ]);
        });
        // 写回完成后顺序保持（注册表镜像已是新顺序）。
        await waitFor(() => {
            expect(rowOrder(container)).toEqual(['usr_self', 'usr_other']);
        });
    });

    it('ignores keyboard moves that would leave the list', () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);
        const handle = container.querySelector<HTMLElement>(
            '[data-settings-account-handle="usr_self"]'
        ) as HTMLElement;

        fireEvent.keyDown(handle, { key: 'ArrowUp' });

        expect(registryMocks.persistAccountOrder).not.toHaveBeenCalled();
        expect(rowOrder(container)).toEqual(['usr_self', 'usr_other']);
    });

    it('persists the new order after a pointer drag', async () => {
        seedRegistry([record('usr_self'), record('usr_other')]);
        const rects = stubRowRects();
        try {
            const { container } = render(<SettingsAccountsCard />);
            const handle = container.querySelector<HTMLElement>(
                '[data-settings-account-handle="usr_self"]'
            ) as HTMLElement;

            dispatchPointer('pointerdown', handle, 10);
            // 超过 6px 激活阈值后开始拖拽，再把第一行拖到第二行的位置。
            dispatchPointer('pointermove', document, 20);
            dispatchPointer('pointermove', document, 60);
            dispatchPointer('pointerup', document, 60);

            await waitFor(() => {
                expect(registryMocks.persistAccountOrder).toHaveBeenCalledWith([
                    'usr_other',
                    'usr_self'
                ]);
            });
            // 写回完成后顺序保持。
            await waitFor(() => {
                expect(rowOrder(container)).toEqual(['usr_other', 'usr_self']);
            });
        } finally {
            rects.mockRestore();
        }
    });

    it('rolls the list back and shows a readable error when the write fails', async () => {
        registryMocks.persistAccountOrder.mockRejectedValue(new Error('boom'));
        seedRegistry([record('usr_self'), record('usr_other')]);
        const { container } = render(<SettingsAccountsCard />);
        const handle = container.querySelector<HTMLElement>(
            '[data-settings-account-handle="usr_self"]'
        ) as HTMLElement;

        fireEvent.keyDown(handle, { key: 'ArrowDown' });
        expect(rowOrder(container)).toEqual(['usr_other', 'usr_self']);

        await waitFor(() => {
            expect(toastMocks.add).toHaveBeenCalledWith({
                type: 'error',
                title: 'accounts.settings.reorder_failed'
            });
        });
        // 写回失败 → 回到原顺序（不静默停留在「看起来排好了」的状态）。
        await waitFor(() => {
            expect(rowOrder(container)).toEqual(['usr_self', 'usr_other']);
        });
        // 手柄仍可用（写回失败不锁死排序）。
        expect(handle.hasAttribute('disabled')).toBe(false);
    });
});
