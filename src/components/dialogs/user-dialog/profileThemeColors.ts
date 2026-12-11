import type { UserDialogProfileRecord } from './userDialogProfileTypes';

/**
 * VRC+ 资料主题配色的可读性修正（旧版 `shared/utils/user.js` 的
 * `getReadableProfileThemeColor` 逐行移植）与资料卡取色。
 *
 * 旧版：暗色下过暗的颜色向白色靠拢、亮色下过亮的颜色向黑色靠拢，
 * 最多混 14 次（每次 18%），保证主题色仍然可辨认且文字可读。
 */

const THEME_COLOR_LIMITS = Object.freeze({
    darkMinLuminance: 0.06,
    lightMaxLuminance: 0.74
});

const MAX_ADJUST_STEPS = 14;
const ADJUST_WEIGHT = 0.18;

type Rgb = { r: number; g: number; b: number };

function normalizeProfileHex(value: unknown): string | null {
    const hex = String(value ?? '')
        .trim()
        .replace(/^#/, '')
        .toLowerCase();
    if (!/^[0-9a-f]{6}$/.test(hex)) {
        return null;
    }
    return `#${hex}`;
}

function hexToRgb(hex: string): Rgb | null {
    const match = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!match) {
        return null;
    }
    const value = match[1];
    return {
        r: Number.parseInt(value.slice(0, 2), 16),
        g: Number.parseInt(value.slice(2, 4), 16),
        b: Number.parseInt(value.slice(4, 6), 16)
    };
}

function rgbToHex(rgb: Rgb): string {
    const toHex = (value: number) =>
        Math.max(0, Math.min(255, Math.round(value)))
            .toString(16)
            .padStart(2, '0');
    return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

function getRelativeLuminance(rgb: Rgb): number {
    const channel = (value: number) => {
        const normalized = value / 255;
        if (normalized <= 0.03928) {
            return normalized / 12.92;
        }
        return ((normalized + 0.055) / 1.055) ** 2.4;
    };
    const r = channel(rgb.r);
    const g = channel(rgb.g);
    const b = channel(rgb.b);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function mixRgb(from: Rgb, to: Rgb, weight: number): Rgb {
    return {
        r: from.r + (to.r - from.r) * weight,
        g: from.g + (to.g - from.g) * weight,
        b: from.b + (to.b - from.b) * weight
    };
}

/** 颜色非法 / 缺省时返回 `fallback`（旧版传 `var(--primary)` / `var(--muted-foreground)`）。 */
export function getReadableProfileThemeColor(
    colorValue: unknown,
    fallback: string,
    isDarkMode: boolean
): string {
    const normalized = normalizeProfileHex(colorValue);
    if (!normalized) {
        return fallback;
    }
    let rgb = hexToRgb(normalized);
    if (!rgb) {
        return fallback;
    }

    const luminanceThreshold = isDarkMode
        ? THEME_COLOR_LIMITS.darkMinLuminance
        : THEME_COLOR_LIMITS.lightMaxLuminance;
    let luminance = getRelativeLuminance(rgb);
    const requiresAdjustment = isDarkMode
        ? luminance < luminanceThreshold
        : luminance > luminanceThreshold;
    if (!requiresAdjustment) {
        return normalized;
    }

    // Nudge only extreme values so profile colors remain recognizable.
    const targetRgb: Rgb = isDarkMode
        ? { r: 255, g: 255, b: 255 }
        : { r: 0, g: 0, b: 0 };
    for (let i = 0; i < MAX_ADJUST_STEPS; i += 1) {
        rgb = mixRgb(rgb, targetRgb, ADJUST_WEIGHT);
        luminance = getRelativeLuminance(rgb);
        if (
            (isDarkMode && luminance >= luminanceThreshold) ||
            (!isDarkMode && luminance <= luminanceThreshold)
        ) {
            break;
        }
    }
    return rgbToHex(rgb);
}

export type ProfileThemeColors = {
    buttonColor: string;
    iconColor: string;
    subtextColor: string;
};

/**
 * 资料卡可用的主题配色；profile 上没有任何主题色时返回 null（保持默认外观）。
 * 字段为空串表示「该项用默认色」。
 */
export function resolveProfileThemeColors(
    profile: UserDialogProfileRecord | null | undefined,
    isDarkTheme: boolean
): ProfileThemeColors | null {
    const buttonColor = getReadableProfileThemeColor(
        profile?.themeButtonColor,
        '',
        isDarkTheme
    );
    const iconColor = getReadableProfileThemeColor(
        profile?.themeIconColor,
        '',
        isDarkTheme
    );
    const subtextColor = getReadableProfileThemeColor(
        profile?.themeSubtextColor,
        '',
        isDarkTheme
    );
    if (!buttonColor && !iconColor && !subtextColor) {
        return null;
    }
    return { buttonColor, iconColor, subtextColor };
}
