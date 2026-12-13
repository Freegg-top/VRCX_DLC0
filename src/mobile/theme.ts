/**
 * 移动端主题：深色模式跟随系统。
 *
 * 主题 token 全部来自 `src/styles/globals.css`（`@custom-variant dark (&:is(.dark *))`），
 * 这里只负责把系统偏好同步成 `<html class="dark">`，并同步状态栏 `theme-color`。
 * 桌面那套 `themeService`（窗口主题同步 / 缩放 / 字体 / 社区主题）不适用于手机，
 * 移动入口不引入。
 */

const DARK_QUERY = '(prefers-color-scheme: dark)';
const LIGHT_THEME_COLOR = '#ffffff';
const DARK_THEME_COLOR = '#0a0a0a';

function updateThemeColorMetas(isDark: boolean): void {
    const color = isDark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
    const metas = document.querySelectorAll<HTMLMetaElement>(
        'meta[name="theme-color"]'
    );
    for (const meta of metas) {
        meta.setAttribute('content', color);
        // 去掉 media 条件，让系统状态栏始终跟当前实际主题一致。
        meta.removeAttribute('media');
    }
}

function applyTheme(isDark: boolean): void {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    updateThemeColorMetas(isDark);
}

/** 跟随系统深浅色；返回取消订阅函数。 */
export function followSystemTheme(): () => void {
    if (typeof window === 'undefined' || !window.matchMedia) {
        return () => undefined;
    }

    const query = window.matchMedia(DARK_QUERY);
    const apply = () => applyTheme(query.matches);
    apply();

    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
}
