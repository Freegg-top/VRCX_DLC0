import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appConfigSetValues: vi.fn()
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn(),
        getBool: vi.fn(),
        setString: vi.fn(),
        setBool: vi.fn()
    }
}));

const dlcxUserCardDataMocks = vi.hoisted(() => ({
    clearCloudObservationCache: vi.fn()
}));

vi.mock('@/services/dlcxUserCardData', () => dlcxUserCardDataMocks);

import configRepository from '@/repositories/configRepository';

import {
    DLCX_API_BASE,
    DLCX_CONFIG_KEYS,
    registerDLCXCloudCacheInvalidator,
    resetDLCXSettingsStoreForTests,
    selectDLCXAvailable,
    useDLCXSettingsStore
} from './dlcxSettingsStore';

const mocks = {
    getString: vi.mocked(configRepository.getString),
    getBool: vi.mocked(configRepository.getBool),
    setString: vi.mocked(configRepository.setString),
    setBool: vi.mocked(configRepository.setBool)
};

function storedConfig(values: Record<string, string>) {
    mocks.getString.mockImplementation(
        (key: string, defaultValue: unknown = '') =>
            Promise.resolve(
                values[key] ?? String(defaultValue ?? '')
            ) as Promise<string>
    );
}

function storedBoolConfig(values: Record<string, boolean>) {
    mocks.getBool.mockImplementation(
        (key: string, defaultValue: boolean | undefined) =>
            Promise.resolve(values[key] ?? defaultValue ?? false)
    );
}

async function flushCloudCacheInvalidation(expectedCalls: number) {
    // 缓存失效走动态 import, 需要等模块解析完成后再断言。
    await vi.waitFor(() => {
        expect(
            dlcxUserCardDataMocks.clearCloudObservationCache
        ).toHaveBeenCalledTimes(expectedCalls);
    });
}

describe('dlcxSettingsStore', () => {
    beforeEach(() => {
        mocks.getString.mockReset();
        mocks.getBool.mockReset();
        mocks.setString.mockReset().mockResolvedValue(null);
        mocks.setBool.mockReset().mockResolvedValue(null);
        dlcxUserCardDataMocks.clearCloudObservationCache.mockReset();
        resetDLCXSettingsStoreForTests();
    });

    it('loads license, api base and targets from the legacy config keys', async () => {
        storedConfig({
            [DLCX_CONFIG_KEYS.licenseKey]: ' key-1 ',
            [DLCX_CONFIG_KEYS.apiBase]: 'https://api.example.com/',
            [DLCX_CONFIG_KEYS.cloudLookupTargets]:
                '["usr_abc","USR_DEF","invalid","usr_abc"]'
        });
        storedBoolConfig({});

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
        storedBoolConfig({});
        await useDLCXSettingsStore.getState().ensureLoaded();
        expect(useDLCXSettingsStore.getState().apiBase).toBe(DLCX_API_BASE);
    });

    it('reads the feature toggles from the legacy oversee keys', async () => {
        storedConfig({});
        storedBoolConfig({
            [DLCX_CONFIG_KEYS.enableTrace]: false,
            [DLCX_CONFIG_KEYS.enableWatchPush]: true,
            [DLCX_CONFIG_KEYS.enableBlockAlerts]: false,
            [DLCX_CONFIG_KEYS.ingestEnabled]: true,
            [DLCX_CONFIG_KEYS.discoveryEnabled]: true
        });

        await useDLCXSettingsStore.getState().ensureLoaded();
        const state = useDLCXSettingsStore.getState();

        expect(state.enableTrace).toBe(false);
        expect(state.enableWatchPush).toBe(true);
        expect(state.enableBlockAlerts).toBe(false);
        expect(state.ingestEnabled).toBe(true);
        expect(state.discoveryEnabled).toBe(true);
    });

    it('defaults feature toggles to the legacy defaults when nothing is stored', async () => {
        storedConfig({});
        storedBoolConfig({});

        await useDLCXSettingsStore.getState().ensureLoaded();
        const state = useDLCXSettingsStore.getState();

        // 旧版 dlcx.js: 三个功能开关默认开启, 两个上报开关默认关闭
        expect(state.enableTrace).toBe(true);
        expect(state.enableWatchPush).toBe(true);
        expect(state.enableBlockAlerts).toBe(true);
        expect(state.ingestEnabled).toBe(false);
        expect(state.discoveryEnabled).toBe(false);
        expect(mocks.getBool).toHaveBeenCalledWith(
            DLCX_CONFIG_KEYS.ingestEnabled,
            false
        );
    });

    it('persists feature toggles under the legacy keys', async () => {
        storedConfig({});
        storedBoolConfig({});
        await useDLCXSettingsStore.getState().ensureLoaded();

        await useDLCXSettingsStore.getState().saveEnableTrace(false);
        await useDLCXSettingsStore.getState().saveIngestEnabled(true);
        await useDLCXSettingsStore.getState().saveDiscoveryEnabled(true);

        expect(useDLCXSettingsStore.getState().enableTrace).toBe(false);
        expect(useDLCXSettingsStore.getState().ingestEnabled).toBe(true);
        expect(mocks.setBool).toHaveBeenCalledWith(
            DLCX_CONFIG_KEYS.enableTrace,
            false
        );
        expect(mocks.setBool).toHaveBeenCalledWith(
            DLCX_CONFIG_KEYS.ingestEnabled,
            true
        );
        expect(mocks.setBool).toHaveBeenCalledWith(
            DLCX_CONFIG_KEYS.discoveryEnabled,
            true
        );
    });

    it('invalidates cloud caches when the license key or api base changes', async () => {
        storedConfig({});
        storedBoolConfig({});
        await useDLCXSettingsStore.getState().ensureLoaded();

        await useDLCXSettingsStore.getState().saveLicenseKey(' key-2 ');
        await flushCloudCacheInvalidation(1);
        expect(useDLCXSettingsStore.getState().licenseKey).toBe('key-2');

        await useDLCXSettingsStore.getState().saveApiBase('');
        await flushCloudCacheInvalidation(2);
        expect(useDLCXSettingsStore.getState().apiBase).toBe(DLCX_API_BASE);
    });

    it('calls registered feature-level cache invalidators until they unregister', async () => {
        storedConfig({});
        storedBoolConfig({});
        await useDLCXSettingsStore.getState().ensureLoaded();

        const invalidate = vi.fn();
        const unregister = registerDLCXCloudCacheInvalidator(invalidate);

        await useDLCXSettingsStore.getState().saveLicenseKey('key-3');
        expect(invalidate).toHaveBeenCalledTimes(1);

        await useDLCXSettingsStore.getState().saveApiBase('https://dlcx.test');
        expect(invalidate).toHaveBeenCalledTimes(2);

        unregister();
        await useDLCXSettingsStore.getState().saveLicenseKey('key-4');
        expect(invalidate).toHaveBeenCalledTimes(2);
    });

    it('persists added and removed targets under the legacy key', async () => {
        storedConfig({});
        storedBoolConfig({});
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
