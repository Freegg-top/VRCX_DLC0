import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appConfigSetValues: vi.fn()
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn(),
        setString: vi.fn()
    }
}));

import configRepository from '@/repositories/configRepository';

import {
    DLCX_API_BASE,
    DLCX_CONFIG_KEYS,
    resetDLCXSettingsStoreForTests,
    selectDLCXAvailable,
    useDLCXSettingsStore
} from './dlcxSettingsStore';

const mocks = {
    getString: vi.mocked(configRepository.getString),
    setString: vi.mocked(configRepository.setString)
};

function storedConfig(values: Record<string, string>) {
    mocks.getString.mockImplementation(
        (key: string, defaultValue: unknown = '') =>
            Promise.resolve(
                values[key] ?? String(defaultValue ?? '')
            ) as Promise<string>
    );
}

describe('dlcxSettingsStore', () => {
    beforeEach(() => {
        mocks.getString.mockReset();
        mocks.setString.mockReset().mockResolvedValue(null);
        resetDLCXSettingsStoreForTests();
    });

    it('loads license, api base and targets from the legacy config keys', async () => {
        storedConfig({
            [DLCX_CONFIG_KEYS.licenseKey]: ' key-1 ',
            [DLCX_CONFIG_KEYS.apiBase]: 'https://api.example.com/',
            [DLCX_CONFIG_KEYS.cloudLookupTargets]:
                '["usr_abc","USR_DEF","invalid","usr_abc"]'
        });

        await useDLCXSettingsStore.getState().ensureLoaded();
        const state = useDLCXSettingsStore.getState();

        expect(state.status).toBe('ready');
        expect(state.licenseKey).toBe('key-1');
        // store 原样保存 apiBase (尾部斜杠在请求组装时由 getApiBase 归一)
        expect(state.apiBase).toBe('https://api.example.com/');
        // usr_ 前缀规范化、小写、去重、剔除非法值
        expect(state.cloudLookupTargets).toEqual(['usr_abc', 'usr_def']);
    });

    it('falls back to the built-in api base for empty stored values', async () => {
        storedConfig({});
        await useDLCXSettingsStore.getState().ensureLoaded();
        expect(useDLCXSettingsStore.getState().apiBase).toBe(DLCX_API_BASE);
    });

    it('persists added and removed targets under the legacy key', async () => {
        storedConfig({});
        await useDLCXSettingsStore.getState().ensureLoaded();

        await expect(
            useDLCXSettingsStore.getState().addCloudLookupTarget('USR_123')
        ).resolves.toBe(true);
        expect(mocks.setString).toHaveBeenCalledWith(
            DLCX_CONFIG_KEYS.cloudLookupTargets,
            '["usr_123"]'
        );

        // 重复添加与非法 ID 均不写入
        await expect(
            useDLCXSettingsStore.getState().addCloudLookupTarget('usr_123')
        ).resolves.toBe(false);
        await expect(
            useDLCXSettingsStore.getState().addCloudLookupTarget('nope')
        ).resolves.toBe(false);

        await useDLCXSettingsStore
            .getState()
            .removeCloudLookupTarget('USR_123');
        expect(mocks.setString).toHaveBeenLastCalledWith(
            DLCX_CONFIG_KEYS.cloudLookupTargets,
            '[]'
        );
    });

    it('gates cloud data on the license key and status', () => {
        expect(
            selectDLCXAvailable({ licenseKey: '', licenseStatus: 'ok' })
        ).toBe(false);
        expect(
            selectDLCXAvailable({ licenseKey: 'k', licenseStatus: 'invalid' })
        ).toBe(false);
        expect(
            selectDLCXAvailable({ licenseKey: 'k', licenseStatus: 'offline' })
        ).toBe(false);
        expect(
            selectDLCXAvailable({ licenseKey: 'k', licenseStatus: 'unknown' })
        ).toBe(true);
        expect(
            selectDLCXAvailable({ licenseKey: 'k', licenseStatus: 'checking' })
        ).toBe(true);
        expect(
            selectDLCXAvailable({ licenseKey: 'k', licenseStatus: 'ok' })
        ).toBe(true);
    });

    it('ignores unknown license statuses', () => {
        useDLCXSettingsStore.getState().setLicenseStatus('ok');
        useDLCXSettingsStore.getState().setLicenseStatus('nonsense' as never);
        expect(useDLCXSettingsStore.getState().licenseStatus).toBe('ok');
    });
});
