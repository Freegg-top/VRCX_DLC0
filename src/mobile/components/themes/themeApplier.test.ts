// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest';

import type { CommunityThemeInstallMetadata } from '../../bindings';
import {
    applyMobileThemeAppearance,
    applyMobileThemeColor,
    applyMobileThemeMode,
    clearMobileThemeColorInlineProperties,
    getResolvedMobileThemeMode,
    resolveMobileThemeMode,
    setMobileThemeCssLayers,
    type MobileThemeAppearanceInput
} from './themeApplier';

/**
 * 主题应用器：只碰 DOM（根节点 class / 属性 / 内联变量 + head 里的 style 分层）。
 *
 * 覆盖桌面 `themeService.applyThemeMode` / `applyThemeColor` /
 * `setCommunityThemeAppearanceControl` 与 `vrcx0CssLayerService` 的对应行为，
 * 并确认没有任何窗口 / 缩放 / 托盘调用（这些在移动端根本不存在）。
 */
function installed(
    overrides: Partial<CommunityThemeInstallMetadata> = {}
): CommunityThemeInstallMetadata {
    return {
        themeId: 'aurora',
        themeName: 'Aurora',
        version: '1.0.0',
        sourceUrl: 'https://example.test/aurora/theme.css',
        sha256: 'abc',
        installedAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        darkMode: true,
        accentMode: true,
        modeSwitch: true,
        ...overrides
    };
}

function appearance(
    overrides: Partial<MobileThemeAppearanceInput> = {}
): MobileThemeAppearanceInput {
    return {
        themeMode: 'system',
        themeColor: 'default',
        accentOverride: false,
        enabled: false,
        installedTheme: null,
        installedCss: '',
        overrideCss: '',
        overrideCssEnabled: false,
        ...overrides
    };
}

function layers(): string[] {
    return [
        ...document.head.querySelectorAll('style[data-vrcx-0-css-layer]')
    ].map((element) => element.getAttribute('data-vrcx-0-css-layer') ?? '');
}

describe('themeApplier', () => {
    beforeEach(() => {
        document.head
            .querySelectorAll('style[data-vrcx-0-css-layer]')
            .forEach((element) => element.remove());
        const root = document.documentElement;
        root.className = '';
        root.removeAttribute('style');
        root.removeAttribute('data-theme');
        root.removeAttribute('data-theme-color');
        root.removeAttribute('data-vrcx-0-community-theme-appearance');
        root.removeAttribute('data-vrcx-0-community-theme-accent');
        document
            .querySelectorAll('meta[name="theme-color"]')
            .forEach((meta) => meta.remove());
        window.matchMedia = ((query: string) => ({
            matches: false,
            media: query,
            onchange: null,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
            addListener: () => undefined,
            removeListener: () => undefined,
            dispatchEvent: () => false
        })) as unknown as typeof window.matchMedia;
    });

    it('明暗：class + data-theme + color-scheme + 状态栏色', () => {
        const meta = document.createElement('meta');
        meta.setAttribute('name', 'theme-color');
        meta.setAttribute('media', '(prefers-color-scheme: light)');
        document.head.appendChild(meta);

        expect(applyMobileThemeMode('dark')).toBe('dark');
        const root = document.documentElement;
        expect(root.classList.contains('dark')).toBe(true);
        expect(root.getAttribute('data-theme')).toBe('dark');
        expect(root.style.colorScheme).toBe('dark');
        expect(meta.getAttribute('content')).toBe('#0a0a0a');
        expect(meta.hasAttribute('media')).toBe(false);

        applyMobileThemeMode('light');
        expect(root.classList.contains('dark')).toBe(false);
        expect(root.getAttribute('data-theme')).toBe('light');
        expect(meta.getAttribute('content')).toBe('#ffffff');
    });

    it('明暗：旧值与未知值归一', () => {
        expect(resolveMobileThemeMode('midnight')).toBe('dark');
        expect(resolveMobileThemeMode('darkblue')).toBe('system');
        expect(resolveMobileThemeMode('light')).toBe('light');
        expect(getResolvedMobileThemeMode('system')).toBe('light');
    });

    it('强调色：预设写六个变量，默认色与清空都不留变量', () => {
        applyMobileThemeColor('blue');
        const root = document.documentElement;
        expect(root.getAttribute('data-theme-color')).toBe('blue');
        expect(root.style.getPropertyValue('--vrcx-theme-primary')).toBe(
            'var(--color-blue-600)'
        );
        expect(root.style.getPropertyValue('--vrcx-theme-ring-dark')).toBe(
            'var(--color-blue-400)'
        );

        applyMobileThemeColor('default');
        expect(root.getAttribute('data-theme-color')).toBe('default');
        expect(root.style.getPropertyValue('--vrcx-theme-primary')).toBe('');

        applyMobileThemeColor('#ff0000');
        expect(root.style.getPropertyValue('--vrcx-theme-primary')).toBe(
            '#ff0000'
        );
        expect(
            root.style.getPropertyValue('--vrcx-theme-primary-foreground')
        ).toBe('#ffffff');

        clearMobileThemeColorInlineProperties();
        expect(root.style.getPropertyValue('--vrcx-theme-primary')).toBe('');
    });

    it('主题接管强调色：只写 data-theme-color，不写内联变量', () => {
        applyMobileThemeAppearance(
            appearance({
                themeColor: 'blue',
                enabled: true,
                installedTheme: installed({ accentMode: false })
            })
        );

        const root = document.documentElement;
        expect(root.getAttribute('data-vrcx-0-community-theme-accent')).toBe(
            'theme'
        );
        expect(root.getAttribute('data-theme-color')).toBe('blue');
        expect(root.style.getPropertyValue('--vrcx-theme-primary')).toBe('');
    });

    it('主题锁死明暗：写 appearance 属性并强制明暗；放开后回到保存值', () => {
        applyMobileThemeAppearance(
            appearance({
                themeMode: 'light',
                enabled: true,
                installedTheme: installed({
                    modeSwitch: false,
                    darkMode: true
                })
            })
        );

        const root = document.documentElement;
        expect(
            root.getAttribute('data-vrcx-0-community-theme-appearance')
        ).toBe('dark');
        expect(root.classList.contains('dark')).toBe(true);

        applyMobileThemeAppearance(
            appearance({
                themeMode: 'light',
                enabled: true,
                installedTheme: installed({ modeSwitch: true })
            })
        );
        expect(
            root.hasAttribute('data-vrcx-0-community-theme-appearance')
        ).toBe(false);
        expect(root.classList.contains('dark')).toBe(false);
    });

    it('CSS 分层：按顺序渲染，空层跳过，旧的已知层被清掉', () => {
        const stale = document.createElement('style');
        stale.setAttribute('data-vrcx-0-css-layer', 'installed-theme');
        stale.textContent = ':root { --stale: 1; }';
        document.head.appendChild(stale);
        const foreign = document.createElement('style');
        foreign.setAttribute('data-vrcx-0-css-layer', 'background-image');
        document.head.appendChild(foreign);

        setMobileThemeCssLayers({
            'installed-theme': ':root { --a: 1; }',
            'user-override': ':root { --b: 2; }'
        });

        expect(layers()).toEqual([
            'background-image',
            'installed-theme',
            'user-override'
        ]);
        expect(
            document.head.querySelector(
                'style[data-vrcx-0-css-layer="installed-theme"]'
            )?.textContent
        ).toBe(':root { --a: 1; }');

        setMobileThemeCssLayers({
            'installed-theme': '',
            'user-override': ':root { --b: 2; }'
        });
        expect(layers()).toEqual(['background-image', 'user-override']);
    });

    it('整份外观：启用主题时注入 installed-theme 与 user-override 两层', () => {
        applyMobileThemeAppearance(
            appearance({
                enabled: true,
                installedTheme: installed(),
                installedCss: ':root { --aurora: 1; }',
                overrideCss: ':root { --mine: 1; }',
                overrideCssEnabled: true
            })
        );

        expect(layers()).toEqual(['installed-theme', 'user-override']);

        applyMobileThemeAppearance(
            appearance({
                enabled: false,
                installedTheme: installed(),
                installedCss: ':root { --aurora: 1; }',
                overrideCss: ':root { --mine: 1; }',
                overrideCssEnabled: false
            })
        );

        expect(layers()).toEqual([]);
    });
});
