import { type CSSProperties, useMemo } from 'react';

import { useResolvedThemeMode } from '@/services/themeService';

import { resolveProfileBackgroundOverlayAlpha } from './profileThemeDisplay';
import { useProfileThemeDisplayPreferences } from './useProfileThemeDisplayPreferences';
import { resolveUserDialogProfileBackgroundStyle } from './userDialogProfileBackground';
import type { UserDialogProfileRecord } from './userDialogProfileTypes';

/**
 * 资料页背景样式：开关（`showUserDialogProfileBackground`）× 主题 ×
 * 「资料背景透明度」偏好 → 渐变 / 贴图 + 一层平铺遮罩。
 *
 * 整页背景层与左栏资料头卡片共用这一份结果：卡片据此决定是否透明，
 * 两边永远一致（不会出现「页面有背景、卡片却还是实心底色」）。
 */
export function useUserDialogProfileBackground(
    profile: UserDialogProfileRecord,
    enabled: boolean
): CSSProperties | undefined {
    const resolvedThemeMode = useResolvedThemeMode();
    const { backgroundOpacity } = useProfileThemeDisplayPreferences();

    return useMemo(
        () =>
            enabled
                ? resolveUserDialogProfileBackgroundStyle(
                      profile,
                      resolvedThemeMode === 'dark',
                      resolveProfileBackgroundOverlayAlpha(backgroundOpacity)
                  )
                : undefined,
        [backgroundOpacity, enabled, profile, resolvedThemeMode]
    );
}
