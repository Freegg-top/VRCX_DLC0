// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import vrchatInstanceRepository from '@/repositories/vrchatInstanceRepository';

import {
    INSTANCE_POPULATION_REFRESH_MS,
    createInstancePopulationStore,
    resetInstancePopulationStore,
    useInstancePopulation,
    type InstancePopulation,
    type InstancePopulationFetcher
} from './instancePopulationStore';

vi.mock('@/repositories/vrchatInstanceRepository', () => ({
    default: { getInstance: vi.fn() }
}));

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const WORLD_ID = 'wrld_a';
const INSTANCE_ID = '12345~friends(usr_a)';

beforeEach(() => {
    resetInstancePopulationStore();
    vi.mocked(vrchatInstanceRepository.getInstance).mockReset();
});

afterEach(() => {
    cleanup();
    resetInstancePopulationStore();
});

describe('createInstancePopulationStore', () => {
    it('shares one in-flight request between rows in the same room', async () => {
        const pending = deferred<InstancePopulation>();
        const fetchPopulation = vi.fn<InstancePopulationFetcher>(
            () => pending.promise
        );
        const store = createInstancePopulationStore({ fetchPopulation });

        store.ensurePopulation(WORLD_ID, INSTANCE_ID);
        store.ensurePopulation(WORLD_ID, INSTANCE_ID);
        store.ensurePopulation(' ' + WORLD_ID + ' ', INSTANCE_ID);

        expect(fetchPopulation).toHaveBeenCalledTimes(1);
        expect(fetchPopulation).toHaveBeenCalledWith(WORLD_ID, INSTANCE_ID);
        expect(store.getPopulation(WORLD_ID, INSTANCE_ID)).toBeNull();

        await act(async () => {
            pending.resolve({ nUsers: 3, capacity: 12, full: false });
            await pending.promise;
        });

        expect(store.getPopulation(WORLD_ID, INSTANCE_ID)).toEqual({
            nUsers: 3,
            capacity: 12,
            full: false
        });
    });

    it('keeps separate requests per room', async () => {
        const fetchPopulation = vi.fn<InstancePopulationFetcher>(async () => ({
            nUsers: 1,
            capacity: 0,
            full: false
        }));
        const store = createInstancePopulationStore({ fetchPopulation });

        store.ensurePopulation(WORLD_ID, 'one');
        store.ensurePopulation(WORLD_ID, 'two');
        await Promise.resolve();

        expect(fetchPopulation).toHaveBeenCalledTimes(2);
        expect(store.getPopulation(WORLD_ID, 'two')).toEqual({
            nUsers: 1,
            capacity: 0,
            full: false
        });
    });

    it('serves a re-mounted row from the cache and refetches only after the TTL', async () => {
        let clock = 1_000;
        const fetchPopulation = vi.fn<InstancePopulationFetcher>(async () => ({
            nUsers: 2,
            capacity: 8,
            full: false
        }));
        const store = createInstancePopulationStore({
            fetchPopulation,
            now: () => clock,
            ttlMs: 60_000
        });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        store.ensurePopulation(WORLD_ID, INSTANCE_ID);
        await Promise.resolve();
        expect(store.getPopulation(WORLD_ID, INSTANCE_ID)).toEqual({
            nUsers: 2,
            capacity: 8,
            full: false
        });

        // 滚动出屏再回来：TTL 内不重复请求。
        clock = 1_000 + 59_000;
        store.ensurePopulation(WORLD_ID, INSTANCE_ID);
        expect(fetchPopulation).toHaveBeenCalledTimes(1);

        clock = 1_000 + 60_000;
        store.ensurePopulation(WORLD_ID, INSTANCE_ID);
        expect(fetchPopulation).toHaveBeenCalledTimes(2);

        unsubscribe();
        expect(listener).toHaveBeenCalled();
    });

    it('caches a failed request so scrolling does not hammer the API', async () => {
        let clock = 0;
        const fetchPopulation = vi.fn<InstancePopulationFetcher>(async () => {
            throw new Error('offline');
        });
        const store = createInstancePopulationStore({
            fetchPopulation,
            now: () => clock,
            ttlMs: 60_000
        });
        const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});

        store.ensurePopulation(WORLD_ID, INSTANCE_ID);
        await Promise.resolve();
        await Promise.resolve();

        expect(store.getPopulation(WORLD_ID, INSTANCE_ID)).toBeNull();

        clock = 30_000;
        store.ensurePopulation(WORLD_ID, INSTANCE_ID);
        expect(fetchPopulation).toHaveBeenCalledTimes(1);

        clock = 61_000;
        store.ensurePopulation(WORLD_ID, INSTANCE_ID);
        expect(fetchPopulation).toHaveBeenCalledTimes(2);

        debug.mockRestore();
    });
});

describe('useInstancePopulation', () => {
    it('renders the head-count once the shared request settles', async () => {
        vi.mocked(vrchatInstanceRepository.getInstance).mockResolvedValue({
            json: { n_users: 3, capacity: 12, hasCapacityForYou: true }
        } as Awaited<ReturnType<typeof vrchatInstanceRepository.getInstance>>);

        const first = renderHook(() =>
            useInstancePopulation(WORLD_ID, INSTANCE_ID, true)
        );
        const second = renderHook(() =>
            useInstancePopulation(WORLD_ID, INSTANCE_ID, true)
        );

        await waitFor(() => {
            expect(first.result.current).toEqual({
                nUsers: 3,
                capacity: 12,
                full: false
            });
        });
        expect(second.result.current).toBe(first.result.current);
        // 同一房间的两行只打一次接口。
        expect(vrchatInstanceRepository.getInstance).toHaveBeenCalledTimes(1);
        expect(vrchatInstanceRepository.getInstance).toHaveBeenCalledWith({
            worldId: WORLD_ID,
            instanceId: INSTANCE_ID
        });
    });

    it('does not refetch when a row re-mounts inside the TTL', async () => {
        vi.mocked(vrchatInstanceRepository.getInstance).mockResolvedValue({
            json: { userCount: 5 }
        } as Awaited<ReturnType<typeof vrchatInstanceRepository.getInstance>>);

        const mounted = renderHook(() =>
            useInstancePopulation(WORLD_ID, INSTANCE_ID, true)
        );
        await waitFor(() => {
            expect(mounted.result.current?.nUsers).toBe(5);
        });
        mounted.unmount();

        const remounted = renderHook(() =>
            useInstancePopulation(WORLD_ID, INSTANCE_ID, true)
        );

        expect(remounted.result.current).toEqual({
            nUsers: 5,
            capacity: 0,
            full: false
        });
        expect(vrchatInstanceRepository.getInstance).toHaveBeenCalledTimes(1);
    });

    it('refreshes the head-count on an interval while the row stays mounted, then stops', async () => {
        vi.useFakeTimers();
        try {
            vi.mocked(vrchatInstanceRepository.getInstance).mockResolvedValue({
                json: { userCount: 3 }
            } as Awaited<
                ReturnType<typeof vrchatInstanceRepository.getInstance>
            >);

            const mounted = renderHook(() =>
                useInstancePopulation(WORLD_ID, INSTANCE_ID, true)
            );
            await vi.advanceTimersByTimeAsync(0);
            expect(mounted.result.current?.nUsers).toBe(3);
            expect(vrchatInstanceRepository.getInstance).toHaveBeenCalledTimes(
                1
            );

            // 行一直挂在屏幕上：每过一个刷新间隔重取一次，并更新显示值。
            vi.mocked(vrchatInstanceRepository.getInstance).mockResolvedValue({
                json: { userCount: 7 }
            } as Awaited<
                ReturnType<typeof vrchatInstanceRepository.getInstance>
            >);
            await vi.advanceTimersByTimeAsync(INSTANCE_POPULATION_REFRESH_MS);
            expect(vrchatInstanceRepository.getInstance).toHaveBeenCalledTimes(
                2
            );
            expect(mounted.result.current?.nUsers).toBe(7);

            // 同一房间的两行共用一次请求，不会因为多一行而翻倍。
            const neighbour = renderHook(() =>
                useInstancePopulation(WORLD_ID, INSTANCE_ID, true)
            );
            await vi.advanceTimersByTimeAsync(INSTANCE_POPULATION_REFRESH_MS);
            expect(vrchatInstanceRepository.getInstance).toHaveBeenCalledTimes(
                3
            );
            neighbour.unmount();

            // 行卸载（滚出屏幕）后不再刷新。
            mounted.unmount();
            await vi.advanceTimersByTimeAsync(
                INSTANCE_POPULATION_REFRESH_MS * 2
            );
            expect(vrchatInstanceRepository.getInstance).toHaveBeenCalledTimes(
                3
            );
        } finally {
            vi.useRealTimers();
        }
    });

    it('renders nothing for a disabled row or a missing instance id', async () => {
        vi.mocked(vrchatInstanceRepository.getInstance).mockResolvedValue({
            json: { n_users: 3 }
        } as Awaited<ReturnType<typeof vrchatInstanceRepository.getInstance>>);

        const disabled = renderHook(() =>
            useInstancePopulation(WORLD_ID, INSTANCE_ID, false)
        );
        const missing = renderHook(() =>
            useInstancePopulation(WORLD_ID, '', true)
        );

        await Promise.resolve();

        expect(disabled.result.current).toBeNull();
        expect(missing.result.current).toBeNull();
        expect(vrchatInstanceRepository.getInstance).not.toHaveBeenCalled();
    });
});
