import i18n, { setI18nLanguage } from '@/services/i18nService';
import { useShellStore } from '@/state/shellStore';

import { MOBILE_NAMESPACE, mobileStrings } from './mobileStrings';

export { MOBILE_NAMESPACE };

/** 中文优先：手机端默认简体，桌面语言偏好后续再接。 */
export const DEFAULT_MOBILE_LANGUAGE = 'zh-CN';

const LANGUAGE_STORAGE_KEY = 'vrcx-0-mobile-language';

/** 界面语言 → 日期文化（`Intl` 的 region 子标签；`en` 沿用桌面默认的 en-GB）。 */
const DATE_CULTURES: Record<string, string> = {
    'zh-CN': 'zh-cn',
    'zh-TW': 'zh-tw',
    en: 'en-gb'
};

/**
 * 把界面语言同步给共享的日期格式化。
 *
 * 共享的 `formatDateTime` / `formatDateFilter`（`src/lib/dateTime`）从
 * `useShellStore` 读 `locale` 与 `dateCulture`；桌面由外壳设置页水合，手机端没有外壳，
 * 不同步就永远停在默认的 `en` / `en-gb`——中文界面里会冒出
 * `November 17, 2026 at 13:19` 这种英文日期（模拟器走查实测）。
 */
function applyDatePreferences(language: string): void {
    const store = useShellStore.getState();
    store.setLocale(language);
    // 时间格式 / ISO 日期是设置页里用户自己选的（`dtHour12` / `dtIsoFormat`），
    // 切语言时只换「按什么语言排版」，不能把这两项冲回默认值。
    store.setDatePreferences({
        dateCulture: DATE_CULTURES[language] ?? language.toLowerCase(),
        dateIsoFormat: store.dateIsoFormat,
        dateHour12: store.dateHour12
    });
}

export const MOBILE_LANGUAGE_OPTIONS = [
    { code: 'zh-CN', label: '简体中文' },
    { code: 'en', label: 'English' }
] as const;

function readStoredLanguage(): string | null {
    try {
        const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
        return stored?.trim() || null;
    } catch {
        return null;
    }
}

function writeStoredLanguage(code: string): void {
    try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, code);
    } catch {
        // 存储不可用（隐私模式等）时只影响「记住语言」，不影响本次会话。
    }
}

function registerMobileBundles(): void {
    for (const [language, strings] of Object.entries(mobileStrings)) {
        i18n.addResourceBundle(language, MOBILE_NAMESPACE, strings, true, true);
    }
}

/**
 * 复用桌面那套 i18next 实例（`src/services/i18nService`），挂上移动端命名空间，
 * 并按「已保存偏好 → 中文」选定界面语言。
 */
export async function setupMobileI18n(): Promise<string> {
    registerMobileBundles();
    const language = readStoredLanguage() || DEFAULT_MOBILE_LANGUAGE;
    const applied = await setI18nLanguage(language);
    applyDatePreferences(applied);
    return applied;
}

/** 切换界面语言（更多页 / 设置页使用），并记住选择。 */
export async function setMobileLanguage(code: string): Promise<string> {
    registerMobileBundles();
    writeStoredLanguage(code);
    const applied = await setI18nLanguage(code);
    applyDatePreferences(applied);
    return applied;
}

export function getMobileLanguage(): string {
    return i18n.language || DEFAULT_MOBILE_LANGUAGE;
}
