import {
    DEFAULT_THEME_COLOR_KEY,
    THEME_COLOR_STYLE_PROPERTIES
} from '@/shared/constants/themes';
import {
    normalizeThemeColor,
    resolveThemeColorConfig
} from '@/shared/utils/themeColor';

import type { CommunityThemeInstallMetadata } from '../../bindings';
import type { MobileThemeMode } from '../../state/mobileThemesStore';
import {
    mobileThemeControlsAccent,
    mobileThemeControlsThemeMode,
    resolveMobileThemeBaseMode
} from './themeModel';

/**
 * 移动端主题应用器：**只碰 DOM**。
 *
 * 桌面把主题落到 `document.documentElement` 的那套调用在
 * `src/services/themeService.ts`（`applyThemeMode` / `applyThemeColor` /
 * `setCommunityThemeAppearanceControl`）+ `src/services/vrcx0CssLayerService.ts`
 * （CSS 分层）+ `src/services/community-theme/*`（强调色接管）。`themeService`
 * 在移动端 import 边界里是禁用的（它还带窗口主题同步 / 缩放 / 打包字体），
 * 所以这里只保留「改根节点 class / 属性 / 内联变量 + 往 head 里放 style」的部分：
 *
 * - 明暗：`<html class="dark">` + `data-theme` + `color-scheme` + 状态栏 `theme-color`
 *   （与 `src/mobile/theme.ts` 同一套写法，避免两处各改各的）；
 * - 强调色：`data-theme-color` + 六个 `--vrcx-theme-*` 内联变量
 *   （`src/styles/globals.css` 的 `:root[data-theme-color]` 规则照旧生效）；
 * - 社区主题：三层 `style[data-vrcx-0-css-layer]`
 *   （installed-theme → local-theme-preview → user-override，顺序与桌面一致）；
 * - 社区主题接管明暗 / 强调色时的两个根节点属性
 *   （`data-vrcx-0-community-theme-appearance` / `-accent`），桌面 CSS 与
 *   `applyThemeColor` 都读它们。
 *
 * 明确**不做**的：窗口主题同步（`setWindowTheme`）、缩放（`setZoom`）、托盘菜单刷新、
 * 字体栈（手机不打包字体，用系统字体栈）。
 *
 * 与 `src/mobile/theme.ts` 的关系：入口的 `followSystemTheme()` 会跟着系统偏好改
 * `.dark`；这里的应用器在它之后注册同一个媒体查询监听，系统明暗一变就按
 * **当前保存的偏好**（含显式浅色 / 深色）重刷一遍，所以两者不会互相打架。
 */

const DARK_QUERY = '(prefers-color-scheme: dark)';
const LIGHT_STATUS_BAR_COLOR = '#ffffff';
const DARK_STATUS_BAR_COLOR = '#0a0a0a';

export const MOBILE_THEME_APPEARANCE_ATTR =
    'data-vrcx-0-community-theme-appearance';
export const MOBILE_THEME_ACCENT_ATTR = 'data-vrcx-0-community-theme-accent';
export const MOBILE_THEME_CSS_LAYER_ATTR = 'data-vrcx-0-css-layer';

/**
 * 社区主题的三层 CSS（桌面 `VRCX_CSS_LAYERS` 的子集）。
 *
 * `local-theme-preview` 在手机上永远是空的（本地文件夹预览是桌面专属命令），
 * 留着这一层是为了与桌面同顺序地清理 / 渲染。
 */
export const MOBILE_THEME_CSS_LAYERS = [
    'installed-theme',
    'local-theme-preview',
    'user-override'
] as const;

export type MobileThemeCssLayer = (typeof MOBILE_THEME_CSS_LAYERS)[number];

type ThemeColorStyleToken = keyof typeof THEME_COLOR_STYLE_PROPERTIES;

const THEME_COLOR_STYLE_ENTRIES: Array<[ThemeColorStyleToken, string]> = [
    ['primary', THEME_COLOR_STYLE_PROPERTIES.primary],
    ['primaryDark', THEME_COLOR_STYLE_PROPERTIES.primaryDark],
    ['foreground', THEME_COLOR_STYLE_PROPERTIES.foreground],
    ['foregroundDark', THEME_COLOR_STYLE_PROPERTIES.foregroundDark],
    ['ring', THEME_COLOR_STYLE_PROPERTIES.ring],
    ['ringDark', THEME_COLOR_STYLE_PROPERTIES.ringDark]
];

const layerSnapshots: Record<MobileThemeCssLayer, string> = {
    'installed-theme': '',
    'local-theme-preview': '',
    'user-override': ''
};

function isKnownLayer(value: string | null): value is MobileThemeCssLayer {
    return MOBILE_THEME_CSS_LAYERS.some((layer) => layer === value);
}

function updateStatusBarThemeColor(isDark: boolean): void {
    const color = isDark ? DARK_STATUS_BAR_COLOR : LIGHT_STATUS_BAR_COLOR;
    const metas = document.querySelectorAll<HTMLMetaElement>(
        'meta[name="theme-color"]'
    );
    for (const meta of metas) {
        meta.setAttribute('content', color);
        // 去掉 media 条件，让系统状态栏始终跟当前实际主题一致。
        meta.removeAttribute('media');
    }
}

/** 桌面 `resolveThemeMode`：未知值（含旧版 `midnight`）一律回 `system`。 */
export function resolveMobileThemeMode(value: string): MobileThemeMode {
    if (value === 'midnight') {
        return 'dark';
    }
    if (value === 'system' || value === 'light' || value === 'dark') {
        return value;
    }
    return 'system';
}

/** 当前系统是否偏好深色（无 `matchMedia` 时按浅色）。 */
export function readMobileSystemDarkPreference(): boolean {
    if (typeof window === 'undefined' || !window.matchMedia) {
        return false;
    }
    return window.matchMedia(DARK_QUERY).matches;
}

/** 订阅系统明暗变化；返回取消订阅函数。 */
export function subscribeMobileSystemColorScheme(
    onChange: () => void
): () => void {
    if (typeof window === 'undefined' || !window.matchMedia) {
        return () => undefined;
    }
    const query = window.matchMedia(DARK_QUERY);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
}

/** 把偏好（`system` / `light` / `dark`）解析成实际明暗。 */
export function getResolvedMobileThemeMode(
    themeMode: MobileThemeMode
): 'light' | 'dark' {
    const normalized = resolveMobileThemeMode(themeMode);
    if (normalized === 'system') {
        return readMobileSystemDarkPreference() ? 'dark' : 'light';
    }
    return normalized;
}

/** 落明暗：class + `data-theme` + `color-scheme` + 状态栏色。 */
export function applyMobileThemeMode(themeMode: string): 'light' | 'dark' {
    const resolved = getResolvedMobileThemeMode(
        resolveMobileThemeMode(themeMode)
    );
    if (typeof document === 'undefined') {
        return resolved;
    }
    const root = document.documentElement;
    root.classList.toggle('dark', resolved === 'dark');
    root.setAttribute('data-theme', resolved);
    root.style.colorScheme = resolved;
    updateStatusBarThemeColor(resolved === 'dark');
    return resolved;
}

function clearThemeColorProperties(root: HTMLElement): void {
    Object.values(THEME_COLOR_STYLE_PROPERTIES).forEach((propertyName) => {
        root.style.removeProperty(propertyName);
    });
}

/** 社区主题接管强调色时清掉内联变量（桌面 `clearThemeColorInlineProperties`）。 */
export function clearMobileThemeColorInlineProperties(): void {
    if (typeof document === 'undefined') {
        return;
    }
    clearThemeColorProperties(document.documentElement);
}

/**
 * 落强调色（桌面 `applyThemeColor`）。
 *
 * 社区主题接管强调色（`-accent="theme"`）时只写 `data-theme-color`、不写内联变量，
 * 让主题自己的配色生效。
 */
export function applyMobileThemeColor(themeColor: string): string {
    const normalized = normalizeThemeColor(themeColor);
    if (typeof document === 'undefined') {
        return normalized;
    }

    const root = document.documentElement;
    root.setAttribute('data-theme-color', normalized);
    clearThemeColorProperties(root);

    if (
        root.getAttribute(MOBILE_THEME_ACCENT_ATTR) !== 'theme' &&
        normalized !== DEFAULT_THEME_COLOR_KEY
    ) {
        const theme = resolveThemeColorConfig(normalized);
        THEME_COLOR_STYLE_ENTRIES.forEach(([tokenName, propertyName]) => {
            const cssValue = theme[tokenName];
            root.style.setProperty(propertyName, String(cssValue));
        });
    }

    return normalized;
}

function renderCssLayers(): void {
    if (typeof document === 'undefined') {
        return;
    }

    document
        .querySelectorAll(`style[${MOBILE_THEME_CSS_LAYER_ATTR}]`)
        .forEach((styleElement) => {
            if (
                isKnownLayer(
                    styleElement.getAttribute(MOBILE_THEME_CSS_LAYER_ATTR)
                )
            ) {
                styleElement.remove();
            }
        });

    MOBILE_THEME_CSS_LAYERS.forEach((layer) => {
        const cssText = layerSnapshots[layer];
        if (!cssText.trim()) {
            return;
        }
        const styleElement = document.createElement('style');
        styleElement.setAttribute(MOBILE_THEME_CSS_LAYER_ATTR, layer);
        styleElement.textContent = cssText;
        document.head.appendChild(styleElement);
    });
}

/** 写入一层或多层社区主题 CSS（桌面 `setVrcxCssLayers`）。 */
export function setMobileThemeCssLayers(
    layers: Partial<Record<MobileThemeCssLayer, string>>
): void {
    Object.entries(layers).forEach(([layer, cssText]) => {
        if (isKnownLayer(layer)) {
            layerSnapshots[layer] = cssText ?? '';
        }
    });
    renderCssLayers();
}

/** 页面要看的「当前外观」——控制器每次变更后整份重刷。 */
export type MobileThemeAppearanceInput = {
    /** configs 里保存的明暗偏好。 */
    themeMode: MobileThemeMode;
    /** configs 里保存的强调色。 */
    themeColor: string;
    /** 「覆盖主题强调色」开关。 */
    accentOverride: boolean;
    enabled: boolean;
    installedTheme: CommunityThemeInstallMetadata | null;
    /** 已启用主题的 CSS 快照（投影里的 `installedCssSnapshot`）。 */
    installedCss: string;
    overrideCss: string;
    overrideCssEnabled: boolean;
};

/**
 * 按当前状态把整份外观刷到 DOM（桌面
 * `syncCommunityStyleLayers` + `syncCommunityThemeAppearanceControl` +
 * `syncCommunityThemeAccentControl` 的合流）。
 *
 * 顺序与桌面一致：先 CSS 层，再明暗接管，最后强调色接管。
 */
export function applyMobileThemeAppearance(
    input: MobileThemeAppearanceInput
): void {
    setMobileThemeCssLayers({
        'installed-theme': input.enabled ? input.installedCss : '',
        'local-theme-preview': '',
        'user-override': input.overrideCssEnabled ? input.overrideCss : ''
    });

    if (typeof document === 'undefined') {
        return;
    }
    const root = document.documentElement;

    // 明暗：主题锁死明暗（modeSwitch=false）时按主题的基准明暗来。
    if (mobileThemeControlsThemeMode(input.enabled, input.installedTheme)) {
        const baseMode = resolveMobileThemeBaseMode(
            input.enabled,
            input.installedTheme
        );
        root.setAttribute(MOBILE_THEME_APPEARANCE_ATTR, baseMode);
        applyMobileThemeMode(baseMode);
    } else {
        root.removeAttribute(MOBILE_THEME_APPEARANCE_ATTR);
        applyMobileThemeMode(input.themeMode);
    }

    // 强调色：主题提供强调色（accentMode=false）且用户没开覆盖时让主题接管。
    const controlsAccent = mobileThemeControlsAccent(
        input.enabled,
        input.installedTheme
    );
    if (controlsAccent && !input.accentOverride) {
        root.setAttribute(MOBILE_THEME_ACCENT_ATTR, 'theme');
        clearMobileThemeColorInlineProperties();
        // `data-theme-color` 仍要跟着保存值走（CSS 规则靠它判断）。
        root.setAttribute(
            'data-theme-color',
            normalizeThemeColor(input.themeColor)
        );
        return;
    }

    if (controlsAccent) {
        root.setAttribute(MOBILE_THEME_ACCENT_ATTR, 'override');
    } else {
        root.removeAttribute(MOBILE_THEME_ACCENT_ATTR);
    }
    applyMobileThemeColor(input.themeColor);
}
