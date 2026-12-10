import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    get: vi.fn(),
    set: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appAccountRealtimeSettingsGet: mocks.get,
        appAccountRealtimeSettingsSet: mocks.set
    }
}));

import {
    readAccountRealtimeEnabled,
    writeAccountRealtimeEnabled
} from './accountRealtimeService';

it('reads the per-account switch from the Rust command', async () => {
    mocks.get.mockResolvedValue({ ownerUserId: 'usr_other', enabled: true });

    await expect(readAccountRealtimeEnabled('usr_other')).resolves.toBe(true);
    expect(mocks.get).toHaveBeenCalledWith('usr_other');
});

it('defaults to off when the command returns nothing', async () => {
    mocks.get.mockResolvedValue(null);

    await expect(readAccountRealtimeEnabled('usr_other')).resolves.toBe(false);
});

it('writes the per-account switch through the Rust command', async () => {
    mocks.set.mockResolvedValue({ ownerUserId: 'usr_other', enabled: true });

    await expect(writeAccountRealtimeEnabled('usr_other', true)).resolves.toBe(
        true
    );
    expect(mocks.set).toHaveBeenCalledWith('usr_other', true);
});

it('propagates write failures so the caller can roll back', async () => {
    mocks.set.mockRejectedValue(new Error('boom'));

    await expect(
        writeAccountRealtimeEnabled('usr_other', true)
    ).rejects.toThrow('boom');
});
