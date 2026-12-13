import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    rosterState: {
        loadStatus: 'ready' as string,
        orderedFriendIds: ['usr_f1'] as string[]
    },
    runtimeAuth: {
        currentUserId: 'usr_self',
        currentUserSnapshot: null as unknown
    },
    sessionState: {
        isLoggedIn: true,
        sessionPhase: 'ready' as string
    },
    appFriendLogCurrentList: vi.fn(),
    appFriendProfileLoadStart: vi.fn(),
    appFriendProfileLoadCancel: vi.fn(),
    applyFriendProfileLoadStatusPayload: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appFriendLogCurrentList: (...args: unknown[]) =>
            mocks.appFriendLogCurrentList(...args),
        appFriendProfileLoadStart: (...args: unknown[]) =>
            mocks.appFriendProfileLoadStart(...args),
        appFriendProfileLoadCancel: (...args: unknown[]) =>
            mocks.appFriendProfileLoadCancel(...args)
    }
}));

vi.mock('@/services/friendProfileLoadService', () => ({
    applyFriendProfileLoadStatusPayload: (payload: unknown) =>
        mocks.applyFriendProfileLoadStatusPayload(payload)
}));

vi.mock('@/services/runtime-event-bridge/subscription', () => ({
    subscribeRuntimeEvent: () => Promise.resolve(() => undefined)
}));

vi.mock('@/state/friendRosterStore', () => ({
    useFriendRosterStore: { getState: () => mocks.rosterState }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: {
        getState: () => ({
            auth: mocks.runtimeAuth,
            friendProfileLoad: { status: 'idle' }
        })
    }
}));

vi.mock('@/state/sessionStore', () => ({
    useSessionStore: { getState: () => mocks.sessionState }
}));

type Controller = typeof import('./mobileFriendProfileController');

async function loadController(): Promise<Controller> {
    // 控制器有模块级去重状态，每个用例重新加载一份干净的。
    vi.resetModules();
    return import('./mobileFriendProfileController');
}

function row(overrides: Record<string, unknown> = {}) {
    return {
        userId: 'usr_f1',
        displayName: 'Friend',
        trustLevel: '',
        friendNumber: 1,
        avatarUrl: 'https://example.invalid/a.png',
        profileJson: '{"status":"active"}',
        ...overrides
    };
}

describe('shouldAutoStartProfileLoad', () => {
    it('never starts without stats or without rows', async () => {
        const controller = await loadController();
        expect(controller.shouldAutoStartProfileLoad(null)).toBe(false);
        expect(
            controller.shouldAutoStartProfileLoad({ total: 0, missing: 0 })
        ).toBe(false);
    });

    it('starts only above the threshold', async () => {
        const controller = await loadController();
        expect(
            controller.shouldAutoStartProfileLoad({ total: 100, missing: 5 })
        ).toBe(false);
        expect(
            controller.shouldAutoStartProfileLoad({ total: 100, missing: 6 })
        ).toBe(true);
        expect(
            controller.shouldAutoStartProfileLoad({ total: 1, missing: 1 }, 0.5)
        ).toBe(true);
    });
});

describe('readMissingProfileStats', () => {
    beforeEach(() => {
        mocks.appFriendLogCurrentList.mockReset();
    });

    it('counts rows without a profile snapshot or an avatar', async () => {
        const controller = await loadController();
        mocks.appFriendLogCurrentList.mockResolvedValue([
            row(),
            row({ userId: 'usr_f2', profileJson: null }),
            row({ userId: 'usr_f3', avatarUrl: '' }),
            row({ userId: 'usr_f4', profileJson: '   ', avatarUrl: 'x' }),
            row({ userId: '   ' })
        ]);
        await expect(
            controller.readMissingProfileStats('usr_self')
        ).resolves.toEqual({ total: 4, missing: 3 });
    });

    it('returns null when the local read fails', async () => {
        const controller = await loadController();
        mocks.appFriendLogCurrentList.mockRejectedValue(new Error('boom'));
        await expect(
            controller.readMissingProfileStats('usr_self')
        ).resolves.toBeNull();
    });
});

describe('syncMobileFriendProfileLoad', () => {
    beforeEach(() => {
        mocks.appFriendLogCurrentList.mockReset();
        mocks.appFriendProfileLoadStart.mockReset();
        mocks.appFriendProfileLoadStart.mockResolvedValue({
            status: 'running'
        });
        mocks.sessionState.isLoggedIn = true;
        mocks.sessionState.sessionPhase = 'ready';
        mocks.rosterState.loadStatus = 'ready';
        mocks.runtimeAuth.currentUserId = 'usr_self';
    });

    it('does not start when the local snapshot is complete', async () => {
        const controller = await loadController();
        mocks.appFriendLogCurrentList.mockResolvedValue(
            Array.from({ length: 50 }, (_, index) =>
                row({ userId: `usr_f${index}` })
            )
        );
        controller.syncMobileFriendProfileLoad();
        await vi.waitFor(() => {
            expect(mocks.appFriendLogCurrentList).toHaveBeenCalledTimes(1);
        });
        expect(mocks.appFriendProfileLoadStart).not.toHaveBeenCalled();

        // 同一个会话内再触发（页面重挂载 / 通道重连）也不重复判定。
        controller.syncMobileFriendProfileLoad();
        await Promise.resolve();
        expect(mocks.appFriendLogCurrentList).toHaveBeenCalledTimes(1);
    });

    it('starts once when too many friends are missing their profile', async () => {
        const controller = await loadController();
        mocks.appFriendLogCurrentList.mockResolvedValue([
            row(),
            row({ userId: 'usr_f2', profileJson: null }),
            row({ userId: 'usr_f3', avatarUrl: '' })
        ]);
        controller.syncMobileFriendProfileLoad();
        await vi.waitFor(() => {
            expect(mocks.appFriendProfileLoadStart).toHaveBeenCalledTimes(1);
        });
        expect(mocks.appFriendProfileLoadStart).toHaveBeenCalledWith(null);
    });

    it('does not start when the local read fails', async () => {
        const controller = await loadController();
        mocks.appFriendLogCurrentList.mockRejectedValue(new Error('boom'));
        controller.syncMobileFriendProfileLoad();
        await vi.waitFor(() => {
            expect(mocks.appFriendLogCurrentList).toHaveBeenCalledTimes(1);
        });
        expect(mocks.appFriendProfileLoadStart).not.toHaveBeenCalled();
    });

    it('manual start ignores the missing-profile gate', async () => {
        const controller = await loadController();
        controller.startMobileFriendProfileLoad();
        await vi.waitFor(() => {
            expect(mocks.appFriendProfileLoadStart).toHaveBeenCalledTimes(1);
        });
        expect(mocks.appFriendLogCurrentList).not.toHaveBeenCalled();
    });
});
