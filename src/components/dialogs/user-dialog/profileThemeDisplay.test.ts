import { describe, expect, it } from 'vitest';

import {
    DEFAULT_PROFILE_BACKGROUND_OPACITY,
    normalizeProfileBackgroundOpacity,
    PROFILE_THEME_DISPLAY_CONFIG_KEYS,
    resolveProfileBackgroundOverlayAlpha
} from './profileThemeDisplay';

describe('profileThemeDisplay', () => {
    it('keeps the legacy config key names', () => {
        expect(PROFILE_THEME_DISPLAY_CONFIG_KEYS).toEqual({
            displayThemes: 'VRCX_displayVRCProfileThemes',
            backgroundOpacity: 'VRCX_profileBackgroundOpacity'
        });
    });

    it('clamps the opacity and falls back to the legacy default', () => {
        expect(normalizeProfileBackgroundOpacity(0.25)).toBe(0.25);
        expect(normalizeProfileBackgroundOpacity(2)).toBe(1);
        expect(normalizeProfileBackgroundOpacity(-1)).toBe(0);
        expect(normalizeProfileBackgroundOpacity('0.8')).toBe(0.8);
        expect(normalizeProfileBackgroundOpacity('nope')).toBe(
            DEFAULT_PROFILE_BACKGROUND_OPACITY
        );
    });

    it('maps the opacity to the legacy overlay alpha', () => {
        // 旧版：遮罩 alpha = 1 - 不透明度；1 = 完全透出，0 = 完全被盖住。
        expect(resolveProfileBackgroundOverlayAlpha(0.5)).toBe(0.5);
        expect(resolveProfileBackgroundOverlayAlpha(1)).toBe(0);
        expect(resolveProfileBackgroundOverlayAlpha(0)).toBe(1);
        expect(resolveProfileBackgroundOverlayAlpha(0.75)).toBeCloseTo(0.25, 5);
        // 越界值先被夹到 [0, 1]，alpha 始终落在 [0, 1]。
        expect(resolveProfileBackgroundOverlayAlpha(5)).toBe(0);
        expect(resolveProfileBackgroundOverlayAlpha(-3)).toBe(1);
    });
});
