// DLCX 数据上报协调器单测: 只验证接线 —— 初始化服务 + 把 runtimeStore 的
// location 变化翻译成 notifyIngestLocation (房内名单变化不产生通知)。

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    type Listener = (state: unknown, previous: unknown) => void;
    const listeners = new Set<Listener>();
    let state = { gameState: { currentLocation: '' } };
    return {
        initDLCXIngest: vi.fn(),
        notifyIngestLocation: vi.fn(),
        resetDLCXIngestForTests: vi.fn(),
        getListenerCount: () => listeners.size,
        setLocation: (location: string) => {
            const previous = state;
            state = { gameState: { currentLocation: location } };
            for (const listener of listeners) {
                listener(state, previous);
            }
        },
        runtimeStore: {
            getState: () => state,
            subscribe: (listener: Listener) => {
                listeners.add(listener);
                return () => {
                    listeners.delete(listener);
                };
            }
        }
    };
});

vi.mock('@/services/dlcxIngest', () => ({
    initDLCXIngest: mocks.initDLCXIngest,
    notifyIngestLocation: mocks.notifyIngestLocation,
    resetDLCXIngestForTests: mocks.resetDLCXIngestForTests
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: mocks.runtimeStore
}));

import {
    initDLCXIngestCoordinator,
    resetDLCXIngestCoordinatorForTests
} from './dlcxIngestCoordinator';

describe('dlcxIngestCoordinator', () => {
    beforeEach(() => {
        mocks.initDLCXIngest.mockClear();
        mocks.notifyIngestLocation.mockClear();
        mocks.resetDLCXIngestForTests.mockClear();
    });

    afterEach(() => {
        resetDLCXIngestCoordinatorForTests();
    });

    test('initializes the ingest service once', () => {
        initDLCXIngestCoordinator();
        initDLCXIngestCoordinator();

        expect(mocks.initDLCXIngest).toHaveBeenCalledTimes(1);
        expect(mocks.getListenerCount()).toBe(1);
    });

    test('forwards instance location changes and ignores unrelated updates', () => {
        initDLCXIngestCoordinator();

        mocks.setLocation('wrld_12345678:42~region(us)');
        expect(mocks.notifyIngestLocation).toHaveBeenCalledTimes(1);
        expect(mocks.notifyIngestLocation).toHaveBeenLastCalledWith(
            'wrld_12345678:42~region(us)'
        );

        mocks.setLocation('wrld_12345678:42~region(us)');
        expect(mocks.notifyIngestLocation).toHaveBeenCalledTimes(1);

        mocks.setLocation('wrld_abcdef12:7~private(usr_self)');
        expect(mocks.notifyIngestLocation).toHaveBeenCalledTimes(2);
        expect(mocks.notifyIngestLocation).toHaveBeenLastCalledWith(
            'wrld_abcdef12:7~private(usr_self)'
        );
    });

    test('reset unsubscribes and clears the service state', () => {
        initDLCXIngestCoordinator();
        resetDLCXIngestCoordinatorForTests();

        expect(mocks.resetDLCXIngestForTests).toHaveBeenCalledTimes(1);
        expect(mocks.getListenerCount()).toBe(0);

        mocks.setLocation('wrld_12345678:42');
        expect(mocks.notifyIngestLocation).not.toHaveBeenCalled();
    });
});
