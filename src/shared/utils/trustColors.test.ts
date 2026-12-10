import { describe, expect, it } from 'vitest';

import { TRUST_COLOR_DEFAULTS } from '@/shared/constants/trustColors';

import {
    getTrustColor,
    isValidTrustColor,
    normalizeTrustColors,
    resolveTrustColorKey
} from './trustColors';

describe('trustColors', () => {
    it('normalizes configured trust colors and falls back for dirty values', () => {
        expect(
            normalizeTrustColors({
                untrusted: ' #abcdef ',
                basic: '#123',
                known: '#2bcf5c',
                trusted: null,
                veteran: '#B18FFF',
                vip: '#ff2626',
                troll: '#zzzzzz'
            })
        ).toEqual({
            untrusted: '#ABCDEF',
            basic: TRUST_COLOR_DEFAULTS.basic,
            known: '#2BCF5C',
            trusted: TRUST_COLOR_DEFAULTS.trusted,
            veteran: '#B18FFF',
            vip: '#FF2626',
            troll: TRUST_COLOR_DEFAULTS.troll
        });

        expect(normalizeTrustColors('{"basic":"#1778ff"}')).toMatchObject({
            basic: '#1778FF',
            untrusted: TRUST_COLOR_DEFAULTS.untrusted
        });
        expect(normalizeTrustColors('{bad json')).toEqual(TRUST_COLOR_DEFAULTS);
    });

    it('validates only full six-digit hex colors', () => {
        expect(isValidTrustColor('#abcdef')).toBe(true);
        expect(isValidTrustColor(' #ABCDEF ')).toBe(true);
        expect(isValidTrustColor('#abc')).toBe(false);
        expect(isValidTrustColor('red')).toBe(false);
    });

    it('resolves moderator, troll, class, and fallback trust keys', () => {
        expect(
            resolveTrustColorKey({ $isModerator: true, $isTroll: true })
        ).toBe('vip');
        expect(resolveTrustColorKey({ $isProbableTroll: true })).toBe('troll');
        expect(resolveTrustColorKey({ $trustClass: 'x-tag-known' })).toBe(
            'known'
        );
        expect(resolveTrustColorKey({ trustClass: 'trusted' })).toBe('trusted');
        expect(resolveTrustColorKey({ trustClass: 'unknown' })).toBe(
            'untrusted'
        );
        expect(resolveTrustColorKey(null)).toBe('untrusted');
    });

    it('falls back to the trust level string when no class is present', () => {
        // 第二通道 / 落库名册只带等级字符串：没有 $trustClass 时按等级名着色。
        expect(resolveTrustColorKey({ $trustLevel: 'Visitor' })).toBe(
            'untrusted'
        );
        expect(resolveTrustColorKey({ $trustLevel: 'New User' })).toBe('basic');
        expect(resolveTrustColorKey({ $trustLevel: 'User' })).toBe('known');
        expect(resolveTrustColorKey({ $trustLevel: 'Known User' })).toBe(
            'trusted'
        );
        expect(resolveTrustColorKey({ $trustLevel: 'Trusted User' })).toBe(
            'veteran'
        );
        // 副账号名册行铺的是不带 $ 的字段名。
        expect(resolveTrustColorKey({ trustLevel: 'Trusted User' })).toBe(
            'veteran'
        );
        // 大小写不敏感、首尾空白忽略。
        expect(resolveTrustColorKey({ trustLevel: '  tRuStEd uSeR  ' })).toBe(
            'veteran'
        );
        // 合成简行把 $trustClass 写成空串：等价于「没有类名」，仍走等级兜底。
        expect(
            resolveTrustColorKey({ $trustClass: '', trustLevel: 'New User' })
        ).toBe('basic');
    });

    it('keeps class priority and falls back to untrusted for unknown levels', () => {
        // $trustClass 存在时优先用它（行为不变）。
        expect(
            resolveTrustColorKey({
                $trustClass: 'x-tag-basic',
                $trustLevel: 'Trusted User'
            })
        ).toBe('basic');
        // 未知类名仍回落 untrusted，不被等级字符串救回来。
        expect(
            resolveTrustColorKey({
                $trustClass: 'x-tag-nope',
                $trustLevel: 'Trusted User'
            })
        ).toBe('untrusted');
        // 未知 / 空 / 非字符串等级一律 untrusted。
        expect(resolveTrustColorKey({ $trustLevel: 'VRChat Team' })).toBe(
            'untrusted'
        );
        expect(resolveTrustColorKey({ trustLevel: '' })).toBe('untrusted');
        expect(resolveTrustColorKey({ trustLevel: 5 })).toBe('untrusted');
        // 原型链上的键名不是等级。
        expect(resolveTrustColorKey({ trustLevel: 'toString' })).toBe(
            'untrusted'
        );
        // $trustLevel 认不出时再试不带 $ 的字段。
        expect(
            resolveTrustColorKey({
                $trustLevel: 'n/a',
                trustLevel: 'Known User'
            })
        ).toBe('trusted');
        // 管理员 / 捣乱者标记仍然优先于等级字符串。
        expect(
            resolveTrustColorKey({
                $isModerator: true,
                trustLevel: 'Visitor'
            })
        ).toBe('vip');
        expect(
            resolveTrustColorKey({ $isTroll: true, trustLevel: 'Visitor' })
        ).toBe('troll');
    });

    it('returns the configured color for a row that only carries a level', () => {
        expect(
            getTrustColor(
                { trustLevel: 'Known User' },
                { trusted: '#00aa00', untrusted: '#111111' }
            )
        ).toBe('#00AA00');
        expect(
            getTrustColor(
                { trustLevel: 'nope' },
                { trusted: '#00aa00', untrusted: '#111111' }
            )
        ).toBe('#111111');
    });

    it('returns the normalized configured color for the resolved trust key', () => {
        expect(
            getTrustColor(
                { $trustClass: 'x-tag-known' },
                { known: '#00aa00', untrusted: '#111111' }
            )
        ).toBe('#00AA00');
        expect(
            getTrustColor({ trustClass: 'unknown' }, { untrusted: '#111111' })
        ).toBe('#111111');
    });
});
