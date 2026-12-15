import type { CSSProperties } from 'react';

import { getReadableProfileThemeColor } from './profileThemeColors';
import {
    normalizeProfileAppearanceColor,
    resolveUserDialogBackgroundTextureUrl
} from './userDialogProfileAppearance';
import type { UserDialogProfileRecord } from './userDialogProfileTypes';

/**
 * 旧版 `MainDialogContainer.vue` 的 `dialogStyle`：背景上只盖一层平铺遮罩，
 * alpha = `1 - profileBackgroundOpacity`（暗色 `rgba(0,0,0,α)` / 亮色 `rgba(255,255,255,α)`）。
 * 不透明度拉满（α = 0）时完全不遮，背景原样透出。
 */
function resolveOverlayColor(
    isDarkTheme: boolean,
    overlayAlpha: number
): string {
    return isDarkTheme
        ? `rgba(0, 0, 0, ${overlayAlpha})`
        : `rgba(255, 255, 255, ${overlayAlpha})`;
}

/**
 * 个性资料装扮的背景（VRC+ 渐变 / 贴图 + 一层平铺遮罩），铺在整张资料页上。
 *
 * 返回值直接当 `style` 用；调用方负责把这层放到内容下面（绝对定位 + 不拦截指针）。
 * 没有可用的渐变色 / 贴图时返回 undefined（页面保持默认底色）。
 */
export function resolveUserDialogProfileBackgroundStyle(
    profile: UserDialogProfileRecord,
    isDarkTheme: boolean,
    overlayAlpha = 0.5
): CSSProperties | undefined {
    const overlay = resolveOverlayColor(isDarkTheme, overlayAlpha);
    const withOverlay = (background: string) =>
        overlayAlpha > 0
            ? `linear-gradient(${overlay}, ${overlay}), ${background}`
            : background;

    if (profile.backgroundType === 'gradient') {
        const start = normalizeProfileAppearanceColor(
            profile.backgroundGradientTop
        );
        const end = normalizeProfileAppearanceColor(
            profile.backgroundGradientBottom
        );
        if (!start || !end) {
            return undefined;
        }
        // 旧版第三个参数传的是 `!isDarkMode`，照抄。
        const topColor = getReadableProfileThemeColor(
            start,
            'var(--background)',
            !isDarkTheme
        );
        const bottomColor = getReadableProfileThemeColor(
            end,
            'var(--background)',
            !isDarkTheme
        );
        return {
            backgroundImage: withOverlay(
                `linear-gradient(180deg, ${topColor}, ${bottomColor})`
            )
        };
    }
    if (profile.backgroundType === 'texture') {
        const url = resolveUserDialogBackgroundTextureUrl(profile);
        if (url) {
            return {
                backgroundImage: withOverlay(`url("${url}")`),
                backgroundPosition: 'top center',
                backgroundRepeat: 'no-repeat',
                backgroundSize: 'cover'
            };
        }
    }
    return undefined;
}
