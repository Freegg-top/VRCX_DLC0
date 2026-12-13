import { describe, expect, it } from 'vitest';

import { mobileStrings } from './mobileStrings';

/**
 * 移动端文案占位符守卫。
 *
 * 共用的 i18next 实例把插值定成**单花括号**（`src/services/i18nService.ts`：
 * `interpolation: { prefix: '{', suffix: '}' }`），所以文案里写 `{{name}}` 不会被
 * 替换——界面上会原样显示 `{{count}} 名成员`（第 3 波真出过这个错）。组件测试里的
 * i18n 被打桩成「返回键」，抓不到这种错，只能靠这条对聚合后文案的扫描。
 */
function collectStrings(
    value: unknown,
    path: string,
    out: Array<{ path: string; text: string }>
): void {
    if (typeof value === 'string') {
        out.push({ path, text: value });
        return;
    }
    if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
            collectStrings(child, `${path}.${key}`, out);
        }
    }
}

describe('mobile i18n strings', () => {
    it('uses the single-brace interpolation style of the shared i18next instance', () => {
        const offenders: string[] = [];
        let scanned = 0;
        for (const [language, bundle] of Object.entries(mobileStrings)) {
            const strings: Array<{ path: string; text: string }> = [];
            collectStrings(bundle, language, strings);
            scanned += strings.length;
            for (const entry of strings) {
                for (const match of entry.text.matchAll(/\{\{\s*\w+\s*\}\}/g)) {
                    offenders.push(`${entry.path}: ${match[0]}`);
                }
            }
        }
        // 两份语言包都要真的被扫到（防止聚合器漏接某个域导致扫描形同虚设）。
        expect(scanned).toBeGreaterThan(500);
        expect(offenders).toEqual([]);
    });
});
