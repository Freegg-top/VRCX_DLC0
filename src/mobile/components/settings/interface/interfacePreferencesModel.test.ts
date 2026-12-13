import { describe, expect, it } from 'vitest';

import {
    settingsinterfaceEn,
    settingsinterfaceZhCN
} from '../../../i18n/strings/settingsinterface';
import {
    buildInterfacePreferenceWriteEntry,
    MOBILE_INTERFACE_PREFERENCE_CONFIG_KEYS,
    MOBILE_INTERFACE_PREFERENCE_DEFAULTS,
    MOBILE_INTERFACE_PREFERENCE_KEYS,
    parseInterfacePreferenceValue,
    readInterfacePreferences,
    toInterfaceConfigDbKey
} from './interfacePreferencesModel';

describe('toInterfaceConfigDbKey', () => {
    it('maps desktop config keys onto the configs table keys', () => {
        // 与桌面 `configRepository.#resolveKey` 同一口径：去 `VRCX_` 前缀 + 全小写。
        expect(toInterfaceConfigDbKey('reducedMotionAndBlur')).toBe(
            'config:vrcx_reducedmotionandblur'
        );
        expect(toInterfaceConfigDbKey('VRCX_accessibleStatusIndicators')).toBe(
            'config:vrcx_accessiblestatusindicators'
        );
        expect(toInterfaceConfigDbKey('dtHour12')).toBe('config:vrcx_dthour12');
        expect(toInterfaceConfigDbKey('dtIsoFormat')).toBe(
            'config:vrcx_dtisoformat'
        );
    });

    it('keeps already normalized keys and trims', () => {
        expect(toInterfaceConfigDbKey(' config:VRCX_DTHour12 ')).toBe(
            'config:vrcx_dthour12'
        );
    });
});

describe('parseInterfacePreferenceValue', () => {
    it('falls back only for missing or "undefined" values', () => {
        // 桌面 `getBool`：键缺失 / 存着字符串 'undefined' 才用默认值，空串按 false。
        expect(parseInterfacePreferenceValue(undefined, true)).toBe(true);
        expect(parseInterfacePreferenceValue(null, true)).toBe(true);
        expect(parseInterfacePreferenceValue('undefined', true)).toBe(true);
        expect(parseInterfacePreferenceValue('', true)).toBe(false);
        expect(parseInterfacePreferenceValue('false', true)).toBe(false);
        expect(parseInterfacePreferenceValue('true', false)).toBe(true);
    });
});

describe('readInterfacePreferences', () => {
    it('defaults every preference to off when nothing is stored', () => {
        expect(readInterfacePreferences([])).toEqual(
            MOBILE_INTERFACE_PREFERENCE_DEFAULTS
        );
        expect(readInterfacePreferences(null)).toEqual(
            MOBILE_INTERFACE_PREFERENCE_DEFAULTS
        );
        expect(MOBILE_INTERFACE_PREFERENCE_DEFAULTS).toEqual({
            reducedMotionAndBlur: false,
            accessibleStatusIndicators: false,
            dtHour12: false,
            dtIsoFormat: false
        });
    });

    it('reads the four desktop config keys', () => {
        const preferences = readInterfacePreferences([
            { key: 'config:vrcx_reducedmotionandblur', value: 'true' },
            { key: 'config:vrcx_accessiblestatusindicators', value: 'true' },
            { key: 'config:vrcx_dthour12', value: 'true' },
            { key: 'config:vrcx_dtisoformat', value: 'false' }
        ]);
        expect(preferences).toEqual({
            reducedMotionAndBlur: true,
            accessibleStatusIndicators: true,
            dtHour12: true,
            dtIsoFormat: false
        });
    });

    it('ignores unrelated rows and treats "undefined" as unset', () => {
        const preferences = readInterfacePreferences([
            { key: 'config:vrcx_tablepagesizes', value: '[10,20]' },
            { key: 'config:vrcx_dthour12', value: 'undefined' },
            { key: 'config:vrcx_dtisoformat', value: 'true' }
        ]);
        expect(preferences.dtHour12).toBe(false);
        expect(preferences.dtIsoFormat).toBe(true);
        expect(preferences.reducedMotionAndBlur).toBe(false);
    });
});

describe('buildInterfacePreferenceWriteEntry', () => {
    it('writes one configs row per preference', () => {
        expect(buildInterfacePreferenceWriteEntry('dtHour12', true)).toEqual({
            key: 'config:vrcx_dthour12',
            value: 'true'
        });
        expect(
            buildInterfacePreferenceWriteEntry(
                'accessibleStatusIndicators',
                false
            )
        ).toEqual({
            key: 'config:vrcx_accessiblestatusindicators',
            value: 'false'
        });
    });

    it('covers every key the section can toggle', () => {
        expect([...MOBILE_INTERFACE_PREFERENCE_KEYS].sort()).toEqual(
            Object.keys(MOBILE_INTERFACE_PREFERENCE_CONFIG_KEYS).sort()
        );
    });
});

describe('settingsinterface strings', () => {
    it('keeps the Chinese and English bundles in sync', () => {
        expect(
            Object.keys(settingsinterfaceEn.settingsinterface).sort()
        ).toEqual(Object.keys(settingsinterfaceZhCN.settingsinterface).sort());
    });
});
