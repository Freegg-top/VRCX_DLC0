// DLCX 云端 API 客户端测试 (移植自旧版 dlcxApi.test.js):
// 请求组装 (base 拼接/query 编码/Bearer 头) + 六态错误映射 + license 状态回写。

import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appWebExecuteExternal: vi.fn()
    }
}));

import { commands } from '@/platform/tauri/bindings';
import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';

import {
    createSearch,
    DLCXApiError,
    getInstanceRoster,
    getLicenseInfo,
    getSearchStatus,
    getUserHistory,
    probeLicense,
    triggerLookup
} from './dlcxApiService';

const mocks = {
    execute: vi.mocked(commands.appWebExecuteExternal)
};

function configureStore({
    licenseKey = 'license-key',
    apiBase = 'https://dlcx.example.com/'
}: {
    licenseKey?: string;
    apiBase?: string;
} = {}) {
    resetDLCXSettingsStoreForTests();
    useDLCXSettingsStore.setState({
        licenseKey,
        apiBase,
        licenseStatus: 'unknown',
        status: 'ready'
    });
}

describe('dlcxApiService requests', () => {
    beforeEach(() => {
        mocks.execute.mockReset().mockResolvedValue({
            status: 200,
            data: '{}',
            raw: {}
        });
        configureStore();
    });

    test('reads license search quota with GET before an explicit backfill', async () => {
        mocks.execute.mockResolvedValueOnce({
            status: 200,
            data: '{"search_remaining":3}',
            raw: {}
        });

        await expect(getLicenseInfo()).resolves.toEqual({
            search_remaining: 3
        });
        expect(mocks.execute).toHaveBeenCalledWith({
            url: 'https://dlcx.example.com/v1/license/info',
            method: 'GET',
            headers: { Authorization: 'Bearer license-key' }
        });
    });

    test('creates a lightweight search with POST and the existing bearer authentication', async () => {
        await createSearch('usr_a/b?');

        expect(mocks.execute).toHaveBeenCalledWith({
            url: 'https://dlcx.example.com/v1/user/usr_a%2Fb%3F/search',
            method: 'POST',
            headers: { Authorization: 'Bearer license-key' }
        });
        expect(useDLCXSettingsStore.getState().licenseStatus).toBe('ok');
    });

    test('reads search status by search id with GET and path encoding', async () => {
        await getSearchStatus('search/a?');

        expect(mocks.execute).toHaveBeenCalledWith({
            url: 'https://dlcx.example.com/v1/search/search%2Fa%3F',
            method: 'GET',
            headers: { Authorization: 'Bearer license-key' }
        });
    });

    test('requests history with the default offset and an explicit load-more offset', async () => {
        mocks.execute.mockResolvedValueOnce({
            status: 200,
            data: '{"history":[]}',
            raw: {}
        });
        await getUserHistory('usr_abc', 50);
        expect(mocks.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://dlcx.example.com/v1/user/usr_abc/history?limit=50&offset=0',
                method: 'GET'
            })
        );

        await getUserHistory('usr_abc', 200, 400);
        expect(mocks.execute).toHaveBeenLastCalledWith(
            expect.objectContaining({
                url: 'https://dlcx.example.com/v1/user/usr_abc/history?limit=200&offset=400',
                method: 'GET'
            })
        );
    });

    test('uses before_at and before_location instead of offset when a cursor is provided', async () => {
        await getUserHistory('usr_abc', 200, {
            at: '2026-01-01T00:00:00+00:00',
            location: 'wrld_a:123~region(eu)'
        });

        expect(mocks.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://dlcx.example.com/v1/user/usr_abc/history?limit=200&before_at=2026-01-01T00%3A00%3A00%2B00%3A00&before_location=wrld_a%3A123%7Eregion%28eu%29',
                method: 'GET'
            })
        );
        const call = mocks.execute.mock.calls[0][0];
        expect(call.url).not.toContain('offset=');
    });

    test('submits the full lookup work order with POST', async () => {
        await triggerLookup('usr_abc');

        expect(mocks.execute).toHaveBeenCalledWith({
            url: 'https://dlcx.example.com/v1/user/usr_abc/lookup',
            method: 'POST',
            headers: { Authorization: 'Bearer license-key' }
        });
    });

    test('queries an instance roster with an encoded location', async () => {
        await getInstanceRoster('wrld_a:12345');

        expect(mocks.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://dlcx.example.com/v1/instance/wrld_a%3A12345?limit=200',
                method: 'GET'
            })
        );
    });

    test('keeps the existing 404 isolation mapping for search', async () => {
        mocks.execute.mockResolvedValueOnce({
            status: 404,
            data: '{}',
            raw: {}
        });
        await expect(createSearch('usr_isolated')).rejects.toMatchObject({
            name: 'DLCXApiError',
            status: 404,
            kind: 'notFound'
        });
        expect(DLCXApiError).toBeDefined();
    });

    test('marks the license invalid on 401 and expired on 403', async () => {
        mocks.execute.mockResolvedValueOnce({
            status: 401,
            data: '{}',
            raw: {}
        });
        await expect(getLicenseInfo()).rejects.toMatchObject({
            kind: 'unauthorized'
        });
        expect(useDLCXSettingsStore.getState().licenseStatus).toBe('invalid');

        mocks.execute.mockResolvedValueOnce({
            status: 403,
            data: '{}',
            raw: {}
        });
        await expect(getLicenseInfo()).rejects.toMatchObject({
            kind: 'forbidden'
        });
        expect(useDLCXSettingsStore.getState().licenseStatus).toBe('expired');
    });

    test('maps command failures to network errors without a status code', async () => {
        mocks.execute.mockRejectedValueOnce(new Error('timeout'));

        await expect(getLicenseInfo()).rejects.toMatchObject({
            status: 0,
            kind: 'network'
        });
    });

    test('rejects with notConfigured when the license key is empty', async () => {
        configureStore({ licenseKey: '' });

        await expect(getLicenseInfo()).rejects.toMatchObject({
            status: 0,
            kind: 'notConfigured'
        });
        expect(mocks.execute).not.toHaveBeenCalled();
    });

    test('rejects with notConfigured when the api base is not a URL', async () => {
        configureStore({ apiBase: 'not a url' });

        await expect(getLicenseInfo()).rejects.toMatchObject({
            status: 0,
            kind: 'notConfigured'
        });
    });

    test('surfaces server error bodies on non-200 responses', async () => {
        mocks.execute.mockResolvedValueOnce({
            status: 500,
            data: '{"code":"boom"}',
            raw: {}
        });

        const error = (await getUserHistory('usr_abc').catch(
            (reason) => reason
        )) as DLCXApiError;
        expect(error.kind).toBe('server');
        expect(error.status).toBe(500);
        expect(error.data).toEqual({ code: 'boom' });
    });

    test('probes the license state without throwing', async () => {
        mocks.execute.mockResolvedValueOnce({
            status: 200,
            data: '{"user_ids":[]}',
            raw: {}
        });

        await expect(probeLicense()).resolves.toBe('ok');
        expect(mocks.execute).toHaveBeenCalledWith({
            url: 'https://dlcx.example.com/v1/instance/wrld_dlcx-probe%3A0?limit=1',
            method: 'GET',
            headers: { Authorization: 'Bearer license-key' }
        });

        mocks.execute.mockRejectedValueOnce(new Error('offline'));
        await expect(probeLicense()).resolves.toBe('offline');
    });
});
