// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 「账号设置…」跳转断言用：记录 navigate 的目标路由。
const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('react-router', () => ({
    useNavigate: () => navigateMock
}));

const registryMocks = vi.hoisted(() => ({
    ensureAccountRegistryLoaded: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    refreshAccountSyncStates: vi.fn(() => Promise.resolve()),
    loadFriendRosterIndex: vi.fn(() =>
        Promise.resolve(new Map<string, string[]>())
    ),
    startAccountSyncStatusWatch: vi.fn(() => () => {}),
    removeAccountFromList: vi.fn(() => Promise.resolve(true))
}));

vi.mock('@/services/accountRegistryService', () => registryMocks);

// 「设为离线 / 设为在线」落库后立刻对齐的另外两条链路（测试里不打真实 IPC）。
const presenceMocks = vi.hoisted(() => ({
    refreshAccountPresences: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/accountPresenceService', () => presenceMocks);

const sessionMocks = vi.hoisted(() => ({
    ensureRuntimeSessionStateLoaded: vi.fn(() => Promise.resolve()),
    refreshRuntimeSessionState: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/runtimeSessionStateService', () => sessionMocks);

// 单账号实时通道开关：默认关，按 (userId, enabled) 记录写入。
const realtimeMocks = vi.hoisted(() => ({
    readAccountRealtimeEnabled: vi.fn((_userId: string) =>
        Promise.resolve(false)
    ),
    writeAccountRealtimeEnabled: vi.fn((_userId: string, enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

vi.mock('@/services/accountRealtimeService', () => realtimeMocks);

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

// Tooltip 走 portal，测试里直接内联成 role=tooltip 便于断言文案；side 落到
// data-side 上，rail 贴右缘时必须往左弹。
vi.mock('@/ui/shadcn/tooltip', () => ({
    Tooltip: ({ children }: PropsWithChildren) => <>{children}</>,
    TooltipContent: ({
        children,
        side
    }: PropsWithChildren<{ side?: string }>) => (
        <div role="tooltip" data-side={side}>
            {children}
        </div>
    ),
    TooltipTrigger: ({ render }: { render?: ReactNode }) => <>{render}</>
}));

import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { AccountCluster } from './AccountCluster';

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

// 抹平 Base UI 自动生成的元素 id，让两次渲染的 HTML 可以逐字节对比。
function normalizeAutoIds(html: string) {
    return html
        .replace(/base-ui-_r_[^"]*_/g, 'base-ui-autoid')
        .replace(/data-rootownerid="_r_[^"]*_"/g, 'data-rootownerid="autoid"');
}

describe('AccountCluster', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        realtimeMocks.readAccountRealtimeEnabled.mockImplementation(() =>
            Promise.resolve(false)
        );
        realtimeMocks.writeAccountRealtimeEnabled.mockImplementation(
            (_userId: string, enabled: boolean) => Promise.resolve(enabled)
        );
        useAccountScopeStore.getState().restoreMergedView();
        usePreferencesStore.setState({ reducedMotionAndBlur: false });
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useAccountRealtimeStore.getState().resetAccountRealtime();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_a' }
        }));
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useAccountRealtimeStore.getState().resetAccountRealtime();
    });

    it('renders nothing without accounts', () => {
        seedRegistry([]);
        const { container } = render(<AccountCluster />);
        expect(container.querySelector('[data-account-cluster]')).toBeNull();
    });

    it('drops the colour ring for a single account', () => {
        seedRegistry([record('usr_a', { session: 'active' })]);
        const { container } = render(<AccountCluster />);

        const avatar = container.querySelector('[data-account-avatar]');
        expect(avatar).not.toBeNull();
        expect(avatar?.getAttribute('style')).toContain(
            '0 0 0 1px var(--stroke-default)'
        );
        expect(avatar?.getAttribute('style')).not.toContain(
            'var(--account-slot-'
        );
    });

    // —— 侧栏竖排形态（账号区已从标题栏迁到右侧栏最右边的图标栏 rail）——
    it('stacks the avatars vertically at 28px', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        const { container } = render(<AccountCluster />);

        const cluster = container.querySelector('[data-account-cluster]');
        expect(cluster?.className).toContain('flex-col');
        // rail 里整列居中。
        expect(cluster?.className).toContain('items-center');
        expect(cluster?.className).not.toContain('items-start');
        // 间距 12px：聚焦头像呼吸峰值（36px × 1.08）与相邻头像（34px）净空 ≥ 2px。
        expect(cluster?.className).toContain('gap-3');

        const avatars = container.querySelectorAll('[data-account-avatar]');
        expect(avatars).toHaveLength(2);
        for (const avatar of avatars) {
            expect(avatar.getAttribute('style')).toContain('width: 28px');
            expect(avatar.getAttribute('style')).toContain('height: 28px');
        }
        // 头像按钮与 [+] 同为 28px（size-7）。
        const first = container.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_a"]'
        );
        expect(first?.className).toContain('size-7');
        expect(
            container.querySelector('[data-account-cluster-add]')?.className
        ).toContain('size-7');
    });

    it('opens every tooltip to the left (the rail sits on the window edge)', () => {
        seedRegistry([
            record('usr_a', { session: 'active' }),
            record('usr_b'),
            record('usr_c'),
            record('usr_d'),
            record('usr_e')
        ]);
        render(<AccountCluster />);

        const tooltips = screen.getAllByRole('tooltip');
        // 4 个头像 + 溢出 +N + [+] 共 6 个 tooltip。
        expect(tooltips).toHaveLength(6);
        for (const tooltip of tooltips) {
            expect(tooltip.getAttribute('data-side')).toBe('left');
        }
    });

    it('uses the slot colour ring once there are several accounts', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        const { container } = render(<AccountCluster />);

        const avatars = container.querySelectorAll('[data-account-avatar]');
        expect(avatars).toHaveLength(2);
        expect(avatars[0].getAttribute('style')).toContain(
            'var(--account-slot-1)'
        );
        expect(avatars[0].getAttribute('style')).toContain(
            '0 0 0 3px var(--account-slot-1)'
        );
    });

    // —— 标识角标（v2）：色环只有色相，角标补上形状 + 缩写两条通道 ——
    it('hangs the account mark on every avatar in multi-account style', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        const { container } = render(<AccountCluster />);

        const marks = container.querySelectorAll(
            '[data-account-mark-variant="solid"]'
        );
        expect(marks).toHaveLength(2);
        // 12px 实底角标：槽位色 + 反色墨字。
        expect(marks[0].getAttribute('data-account-sigil-size')).toBe('12');
        expect(marks[0].getAttribute('style')).toContain(
            'background-color: var(--account-slot-1)'
        );
        // 轮廓随槽位变化（色觉障碍用户的第二通道）。
        expect(marks[0].className).toContain('rounded-full');
        expect(marks[1].className).toContain('rounded-[4px]');
        // 几何不变：头像盒仍是 28px，环仍是 1px 间隙 + 3px。
        const avatar = container.querySelector('[data-account-avatar]');
        expect(avatar?.getAttribute('style')).toContain('width: 28px');
    });

    it('drops the mark pip in single-account style', () => {
        seedRegistry([record('usr_a', { session: 'active' })]);
        const { container } = render(<AccountCluster />);

        expect(
            container.querySelectorAll('[data-account-mark-variant]')
        ).toHaveLength(0);
    });

    it('folds accounts beyond four into an overflow chip', () => {
        seedRegistry(
            ['usr_a', 'usr_b', 'usr_c', 'usr_d', 'usr_e', 'usr_f'].map(
                (userId) => record(userId)
            )
        );
        const { container } = render(<AccountCluster />);

        expect(
            container.querySelectorAll('[data-account-cluster-item]')
        ).toHaveLength(4);
        const overflow = container.querySelector(
            '[data-account-cluster-overflow]'
        );
        expect(overflow?.textContent).toBe('+2');
        expect(
            container.querySelector('[data-account-cluster-add]')
        ).not.toBeNull();
    });

    it('focuses an account on click and restores the merged view on a second click', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const second = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        expect(second).not.toBeNull();
        expect(second?.getAttribute('aria-pressed')).toBe('false');

        fireEvent.click(second as HTMLButtonElement);
        expect(useAccountScopeStore.getState().focusedUserId).toBe('usr_b');
        expect(second?.getAttribute('aria-pressed')).toBe('true');

        fireEvent.click(second as HTMLButtonElement);
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    it('opens a management menu on right click and an add-account entry', async () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        expect(
            screen.getByRole('button', { name: 'accounts.add_account' })
        ).toBeTruthy();

        const second = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(second as HTMLButtonElement);

        expect(
            await screen.findByRole('menuitem', {
                name: 'accounts.focus_account'
            })
        ).toBeTruthy();
        // 「登出（保留凭据）」已按定案删除：上下线的唯一入口是「设为在线 / 离线」。
        expect(
            screen.queryByRole('menuitem', {
                name: 'accounts.logout_keep_credentials'
            })
        ).toBeNull();
        // 「默认账号」概念已移除：菜单里不再有「设为默认账号」。
        expect(
            screen.queryByRole('menuitem', { name: 'accounts.set_default' })
        ).toBeNull();
    });

    // —— 定案语义：聚焦 / 在线切换 / 从列表移除三项（外加「账号设置…」深链）——
    it('offers focus, the online switch and remove only', async () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const second = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(second as HTMLButtonElement);
        await screen.findByRole('menuitem', { name: 'accounts.focus_account' });

        const itemNames = screen
            .getAllByRole('menuitem')
            .map((item) => item.textContent);
        // usr_b 是离线账号 → 额外带「重新登录」；「登出（保留凭据）」不再出现。
        expect(itemNames).toEqual([
            'accounts.focus_account',
            'accounts.realtime.set_online',
            'accounts.account_settings',
            'accounts.relogin',
            'accounts.remove_from_list'
        ]);
    });

    it('removes an account through the service with its display name', async () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const second = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(second as HTMLButtonElement);
        fireEvent.click(
            await screen.findByRole('menuitem', {
                name: 'accounts.remove_from_list'
            })
        );

        // 移除动作（确认框 / 下线 / 删凭据 / 隐藏）都在服务层，菜单只负责发起。
        await waitFor(() => {
            expect(registryMocks.removeAccountFromList).toHaveBeenCalledWith(
                'usr_b',
                'USR_B'
            );
        });
    });

    // —— 任务 ①：右键菜单「在线 / 离线」切换 ——
    it('offers the online switch on every account including the session account', async () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const active = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_a"]'
        );
        fireEvent.contextMenu(active as HTMLButtonElement);
        expect(
            await screen.findByRole('menuitem', {
                name: 'accounts.focus_account'
            })
        ).toBeTruthy();
        // 所有账号平级：会话账号也有「在线」开关（mock 默认离线 → 显示「设为在线」；
        // 关掉在线中的会话账号时 Rust 轮换自动接管）。
        expect(
            screen.queryByRole('menuitem', {
                name: 'accounts.realtime.set_online'
            })
        ).not.toBeNull();

        cleanup();
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);
        const inactive = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(inactive as HTMLButtonElement);
        // 离线账号：显示「设为在线」。
        expect(
            await screen.findByRole('menuitem', {
                name: 'accounts.realtime.set_online'
            })
        ).toBeTruthy();
    });

    it('turns an inactive account online and refreshes the sync states', async () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const inactive = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(inactive as HTMLButtonElement);
        fireEvent.click(
            await screen.findByRole('menuitem', {
                name: 'accounts.realtime.set_online'
            })
        );

        await waitFor(() => {
            expect(
                realtimeMocks.writeAccountRealtimeEnabled
            ).toHaveBeenCalledWith('usr_b', true);
        });
        // 成功后立刻对齐各条链路（同步态 / 在场 / 会话态 / 注册表 / 名册）。
        await waitFor(() => {
            expect(registryMocks.refreshAccountSyncStates).toHaveBeenCalled();
        });
        await waitFor(() => {
            expect(presenceMocks.refreshAccountPresences).toHaveBeenCalled();
            expect(sessionMocks.refreshRuntimeSessionState).toHaveBeenCalled();
            expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
            expect(registryMocks.loadFriendRosterIndex).toHaveBeenCalled();
        });
        // 两处入口共用状态：设置页开关读同一份 store。
        expect(useAccountRealtimeStore.getState().enabledByUserId.usr_b).toBe(
            true
        );
    });

    it('shows「设为离线」while online and turns the channel off', async () => {
        realtimeMocks.readAccountRealtimeEnabled.mockImplementation(() =>
            Promise.resolve(true)
        );
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const inactive = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(inactive as HTMLButtonElement);
        const item = await screen.findByRole('menuitem', {
            name: 'accounts.realtime.set_offline'
        });
        // 在线中不再出现「设为在线」。
        expect(
            screen.queryByRole('menuitem', {
                name: 'accounts.realtime.set_online'
            })
        ).toBeNull();

        fireEvent.click(item);

        await waitFor(() => {
            expect(
                realtimeMocks.writeAccountRealtimeEnabled
            ).toHaveBeenCalledWith('usr_b', false);
        });
        await waitFor(() => {
            expect(
                useAccountRealtimeStore.getState().enabledByUserId.usr_b
            ).toBe(false);
        });
    });

    it('rolls the menu switch back when the Rust side rejects the change', async () => {
        realtimeMocks.writeAccountRealtimeEnabled.mockRejectedValue(
            new Error('boom')
        );
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const inactive = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(inactive as HTMLButtonElement);
        fireEvent.click(
            await screen.findByRole('menuitem', {
                name: 'accounts.realtime.set_online'
            })
        );

        await waitFor(() => {
            expect(
                realtimeMocks.writeAccountRealtimeEnabled
            ).toHaveBeenCalledWith('usr_b', true);
        });
        // 失败回滚到切换前的值（关）。
        await waitFor(() => {
            expect(
                useAccountRealtimeStore.getState().enabledByUserId.usr_b
            ).toBe(false);
        });
        expect(registryMocks.refreshAccountSyncStates).not.toHaveBeenCalled();
    });

    // —— 任务 ④：「账号设置…」深链 ——
    it('jumps to the accounts card on the social settings tab', async () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const second = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(second as HTMLButtonElement);
        fireEvent.click(
            await screen.findByRole('menuitem', {
                name: 'accounts.account_settings'
            })
        );

        expect(navigateMock).toHaveBeenCalledWith(
            '/settings?tab=social&setting=social.accounts.multi-account'
        );
    });

    it('matches the account context menu snapshot', async () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        render(<AccountCluster />);

        const second = document.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.contextMenu(second as HTMLButtonElement);
        await screen.findByRole('menuitem', { name: 'accounts.focus_account' });

        // 只快照菜单本体（portal 挂在 body 上，整个 body 会带上别的用例的残留）；
        // 开场动画的瞬时属性（data-starting-style / transition）随帧变化，一并抹平。
        const menu = document.querySelector(
            '[data-slot="context-menu-content"]'
        );
        const html = normalizeAutoIds(menu?.outerHTML ?? '')
            .replace(/ data-starting-style=""/g, '')
            .replace(/ style="[^"]*"/, '');
        expect(html).toMatchSnapshot();
    });

    it('renders no sync icons for any online state (new spec)', () => {
        // 新规格：在线即活跃——温备/同步中不再有同步图标视觉态。
        seedRegistry([
            record('usr_a', { session: 'active' }),
            record('usr_b', { session: 'active', syncStatus: 'syncing' }),
            record('usr_c', { session: 'active', syncStatus: 'idle' }),
            record('usr_d', {
                session: 'offline',
                syncStatus: 'stale_credentials'
            })
        ]);
        const { container } = render(<AccountCluster />);

        const icons = container.querySelectorAll('[data-account-sync-icon]');
        expect(icons).toHaveLength(0);
    });

    it('describes the warm sync state in the tooltip', () => {
        // 4 个账号全部直出（超出 4 个会折叠成 +N）。
        seedRegistry([
            record('usr_b', { session: 'warm', syncStatus: 'syncing' }),
            record('usr_c', {
                session: 'offline',
                syncStatus: 'stale_credentials'
            }),
            record('usr_d', {
                session: 'warm',
                syncStatus: 'idle',
                lastSyncedAt: new Date(Date.now() - 7 * 60_000).toISOString()
            }),
            record('usr_e', { session: 'warm', syncStatus: 'idle' })
        ]);
        render(<AccountCluster />);

        const tooltips = screen
            .getAllByRole('tooltip')
            .map((element) => element.textContent);
        expect(tooltips).toContain('USR_B · accounts.sync.syncing');
        expect(tooltips).toContain('USR_C · accounts.sync.stale_credentials');
        expect(tooltips).toContain('USR_D · accounts.sync.synced_ago');
        expect(tooltips).toContain('USR_E · accounts.sync.never_synced');
    });

    it('keeps the bare name for the active account', () => {
        seedRegistry([
            record('usr_a', { session: 'active' }),
            record('usr_b', { session: 'warm', syncStatus: 'idle' })
        ]);
        render(<AccountCluster />);

        const tooltips = screen
            .getAllByRole('tooltip')
            .map((element) => element.textContent);
        expect(tooltips).toContain('USR_A');
    });

    // —— 任务 2：聚焦头像特效（选中底 + 2px 聚焦色环 + 呼吸）——
    it('marks the focused avatar with the focus ring and breathing', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        useAccountScopeStore.getState().setFocusedUserId('usr_b');
        const { container } = render(<AccountCluster />);

        const focused = container.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        expect(focused?.getAttribute('aria-pressed')).toBe('true');
        // 呼吸动画类名（scale 1.0→1.08 循环 2.4s）。
        expect(focused?.className).toContain(
            'animate-[account-focus-breathe_2.4s_ease-in-out_infinite]'
        );
        expect(focused?.className).toContain('motion-reduce:animate-none');
        // 选中底 + 色环的承载元素：颜色由 globals.css 的 .account-focus-ring 给
        // （主题主色，缺省语义在线绿 —— 不再用近黑 / 近白的 --primary）。
        const ring = focused?.querySelector('[data-account-focus-ring]');
        expect(ring).not.toBeNull();
        expect(ring?.className).toContain('account-focus-ring');
        expect(ring?.className).toContain('-inset-0.5');
        expect(ring?.getAttribute('style') ?? '').not.toContain('--primary');
        // 色环随呼吸做明暗脉冲（不外扩，不占额外净空）。
        expect(ring?.className).toContain(
            'animate-[account-focus-ring-pulse_2.4s_ease-in-out_infinite]'
        );
        // 未聚焦的账号不带特效，只压暗。
        const other = container.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_a"]'
        );
        expect(other?.querySelector('[data-account-focus-ring]')).toBeNull();
        expect(other?.className).toContain('opacity-60');
        expect(other?.className).not.toContain('account-focus-breathe');
    });

    it('keeps the ring but stops breathing under reduced motion', () => {
        usePreferencesStore.setState({ reducedMotionAndBlur: true });
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        useAccountScopeStore.getState().setFocusedUserId('usr_b');
        const { container } = render(<AccountCluster />);

        const focused = container.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        expect(focused?.className).not.toContain('account-focus-breathe');
        // 色环 + 选中底仍然保留，但不再脉冲。
        const ring = focused?.querySelector('[data-account-focus-ring]');
        expect(ring).not.toBeNull();
        expect(ring?.className).not.toContain('account-focus-ring-pulse');
    });

    it('leaves the merged view with no focus effect at all', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        const { container } = render(<AccountCluster />);

        expect(
            container.querySelectorAll('[data-account-focus-ring]')
        ).toHaveLength(0);
        for (const item of container.querySelectorAll(
            '[data-account-cluster-item]'
        )) {
            expect(item.className).not.toContain('account-focus-breathe');
            expect(item.className).not.toContain('opacity-60');
        }
    });

    // —— 任务 6：单账号 / 总开关关 → 单账号样式，聚焦能力失效 ——
    it('stays in single-account style for one account (byte-identical to today)', () => {
        seedRegistry([record('usr_a', { session: 'active' })]);
        const { container } = render(<AccountCluster />);

        const avatar = container.querySelector('[data-account-avatar]');
        expect(avatar?.getAttribute('style')).toContain(
            '0 0 0 1px var(--stroke-default)'
        );
        // 侧栏账号区本身照旧渲染（头像 + [+]），只是没有任何多账号形态。
        expect(
            container.querySelector('[data-account-cluster-add]')
        ).not.toBeNull();
        expect(
            container.querySelectorAll('[data-account-focus-ring]')
        ).toHaveLength(0);

        // 点击不再聚焦（聚焦是能力，不是视觉）。
        const item = container.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_a"]'
        );
        fireEvent.click(item as HTMLButtonElement);
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    it('drops rings, focus effect and focus clicks when the master switch is off', () => {
        seedRegistry([record('usr_a', { session: 'active' }), record('usr_b')]);
        useMultiAccountStore.getState().setEnabled(false);
        const { container } = render(<AccountCluster />);

        // 单账号样式：无槽位色环。
        for (const avatar of container.querySelectorAll(
            '[data-account-avatar]'
        )) {
            expect(avatar.getAttribute('style')).toContain(
                '0 0 0 1px var(--stroke-default)'
            );
        }
        // 聚焦点击失效。
        const second = container.querySelector<HTMLButtonElement>(
            '[data-account-cluster-item="usr_b"]'
        );
        fireEvent.click(second as HTMLButtonElement);
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
        expect(second?.getAttribute('aria-pressed')).toBe('false');
        expect(
            container.querySelectorAll('[data-account-focus-ring]')
        ).toHaveLength(0);
    });

    // —— 红线：单账号体验逐字节回归 ——
    it('renders a single account identically with the master switch on and off', () => {
        seedRegistry([record('usr_a', { session: 'active' })]);
        const enabledHtml = normalizeAutoIds(
            render(<AccountCluster />).container.innerHTML
        );
        cleanup();

        useMultiAccountStore.getState().setEnabled(false);
        const disabledHtml = normalizeAutoIds(
            render(<AccountCluster />).container.innerHTML
        );

        expect(disabledHtml).toBe(enabledHtml);
    });

    it('matches the single-account cluster snapshot', () => {
        seedRegistry([record('usr_a', { session: 'active' })]);
        const html = normalizeAutoIds(
            render(<AccountCluster />).container.innerHTML
        );

        expect(html).toMatchSnapshot();
    });
});
