import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getUserHistory: vi.fn(),
    getIsolatedUsers: vi.fn()
}));

vi.mock('@/services/dlcxApiService', () => ({
    getUserHistory: mocks.getUserHistory,
    getIsolatedUsers: mocks.getIsolatedUsers
}));

vi.mock('@/state/dlcxSettingsStore', () => ({
    selectDLCXAvailable: (state: {
        licenseKey: string;
        licenseStatus: string;
    }) =>
        Boolean(String(state.licenseKey || '').trim()) &&
        ['ok', 'unknown', 'checking'].includes(state.licenseStatus)
}));

import {
    buildCloudObservationSummary,
    clearCloudObservationCache,
    getCloudObservationSummary,
    getIsolatedUserIds,
    isDLCXLicenseAvailable,
    isUserIsolated
} from './dlcxUserCardData';

const USER_ID = 'usr_11111111-1111-4111-8111-111111111111';
const OTHER_ID = 'usr_22222222-2222-4222-8222-222222222222';

describe('buildCloudObservationSummary', () => {
    it('prefers the full-table aggregates over history timestamps', () => {
        expect(
            buildCloudObservationSummary({
                user: {
                    first_seen: '2026-01-01T00:00:00Z',
                    last_seen: '2026-03-01T00:00:00Z',
                    observation_count: 12
                },
                history: [{ at: '2026-02-01T00:00:00Z', location: 'wrld_a:1' }]
            })
        ).toEqual({
            firstSeen: '2026-01-01T00:00:00Z',
            lastSeen: '2026-03-01T00:00:00Z',
            count: 12,
            lastLocation: 'wrld_a:1'
        });
    });

    it('falls back to history timestamps and the payload count', () => {
        expect(
            buildCloudObservationSummary({
                history: [
                    { at: '2026-02-01T00:00:00Z', location: 'wrld_a:1' },
                    {
                        at: '2026-01-01T00:00:00Z',
                        location: 'wrld_b:2',
                        world_id: 'wrld_b'
                    }
                ],
                count: 3
            })
        ).toEqual({
            firstSeen: '2026-01-01T00:00:00Z',
            lastSeen: '2026-02-01T00:00:00Z',
            count: 3,
            lastLocation: 'wrld_a:1'
        });
    });

    it('returns null when nothing usable is present', () => {
        expect(buildCloudObservationSummary(null)).toBeNull();
        expect(buildCloudObservationSummary({})).toBeNull();
        expect(
            buildCloudObservationSummary({ history: [{ at: 'nope' }] })
        ).toBeNull();
    });
});

describe('getCloudObservationSummary', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearCloudObservationCache();
        mocks.getIsolatedUsers.mockResolvedValue({ user_ids: [] });
        mocks.getUserHistory.mockResolvedValue({
            user: {
                first_seen: '2026-01-01T00:00:00Z',
                last_seen: '2026-03-01T00:00:00Z',
                observation_count: 5
            },
            history: []
        });
    });

    it('requests a single history entry and caches it for the TTL', async () => {
        const first = await getCloudObservationSummary(USER_ID);
        const second = await getCloudObservationSummary(USER_ID);

        expect(first).toEqual({
            firstSeen: '2026-01-01T00:00:00Z',
            lastSeen: '2026-03-01T00:00:00Z',
            count: 5
        });
        expect(second).toEqual(first);
        expect(mocks.getUserHistory).toHaveBeenCalledTimes(1);
        expect(mocks.getUserHistory).toHaveBeenCalledWith(USER_ID, 1);
    });

    it('dedupes concurrent requests for the same user', async () => {
        await Promise.all([
            getCloudObservationSummary(USER_ID),
            getCloudObservationSummary(USER_ID)
        ]);

        expect(mocks.getUserHistory).toHaveBeenCalledTimes(1);
    });

    it('stays fail-closed when the isolation list is unavailable', async () => {
        mocks.getIsolatedUsers.mockRejectedValue(new Error('offline'));

        expect(await getCloudObservationSummary(USER_ID)).toBeNull();
        expect(mocks.getUserHistory).not.toHaveBeenCalled();
    });

    it('hides isolated players and drops their cached summary', async () => {
        expect(await getCloudObservationSummary(USER_ID)).not.toBeNull();
        mocks.getIsolatedUsers.mockResolvedValue({
            user_ids: [USER_ID.toUpperCase()]
        });
        clearCloudObservationCache();

        expect(await getCloudObservationSummary(USER_ID)).toBeNull();
        // 隔离玩家不再请求历史 (仅保留隔离前的那一次调用)。
        expect(mocks.getUserHistory).toHaveBeenCalledTimes(1);
    });

    it('stays silent on request failures and retries next time', async () => {
        mocks.getUserHistory.mockRejectedValueOnce(new Error('boom'));

        expect(await getCloudObservationSummary(USER_ID)).toBeNull();
        expect(await getCloudObservationSummary(USER_ID)).not.toBeNull();
        expect(mocks.getUserHistory).toHaveBeenCalledTimes(2);
    });

    it('returns null for an empty user id', async () => {
        expect(await getCloudObservationSummary('')).toBeNull();
        expect(mocks.getIsolatedUsers).not.toHaveBeenCalled();
    });
});

describe('isolation helpers', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearCloudObservationCache();
    });

    it('normalizes ids and caches the list for five minutes', async () => {
        mocks.getIsolatedUsers.mockResolvedValue({
            user_ids: [' USR_ABC ', 'usr_def', '']
        });

        const ids = await getIsolatedUserIds();
        expect([...(ids ?? [])]).toEqual(['usr_abc', 'usr_def']);
        expect(isUserIsolated('USR_ABC', ids)).toBe(true);
        expect(isUserIsolated(OTHER_ID, ids)).toBe(false);
        expect(isUserIsolated(OTHER_ID, null)).toBe(false);

        await getIsolatedUserIds();
        expect(mocks.getIsolatedUsers).toHaveBeenCalledTimes(1);
    });

    it('gates on the license key and status', () => {
        expect(
            isDLCXLicenseAvailable({ licenseKey: 'k', licenseStatus: 'ok' })
        ).toBe(true);
        expect(
            isDLCXLicenseAvailable({ licenseKey: '', licenseStatus: 'ok' })
        ).toBe(false);
        expect(
            isDLCXLicenseAvailable({
                licenseKey: 'k',
                licenseStatus: 'invalid'
            })
        ).toBe(false);
    });
});
