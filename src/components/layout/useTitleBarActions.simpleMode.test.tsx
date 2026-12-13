// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    DEFAULT_PREFERENCES,
    usePreferencesStore
} from '@/state/preferencesStore';
import { useSessionStore } from '@/state/sessionStore';
import { useShellStore } from '@/state/shellStore';

const mocks = vi.hoisted(() => ({
    setSimpleModePreference: vi.fn(),
    setThemeModePreference: vi.fn()
}));

vi.mock('react-router', () => ({
    useLocation: () => ({ pathname: '/feed' }),
    useNavigate: () => vi.fn()
}));

vi.mock('@/services/preferencesService', () => ({
    setSimpleModePreference: mocks.setSimpleModePreference,
    setThemeModePreference: mocks.setThemeModePreference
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
    openOrInstallLatestAvailableUpdate: vi.fn(),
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
    ShortcutHintPanel: () => <div data-testid="shortcut-hint-panel" />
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

vi.mock('./useRightSidePanelVisibility', () => ({
    useRightSidePanelVisibility: () => ({
        sidePanelOpen: true,
        toggleSidePanelOpen: vi.fn()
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
    AnimatedThemeToggler: ({
        'aria-label': ariaLabel
    }: {
        'aria-label'?: string;
    }) => (
        <button
            type="button"
            data-testid="theme-toggle"
            aria-label={ariaLabel}
        />
    )
}));

import { useTitleBarActions } from './useTitleBarActions';

function TitleBarActionsHarness() {
    const { actions } = useTitleBarActions();
    return <div>{actions}</div>;
}

function setSimpleMode(simpleMode: boolean) {
    usePreferencesStore
        .getState()
        .hydratePreferences({ ...DEFAULT_PREFERENCES, simpleMode });
}

beforeEach(() => {
    mocks.setSimpleModePreference.mockReset();
    mocks.setThemeModePreference.mockReset();
    mocks.setSimpleModePreference.mockResolvedValue(true);
    useSessionStore.getState().setSessionPhase('ready');
    useShellStore.setState({
        windowDisplayMode: 'normal',
        shortcutHintsVisible: false,
        windowAlwaysOnTop: false
    } as Partial<ReturnType<typeof useShellStore.getState>>);
});

afterEach(() => {
    cleanup();
});

describe('title bar simple mode toggle', () => {
    it('renders the toggle in full mode and switches on click', async () => {
        setSimpleMode(false);
        render(<TitleBarActionsHarness />);

        const toggle = screen.getByRole('button', {
            name: 'app_menu.full_mode'
        });
        expect(toggle.getAttribute('aria-pressed')).toBe('false');
        // 完整模式：低频按钮与装饰都还在。
        expect(screen.queryByTestId('theme-toggle')).not.toBeNull();
        expect(screen.queryByTestId('titlebar-separator')).not.toBeNull();

        await act(async () => {
            fireEvent.click(toggle);
        });
        expect(mocks.setSimpleModePreference).toHaveBeenCalledWith(true);
    });

    it('still renders the toggle in simple mode and hides the low-frequency actions', async () => {
        setSimpleMode(true);
        render(<TitleBarActionsHarness />);

        const toggle = screen.getByRole('button', {
            name: 'app_menu.simple_mode'
        });
        expect(toggle.getAttribute('aria-pressed')).toBe('true');
        expect(screen.queryByTestId('theme-toggle')).toBeNull();
        expect(screen.queryByTestId('titlebar-separator')).toBeNull();
        // 快捷搜索 / 通知 / 好友侧栏开关照旧。
        expect(
            screen.getByRole('button', { name: /app_menu\.quick_search/ })
        ).not.toBeNull();
        expect(
            screen.getByRole('button', {
                name: 'app_menu.hide_friends_sidebar'
            })
        ).not.toBeNull();

        await act(async () => {
            fireEvent.click(toggle);
        });
        expect(mocks.setSimpleModePreference).toHaveBeenCalledWith(false);
    });

    it('keeps the tooltip and drops the shortcut hint panel in simple mode', () => {
        setSimpleMode(true);
        useShellStore.setState({ shortcutHintsVisible: true });
        render(<TitleBarActionsHarness />);

        expect(screen.queryByTestId('shortcut-hint-panel')).toBeNull();
        // 面板不渲染时 tooltip 必须照常出现（否则按钮没有任何说明）。
        expect(
            screen
                .getAllByRole('tooltip')
                .some((element) =>
                    element.textContent?.includes('app_menu.simple_mode')
                )
        ).toBe(true);
    });
});
