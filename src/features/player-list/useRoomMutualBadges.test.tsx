// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appRoomMutualCountsGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appRoomMutualCountsGet: mocks.appRoomMutualCountsGet
    }
}));

import { usePreferencesStore } from '@/state/preferencesStore';

import type { PlayerListRow } from './playerListTypes';
import { useRoomMutualBadges } from './useRoomMutualBadges';

const LOCATION = 'wrld_room:1';

function row(
    userId: string,
    { isFriend = false, isCurrentUser = false } = {}
): PlayerListRow {
    return {
        userId,
        displayName: userId,
        isFriend,
        isCurrentUser
    } as PlayerListRow;
}

const ROWS = [
    row('usr_self', { isCurrentUser: true }),
    row('usr_f1', { isFriend: true }),
    row('usr_s1'),
    row('usr_s2')
];

beforeEach(() => {
    usePreferencesStore.getState().hydratePreferences({});
    mocks.appRoomMutualCountsGet.mockReset();
});

afterEach(() => {
    cleanup();
});

describe('useRoomMutualBadges', () => {
    it('queries only the non-friend strangers in the room', async () => {
        mocks.appRoomMutualCountsGet.mockResolvedValue([
            { userId: 'usr_s1', friends: 3, groups: 2, optedOut: false },
            { userId: 'usr_s2', friends: 0, groups: 0, optedOut: false }
        ]);

        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, ROWS)
        );

        await waitFor(() => expect(result.current).not.toBeNull());
        await waitFor(() =>
            expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(1)
        );
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledWith({
            userIds: ['usr_s1', 'usr_s2']
        });
        expect(result.current?.get('usr_s1')).toEqual({
            friends: 3,
            groups: 2,
            optedOut: false
        });
    });

    it('skips transient failures so they are retried on the next round', async () => {
        mocks.appRoomMutualCountsGet.mockResolvedValue([
            { userId: 'usr_s1', friends: null, groups: null, optedOut: false },
            { userId: 'usr_s2', friends: 1, groups: 0, optedOut: false }
        ]);

        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, ROWS)
        );

        await waitFor(() => expect(result.current).not.toBeNull());
        // 瞬态失败（null）不写 map：usr_s1 无角标
        expect(result.current?.has('usr_s1')).toBe(false);
        expect(result.current?.get('usr_s2')?.friends).toBe(1);
    });

    it('retries null counts once after the backoff delay', async () => {
        vi.useFakeTimers();
        try {
            mocks.appRoomMutualCountsGet
                .mockResolvedValueOnce([
                    {
                        userId: 'usr_s1',
                        friends: null,
                        groups: null,
                        optedOut: false
                    },
                    { userId: 'usr_s2', friends: 1, groups: 0, optedOut: false }
                ])
                .mockResolvedValue([
                    {
                        userId: 'usr_s1',
                        friends: 4,
                        groups: 2,
                        optedOut: false
                    },
                    { userId: 'usr_s2', friends: 1, groups: 0, optedOut: false }
                ]);

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );

            await act(async () => {
                await vi.advanceTimersByTimeAsync(0);
            });
            expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(1);
            expect(result.current?.has('usr_s1')).toBe(false);

            // 60s 退避后补拉一次。
            await act(async () => {
                await vi.advanceTimersByTimeAsync(60_000);
            });
            expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(2);
            expect(result.current?.get('usr_s1')?.friends).toBe(4);

            // 只重试一次：再过一个退避周期也不再发请求。
            await act(async () => {
                await vi.advanceTimersByTimeAsync(120_000);
            });
            expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps the last known badge when a later round fails transiently', async () => {
        mocks.appRoomMutualCountsGet
            .mockResolvedValueOnce([
                { userId: 'usr_s1', friends: 3, groups: 2, optedOut: false },
                { userId: 'usr_s2', friends: 0, groups: 0, optedOut: false }
            ])
            .mockResolvedValue([
                {
                    userId: 'usr_s1',
                    friends: null,
                    groups: null,
                    optedOut: false
                },
                { userId: 'usr_s2', friends: 0, groups: 0, optedOut: false }
            ]);

        const { result, rerender } = renderHook(
            ({ rows }: { rows: PlayerListRow[] }) =>
                useRoomMutualBadges(LOCATION, rows),
            { initialProps: { rows: ROWS } }
        );

        await waitFor(() =>
            expect(result.current?.get('usr_s1')?.friends).toBe(3)
        );

        // 房间成员变化触发下一轮：usr_s1 瞬态失败，角标与权重不能回落。
        rerender({ rows: [...ROWS, row('usr_s3')] });

        await waitFor(() =>
            expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(2)
        );
        expect(result.current?.get('usr_s1')).toEqual({
            friends: 3,
            groups: 2,
            optedOut: false
        });
    });

    it('returns null and never queries while the setting is off', async () => {
        usePreferencesStore
            .getState()
            .setPreferenceValue('showMutualFriendsBadge', false);

        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, ROWS)
        );

        // 等待任何潜在副作用
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(result.current).toBeNull();
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalled();
    });

    it('does not query when the room has no stranger players', async () => {
        const rows = [row('usr_self', { isCurrentUser: true })];

        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, rows)
        );

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(result.current).toBeNull();
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalled();
    });
});
