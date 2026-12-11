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

function navMenuElement(
    unsupportedKeys: string[],
    onCleanUnsupportedKeys: () => void | Promise<void> = () => undefined
) {
    return (
        <SidebarProvider>
            <AppNavMenuContent
                menuItems={[]}
                unsupportedKeys={unsupportedKeys}
                onCleanUnsupportedKeys={onCleanUnsupportedKeys}
                isCollapsed={false}
                shortcutHintsVisible={false}
                shortcutPositionByIndex={new Map()}
                activeIndex=""
                pathname="/feed"
                notifiedKeys={new Set()}
                hasNotifications={false}
                onSelect={() => undefined}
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

describe('AppNavFooter', () => {
    it('highlights the settings menu while the settings page is open', () => {
        const markup = renderToStaticMarkup(
            <SidebarProvider>
                <AppNavFooter
                    sidebarOpen
                    pinToggle={false}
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
                    pinToggle={false}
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

    it('shows pin and unpin instead of expand and collapse while hover peek is on', () => {
        const render = (sidebarOpen: boolean, pinToggle: boolean) =>
            renderToStaticMarkup(
                <SidebarProvider open={sidebarOpen}>
                    <AppNavFooter
                        sidebarOpen={sidebarOpen}
                        pinToggle={pinToggle}
                        settingsActive={false}
                        shortcutHintsVisible={false}
                        onNavigateSettings={() => undefined}
                        onToggleSidebar={() => undefined}
                    />
                </SidebarProvider>
            );

        expect(render(false, true)).toContain('nav_tooltip.pin_nav');
        expect(render(true, true)).toContain('nav_tooltip.unpin_nav');
        expect(render(false, false)).toContain('nav_tooltip.expand_nav');
        expect(render(true, false)).toContain('nav_tooltip.collapse_nav');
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
