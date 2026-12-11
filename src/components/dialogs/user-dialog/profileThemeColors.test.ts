import { describe, expect, it } from 'vitest';

import {
    getReadableProfileThemeColor,
    resolveProfileThemeColors
} from './profileThemeColors';

describe('profileThemeColors', () => {
    it('keeps colors that are already readable', () => {
        expect(getReadableProfileThemeColor('6ae3f9', 'fallback', true)).toBe(
            '#6ae3f9'
        );
        expect(getReadableProfileThemeColor('064b5c', 'fallback', false)).toBe(
            '#064b5c'
        );
    });

    it('falls back for values that are not 6-digit hex', () => {
        expect(getReadableProfileThemeColor('nope', 'fallback', true)).toBe(
            'fallback'
        );
        expect(getReadableProfileThemeColor(undefined, 'fallback', false)).toBe(
            'fallback'
        );
    });

    it('lightens colors that are too dark for dark mode', () => {
        const adjusted = getReadableProfileThemeColor('000000', '', true);

        expect(adjusted).toMatch(/^#[0-9a-f]{6}$/);
        expect(adjusted).not.toBe('#000000');
    });

    it('darkens colors that are too bright for light mode', () => {
        const adjusted = getReadableProfileThemeColor('ffffff', '', false);

        expect(adjusted).toMatch(/^#[0-9a-f]{6}$/);
        expect(adjusted).not.toBe('#ffffff');
    });

    it('resolves the profile theme colors and keeps defaults when absent', () => {
        expect(
            resolveProfileThemeColors(
                {
                    themeButtonColor: '336b79',
                    themeIconColor: '6ae3f9',
                    themeSubtextColor: 'a9a9a9'
                },
                true
            )
        ).toEqual({
            buttonColor: '#336b79',
            iconColor: '#6ae3f9',
            subtextColor: '#a9a9a9'
        });

        // 暗色下过暗的主题色会被提亮（旧版行为），不会原样透出。
        expect(
            resolveProfileThemeColors({ themeButtonColor: '064b5c' }, true)
                ?.buttonColor
        ).not.toBe('#064b5c');

        expect(resolveProfileThemeColors({}, true)).toBeNull();
        expect(resolveProfileThemeColors(null, false)).toBeNull();
    });
});
