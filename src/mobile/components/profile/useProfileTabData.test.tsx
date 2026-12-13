// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProfileTabHostUnavailableError } from './profileTabLoaders';
import {
    resetProfileTabCache,
    useProfileTabCounts,
    useProfileTabData
} from './useProfileTabData';

const tabCountsGet = vi.fn();

vi.mock('../../bindings', () => ({
    commands: {
        appUserDialogTabCountsGet: (...args: unknown[]) => tabCountsGet(...args)
    }
}));

beforeEach(() => {
    resetProfileTabCache();
    tabCountsGet.mockReset();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('useProfileTabData', () => {
    it('does not load until the tab becomes active', async () => {
        const load = vi.fn().mockResolvedValue(['row']);
        const { result, rerender } = renderHook(
            ({ active }: { active: boolean }) =>
                useProfileTabData({
                    cacheKey: 'usr_a::groups',
                    active,
                    load
                }),
            { initialProps: { active: false } }
        );

        expect(result.current.state.status).toBe('idle');
        expect(load).not.toHaveBeenCalled();

        rerender({ active: true });
        await waitFor(() => expect(result.current.state.status).toBe('ready'));
        expect(load).toHaveBeenCalledTimes(1);
        expect(result.current.state.data).toEqual(['row']);
    });

    it('reuses the cache when the tab is opened again', async () => {
        const load = vi.fn().mockResolvedValue(['row']);
        const { result, rerender } = renderHook(
            ({ active }: { active: boolean }) =>
                useProfileTabData({
                    cacheKey: 'usr_a::groups',
                    active,
                    load
                }),
            { initialProps: { active: true } }
        );
        await waitFor(() => expect(result.current.state.status).toBe('ready'));

        rerender({ active: false });
        rerender({ active: true });
        await waitFor(() => expect(result.current.state.status).toBe('ready'));
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('does not load while disabled', async () => {
        const load = vi.fn().mockResolvedValue([]);
        const { result } = renderHook(() =>
            useProfileTabData({
                cacheKey: 'usr_a::worlds-visited',
                active: true,
                enabled: false,
                load
            })
        );

        await Promise.resolve();
        expect(load).not.toHaveBeenCalled();
        expect(result.current.state.status).toBe('idle');
    });

    it('keeps a failed tab on its own error state and can retry', async () => {
        const load = vi
            .fn()
            .mockRejectedValueOnce(new Error('command failed'))
            .mockResolvedValue(['row']);
        const { result } = renderHook(() =>
            useProfileTabData({
                cacheKey: 'usr_a::mutual',
                active: true,
                load
            })
        );

        await waitFor(() => expect(result.current.state.status).toBe('error'));
        expect(result.current.state.errorKind).toBe('failed');
        expect(result.current.state.error).toBe('command failed');

        act(() => result.current.reload());
        await waitFor(() => expect(result.current.state.status).toBe('ready'));
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('reports a missing host without an error string', async () => {
        const load = vi
            .fn()
            .mockRejectedValue(new ProfileTabHostUnavailableError());
        const { result } = renderHook(() =>
            useProfileTabData({
                cacheKey: 'usr_a::avatars',
                active: true,
                load
            })
        );

        await waitFor(() => expect(result.current.state.status).toBe('error'));
        expect(result.current.state.errorKind).toBe('host-unavailable');
        expect(result.current.state.error).toBeNull();
    });

    it('switches to the new user when the cache key changes', async () => {
        const load = vi.fn().mockResolvedValue(['row']);
        const { result, rerender } = renderHook(
            ({ cacheKey }: { cacheKey: string }) =>
                useProfileTabData({ cacheKey, active: true, load }),
            { initialProps: { cacheKey: 'usr_a::groups' } }
        );
        await waitFor(() => expect(result.current.state.status).toBe('ready'));

        load.mockResolvedValue(['other']);
        rerender({ cacheKey: 'usr_b::groups' });
        await waitFor(() =>
            expect(result.current.state.data).toEqual(['other'])
        );
        expect(load).toHaveBeenCalledTimes(2);
    });
});

describe('useProfileTabCounts', () => {
    it('loads the counts once per user', async () => {
        tabCountsGet.mockResolvedValue({
            mutualFriends: 2,
            groups: 0,
            worlds: 1,
            favoriteWorlds: 3,
            avatars: null
        });
        const { result } = renderHook(() =>
            useProfileTabCounts({ userId: 'usr_a', actingUserId: null })
        );

        await waitFor(() => expect(result.current.state).toBe('ready'));
        expect(result.current.counts).toEqual({
            mutual: 2,
            groups: 0,
            worlds: 1,
            favoriteWorlds: 3,
            avatars: null
        });
        expect(tabCountsGet).toHaveBeenCalledWith(
            { userId: 'usr_a', includeMutualFriends: true },
            null
        );
    });

    it('falls back to unavailable when the command fails', async () => {
        tabCountsGet.mockRejectedValue(new Error('no host'));
        const { result } = renderHook(() =>
            useProfileTabCounts({ userId: 'usr_b', actingUserId: null })
        );

        await waitFor(() => expect(result.current.state).toBe('unavailable'));
        expect(result.current.counts).toBeNull();
    });
});
