import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    rosterState: {
        friendsById: {} as Record<string, unknown>,
        loadStatus: 'ready' as string,
        setRosterSnapshot: vi.fn()
    },
    runtimeAuth: {
        currentUserId: 'usr_self',
        currentUserEndpoint: 'https://api.vrchat.cloud/api/1',
        currentUserWebsocket: 'wss://ws.vrchat.cloud',
        currentUserSnapshot: { id: 'usr_self' } as unknown
    },
    sessionState: {
        isLoggedIn: true,
        sessionPhase: 'ready' as string,
        setFriendsLoaded: vi.fn()
    },
    appFriendLogCurrentList: vi.fn(),
    appSocialFriendRosterBaselineGet: vi.fn(),
    flushRealtimeRosterUpdates: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appFriendLogCurrentList: (...args: unknown[]) =>
            mocks.appFriendLogCurrentList(...args),
        appSocialFriendRosterBaselineGet: (...args: unknown[]) =>
            mocks.appSocialFriendRosterBaselineGet(...args)
    }
}));

vi.mock('@/state/friendRosterStore', () => ({
    useFriendRosterStore: { getState: () => mocks.rosterState }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: { getState: () => ({ auth: mocks.runtimeAuth }) }
}));

vi.mock('@/state/sessionStore', () => ({
    useSessionStore: { getState: () => mocks.sessionState }
}));

vi.mock('@/services/realtimeRosterUpdateQueue', () => ({
    flushRealtimeRosterUpdates: () => mocks.flushRealtimeRosterUpdates()
}));

type Controller = typeof import('./mobileFriendRosterController');

async function loadController(): Promise<Controller> {
    // 控制器有模块级去重状态（inFlight / 冷却），每个用例重新加载一份干净的。
    vi.resetModules();
    return import('./mobileFriendRosterController');
}

function baselineOutput(overrides: Record<string, unknown> = {}) {
    return {
        userId: 'usr_self',
        stale: false,
        count: 1,
        detail: 'baseline',
        friendLogChanged: false,
        snapshot: {
            currentUserId: 'usr_self',
            friendsById: { usr_new: { id: 'usr_new', displayName: 'New' } },
            presenceById: {},
            generation: 7
        },
        ...overrides
    };
}

describe('mobileFriendRosterController', () => {
    beforeEach(() => {
        mocks.appFriendLogCurrentList.mockReset();
        mocks.appSocialFriendRosterBaselineGet.mockReset();
        mocks.flushRealtimeRosterUpdates.mockReset();
        mocks.rosterState.setRosterSnapshot.mockReset();
        mocks.sessionState.setFriendsLoaded.mockReset();
        mocks.rosterState.friendsById = { usr_old: {} };
        mocks.rosterState.loadStatus = 'ready';
        mocks.runtimeAuth.currentUserId = 'usr_self';
        mocks.sessionState.isLoggedIn = true;
        mocks.sessionState.sessionPhase = 'ready';
    });

    it('does nothing when the local friend log matches the in-memory roster', async () => {
        mocks.appFriendLogCurrentList.mockResolvedValue([
            { userId: 'usr_old' }
        ]);
        const controller = await loadController();

        await controller.syncMobileFriendRosterIfStale();

        expect(mocks.appFriendLogCurrentList).toHaveBeenCalledWith('usr_self');
        expect(mocks.appSocialFriendRosterBaselineGet).not.toHaveBeenCalled();
    });

    it('refreshes the baseline once when the local friend log has someone the roster lacks', async () => {
        mocks.appFriendLogCurrentList.mockResolvedValue([
            { userId: 'usr_old' },
            { userId: 'usr_new' }
        ]);
        mocks.appSocialFriendRosterBaselineGet.mockResolvedValue(
            baselineOutput()
        );
        const controller = await loadController();

        await controller.syncMobileFriendRosterIfStale();

        expect(mocks.appSocialFriendRosterBaselineGet).toHaveBeenCalledTimes(1);
        expect(mocks.appSocialFriendRosterBaselineGet).toHaveBeenCalledWith({
            userId: 'usr_self',
            endpoint: 'https://api.vrchat.cloud/api/1',
            websocket: 'wss://ws.vrchat.cloud',
            currentUserSnapshot: { id: 'usr_self' },
            isFirstLoad: false
        });
        // 与桌面一致：先冲刷实时队列，再整体覆盖名册。
        expect(mocks.flushRealtimeRosterUpdates).toHaveBeenCalledTimes(1);
        expect(mocks.rosterState.setRosterSnapshot).toHaveBeenCalledTimes(1);
        expect(
            mocks.rosterState.setRosterSnapshot.mock.calls[0][0]
        ).toMatchObject({
            currentUserId: 'usr_self',
            friendsById: { usr_new: { id: 'usr_new', displayName: 'New' } },
            generation: 7
        });
        expect(mocks.sessionState.setFriendsLoaded).toHaveBeenCalledWith(true);
    });

    it('keeps the roster when the baseline is stale or the command fails', async () => {
        mocks.appFriendLogCurrentList.mockResolvedValue([
            { userId: 'usr_new' }
        ]);
        mocks.appSocialFriendRosterBaselineGet.mockResolvedValue(
            baselineOutput({ stale: true, snapshot: null })
        );
        const controller = await loadController();

        await controller.syncMobileFriendRosterIfStale();
        expect(mocks.rosterState.setRosterSnapshot).not.toHaveBeenCalled();

        const failing = await loadController();
        mocks.appSocialFriendRosterBaselineGet.mockRejectedValue(
            new Error('offline')
        );
        await expect(
            failing.refreshMobileFriendRoster()
        ).resolves.toBeUndefined();
        expect(mocks.rosterState.setRosterSnapshot).not.toHaveBeenCalled();
    });

    it('skips the refresh when the session is not ready or the account switched', async () => {
        mocks.sessionState.sessionPhase = 'signed_out';
        const controller = await loadController();

        await controller.refreshMobileFriendRoster();
        expect(mocks.appSocialFriendRosterBaselineGet).not.toHaveBeenCalled();

        const switched = await loadController();
        mocks.appSocialFriendRosterBaselineGet.mockImplementation(async () => {
            mocks.runtimeAuth.currentUserId = 'usr_other';
            return baselineOutput();
        });
        await switched.refreshMobileFriendRoster();
        expect(mocks.rosterState.setRosterSnapshot).not.toHaveBeenCalled();
    });

    it('does not probe again inside the cooldown window', async () => {
        mocks.appFriendLogCurrentList.mockResolvedValue([
            { userId: 'usr_new' }
        ]);
        mocks.appSocialFriendRosterBaselineGet.mockResolvedValue(
            baselineOutput()
        );
        const controller = await loadController();

        await controller.syncMobileFriendRosterIfStale();
        await controller.syncMobileFriendRosterIfStale();

        expect(mocks.appFriendLogCurrentList).toHaveBeenCalledTimes(1);
        expect(mocks.appSocialFriendRosterBaselineGet).toHaveBeenCalledTimes(1);
    });
});
