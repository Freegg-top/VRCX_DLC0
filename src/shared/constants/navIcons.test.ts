import { describe, expect, it } from 'vitest';

import {
    DEFAULT_FOLDER_ICON,
    DEFAULT_NAV_ICON_KEY,
    NAV_ICON_OPTIONS,
    normalizeNavIconKey,
    REMIX_NAV_ICON_MAP,
    sanitizeStoredNavIconKey
} from './navIcons';

const allowedIconKeys = new Set(NAV_ICON_OPTIONS.map((option) => option.key));

describe('remix icon mapping', () => {
    it('maps every legacy default folder icon to a selectable lucide icon', () => {
        expect(REMIX_NAV_ICON_MAP['ri-sparkling-line']).toBe('lucide:Sparkles');
        expect(REMIX_NAV_ICON_MAP['ri-star-line']).toBe('lucide:Star');
        expect(REMIX_NAV_ICON_MAP['ri-group-line']).toBe('lucide:UsersRound');
        expect(REMIX_NAV_ICON_MAP['ri-pie-chart-line']).toBe('lucide:ChartBar');
        expect(REMIX_NAV_ICON_MAP['ri-folder-line']).toBe('lucide:Folder');
    });

    it('only maps to icons that exist in the picker whitelist', () => {
        for (const [remixKey, lucideKey] of Object.entries(
            REMIX_NAV_ICON_MAP
        )) {
            expect(remixKey.startsWith('ri-')).toBe(true);
            expect(allowedIconKeys.has(lucideKey)).toBe(true);
        }
    });

    it('normalizes a legacy key before validating it', () => {
        expect(normalizeNavIconKey('ri-search-line')).toBe('lucide:Search');
        expect(normalizeNavIconKey('  ri-notification-2-line  ')).toBe(
            'lucide:Bell'
        );
        // 映射不到的旧图标照旧回落。
        expect(normalizeNavIconKey('ri-not-mapped')).toBe(DEFAULT_NAV_ICON_KEY);
        expect(normalizeNavIconKey('ri-not-mapped', DEFAULT_FOLDER_ICON)).toBe(
            DEFAULT_FOLDER_ICON
        );
    });
});

describe('sanitizeStoredNavIconKey', () => {
    it('maps legacy keys and keeps valid lucide keys', () => {
        expect(sanitizeStoredNavIconKey('ri-star-line')).toBe('lucide:Star');
        expect(sanitizeStoredNavIconKey('lucide:Star')).toBe('lucide:Star');
        expect(sanitizeStoredNavIconKey('Star')).toBe('lucide:Star');
        expect(sanitizeStoredNavIconKey('StarIcon')).toBe('lucide:Star');
    });

    it('keeps an unknown key instead of writing the fallback back', () => {
        expect(sanitizeStoredNavIconKey('ri-not-mapped-yet')).toBe(
            'ri-not-mapped-yet'
        );
        expect(sanitizeStoredNavIconKey(' my-own-icon ')).toBe('my-own-icon');
    });

    it('falls back only for empty values', () => {
        expect(sanitizeStoredNavIconKey(undefined)).toBe(DEFAULT_NAV_ICON_KEY);
        expect(sanitizeStoredNavIconKey('   ')).toBe(DEFAULT_NAV_ICON_KEY);
        expect(sanitizeStoredNavIconKey(null, DEFAULT_FOLDER_ICON)).toBe(
            DEFAULT_FOLDER_ICON
        );
    });
});
