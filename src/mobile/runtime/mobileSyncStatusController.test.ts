import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useMobileSyncStatusStore } from '../state/mobileSyncStatusStore';

const appMobileSyncStatusGet = vi.fn();

vi.mock('../bindings', () => ({
    commands: {
        appMobileSyncStatusGet: (...args: unknown[]) =>
            appMobileSyncStatusGet(...args)
    }
}));

const {
    formatSyncClock,
    pickLaterIso,
    refreshMobileSyncStatus,
    resolveSyncStatusLabelKey
} = await import('./mobileSyncStatusController');

function status(overrides: Record<string, unknown> = {}) {
    return {
        background: false,
        maintenanceSuspended: false,
        realtimeSuspended: false,
        lastBackgroundAt: null,
        lastForegroundAt: null,
        lastCatchUpAt: null,
        ...overrides
    };
}

describe('formatSyncClock', () => {
    it('formats an ISO timestamp as HH:mm', () => {
        const value = '2026-12-13T05:07:00.000Z';
        const date = new Date(value);
        const expected = `${String(date.getHours()).padStart(2, '0')}:${String(
            date.getMinutes()
        ).padStart(2, '0')}`;
        expect(formatSyncClock(value)).toBe(expected);
    });

    it('returns null for empty and unparsable values', () => {
        expect(formatSyncClock(null)).toBeNull();
        expect(formatSyncClock('   ')).toBeNull();
        expect(formatSyncClock('not-a-date')).toBeNull();
    });
});

describe('pickLaterIso', () => {
    it('returns the later of two timestamps', () => {
        expect(
            pickLaterIso('2026-12-13T05:07:00.000Z', '2026-12-13T06:00:00.000Z')
        ).toBe('2026-12-13T06:00:00.000Z');
        expect(
            pickLaterIso('2026-12-13T07:00:00.000Z', '2026-12-13T06:00:00.000Z')
        ).toBe('2026-12-13T07:00:00.000Z');
    });

    it('ignores empty and unparsable values', () => {
        expect(pickLaterIso(null, '2026-12-13T06:00:00.000Z')).toBe(
            '2026-12-13T06:00:00.000Z'
        );
        expect(pickLaterIso('2026-12-13T06:00:00.000Z', undefined)).toBe(
            '2026-12-13T06:00:00.000Z'
        );
        expect(pickLaterIso('not-a-date', '2026-12-13T06:00:00.000Z')).toBe(
            '2026-12-13T06:00:00.000Z'
        );
        expect(pickLaterIso(null, null)).toBeNull();
        expect(pickLaterIso('not-a-date', '   ')).toBeNull();
    });
});

describe('resolveSyncStatusLabelKey', () => {
    it('shows nothing before the first successful read', () => {
        expect(
            resolveSyncStatusLabelKey({
                ready: false,
                background: false,
                lastCatchUpAt: null
            })
        ).toBeNull();
    });

    it('prefers the background pause over the timestamp', () => {
        expect(
            resolveSyncStatusLabelKey({
                ready: true,
                background: true,
                lastCatchUpAt: '2026-12-13T05:07:00.000Z'
            })
        ).toBe('notifications.sync_status.background_paused');
    });

    it('falls back to "never" when there is no catch-up time', () => {
        expect(
            resolveSyncStatusLabelKey({
                ready: true,
                background: false,
                lastCatchUpAt: null
            })
        ).toBe('notifications.sync_status.never');
    });

    it('uses the timestamp label when a catch-up time exists', () => {
        expect(
            resolveSyncStatusLabelKey({
                ready: true,
                background: false,
                lastCatchUpAt: '2026-12-13T05:07:00.000Z'
            })
        ).toBe('notifications.sync_status.last_sync');
    });
});

describe('refreshMobileSyncStatus', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
        appMobileSyncStatusGet.mockReset();
        useMobileSyncStatusStore.getState().reset();
    });

    it('does not call the backend without a Tauri host', async () => {
        await refreshMobileSyncStatus();
        expect(appMobileSyncStatusGet).not.toHaveBeenCalled();
        expect(useMobileSyncStatusStore.getState().ready).toBe(false);
    });

    it('mirrors the backend status', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appMobileSyncStatusGet.mockResolvedValue(
            status({
                background: true,
                lastCatchUpAt: '2026-12-13T05:07:00.000Z'
            })
        );

        await refreshMobileSyncStatus();

        const state = useMobileSyncStatusStore.getState();
        expect(state.ready).toBe(true);
        expect(state.background).toBe(true);
        expect(state.lastCatchUpAt).toBe('2026-12-13T05:07:00.000Z');
    });

    it('keeps the previous mirror when the command fails', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appMobileSyncStatusGet.mockResolvedValue(
            status({ lastCatchUpAt: '2026-12-13T05:07:00.000Z' })
        );
        await refreshMobileSyncStatus();

        appMobileSyncStatusGet.mockRejectedValue(new Error('command missing'));
        await refreshMobileSyncStatus();

        expect(useMobileSyncStatusStore.getState().lastCatchUpAt).toBe(
            '2026-12-13T05:07:00.000Z'
        );
    });
});
