import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    setWindowTheme: vi.fn(),
    setZoom: vi.fn<(zoom: number) => Promise<void>>()
}));

vi.mock(import('@/platform/tauri/webview'), async (importOriginal) => ({
    ...(await importOriginal()),
    setWindowTheme: mocks.setWindowTheme
}));

vi.mock('@/platform/tauri/client', () => ({
    tauriClient: { webview: { setZoom: mocks.setZoom } }
}));

import { useShellStore } from '@/state/shellStore';

import {
    applyAppFontPreferences,
    applyThemeMode,
    applyZoomLevel,
    resolveAppCjkFontPackForLocale,
    supportsConfigurableCjkFontPack
} from './themeService';

function stubThemeEnvironment(prefersDark: () => boolean) {
    const toggleDarkClass = vi.fn();
    const setRootAttribute = vi.fn();

    vi.stubGlobal('window', {
        matchMedia: vi.fn(() => ({
            get matches() {
                return prefersDark();
            }
        }))
    });
    vi.stubGlobal('document', {
        documentElement: {
            classList: {
                toggle: toggleDarkClass
            },
            hasAttribute: vi.fn(() => false),
            setAttribute: setRootAttribute
        }
    });

    return { toggleDarkClass, setRootAttribute };
}

describe('themeService theme mode', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useShellStore.setState({ themeMode: 'system' });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('releases a forced native theme before resolving system mode', async () => {
        let nativeTheme: 'dark' | 'system' = 'dark';
        const { toggleDarkClass, setRootAttribute } = stubThemeEnvironment(
            () => nativeTheme === 'dark'
        );

        mocks.setWindowTheme.mockImplementation(
            async (value: string | null) => {
                if (value === null) {
                    nativeTheme = 'system';
                }
                return null;
            }
        );
        useShellStore.setState({ themeMode: 'dark' });

        await applyThemeMode('system');

        expect(mocks.setWindowTheme).toHaveBeenCalledWith(null);
        expect(toggleDarkClass).toHaveBeenCalledWith('dark', false);
        expect(setRootAttribute).toHaveBeenCalledWith('data-theme', 'light');
        expect(useShellStore.getState().themeMode).toBe('system');
    });

    it('keeps the latest explicit theme while system sync is pending', async () => {
        let releaseSystemTheme: (() => void) | undefined;
        const { toggleDarkClass } = stubThemeEnvironment(() => false);

        mocks.setWindowTheme.mockImplementation((value: string | null) => {
            if (value === null) {
                return new Promise<null>((resolve) => {
                    releaseSystemTheme = () => resolve(null);
                });
            }
            return Promise.resolve(null);
        });
        useShellStore.setState({ themeMode: 'light' });

        const pendingSystemTheme = applyThemeMode('system');
        await vi.waitFor(() =>
            expect(mocks.setWindowTheme).toHaveBeenCalledWith(null)
        );
        const pendingDarkTheme = applyThemeMode('dark');
        releaseSystemTheme?.();
        await Promise.all([pendingSystemTheme, pendingDarkTheme]);

        expect(mocks.setWindowTheme).toHaveBeenLastCalledWith('dark');
        expect(useShellStore.getState().themeMode).toBe('dark');
        expect(toggleDarkClass).toHaveBeenLastCalledWith('dark', true);
    });
});

describe('themeService zoom level', () => {
    beforeEach(() => {
        mocks.setZoom.mockReset().mockResolvedValue(undefined);
    });

    it('applies the zoom level as a percentage of the webview scale', async () => {
        await applyZoomLevel(125);

        expect(mocks.setZoom).toHaveBeenLastCalledWith(1.25);
        expect(useShellStore.getState().zoomLevel).toBe(125);
    });

    it('clamps the zoom level to 50–200 percent', async () => {
        await applyZoomLevel(300);
        expect(mocks.setZoom).toHaveBeenLastCalledWith(2);
        expect(useShellStore.getState().zoomLevel).toBe(200);

        await applyZoomLevel(30);
        expect(mocks.setZoom).toHaveBeenLastCalledWith(0.5);
        expect(useShellStore.getState().zoomLevel).toBe(50);
    });
});

describe('themeService CJK font locale routing', () => {
    it('allows configurable CJK font packs for core CJK locales', () => {
        expect(supportsConfigurableCjkFontPack('zh-CN')).toBe(true);
        expect(supportsConfigurableCjkFontPack('zh-TW')).toBe(true);
        expect(supportsConfigurableCjkFontPack('zh-Hans')).toBe(true);
        expect(supportsConfigurableCjkFontPack('zh-Hant-TW')).toBe(true);
        expect(supportsConfigurableCjkFontPack('ja')).toBe(true);
        expect(supportsConfigurableCjkFontPack('ko')).toBe(true);
        expect(resolveAppCjkFontPackForLocale('puhuiti', 'ja')).toBe('puhuiti');
    });

    it('uses the system CJK font for non-core CJK app locales', () => {
        expect(supportsConfigurableCjkFontPack('en')).toBe(false);
        expect(supportsConfigurableCjkFontPack('fr')).toBe(false);
        expect(supportsConfigurableCjkFontPack('de')).toBe(false);
        expect(resolveAppCjkFontPackForLocale('noto', 'en')).toBe('system');
        expect(resolveAppCjkFontPackForLocale('puhuiti', 'fr')).toBe('system');
    });
});

type FakeStyleElement = {
    attributes: Record<string, string>;
    textContent: string;
    setAttribute(name: string, value: string): void;
    getAttribute(name: string): string | null;
    remove(): void;
};

function stubFontEnvironment() {
    const setProperty = vi.fn<(property: string, value: string) => void>();
    const styleElements: FakeStyleElement[] = [];

    vi.stubGlobal('VRCX_0_MACOS_SYSTEM_FONTS_ENABLED', false);
    vi.stubGlobal('document', {
        documentElement: { style: { setProperty } },
        head: {
            appendChild(element: FakeStyleElement) {
                styleElements.push(element);
            }
        },
        createElement() {
            const element: FakeStyleElement = {
                attributes: {},
                textContent: '',
                setAttribute(name, value) {
                    element.attributes[name] = value;
                },
                getAttribute(name) {
                    return element.attributes[name] ?? null;
                },
                remove() {
                    const index = styleElements.indexOf(element);
                    if (index >= 0) {
                        styleElements.splice(index, 1);
                    }
                }
            };
            return element;
        },
        querySelectorAll(selector: string) {
            const attribute = selector.match(/\[([^\]=]+)\]/)?.[1] ?? '';
            return styleElements.filter(
                (element) => element.getAttribute(attribute) !== null
            );
        },
        querySelector(selector: string) {
            const match = selector.match(/\[([^\]=]+)="([^"]+)"\]/);
            if (!match) {
                return null;
            }
            return (
                styleElements.find(
                    (element) => element.getAttribute(match[1]) === match[2]
                ) ?? null
            );
        }
    });

    return { setProperty, styleElements };
}

function readFontFamily(setProperty: {
    mock: { calls: [string, string][] };
}): string {
    const calls = setProperty.mock.calls.filter(
        ([property]) => property === '--vrcx-app-font-family'
    );
    return String(calls.at(-1)?.[1] ?? '');
}

describe('themeService app font stack', () => {
    beforeEach(() => {
        useShellStore.setState({ locale: 'en' });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('defaults to bundled Inter in western → symbol → CJK → sans-serif order', () => {
        const { setProperty, styleElements } = stubFontEnvironment();

        const result = applyAppFontPreferences({ locale: 'zh-CN' });

        expect(result.fontFamily).toBe('inter');
        expect(result.cjkFontPack).toBe('noto');

        const stack = readFontFamily(setProperty);
        expect(
            stack.startsWith(
                "'ellipsis-font', -apple-system, 'Inter Variable', 'Inter', 'Segoe UI'"
            )
        ).toBe(true);
        expect(stack).toContain(
            "'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol'"
        );
        expect(stack.indexOf("'Segoe UI Symbol'")).toBeLessThan(
            stack.indexOf("'Microsoft YaHei UI'")
        );
        expect(stack.endsWith('sans-serif')).toBe(true);
        // Inter 与 noto 包都不联网：不注入任何 @import / @font-face 样式
        expect(styleElements).toHaveLength(0);
    });

    it('orders the system CJK fallback by app language', () => {
        const { setProperty } = stubFontEnvironment();

        applyAppFontPreferences({ locale: 'zh-CN' });
        const zhCn = readFontFamily(setProperty);
        expect(zhCn.indexOf("'Microsoft YaHei UI'")).toBeLessThan(
            zhCn.indexOf("'Yu Gothic UI'")
        );

        applyAppFontPreferences({ locale: 'ja' });
        const ja = readFontFamily(setProperty);
        expect(ja.indexOf("'Yu Gothic UI'")).toBeLessThan(
            ja.indexOf("'Malgun Gothic'")
        );
        expect(ja.indexOf("'Malgun Gothic'")).toBeLessThan(
            ja.indexOf("'Microsoft YaHei UI'")
        );

        applyAppFontPreferences({ locale: 'ko' });
        const ko = readFontFamily(setProperty);
        expect(ko.indexOf("'Malgun Gothic'")).toBeLessThan(
            ko.indexOf("'Yu Gothic UI'")
        );

        applyAppFontPreferences({ locale: 'zh-TW' });
        const zhTw = readFontFamily(setProperty);
        expect(zhTw.indexOf("'Microsoft JhengHei UI'")).toBeLessThan(
            zhTw.indexOf("'Microsoft YaHei UI'")
        );

        applyAppFontPreferences({ locale: 'en' });
        const en = readFontFamily(setProperty);
        expect(en.indexOf("'Yu Gothic UI'")).toBeLessThan(
            en.indexOf("'Microsoft YaHei UI'")
        );
        expect(en).toContain("'Microsoft YaHei UI'");
    });

    it('keeps optional web fonts and the puhuiti pack working', () => {
        const { setProperty, styleElements } = stubFontEnvironment();

        applyAppFontPreferences({ fontFamily: 'nunito_sans', locale: 'zh-CN' });
        expect(readFontFamily(setProperty)).toContain("'Nunito Sans'");
        expect(styleElements).toHaveLength(1);
        expect(styleElements[0].getAttribute('data-vrcx-app-font')).toBe(
            'nunito_sans'
        );
        expect(styleElements[0].textContent).toContain('fonts.googleapis.com');

        applyAppFontPreferences({
            fontFamily: 'geist',
            cjkFontPack: 'puhuiti',
            locale: 'zh-CN'
        });
        const stack = readFontFamily(setProperty);
        expect(stack).toContain("'Geist Variable'");
        expect(stack).toContain("'PHT Sans SC'");
        expect(styleElements).toHaveLength(1);
        expect(styleElements[0].getAttribute('data-vrcx-cjk-font')).toBe(
            'puhuiti'
        );
    });

    it('ignores the puhuiti pack for non-CJK app locales', () => {
        const { setProperty, styleElements } = stubFontEnvironment();

        applyAppFontPreferences({ cjkFontPack: 'puhuiti', locale: 'en' });

        expect(styleElements).toHaveLength(0);
        expect(readFontFamily(setProperty)).not.toContain('PHT Sans');
    });

    it('keeps custom, system_ui and unknown font keys working', () => {
        const { setProperty, styleElements } = stubFontEnvironment();

        applyAppFontPreferences({
            fontFamily: 'custom',
            customFontFamily: "'My Font', 'Other Font'",
            locale: 'zh-CN'
        });
        const custom = readFontFamily(setProperty);
        expect(custom).toContain("'My Font', 'Other Font'");
        expect(custom.indexOf("'My Font'")).toBeLessThan(
            custom.indexOf("'Segoe UI'")
        );
        expect(custom.endsWith('sans-serif')).toBe(true);

        applyAppFontPreferences({ fontFamily: 'system_ui', locale: 'zh-CN' });
        expect(readFontFamily(setProperty)).toContain('system-ui');

        applyAppFontPreferences({ fontFamily: 'not-a-font', locale: 'zh-CN' });
        expect(readFontFamily(setProperty)).toContain("'Inter Variable'");
        expect(styleElements).toHaveLength(0);
    });

    it('falls back to the shell store locale when none is given', () => {
        const { setProperty } = stubFontEnvironment();
        useShellStore.setState({ locale: 'ja' });

        applyAppFontPreferences();

        const stack = readFontFamily(setProperty);
        expect(stack.indexOf("'Yu Gothic UI'")).toBeLessThan(
            stack.indexOf("'Microsoft YaHei UI'")
        );
    });
});
