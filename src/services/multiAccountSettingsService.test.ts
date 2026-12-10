import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appAccountMultiAccountSettingsGet: vi.fn(),
    appAccountMultiAccountSettingsSet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appAccountMultiAccountSettingsGet:
            mocks.appAccountMultiAccountSettingsGet,
        appAccountMultiAccountSettingsSet:
            mocks.appAccountMultiAccountSettingsSet
    }
}));

import { useMultiAccountStore } from '@/state/multiAccountStore';

import {
    ensureMultiAccountSettingsLoaded,
    readMultiAccountEnabled,
    resetMultiAccountSettingsLoadCache,
    writeMultiAccountEnabled
} from './multiAccountSettingsService';

describe('multiAccountSettingsService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetMultiAccountSettingsLoadCache();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        mocks.appAccountMultiAccountSettingsGet.mockResolvedValue({
            enabled: true
        });
        mocks.appAccountMultiAccountSettingsSet.mockImplementation(
            (enabled: boolean) => Promise.resolve({ enabled })
        );
    });

    it('reads the master switch from the command', async () => {
        mocks.appAccountMultiAccountSettingsGet.mockResolvedValue({
            enabled: false
        });

        await expect(readMultiAccountEnabled()).resolves.toBe(false);
        expect(mocks.appAccountMultiAccountSettingsGet).toHaveBeenCalledOnce();
    });

    it('writes the master switch through the command and returns the stored value', async () => {
        mocks.appAccountMultiAccountSettingsSet.mockResolvedValue({
            enabled: true
        });

        // 落库值由后端决定：请求关、后端仍返回开时以返回值为准。
        await expect(writeMultiAccountEnabled(false)).resolves.toBe(true);
        expect(mocks.appAccountMultiAccountSettingsSet).toHaveBeenCalledWith(
            false
        );
    });

    it('propagates write failures so the settings card can roll back', async () => {
        const error = new Error('write failed');
        mocks.appAccountMultiAccountSettingsSet.mockRejectedValue(error);

        await expect(writeMultiAccountEnabled(true)).rejects.toBe(error);
    });

    it('hydrates the store once and reuses the in-flight read', async () => {
        mocks.appAccountMultiAccountSettingsGet.mockResolvedValue({
            enabled: false
        });

        await Promise.all([
            ensureMultiAccountSettingsLoaded(),
            ensureMultiAccountSettingsLoaded()
        ]);

        expect(mocks.appAccountMultiAccountSettingsGet).toHaveBeenCalledOnce();
        expect(useMultiAccountStore.getState().enabled).toBe(false);
        expect(useMultiAccountStore.getState().hydrated).toBe(true);
    });

    it('falls back to the default when the read fails and still marks hydrated', async () => {
        mocks.appAccountMultiAccountSettingsGet.mockRejectedValue(
            new Error('boom')
        );

        await ensureMultiAccountSettingsLoaded();

        expect(useMultiAccountStore.getState().enabled).toBe(true);
        expect(useMultiAccountStore.getState().hydrated).toBe(true);
    });
});
