import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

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

function renderNavMenu(unsupportedKeys: string[]) {
    return renderToStaticMarkup(
        <SidebarProvider>
            <AppNavMenuContent
                menuItems={[]}
                unsupportedKeys={unsupportedKeys}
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
});

describe('AppNavMenuContent unsupported notice', () => {
    it('appends a disabled notice listing the ignored keys', () => {
        const markup = renderNavMenu(['explore-instances', 'charts-instance']);

        expect(markup).toContain('nav.unsupported_items 2');
        // title 里列出被忽略的 key
        expect(markup).toContain('explore-instances');
        expect(markup).toContain('charts-instance');
        // 禁用态：按钮不可点击
        expect(markup).toContain('disabled=""');
    });

    it('renders no notice when every layout key is supported', () => {
        const markup = renderNavMenu([]);

        expect(markup).not.toContain('nav.unsupported_items');
    });
});
