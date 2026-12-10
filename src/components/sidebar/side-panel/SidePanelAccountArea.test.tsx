// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 「账号设置…」深链：AccountCluster 的右键菜单会用到 navigate。
const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('react-router', () => ({
    useNavigate: () => navigateMock
}));

const registryMocks = vi.hoisted(() => ({
    ensureAccountRegistryLoaded: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    refreshAccountSyncStates: vi.fn(() => Promise.resolve()),
    startAccountSyncStatusWatch: vi.fn(() => () => {}),
    removeAccountFromList: vi.fn(() => Promise.resolve(true))
}));

vi.mock('@/services/accountRegistryService', () => registryMocks);

// 单账号实时通道开关：AccountCluster 的右键菜单会读它。
vi.mock('@/services/accountRealtimeService', () => ({
    readAccountRealtimeEnabled: vi.fn(() => Promise.resolve(false)),
    writeAccountRealtimeEnabled: vi.fn((_userId: string, enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

vi.mock('@/services/accountLoginService', () => ({
    loginAccount: vi.fn(() => Promise.resolve())
}));

// 「多账号模式」总开关：测试里不读配置，水合是空操作（避免触发 tauri 调用）。
vi.mock('@/services/multiAccountSettingsService', () => ({
    ensureMultiAccountSettingsLoaded: vi.fn(() => Promise.resolve()),
    readMultiAccountEnabled: vi.fn(() => Promise.resolve(true)),
    writeMultiAccountEnabled: vi.fn((enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

// 隐私锁定：独立图标按钮的行为（成功 / 失败 toast）。
const privacyLockMocks = vi.hoisted(() => ({
    requestPrivacyLock: vi.fn(() => Promise.resolve())
}));
vi.mock('@/services/privacyLockService', () => privacyLockMocks);

const toastMocks = vi.hoisted(() => ({
    add: vi.fn()
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: toastMocks.add, close: vi.fn() }
}));

// Tooltip 走 portal，测试里直接内联成 role=tooltip 便于断言文案。
vi.mock('@/ui/shadcn/tooltip', () => ({
    Tooltip: ({ children }: PropsWithChildren) => <>{children}</>,
    TooltipContent: ({ children }: PropsWithChildren) => (
        <div role="tooltip">{children}</div>
    ),
    TooltipTrigger: ({ render }: { render?: ReactNode }) => <>{render}</>
}));

import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { SidePanelAccountArea } from './SidePanelAccountArea';

function record(
    userId: string,
    overrides: Partial<AccountRecord> = {}
): AccountRecord {
    return {
        userId,
        displayName: userId.toUpperCase(),
        username: userId,
        avatarUrl: null,
        session: 'offline',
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

describe('SidePanelAccountArea', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        privacyLockMocks.requestPrivacyLock.mockImplementation(() =>
            Promise.resolve()
        );
        useAccountScopeStore.getState().restoreMergedView();
        usePreferencesStore.setState({ reducedMotionAndBlur: false });
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_a' }
        }));
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
    });

    it('renders nothing without accounts', () => {
        seedRegistry([]);
        const { container } = render(<SidePanelAccountArea />);
        expect(
            container.querySelector('[data-side-panel-account-area]')
        ).toBeNull();
    });

    it('renders the vertical account cluster in the icon rail', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        const { container } = render(<SidePanelAccountArea />);

        const area = container.querySelector('[data-side-panel-account-area]');
        // 纯竖排 + 居中：与 rail 的 tab 图标同一列。
        expect(area?.className).toContain('flex-col');
        expect(area?.className).toContain('items-center');

        const cluster = container.querySelector('[data-account-cluster]');
        expect(cluster).not.toBeNull();
        expect(cluster?.className).toContain('flex-col');
        expect(cluster?.className).toContain('items-center');
        expect(
            container.querySelectorAll('[data-account-cluster-item]')
        ).toHaveLength(2);
        // [+] 入口跟着账号区一起过来。
        expect(
            container.querySelector('[data-account-cluster-add]')
        ).not.toBeNull();
    });

    // —— 回到聚合模式：常态显示，聚合态置灰（aria-disabled 保留悬停提示） ——
    it('greys out the restore-merged button in the merged view (tooltip stays)', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        const { container } = render(<SidePanelAccountArea />);

        // 常态显示但置灰：聚合态本来就是全部账号，没有可回去的视角。
        // 不用原生 disabled（会杀 hover tooltip），用 aria-disabled 表达。
        const button = container.querySelector<HTMLButtonElement>(
            '[data-side-panel-restore-merged]'
        );
        expect(button).not.toBeNull();
        expect(button?.disabled).toBe(false);
        expect(button?.getAttribute('aria-disabled')).toBe('true');
        expect(
            screen.getByRole('button', {
                name: 'accounts.restore_merged_button'
            })
        ).toBe(button);

        // 置灰态点击无效：视角保持聚合。
        fireEvent.click(button as HTMLButtonElement);
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    it('enables the icon-only restore-merged button while focused and clears the focus on click', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        useAccountScopeStore.getState().setFocusedUserId('usr_b');

        const { container } = render(<SidePanelAccountArea />);
        const button = container.querySelector<HTMLButtonElement>(
            '[data-side-panel-restore-merged]'
        );
        expect(button).not.toBeNull();
        expect(button?.getAttribute('aria-disabled')).toBe('false');
        // 纯图标：没有任何可见文案（文案只在悬停 tooltip / 无障碍名里）。
        expect(button?.textContent).toBe('');
        expect(button?.querySelector('span')).toBeNull();
        expect(button?.querySelector('svg')).not.toBeNull();
        // 无障碍名来自 HintTooltip（悬停才出 tooltip，但名字一直在）。
        expect(
            screen.getByRole('button', {
                name: 'accounts.restore_merged_button'
            })
        ).toBe(button);

        fireEvent.click(button as HTMLButtonElement);
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    it('keeps the restore-merged button available when the master switch is off', () => {
        // 总开关关掉后视角可能还留着：按钮仍要给一条回到合流的出路。
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        useMultiAccountStore.getState().setEnabled(false);
        useAccountScopeStore.getState().setFocusedUserId('usr_b');

        const { container } = render(<SidePanelAccountArea />);
        const button = container.querySelector<HTMLButtonElement>(
            '[data-side-panel-restore-merged]'
        );
        expect(button).not.toBeNull();

        fireEvent.click(button as HTMLButtonElement);
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    // —— 隐私锁定：独立图标按钮（不再藏在「⋯」菜单里）——
    it('locks the app from a standalone icon button (no dropdown menu)', () => {
        seedRegistry([record('usr_a', { session: 'active' })]);
        const { container } = render(<SidePanelAccountArea />);

        const lockButton = container.querySelector<HTMLButtonElement>(
            '[data-side-panel-privacy-lock]'
        );
        expect(lockButton).not.toBeNull();
        // 图标按钮：没有菜单触发器，也没有「更多」入口。
        expect(lockButton?.getAttribute('aria-haspopup')).toBeNull();
        expect(lockButton?.querySelector('svg')).not.toBeNull();
        expect(
            screen.getByRole('button', {
                name: 'privacy_lock.action.lock_tooltip'
            })
        ).toBeTruthy();

        fireEvent.click(lockButton as HTMLButtonElement);
        expect(privacyLockMocks.requestPrivacyLock).toHaveBeenCalledTimes(1);
    });

    it('reports a failed lock through an error toast', async () => {
        privacyLockMocks.requestPrivacyLock.mockImplementation(() =>
            Promise.reject(new Error('boom'))
        );
        seedRegistry([record('usr_a', { session: 'active' })]);
        const { container } = render(<SidePanelAccountArea />);

        fireEvent.click(
            container.querySelector(
                '[data-side-panel-privacy-lock]'
            ) as HTMLButtonElement
        );

        await vi.waitFor(() => {
            expect(toastMocks.add).toHaveBeenCalledWith({
                type: 'error',
                title: 'boom'
            });
        });
    });

    it('falls back to the generic lock error message for non-Error rejections', async () => {
        privacyLockMocks.requestPrivacyLock.mockImplementation(() =>
            Promise.reject('nope')
        );
        seedRegistry([record('usr_a', { session: 'active' })]);
        const { container } = render(<SidePanelAccountArea />);

        fireEvent.click(
            container.querySelector(
                '[data-side-panel-privacy-lock]'
            ) as HTMLButtonElement
        );

        await vi.waitFor(() => {
            expect(toastMocks.add).toHaveBeenCalledWith({
                type: 'error',
                title: 'privacy_lock.error.failed'
            });
        });
    });
});
