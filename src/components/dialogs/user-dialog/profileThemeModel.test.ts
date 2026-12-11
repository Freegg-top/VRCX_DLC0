import { describe, expect, it } from 'vitest';

import {
    assertProfileThemeColor,
    assertProfileThemeName,
    buildProfileThemeCreateInput,
    buildProfileThemeUpdateParams,
    DEFAULT_PROFILE_THEME_COLORS,
    isProfileThemeNameValid,
    normalizeProfileThemeCatalog,
    normalizeProfileThemeColor,
    normalizeProfileThemeOutput,
    ProfileThemeValidationError,
    profileThemeColorInputValue,
    profileThemeDraftFromCatalog,
    profileThemeDraftFromTheme
} from './profileThemeModel';

describe('profileThemeModel', () => {
    it('normalizes colors to bare lowercase 6-digit hex', () => {
        expect(normalizeProfileThemeColor('#064B5C')).toBe('064b5c');
        expect(normalizeProfileThemeColor(' 6ae3f9 ')).toBe('6ae3f9');
        expect(normalizeProfileThemeColor('fff')).toBe('');
        expect(normalizeProfileThemeColor('zzzzzz')).toBe('');
        expect(normalizeProfileThemeColor(null)).toBe('');
    });

    it('falls back to white for the color input when the value is unusable', () => {
        expect(profileThemeColorInputValue('064b5c')).toBe('#064b5c');
        expect(profileThemeColorInputValue('')).toBe('#ffffff');
    });

    it('accepts names of 1 to 12 characters only', () => {
        expect(isProfileThemeNameValid('a')).toBe(true);
        expect(isProfileThemeNameValid('x'.repeat(12))).toBe(true);
        expect(isProfileThemeNameValid('x'.repeat(13))).toBe(false);
        expect(isProfileThemeNameValid('')).toBe(false);
        expect(isProfileThemeNameValid(undefined)).toBe(false);
    });

    it('throws a field-tagged validation error for bad names and colors', () => {
        expect(() => assertProfileThemeName('')).toThrow(
            ProfileThemeValidationError
        );
        expect(() => assertProfileThemeColor('iconColor', 'nope')).toThrow(
            ProfileThemeValidationError
        );
        try {
            assertProfileThemeColor('subtextColor', 'nope');
        } catch (error) {
            expect((error as ProfileThemeValidationError).field).toBe(
                'subtextColor'
            );
        }
    });

    it('drops catalog entries without an id and resolves the current theme', () => {
        const catalog = normalizeProfileThemeCatalog({
            themes: [
                { id: 'thm_1', name: 'One', buttonColor: '064b5c' },
                { name: 'No id' }
            ],
            themeId: 'thm_1',
            themeButtonColor: '#064B5C',
            themeIconColor: '6ae3f9',
            themeSubtextColor: null
        });

        expect(catalog.themes.map((theme) => theme.id)).toEqual(['thm_1']);
        expect(catalog.selectedThemeId).toBe('thm_1');
        expect(catalog.colors).toEqual({
            name: 'One',
            buttonColor: '064b5c',
            iconColor: '6ae3f9',
            subtextColor: ''
        });
    });

    it('treats an unknown current theme id as no selection', () => {
        const catalog = normalizeProfileThemeCatalog({
            themes: [{ id: 'thm_1', name: 'One' }],
            themeId: 'thm_missing'
        });

        expect(catalog.selectedThemeId).toBe('');
        expect(profileThemeDraftFromCatalog(catalog)).toEqual({
            name: '',
            buttonColor: '',
            iconColor: '',
            subtextColor: ''
        });
    });

    it('falls back to the selected theme colors when the profile colors are unusable', () => {
        const catalog = normalizeProfileThemeCatalog({
            themes: [
                {
                    id: 'thm_1',
                    name: 'One',
                    buttonColor: '111111',
                    iconColor: '222222',
                    subtextColor: '333333'
                }
            ],
            themeId: 'thm_1',
            themeButtonColor: 'not-a-color'
        });

        expect(catalog.colors.buttonColor).toBe('111111');
        expect(catalog.colors.iconColor).toBe('222222');
        expect(catalog.colors.subtextColor).toBe('333333');
    });

    it('builds the create payload with the default colors', () => {
        expect(buildProfileThemeCreateInput('My theme')).toEqual({
            name: 'My theme',
            ...DEFAULT_PROFILE_THEME_COLORS
        });
    });

    it('builds the update payload from the draft and validates it', () => {
        expect(
            buildProfileThemeUpdateParams({
                name: 'Renamed',
                buttonColor: '#064B5C',
                iconColor: '6ae3f9',
                subtextColor: 'a9a9a9'
            })
        ).toEqual({
            name: 'Renamed',
            buttonColor: '064b5c',
            iconColor: '6ae3f9',
            subtextColor: 'a9a9a9'
        });

        expect(() =>
            buildProfileThemeUpdateParams({
                name: 'Renamed',
                buttonColor: 'nope',
                iconColor: '6ae3f9',
                subtextColor: 'a9a9a9'
            })
        ).toThrow(ProfileThemeValidationError);
    });

    it('maps theme entries and empty selections to drafts', () => {
        expect(
            profileThemeDraftFromTheme(
                normalizeProfileThemeOutput({
                    id: 'thm_1',
                    name: 'One',
                    buttonColor: '#064b5c',
                    iconColor: '6ae3f9',
                    subtextColor: 'a9a9a9'
                })
            )
        ).toEqual({
            name: 'One',
            buttonColor: '064b5c',
            iconColor: '6ae3f9',
            subtextColor: 'a9a9a9'
        });
        expect(profileThemeDraftFromTheme(null)).toEqual({
            name: '',
            buttonColor: '',
            iconColor: '',
            subtextColor: ''
        });
        expect(normalizeProfileThemeOutput({ name: 'No id' })).toBeNull();
    });
});
