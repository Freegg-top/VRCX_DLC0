// DLCX 数据上报单测 (移植自旧版 services/__tests__/dlcxIngest.test.js):
// 纯函数 (公开实例过滤 / 快照与 payload 构造 / 匿名世界发现 / 退避阶梯) +
// 轮询状态机 (60s 轮询 / 5min 心跳 / 202 成功 / 401·403 永久停 / 退避重试 /
// 开关与登出清理) + 可观察状态 (dlcxIngestStore)。

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    type Listener = (state: unknown, previous: unknown) => void;
    const listeners = new Set<Listener>();
    const runtime = {
        auth: {
            currentUserId: 'usr_self' as string | null,
            currentUserDisplayName: 'Self'
        },
        gameState: {
            currentLocation: 'offline',
            currentLocationPlayers: [] as Array<{
                userId: string;
                id: string;
                displayName: string;
            }>
        }
    };
    return {
        execute: vi.fn(),
        runtime,
        runtimeStore: {
            getState: () => runtime,
            subscribe: (listener: Listener) => {
                listeners.add(listener);
                return () => {
                    listeners.delete(listener);
                };
            }
        },
        /** 仅改写房内名单 (不触发 location 变化通知, 与旧版 join/left 等价)。 */
        setPlayers: (
            players: Array<{
                userId: string;
                id: string;
                displayName: string;
            }>
        ) => {
            runtime.gameState.currentLocationPlayers = players;
        },
        /** 换房: 改写 location 并广播给订阅方 (协调器据此通知上报)。 */
        setLocation: (location: string) => {
            const previous = {
                auth: runtime.auth,
                gameState: { ...runtime.gameState }
            };
            runtime.gameState.currentLocation = location;
            for (const listener of listeners) {
                listener(runtime, previous);
            }
        }
    };
});

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appWebExecuteExternal: mocks.execute
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: mocks.runtimeStore
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn().mockResolvedValue(''),
        setString: vi.fn().mockResolvedValue(undefined),
        getBool: vi.fn().mockResolvedValue(false),
        setBool: vi.fn().mockResolvedValue(undefined)
    }
}));

import {
    resetDLCXIngestStoreForTests,
    useDLCXIngestStore
} from '@/state/dlcxIngestStore';
import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';
import { useSessionStore } from '@/state/sessionStore';

import {
    buildIngestPayload,
    buildSnapshot,
    buildWorldDiscoveryPayload,
    getIngestRetryDelay,
    INGEST_HEARTBEAT_MS,
    INGEST_POLL_INTERVAL_MS,
    initDLCXIngest,
    isPublicInstanceLocation,
    notifyIngestLocation,
    resetDLCXIngestForTests
} from './dlcxIngest';

const PUBLIC_LOCATION = 'wrld_12345678:42~region(us)';

function configureStore({
    ingestEnabled = true,
    discoveryEnabled = false,
    licenseKey = 'license-test',
    apiBase = 'https://api.example.test'
}: {
    ingestEnabled?: boolean;
    discoveryEnabled?: boolean;
    licenseKey?: string;
    apiBase?: string;
} = {}) {
    resetDLCXSettingsStoreForTests();
    useDLCXSettingsStore.setState({
        status: 'ready',
        licenseKey,
        apiBase,
        ingestEnabled,
        discoveryEnabled
    });
}

function resetRuntime() {
    mocks.runtime.auth.currentUserId = 'usr_self';
    mocks.runtime.auth.currentUserDisplayName = 'Self';
    mocks.runtime.gameState.currentLocation = 'offline';
    mocks.runtime.gameState.currentLocationPlayers = [];
}

function player(displayName: string, userId = '') {
    return {
        userId,
        id: userId || `display:${displayName}`,
        displayName
    };
}

function enterPublicInstance(location = PUBLIC_LOCATION) {
    mocks.setPlayers([player('Self', 'usr_self')]);
    mocks.setLocation(location);
    notifyIngestLocation(location);
}

function join(displayName: string, userId = '') {
    mocks.setPlayers([
        ...mocks.runtime.gameState.currentLocationPlayers,
        player(displayName, userId)
    ]);
}

function leave(displayName: string, userId = '') {
    mocks.setPlayers(
        mocks.runtime.gameState.currentLocationPlayers.filter(
            (entry) =>
                entry.displayName !== displayName ||
                (Boolean(userId) && entry.userId !== userId)
        )
    );
}

async function flushMicrotasks() {
    await vi.advanceTimersByTimeAsync(0);
}

describe('dlcxIngest snapshots and pure helpers', () => {
    beforeEach(() => {
        resetRuntime();
    });

    test.each([
        [PUBLIC_LOCATION, true],
        ['wrld_123:1~private(usr_abc)', false],
        ['wrld_123:1~friends(usr_abc)', false],
        ['wrld_123:1~hidden(usr_abc)', false],
        ['wrld_123:1~PRIVATE(usr_abc)', false],
        ['offline', false],
        ['', false]
    ])('classifies public instance location %s', (location, expected) => {
        expect(isPublicInstanceLocation(location)).toBe(expected);
    });

    test('reports only players in the instance roster, correcting the self entry and deduplicating by name', () => {
        expect(
            buildSnapshot({
                location: PUBLIC_LOCATION,
                self: { id: 'usr_self', displayName: 'Self' },
                players: [
                    player('OldSelf', 'usr_self'),
                    player('Alice', 'usr_alice'),
                    player('Alice', 'usr_alice_dup'),
                    { userId: '', id: 'usr_bob', displayName: 'Bob' }
                ]
            })
        ).toEqual({
            location: PUBLIC_LOCATION,
            users: [
                { name: 'Self', id: 'usr_self' },
                { name: 'Alice', id: 'usr_alice' },
                { name: 'Bob', id: 'usr_bob' }
            ]
        });
    });

    test('never adds the login account when it is not in the instance', () => {
        expect(
            buildSnapshot({
                location: PUBLIC_LOCATION,
                self: { id: 'usr_self', displayName: 'Self' },
                players: [
                    player('Self', 'usr_duplicate'),
                    player('Alice', 'usr_alice')
                ]
            })
        ).toEqual({
            location: PUBLIC_LOCATION,
            users: [
                { name: 'Self', id: 'usr_duplicate' },
                { name: 'Alice', id: 'usr_alice' }
            ]
        });
        expect(
            buildSnapshot({
                location: PUBLIC_LOCATION,
                self: { id: 'usr_self', displayName: 'Self' },
                players: []
            })
        ).toEqual({ location: PUBLIC_LOCATION, users: [] });
    });

    test('builds payload from the snapshot roster, valid IDs as objects, and names as fallback', () => {
        expect(
            buildIngestPayload({
                location: PUBLIC_LOCATION,
                self: { id: 'usr_self', displayName: 'Self' },
                clientTs: 1_800_000_000_000,
                users: [
                    { name: 'Self', id: 'usr_duplicate' },
                    { name: 'Alice', id: 'usr_alice' },
                    { name: 'Bob', id: 'not-a-user-id' },
                    { name: 'Carol' }
                ]
            })
        ).toEqual({
            reporter: 'usr_self',
            location: PUBLIC_LOCATION,
            n_users: 4,
            users: [
                { name: 'Self', id: 'usr_duplicate' },
                { name: 'Alice', id: 'usr_alice' },
                'Bob',
                'Carol'
            ],
            client_ts: 1_800_000_000_000,
            client: 'vrcx-dlc/2026.11.24'
        });
    });

    test('allows the reporter to be absent from the roster', () => {
        expect(
            buildIngestPayload({
                location: PUBLIC_LOCATION,
                self: { id: 'usr_self' },
                users: [{ name: 'Alice', id: 'usr_alice' }]
            })
        ).toMatchObject({
            reporter: 'usr_self',
            n_users: 1,
            users: [{ name: 'Alice', id: 'usr_alice' }]
        });
    });

    test('refuses a payload without a usable self identity', () => {
        expect(
            buildIngestPayload({
                location: PUBLIC_LOCATION,
                self: { id: 'invalid', displayName: 'Self' },
                users: []
            })
        ).toBeNull();
    });

    test('builds an anonymous world payload from private locations without instance or user data', () => {
        const worldId = 'wrld_12345678-1234-abcd-9876-1234567890ab';
        const privateLocation = `${worldId}:42~private(usr_secret)~region(us)`;
        expect(buildWorldDiscoveryPayload(privateLocation)).toEqual({
            worlds: [worldId]
        });
        expect(
            buildWorldDiscoveryPayload(`${worldId}:42~friends(usr_friend)`)
        ).toEqual({ worlds: [worldId] });
    });

    test.each([
        'offline',
        'wrld_12345678:42',
        'wrld_12345678-1234-abcd-9876-1234567890a',
        'wrld_12345678-1234-abcd-9876-1234567890ab-extra:42',
        'WRLD_12345678-1234-abcd-9876-1234567890ab:42',
        '',
        null
    ])('rejects an invalid world discovery location %s', (location) => {
        expect(buildWorldDiscoveryPayload(location)).toBeNull();
    });

    test('caps the retry sequence at 120 seconds and applies bounded jitter', () => {
        expect(getIngestRetryDelay(1, 0)).toBe(30_000);
        expect(getIngestRetryDelay(2, 0)).toBe(60_000);
        expect(getIngestRetryDelay(3, 0)).toBe(120_000);
        expect(getIngestRetryDelay(20, 0)).toBe(120_000);
        expect(getIngestRetryDelay(1, 1)).toBe(36_000);
    });
});

describe('dlcxIngest snapshot polling state machine', () => {
    beforeEach(async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_800_000_000_000);
        mocks.execute.mockReset().mockResolvedValue({
            status: 202,
            data: '',
            raw: {}
        });
        resetRuntime();
        useSessionStore.getState().resetSessionState();
        useSessionStore.getState().setLoggedIn(true);
        configureStore();
        resetDLCXIngestStoreForTests();
        initDLCXIngest();
        await flushMicrotasks();
    });

    afterEach(() => {
        resetDLCXIngestForTests();
        resetDLCXIngestStoreForTests();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    test('location changes immediately upload the store snapshot with the request contract', () => {
        enterPublicInstance();
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        const [request] = mocks.execute.mock.calls[0];
        expect(request).toMatchObject({
            url: 'https://api.example.test/v1/ingest/instance',
            method: 'POST',
            headers: {
                Authorization: 'Bearer license-test',
                'Content-Type': 'application/json'
            }
        });
        expect(JSON.parse(request.body)).toEqual({
            reporter: 'usr_self',
            location: PUBLIC_LOCATION,
            n_users: 1,
            users: [{ name: 'Self', id: 'usr_self' }],
            client_ts: 1_800_000_000_000,
            client: 'vrcx-dlc/2026.11.24'
        });
    });

    test('never uploads an empty roster before the player list is known', async () => {
        mocks.setLocation(PUBLIC_LOCATION);
        notifyIngestLocation(PUBLIC_LOCATION);
        expect(mocks.execute).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(INGEST_POLL_INTERVAL_MS);
        expect(mocks.execute).not.toHaveBeenCalled();
        join('Self', 'usr_self');
        await vi.advanceTimersByTimeAsync(INGEST_POLL_INTERVAL_MS);
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        expect(JSON.parse(mocks.execute.mock.calls[0][0].body).users).toEqual([
            { name: 'Self', id: 'usr_self' }
        ]);
    });

    test('an unchanged snapshot does not report on the 60 second poll', async () => {
        enterPublicInstance();
        await vi.advanceTimersByTimeAsync(INGEST_POLL_INTERVAL_MS * 3);
        expect(mocks.execute).toHaveBeenCalledTimes(1);
    });

    test('roster changes wait for the next 60 second poll without event debounce', async () => {
        enterPublicInstance();
        join('Alice', 'usr_alice');
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(INGEST_POLL_INTERVAL_MS - 1);
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(mocks.execute).toHaveBeenCalledTimes(2);
        const payload = JSON.parse(mocks.execute.mock.calls[1][0].body);
        expect(payload.users).toEqual([
            { name: 'Self', id: 'usr_self' },
            { name: 'Alice', id: 'usr_alice' }
        ]);
        leave('Alice', 'usr_alice');
        expect(mocks.execute).toHaveBeenCalledTimes(2);
    });

    test('an unchanged snapshot is still forced every five minutes', async () => {
        enterPublicInstance();
        await vi.advanceTimersByTimeAsync(INGEST_HEARTBEAT_MS - 1);
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(mocks.execute).toHaveBeenCalledTimes(2);
    });

    test('private instances and missing prerequisites never make network requests', async () => {
        const privateLocation = 'wrld_123:1~friends(usr_a)';
        mocks.setPlayers([player('Alice', 'usr_alice')]);
        mocks.setLocation(privateLocation);
        notifyIngestLocation(privateLocation);
        await vi.advanceTimersByTimeAsync(INGEST_HEARTBEAT_MS * 2);
        expect(mocks.execute).not.toHaveBeenCalled();

        useDLCXSettingsStore.setState({ licenseKey: '' });
        enterPublicInstance();
        await vi.advanceTimersByTimeAsync(INGEST_POLL_INTERVAL_MS);
        expect(mocks.execute).not.toHaveBeenCalled();
    });

    test('the disabled switch produces zero network traffic and clears pending work', async () => {
        enterPublicInstance();
        mocks.execute.mockClear();
        join('Alice', 'usr_alice');
        useDLCXSettingsStore.setState({ ingestEnabled: false });
        await vi.advanceTimersByTimeAsync(INGEST_HEARTBEAT_MS * 2);
        expect(mocks.execute).not.toHaveBeenCalled();
        expect(useDLCXIngestStore.getState().ingest.status).toBe('off');
    });

    test('logout clears pending work and stops polling', async () => {
        enterPublicInstance();
        mocks.execute.mockClear();
        join('Alice', 'usr_alice');
        useSessionStore.getState().setLoggedIn(false);
        await vi.advanceTimersByTimeAsync(INGEST_HEARTBEAT_MS * 2);
        expect(mocks.execute).not.toHaveBeenCalled();
    });

    test('401 stops future automatic requests and logs once', async () => {
        const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
        mocks.execute.mockResolvedValue({ status: 401, data: '', raw: {} });
        enterPublicInstance();
        await flushMicrotasks();
        await vi.advanceTimersByTimeAsync(INGEST_HEARTBEAT_MS * 2);
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        expect(debug).toHaveBeenCalledTimes(1);
        expect(useDLCXIngestStore.getState().ingest.status).toBe('rejected');
        expect(useDLCXIngestStore.getState().ingest.lastStatus).toBe(401);
    });

    test('429 does not retry the current cycle', async () => {
        mocks.execute.mockResolvedValue({ status: 429, data: '', raw: {} });
        enterPublicInstance();
        await flushMicrotasks();
        await vi.advanceTimersByTimeAsync(INGEST_POLL_INTERVAL_MS - 1);
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        expect(useDLCXIngestStore.getState().ingest.status).toBe('deferred');
    });

    test('network errors retry with 30, 60, then 120 second backoff', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        mocks.execute.mockRejectedValue(new Error('offline'));
        enterPublicInstance();
        await flushMicrotasks();
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        expect(useDLCXIngestStore.getState().ingest.status).toBe('retrying');
        await vi.advanceTimersByTimeAsync(30_000);
        expect(mocks.execute).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(mocks.execute).toHaveBeenCalledTimes(3);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(mocks.execute).toHaveBeenCalledTimes(4);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(mocks.execute).toHaveBeenCalledTimes(5);
    });

    test('a 202 response resets network backoff and records the comparison snapshot', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        mocks.execute
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue({ status: 202, data: '', raw: {} });
        enterPublicInstance();
        await flushMicrotasks();
        await vi.advanceTimersByTimeAsync(30_000);
        expect(mocks.execute).toHaveBeenCalledTimes(2);
        expect(useDLCXIngestStore.getState().ingest.status).toBe('ok');
        expect(useDLCXIngestStore.getState().ingest.retryAttempt).toBe(0);
        join('Alice', 'usr_alice');
        await vi.advanceTimersByTimeAsync(30_000);
        expect(mocks.execute).toHaveBeenCalledTimes(3);
        await vi.advanceTimersByTimeAsync(INGEST_POLL_INTERVAL_MS);
        expect(mocks.execute).toHaveBeenCalledTimes(3);
    });
});

describe('anonymous world discovery', () => {
    const WORLD_ID_1 = 'wrld_12345678-1234-abcd-9876-1234567890ab';
    const WORLD_ID_2 = 'wrld_abcdef12-3456-7890-abcd-ef1234567890';
    const PRIVATE_LOCATION_1 = `${WORLD_ID_1}:42~private(usr_secret)~region(us)`;
    const PRIVATE_LOCATION_2 = `${WORLD_ID_2}:73~friends(usr_friend)~region(jp)`;

    beforeEach(async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_800_000_000_000);
        mocks.execute.mockReset().mockResolvedValue({
            status: 202,
            data: '',
            raw: {}
        });
        resetRuntime();
        useSessionStore.getState().resetSessionState();
        useSessionStore.getState().setLoggedIn(true);
        configureStore({ ingestEnabled: false, discoveryEnabled: false });
        resetDLCXIngestStoreForTests();
        initDLCXIngest();
        await flushMicrotasks();
    });

    afterEach(() => {
        resetDLCXIngestForTests();
        resetDLCXIngestStoreForTests();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    function changeLocation(location: string) {
        mocks.setLocation(location);
        notifyIngestLocation(location);
    }

    async function enableDiscovery(location = PRIVATE_LOCATION_1) {
        mocks.setLocation(location);
        useDLCXSettingsStore.setState({ discoveryEnabled: true });
        await flushMicrotasks();
    }

    test('default-off discovery makes zero requests even with a valid current world', async () => {
        changeLocation(PRIVATE_LOCATION_1);
        await vi.advanceTimersByTimeAsync(INGEST_HEARTBEAT_MS * 2);
        expect(mocks.execute).not.toHaveBeenCalled();
        expect(useDLCXIngestStore.getState().discovery.status).toBe('off');
    });

    test('enabling sends only the world ID for a private instance', async () => {
        await enableDiscovery();
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        const [request] = mocks.execute.mock.calls[0];
        expect(request).toMatchObject({
            url: 'https://api.example.test/v1/ingest/world',
            method: 'POST',
            headers: {
                Authorization: 'Bearer license-test',
                'Content-Type': 'application/json'
            }
        });
        const payload = JSON.parse(request.body);
        expect(payload).toEqual({ worlds: [WORLD_ID_1] });
        expect(Object.keys(payload)).toEqual(['worlds']);
        expect(request.body).not.toContain('location');
        expect(request.body).not.toContain('reporter');
        expect(request.body).not.toContain('usr_secret');
        expect(request.body).not.toContain('private');
    });

    test('enabling and room changes report immediately, with 60s polling and a 5 minute unchanged-world heartbeat', async () => {
        await enableDiscovery();
        changeLocation(PRIVATE_LOCATION_2);
        expect(mocks.execute).toHaveBeenCalledTimes(2);
        expect(JSON.parse(mocks.execute.mock.calls[1][0].body)).toEqual({
            worlds: [WORLD_ID_2]
        });

        await vi.advanceTimersByTimeAsync(INGEST_POLL_INTERVAL_MS);
        expect(mocks.execute).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(
            INGEST_HEARTBEAT_MS - INGEST_POLL_INTERVAL_MS
        );
        expect(mocks.execute).toHaveBeenCalledTimes(3);
        expect(JSON.parse(mocks.execute.mock.calls[2][0].body)).toEqual({
            worlds: [WORLD_ID_2]
        });
    });

    test.each([401, 403])(
        '%i silently stops this cycle and credential changes permit retries',
        async (status) => {
            const debug = vi
                .spyOn(console, 'debug')
                .mockImplementation(() => {});
            mocks.execute.mockResolvedValueOnce({
                status,
                data: '',
                raw: {}
            });
            await enableDiscovery();
            await flushMicrotasks();
            await vi.advanceTimersByTimeAsync(INGEST_HEARTBEAT_MS * 2);
            expect(mocks.execute).toHaveBeenCalledTimes(1);
            expect(debug).not.toHaveBeenCalled();
            expect(useDLCXIngestStore.getState().discovery.status).toBe(
                'rejected'
            );

            useDLCXSettingsStore.setState({
                apiBase: 'https://new-api.example.test'
            });
            await flushMicrotasks();
            expect(mocks.execute).toHaveBeenCalledTimes(2);
            expect(mocks.execute.mock.calls[1][0].url).toBe(
                'https://new-api.example.test/v1/ingest/world'
            );

            useDLCXSettingsStore.setState({ licenseKey: 'new-license' });
            await flushMicrotasks();
            expect(mocks.execute).toHaveBeenCalledTimes(3);
            expect(mocks.execute.mock.calls[2][0].headers.Authorization).toBe(
                'Bearer new-license'
            );
        }
    );

    test('a room change during an in-flight request is coalesced into one follow-up request', async () => {
        let resolveRequest: (value: unknown) => void = () => {};
        mocks.execute.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveRequest = resolve;
                })
        );
        await enableDiscovery();
        changeLocation(PRIVATE_LOCATION_2);
        expect(mocks.execute).toHaveBeenCalledTimes(1);

        resolveRequest({ status: 202, data: '', raw: {} });
        await flushMicrotasks();
        expect(mocks.execute).toHaveBeenCalledTimes(2);
        expect(JSON.parse(mocks.execute.mock.calls[1][0].body)).toEqual({
            worlds: [WORLD_ID_2]
        });
    });

    test.each(['logout', 'disable'])(
        '%s clears timers and ignores an in-flight result',
        async (cleanup) => {
            let resolveRequest: (value: unknown) => void = () => {};
            mocks.execute.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveRequest = resolve;
                    })
            );
            await enableDiscovery();
            expect(mocks.execute).toHaveBeenCalledTimes(1);

            if (cleanup === 'logout') {
                useSessionStore.getState().setLoggedIn(false);
            } else {
                useDLCXSettingsStore.setState({ discoveryEnabled: false });
            }
            resolveRequest({ status: 202, data: '', raw: {} });
            await flushMicrotasks();
            await vi.advanceTimersByTimeAsync(INGEST_HEARTBEAT_MS * 2);
            expect(mocks.execute).toHaveBeenCalledTimes(1);
        }
    );
});
