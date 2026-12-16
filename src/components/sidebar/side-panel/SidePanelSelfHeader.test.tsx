// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// —— 重量级依赖全部打桩：本测试只验证 SidePanelSelfHeader 的聚焦/合流分支结构 ——
// （服务链路在别的测试里已有覆盖，这里 mock 掉以避免 tauri / react-query 副作用）

// 自账号动作 hook：返回稳定的空动作，避免拉入 currentUserProfileService 等服务链；
// 同时记录入参，用于断言「聚焦副号带 actingUserId / 合流态与聚焦活跃不带」。
const selfActionsMocks = vi.hoisted(() => {
    const actions = {
        applyCurrentUserStatusPreset: vi.fn(),
        changeCurrentUserStatus: vi.fn(),
        editCurrentUserSocialStatus: vi.fn(),
        openFriend: vi.fn(),
        setCurrentUserStatusDescription: vi.fn(),
        socialStatusDialog: null as unknown
    };
    return {
        actions,
        useFriendsSidebarActions: vi.fn(
            (_input: Record<string, unknown>) => actions
        )
    };
});
vi.mock(
    '@/components/sidebar/friends-sidebar/useFriendsSidebarActions',
    () => ({
        useFriendsSidebarActions: selfActionsMocks.useFriendsSidebarActions
    })
);

// 社会状态编辑对话框：SSR 下渲染为空即可（controller 不被消费）。
vi.mock('@/components/dialogs/user-dialog/UserSelfEditDialogs', () => ({
    CurrentUserSocialStatusDialog: () => null
}));

// 实例位置元数据 hook：避免 tanstack query / world 档案仓储链。
vi.mock('@/components/location/useLocationMetadata', () => ({
    useLocationMetadata: () => null
}));

// 头像装饰（相框/铭牌）：避免 vrchatMediaRepository 链；
// 渲染成带 templateId 的标记，聚焦态装扮渲染才能断言。
vi.mock('@/components/ProfileDecorations', () => ({
    ProfileAvatarFrame: ({ templateId }: { templateId: string }) => (
        <span data-avatar-frame={templateId} />
    ),
    ProfileNameplate: ({ templateId }: { templateId: string }) => (
        <span data-nameplate={templateId} />
    ),
    useDecorationHover: () => ({ hoverProps: {}, active: false })
}));

// 好友行显示解析：返回最小字段（displayName/imageUrl/displaySource），供合流卡渲染。
vi.mock('@/components/sidebar/friends-sidebar/FriendsSidebarFriendRow', () => ({
    resolveFriendRowDisplay: (row: Record<string, unknown> | null) => ({
        displaySource: row,
        imageUrl: (row?.iconUrl as string) || '',
        displayName: (row?.displayName as string) || '',
        // 行带了信任字段就给出名字颜色（真实实现走 resolveTrustNameColour）。
        nameStyle: row?.$trustLevel ? { color: '#ff8800' } : undefined
    })
}));

// 侧栏位置行：只渲染位置 / 世界名提示（避免 dialogService 等链路），
// 位置副行是否出现、显示什么由 SidePanelSelfHeader 决定。
vi.mock('@/components/sidebar/friends-sidebar/FriendsSidebarLocation', () => ({
    resolveFriendRowLocationState: () => ({
        displayLocation: '',
        displayTraveling: false,
        metadataHint: '',
        showLocationSubline: false
    }),
    StaticSidebarLocation: ({
        location,
        hint
    }: {
        location?: string | null;
        hint?: string | null;
    }) => <span data-sidebar-location={location ?? ''}>{hint || location}</span>
}));

// 启动模式菜单组：避免 launchService / directAccessService 链。
vi.mock('@/components/launch/LaunchModeContextMenuGroup', () => ({
    LaunchModeContextMenuGroup: () => null
}));

// 最近动作服务：避免 browserStorage 副作用。
vi.mock('@/services/recentActionService', () => ({
    isActionRecent: () => false,
    recordRecentAction: vi.fn()
}));

// 隐私锁定已从自账号卡移出（→ SidePanelAccountArea 的独立图标按钮），
// 这里不再需要 privacyLockService 替身；toast 仍可能被间接引用，保留空实现。
vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));
// 头像媒体解析：返回空 URL 即可。
vi.mock('@/services/entityMediaService', () => ({
    userImage: () => '',
    getNameColour: () => undefined
}));

// B 线在场契约：组件只消费服务层的「引用计数轮询快照」（useSyncExternalStore），
// 这里用内存快照替身；个别用例通过 presenceMocks.setRows 覆盖。
const presenceMocks = vi.hoisted(() => {
    const listeners = new Set<() => void>();
    let snapshot: Record<string, AccountPresenceRecord> = {};
    return {
        startAccountPresenceWatch: vi.fn(() => () => {}),
        subscribeAccountPresences: (listener: () => void) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        getAccountPresenceSnapshot: () => snapshot,
        /** 测试用：替换快照并通知订阅者。 */
        setRows(rows: AccountPresenceRecord[]) {
            snapshot = Object.fromEntries(
                rows.map((row) => [row.ownerUserId, row])
            );
            for (const listener of listeners) {
                listener();
            }
        },
        reset() {
            snapshot = {};
            listeners.clear();
        }
    };
});
vi.mock('@/services/accountPresenceService', () => presenceMocks);

// 账号注册表服务：侧栏自己水合注册表（账号区在侧栏顶部，两种窗口模式都在）。
// 默认水合是空操作；回归用例通过 registryMocks.ensureAccountRegistryLoaded
// 模拟「异步水合完成后账号才落到 store」。
const registryMocks = vi.hoisted(() => ({
    ensureAccountRegistryLoaded: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    refreshAccountSyncStates: vi.fn(() => Promise.resolve()),
    startAccountSyncStatusWatch: vi.fn(() => () => {})
}));
vi.mock('@/services/accountRegistryService', () => registryMocks);

// 「多账号模式」总开关：测试里不读配置（否则异步水合会把总开关写回 true）。
vi.mock('@/services/multiAccountSettingsService', () => ({
    ensureMultiAccountSettingsLoaded: vi.fn(() => Promise.resolve()),
    readMultiAccountEnabled: vi.fn(() => Promise.resolve(true)),
    writeMultiAccountEnabled: vi.fn((enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

// 配置仓储：useFriendsSidebarPreferences 仅在 effect 中调用（SSR 不执行）。
vi.mock('@/repositories/configRepository', () => ({
    default: new Proxy(
        {},
        {
            get: () => vi.fn(() => Promise.resolve(undefined))
        }
    )
}));

import { useAggregateIdentityPanelStore } from '@/components/accounts/aggregateIdentityPanelStore';
import type { AccountPresenceRecord } from '@/services/accountPresenceService';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { SidePanelSelfHeader } from './SidePanelSelfHeader';

// 构造注册表账号记录（默认温备离线态）。
function accountRecord(
    userId: string,
    overrides: Partial<AccountRecord> = {}
): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        ...overrides
    };
}

// 预置注册表：账号记录 + 身份（槽位/缩写）+ 顺序。
function seedRegistry(accounts: AccountRecord[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts,
        identities: accounts.map((account, index) => ({
            userId: account.userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: account.displayName.slice(0, 2),
            abbreviationKind: 'cjk' as const
        })),
        order: accounts.map((account) => account.userId)
    });
}

// 预置活跃会话（runtimeStore）：当前用户 bgsxbz。
function seedActiveUser() {
    useRuntimeStore.setState((state) => ({
        auth: {
            ...state.auth,
            currentUserId: 'usr_me',
            currentUserSnapshot: {
                id: 'usr_me',
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                status: 'active',
                statusDescription: '',
                iconUrl: 'https://example.com/me.png'
            }
        }
    }));
}

// 抹平 Base UI 自动生成的元素 id（base-ui-_r_xxx_ 每次渲染递增），
// 让两次渲染的 HTML 可以逐字节对比。
function normalizeAutoIds(html: string) {
    return html.replace(/base-ui-_r_[^"]*_/g, 'base-ui-autoid');
}

describe('SidePanelSelfHeader 多账号聚焦', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        presenceMocks.reset();
        registryMocks.ensureAccountRegistryLoaded.mockImplementation(() =>
            Promise.resolve()
        );
        registryMocks.reloadAccountRegistry.mockImplementation(() =>
            Promise.resolve()
        );
        registryMocks.startAccountSyncStatusWatch.mockImplementation(
            () => () => {}
        );
        useMultiAccountStore.getState().resetMultiAccountSettings();
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useAggregateIdentityPanelStore.getState().setOpen(false);
        // 侧栏装扮开关回到默认（开），避免用例间串味；字符流也恢复滚动。
        usePreferencesStore.setState({
            showSidebarAvatarFrame: true,
            showSidebarNameplate: true,
            reducedMotionAndBlur: false
        });
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: null,
                currentUserSnapshot: null
            }
        }));
    });

    it('合流态：显示活跃账号信息且全部动作可用（与现状一致）', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        const html = render(<SidePanelSelfHeader />).container.innerHTML;

        // 活跃账号信息照常展示。
        expect(html).toContain('bgsxbz');
        // 自账号菜单（下拉动作）仍然可用。
        expect(html).toContain('side_panel.self_menu');
        // 编辑签名按钮仍然存在（自账号动作未被禁用）。
        expect(html).toContain('dialog.user.action.edit_social_status');
        // 不应出现聚焦视角专属结构。
        expect(html).not.toContain('data-self-focus-view');
        expect(html).not.toContain('accounts.only_active_actions');
        expect(html).not.toContain('accounts.status.offline_history');
    });

    it('聚焦活跃账号自己：与合流态渲染完全一致（零回归）', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();
        const mergedHtml = render(<SidePanelSelfHeader />).container.innerHTML;

        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        const focusedActiveHtml = render(<SidePanelSelfHeader />).container
            .innerHTML;

        expect(normalizeAutoIds(focusedActiveHtml)).toBe(
            normalizeAutoIds(mergedHtml)
        );
    });

    it('聚焦非活跃账号：显示聚焦账号信息 / 普通自卡同构副行，且自账号动作以该账号身份可用', async () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            accountRecord('usr_friend', {
                displayName: '虚夢',
                username: 'xumeng',
                session: 'warm',
                syncStatus: 'idle',
                lastSyncedAt: new Date(Date.now() - 7 * 60_000).toISOString()
            })
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;

        // 卡片切换为聚焦账号视角。
        expect(html).toContain('data-self-focus-view="usr_friend"');
        // 显示名来自注册表记录。
        expect(html).toContain('虚夢');
        // 活跃账号信息不再展示。
        expect(html).not.toContain('bgsxbz');
        // 名字前不再挂账号纹章（与普通自卡一致）。
        expect(html).not.toContain('data-account-slot');
        expect(html).not.toContain('data-account-sigil-size');
        expect(html).not.toContain('data-account-mark-variant');
        // 温备后台同步的账号不算在线：副行保留「用户名 · 同步于 N 分钟前」回退。
        expect(html).not.toContain('dialog.user.action.edit_social_status');
        expect(html).toContain('xumeng');
        expect(html).toContain('accounts.sync.synced_ago');
        expect(html).not.toContain('data-self-focus-online');
        // 动作已打开：名字下拉触发器在，头像不再禁用。
        expect(html).toContain('side_panel.self_menu');
        expect(html).not.toContain('aria-disabled="true"');
        expect(html).not.toContain('accounts.only_active_actions');
        // 不应把实时状态文案当成副行。
        expect(html).not.toContain('accounts.status.live');
        // 动作身份：整组自账号动作切到聚焦账号。
        expect(selfActionsMocks.useFriendsSidebarActions).toHaveBeenCalledWith(
            expect.objectContaining({
                currentUserId: 'usr_friend',
                actingUserId: 'usr_friend'
            })
        );

        // 头像可点：以聚焦账号身份查看资料。
        await userEvent.click(
            screen.getByRole('button', { name: /虚夢.*view_profile/ })
        );
        expect(selfActionsMocks.actions.openFriend).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'usr_friend' })
        );

        // 名字下拉：改状态 / 编辑社交状态 / 查看资料都在。
        await userEvent.click(
            screen.getByRole('button', { name: 'side_panel.self_menu' })
        );
        await waitFor(() => {
            expect(
                screen.getAllByText('dialog.user.action.edit_social_status')
                    .length
            ).toBeGreaterThan(0);
        });
        expect(screen.getByText('common.actions.view_profile')).toBeTruthy();
        expect(screen.getByText('dialog.user.status.busy')).toBeTruthy();
    });

    it('聚焦离线账号：副行回退为「用户名 · 离线 · 仅历史数据」', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            accountRecord('usr_off', {
                displayName: '离线酱',
                username: 'offline-chan',
                session: 'offline'
            })
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_off');

        const html = render(<SidePanelSelfHeader />).container.innerHTML;

        expect(html).toContain('data-self-focus-view="usr_off"');
        expect(html).toContain('离线酱');
        expect(html).toContain('offline-chan');
        expect(html).toContain('accounts.status.offline_history');
        // 离线不出编辑占位，也不出在线圆点。
        expect(html).not.toContain('dialog.user.action.edit_social_status');
        expect(html).not.toContain('user-status-indicator');
    });

    it('聚焦账号 presence 为 offline：仍回退「用户名 · 同步状态」，不出在线圆点', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            accountRecord('usr_off', {
                displayName: '离线酱',
                username: 'offline-chan',
                session: 'offline',
                syncStatus: 'stale_credentials'
            })
        ]);
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_off',
                state: 'offline',
                statusDescription: '',
                location: '',
                worldId: null,
                worldName: null
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_off');

        const html = render(<SidePanelSelfHeader />).container.innerHTML;

        expect(html).toContain('offline-chan');
        expect(html).toContain('accounts.status.offline_history');
        // 裸「离线」在场文案不再当副行。
        expect(html).not.toContain('accounts.aggregate.presence.offline');
        expect(html).not.toContain('dialog.user.action.edit_social_status');
        expect(html).not.toContain('user-status-indicator');
    });

    it('聚焦同步中的温备账号：不算在线，副行保留「同步中…」而非签名占位', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            accountRecord('usr_syncing', {
                displayName: '同步酱',
                username: 'syncing-chan',
                session: 'warm',
                syncStatus: 'syncing'
            })
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_syncing');

        const html = render(<SidePanelSelfHeader />).container.innerHTML;

        expect(html).not.toContain('dialog.user.action.edit_social_status');
        expect(html).toContain('accounts.sync.syncing');
        expect(html).toContain('syncing-chan');
        expect(html).not.toContain('data-self-focus-online');
    });

    it('聚焦独立实时通道账号：按在线处理（实时 / 实时会话文案都不再当副行）', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            // 会话态由 resolveWarmSessionState('realtime') 推导成 active。
            accountRecord('usr_rt', {
                displayName: '实时酱',
                username: 'realtime-chan',
                session: 'active',
                syncStatus: 'realtime'
            })
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_rt');

        const html = render(<SidePanelSelfHeader />).container.innerHTML;

        expect(html).toContain('data-self-focus-view="usr_rt"');
        expect(html).toContain('data-self-focus-online');
        expect(html).toContain('dialog.user.action.edit_social_status');
        expect(html).not.toContain('accounts.status.realtime');
        expect(html).not.toContain('accounts.status.live');
        expect(html).not.toContain('accounts.status.offline_history');
    });

    it('聚焦账号不在注册表（未水合）：回退为原有活跃账号卡（零回归）', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();
        const mergedHtml = render(<SidePanelSelfHeader />).container.innerHTML;

        // 聚焦了一个注册表里不存在的 userId。
        useAccountScopeStore.getState().setFocusedUserId('usr_missing');
        const fallbackHtml = render(<SidePanelSelfHeader />).container
            .innerHTML;

        expect(normalizeAutoIds(fallbackHtml)).toBe(
            normalizeAutoIds(mergedHtml)
        );
    });

    // —— 任务 3：合流态聚合卡（≥2 在线账号）——
    function seedTwoOnlineAccounts() {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            accountRecord('usr_friend', {
                displayName: '虚夢',
                username: 'xumeng',
                session: 'warm',
                syncStatus: 'idle',
                lastSyncedAt: new Date(Date.now() - 7 * 60_000).toISOString()
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();
    }

    // 聚合卡的字符流在测试里冻结（减少动效）：HTML 可断言、可快照。
    function freezeStream() {
        usePreferencesStore.setState({ reducedMotionAndBlur: true });
    }

    // —— 回归：启动自动登录后两号在线仍是单一资料卡 ——
    // 根因：注册表过去只由标题栏账号区（useAccounts）水合，侧栏窗口模式下
    // 标题栏不渲染账号区 → 注册表永远为空 → 多账号 UI 不可见 → 聚合卡不出。
    // （账号区迁到侧栏后仍有这条路径：侧栏关闭时由 shell 的水合点兜底。）
    it('自己水合账号注册表：标题栏账号区未挂载时，两号在线同样出聚合卡', async () => {
        seedActiveUser();
        // 模拟「注册表异步水合完成后账号才落到 store」。
        registryMocks.ensureAccountRegistryLoaded.mockImplementation(() => {
            seedRegistry([
                accountRecord('usr_me', {
                    displayName: 'bgsxbz',
                    username: 'bgsxbz',
                    session: 'active'
                }),
                accountRecord('usr_rt', {
                    displayName: '实时酱',
                    username: 'realtime-chan',
                    session: 'active',
                    syncStatus: 'realtime'
                })
            ]);
            return Promise.resolve();
        });
        useAccountScopeStore.getState().restoreMergedView();

        const { container } = render(<SidePanelSelfHeader />);
        expect(registryMocks.ensureAccountRegistryLoaded).toHaveBeenCalled();

        await waitFor(() => {
            expect(
                container.querySelector('[data-self-aggregate]')
            ).not.toBeNull();
        });
        // 单张聚合卡：参与合流的是 2 个在线账号。
        expect(
            container
                .querySelector('[data-self-aggregate]')
                ?.getAttribute('data-self-aggregate-count')
        ).toBe('2');
    });

    it('注册表仍是离线但实时通道已连上（presence 非 offline）：照样出卡', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            // 注册表还没被温备轮询刷新（stale_credentials → offline）。
            accountRecord('usr_stale', {
                displayName: '过期酱',
                username: 'stale-chan',
                session: 'offline',
                syncStatus: 'stale_credentials'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_stale',
                state: 'online',
                statusDescription: '',
                location: '',
                worldId: null,
                worldName: null
            }
        ]);

        const { container } = render(<SidePanelSelfHeader />);
        expect(
            container
                .querySelector('[data-self-aggregate]')
                ?.getAttribute('data-self-aggregate-count')
        ).toBe('2');
    });

    // —— 聚合卡（v2）：单张卡、结构同聚焦卡、内容全是聚合视觉 ——
    it('合流态 + ≥2 在线账号：出单张聚合卡，不露真实 ID 与显示名', () => {
        seedTwoOnlineAccounts();
        freezeStream();

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;
        const card = container.querySelector('[data-self-aggregate]');

        // 一张卡，不再是每账号一张小卡。
        expect(card).not.toBeNull();
        expect(
            container.querySelectorAll('[data-self-aggregate]')
        ).toHaveLength(1);
        expect(
            container.querySelectorAll('[data-self-aggregate-card]')
        ).toHaveLength(0);
        // 头像：合流花结（40px，与聚焦卡头像同档）+ N 色锥形渐变环。
        const avatar = card?.querySelector('[data-aggregate-avatar]');
        expect(avatar).not.toBeNull();
        expect(avatar?.getAttribute('data-aggregate-avatar-count')).toBe('2');
        expect(avatar?.getAttribute('style')).toContain('width: 40px');
        expect(html).toContain('conic-gradient');
        // 标题：变动字符流（不是显示名 / 用户名 / 真实 ID）。
        const stream = card?.querySelector('[data-aggregate-stream]');
        expect(stream).not.toBeNull();
        expect(stream?.textContent).toMatch(/^[0-9A-F-]+$/);
        // 副行：在线账号数。
        expect(card?.textContent).toContain('accounts.aggregate.card.online');
        // 真实身份一概不出现。
        expect(html).not.toContain('bgsxbz');
        expect(html).not.toContain('虚夢');
        expect(html).not.toContain('xumeng');
        expect(html).not.toContain('usr_me');
        expect(html).not.toContain('usr_friend');
        // 自账号卡整体不渲染：没有名字下拉与编辑签名入口（聚合态动作本就不可用）。
        expect(html).not.toContain('side_panel.self_menu');
        expect(html).not.toContain('dialog.user.action.edit_social_status');
        // 聚焦能力不回归：聚合卡不点聚焦，聚焦入口在 rail 账号簇 / 聚合面板。
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    it('聚合卡头像与标题都打开聚合身份面板', () => {
        seedTwoOnlineAccounts();
        freezeStream();

        const { container } = render(<SidePanelSelfHeader />);
        const avatarButton = container.querySelector<HTMLButtonElement>(
            '[data-self-aggregate-avatar]'
        );
        expect(avatarButton).not.toBeNull();

        fireEvent.click(avatarButton as HTMLButtonElement);
        expect(useAggregateIdentityPanelStore.getState().open).toBe(true);

        useAggregateIdentityPanelStore.getState().setOpen(false);
        const titleButton = container.querySelector<HTMLButtonElement>(
            '[data-self-aggregate-title]'
        );
        fireEvent.click(titleButton as HTMLButtonElement);
        expect(useAggregateIdentityPanelStore.getState().open).toBe(true);
        useAggregateIdentityPanelStore.getState().setOpen(false);
    });

    it('聚合卡：侧栏装扮开关关掉时不出头像框与铭牌', () => {
        seedTwoOnlineAccounts();
        freezeStream();
        usePreferencesStore.setState({
            showSidebarAvatarFrame: false,
            showSidebarNameplate: false
        });

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;

        expect(
            container.querySelector('[data-aggregate-avatar]')
        ).not.toBeNull();
        expect(html).not.toContain('aggregate-nameplate');
        expect(html).not.toContain('aggregate-avatar-ring');
        // 关掉头像框后仍有一张底卡（花结本身）。
        expect(html).toContain('data-aggregate-avatar-count="2"');
    });

    it('聚合卡只统计在线账号：独立实时通道账号算在线，离线账号不参与合流', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', { session: 'active' }),
            // realtime：session 尚未被推导成 active 时也必须算在线。
            accountRecord('usr_rt', {
                displayName: '实时酱',
                session: 'offline',
                syncStatus: 'realtime'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        const { container } = render(<SidePanelSelfHeader />);
        expect(
            container
                .querySelector('[data-self-aggregate]')
                ?.getAttribute('data-self-aggregate-count')
        ).toBe('2');

        // 只剩一个在线账号 → 退化为自账号卡。
        seedRegistry([
            accountRecord('usr_me', { session: 'active' }),
            accountRecord('usr_off', { session: 'offline' })
        ]);
        const degraded = render(<SidePanelSelfHeader />).container;
        expect(degraded.querySelector('[data-self-aggregate]')).toBeNull();
        expect(degraded.innerHTML).toContain('side_panel.self_menu');
    });

    it('总开关关：≥2 在线账号也退化为自账号卡', () => {
        seedTwoOnlineAccounts();
        useMultiAccountStore.getState().setEnabled(false);

        const { container } = render(<SidePanelSelfHeader />);

        expect(container.querySelector('[data-self-aggregate]')).toBeNull();
        expect(container.innerHTML).toContain('side_panel.self_menu');
        expect(container.innerHTML).toContain(
            'dialog.user.action.edit_social_status'
        );
    });

    it('聚合卡副行：有未读时补上未读合计（真实数据，可加总）', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                session: 'active',
                unreadNotificationCount: 3
            }),
            accountRecord('usr_friend', {
                session: 'warm',
                syncStatus: 'idle',
                unreadNotificationCount: 4
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();
        freezeStream();

        const { container } = render(<SidePanelSelfHeader />);
        expect(
            container.querySelector('[data-self-aggregate]')?.textContent
        ).toContain('accounts.summary.unread');
    });

    it('聚焦态：presence 快照缺少世界名时位置行回退位置原文', () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'idle',
                statusDescription: '',
                location: 'wrld_x:12345~region(jp)',
                worldId: 'wrld_x',
                worldName: null
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const { container } = render(<SidePanelSelfHeader />);

        // 位置行走 StaticSidebarLocation：缺世界名时用位置原文。
        expect(
            container
                .querySelector('[data-sidebar-location]')
                ?.getAttribute('data-sidebar-location')
        ).toBe('wrld_x:12345~region(jp)');
        // 在场三态文案不再当副行。
        expect(container.innerHTML).not.toContain(
            'accounts.aggregate.presence.idle'
        );
    });

    // —— 任务 4：聚焦态按普通自卡渲染（签名 / 位置），动作以聚焦账号身份可用 ——
    it('聚焦态 + presence：副行是签名 + 位置行，动作可用', async () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'online',
                statusDescription: '摸鱼中',
                location: 'wrld_x:12345',
                worldId: 'wrld_x',
                worldName: 'Some World'
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const { container } = render(<SidePanelSelfHeader />);

        expect(
            container.querySelector('[data-self-focus-online]')
        ).not.toBeNull();
        expect(container.innerHTML).toContain(
            'data-self-focus-view="usr_friend"'
        );
        // 签名按钮（与普通自卡同款）+ 位置行。
        const descriptionButton = screen.getByRole('button', {
            name: 'component.friends_sidebar.modal.edit_status_description'
        });
        expect(descriptionButton.textContent).toBe('摸鱼中');
        expect(container.innerHTML).toContain('Some World');
        // 在线时不再回退同步状态文案，也不再出裸「在线」。
        expect(container.innerHTML).not.toContain('accounts.sync.synced_ago');
        expect(container.innerHTML).not.toContain(
            'accounts.aggregate.presence.online'
        );
        // 聚焦态不出聚合卡。
        expect(container.querySelector('[data-self-aggregate]')).toBeNull();
        // 动作已打开：下拉触发器在，头像不再禁用。
        expect(container.innerHTML).toContain('side_panel.self_menu');
        expect(container.innerHTML).not.toContain('aria-disabled="true"');
        expect(container.innerHTML).not.toContain(
            'accounts.only_active_actions'
        );

        // presence 的签名喂给菜单（出现「清除签名」入口）。
        await userEvent.click(
            screen.getByRole('button', { name: 'side_panel.self_menu' })
        );
        await waitFor(() => {
            expect(
                screen.getByText('side_panel.status_menu.clear_description')
            ).toBeTruthy();
        });
        expect(
            screen.getByText('dialog.user.action.edit_social_status')
        ).toBeTruthy();
    });

    // —— 聚焦态副行：与普通自卡同构（签名按钮 / 位置行 / 在线圆点）——
    it('聚焦在线账号：空签名时副行是「编辑社交状态」占位，点击打开社交状态编辑', async () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'online',
                statusDescription: '',
                location: '',
                worldId: null,
                worldName: null
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        render(<SidePanelSelfHeader />);

        const descriptionButton = screen.getByRole('button', {
            name: 'component.friends_sidebar.modal.edit_status_description'
        });
        expect(descriptionButton.textContent).toBe(
            'dialog.user.action.edit_social_status'
        );
        // 空签名的占位配色与普通自卡一致。
        expect(descriptionButton.className).toContain('text-content-disabled');
        expect(descriptionButton.className).toContain('h-4');

        await userEvent.click(descriptionButton);
        expect(
            selfActionsMocks.actions.editCurrentUserSocialStatus
        ).toHaveBeenCalledTimes(1);
    });

    it('聚焦在线账号：有签名时副行显示签名文本，不出裸「在线」', () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'online',
                statusDescription: '摸鱼中',
                location: '',
                worldId: null,
                worldName: null
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const { container } = render(<SidePanelSelfHeader />);

        const descriptionButton = screen.getByRole('button', {
            name: 'component.friends_sidebar.modal.edit_status_description'
        });
        expect(descriptionButton.textContent).toBe('摸鱼中');
        expect(descriptionButton.className).toContain('text-content-secondary');
        // 没有真实实例位置 → 不出位置行。
        expect(container.querySelector('[data-sidebar-location]')).toBeNull();
        expect(container.innerHTML).not.toContain(
            'accounts.aggregate.presence.online'
        );
    });

    it('聚焦在线账号：非实例位置（private / traveling 等）不出位置行', () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'online',
                statusDescription: '摸鱼中',
                location: 'private:private',
                worldId: null,
                worldName: null
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const { container } = render(<SidePanelSelfHeader />);

        expect(container.querySelector('[data-sidebar-location]')).toBeNull();
    });

    it('聚焦态：在线账号头像出在线圆点，离线账号不出', () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'online',
                statusDescription: '',
                location: '',
                worldId: null,
                worldName: null
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const onlineHtml = render(<SidePanelSelfHeader />).container.innerHTML;
        expect(onlineHtml).toContain('user-status-indicator online');
        cleanup();

        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            accountRecord('usr_off', {
                displayName: '离线酱',
                username: 'offline-chan',
                session: 'offline'
            })
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_off');

        const offlineHtml = render(<SidePanelSelfHeader />).container.innerHTML;
        expect(offlineHtml).not.toContain('user-status-indicator');
    });

    // —— 聚焦态：显示该账号自己的个性装扮（与活跃自卡同款渲染）——
    // 数据源是 presence 的档案装扮字段；渲染链路与活跃自卡一致
    // （ProfileAvatarFrame 挂在头像上、ProfileNameplate 铺在卡片右侧底层）。
    const decoratedPresence = {
        ownerUserId: 'usr_friend',
        state: 'online' as const,
        statusDescription: '摸鱼中',
        location: 'wrld_x:12345',
        worldId: 'wrld_x',
        worldName: 'Some World',
        iconFrame: 'frame_x',
        nameplateEffect: 'plate_x',
        profileEffect: 'effect_x',
        bannerUrl: 'https://example.com/banner.png',
        bannerType: 'banner',
        bannerColor: '#ff00ff',
        iconUrl: 'https://example.com/avatar.png',
        badges: [{ id: 'bdg_1', name: 'Badge' }]
    };

    it('聚焦态 + presence 带档案装扮：渲染该账号的头像框 / 铭牌，档案字段带进自账号行', async () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([decoratedPresence]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const { container } = render(<SidePanelSelfHeader />);

        // 装扮挂在聚焦卡内部：铭牌铺在卡片里、头像框套在可点的头像上
        // （与活跃自卡同一套结构，不是另起一层）。
        const focusView = container.querySelector('[data-self-focus-view]');
        expect(
            focusView?.querySelector('[data-nameplate="plate_x"]')
        ).not.toBeNull();
        expect(
            focusView?.querySelector('button [data-avatar-frame="frame_x"]')
        ).not.toBeNull();

        // 自账号行（动作身份 + 资料卡种子）带上同款档案字段。
        const input =
            selfActionsMocks.useFriendsSidebarActions.mock.calls.at(-1)?.[0];
        const currentUser = input?.currentUser as
            | Record<string, unknown>
            | undefined;
        expect(currentUser).toMatchObject({
            id: 'usr_friend',
            iconFrame: 'frame_x',
            nameplateEffect: 'plate_x',
            profileEffect: 'effect_x',
            bannerUrl: 'https://example.com/banner.png',
            bannerType: 'banner',
            bannerColor: '#ff00ff',
            iconUrl: 'https://example.com/avatar.png'
        });
        expect(currentUser?.badges).toEqual([{ id: 'bdg_1', name: 'Badge' }]);

        // 点头像看资料：种子行同样带装扮。
        await userEvent.click(
            screen.getByRole('button', { name: /虚夢.*view_profile/ })
        );
        expect(selfActionsMocks.actions.openFriend).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'usr_friend',
                iconFrame: 'frame_x',
                nameplateEffect: 'plate_x'
            })
        );
    });

    // —— 信任色：聚焦副账号的自卡名字按 presence 的信任字段上色 ——
    it('聚焦态：presence 带 trustLevel 时名字应用信任色，行数据带上信任字段', () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'online',
                statusDescription: '',
                location: '',
                worldId: null,
                worldName: null,
                trustLevel: 'Trusted User'
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;

        // 名字 span 拿到 resolveFriendRowDisplay 给的信任色。
        expect(html).toContain('rgb(255, 136, 0)');
        // 自账号行（动作身份 + 资料卡种子）带上信任字段。
        const input =
            selfActionsMocks.useFriendsSidebarActions.mock.calls.at(-1)?.[0];
        const currentUser = input?.currentUser as
            | Record<string, unknown>
            | undefined;
        expect(currentUser).toMatchObject({
            trustLevel: 'Trusted User',
            $trustLevel: 'Trusted User'
        });
        // 没有 tags 时保持 undefined（空数组会把 trustLevel 兜底挡掉）。
        expect(currentUser?.tags).toBeUndefined();
    });

    it('聚焦态：presence 不带信任字段时名字不上色', () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'online',
                statusDescription: '',
                location: '',
                worldId: null,
                worldName: null
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const { container } = render(<SidePanelSelfHeader />);

        expect(container.innerHTML).not.toContain('rgb(255, 136, 0)');
    });

    it('聚焦态：presence 不带装扮字段（离线 / 旧契约）时不渲染头像框 / 铭牌', () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([
            {
                ownerUserId: 'usr_friend',
                state: 'online',
                statusDescription: '摸鱼中',
                location: 'wrld_x:12345',
                worldId: 'wrld_x',
                worldName: 'Some World'
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');

        const html = render(<SidePanelSelfHeader />).container.innerHTML;

        expect(html).not.toContain('data-avatar-frame');
        expect(html).not.toContain('data-nameplate');
    });

    it('聚焦态：侧栏装扮开关关闭时不渲染头像框 / 铭牌（与活跃自卡同一组开关）', () => {
        seedTwoOnlineAccounts();
        presenceMocks.setRows([decoratedPresence]);
        useAccountScopeStore.getState().setFocusedUserId('usr_friend');
        usePreferencesStore.setState({
            showSidebarAvatarFrame: false,
            showSidebarNameplate: false
        });

        const html = render(<SidePanelSelfHeader />).container.innerHTML;

        expect(html).not.toContain('data-avatar-frame');
        expect(html).not.toContain('data-nameplate');
        // 行数据仍带装扮（开关只管渲染），资料卡种子照常有。
        const input =
            selfActionsMocks.useFriendsSidebarActions.mock.calls.at(-1)?.[0];
        expect(input?.currentUser).toMatchObject({ iconFrame: 'frame_x' });
    });

    it('合流态：自账号动作不带 actingUserId（主会话原路径）', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            accountRecord('usr_friend', {
                displayName: '虚夢',
                username: 'xumeng',
                session: 'warm',
                syncStatus: 'idle'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        render(<SidePanelSelfHeader />);

        const input =
            selfActionsMocks.useFriendsSidebarActions.mock.calls.at(-1)?.[0];
        expect(input).toBeDefined();
        expect(input).not.toHaveProperty('actingUserId');
        expect(input?.currentUserId).toBe('usr_me');
    });

    it('聚焦活跃账号自己：自账号动作不带 actingUserId（零回归）', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            }),
            accountRecord('usr_friend', {
                displayName: '虚夢',
                username: 'xumeng',
                session: 'warm',
                syncStatus: 'idle'
            })
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_me');

        render(<SidePanelSelfHeader />);

        const input =
            selfActionsMocks.useFriendsSidebarActions.mock.calls.at(-1)?.[0];
        expect(input).toBeDefined();
        expect(input).not.toHaveProperty('actingUserId');
        expect(input?.currentUserId).toBe('usr_me');
    });

    // —— 旧版单账号「切换账号」入口已下线；「⋯」菜单整体退役 ——
    // 隐私锁定已挪到侧栏顶部的账号区（SidePanelAccountArea）成为独立图标按钮，
    // 自账号卡里不再有任何「更多动作」菜单 / 账号切换 / 登出入口。
    it('自账号卡：不再渲染「更多动作」菜单（隐私锁定已移出）', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;

        expect(html).not.toContain('side_panel.self_more_actions');
        expect(html).not.toContain('privacy_lock.action.lock');
        expect(
            container.querySelector('[data-side-panel-privacy-lock]')
        ).toBeNull();
        // 菜单只有一项的历史已结束：账号列表 / 使用其他账号 / 登出全部下线
        // （账号平级，聚焦 / 在线开关 / 移除走侧栏账号区 AccountCluster）。
        expect(screen.queryByText('view.login.useOtherAccount')).toBeNull();
        expect(screen.queryByText('app_menu.logout')).toBeNull();
    });

    // —— 红线：单账号体验逐字节回归 ——
    it('renders a single account identically with the master switch on and off', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();
        const enabledHtml = normalizeAutoIds(
            render(<SidePanelSelfHeader />).container.innerHTML
        );
        cleanup();

        useMultiAccountStore.getState().setEnabled(false);
        const disabledHtml = normalizeAutoIds(
            render(<SidePanelSelfHeader />).container.innerHTML
        );

        expect(disabledHtml).toBe(enabledHtml);
    });

    it('matches the single-account self card snapshot', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                displayName: 'bgsxbz',
                username: 'bgsxbz',
                session: 'active'
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        const html = normalizeAutoIds(
            render(<SidePanelSelfHeader />).container.innerHTML
        );

        expect(html).toMatchSnapshot();
    });
});
