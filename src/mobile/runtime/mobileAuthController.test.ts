// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    respond: vi.fn(),
    savedSnapshot: vi.fn(),
    hydrateMobileRuntime: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appVrchatAuthSessionRespond: (input: unknown) => mocks.respond(input),
        appVrchatAuthSessionStart: vi.fn(),
        appVrchatAuthSessionCancel: vi.fn(),
        appVrchatAuthSessionEnd: vi.fn(),
        appVrchatAuthSavedSnapshotGet: () => mocks.savedSnapshot()
    }
}));

vi.mock('./mobileRuntimeBridge', () => ({
    hydrateMobileRuntime: () => mocks.hydrateMobileRuntime(),
    refreshMobileVrcStatus: vi.fn(),
    startMobileRuntimeBridge: vi.fn()
}));

vi.mock('@/services/authErrorDisplayService', () => ({
    getLoginErrorMessage: (_error: unknown, fallback: string) => fallback
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

// 共享的桌面登录服务：这里只保留手机端用到的那几个函数，行为照原实现（写同一份 store）。
vi.mock('@/services/authExecutionService', async () => {
    const { useRuntimeStore } = await import('@/state/runtimeStore');
    const { useSessionStore } = await import('@/state/sessionStore');
    return {
        resetCurrentUserRuntimeAuth: () => {
            useRuntimeStore.getState().setAuthBootstrap({
                currentUserId: null,
                currentUserDisplayName: '',
                currentUserEndpoint: '',
                currentUserWebsocket: '',
                currentUserSnapshot: null
            });
        },
        setCurrentUserRuntimeAuth: (
            user: { id?: string; displayName?: string } | null,
            { endpoint = '', websocket = '' }: Record<string, string> = {}
        ) => {
            useRuntimeStore.getState().setAuthBootstrap({
                currentUserId: user?.id ?? null,
                currentUserDisplayName: user?.displayName ?? '',
                currentUserEndpoint: endpoint,
                currentUserWebsocket: websocket,
                currentUserSnapshot: user ?? null
            });
        },
        setSignedOutSessionState: () => {
            useSessionStore.getState().setSessionState({
                isLoggedIn: false,
                isFriendsLoaded: false,
                isFavoritesLoaded: false,
                sessionPhase: 'signed_out'
            });
        },
        toAuthUserRecord: (session: {
            userId: string;
            displayName?: string;
            currentUser?: Record<string, unknown>;
        }) =>
            session.currentUser ?? {
                id: session.userId,
                displayName: session.displayName
            }
    };
});

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { useMobileAuthStore } from '../state/mobileAuthStore';
import { submitTwoFactorCode } from './mobileAuthController';

const SESSION = {
    userId: 'usr_x',
    displayName: 'Tester',
    endpoint: 'https://api.vrchat.cloud/api/1',
    websocket: 'wss://pipeline.vrchat.cloud',
    currentUser: { id: 'usr_x', displayName: 'Tester' }
};

function authenticatedState() {
    return { status: 'authenticated', session: SESSION, snapshot: null };
}

/**
 * 2FA 走完后的收尾。
 *
 * 真机回归（2026-12-14）：登录进行中前端处于 `authenticating` 相位，共享的
 * `applyAuthenticatedSessionProjection` 在这个相位**故意不应用**投影；手机端之前只靠
 * 「再取一次后端组合快照」收尾，于是永远停在登录页。修法=照桌面按登录结果自己立会话。
 */
describe('mobileAuthController 2FA finalize', () => {
    beforeEach(() => {
        mocks.respond.mockReset();
        mocks.savedSnapshot.mockReset();
        mocks.hydrateMobileRuntime.mockReset();
        mocks.hydrateMobileRuntime.mockResolvedValue(undefined);
        mocks.savedSnapshot.mockResolvedValue({
            lastUserLoggedIn: 'usr_x',
            savedCredentialsList: [],
            autoLoginStatus: 'idle',
            autoLoginReason: '',
            autoLoginDelayEnabled: false,
            autoLoginDelaySeconds: 0
        });
        useSessionStore.getState().setSessionState({
            isLoggedIn: false,
            isFriendsLoaded: false,
            isFavoritesLoaded: false,
            sessionPhase: 'authenticating'
        });
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: null,
            currentUserDisplayName: '',
            currentUserEndpoint: '',
            currentUserWebsocket: '',
            currentUserSnapshot: null
        });
        useMobileAuthStore.setState({
            busy: false,
            error: null,
            challenge: {
                attemptId: 'attempt-1',
                methods: ['totp'],
                mode: 'totp',
                error: null
            }
        });
    });

    it('stands the session up from the login result even while the projection is blocked', async () => {
        mocks.respond.mockResolvedValue(authenticatedState());

        await submitTwoFactorCode('123456', 'totp');

        expect(mocks.respond).toHaveBeenCalledWith({
            attemptId: 'attempt-1',
            method: 'totp',
            code: '123456'
        });
        expect(useSessionStore.getState().isLoggedIn).toBe(true);
        expect(useSessionStore.getState().sessionPhase).toBe('ready');
        expect(useRuntimeStore.getState().auth.currentUserId).toBe('usr_x');
        expect(useRuntimeStore.getState().auth.currentUserEndpoint).toBe(
            SESSION.endpoint
        );
        expect(useMobileAuthStore.getState().challenge).toBeNull();
        expect(useMobileAuthStore.getState().error).toBeNull();
        expect(mocks.savedSnapshot).toHaveBeenCalled();
    });

    it('re-applies the session when hydration resets it with a stale projection', async () => {
        mocks.respond.mockResolvedValue(authenticatedState());
        mocks.hydrateMobileRuntime.mockImplementation(async () => {
            useSessionStore.getState().setSessionState({
                isLoggedIn: false,
                isFriendsLoaded: false,
                isFavoritesLoaded: false,
                sessionPhase: 'signed_out'
            });
        });

        await submitTwoFactorCode('123456', 'totp');

        expect(useSessionStore.getState().isLoggedIn).toBe(true);
        expect(useSessionStore.getState().sessionPhase).toBe('ready');
        expect(useRuntimeStore.getState().auth.currentUserId).toBe('usr_x');
    });

    it('keeps the challenge (and does not touch the session) when the code is rejected', async () => {
        mocks.respond.mockResolvedValue({
            status: 'challenge',
            attemptId: 'attempt-2',
            methods: ['totp'],
            mode: 'totp',
            error: 'bad code'
        });

        await submitTwoFactorCode('000000', 'totp');

        expect(useSessionStore.getState().isLoggedIn).toBe(false);
        expect(useMobileAuthStore.getState().challenge?.error).toBe('bad code');
        expect(mocks.hydrateMobileRuntime).not.toHaveBeenCalled();
    });
});
