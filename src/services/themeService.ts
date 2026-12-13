import { useCallback, useSyncExternalStore } from 'react';

import { normalizeLanguageCode } from '@/localization/locales';
import { tauriClient } from '@/platform/tauri/client';
import { setWindowTheme, type WindowTheme } from '@/platform/tauri/webview';
import {
    APP_FONT_DEFAULT_KEY,
    APP_CJK_FONT_PACK_DEFAULT_KEY,
    APP_FONT_CONFIG,
    APP_CJK_FONT_PACK_CONFIG
} from '@/shared/constants/fonts';
import {
    DEFAULT_ZOOM_LEVEL,
    MIN_ZOOM_LEVEL,
    MAX_ZOOM_LEVEL
} from '@/shared/constants/themes';
import {
    DEFAULT_THEME_COLOR_KEY,
    THEME_COLOR_STYLE_PROPERTIES
} from '@/shared/constants/themes';
import {
    normalizeThemeColor,
    resolveThemeColorConfig
} from '@/shared/utils/themeColor';
import { useShellStore, type ThemeMode } from '@/state/shellStore';

type ResolvedThemeMode = 'light' | 'dark';
type AppFontPreferenceInput = {
    fontFamily?: string;
    customFontFamily?: string;
    cjkFontPack?: string;
    locale?: string;
};
type ZoomLevelInput = string | number | null | undefined;

const NATIVE_THEME_VALUES: Readonly<Record<ThemeMode, WindowTheme | null>> =
    Object.freeze({
        system: null,
        light: 'light',
        dark: 'dark'
    });
let nativeThemeSyncQueue: Promise<void> = Promise.resolve();
let themeApplySequence = 0;

const COMMUNITY_THEME_FIXED_THEME_MODE: ThemeMode = 'dark';
const APP_FONT_STYLE_ATTR = 'data-vrcx-app-font';
const APP_CJK_FONT_STYLE_ATTR = 'data-vrcx-cjk-font';
const COMMUNITY_THEME_APPEARANCE_ATTR =
    'data-vrcx-0-community-theme-appearance';

// 字体栈与老版 VRCX src/styles/fonts.css 对齐：
// western（省略号字体 → 平台字体 → 所选字体 → 西文回退）→ symbol/emoji → CJK → sans-serif。
const ELLIPSIS_FONT_FAMILY = "'ellipsis-font'";
const PLATFORM_WESTERN_FONT_FAMILY = '-apple-system';
const WESTERN_FALLBACK_FONT_FAMILIES = Object.freeze([
    "'Segoe UI'",
    "'Roboto'",
    "'Ubuntu'",
    "'Cantarell'",
    "'DejaVu Sans'"
]);
const SYMBOL_FONT_FAMILIES = Object.freeze([
    "'Apple Color Emoji'",
    "'Segoe UI Emoji'",
    "'Segoe UI Symbol'"
]);
const CJK_FALLBACK_FONT_FAMILY = 'sans-serif';

// CJK 不打包也不联网：按界面语言给出系统字体回退栈（Windows 中文即微软雅黑）。
// 顺序与老版 VRCX 的 :root[lang] 规则一致。
const SYSTEM_CJK_FONT_STACKS_BY_SCRIPT = Object.freeze({
    jp: Object.freeze([
        "'Yu Gothic UI'",
        "'Yu Gothic'",
        "'Meiryo'",
        "'Hiragino Sans'",
        "'Noto Sans CJK JP'"
    ]),
    sc: Object.freeze([
        "'Microsoft YaHei UI'",
        "'Microsoft YaHei'",
        "'PingFang SC'",
        "'Noto Sans CJK SC'"
    ]),
    kr: Object.freeze([
        "'Malgun Gothic'",
        "'Apple SD Gothic Neo'",
        "'Noto Sans CJK KR'"
    ]),
    tc: Object.freeze([
        "'Microsoft JhengHei UI'",
        "'Microsoft JhengHei'",
        "'PingFang TC'",
        "'Noto Sans CJK TC'"
    ])
});
type SystemCjkFontScript = keyof typeof SYSTEM_CJK_FONT_STACKS_BY_SCRIPT;
const SYSTEM_CJK_FONT_ORDERS: Readonly<
    Record<string, readonly SystemCjkFontScript[]>
> = Object.freeze({
    'zh-CN': ['sc', 'jp', 'kr', 'tc'],
    ja: ['jp', 'kr', 'tc', 'sc'],
    ko: ['kr', 'jp', 'tc', 'sc'],
    'zh-TW': ['tc', 'jp', 'kr', 'sc'],
    default: ['jp', 'sc', 'kr', 'tc']
});
const MACOS_SYSTEM_CJK_FONT_STACKS = Object.freeze({
    ja: Object.freeze(["'Hiragino Sans'", "'Hiragino Kaku Gothic ProN'"]),
    'zh-CN': Object.freeze(["'PingFang SC'", "'Hiragino Sans GB'"]),
    'zh-TW': Object.freeze(["'PingFang TC'", "'PingFang HK'"]),
    ko: Object.freeze(["'Apple SD Gothic Neo'"]),
    default: Object.freeze([])
});
const CONFIGURABLE_CJK_FONT_LOCALES = new Set(['ja', 'ko', 'zh-CN', 'zh-TW']);

type AppFontKey = keyof typeof APP_FONT_CONFIG;
type AppCjkFontPackKey = keyof typeof APP_CJK_FONT_PACK_CONFIG;
type ThemeColorStyleToken = keyof typeof THEME_COLOR_STYLE_PROPERTIES;

function isAppFontKey(value: string): value is AppFontKey {
    return Object.prototype.hasOwnProperty.call(APP_FONT_CONFIG, value);
}

function isAppCjkFontPackKey(value: string): value is AppCjkFontPackKey {
    return Object.prototype.hasOwnProperty.call(
        APP_CJK_FONT_PACK_CONFIG,
        value
    );
}

const THEME_COLOR_STYLE_ENTRIES: Array<[ThemeColorStyleToken, string]> = [
    ['primary', THEME_COLOR_STYLE_PROPERTIES.primary],
    ['primaryDark', THEME_COLOR_STYLE_PROPERTIES.primaryDark],
    ['foreground', THEME_COLOR_STYLE_PROPERTIES.foreground],
    ['foregroundDark', THEME_COLOR_STYLE_PROPERTIES.foregroundDark],
    ['ring', THEME_COLOR_STYLE_PROPERTIES.ring],
    ['ringDark', THEME_COLOR_STYLE_PROPERTIES.ringDark]
];

export function resolveThemeColor(value: string): string {
    return normalizeThemeColor(value);
}

export function resolveThemeMode(value: string): ThemeMode {
    if (value === 'midnight') {
        return 'dark';
    }

    if (value === 'system' || value === 'light' || value === 'dark') {
        return value;
    }

    return 'system';
}

export function isCommunityThemeAppearanceControlled(): boolean {
    if (typeof document === 'undefined') {
        return false;
    }

    return document.documentElement.hasAttribute(
        COMMUNITY_THEME_APPEARANCE_ATTR
    );
}

export function getCommunityThemeAppearanceThemeMode(): ThemeMode {
    if (typeof document === 'undefined') {
        return COMMUNITY_THEME_FIXED_THEME_MODE;
    }

    const value = document.documentElement.getAttribute(
        COMMUNITY_THEME_APPEARANCE_ATTR
    );
    return value === 'light' || value === 'dark'
        ? value
        : COMMUNITY_THEME_FIXED_THEME_MODE;
}

function resolveEffectiveThemeMode(themeMode: ThemeMode): ThemeMode {
    if (isCommunityThemeAppearanceControlled()) {
        return getCommunityThemeAppearanceThemeMode();
    }

    return resolveThemeMode(themeMode);
}

export function getResolvedThemeMode(themeMode: ThemeMode): ResolvedThemeMode {
    const normalized = resolveEffectiveThemeMode(themeMode);
    if (normalized === 'system') {
        return window.matchMedia?.('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light';
    }

    return normalized;
}

function subscribeSystemColorScheme(onChange: () => void): () => void {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) {
        return () => undefined;
    }
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
}

export function useResolvedThemeMode(): ResolvedThemeMode {
    const themeMode = useShellStore((state) => state.themeMode);
    const readResolvedThemeMode = useCallback(
        () => getResolvedThemeMode(themeMode),
        [themeMode]
    );

    return useSyncExternalStore(
        subscribeSystemColorScheme,
        readResolvedThemeMode,
        readResolvedThemeMode
    );
}

export function normalizeZoomLevel(
    value: ZoomLevelInput,
    fallback: number = DEFAULT_ZOOM_LEVEL
): number {
    if (value === null || value === undefined || value === '') {
        return fallback;
    }

    const numericZoom = Number(value);
    if (!Number.isFinite(numericZoom)) {
        return fallback;
    }

    return Math.min(
        MAX_ZOOM_LEVEL,
        Math.max(MIN_ZOOM_LEVEL, Math.trunc(numericZoom))
    );
}

export function formatZoomPercentage(value: string | number): string {
    return `${normalizeZoomLevel(value)}%`;
}

function clearThemeColorProperties(root: HTMLElement): void {
    Object.values(THEME_COLOR_STYLE_PROPERTIES).forEach((propertyName) => {
        root.style.removeProperty(propertyName);
    });
}

export function clearThemeColorInlineProperties(): void {
    if (typeof document === 'undefined') {
        return;
    }
    clearThemeColorProperties(document.documentElement);
}

export function applyThemeColor(themeColor: string): string {
    const normalized = resolveThemeColor(themeColor);
    const theme = resolveThemeColorConfig(normalized);

    if (typeof document === 'undefined') {
        useShellStore.getState().setThemeColor(normalized);
        return normalized;
    }

    const root = document.documentElement;

    root.setAttribute('data-theme-color', normalized);
    clearThemeColorProperties(root);

    if (
        root.getAttribute('data-vrcx-0-community-theme-accent') !== 'theme' &&
        normalized !== DEFAULT_THEME_COLOR_KEY
    ) {
        THEME_COLOR_STYLE_ENTRIES.forEach(([tokenName, propertyName]) => {
            const cssValue = theme[tokenName];
            root.style.setProperty(propertyName, String(cssValue));
        });
    }

    useShellStore.getState().setThemeColor(normalized);
    return normalized;
}

function ensureDynamicStyle(
    attrName: string,
    styleKey: string,
    cssText: string | null
): void {
    if (typeof document === 'undefined') {
        return;
    }

    document.querySelectorAll(`style[${attrName}]`).forEach((styleElement) => {
        if (styleElement.getAttribute(attrName) !== styleKey) {
            styleElement.remove();
        }
    });

    if (
        !cssText ||
        document.querySelector(`style[${attrName}="${styleKey}"]`)
    ) {
        return;
    }

    const styleElement = document.createElement('style');
    styleElement.setAttribute(attrName, styleKey);
    styleElement.textContent = cssText;
    document.head.appendChild(styleElement);
}

export function normalizeAppFontFamily(value: string): AppFontKey {
    const normalized = value.trim().toLowerCase();
    return isAppFontKey(normalized) ? normalized : APP_FONT_DEFAULT_KEY;
}

export function normalizeAppCjkFontPack(value: string): AppCjkFontPackKey {
    const normalized = value.trim().toLowerCase();
    return isAppCjkFontPackKey(normalized)
        ? normalized
        : APP_CJK_FONT_PACK_DEFAULT_KEY;
}

function normalizeFontLocale(locale: string | undefined): string {
    const rawLocale = (
        locale ||
        useShellStore.getState().locale ||
        'en'
    ).trim();
    return normalizeLanguageCode(rawLocale || 'en');
}

export function supportsConfigurableCjkFontPack(locale: string): boolean {
    return CONFIGURABLE_CJK_FONT_LOCALES.has(normalizeFontLocale(locale));
}

export function resolveAppCjkFontPackForLocale(
    cjkFontPack: string,
    locale: string
): AppCjkFontPackKey {
    const normalizedCjk = normalizeAppCjkFontPack(cjkFontPack);
    return supportsConfigurableCjkFontPack(locale) ? normalizedCjk : 'system';
}

function getMacosSystemCjkFonts(locale: string): readonly string[] {
    switch (locale) {
        case 'ja':
            return MACOS_SYSTEM_CJK_FONT_STACKS.ja;
        case 'zh-CN':
            return MACOS_SYSTEM_CJK_FONT_STACKS['zh-CN'];
        case 'zh-TW':
            return MACOS_SYSTEM_CJK_FONT_STACKS['zh-TW'];
        case 'ko':
            return MACOS_SYSTEM_CJK_FONT_STACKS.ko;
        default:
            return MACOS_SYSTEM_CJK_FONT_STACKS.default;
    }
}

function getSystemCjkFonts(locale: string): readonly string[] {
    const order =
        SYSTEM_CJK_FONT_ORDERS[locale] ?? SYSTEM_CJK_FONT_ORDERS.default;
    return order.flatMap((script) => SYSTEM_CJK_FONT_STACKS_BY_SCRIPT[script]);
}

function resolveNotoCjkFontConfig(locale: string): {
    cssNames: readonly string[];
    cssImport: string | null;
    styleKey: string;
} {
    if (VRCX_0_MACOS_SYSTEM_FONTS_ENABLED) {
        if (!supportsConfigurableCjkFontPack(locale)) {
            return {
                cssNames: [],
                cssImport: null,
                styleKey: `noto:system:${locale}`
            };
        }

        return {
            cssNames: getMacosSystemCjkFonts(locale),
            cssImport: null,
            styleKey: `noto:macos:${locale}`
        };
    }

    return {
        cssNames: getSystemCjkFonts(locale),
        cssImport: null,
        styleKey: 'noto:system-cjk'
    };
}

function resolveCjkFontConfig(
    normalizedCjk: AppCjkFontPackKey,
    locale: string
): {
    cssNames: readonly string[];
    cssImport: string | null;
    styleKey: string;
} {
    // noto 包不打包也不联网，界面语言只决定系统字体回退顺序，
    // 所以非 CJK 语言同样保留回退栈（老版 VRCX 默认顺序 JP → SC → KR → TC）。
    if (normalizedCjk === 'noto') {
        return resolveNotoCjkFontConfig(locale);
    }

    const effectiveCjk = resolveAppCjkFontPackForLocale(normalizedCjk, locale);
    const cjkConfig = APP_CJK_FONT_PACK_CONFIG[effectiveCjk];
    return {
        cssNames: Array.isArray(cjkConfig.cssNames) ? cjkConfig.cssNames : [],
        cssImport: cjkConfig.cssImport,
        styleKey: effectiveCjk
    };
}

function composeAppFontFamily(
    westernFont: string,
    cjkFontNames: readonly string[]
): string {
    return [
        ELLIPSIS_FONT_FAMILY,
        PLATFORM_WESTERN_FONT_FAMILY,
        westernFont,
        ...WESTERN_FALLBACK_FONT_FAMILIES,
        ...SYMBOL_FONT_FAMILIES,
        ...cjkFontNames,
        CJK_FALLBACK_FONT_FAMILY
    ]
        .filter(Boolean)
        .join(', ');
}

export function applyAppFontPreferences({
    fontFamily = APP_FONT_DEFAULT_KEY,
    customFontFamily = '',
    cjkFontPack = APP_CJK_FONT_PACK_DEFAULT_KEY,
    locale
}: AppFontPreferenceInput = {}) {
    const normalizedFont = normalizeAppFontFamily(fontFamily);
    const normalizedCjk = normalizeAppCjkFontPack(cjkFontPack);
    const normalizedLocale = normalizeFontLocale(locale);
    const useMacosSystemFonts = VRCX_0_MACOS_SYSTEM_FONTS_ENABLED;
    const effectiveFont = useMacosSystemFonts ? 'system_ui' : normalizedFont;
    const cjkConfig = useMacosSystemFonts
        ? resolveNotoCjkFontConfig(normalizedLocale)
        : resolveCjkFontConfig(normalizedCjk, normalizedLocale);

    if (effectiveFont === 'custom') {
        const customStack =
            String(customFontFamily || '').trim() ||
            APP_FONT_CONFIG[APP_FONT_DEFAULT_KEY].cssName;
        ensureDynamicStyle(APP_FONT_STYLE_ATTR, 'custom', null);
        ensureDynamicStyle(
            APP_CJK_FONT_STYLE_ATTR,
            cjkConfig.styleKey,
            cjkConfig.cssImport
        );
        document.documentElement.style.setProperty(
            '--vrcx-app-font-family',
            composeAppFontFamily(customStack, cjkConfig.cssNames)
        );
        return {
            fontFamily: normalizedFont,
            customFontFamily,
            cjkFontPack: normalizedCjk
        };
    }

    const fontConfig = APP_FONT_CONFIG[effectiveFont];

    ensureDynamicStyle(
        APP_FONT_STYLE_ATTR,
        effectiveFont,
        fontConfig.cssImport
    );
    ensureDynamicStyle(
        APP_CJK_FONT_STYLE_ATTR,
        cjkConfig.styleKey,
        cjkConfig.cssImport
    );

    document.documentElement.style.setProperty(
        '--vrcx-app-font-family',
        composeAppFontFamily(fontConfig.cssName, cjkConfig.cssNames)
    );

    return {
        fontFamily: normalizedFont,
        customFontFamily,
        cjkFontPack: normalizedCjk
    };
}

function syncNativeTheme(themeMode: ThemeMode): Promise<void> {
    const normalized = resolveEffectiveThemeMode(themeMode);
    const sync = nativeThemeSyncQueue.then(async () => {
        await setWindowTheme(NATIVE_THEME_VALUES[normalized]);
    });

    nativeThemeSyncQueue = sync.catch(() => undefined);
    return sync;
}

export async function applyThemeMode(themeMode: string): Promise<void> {
    const sequence = ++themeApplySequence;
    const normalized = resolveThemeMode(themeMode);
    const effectiveThemeMode = resolveEffectiveThemeMode(normalized);

    if (effectiveThemeMode === 'system') {
        await syncNativeTheme(effectiveThemeMode);
        if (sequence !== themeApplySequence) {
            return;
        }
    }

    const resolvedTheme = getResolvedThemeMode(effectiveThemeMode);
    const shouldUseDarkClass = resolvedTheme === 'dark';

    document.documentElement.classList.toggle('dark', shouldUseDarkClass);
    document.documentElement.setAttribute('data-theme', resolvedTheme);

    useShellStore.getState().setThemeMode(effectiveThemeMode);
    if (effectiveThemeMode !== 'system') {
        await syncNativeTheme(effectiveThemeMode);
    }
}

export async function setCommunityThemeAppearanceControl(
    enabled: boolean,
    restoredThemeMode: ThemeMode = useShellStore.getState().themeMode,
    controlledThemeMode: ThemeMode = COMMUNITY_THEME_FIXED_THEME_MODE
): Promise<void> {
    if (typeof document === 'undefined') {
        return;
    }

    const root = document.documentElement;
    if (enabled) {
        const normalizedControlledThemeMode =
            resolveThemeMode(controlledThemeMode) === 'light'
                ? 'light'
                : 'dark';
        root.setAttribute(
            COMMUNITY_THEME_APPEARANCE_ATTR,
            normalizedControlledThemeMode
        );
        await applyThemeMode(normalizedControlledThemeMode);
        return;
    }

    root.removeAttribute(COMMUNITY_THEME_APPEARANCE_ATTR);
    await applyThemeMode(restoredThemeMode);
}

export async function applyZoomLevel(savedZoom: ZoomLevelInput): Promise<void> {
    if (savedZoom === null || savedZoom === undefined) {
        return;
    }

    const numericZoom = normalizeZoomLevel(savedZoom);

    useShellStore.getState().setZoomLevel(numericZoom);
    await tauriClient.webview.setZoom(numericZoom / 100);
}
