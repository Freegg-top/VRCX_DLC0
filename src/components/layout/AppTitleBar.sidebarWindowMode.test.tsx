// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
    setThemeModePreference: vi.fn(),
    openQuickSearch: vi.fn()
}));

vi.mock('react-router', () => ({
    useLocation: () => ({ pathname: '/feed' }),
    useNavigate: () => vi.fn()
}));

vi.mock('@/services/preferencesService', () => ({
    setSimpleModePreference: vi.fn(),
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

vi.mock('@/services/shellIntegrationService', () => ({
    closeWindow: vi.fn(() => Promise.resolve()),
    minimizeWindow: vi.fn(() => Promise.resolve()),
    toggleMaximizeWindow: vi.fn(() => Promise.resolve())
}));

vi.mock('@/state/privacyLockPhase', () => ({
    usePrivacyLockCovering: () => false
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

vi.mock('./useWindowChromeState', () => ({
    useWindowChromeState: () => ({
        maximized: false,
        docked: false,
        focused: true
    })
}));

vi.mock('./AppMenuBar', () => ({
    AppMenuBar: () => (
        <button type="button" data-testid="app-menu-bar">
            <span className="vrcx-0-brand">VRCX_DLC0</span>
        </button>
    )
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

import { AppTitleBar } from './AppTitleBar';

function setWindowDisplayMode(mode: 'normal' | 'sidebar') {
    useShellStore.setState({
        windowDisplayMode: mode
    } as Partial<ReturnType<typeof useShellStore.getState>>);
}

function setSimpleMode(simpleMode: boolean) {
    usePreferencesStore
        .getState()
        .hydratePreferences({ ...DEFAULT_PREFERENCES, simpleMode });
}

beforeEach(() => {
    mocks.setThemeModePreference.mockReset();
    mocks.openQuickSearch.mockReset();
    useSessionStore.getState().setSessionPhase('ready');
    useShellStore.setState({
        windowDisplayMode: 'normal',
        shortcutHintsVisible: false,
        windowAlwaysOnTop: false
    } as Partial<ReturnType<typeof useShellStore.getState>>);
    setSimpleMode(false);
});

afterEach(() => {
    cleanup();
});

describe('AppTitleBar sidebar window mode', () => {
    it('shows the brand as plain draggable text instead of a menu button', () => {
        setWindowDisplayMode('sidebar');
        render(<AppTitleBar />);

        // 不是按钮：点不出菜单、键盘聚焦不到。
        expect(screen.queryByTestId('app-menu-bar')).toBeNull();
        const brand = screen.getByText('VRCX_DLC0');
        expect(brand.tagName).toBe('SPAN');
        expect(brand.className).toContain('vrcx-0-brand');
        expect(brand.className).toContain('pointer-events-none');
        expect(brand.closest('button')).toBeNull();
        expect(brand.closest('[role="button"]')).toBeNull();
        expect(brand.getAttribute('tabindex')).toBeNull();

        // 文字所在的区域是窗口拖动区（Tauri 只认按下那个元素自己的属性）：
        // 文字自己 pointer-events-none，按下的目标就是外面这层带属性的容器。
        expect(brand.hasAttribute('data-tauri-drag-region')).toBe(true);
        const dragRegion = brand.closest('[data-titlebar-brand="true"]');
        expect(dragRegion).not.toBeNull();
        expect(dragRegion?.hasAttribute('data-tauri-drag-region')).toBe(true);
        // 菜单外面那层「阻止冒泡」的容器在这个模式下不再出现。
        expect(
            document.querySelector('[data-titlebar-interactive="true"]')
        ).toBeNull();
    });

    it('does not maximize on double click', () => {
        setWindowDisplayMode('sidebar');
        render(<AppTitleBar />);

        const brand = screen.getByText('VRCX_DLC0');
        const dragRegion = brand.closest(
            '[data-titlebar-brand="true"]'
        ) as HTMLElement;
        const documentDoubleClick = vi.fn();
        document.addEventListener('dblclick', documentDoubleClick);

        fireEvent.doubleClick(dragRegion);

        expect(documentDoubleClick).not.toHaveBeenCalled();
        document.removeEventListener('dblclick', documentDoubleClick);
    });

    it('drops the quick search / theme toggle / simple mode buttons from the bar', () => {
        setWindowDisplayMode('sidebar');
        render(<AppTitleBar />);

        expect(
            screen.queryByRole('button', { name: /app_menu\.quick_search/ })
        ).toBeNull();
        expect(screen.queryByTestId('theme-toggle')).toBeNull();
        expect(document.querySelector('[data-simple-mode]')).toBeNull();
        // 换成「更多」按钮 + 通知 + 还原完整窗口。
        expect(
            screen.getByRole('button', { name: 'app_menu.more' })
        ).not.toBeNull();
        expect(
            screen.getByRole('button', { name: 'app_menu.restore_full_window' })
        ).not.toBeNull();
    });

    it('keeps the more button in simple mode', () => {
        setWindowDisplayMode('sidebar');
        setSimpleMode(true);
        render(<AppTitleBar />);

        const trigger = screen.getByRole('button', { name: 'app_menu.more' });
        fireEvent.click(trigger);
        expect(screen.getAllByRole('menuitem')).toHaveLength(2);
    });

    it('keeps the menu button and the direct actions in normal window mode', () => {
        setWindowDisplayMode('normal');
        render(<AppTitleBar />);

        expect(screen.queryByTestId('app-menu-bar')).not.toBeNull();
        expect(
            document.querySelector('[data-titlebar-brand="true"]')
        ).toBeNull();
        expect(
            screen.getByRole('button', { name: /app_menu\.quick_search/ })
        ).not.toBeNull();
        expect(screen.queryByTestId('theme-toggle')).not.toBeNull();
        // 简洁模式开关已经挪到右侧栏底部。
        expect(document.querySelector('[data-simple-mode]')).toBeNull();
        expect(
            screen.queryByRole('button', { name: 'app_menu.more' })
        ).toBeNull();
    });
});
