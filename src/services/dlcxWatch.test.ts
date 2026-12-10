// DLCX 云端观测传输层单测: 状态机 / 指数退避 / 握手超时 / 页面隐藏断流 /
// 半行缓冲上限 / 第一道过滤与去重。后端命令与事件全部 mock。

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    handlers: new Map<string, (payload: unknown) => void>(),
    startCommand: vi.fn(),
    stopCommand: vi.fn(),
    subscribe: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        get appDlcxWatchStart() {
            return mocks.startCommand;
        },
        get appDlcxWatchStop() {
            return mocks.stopCommand;
        }
    }
}));

vi.mock('@/platform/tauri/events', () => ({
    tauriEvents: {
        subscribe: (name: string, handler: (payload: unknown) => void) => {
            mocks.subscribe(name, handler);
            mocks.handlers.set(name, handler);
            return Promise.resolve(() => {
                mocks.handlers.delete(name);
            });
        }
    }
}));

import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';
import {
    resetDlcxWatchStoreForTests,
    useDlcxWatchStore
} from '@/state/dlcxWatchStore';

import {
    isDesiredRunning,
    onBeacon,
    resetDlcxWatchForTests,
    restart,
    setBeaconFilter,
    start,
    stop
} from './dlcxWatch';

const visibility = {
    hidden: false,
    listeners: new Set<() => void>()
};

function installDocument(): void {
    Object.defineProperty(globalThis, 'document', {
        configurable: true,
        writable: true,
        value: {
            get hidden() {
                return visibility.hidden;
            },
            addEventListener(type: string, listener: () => void) {
                if (type === 'visibilitychange') {
                    visibility.listeners.add(listener);
                }
            },
            removeEventListener(type: string, listener: () => void) {
                if (type === 'visibilitychange') {
                    visibility.listeners.delete(listener);
                }
            }
        }
    });
}

function setPageHidden(hidden: boolean): void {
    visibility.hidden = hidden;
    for (const listener of visibility.listeners) {
        listener();
    }
}

function emitState(payload: unknown): void {
    mocks.handlers.get('dlcx-watch-state')?.(payload);
}

function emitChunk(chunk: string): void {
    mocks.handlers.get('dlcx-watch-chunk')?.({ chunk });
}

function state() {
    return useDlcxWatchStore.getState().connectionState;
}

function lastError() {
    return useDlcxWatchStore.getState().lastError;
}

async function flush(): Promise<void> {
    await vi.advanceTimersByTimeAsync(0);
}

function configure(licenseKey = 'license-key', apiBase = 'https://dlcx.test') {
    useDLCXSettingsStore.setState({
        licenseKey,
        apiBase,
        status: 'ready'
    });
}

beforeEach(() => {
    vi.useFakeTimers();
    mocks.handlers.clear();
    mocks.startCommand.mockReset().mockResolvedValue(undefined);
    mocks.stopCommand.mockReset().mockResolvedValue(undefined);
    mocks.subscribe.mockReset();
    visibility.hidden = false;
    visibility.listeners.clear();
    installDocument();
    resetDLCXSettingsStoreForTests();
    resetDlcxWatchStoreForTests();
    resetDlcxWatchForTests();
    configure();
});

afterEach(() => {
    resetDlcxWatchForTests();
    setBeaconFilter(null);
    onBeacon(null);
    vi.useRealTimers();
});

describe('dlcxWatch lifecycle', () => {
    test('records notConfigured and never connects without a license key', async () => {
        configure('');

        start();
        await flush();

        expect(state()).toBe('notConfigured');
        expect(mocks.startCommand).not.toHaveBeenCalled();
        expect(isDesiredRunning()).toBe(false);
    });

    test('stops the previous stream before starting a new one', async () => {
        start();
        await flush();

        expect(mocks.stopCommand).toHaveBeenCalledTimes(1);
        expect(mocks.startCommand).toHaveBeenCalledWith(
            'https://dlcx.test',
            'license-key'
        );
        expect(mocks.stopCommand.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.startCommand.mock.invocationCallOrder[0]
        );
        expect(state()).toBe('connecting');
        expect(isDesiredRunning()).toBe(true);
    });

    test('start is idempotent while the stream is desired', async () => {
        start();
        await flush();
        start();
        await flush();

        expect(mocks.startCommand).toHaveBeenCalledTimes(1);
    });

    test('reports live and resets the backoff on the live state', async () => {
        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });

        expect(state()).toBe('live');
        expect(lastError()).toBeNull();
    });

    test('stop disconnects and keeps the idle state', async () => {
        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });

        stop();
        await flush();

        expect(state()).toBe('off');
        expect(mocks.stopCommand).toHaveBeenCalledTimes(2);

        // 停止后不再响应事件, 也不会重连
        emitState({ state: 'closed', message: null, httpStatus: null });
        await vi.advanceTimersByTimeAsync(120_000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(1);
    });

    test('restart reconnects with the current configuration', async () => {
        start();
        await flush();
        configure('next-key', 'https://next.test');

        restart();
        await flush();

        expect(mocks.startCommand).toHaveBeenCalledTimes(2);
        expect(mocks.startCommand).toHaveBeenLastCalledWith(
            'https://next.test',
            'next-key'
        );
    });

    test('stops permanently when the start command rejects', async () => {
        mocks.startCommand.mockRejectedValueOnce(new Error('boom'));

        start();
        await flush();

        expect(state()).toBe('error');
        expect(lastError()).toBe('boom');
        expect(isDesiredRunning()).toBe(false);

        // 配置错误不进退避重连
        await vi.advanceTimersByTimeAsync(120_000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(1);

        // 永久错误后忽略后端事件
        emitState({ state: 'closed', message: null, httpStatus: null });
        await vi.advanceTimersByTimeAsync(120_000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(1);
        expect(state()).toBe('error');
    });

    test('stops permanently when the start command is unavailable', async () => {
        const original = mocks.startCommand;
        (mocks as { startCommand: unknown }).startCommand = undefined;
        try {
            start();
            await flush();

            expect(state()).toBe('error');
            expect(lastError()).toBe('DLCX watch commands are unavailable');
            expect(isDesiredRunning()).toBe(false);
        } finally {
            (mocks as { startCommand: unknown }).startCommand = original;
        }

        await vi.advanceTimersByTimeAsync(120_000);
        await flush();
        expect(mocks.startCommand).not.toHaveBeenCalled();
    });

    test('stops permanently when a reconnect attempt rejects', async () => {
        start();
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(1);

        mocks.startCommand.mockRejectedValueOnce(new Error('bad base url'));
        emitState({ state: 'error', message: null, httpStatus: null });
        await flush();
        await vi.advanceTimersByTimeAsync(1000);
        await flush();

        expect(mocks.startCommand).toHaveBeenCalledTimes(2);
        expect(state()).toBe('error');
        expect(lastError()).toBe('bad base url');

        await vi.advanceTimersByTimeAsync(120_000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(2);
    });

    test('a later start() recovers from a permanent start failure', async () => {
        mocks.startCommand.mockRejectedValueOnce(new Error('boom'));
        start();
        await flush();
        expect(state()).toBe('error');

        start();
        await flush();

        expect(mocks.startCommand).toHaveBeenCalledTimes(2);
        expect(state()).toBe('connecting');
        expect(isDesiredRunning()).toBe(true);
    });
});

describe('dlcxWatch backoff', () => {
    test('retries with an exponential backoff capped at 60s', async () => {
        start();
        await flush();

        // 握手超时 (15s) 无 live → error, 1s 后重连
        await vi.advanceTimersByTimeAsync(15_000);
        await flush();
        expect(state()).toBe('error');
        expect(lastError()).toBe('DLCX watch handshake timed out');
        expect(mocks.startCommand).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(999);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(2);
    });

    test('doubles the backoff on every failure and caps it at 60s', async () => {
        start();
        await flush();

        const delays: number[] = [];
        for (let attempt = 0; attempt < 8; attempt += 1) {
            const before = mocks.startCommand.mock.calls.length;
            emitState({ state: 'error', message: null, httpStatus: null });
            await flush();
            let elapsed = 0;
            while (
                mocks.startCommand.mock.calls.length === before &&
                elapsed < 120_000
            ) {
                await vi.advanceTimersByTimeAsync(100);
                elapsed += 100;
            }
            delays.push(elapsed);
            await flush();
        }

        expect(delays).toEqual([
            1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000
        ]);
    });

    test('a live state resets the backoff to one second', async () => {
        start();
        await flush();

        emitState({ state: 'error', message: 'first', httpStatus: null });
        await flush();
        expect(state()).toBe('error');
        expect(lastError()).toBe('first');
        await vi.advanceTimersByTimeAsync(1000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(2);

        emitState({ state: 'live', message: null, httpStatus: null });
        emitState({ state: 'closed', message: null, httpStatus: null });
        await flush();
        expect(state()).toBe('reconnecting');

        await vi.advanceTimersByTimeAsync(1000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(3);
    });

    test('closed and error states reconnect while the page is visible', async () => {
        start();
        await flush();

        emitState({ state: 'closed', message: 'eof', httpStatus: null });
        await flush();
        expect(state()).toBe('reconnecting');
        expect(lastError()).toBe('eof');

        await vi.advanceTimersByTimeAsync(1000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(2);
    });
});

describe('dlcxWatch permanent states', () => {
    test.each([
        ['invalid', 401],
        ['expired', 403]
    ] as const)(
        'stops permanently on %s',
        async (permanentState, httpStatus) => {
            start();
            await flush();

            emitState({
                state: permanentState,
                message: 'license rejected',
                httpStatus
            });
            await flush();

            expect(state()).toBe(permanentState);
            expect(lastError()).toBe('license rejected');
            expect(isDesiredRunning()).toBe(false);

            await vi.advanceTimersByTimeAsync(120_000);
            await flush();
            expect(mocks.startCommand).toHaveBeenCalledTimes(1);
        }
    );

    test('treats an error state carrying 401/403 as permanent', async () => {
        start();
        await flush();

        emitState({ state: 'error', message: 'nope', httpStatus: 401 });
        await flush();
        expect(state()).toBe('invalid');

        await vi.advanceTimersByTimeAsync(120_000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(1);
    });

    test('ignores events after a permanent stop', async () => {
        start();
        await flush();
        emitState({ state: 'expired', message: null, httpStatus: 403 });
        await flush();

        emitState({ state: 'live', message: null, httpStatus: null });
        emitChunk('data: {"id":"1","user_id":"usr_a"}\n\n');

        expect(state()).toBe('expired');
    });
});

describe('dlcxWatch visibility', () => {
    test('disconnects while hidden and reconnects when visible again', async () => {
        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });
        expect(state()).toBe('live');

        setPageHidden(true);
        await flush();

        expect(mocks.stopCommand).toHaveBeenCalledTimes(2);
        expect(state()).toBe('off');
        expect(isDesiredRunning()).toBe(true);

        setPageHidden(false);
        await flush();

        expect(mocks.startCommand).toHaveBeenCalledTimes(2);
    });

    test('does not reconnect while the page stays hidden', async () => {
        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });

        setPageHidden(true);
        await flush();
        await vi.advanceTimersByTimeAsync(120_000);
        await flush();

        expect(mocks.startCommand).toHaveBeenCalledTimes(1);
    });
});

describe('dlcxWatch chunk parsing', () => {
    test('dispatches filtered beacons and drops the rest', async () => {
        const received: unknown[] = [];
        setBeaconFilter((userId) => userId === 'usr_watch');
        onBeacon((beacon) => received.push(beacon));

        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });

        emitChunk(
            'event: beacon\ndata: {"id":"1","user_id":"usr_watch","location":"wrld_a:1"}\n\n'
        );
        emitChunk(
            'event: beacon\ndata: {"id":"2","user_id":"usr_other","location":"wrld_a:1"}\n\n'
        );

        expect(received).toEqual([
            { id: '1', user_id: 'usr_watch', location: 'wrld_a:1' }
        ]);
    });

    test('reassembles events split across chunks', async () => {
        const received: unknown[] = [];
        onBeacon((beacon) => received.push(beacon));

        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });

        emitChunk('event: beacon\ndata: {"id":"1",');
        expect(received).toEqual([]);

        emitChunk('"user_id":"usr_a"}\n\n');
        expect(received).toEqual([{ id: '1', user_id: 'usr_a' }]);
    });

    test('ignores keepalive comments, unknown events and invalid payloads', async () => {
        const received: unknown[] = [];
        onBeacon((beacon) => received.push(beacon));

        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });

        emitChunk(': keepalive\n\n');
        emitChunk('event: other\ndata: {"id":"1","user_id":"usr_a"}\n\n');
        emitChunk('data: not json\n\n');
        emitChunk('data: {"id":"2"}\n\n');
        emitChunk('data: [1,2,3]\n\n');

        expect(received).toEqual([]);
    });

    test('drops replayed beacon ids', async () => {
        const received: unknown[] = [];
        onBeacon((beacon) => received.push(beacon));

        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });

        emitChunk('data: {"id":"1","user_id":"usr_a"}\n\n');
        emitChunk('data: {"id":"1","user_id":"usr_a"}\n\n');

        expect(received).toHaveLength(1);
    });

    test('drops chunks that arrive without a running stream', async () => {
        const received: unknown[] = [];
        onBeacon((beacon) => received.push(beacon));

        emitChunk('data: {"id":"1","user_id":"usr_a"}\n\n');

        expect(received).toEqual([]);
    });

    test('forces a reconnect when the half-line buffer overflows', async () => {
        const received: unknown[] = [];
        onBeacon((beacon) => received.push(beacon));

        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });

        emitChunk(`data: ${'x'.repeat(1024 * 1024 + 1)}`);
        await flush();

        expect(received).toEqual([]);
        expect(state()).toBe('reconnecting');
        expect(lastError()).toBe('DLCX watch buffer overflow');
        expect(mocks.stopCommand).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(1000);
        await flush();
        expect(mocks.startCommand).toHaveBeenCalledTimes(2);
    });

    test('a filter that throws drops the beacon', async () => {
        const received: unknown[] = [];
        setBeaconFilter(() => {
            throw new Error('filter failed');
        });
        onBeacon((beacon) => received.push(beacon));

        start();
        await flush();
        emitState({ state: 'live', message: null, httpStatus: null });
        emitChunk('data: {"id":"1","user_id":"usr_a"}\n\n');

        expect(received).toEqual([]);
    });
});
