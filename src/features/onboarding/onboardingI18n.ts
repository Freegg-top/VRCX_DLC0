// 新手向导的独立 i18n 命名空间 (与 annual-recap 同一套做法):
// 文案随 feature 一起落地, 不依赖 src/localization/** 的改动。
// 已注册的语言: en / zh-CN / zh-TW; 其余语言回退到 en。

import i18n from '@/services/i18nService';

import en from './locales/en.json';
import zhCN from './locales/zh-CN.json';
import zhTW from './locales/zh-TW.json';

export const ONBOARDING_NS = 'dlcxOnboarding';

const bundles: Record<string, object> = {
    en,
    'zh-CN': zhCN,
    'zh-TW': zhTW
};

for (const [language, messages] of Object.entries(bundles)) {
    i18n.addResourceBundle(language, ONBOARDING_NS, messages, true, true);
}
