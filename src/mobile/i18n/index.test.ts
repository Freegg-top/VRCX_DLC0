// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const setI18nLanguage = vi.fn(async (code: string) => code);

vi.mock('@/services/i18nService', () => ({
    default: {
        language: 'zh-CN',
        addResourceBundle: vi.fn()
    },
    setI18nLanguage: (code: string) => setI18nLanguage(code)
}));

import { useShellStore } from '@/state/shellStore';

import { setMobileLanguage, setupMobileI18n } from './index';

describe('mobile i18n date preferences', () => {
    beforeEach(() => {
        window.localStorage.clear();
        setI18nLanguage.mockClear();
        // 模拟「手机端从没水合过外壳偏好」的初始状态。
        useShellStore.setState({
            locale: 'en',
            dateCulture: 'en-gb',
            dateIsoFormat: false,
            dateHour12: false
        });
    });

    it('applies the default zh-CN date culture on setup', async () => {
        const applied = await setupMobileI18n();

        expect(applied).toBe('zh-CN');
        const state = useShellStore.getState();
        expect(state.locale).toBe('zh-CN');
        expect(state.dateCulture).toBe('zh-cn');
    });

    it('follows a language switch', async () => {
        await setMobileLanguage('en');
        expect(useShellStore.getState().locale).toBe('en');
        expect(useShellStore.getState().dateCulture).toBe('en-gb');

        await setMobileLanguage('zh-CN');
        expect(useShellStore.getState().locale).toBe('zh-CN');
        expect(useShellStore.getState().dateCulture).toBe('zh-cn');
    });

    it('remembers the chosen language for the next launch', async () => {
        await setMobileLanguage('en');
        setI18nLanguage.mockClear();

        const applied = await setupMobileI18n();

        expect(applied).toBe('en');
        expect(setI18nLanguage).toHaveBeenCalledWith('en');
        expect(useShellStore.getState().dateCulture).toBe('en-gb');
    });
});
