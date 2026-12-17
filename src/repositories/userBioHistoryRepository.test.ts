import { beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appUserBioHistoryCount: vi.fn(),
    appUserBioHistoryList: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

import userBioHistoryRepository from './userBioHistoryRepository';

describe('userBioHistoryRepository', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        commandMocks.appUserBioHistoryCount.mockResolvedValue(0);
        commandMocks.appUserBioHistoryList.mockResolvedValue([]);
    });

    it('counts the recorded changes of the trimmed player id', async () => {
        commandMocks.appUserBioHistoryCount.mockResolvedValueOnce(7);

        await expect(
            userBioHistoryRepository.countUserBioHistory(' usr_other ')
        ).resolves.toBe(7);
        expect(commandMocks.appUserBioHistoryCount).toHaveBeenCalledWith(
            'usr_other'
        );
    });

    it('keeps a zero count and normalizes unusable values', async () => {
        commandMocks.appUserBioHistoryCount.mockResolvedValueOnce(0);
        await expect(
            userBioHistoryRepository.countUserBioHistory('usr_other')
        ).resolves.toBe(0);

        commandMocks.appUserBioHistoryCount.mockResolvedValueOnce(-3);
        await expect(
            userBioHistoryRepository.countUserBioHistory('usr_other')
        ).resolves.toBe(0);

        commandMocks.appUserBioHistoryCount.mockResolvedValueOnce(Number.NaN);
        await expect(
            userBioHistoryRepository.countUserBioHistory('usr_other')
        ).resolves.toBe(0);
    });

    it('lists the rows newest first with the default limit', async () => {
        const rows = [
            {
                id: 2,
                createdAt: '2026-12-15T10:00:00Z',
                value: 'new bio',
                previousValue: 'old bio',
                previousKnown: true
            },
            {
                id: 1,
                createdAt: '2026-12-01T10:00:00Z',
                value: 'old bio',
                previousValue: '',
                previousKnown: false
            }
        ];
        commandMocks.appUserBioHistoryList.mockResolvedValueOnce(rows);

        await expect(
            userBioHistoryRepository.listUserBioHistory(' usr_other ')
        ).resolves.toEqual(rows);
        expect(commandMocks.appUserBioHistoryList).toHaveBeenCalledWith(
            'usr_other',
            50
        );
    });

    it('passes an explicit limit through to the backend', async () => {
        await userBioHistoryRepository.listUserBioHistory('usr_other', 200);

        expect(commandMocks.appUserBioHistoryList).toHaveBeenCalledWith(
            'usr_other',
            200
        );
    });
});
