import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PlatformCommandError } from '@/platform/tauri/errors';

const mocks = vi.hoisted(() => ({
    appDemoAccountEnter: vi.fn(),
    appDemoAccountExit: vi.fn(),
    resetAccountState: vi.fn(),
    resetCurrentUserRuntimeAuth: vi.fn(),
    setCurrentUserRuntimeAuth: vi.fn(),
    setSignedOutSessionState: vi.fn(),
    logoutFromReactShell: vi.fn(),
    logoutWithoutConfirmation: vi.fn(),
    refreshSavedAuthSnapshot: vi.fn(),
    bootstrapAuthenticatedSession: vi.fn(),
    loadVrchatConfigSnapshot: vi.fn(),
    reloadAccountRegistry: vi.fn(),
    refreshRuntimeSessionState: vi.fn(),
    resetAuthenticatedRuntimeMirror: vi.fn(),
    replayDeferredRuntimePhaseSnapshots: vi.fn(),
    bootstrapFriendRoster: vi.fn(),
    resetBackendRealtimeProjectionState: vi.fn(),
    toastAdd: vi.fn(),
    t: vi.fn((key: string) => key)
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appDemoAccountEnter: mocks.appDemoAccountEnter,
        appDemoAccountExit: mocks.appDemoAccountExit
    }
}));

vi.mock('./authExecutionService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./authExecutionService')>()),
    resetAccountState: mocks.resetAccountState,
    resetCurrentUserRuntimeAuth: mocks.resetCurrentUserRuntimeAuth,
    setCurrentUserRuntimeAuth: mocks.setCurrentUserRuntimeAuth,
    setSignedOutSessionState: mocks.setSignedOutSessionState,
    logoutFromReactShell: mocks.logoutFromReactShell,
    logoutWithoutConfirmation: mocks.logoutWithoutConfirmation
}));

vi.mock('./authSnapshotService', () => ({
    refreshSavedAuthSnapshot: mocks.refreshSavedAuthSnapshot
}));

vi.mock('./sessionBootstrapService', () => ({
    bootstrapAuthenticatedSession: mocks.bootstrapAuthenticatedSession
}));

vi.mock('./vrchatConfigService', () => ({
    loadVrchatConfigSnapshot: mocks.loadVrchatConfigSnapshot
}));

vi.mock('./accountRegistryService', () => ({
    reloadAccountRegistry: mocks.reloadAccountRegistry
}));

vi.mock('./runtimeSessionStateService', () => ({
    refreshRuntimeSessionState: mocks.refreshRuntimeSessionState
}));

vi.mock('./authenticatedRuntimeService', () => ({
    resetAuthenticatedRuntimeMirror: mocks.resetAuthenticatedRuntimeMirror,
    replayDeferredAuthenticatedRuntimePhaseSnapshots:
        mocks.replayDeferredRuntimePhaseSnapshots
}));

vi.mock('./friendBootstrapService', () => ({
    bootstrapFriendRoster: mocks.bootstrapFriendRoster
}));

vi.mock('./runtime-event-bridge/backendRealtimeProjection', () => ({
    resetBackendRealtimeProjectionState:
        mocks.resetBackendRealtimeProjectionState
}));

vi.mock('./toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

vi.mock('./i18nService', () => ({
    default: { t: mocks.t }
}));

import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    enterDemoAccount,
    enterDemoAccountWithFeedback,
    exitDemoAccount,
    exitDemoAccountWithFeedback,
    isDemoAccountActive,
    logoutOrExitDemo,
    logoutWithoutConfirmationOrExitDemo
} from './demoAccountService';

const DEMO_USER = {
    id: 'usr_demo_0001',
    displayName: '示例用户 · 星野',
    username: 'demo_user'
};

// Rust 端返回的示例会话：当前用户是完整的 auth/user 形状（带好友名单），
// 接口地址和实时通道地址与后端会话一致。
const DEMO_SESSION = {
    userId: 'usr_demo_0001',
    displayName: '示例用户 · 星野',
    endpoint: 'https://api.vrchat.cloud/api/1',
    websocket: 'wss://pipeline.vrchat.cloud',
    currentUser: {
        ...DEMO_USER,
        friends: ['usr_demo_friend_01', 'usr_demo_friend_02'],
        onlineFriends: ['usr_demo_friend_01'],
        offlineFriends: ['usr_demo_friend_02']
    }
};

describe('demoAccountService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.appDemoAccountEnter.mockResolvedValue({
            status: 'authenticated',
            session: DEMO_SESSION
        });
        mocks.appDemoAccountExit.mockResolvedValue(undefined);
        mocks.bootstrapAuthenticatedSession.mockResolvedValue(undefined);
        mocks.bootstrapFriendRoster.mockResolvedValue({
            userId: DEMO_SESSION.userId,
            count: 12,
            detail: '',
            stale: false
        });
        mocks.refreshSavedAuthSnapshot.mockResolvedValue(null);
        mocks.loadVrchatConfigSnapshot.mockResolvedValue(null);
        mocks.reloadAccountRegistry.mockResolvedValue(undefined);
        mocks.refreshRuntimeSessionState.mockResolvedValue(undefined);
        mocks.logoutFromReactShell.mockResolvedValue(true);
        mocks.logoutWithoutConfirmation.mockResolvedValue(true);
        useRuntimeStore.getState().resetRuntimeState();
        useFriendRosterStore.getState().resetRoster();
        useAccountScopeStore.setState({ focusedUserId: null });
        useAccountAddDialogStore.setState({ open: false, prefill: null });
    });

    it('enters the demo account and mirrors a ready session', async () => {
        useAccountScopeStore.setState({ focusedUserId: 'usr_focus' });
        useAccountAddDialogStore.setState({ open: true });

        await enterDemoAccount();

        expect(mocks.appDemoAccountEnter).toHaveBeenCalledTimes(1);
        expect(mocks.appDemoAccountEnter).toHaveBeenCalledWith();
        // 当前用户、接口地址、实时通道地址都取自 Rust 端返回的会话（不能用简化版用户信息）。
        expect(mocks.setCurrentUserRuntimeAuth).toHaveBeenCalledWith(
            DEMO_SESSION.currentUser,
            {
                endpoint: DEMO_SESSION.endpoint,
                websocket: DEMO_SESSION.websocket
            }
        );
        expect(mocks.bootstrapAuthenticatedSession).toHaveBeenCalledWith(
            DEMO_SESSION.currentUser,
            expect.any(Number)
        );
        // 会话登记好之后补放暂存的登录步骤状态，再主动拉一遍完整的好友名册。
        expect(mocks.replayDeferredRuntimePhaseSnapshots).toHaveBeenCalledTimes(
            1
        );
        expect(mocks.bootstrapFriendRoster).toHaveBeenCalledWith({
            userId: DEMO_SESSION.userId,
            endpoint: DEMO_SESSION.endpoint,
            websocket: DEMO_SESSION.websocket,
            currentUserSnapshot: DEMO_SESSION.currentUser
        });
        // 顺序：先补放，再决定要不要主动拉名册。
        expect(
            mocks.replayDeferredRuntimePhaseSnapshots.mock
                .invocationCallOrder[0]
        ).toBeLessThan(mocks.bootstrapFriendRoster.mock.invocationCallOrder[0]);
        expect(mocks.refreshSavedAuthSnapshot).toHaveBeenCalledTimes(1);
        expect(mocks.loadVrchatConfigSnapshot).toHaveBeenCalledTimes(1);
        expect(mocks.reloadAccountRegistry).toHaveBeenCalledTimes(1);
        expect(mocks.refreshRuntimeSessionState).toHaveBeenCalledTimes(1);
        expect(mocks.resetAuthenticatedRuntimeMirror).toHaveBeenCalledTimes(1);
        expect(mocks.resetBackendRealtimeProjectionState).toHaveBeenCalledTimes(
            1
        );
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
        expect(useAccountAddDialogStore.getState().open).toBe(false);
        expect(useRuntimeStore.getState().startup.auth.status).toBe(
            'completed'
        );
        // 首次使用态（没有上一会话）不需要清账号界面态。
        expect(mocks.resetAccountState).not.toHaveBeenCalled();
    });

    it('does not reload the roster when the replayed updates already filled it', async () => {
        const friendsById: Record<string, Record<string, unknown>> = {};
        for (const friendId of DEMO_SESSION.currentUser.friends) {
            friendsById[friendId] = { id: friendId, displayName: friendId };
        }
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: DEMO_SESSION.userId,
            friendsById,
            presenceById: undefined,
            generation: undefined,
            detail: 'already loaded'
        });

        await enterDemoAccount();

        expect(mocks.replayDeferredRuntimePhaseSnapshots).toHaveBeenCalledTimes(
            1
        );
        expect(mocks.bootstrapFriendRoster).not.toHaveBeenCalled();
    });

    it('clears the previous session UI state when switching from a real account', async () => {
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_real' });

        await enterDemoAccount();

        expect(mocks.resetAccountState).toHaveBeenCalledTimes(1);
        expect(mocks.setCurrentUserRuntimeAuth).toHaveBeenCalledWith(
            DEMO_SESSION.currentUser,
            {
                endpoint: DEMO_SESSION.endpoint,
                websocket: DEMO_SESSION.websocket
            }
        );
    });

    it('exits the demo account back to the signed-out state', async () => {
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_demo_0001' });
        useAccountScopeStore.setState({ focusedUserId: 'usr_demo_0001' });

        await exitDemoAccount();

        expect(mocks.appDemoAccountExit).toHaveBeenCalledTimes(1);
        expect(mocks.appDemoAccountExit).toHaveBeenCalledWith();
        expect(mocks.resetAccountState).toHaveBeenCalledTimes(1);
        expect(mocks.resetCurrentUserRuntimeAuth).toHaveBeenCalledTimes(1);
        expect(mocks.setSignedOutSessionState).toHaveBeenCalledTimes(1);
        expect(mocks.refreshSavedAuthSnapshot).toHaveBeenCalledTimes(1);
        expect(mocks.reloadAccountRegistry).toHaveBeenCalledTimes(1);
        expect(mocks.refreshRuntimeSessionState).toHaveBeenCalledTimes(1);
        expect(mocks.resetAuthenticatedRuntimeMirror).toHaveBeenCalledTimes(1);
        expect(mocks.resetBackendRealtimeProjectionState).toHaveBeenCalledTimes(
            1
        );
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
        expect(useRuntimeStore.getState().startup.auth.status).toBe(
            'completed'
        );
    });

    it('treats a failed login state returned by the backend as an enter failure', async () => {
        mocks.appDemoAccountEnter.mockResolvedValue({
            status: 'failed',
            reason: 'demo seed failed',
            kind: 'unknown'
        });

        await expect(enterDemoAccount()).rejects.toThrow('demo seed failed');
        expect(useRuntimeStore.getState().auth.currentUserId).toBeNull();
        expect(mocks.bootstrapFriendRoster).not.toHaveBeenCalled();
    });

    it('reports the enter failure with the localized title and backend detail', async () => {
        mocks.appDemoAccountEnter.mockRejectedValueOnce(
            new PlatformCommandError(
                {
                    code: 'custom',
                    message:
                        'Tauri command failed: app__demo_account_enter: 后端暂不可用'
                },
                { code: 'custom', message: '后端暂不可用' }
            )
        );

        await expect(enterDemoAccountWithFeedback()).resolves.toBe(false);

        expect(mocks.setCurrentUserRuntimeAuth).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'accounts.demo.enter_failed',
            description: '后端暂不可用'
        });
    });

    it('surfaces a raw string rejection as error detail', async () => {
        mocks.appDemoAccountEnter.mockRejectedValueOnce('连接失败');

        await expect(enterDemoAccountWithFeedback()).resolves.toBe(false);

        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'accounts.demo.enter_failed',
            description: '连接失败'
        });
    });

    it('returns true when enter succeeds', async () => {
        await expect(enterDemoAccountWithFeedback()).resolves.toBe(true);
        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });

    it('reports exit failures with a dedicated title', async () => {
        mocks.appDemoAccountExit.mockRejectedValueOnce(new Error('退出失败'));

        await expect(exitDemoAccountWithFeedback()).resolves.toBe(false);

        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'accounts.demo.exit_failed',
            description: '退出失败'
        });
        expect(mocks.resetCurrentUserRuntimeAuth).not.toHaveBeenCalled();
    });

    it('treats logout as exiting the demo account while the demo account is active', async () => {
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_demo_0001' });

        expect(isDemoAccountActive()).toBe(true);
        await expect(logoutOrExitDemo()).resolves.toBe(true);

        expect(mocks.appDemoAccountExit).toHaveBeenCalledTimes(1);
        expect(mocks.logoutFromReactShell).not.toHaveBeenCalled();
    });

    it('keeps the regular logout flow for real accounts', async () => {
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_real' });

        expect(isDemoAccountActive()).toBe(false);
        await expect(logoutOrExitDemo()).resolves.toBe(true);
        await expect(logoutWithoutConfirmationOrExitDemo()).resolves.toBe(true);

        expect(mocks.appDemoAccountExit).not.toHaveBeenCalled();
        expect(mocks.logoutFromReactShell).toHaveBeenCalledTimes(1);
        expect(mocks.logoutWithoutConfirmation).toHaveBeenCalledTimes(1);
    });
});
