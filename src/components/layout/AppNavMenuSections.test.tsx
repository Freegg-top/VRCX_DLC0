// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { SidebarProvider } from '@/ui/shadcn/sidebar';

import { AppNavFooter, AppNavMenuContent } from './AppNavMenuSections';
import type { NavMenuItem } from './navMenuModel';

// 覆盖全局 mock 的 t：让带 { count } 的文案能插值，便于断言被忽略的条目数量。
vi.mock('react-i18next', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-i18next')>();
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string, options?: { count?: number }) =>
                typeof options?.count === 'number'
                    ? `${key} ${options.count}`
                    : key,
            i18n: { language: 'en' },
            ready: true
        })
    };
});

// 真实挂载（不是 renderToStaticMarkup）时 SidebarProvider 的 use-mobile 会读 matchMedia。
beforeAll(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false
    }));
});

afterEach(() => {
    cleanup();
});

type NavMenuOverrides = {
    menuItems?: NavMenuItem[];
    isCollapsed?: boolean;
    onSelect?: (entry: NavMenuItem) => void;
};

function navMenuElement(
    unsupportedKeys: string[],
    onCleanUnsupportedKeys: () => void | Promise<void> = () => undefined,
    {
        menuItems = [],
        isCollapsed = false,
        onSelect = () => undefined
    }: NavMenuOverrides = {}
) {
    return (
        <SidebarProvider open={!isCollapsed}>
            <AppNavMenuContent
                menuItems={menuItems}
                unsupportedKeys={unsupportedKeys}
                onCleanUnsupportedKeys={onCleanUnsupportedKeys}
                isCollapsed={isCollapsed}
                shortcutHintsVisible={false}
                shortcutPositionByIndex={new Map()}
                activeIndex=""
                pathname="/feed"
                notifiedKeys={new Set()}
                hasNotifications={false}
                onSelect={onSelect}
                onMarkAllRead={() => undefined}
                onCreateDashboard={() => undefined}
                onEditDashboard={() => undefined}
                onDeleteDashboard={() => undefined}
                onUnpinTool={() => undefined}
                onOpenCustomNav={() => undefined}
            />
        </SidebarProvider>
    );
}

function renderNavMenu(unsupportedKeys: string[]) {
    return renderToStaticMarkup(navMenuElement(unsupportedKeys));
}

const folderMenuItems: NavMenuItem[] = [
    {
        index: 'folder-a',
        title: 'folder_a.title',
        children: [
            { index: 'feed', title: 'nav_tooltip.feed', path: '/feed' },
            {
                index: 'game-log',
                title: 'nav_tooltip.game_log',
                path: '/game-log'
            }
        ]
    },
    {
        index: 'folder-b',
        title: 'folder_b.title',
        children: [
            { index: 'search', title: 'nav_tooltip.search', path: '/search' }
        ]
    }
];

describe('AppNavFooter', () => {
    it('highlights the settings menu while the settings page is open', () => {
        const markup = renderToStaticMarkup(
            <SidebarProvider>
                <AppNavFooter
                    sidebarOpen
                    settingsActive
                    shortcutHintsVisible={false}
                    onNavigateSettings={() => undefined}
                    onToggleSidebar={() => undefined}
                />
            </SidebarProvider>
        );

        expect(markup).toContain('data-active=""');
    });

    it('shows settings and sidebar shortcut keys while hints are visible', () => {
        const markup = renderToStaticMarkup(
            <SidebarProvider>
                <AppNavFooter
                    sidebarOpen
                    settingsActive={false}
                    shortcutHintsVisible
                    onNavigateSettings={() => undefined}
                    onToggleSidebar={() => undefined}
                />
            </SidebarProvider>
        );

        expect(markup).toContain('data-slot="kbd"');
        expect(markup).toContain('>,</kbd>');
        expect(markup).toContain('>B</kbd>');
    });

    it('always offers the collapse-menu entry and never the pin variant', () => {
        const renderFooter = (sidebarOpen: boolean) =>
            renderToStaticMarkup(
                <SidebarProvider open={sidebarOpen}>
                    <AppNavFooter
                        sidebarOpen={sidebarOpen}
                        settingsActive={false}
                        shortcutHintsVisible={false}
                        onNavigateSettings={() => undefined}
                        onToggleSidebar={() => undefined}
                    />
                </SidebarProvider>
            );

        const collapsed = renderFooter(false);
        const expanded = renderFooter(true);
        expect(collapsed).toContain('nav_tooltip.expand_menu');
        expect(expanded).toContain('nav_tooltip.collapse_menu');
        for (const markup of [collapsed, expanded]) {
            // 图标永远是 lucide PanelLeft（老版 ri-side-bar-line），不再是图钉。
            expect(markup).toContain('lucide-panel-left');
            expect(markup).not.toContain('lucide-pin');
            expect(markup).not.toContain('nav_tooltip.pin_nav');
            expect(markup).not.toContain('nav_tooltip.unpin_nav');
            expect(markup).not.toContain('nav_tooltip.collapse_nav');
            expect(markup).not.toContain('nav_tooltip.expand_nav');
        }
    });

    it('toggles the navigation from the collapse-menu entry', () => {
        const onToggleSidebar = vi.fn();
        render(
            <SidebarProvider>
                <AppNavFooter
                    sidebarOpen
                    settingsActive={false}
                    shortcutHintsVisible={false}
                    onNavigateSettings={() => undefined}
                    onToggleSidebar={onToggleSidebar}
                />
            </SidebarProvider>
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'nav_tooltip.collapse_menu' })
        );

        expect(onToggleSidebar).toHaveBeenCalledTimes(1);
    });
});

describe('AppNavMenuContent folder dropdowns', () => {
    it('keeps a single folder dropdown open while collapsed', async () => {
        render(
            navMenuElement([], undefined, {
                menuItems: folderMenuItems,
                isCollapsed: true
            })
        );

        fireEvent.click(screen.getByRole('button', { name: 'folder_a.title' }));

        expect(await screen.findByRole('menu')).toBeTruthy();
        expect(screen.getAllByRole('menu')).toHaveLength(1);
        expect(
            screen.getByRole('menuitem', { name: 'nav_tooltip.feed' })
        ).toBeTruthy();

        // 点另一个文件夹：前一个下拉关掉，同一时刻只剩一个。
        fireEvent.click(screen.getByRole('button', { name: 'folder_b.title' }));

        await waitFor(() => {
            expect(screen.getAllByRole('menu')).toHaveLength(1);
        });
        expect(
            screen.getByRole('menuitem', { name: 'nav_tooltip.search' })
        ).toBeTruthy();
        expect(
            screen.queryByRole('menuitem', { name: 'nav_tooltip.feed' })
        ).toBeNull();
    });

    it('closes the dropdown once an entry is picked', async () => {
        const onSelect = vi.fn();
        render(
            navMenuElement([], undefined, {
                menuItems: folderMenuItems,
                isCollapsed: true,
                onSelect
            })
        );

        fireEvent.click(screen.getByRole('button', { name: 'folder_a.title' }));
        fireEvent.click(
            await screen.findByRole('menuitem', { name: 'nav_tooltip.feed' })
        );

        expect(onSelect).toHaveBeenCalledTimes(1);
        expect(onSelect.mock.calls[0][0].index).toBe('feed');
        await waitFor(() => {
            expect(screen.queryByRole('menu')).toBeNull();
        });
    });

    it('drops the open dropdown when the navigation expands again', async () => {
        const view = render(
            navMenuElement([], undefined, {
                menuItems: folderMenuItems,
                isCollapsed: true
            })
        );

        fireEvent.click(screen.getByRole('button', { name: 'folder_a.title' }));
        expect(await screen.findByRole('menu')).toBeTruthy();

        view.rerender(
            navMenuElement([], undefined, {
                menuItems: folderMenuItems,
                isCollapsed: false
            })
        );
        await waitFor(() => {
            expect(screen.queryByRole('menu')).toBeNull();
        });

        // 再折回来也不会自己弹开（展开时 id 已归零）。
        view.rerender(
            navMenuElement([], undefined, {
                menuItems: folderMenuItems,
                isCollapsed: true
            })
        );
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('keeps folders inline while expanded', async () => {
        const onSelect = vi.fn();
        render(
            navMenuElement([], undefined, {
                menuItems: folderMenuItems,
                isCollapsed: false,
                onSelect
            })
        );

        // 展开态：没有下拉，只有内联的子条目。
        expect(screen.queryByRole('menu')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'folder_a.title' }));

        const entry = await screen.findByText('nav_tooltip.feed');
        expect(entry.closest('[role="menuitem"]')).toBeNull();
        expect(screen.queryByRole('menu')).toBeNull();

        fireEvent.click(entry);
        expect(onSelect).toHaveBeenCalledTimes(1);
    });
});

describe('AppNavMenuContent unsupported notice', () => {
    it('appends a clickable notice listing the readable names', () => {
        const markup = renderNavMenu(['explore-instances', 'unknown-key']);

        expect(markup).toContain('nav.unsupported_items 2');
        // 可读名称：静态映射里的走兜底名，没有映射的原样显示 key。
        expect(markup).toContain('探索实例');
        expect(markup).toContain('unknown-key');
        // 不再是禁用态：点击会弹出对话框。
        expect(markup).not.toContain('disabled=""');
    });

    it('renders no notice when every layout key is supported', () => {
        const markup = renderNavMenu([]);

        expect(markup).not.toContain('nav.unsupported_items');
    });

    it('opens a dialog that lists the entries and cleans them on request', async () => {
        const onClean = vi.fn(() => Promise.resolve());
        render(navMenuElement(['explore-instances'], onClean));

        fireEvent.click(
            screen.getByRole('button', { name: 'nav.unsupported_items 1' })
        );

        expect(
            await screen.findByText('nav.unsupported_dialog.title')
        ).toBeTruthy();
        expect(screen.getByText('探索实例')).toBeTruthy();
        expect(screen.getByText('explore-instances')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'nav.unsupported_dialog.clean'
            })
        );

        await waitFor(() => {
            expect(onClean).toHaveBeenCalledTimes(1);
        });
        // 清理完成后对话框关闭。
        await waitFor(() => {
            expect(
                screen.queryByText('nav.unsupported_dialog.title')
            ).toBeNull();
        });
    });

    it('keeps the dialog open when cleaning fails', async () => {
        const onClean = vi.fn(() => Promise.reject(new Error('boom')));
        render(navMenuElement(['explore-instances'], onClean));

        fireEvent.click(
            screen.getByRole('button', { name: 'nav.unsupported_items 1' })
        );
        expect(
            await screen.findByText('nav.unsupported_dialog.title')
        ).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'nav.unsupported_dialog.clean'
            })
        );

        await waitFor(() => {
            expect(onClean).toHaveBeenCalledTimes(1);
        });
        expect(screen.queryByText('nav.unsupported_dialog.title')).toBeTruthy();
    });
});
