// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appFavoriteDetailsHydrate: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appFavoriteDetailsHydrate: mocks.appFavoriteDetailsHydrate
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: <T,>(
        selector: (state: {
            auth: {
                currentUserId: string;
                currentUserEndpoint: string;
            };
        }) => T
    ): T =>
        selector({
            auth: {
                currentUserId: 'usr_current',
                currentUserEndpoint: 'https://api.vrchat.cloud'
            }
        })
}));

import { useFavoriteRevisionStore } from '@/state/favoriteRevisionStore';

import {
    LOCAL_WORLD_AVAILABILITY_CHUNK_SIZE,
    resetLocalWorldAvailabilityCache,
    useLocalWorldAvailability
} from './useLocalWorldAvailability';

function emptyOutput() {
    return {
        detailsById: {},
        availabilityById: {},
        cachedCount: 0,
        fetchedAt: '2026-12-19T00:00:00.000Z'
    };
}

function worldIds(count: number, prefix = 'wrld') {
    return Array.from({ length: count }, (_, index) => `${prefix}_${index}`);
}

describe('useLocalWorldAvailability', () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        resetLocalWorldAvailabilityCache();
        useFavoriteRevisionStore.setState({
            remoteDetailsRevisionByKind: {
                avatar: 0,
                world: 0
            },
            worldDetailsRevision: 0
        });
        mocks.appFavoriteDetailsHydrate.mockResolvedValue(emptyOutput());
    });

    it('probes local world ids in chunks through the favorite hydrate command', async () => {
        const ids = worldIds(120);

        const { result } = renderHook(() => useLocalWorldAvailability({ ids }));

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });

        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(3);
        const calls = mocks.appFavoriteDetailsHydrate.mock.calls.map(
            ([input]) => input
        );
        expect(calls.map((input) => input.favoriteIds.length)).toEqual([
            LOCAL_WORLD_AVAILABILITY_CHUNK_SIZE,
            LOCAL_WORLD_AVAILABILITY_CHUNK_SIZE,
            20
        ]);
        expect(calls[0]).toEqual({
            kind: 'world',
            favoriteIds: ids.slice(0, LOCAL_WORLD_AVAILABILITY_CHUNK_SIZE),
            requestedIds: ids.slice(0, LOCAL_WORLD_AVAILABILITY_CHUNK_SIZE),
            avatarTags: [],
            groupTags: []
        });
        // 每个 id 既是被探测的收藏 id，也是要回传的 id —— 后端才会逐个探测删除状态。
        expect(
            calls.every((input) => input.favoriteIds === input.requestedIds)
        ).toBe(true);
        expect(calls.flatMap((input) => input.favoriteIds).sort()).toEqual(
            [...ids].sort()
        );
        expect(result.current.resolvedIds.sort()).toEqual([...ids].sort());
    });

    it('requests one chunk at a time to stay inside the rate limit', async () => {
        let resolveFirst: ((value: unknown) => void) | undefined;
        mocks.appFavoriteDetailsHydrate.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveFirst = resolve;
                })
        );

        const { result } = renderHook(() =>
            useLocalWorldAvailability({ ids: worldIds(80) })
        );

        await waitFor(() => {
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);
        });
        expect(result.current.status).toBe('running');

        act(() => resolveFirst?.(emptyOutput()));

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(2);
    });

    it('reports deleted, private and resolved worlds', async () => {
        mocks.appFavoriteDetailsHydrate.mockResolvedValue({
            detailsById: {
                wrld_ok: {
                    id: 'wrld_ok',
                    name: 'Local World',
                    authorName: 'Birch',
                    releaseStatus: 'public'
                }
            },
            availabilityById: {
                wrld_ok: 'public',
                wrld_gone: 'deleted',
                ' wrld_locked ': 'private'
            },
            cachedCount: 1,
            fetchedAt: '2026-12-19T00:00:00.000Z'
        });

        const { result } = renderHook(() =>
            useLocalWorldAvailability({
                ids: ['wrld_ok', 'wrld_gone', 'wrld_locked']
            })
        );

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });

        expect(result.current.availabilityById).toEqual({
            wrld_ok: 'public',
            wrld_gone: 'deleted',
            wrld_locked: 'private'
        });
        expect(result.current.data).toEqual({
            wrld_ok: {
                id: 'wrld_ok',
                name: 'Local World',
                authorName: 'Birch',
                releaseStatus: 'public'
            }
        });
        expect(result.current.resolvedIds).toEqual([
            'wrld_ok',
            'wrld_gone',
            'wrld_locked'
        ]);
    });

    it('reuses cached results instead of probing again', async () => {
        const { result, rerender } = renderHook(
            ({ ids }: { ids: string[] }) => useLocalWorldAvailability({ ids }),
            { initialProps: { ids: ['wrld_a', 'wrld_b'] } }
        );

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);

        // 同样的 id（新的数组引用）不会重新发请求。
        rerender({ ids: ['wrld_a', 'wrld_b'] });
        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);

        // 新增的 id 只请求它自己。
        rerender({ ids: ['wrld_a', 'wrld_b', 'wrld_c'] });
        await waitFor(() => {
            expect(result.current.resolvedIds).toHaveLength(3);
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(2);
        expect(mocks.appFavoriteDetailsHydrate.mock.calls[1]?.[0]).toEqual({
            kind: 'world',
            favoriteIds: ['wrld_c'],
            requestedIds: ['wrld_c'],
            avatarTags: [],
            groupTags: []
        });
    });

    it('does not re-request unresolved ids while a chunk is still in flight', async () => {
        const pending: Array<() => void> = [];
        mocks.appFavoriteDetailsHydrate.mockImplementation(
            () =>
                new Promise((resolve) => {
                    pending.push(() => resolve(emptyOutput()));
                })
        );
        const { result, rerender } = renderHook(
            ({ ids }: { ids: string[] }) => useLocalWorldAvailability({ ids }),
            { initialProps: { ids: ['wrld_a', 'wrld_b'] } }
        );

        await waitFor(() => {
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);
        });

        // 第一块还在途时可见 id 变了：新循环只能请求新增的 id。
        rerender({ ids: ['wrld_a', 'wrld_b', 'wrld_c'] });
        await waitFor(() => {
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(2);
        });
        expect(mocks.appFavoriteDetailsHydrate.mock.calls[1]?.[0]).toEqual({
            kind: 'world',
            favoriteIds: ['wrld_c'],
            requestedIds: ['wrld_c'],
            avatarTags: [],
            groupTags: []
        });

        await act(async () => {
            for (const resolve of pending.splice(0)) {
                resolve();
            }
        });

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(
            mocks.appFavoriteDetailsHydrate.mock.calls.flatMap(
                ([input]) => input.favoriteIds as string[]
            )
        ).toEqual(['wrld_a', 'wrld_b', 'wrld_c']);
        expect(result.current.resolvedIds).toEqual([
            'wrld_a',
            'wrld_b',
            'wrld_c'
        ]);
    });

    it('hands the remaining chunks to the newest loop when a rerender supersedes it', async () => {
        const ids = worldIds(120);
        const pending: Array<() => void> = [];
        let deferNext = true;
        mocks.appFavoriteDetailsHydrate.mockImplementation(() => {
            if (deferNext) {
                deferNext = false;
                return new Promise((resolve) => {
                    pending.push(() => resolve(emptyOutput()));
                });
            }
            return Promise.resolve(emptyOutput());
        });
        const { result, rerender } = renderHook(
            ({ ids }: { ids: string[] }) => useLocalWorldAvailability({ ids }),
            { initialProps: { ids } }
        );

        await waitFor(() => {
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);
        });

        // 第一块卡住时多了一个 id：剩下的分块归新的循环，被取代的循环不能再发。
        rerender({ ids: [...ids, 'wrld_new'] });
        await waitFor(() => {
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(2);
        });

        await act(async () => {
            for (const resolve of pending.splice(0)) {
                resolve();
            }
        });

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(3);
        const requestedIds = mocks.appFavoriteDetailsHydrate.mock.calls.flatMap(
            ([input]) => input.favoriteIds as string[]
        );
        expect(requestedIds.sort()).toEqual([...ids, 'wrld_new'].sort());
    });

    it('keeps cached results across remounts', async () => {
        const first = renderHook(() =>
            useLocalWorldAvailability({ ids: ['wrld_a', 'wrld_b'] })
        );

        await waitFor(() => {
            expect(first.result.current.status).toBe('ready');
        });
        first.unmount();

        const second = renderHook(() =>
            useLocalWorldAvailability({ ids: ['wrld_a', 'wrld_b'] })
        );

        await waitFor(() => {
            expect(second.result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);
        expect(second.result.current.resolvedIds).toEqual(['wrld_a', 'wrld_b']);
    });

    it('marks a failed chunk as resolved without retrying', async () => {
        mocks.appFavoriteDetailsHydrate.mockRejectedValue(
            new Error('rate limited')
        );

        const { result } = renderHook(() =>
            useLocalWorldAvailability({ ids: ['wrld_a', 'wrld_b'] })
        );

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(result.current.resolvedIds).toEqual(['wrld_a', 'wrld_b']);
        expect(result.current.availabilityById).toEqual({});
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);
    });

    it('does not probe while disabled', async () => {
        const { result, rerender } = renderHook(
            ({ enabled }: { enabled: boolean }) =>
                useLocalWorldAvailability({ ids: ['wrld_a'], enabled }),
            { initialProps: { enabled: false } }
        );

        await waitFor(() => {
            expect(result.current.status).toBe('idle');
        });
        expect(mocks.appFavoriteDetailsHydrate).not.toHaveBeenCalled();

        rerender({ enabled: true });

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);
    });

    it('probes again when the scope changes', async () => {
        const { result, rerender } = renderHook(
            ({ cacheKey }: { cacheKey: string }) =>
                useLocalWorldAvailability({ ids: ['wrld_a'], cacheKey }),
            { initialProps: { cacheKey: 'load-1' } }
        );

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);

        rerender({ cacheKey: 'load-2' });

        await waitFor(() => {
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(2);
        });
    });

    it('probes again when world details are invalidated', async () => {
        const { result } = renderHook(() =>
            useLocalWorldAvailability({ ids: ['wrld_a'] })
        );

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(1);

        act(() => {
            useFavoriteRevisionStore.getState().bumpWorldDetails();
        });

        await waitFor(() => {
            expect(mocks.appFavoriteDetailsHydrate).toHaveBeenCalledTimes(2);
        });
    });

    it('passes the favorite world group tags through', async () => {
        const { result } = renderHook(() =>
            useLocalWorldAvailability({
                ids: ['wrld_a'],
                groupTags: ['worlds1']
            })
        );

        await waitFor(() => {
            expect(result.current.status).toBe('ready');
        });
        expect(mocks.appFavoriteDetailsHydrate.mock.calls[0]?.[0]).toEqual({
            kind: 'world',
            favoriteIds: ['wrld_a'],
            requestedIds: ['wrld_a'],
            avatarTags: [],
            groupTags: ['worlds1']
        });
    });
});
