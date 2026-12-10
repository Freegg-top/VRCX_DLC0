// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountPresence } from '@/platform/tauri/bindings';

const presenceMocks = vi.hoisted(() => {
    const listeners = new Set<() => void>();
    let snapshot: Record<string, AccountPresence> = {};
    return {
        startAccountPresenceWatch: vi.fn(() => {
            const stop = vi.fn(() => {});
            return stop;
        }),
        subscribeAccountPresences: vi.fn((listener: () => void) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        }),
        getAccountPresenceSnapshot: vi.fn(() => snapshot),
        setRows(rows: AccountPresence[]) {
            snapshot = Object.fromEntries(
                rows.map((row) => [row.ownerUserId, row])
            );
            for (const listener of listeners) {
                listener();
            }
        },
        reset() {
            snapshot = {};
            listeners.clear();
        }
    };
});

vi.mock('@/services/accountPresenceService', () => presenceMocks);

import { useAccountPresences } from './useAccountPresences';

function presenceRow(
    overrides: Partial<AccountPresence> = {}
): AccountPresence {
    return {
        ownerUserId: 'usr_other',
        state: 'online',
        statusDescription: '',
        location: 'wrld_x:12345',
        worldId: 'wrld_x',
        worldName: null,
        ...overrides
    };
}

describe('useAccountPresences', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        presenceMocks.reset();
    });

    it('starts the shared polling watch on mount and stops it on unmount', () => {
        const { unmount } = renderHook(() => useAccountPresences());

        expect(presenceMocks.startAccountPresenceWatch).toHaveBeenCalledTimes(
            1
        );
        const stop = presenceMocks.startAccountPresenceWatch.mock.results[0]
            ?.value as () => void;

        unmount();

        expect(stop).toHaveBeenCalledTimes(1);
    });

    it('re-renders when the polled snapshot changes', () => {
        const { result } = renderHook(() => useAccountPresences());
        expect(result.current).toEqual({});

        act(() => {
            presenceMocks.setRows([
                presenceRow({ statusDescription: '摸鱼中' })
            ]);
        });

        expect(result.current.usr_other?.statusDescription).toBe('摸鱼中');

        act(() => {
            presenceMocks.setRows([presenceRow({ state: 'offline' })]);
        });

        expect(result.current.usr_other?.state).toBe('offline');
    });
});
