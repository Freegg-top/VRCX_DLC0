import { describe, expect, it } from 'vitest';

import cs from '@/localization/cs.json';
import de from '@/localization/de.json';
import en from '@/localization/en.json';
import es from '@/localization/es.json';
import fr from '@/localization/fr.json';
import ja from '@/localization/ja.json';
import ko from '@/localization/ko.json';
import pt from '@/localization/pt.json';
import ru from '@/localization/ru.json';
import zhCN from '@/localization/zh-CN.json';
import zhTW from '@/localization/zh-TW.json';

import { NAV_ICON_OPTIONS } from './navIcons';
import { defaultEmojiName, vrchatDefaultEmojis } from './vrchatDefaultEmojis';

const bundles = {
    cs,
    de,
    en,
    es,
    fr,
    ja,
    ko,
    pt,
    ru,
    'zh-CN': zhCN,
    'zh-TW': zhTW
};

const EMOJI_KEY_PREFIX = 'view.emoji_names.';
const NAV_ICON_KEY_PREFIX = 'view.nav_icon_names.';

function nameTable(
    bundle: unknown,
    group: 'emoji_names' | 'nav_icon_names'
): Record<string, string> {
    const view = (bundle as { view?: Record<string, unknown> }).view ?? {};
    return (view[group] ?? {}) as Record<string, string>;
}

describe('default emoji display names', () => {
    it('gives every catalog emoji its own translation key', () => {
        expect(vrchatDefaultEmojis).toHaveLength(65);
        const keys = vrchatDefaultEmojis.map((emoji) => emoji.nameKey);
        expect(new Set(keys).size).toBe(65);
        for (const key of keys) {
            expect(key.startsWith(EMOJI_KEY_PREFIX)).toBe(true);
        }
    });

    it('keeps the emoji ids that are sent to VRChat', () => {
        for (const emoji of vrchatDefaultEmojis) {
            expect(emoji.id).toBe(
                `default_${emoji.name.replace(/ /g, '_').toLowerCase()}`
            );
        }
        const ids = vrchatDefaultEmojis.map((emoji) => emoji.id);
        expect(ids).toContain('default_hand_wave');
        expect(ids).toContain("default_can't_see");
        expect(ids).toContain('default_in_love');
    });

    it('translates known ids and keeps a readable fallback for unknown ones', () => {
        expect(defaultEmojiName('default_hand_wave')).toBe('Hand Wave');
        expect(defaultEmojiName('default_hand_wave', (key) => key)).toBe(
            'view.emoji_names.hand_wave'
        );
        expect(defaultEmojiName('default_not_a_real_emoji', (key) => key)).toBe(
            'not a real emoji'
        );
    });

    it('has every emoji key in all 11 locales', () => {
        const expected = vrchatDefaultEmojis
            .map((emoji) => emoji.nameKey.slice(EMOJI_KEY_PREFIX.length))
            .sort();
        for (const [language, bundle] of Object.entries(bundles)) {
            const table = nameTable(bundle, 'emoji_names');
            expect(
                Object.keys(table).sort(),
                `${language} view.emoji_names`
            ).toEqual(expected);
            for (const [key, value] of Object.entries(table)) {
                expect(
                    typeof value === 'string' && value.trim().length > 0,
                    `${language} view.emoji_names.${key}`
                ).toBe(true);
            }
        }
    });

    it('keeps the English table aligned with the catalog names', () => {
        const table = nameTable(bundles.en, 'emoji_names');
        for (const emoji of vrchatDefaultEmojis) {
            expect(table[emoji.nameKey.slice(EMOJI_KEY_PREFIX.length)]).toBe(
                emoji.name
            );
        }
    });
});

describe('nav icon display names', () => {
    it('gives every option its own translation key', () => {
        expect(NAV_ICON_OPTIONS).toHaveLength(73);
        const keys = NAV_ICON_OPTIONS.map((option) => option.labelKey);
        expect(new Set(keys).size).toBe(73);
        for (const key of keys) {
            expect(key.startsWith(NAV_ICON_KEY_PREFIX)).toBe(true);
        }
    });

    it('has every icon key in all 11 locales', () => {
        const expected = NAV_ICON_OPTIONS.map((option) =>
            option.labelKey.slice(NAV_ICON_KEY_PREFIX.length)
        ).sort();
        for (const [language, bundle] of Object.entries(bundles)) {
            const table = nameTable(bundle, 'nav_icon_names');
            expect(
                Object.keys(table).sort(),
                `${language} view.nav_icon_names`
            ).toEqual(expected);
            for (const [key, value] of Object.entries(table)) {
                expect(
                    typeof value === 'string' && value.trim().length > 0,
                    `${language} view.nav_icon_names.${key}`
                ).toBe(true);
            }
        }
    });

    it('keeps the English table aligned with the option labels', () => {
        const table = nameTable(bundles.en, 'nav_icon_names');
        for (const option of NAV_ICON_OPTIONS) {
            expect(
                table[option.labelKey.slice(NAV_ICON_KEY_PREFIX.length)]
            ).toBe(option.label);
        }
    });
});
