import { describe, expect, it } from 'vitest';

import {
    DEFAULT_PROFILE_BACKGROUND_OPACITY,
    normalizeProfileBackgroundOpacity,
    PROFILE_THEME_DISPLAY_CONFIG_KEYS,
    resolveProfileBackgroundScrimScale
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

    it('maps the opacity to the scrim scale', () => {
        expect(resolveProfileBackgroundScrimScale(0.5)).toBe(1);
        expect(resolveProfileBackgroundScrimScale(1)).toBe(0);
        expect(resolveProfileBackgroundScrimScale(0)).toBe(2);
        expect(resolveProfileBackgroundScrimScale(0.75)).toBeCloseTo(0.5, 5);
    });
});
