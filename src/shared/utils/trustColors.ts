import {
    TRUST_COLOR_DEFAULTS,
    TRUST_COLOR_ENTRIES
} from '@/shared/constants/trustColors';

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

type TrustColorKey = keyof typeof TRUST_COLOR_DEFAULTS;
type TrustColorMap = Record<TrustColorKey, string>;
type TrustColorUser = Record<string, unknown>;

/**
 * 等级名 → 颜色键。
 *
 * 第二通道 / 落库名册只带等级字符串（`trustLevel`），没有 `$trustClass` 时按这张表
 * 兜底；等级名与 `userTransforms` 的 TRUST_RANKS 保持一致，大小写与首尾空白不敏感。
 */
const TRUST_LEVEL_COLOR_KEYS: Readonly<Record<string, TrustColorKey>> =
    Object.freeze({
        visitor: 'untrusted',
        'new user': 'basic',
        user: 'known',
        'known user': 'trusted',
        'trusted user': 'veteran'
    });

function normalizeTrustLevel(value: unknown): string {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function trustColorKeyFromLevel(value: unknown): TrustColorKey | null {
    const level = normalizeTrustLevel(value);
    // 只认自带的等级名：`toString` / `constructor` 这类原型链上的键不算等级。
    return Object.prototype.hasOwnProperty.call(TRUST_LEVEL_COLOR_KEYS, level)
        ? TRUST_LEVEL_COLOR_KEYS[level]
        : null;
}

function parseTrustColorSource(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value));
    }
    if (typeof value !== 'string' || !value.trim()) {
        return {};
    }
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function isTrustColorKey(value: string): value is TrustColorKey {
    return Object.prototype.hasOwnProperty.call(TRUST_COLOR_DEFAULTS, value);
}

export function normalizeTrustColors(value: unknown): TrustColorMap {
    const source = parseTrustColorSource(value);
    const normalized: TrustColorMap = { ...TRUST_COLOR_DEFAULTS };
    for (const { key } of TRUST_COLOR_ENTRIES) {
        const color = String(source[key] || '').trim();
        normalized[key] = HEX_COLOR_PATTERN.test(color)
            ? color.toUpperCase()
            : TRUST_COLOR_DEFAULTS[key];
    }
    return normalized;
}

export function isValidTrustColor(value: unknown) {
    return HEX_COLOR_PATTERN.test(String(value || '').trim());
}

export function resolveTrustColorKey(user: unknown): TrustColorKey {
    const source =
        user && (typeof user === 'object' || typeof user === 'function')
            ? (Object.fromEntries(
                  Object.entries(user)
              ) satisfies TrustColorUser)
            : {};
    if (source.$isModerator) {
        return 'vip';
    }
    if (source.$isTroll || source.$isProbableTroll) {
        return 'troll';
    }
    const classKey = String(
        source.$trustClass || source.trustClass || ''
    ).replace(/^x-tag-/, '');
    // `$trustClass` / `trustClass` 存在时优先用它（行为不变）：未知类名仍回落 untrusted。
    if (classKey.trim()) {
        return isTrustColorKey(classKey) ? classKey : 'untrusted';
    }
    // 没有类名时按等级字符串兜底（副账号名册 / 第二通道只带等级名）；未知等级回落 untrusted。
    return (
        trustColorKeyFromLevel(source.$trustLevel) ??
        trustColorKeyFromLevel(source.trustLevel) ??
        'untrusted'
    );
}

export function getTrustColor(
    user: unknown,
    trustColors: unknown = TRUST_COLOR_DEFAULTS
) {
    const normalized = normalizeTrustColors(trustColors);
    return normalized[resolveTrustColorKey(user)] || normalized.untrusted;
}

export type { TrustColorKey, TrustColorMap };
