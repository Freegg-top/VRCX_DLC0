import { beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appUserProfileViewRecord: vi.fn(),
    appUserProfileViewGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

import userProfileViewRepository from './userProfileViewRepository';

function createRecord(overrides: Record<string, unknown> = {}) {
    return {
        userId: 'usr_other',
        viewCount: 3,
        firstViewedAt: '2026-12-01T10:00:00Z',
        lastViewedAt: '2026-12-19T10:00:00Z',
        ...overrides
    };
}

describe('userProfileViewRepository', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        commandMocks.appUserProfileViewRecord.mockResolvedValue(null);
        commandMocks.appUserProfileViewGet.mockResolvedValue(null);
    });

    it('records one view for the trimmed player id', async () => {
        const record = createRecord();
        commandMocks.appUserProfileViewRecord.mockResolvedValueOnce(record);

        await expect(
            userProfileViewRepository.recordProfileView(' usr_other ')
        ).resolves.toEqual(record);
        expect(commandMocks.appUserProfileViewRecord).toHaveBeenCalledWith(
            'usr_other'
        );
    });

    it('reads the stored record without counting a view', async () => {
        const record = createRecord({ viewCount: 7 });
        commandMocks.appUserProfileViewGet.mockResolvedValueOnce(record);

        await expect(
            userProfileViewRepository.getProfileView(' usr_other ')
        ).resolves.toEqual(record);
        expect(commandMocks.appUserProfileViewGet).toHaveBeenCalledWith(
            'usr_other'
        );
        expect(commandMocks.appUserProfileViewRecord).not.toHaveBeenCalled();
    });

    it('keeps a missing record as null', async () => {
        await expect(
            userProfileViewRepository.getProfileView('usr_other')
        ).resolves.toBeNull();
        await expect(
            userProfileViewRepository.recordProfileView('usr_other')
        ).resolves.toBeNull();
    });

    it('lets backend failures reach the caller', async () => {
        commandMocks.appUserProfileViewRecord.mockRejectedValueOnce(
            new Error('boom')
        );
        commandMocks.appUserProfileViewGet.mockRejectedValueOnce(
            new Error('boom')
        );

        await expect(
            userProfileViewRepository.recordProfileView('usr_other')
        ).rejects.toThrow('boom');
        await expect(
            userProfileViewRepository.getProfileView('usr_other')
        ).rejects.toThrow('boom');
    });
});
