import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    appInstanceActivityDatesGet: vi.fn(),
    appInstanceActivityRowsGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appInstanceActivityDatesGet: mocks.appInstanceActivityDatesGet,
        appInstanceActivityRowsGet: mocks.appInstanceActivityRowsGet
    }
}));

import {
    queryInstanceActivityDates,
    queryInstanceActivityRows
} from './instanceActivityScopedQueries';

const activityRow = {
    id: 1,
    createdAt: '2026-07-01T10:00:00Z',
    type: 'OnPlayerJoined',
    displayName: 'A',
    location: 'wrld_a:1',
    userId: 'usr_a',
    time: 60_000
};

describe('instanceActivityScopedQueries', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        mocks.appInstanceActivityDatesGet.mockReset();
        mocks.appInstanceActivityRowsGet.mockReset();
        mocks.appInstanceActivityDatesGet.mockResolvedValue([]);
        mocks.appInstanceActivityRowsGet.mockResolvedValue([activityRow]);
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('keeps the single-account path unscoped', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await queryInstanceActivityDates(' usr_self ');
        await queryInstanceActivityRows('2026-07-01T00:00:00.000Z', 'end');

        const [datesUserId, datesOwnerUserIds] =
            mocks.appInstanceActivityDatesGet.mock.calls[0];
        expect(datesUserId).toBe('usr_self');
        expect(datesOwnerUserIds ?? null).toBeNull();

        const [startDate, endDate, rowsOwnerUserIds] =
            mocks.appInstanceActivityRowsGet.mock.calls[0];
        expect(startDate).toBe('2026-07-01T00:00:00.000Z');
        expect(endDate).toBe('end');
        expect(rowsOwnerUserIds ?? null).toBeNull();
    });

    it('scopes both commands to the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        await queryInstanceActivityDates('usr_self');
        await queryInstanceActivityRows('start', 'end');

        expect(mocks.appInstanceActivityDatesGet).toHaveBeenCalledWith(
            'usr_self',
            ['usr_other']
        );
        expect(mocks.appInstanceActivityRowsGet).toHaveBeenCalledWith(
            'start',
            'end',
            ['usr_other']
        );
    });

    it('normalizes rows and skips blank dates', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        mocks.appInstanceActivityDatesGet.mockResolvedValue(['2026-07-01', '']);

        await expect(queryInstanceActivityDates('usr_self')).resolves.toEqual([
            '2026-07-01'
        ]);
        await expect(
            queryInstanceActivityRows('start', 'end')
        ).resolves.toEqual([
            {
                id: 1,
                created_at: '2026-07-01T10:00:00Z',
                type: 'OnPlayerJoined',
                display_name: 'A',
                location: 'wrld_a:1',
                user_id: 'usr_a',
                time: 60_000
            }
        ]);
        await expect(queryInstanceActivityDates('   ')).resolves.toEqual([]);
        expect(mocks.appInstanceActivityDatesGet).toHaveBeenCalledTimes(1);
    });
});
