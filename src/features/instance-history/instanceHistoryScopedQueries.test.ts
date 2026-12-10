import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    appInstanceHistoryQuery: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appInstanceHistoryQuery: mocks.appInstanceHistoryQuery
    }
}));

import { queryInstanceHistoryRows } from './instanceHistoryScopedQueries';

describe('queryInstanceHistoryRows', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        mocks.appInstanceHistoryQuery.mockReset();
        mocks.appInstanceHistoryQuery.mockResolvedValue([]);
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('keeps the single-account path unscoped and normalizes the input', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await queryInstanceHistoryRows({
            userId: ' usr_self ',
            dateFrom: ' 2026-01-01T00:00:00.000Z ',
            dateTo: '  '
        });

        expect(mocks.appInstanceHistoryQuery).toHaveBeenCalledTimes(1);
        const [input, ownerUserIds] =
            mocks.appInstanceHistoryQuery.mock.calls[0];
        expect(input).toEqual({
            userId: 'usr_self',
            dateFrom: '2026-01-01T00:00:00.000Z',
            dateTo: '',
            limit: 0
        });
        // 单账号 / 总开关关：不传范围（缺省或显式 null 都等于 Rust None）。
        expect(ownerUserIds ?? null).toBeNull();
    });

    it('scopes the command to the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        await queryInstanceHistoryRows({ userId: 'usr_self' });

        expect(mocks.appInstanceHistoryQuery).toHaveBeenCalledWith(
            {
                userId: 'usr_self',
                dateFrom: '',
                dateTo: '',
                limit: 0
            },
            ['usr_other']
        );
    });

    it('never calls the command without a user id', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await expect(
            queryInstanceHistoryRows({ userId: '   ' })
        ).resolves.toEqual([]);
        expect(mocks.appInstanceHistoryQuery).not.toHaveBeenCalled();
    });
});
