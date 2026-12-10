// DLCX 协调器单测: D3 关注提醒 (2.5s 同房聚合) / D6 黑名单告警 /
// roster 调用纪律 / 开关与授权态联动。传输层与外部依赖全部 mock。

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    filter: null as ((userId: string) => boolean) | null,
    handler: null as ((beacon: Record<string, unknown>) => void) | null,
    watchStart: vi.fn(),
    watchStop: vi.fn(),
    watchRestart: vi.fn(),
    watchIsDesiredRunning: vi.fn(() => false),
    resetAuthFailureState: vi.fn(),
    toastAdd: vi.fn(),
    getInstanceRoster: vi.fn(),
    getAllUserStats: vi.fn(),
    getWorldNameByWorldId: vi.fn(),
    getAllLocalModerations: vi.fn(),
    subscribeModerationSyncChanges: vi.fn(),
    moderationRows: [] as Array<Record<string, unknown>>,
    currentUserId: 'usr_self'
}));

vi.mock('@/services/dlcxWatch', () => ({
    setBeaconFilter: (predicate: ((userId: string) => boolean) | null) => {
        mocks.filter = predicate;
    },
    onBeacon: (handler: ((beacon: Record<string, unknown>) => void) | null) => {
        mocks.handler = handler;
    },
    start: mocks.watchStart,
    stop: mocks.watchStop,
    restart: mocks.watchRestart,
    isDesiredRunning: mocks.watchIsDesiredRunning,
    resetAuthFailureState: mocks.resetAuthFailureState
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

vi.mock('@/services/i18nService', () => ({
    default: {
        t: (key: string, named?: Record<string, unknown>) =>
            named ? `${key} ${JSON.stringify(named)}` : key
    }
}));

vi.mock('@/services/dlcxApiService', () => ({
    getInstanceRoster: mocks.getInstanceRoster
}));

vi.mock('@/services/moderationSyncService', () => ({
    subscribeModerationSyncChanges: (
        listener: (change: { ownerUserId: string }) => void
    ) => {
        mocks.subscribeModerationSyncChanges(listener);
        return () => {};
    }
}));

vi.mock('@/repositories/gameLogRepository', () => ({
    default: {
        getAllUserStats: mocks.getAllUserStats,
        getWorldNameByWorldId: mocks.getWorldNameByWorldId
    }
}));

vi.mock('@/repositories/vrchatModerationRepository', () => ({
    default: {
        getAllLocalModerations: mocks.getAllLocalModerations
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn().mockResolvedValue('[]'),
        setString: vi.fn().mockResolvedValue(undefined),
        getBool: vi.fn().mockResolvedValue(true)
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: {
        getState: () => ({
            auth: {
                currentUserId: mocks.currentUserId,
                currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
            }
        }),
        subscribe: () => () => {}
    }
}));

vi.mock('@/state/userFactsStore', () => ({
    useUserFactsStore: { getState: () => ({ usersByKey: {} }) }
}));

vi.mock('@/state/friendRosterStore', () => ({
    useFriendRosterStore: { getState: () => ({ friendsById: {} }) }
}));

import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';
import {
    resetDLCXWatchlistStoreForTests,
    useDLCXWatchlistStore
} from '@/state/dlcxWatchlistStore';
import {
    resetDlcxWatchStoreForTests,
    useDlcxWatchStore
} from '@/state/dlcxWatchStore';

import {
    initDLCXCoordinator,
    resetDLCXCoordinatorForTests
} from './dlcxCoordinator';

function dispatch(beacon: Record<string, unknown>): void {
    mocks.handler?.(beacon);
}

async function settle(): Promise<void> {
    for (let index = 0; index < 20; index += 1) {
        await Promise.resolve();
    }
    await vi.advanceTimersByTimeAsync(0);
    for (let index = 0; index < 20; index += 1) {
        await Promise.resolve();
    }
}

beforeEach(() => {
    vi.useFakeTimers();
    mocks.filter = null;
    mocks.handler = null;
    mocks.watchStart.mockReset();
    mocks.watchStop.mockReset();
    mocks.watchRestart.mockReset();
    mocks.watchIsDesiredRunning.mockReset().mockReturnValue(false);
    mocks.resetAuthFailureState.mockReset();
    mocks.toastAdd.mockReset();
    mocks.getInstanceRoster.mockReset().mockResolvedValue({ results: [] });
    mocks.getAllUserStats.mockReset().mockResolvedValue([]);
    mocks.getWorldNameByWorldId.mockReset().mockResolvedValue('');
    mocks.getAllLocalModerations
        .mockReset()
        .mockImplementation(() => Promise.resolve(mocks.moderationRows));
    mocks.subscribeModerationSyncChanges.mockReset();
    mocks.moderationRows = [];
    mocks.currentUserId = 'usr_self';

    resetDLCXSettingsStoreForTests();
    resetDLCXWatchlistStoreForTests();
    resetDlcxWatchStoreForTests();
    useDLCXSettingsStore.setState({
        licenseKey: 'license-key',
        apiBase: 'https://dlcx.test',
        enableWatchPush: true,
        enableBlockAlerts: true,
        status: 'ready'
    });
    useDLCXWatchlistStore.setState({
        status: 'ready',
        watchlist: ['usr_watch', 'usr_watch2']
    });
});

afterEach(() => {
    resetDLCXCoordinatorForTests();
    vi.useRealTimers();
});

describe('dlcxCoordinator wiring', () => {
    test('registers a filter and a handler without connecting', async () => {
        initDLCXCoordinator();
        await settle();

        expect(typeof mocks.filter).toBe('function');
        expect(typeof mocks.handler).toBe('function');
        expect(mocks.watchStart).not.toHaveBeenCalled();
        expect(mocks.watchRestart).not.toHaveBeenCalled();
        expect(mocks.watchStop).not.toHaveBeenCalled();
    });

    test('the filter only passes watched or blocked users', async () => {
        mocks.moderationRows = [
            {
                userId: 'usr_block',
                updatedAt: '',
                displayName: 'Blocked',
                block: true,
                mute: false
            }
        ];
        initDLCXCoordinator();
        await settle();

        expect(mocks.filter?.('usr_watch')).toBe(true);
        expect(mocks.filter?.('usr_block')).toBe(true);
        expect(mocks.filter?.('usr_other')).toBe(false);
    });

    test('honours the feature switches in the filter', async () => {
        useDLCXSettingsStore.setState({
            enableWatchPush: false,
            enableBlockAlerts: false
        });
        initDLCXCoordinator();
        await settle();

        expect(mocks.filter?.('usr_watch')).toBe(false);
    });
});

describe('dlcxCoordinator D3 watch push', () => {
    test('aggregates hits of one location into a single info toast', async () => {
        mocks.getAllUserStats.mockImplementation(
            ({ userIds }: { userIds: string[] }) =>
                Promise.resolve(
                    userIds.map((userId) => ({
                        userId,
                        displayName: `Name ${userId}`,
                        lastSeen: '',
                        timeSpent: 0,
                        joinCount: 0
                    }))
                )
        );
        mocks.getWorldNameByWorldId.mockResolvedValue('Test World');

        initDLCXCoordinator();
        await settle();

        dispatch({
            id: '1',
            user_id: 'usr_watch',
            location: 'wrld_a:1',
            world_id: 'wrld_a'
        });
        dispatch({
            id: '2',
            user_id: 'usr_watch2',
            location: 'wrld_a:1',
            world_id: 'wrld_a'
        });
        dispatch({
            id: '3',
            user_id: 'usr_other',
            location: 'wrld_a:1',
            world_id: 'wrld_a'
        });

        expect(mocks.toastAdd).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(2500);
        await settle();

        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        const [toastOptions] = mocks.toastAdd.mock.calls[0];
        expect(toastOptions.type).toBe('info');
        expect(toastOptions.title).toContain('view.dlcx.push.watch_title');
        expect(toastOptions.title).toContain('Name usr_watch');
        expect(toastOptions.title).toContain('Test World');
        expect(toastOptions.description).toContain('view.dlcx.push.watch_with');
        expect(toastOptions.description).toContain('Name usr_watch2');
    });

    test('keeps separate windows per location', async () => {
        initDLCXCoordinator();
        await settle();

        dispatch({
            id: '1',
            user_id: 'usr_watch',
            location: 'wrld_a:1',
            world_id: 'wrld_a'
        });
        dispatch({
            id: '2',
            user_id: 'usr_watch2',
            location: 'wrld_b:1',
            world_id: 'wrld_b'
        });

        await vi.advanceTimersByTimeAsync(2500);
        await settle();

        expect(mocks.toastAdd).toHaveBeenCalledTimes(2);
    });

    test('suppresses the same user and location for ten minutes', async () => {
        initDLCXCoordinator();
        await settle();

        dispatch({
            id: '1',
            user_id: 'usr_watch',
            location: 'wrld_a:1',
            world_id: 'wrld_a'
        });
        await vi.advanceTimersByTimeAsync(2500);
        await settle();
        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);

        dispatch({
            id: '2',
            user_id: 'usr_watch',
            location: 'wrld_a:1',
            world_id: 'wrld_a'
        });
        await vi.advanceTimersByTimeAsync(2500);
        await settle();
        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
    });

    test('requests the roster once per location within 30s', async () => {
        initDLCXCoordinator();
        await settle();

        dispatch({
            id: '1',
            user_id: 'usr_watch',
            location: 'wrld_a:1',
            world_id: 'wrld_a'
        });
        dispatch({
            id: '2',
            user_id: 'usr_watch2',
            location: 'wrld_a:1',
            world_id: 'wrld_a'
        });
        await vi.advanceTimersByTimeAsync(2500);
        await settle();

        expect(mocks.getInstanceRoster).toHaveBeenCalledTimes(1);
        expect(mocks.getInstanceRoster).toHaveBeenCalledWith('wrld_a:1');
    });
});

describe('dlcxCoordinator D6 block alerts', () => {
    beforeEach(() => {
        mocks.moderationRows = [
            {
                userId: 'usr_block',
                updatedAt: '',
                displayName: 'Blocked Name',
                block: true,
                mute: false
            },
            {
                userId: 'usr_muted',
                updatedAt: '',
                displayName: 'Muted',
                block: false,
                mute: true
            }
        ];
        mocks.getInstanceRoster.mockResolvedValue({
            results: [
                { user_id: 'usr_block', display_name: 'Blocked Name' },
                { user_id: 'usr_room1', display_name: 'Room One' },
                { user_id: 'usr_room2', display_name: 'Room Two' }
            ]
        });
    });

    test('pushes a warning toast with the first roster names', async () => {
        initDLCXCoordinator();
        await settle();

        dispatch({
            id: '1',
            user_id: 'usr_block',
            location: 'wrld_b:1',
            world_id: 'wrld_b'
        });
        await settle();

        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        const [toastOptions] = mocks.toastAdd.mock.calls[0];
        expect(toastOptions.type).toBe('warning');
        expect(toastOptions.timeout).toBe(12000);
        expect(toastOptions.title).toContain('view.dlcx.push.block_title');
        expect(toastOptions.description).toContain(
            'view.dlcx.push.block_world'
        );
        expect(toastOptions.description).toContain(
            'view.dlcx.push.block_roster'
        );
        expect(toastOptions.description).toContain('Room One');
        expect(toastOptions.description).toContain('Room Two');
        expect(toastOptions.description).not.toContain('Blocked Name,');
    });

    test('ignores muted-only users', async () => {
        initDLCXCoordinator();
        await settle();

        dispatch({
            id: '1',
            user_id: 'usr_muted',
            location: 'wrld_b:1',
            world_id: 'wrld_b'
        });
        await settle();

        expect(mocks.toastAdd).not.toHaveBeenCalled();
        expect(mocks.getInstanceRoster).not.toHaveBeenCalled();
    });

    test('prefers the block alert when a user is on both lists', async () => {
        useDLCXWatchlistStore.setState({
            status: 'ready',
            watchlist: ['usr_block']
        });
        initDLCXCoordinator();
        await settle();

        dispatch({
            id: '1',
            user_id: 'usr_block',
            location: 'wrld_b:1',
            world_id: 'wrld_b'
        });
        await settle();
        await vi.advanceTimersByTimeAsync(5000);
        await settle();

        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        expect(mocks.toastAdd.mock.calls[0][0].type).toBe('warning');
    });

    test('does not push when the block alert switch is off', async () => {
        useDLCXSettingsStore.setState({ enableBlockAlerts: false });
        initDLCXCoordinator();
        await settle();

        dispatch({
            id: '1',
            user_id: 'usr_block',
            location: 'wrld_b:1',
            world_id: 'wrld_b'
        });
        await settle();

        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });
});

describe('dlcxCoordinator settings and license state', () => {
    test('restarts a running stream when the license changes', async () => {
        mocks.watchIsDesiredRunning.mockReturnValue(true);
        initDLCXCoordinator();
        await settle();

        useDLCXSettingsStore.setState({ licenseKey: 'next-key' });
        await settle();

        expect(mocks.resetAuthFailureState).toHaveBeenCalled();
        expect(mocks.watchRestart).toHaveBeenCalledTimes(1);
    });

    test('restarts a running stream when the api base changes', async () => {
        mocks.watchIsDesiredRunning.mockReturnValue(true);
        initDLCXCoordinator();
        await settle();

        useDLCXSettingsStore.setState({ apiBase: 'https://next.test' });
        await settle();

        expect(mocks.watchRestart).toHaveBeenCalledTimes(1);
    });

    test('stops a running stream when both switches are off', async () => {
        mocks.watchIsDesiredRunning.mockReturnValue(true);
        initDLCXCoordinator();
        await settle();

        useDLCXSettingsStore.setState({
            enableWatchPush: false,
            enableBlockAlerts: false
        });
        await settle();

        expect(mocks.watchStop).toHaveBeenCalledTimes(1);
    });

    test('never starts a stream that the user did not start', async () => {
        initDLCXCoordinator();
        await settle();

        useDLCXSettingsStore.setState({
            enableWatchPush: false,
            enableBlockAlerts: true
        });
        await settle();

        expect(mocks.watchStart).not.toHaveBeenCalled();
        expect(mocks.watchRestart).not.toHaveBeenCalled();
    });

    test('mirrors a permanent watch state into the license status and toasts once', async () => {
        initDLCXCoordinator();
        await settle();

        useDlcxWatchStore.setState({ connectionState: 'invalid' });
        await settle();

        expect(useDLCXSettingsStore.getState().licenseStatus).toBe('invalid');
        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        expect(mocks.toastAdd.mock.calls[0][0]).toEqual({
            type: 'error',
            title: 'view.dlcx.push.license_invalid'
        });

        useDlcxWatchStore.setState({ connectionState: 'expired' });
        await settle();
        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
    });
});
