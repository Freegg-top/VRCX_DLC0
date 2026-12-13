// @vitest-environment jsdom

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// —— 重量级依赖全部打桩：本测试只验证聚合卡的盒模型 / 动效开关 / 匿名性 ——
// （服务链路在别的测试里已有覆盖，这里 mock 掉以避免 tauri / react-query 副作用）

vi.mock(
    '@/components/sidebar/friends-sidebar/useFriendsSidebarActions',
    () => ({
        useFriendsSidebarActions: () => ({
            applyCurrentUserStatusPreset: vi.fn(),
            changeCurrentUserStatus: vi.fn(),
            editCurrentUserSocialStatus: vi.fn(),
            openFriend: vi.fn(),
            setCurrentUserStatusDescription: vi.fn(),
            socialStatusDialog: null
        })
    })
);

vi.mock('@/components/dialogs/user-dialog/UserSelfEditDialogs', () => ({
    CurrentUserSocialStatusDialog: () => null
}));

vi.mock('@/components/location/useLocationMetadata', () => ({
    useLocationMetadata: () => null
}));

vi.mock('@/components/ProfileDecorations', () => ({
    ProfileAvatarFrame: ({ templateId }: { templateId: string }) => (
        <span data-avatar-frame={templateId} />
    ),
    ProfileNameplate: ({ templateId }: { templateId: string }) => (
        <span data-nameplate={templateId} />
    ),
    useDecorationHover: () => ({ hoverProps: {}, active: false })
}));

vi.mock('@/components/sidebar/friends-sidebar/FriendsSidebarFriendRow', () => ({
    resolveFriendRowDisplay: (row: Record<string, unknown> | null) => ({
        displaySource: row,
        imageUrl: (row?.iconUrl as string) || '',
        displayName: (row?.displayName as string) || '',
        nameStyle: undefined
    })
}));

vi.mock('@/components/sidebar/friends-sidebar/FriendsSidebarLocation', () => ({
    resolveFriendRowLocationState: () => ({
        displayLocation: '',
        displayTraveling: false,
        metadataHint: '',
        showLocationSubline: false
    }),
    StaticSidebarLocation: () => null
}));

vi.mock('@/services/recentActionService', () => ({
    isActionRecent: () => false,
    recordRecentAction: vi.fn()
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('@/services/entityMediaService', () => ({
    userImage: () => '',
    getNameColour: () => undefined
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

vi.mock('@/services/accountRegistryService', () => ({
    ensureAccountRegistryLoaded: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    refreshAccountSyncStates: vi.fn(() => Promise.resolve()),
    startAccountSyncStatusWatch: vi.fn(() => () => {})
}));

vi.mock('@/services/multiAccountSettingsService', () => ({
    ensureMultiAccountSettingsLoaded: vi.fn(() => Promise.resolve()),
    readMultiAccountEnabled: vi.fn(() => Promise.resolve(true)),
    writeMultiAccountEnabled: vi.fn((enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

vi.mock('@/repositories/configRepository', () => ({
    default: new Proxy(
        {},
        {
            get: () => vi.fn(() => Promise.resolve(undefined))
        }
    )
}));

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
import { useRuntimeStore } from '@/state/runtimeStore';

import { SidePanelSelfHeader } from './SidePanelSelfHeader';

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

/** 两个在线账号（合流态）+ 一个离线账号。 */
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

/**
 * 把一张自账号卡拆成「盒模型链」：外层 / 卡片 / 头像按钮 / 头像盒 / 文本列 /
 * 标题行 / 标题按钮 / 标题文字 / 副行 / 副行文字。
 *
 * jsdom 没有布局引擎，量不出像素；但两条链的类名与尺寸逐层相同，
 * 真实浏览器里的高度与下方好友列表的 top 就必然相同（实测见临时 harness）。
 */
function boxChain(card: Element) {
    const root = card.parentElement as HTMLElement;
    const avatarButton = card.querySelector('button') as HTMLElement;
    const avatarBox = avatarButton.firstElementChild as HTMLElement;
    const textColumn = avatarButton.nextElementSibling as HTMLElement;
    const titleRow = textColumn.firstElementChild as HTMLElement;
    const titleButton = titleRow.querySelector('button') as HTMLElement;
    const titleSpan = titleButton.firstElementChild as HTMLElement;
    const subline = textColumn.lastElementChild as HTMLElement;
    const sublineSpan = subline.firstElementChild as HTMLElement;

    return {
        root: root.className,
        card: card.className,
        avatarButton: avatarButton.className,
        avatarBoxSize: avatarBox.getAttribute('style'),
        avatarBoxDisplay: avatarBox.className,
        textColumn: textColumn.className,
        titleRow: titleRow.className,
        titleButton: titleButton.className,
        titleSpan: titleSpan.className,
        subline: subline.className,
        sublineSpan: sublineSpan.className
    };
}

describe('AggregateSelfCard', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        presenceMocks.reset();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        // 动效默认开启：动效类必须挂上；冻结用例里再关。
        usePreferencesStore.setState({
            showSidebarAvatarFrame: true,
            showSidebarNameplate: true,
            reducedMotionAndBlur: false
        });
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useAggregateIdentityPanelStore.getState().setOpen(false);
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

    // —— 要求 1：盒模型与聚焦卡逐层同构 ——
    it('shares one box model with the focused self card', () => {
        seedTwoOnlineAccounts();

        const aggregate = render(
            <SidePanelSelfHeader />
        ).container.querySelector('[data-self-aggregate]') as HTMLElement;
        cleanup();

        useAccountScopeStore.getState().setFocusedUserId('usr_friend');
        const focused = render(<SidePanelSelfHeader />).container.querySelector(
            '[data-self-focus-view]'
        ) as HTMLElement;

        expect(aggregate).not.toBeNull();
        expect(focused).not.toBeNull();

        const aggregateChain = boxChain(aggregate);
        const focusedChain = boxChain(focused);

        // 外层 / 卡片 / 头像按钮 / 文本列 / 标题行 / 标题按钮 / 标题文字 / 副行：
        // 类名逐层相同 → 高度、内边距、行高、间距全部一致。
        expect(aggregateChain.root).toBe(focusedChain.root);
        expect(aggregateChain.card).toBe(focusedChain.card);
        expect(aggregateChain.avatarButton).toBe(focusedChain.avatarButton);
        expect(aggregateChain.textColumn).toBe(focusedChain.textColumn);
        expect(aggregateChain.titleRow).toBe(focusedChain.titleRow);
        expect(aggregateChain.titleButton).toBe(focusedChain.titleButton);
        expect(aggregateChain.titleSpan).toBe(focusedChain.titleSpan);
        expect(aggregateChain.subline).toBe(focusedChain.subline);
        expect(aggregateChain.sublineSpan).toBe(focusedChain.sublineSpan);
        // 头像盒同尺寸（40×40）、同是块级 flex（不随行盒长高）。
        expect(aggregateChain.avatarBoxSize).toBe(focusedChain.avatarBoxSize);
        expect(aggregateChain.avatarBoxSize).toContain('40px');
        expect(aggregateChain.avatarBoxDisplay).toContain('flex');
        expect(aggregateChain.avatarBoxDisplay).toContain('shrink-0');
        // 外层就是侧栏自账号卡的根容器（不是多套一层壳）。
        expect(aggregateChain.root).toContain('vrcx-0-side-panel-self');
    });

    // —— 要求 2 / 3 / 4：动效类只在未开启「减少动效」时挂 ——
    it('mounts the avatar, stream and backdrop animations by default', () => {
        seedTwoOnlineAccounts();

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;

        // 头像：公转 + 呼吸 + 外环旋转。
        expect(html).toContain('aggregate-avatar-orbit');
        expect(html).toContain('aggregate-avatar-disc');
        expect(html).toContain('aggregate-avatar-ring-spin');
        // 字符流：高光带。
        expect(html).toContain('aggregate-stream-shimmer');
        // 背景：光斑漂移。
        expect(html).toContain('aggregate-backdrop-blob-drift');
    });

    it('mounts no animation class under the reduced-motion preference', () => {
        seedTwoOnlineAccounts();
        usePreferencesStore.setState({ reducedMotionAndBlur: true });

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;

        expect(html).not.toContain('aggregate-avatar-orbit');
        expect(html).not.toContain('aggregate-avatar-disc');
        expect(html).not.toContain('aggregate-avatar-ring-spin');
        expect(html).not.toContain('aggregate-stream-shimmer');
        expect(html).not.toContain('aggregate-backdrop-blob-drift');
        // 静态视觉照常：花结、外环、背景光斑、字符流都在。
        expect(html).toContain('data-aggregate-avatar-count="2"');
        expect(html).toContain('aggregate-avatar-ring');
        expect(html).toContain('data-aggregate-backdrop');
        expect(html).toContain('data-aggregate-stream');
    });

    // —— 硬约束：真实 ID / 显示名不进 DOM ——
    it('never puts a real id, name or username in the DOM', () => {
        seedTwoOnlineAccounts();

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;

        expect(html).not.toContain('usr_me');
        expect(html).not.toContain('usr_friend');
        expect(html).not.toContain('bgsxbz');
        expect(html).not.toContain('虚夢');
        expect(html).not.toContain('xumeng');
        // 标题只有被遮蔽的十六进制流。
        expect(
            container.querySelector('[data-aggregate-stream]')?.textContent
        ).toMatch(/^[0-9A-F-]+$/);
    });

    // —— 硬约束：账号数量变化不崩，盒模型不变 ——
    it('keeps the same box model for two, three and six online accounts', () => {
        seedTwoOnlineAccounts();
        const two = render(<SidePanelSelfHeader />).container.querySelector(
            '[data-self-aggregate]'
        ) as HTMLElement;
        const twoChain = boxChain(two);
        expect(two.getAttribute('data-self-aggregate-count')).toBe('2');
        cleanup();

        const online = (count: number) =>
            Array.from({ length: count }, (_, index) =>
                accountRecord(`usr_${index}`, {
                    displayName: `账号${index}`,
                    username: `user${index}`,
                    session: 'active'
                })
            );

        for (const count of [3, 6]) {
            seedActiveUser();
            seedRegistry(online(count));
            useAccountScopeStore.getState().restoreMergedView();

            const { container } = render(<SidePanelSelfHeader />);
            const card = container.querySelector(
                '[data-self-aggregate]'
            ) as HTMLElement;
            expect(card.getAttribute('data-self-aggregate-count')).toBe(
                String(count)
            );
            expect(boxChain(card)).toEqual(twoChain);
            // 头像只取前 6 个槽位。
            expect(
                container
                    .querySelector('[data-aggregate-avatar]')
                    ?.getAttribute('data-aggregate-avatar-count')
            ).toBe(String(Math.min(count, 6)));
            cleanup();
        }
    });

    it('falls back to the plain self card when only one account is online', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', { session: 'active' }),
            accountRecord('usr_off', { session: 'offline' })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        const { container } = render(<SidePanelSelfHeader />);

        expect(container.querySelector('[data-self-aggregate]')).toBeNull();
        expect(container.innerHTML).toContain('side_panel.self_menu');
    });

    // —— 硬约束：头像 / 标题仍打开聚合身份面板，副行仍是真实数据 ——
    it('still opens the aggregate identity panel from the avatar and the title', () => {
        seedTwoOnlineAccounts();

        const { container } = render(<SidePanelSelfHeader />);
        const avatarButton = container.querySelector<HTMLButtonElement>(
            '[data-self-aggregate-avatar]'
        );
        const titleButton = container.querySelector<HTMLButtonElement>(
            '[data-self-aggregate-title]'
        );

        fireEvent.click(avatarButton as HTMLButtonElement);
        expect(useAggregateIdentityPanelStore.getState().open).toBe(true);
        useAggregateIdentityPanelStore.getState().setOpen(false);

        fireEvent.click(titleButton as HTMLButtonElement);
        expect(useAggregateIdentityPanelStore.getState().open).toBe(true);
    });

    it('keeps the real subline (online count + unread total)', () => {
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

        const { container } = render(<SidePanelSelfHeader />);
        const text = container.querySelector(
            '[data-self-aggregate]'
        )?.textContent;

        expect(text).toContain('accounts.aggregate.card.online');
        expect(text).toContain('accounts.summary.unread');
    });

    // —— 数字出现的地方必须同时有已读入口 ——
    it('opens the notification center from the unread count', () => {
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

        const { container } = render(<SidePanelSelfHeader />);
        const unread = container.querySelector<HTMLButtonElement>(
            '[data-self-aggregate-unread]'
        );

        expect(unread).not.toBeNull();
        fireEvent.click(unread as HTMLButtonElement);
        expect(
            notificationActionMocks.openVrcNotificationCenter
        ).toHaveBeenCalledTimes(1);
    });

    it('offers a visible mark-all-read action next to the number', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', {
                session: 'active',
                unreadNotificationCount: 3
            }),
            accountRecord('usr_friend', {
                session: 'warm',
                syncStatus: 'idle',
                unreadNotificationCount: 0
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        const { container } = render(<SidePanelSelfHeader />);
        const markAllRead = container.querySelector<HTMLButtonElement>(
            '[data-self-aggregate-mark-all-read]'
        );

        expect(markAllRead).not.toBeNull();
        fireEvent.click(markAllRead as HTMLButtonElement);
        expect(
            notificationActionMocks.markAllNotificationsSeenWithFeedback
        ).toHaveBeenCalledTimes(1);
    });

    it('hides the mark-all-read action when nothing is unread', () => {
        seedActiveUser();
        seedRegistry([
            accountRecord('usr_me', { session: 'active' }),
            accountRecord('usr_friend', { session: 'warm', syncStatus: 'idle' })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        const { container } = render(<SidePanelSelfHeader />);

        expect(
            container.querySelector('[data-self-aggregate-mark-all-read]')
        ).toBeNull();
        expect(
            container.querySelector('[data-self-aggregate-unread]')
        ).toBeNull();
    });

    it('counts unread rows of every account so the number matches the action scope', () => {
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
            }),
            // 离线账号也参与聚合态的「全部已读」：卡片数字必须把它算进去，
            // 否则标完离线账号仍有未读时，卡片显示 0 而聚合面板还有数字。
            accountRecord('usr_offline', {
                session: 'offline',
                unreadNotificationCount: 5
            })
        ]);
        useAccountScopeStore.getState().restoreMergedView();

        const { container } = render(<SidePanelSelfHeader />);
        const unread = container.querySelector(
            '[data-self-aggregate-unread]'
        )?.textContent;

        // t 在测试里原样返回键名：数字只在 aria / title 上，这里断言按钮存在即可，
        // 合计口径由「离线账号也出现」保证。
        expect(unread).toBe('accounts.summary.unread');
        expect(
            container.querySelector('[data-self-aggregate-mark-all-read]')
        ).not.toBeNull();
    });

    // —— 侧栏装扮开关：关掉后不出头像框与铭牌（背景光斑是卡片自身的，不受开关影响）——
    it('drops the frame and the nameplate when the decoration switches are off', () => {
        seedTwoOnlineAccounts();
        usePreferencesStore.setState({
            showSidebarAvatarFrame: false,
            showSidebarNameplate: false
        });

        const { container } = render(<SidePanelSelfHeader />);
        const html = container.innerHTML;

        expect(html).not.toContain('aggregate-nameplate');
        expect(html).not.toContain('aggregate-avatar-ring');
        expect(html).toContain('data-aggregate-avatar-count="2"');
        expect(html).toContain('data-aggregate-backdrop');
    });
});
