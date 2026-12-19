// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import {
    cloneElement,
    createContext,
    isValidElement,
    useContext,
    useMemo,
    type PropsWithChildren,
    type ReactNode
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    DEFAULT_PREFERENCES,
    usePreferencesStore
} from '@/state/preferencesStore';
import { useSessionStore } from '@/state/sessionStore';
import { useShellStore } from '@/state/shellStore';

const mocks = vi.hoisted(() => ({
    setSimpleModePreference: vi.fn(),
    setThemeModePreference: vi.fn(),
    openQuickSearch: vi.fn()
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
        openQuickSearch: mocks.openQuickSearch,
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

// 受控的下拉菜单替身：保留 open / onOpenChange 语义，便于断言「点开后展开、点菜单项后收起」。
vi.mock('@/ui/shadcn/dropdown-menu', () => {
    const MenuContext = createContext<{
        open: boolean;
        setOpen: (open: boolean) => void;
    }>({ open: false, setOpen: () => undefined });

    return {
        DropdownMenu: ({
            open,
            onOpenChange,
            children
        }: PropsWithChildren<{
            open?: boolean;
            onOpenChange?: (open: boolean) => void;
        }>) => {
            const value = useMemo(
                () => ({
                    open: Boolean(open),
                    setOpen: (next: boolean) => onOpenChange?.(next)
                }),
                [open, onOpenChange]
            );
            return (
                <MenuContext.Provider value={value}>
                    {children}
                </MenuContext.Provider>
            );
        },
        DropdownMenuTrigger: ({ render }: { render?: ReactNode }) => {
            const { open, setOpen } = useContext(MenuContext);
            if (!isValidElement(render)) {
                return null;
            }
            return cloneElement(
                render as React.ReactElement<Record<string, unknown>>,
                {
                    'aria-expanded': open,
                    onClick: () => setOpen(!open)
                }
            );
        },
        DropdownMenuContent: ({ children }: PropsWithChildren) => {
            const { open } = useContext(MenuContext);
            return open ? <div role="menu">{children}</div> : null;
        },
        DropdownMenuGroup: ({ children }: PropsWithChildren) => (
            <div>{children}</div>
        ),
        DropdownMenuItem: ({
            children,
            onClick
        }: PropsWithChildren<{ onClick?: () => void }>) => {
            const { setOpen } = useContext(MenuContext);
            return (
                <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                        onClick?.();
                        setOpen(false);
                    }}
                >
                    {children}
                </button>
            );
        },
        DropdownMenuShortcut: ({ children }: PropsWithChildren) => (
            <span>{children}</span>
        )
    };
});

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

function SidebarMoreMenuHarness() {
    const { sidebarMoreMenuAction } = useTitleBarActions();
    return <div>{sidebarMoreMenuAction}</div>;
}

function setSimpleMode(simpleMode: boolean) {
    usePreferencesStore
        .getState()
        .hydratePreferences({ ...DEFAULT_PREFERENCES, simpleMode });
}

function menuItems() {
    return screen.getAllByRole('menuitem');
}

beforeEach(() => {
    mocks.setSimpleModePreference.mockReset();
    mocks.setThemeModePreference.mockReset();
    mocks.openQuickSearch.mockReset();
    mocks.setSimpleModePreference.mockResolvedValue(true);
    mocks.setThemeModePreference.mockResolvedValue(undefined);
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
    it('no longer renders the toggle in full mode', () => {
        setSimpleMode(false);
        render(<TitleBarActionsHarness />);

        expect(
            screen.queryByRole('button', { name: 'app_menu.full_mode' })
        ).toBeNull();
        expect(
            screen.queryByRole('button', { name: 'app_menu.simple_mode' })
        ).toBeNull();
        expect(document.querySelector('[data-simple-mode]')).toBeNull();
        // 完整模式：低频按钮与装饰都还在。
        expect(screen.queryByTestId('theme-toggle')).not.toBeNull();
        expect(screen.queryByTestId('titlebar-separator')).not.toBeNull();
    });

    it('no longer renders the toggle in simple mode either', () => {
        setSimpleMode(true);
        render(<TitleBarActionsHarness />);

        expect(
            screen.queryByRole('button', { name: 'app_menu.simple_mode' })
        ).toBeNull();
        expect(document.querySelector('[data-simple-mode]')).toBeNull();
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
    });

    it('keeps the shortcut hint panel out of simple mode', () => {
        setSimpleMode(true);
        useShellStore.setState({ shortcutHintsVisible: true });
        render(<TitleBarActionsHarness />);

        expect(screen.queryByTestId('shortcut-hint-panel')).toBeNull();
    });
});

describe('sidebar window mode more menu', () => {
    it('expands quick search and the theme toggle', () => {
        setSimpleMode(false);
        render(<SidebarMoreMenuHarness />);

        expect(screen.queryByRole('menu')).toBeNull();
        const trigger = screen.getByRole('button', { name: 'app_menu.more' });
        expect(trigger.getAttribute('data-titlebar-more')).toBe('true');

        fireEvent.click(trigger);

        const items = menuItems();
        expect(items).toHaveLength(2);
        expect(items[0]?.textContent).toContain('app_menu.quick_search');
        expect(items[0]?.textContent).toContain('Ctrl+K');
        expect(items[1]?.textContent).toContain('nav_tooltip.toggle_theme');
    });

    it('opens quick search and closes the menu', () => {
        setSimpleMode(false);
        render(<SidebarMoreMenuHarness />);

        fireEvent.click(screen.getByRole('button', { name: 'app_menu.more' }));
        fireEvent.click(menuItems()[0] as HTMLElement);

        expect(mocks.openQuickSearch).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('switches the theme and closes the menu', async () => {
        setSimpleMode(false);
        render(<SidebarMoreMenuHarness />);

        fireEvent.click(screen.getByRole('button', { name: 'app_menu.more' }));
        await act(async () => {
            fireEvent.click(menuItems()[1] as HTMLElement);
        });

        // 测试环境解析出的主题是深色：点一下切到浅色。
        expect(mocks.setThemeModePreference).toHaveBeenCalledWith('light');
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('keeps both items in simple mode', () => {
        setSimpleMode(true);
        render(<SidebarMoreMenuHarness />);

        fireEvent.click(screen.getByRole('button', { name: 'app_menu.more' }));

        const items = menuItems();
        expect(items).toHaveLength(2);
        expect(items[0]?.textContent).toContain('app_menu.quick_search');
        expect(items[1]?.textContent).toContain('nav_tooltip.toggle_theme');
    });
});
