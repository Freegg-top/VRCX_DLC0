import { describe, expect, it } from 'vitest';

import en from './locales/en.json';
import ja from './locales/ja.json';
import ko from './locales/ko.json';
import zhCN from './locales/zh-CN.json';
import zhTW from './locales/zh-TW.json';

const bundles = { en, ja, ko, 'zh-CN': zhCN, 'zh-TW': zhTW };

// 重新生成的 toast 与就绪提示 / 对话框标题同一套文案：多账号下必须带账号名，
// 否则「谁的回顾更新了」说不清。
const NAMED_KEYS = ['regenerate_done_for', 'regenerate_failed_for'] as const;

describe('annual recap regenerate toasts', () => {
    it('name the account in every language', () => {
        for (const [language, bundle] of Object.entries(bundles)) {
            for (const key of NAMED_KEYS) {
                const text = bundle.prompt[key];
                expect(text, `${language} prompt.${key}`).toContain('{name}');
                expect(text, `${language} prompt.${key}`).toContain('{year}');
            }
        }
    });

    it('keep the unnamed fallback for every language', () => {
        for (const [language, bundle] of Object.entries(bundles)) {
            for (const key of [
                'regenerate_done',
                'regenerate_failed'
            ] as const) {
                const text = bundle.prompt[key];
                expect(text, `${language} prompt.${key}`).toContain('{year}');
                expect(text, `${language} prompt.${key}`).not.toContain(
                    '{name}'
                );
            }
        }
    });
});
