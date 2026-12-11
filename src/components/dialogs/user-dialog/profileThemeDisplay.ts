/**
 * VRC+ 资料主题的两个展示偏好的纯部分（键名 / 默认值 / 取值规整 / 渲染换算）。
 *
 * 键名沿用旧版 configs 表（`VRCX_` 前缀指向同一行配置），默认值与旧版一致。
 * hook 形态在 `useProfileThemeDisplayPreferences.ts`。
 */

export const PROFILE_THEME_DISPLAY_CONFIG_KEYS = Object.freeze({
    displayThemes: 'VRCX_displayVRCProfileThemes',
    backgroundOpacity: 'VRCX_profileBackgroundOpacity'
});

export const DEFAULT_DISPLAY_VRC_PROFILE_THEMES = true;
export const DEFAULT_PROFILE_BACKGROUND_OPACITY = 0.5;

export const PROFILE_BACKGROUND_OPACITY_MIN = 0;
export const PROFILE_BACKGROUND_OPACITY_MAX = 1;
export const PROFILE_BACKGROUND_OPACITY_STEP = 0.1;

/** 夹到 [0, 1]，非法值回落到默认 0.5。 */
export function normalizeProfileBackgroundOpacity(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed)) {
        return DEFAULT_PROFILE_BACKGROUND_OPACITY;
    }
    return Math.min(
        PROFILE_BACKGROUND_OPACITY_MAX,
        Math.max(PROFILE_BACKGROUND_OPACITY_MIN, parsed)
    );
}

/**
 * 背景透明度 → 新版资料背景遮罩强度的换算系数。
 *
 * 旧版：遮罩 alpha = `1 - profileBackgroundOpacity`（暗色 `rgba(0,0,0,α)` /
 * 亮色 `rgba(255,255,255,α)`），平铺在渐变 / 贴图背景之上。
 *
 * 新版资料背景自带可读性遮罩（渐变按亮度算 scrim、贴图 55% → 82% 渐变），
 * 直接再叠一层旧版平铺遮罩会把背景压死；这里改成按同一语义缩放现有遮罩：
 * 默认 0.5 → 系数 1（与今天的渲染逐像素一致），1 → 0（背景完全透出），
 * 0 → 2（遮罩加倍，上限由调用方夹到 100%）。
 */
export function resolveProfileBackgroundScrimScale(
    profileBackgroundOpacity: number
): number {
    const opacity = normalizeProfileBackgroundOpacity(profileBackgroundOpacity);
    return Math.min(2, Math.max(0, (1 - opacity) / 0.5));
}
