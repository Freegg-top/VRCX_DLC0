// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { useEffect } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    DEFAULT_PREFERENCES,
    usePreferencesStore
} from '@/state/preferencesStore';
import { useSessionStore } from '@/state/sessionStore';
import { useShellStore } from '@/state/shellStore';

const mocks = vi.hoisted(() => ({
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve())
}));

// 真实的 useRightSidePanelVisibility + 真实的路由：这里验证标题栏按钮在新规则下的表现。
vi.mock('@/services/preferencesService', () => ({
    setSimpleModePreference: vi.fn(),
    setThemeModePreference: vi.fn(),
    setRightSidebarOpenPreference: mocks.setRightSidebarOpenPreference
}));

vi.mock('@/services/background-image/backgroundImageService', () => ({
    isBackgroundImageCustomSourceRotating: () => false,
    refreshBackgroundImage: vi.fn()
}));

vi.mock('@/services/notificationMarkAllSeenService', () => ({
    markAllNotificationsSeenWithFeedback: vi.fn()
}));

vi.mock('@/services/shellNotificationDotService', () => ({
    removeShellMenuNotify: vi.fn()
}));

vi.mock('@/services/themeService', () => ({
    useResolvedThemeMode: () => 'dark'
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('@/services/updateInstallService', () => ({
    openLatestAvailableUpdateDialog: vi.fn(),
    shouldShowUpdateUi: () => false
}));

vi.mock('@/services/vrcNotificationService', () => ({
    openVrcNotificationCenter: vi.fn(),
    setVrcNotificationCenterOpen: vi.fn()
}));

vi.mock('@/services/windowModeService', () => ({
    enterSidebarWindowMode: vi.fn(() => Promise.resolve()),
    restoreNormalWindowMode: vi.fn(() => Promise.resolve()),
    runAfterRestoringNormalWindow: (callback: () => void) => callback(),
    setWindowAlwaysOnTop: vi.fn(() => Promise.resolve())
}));

vi.mock('@/shared/buildLabel', () => ({
    getBuildBadgeLabel: () => ''
}));

vi.mock('@/components/keyboard/shortcutDispatcher', () => ({
    useShortcutHandler: vi.fn()
}));

vi.mock('@/components/keyboard/KeyboardShortcut', () => ({
    KeyboardShortcut: () => null
}));

vi.mock('@/components/keyboard/ShortcutHintPanel', () => ({
    ShortcutHintPanel: () => null
}));

vi.mock('./status-bar/StatusBarHoverCard', () => ({
    StatusBarHoverCard: ({
        trigger,
        children
    }: PropsWithChildren<{ trigger?: ReactNode }>) => (
        <>
            {trigger}
            {children}
        </>
    )
}));

vi.mock('./TitleBarUpdateButton', () => ({
    TitleBarUpdateButton: () => null
}));

vi.mock('./useQuickSearchActions', () => ({
    useQuickSearchActions: () => ({
        openQuickSearch: vi.fn(),
        openDirectAccessFromClipboard: vi.fn()
    })
}));

vi.mock('@/ui/shadcn/tooltip', () => ({
    Tooltip: ({ children }: PropsWithChildren) => <>{children}</>,
    TooltipContent: ({ children }: PropsWithChildren) => (
        <div role="tooltip">{children}</div>
    ),
    TooltipTrigger: ({ render }: { render?: ReactNode }) => <>{render}</>
}));

vi.mock('@/ui/shadcn/context-menu', () => ({
    ContextMenu: ({ children }: PropsWithChildren) => <>{children}</>,
    ContextMenuTrigger: ({ render }: { render?: ReactNode }) => <>{render}</>,
    ContextMenuContent: ({ children }: PropsWithChildren) => <>{children}</>,
    ContextMenuGroup: ({ children }: PropsWithChildren) => <>{children}</>,
    ContextMenuItem: ({ children }: PropsWithChildren) => <>{children}</>
}));

vi.mock('@/ui/shadcn/separator', () => ({
    Separator: () => <span data-testid="titlebar-separator" />
}));

vi.mock('@/ui/shadcn/badge', () => ({
    Badge: ({ children }: PropsWithChildren) => <span>{children}</span>
}));

vi.mock('@/ui/shadcn/animated-theme-toggler', () => ({
    AnimatedThemeToggler: () => (
        <button
            type="button"
            aria-label="theme-toggle"
            data-testid="theme-toggle"
        />
    )
}));

import { useTitleBarActions } from './useTitleBarActions';

function Navigator({ to }: { to: string }) {
    const navigate = useNavigate();
    useEffect(() => {
        navigate(to);
    }, [navigate, to]);
    return null;
}

function TitleBarActionsHarness() {
    const { actions } = useTitleBarActions();
    return <div>{actions}</div>;
}

function renderTitleBar(initialPath: string, navigateTo?: string) {
    return render(
        <MemoryRouter initialEntries={[initialPath]}>
            {navigateTo ? <Navigator to={navigateTo} /> : null}
            <TitleBarActionsHarness />
        </MemoryRouter>
    );
}

function iconClass(button: HTMLElement) {
    return button.querySelector('svg')?.getAttribute('class') ?? '';
}

describe('标题栏好友侧栏按钮在强制收起的页面里', () => {
    beforeEach(() => {
        mocks.setRightSidebarOpenPreference.mockClear();
        useSessionStore.getState().setSessionPhase('ready');
        usePreferencesStore
            .getState()
            .hydratePreferences({ ...DEFAULT_PREFERENCES, simpleMode: false });
        useShellStore.setState({
            rightSidebarOpen: true,
            windowDisplayMode: 'normal',
            shortcutHintsVisible: false,
            windowAlwaysOnTop: false
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('普通页面：按钮可用，点击写开关', async () => {
        renderTitleBar('/feed');

        const button = screen.getByRole('button', {
            name: 'app_menu.hide_friends_sidebar'
        });
        expect(button.getAttribute('aria-disabled')).not.toBe('true');
        expect(iconClass(button)).toContain('lucide-panel-right');

        await act(async () => {
            fireEvent.click(button);
        });

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledWith(false);
    });

    it('小B站：按钮禁用并说明原因，点击不改开关', async () => {
        renderTitleBar('/mini-bili');

        const button = screen.getByRole('button', {
            name: 'app_menu.friends_sidebar_forced_hidden'
        });
        expect(button.getAttribute('aria-disabled')).toBe('true');
        // 图标与「当前实际不可见」一致。
        expect(iconClass(button)).toContain('lucide-panel-right-open');
        expect(
            screen
                .getAllByRole('tooltip')
                .some((element) =>
                    element.textContent?.includes(
                        'app_menu.friends_sidebar_forced_hidden'
                    )
                )
        ).toBe(true);

        await act(async () => {
            fireEvent.click(button);
        });

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });

    it('网易云：按钮禁用并说明原因，点击不改开关', async () => {
        renderTitleBar('/netease-music');

        const button = screen.getByRole('button', {
            name: 'app_menu.friends_sidebar_forced_hidden'
        });
        expect(button.getAttribute('aria-disabled')).toBe('true');

        await act(async () => {
            fireEvent.click(button);
        });

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });

    it('频道页 / 放映厅：按钮禁用并说明原因，点击不改开关', async () => {
        for (const pathname of ['/channel', '/channel/cinema']) {
            const view = renderTitleBar(pathname);

            const button = screen.getByRole('button', {
                name: 'app_menu.friends_sidebar_forced_hidden'
            });
            expect(button.getAttribute('aria-disabled')).toBe('true');
            // 图标与「当前实际不可见」一致。
            expect(iconClass(button)).toContain('lucide-panel-right-open');

            await act(async () => {
                fireEvent.click(button);
            });

            expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
            expect(useShellStore.getState().rightSidebarOpen).toBe(true);

            view.unmount();
        }
    });

    it('离开强制收起的页面：按钮恢复可用', async () => {
        const { rerender } = renderTitleBar('/mini-bili');
        expect(
            screen.getByRole('button', {
                name: 'app_menu.friends_sidebar_forced_hidden'
            })
        ).not.toBeNull();

        rerender(
            <MemoryRouter initialEntries={['/mini-bili']}>
                <Navigator to="/feed" />
                <TitleBarActionsHarness />
            </MemoryRouter>
        );

        const button = screen.getByRole('button', {
            name: 'app_menu.hide_friends_sidebar'
        });
        expect(button.getAttribute('aria-disabled')).not.toBe('true');

        await act(async () => {
            fireEvent.click(button);
        });

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledWith(false);
    });
});
