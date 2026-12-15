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
 * 背景不透明度 → 盖在背景上那层平铺遮罩的 alpha（旧版口径）。
 *
 * 旧版 `MainDialogContainer.vue`：遮罩 alpha = `1 - profileBackgroundOpacity`
 * （暗色 `rgba(0,0,0,α)` / 亮色 `rgba(255,255,255,α)`），平铺在渐变 / 贴图背景之上。
 *
 * 不透明度 1 → alpha 0：完全没有遮罩，背景原样透出；
 * 不透明度 0 → alpha 1：背景完全被遮罩盖住。
 */
export function resolveProfileBackgroundOverlayAlpha(
    profileBackgroundOpacity: number
): number {
    const opacity = normalizeProfileBackgroundOpacity(profileBackgroundOpacity);
    return Math.min(1, Math.max(0, 1 - opacity));
}
