import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    session: { isLoggedIn: false },
    hostAvailable: true,
    bootstrap: vi.fn(),
    loginWithSavedCredential: vi.fn(),
    savedSnapshot: vi.fn(),
    /** 登录尝试的副作用（由用例在拿到同一份 store 后挂上）。 */
    onLogin: null as null | (() => void)
}));

vi.mock('./mobileAuthController', () => ({
    bootstrapMobileSession: () => mocks.bootstrap(),
    loginWithSavedCredential: (userId: string) =>
        mocks.loginWithSavedCredential(userId)
}));

vi.mock('../bindings', () => ({
    commands: {
        appVrchatAuthSavedSnapshotGet: () => mocks.savedSnapshot()
    }
}));

vi.mock('./mobileHost', () => ({
    isMobileHostAvailable: () => mocks.hostAvailable
}));

vi.mock('@/state/sessionStore', () => ({
    useSessionStore: { getState: () => mocks.session }
}));

vi.mock('@/services/i18nService', () => ({
    default: {
        t: (key: string, options?: { reason?: string }) =>
            options?.reason ? `${key}:${options.reason}` : key
    }
}));

type Controller = typeof import('./mobileSessionBootstrapController');
type AuthStore = typeof import('../state/mobileAuthStore');

/**
 * 控制器与它写入的登录 store 必须来自同一份模块图：
 * `vi.resetModules()` 之后静态 import 的 store 会是另一份实例。
 */
async function loadAll(): Promise<{
    controller: Controller;
    authStore: AuthStore['useMobileAuthStore'];
}> {
    vi.resetModules();
    const controller = await import('./mobileSessionBootstrapController');
    const { useMobileAuthStore } = await import('../state/mobileAuthStore');
    return { controller, authStore: useMobileAuthStore };
}

function savedSnapshotWith(
    userIds: string[],
    lastUserLoggedIn: string | null = null
) {
    return {
        lastUserLoggedIn,
        savedCredentialsList: userIds.map((id) => ({
            user: { id, displayName: id, username: id },
            loginParams: { username: id },
            hasLoginCredentials: true,
            hasCookies: true
        })),
        autoLoginDelayEnabled: false,
        autoLoginDelaySeconds: 0,
        autoLoginStatus: 'idle',
        autoLoginReason: ''
    };
}

describe('bootstrapMobileSessionWithAutoLogin', () => {
    beforeEach(() => {
        mocks.session.isLoggedIn = false;
        mocks.hostAvailable = true;
        mocks.onLogin = null;
        mocks.bootstrap.mockReset();
        mocks.bootstrap.mockImplementation(async () => undefined);
        mocks.loginWithSavedCredential.mockReset();
        mocks.loginWithSavedCredential.mockImplementation(async () => {
            mocks.onLogin?.();
        });
        mocks.savedSnapshot.mockReset();
    });

    it('restores an existing backend session without touching credentials', async () => {
        const { controller } = await loadAll();
        mocks.bootstrap.mockImplementation(async () => {
            mocks.session.isLoggedIn = true;
        });
        await expect(
            controller.bootstrapMobileSessionWithAutoLogin()
        ).resolves.toBe('restored');
        expect(mocks.loginWithSavedCredential).not.toHaveBeenCalled();
    });

    it('signs in with the last used saved account when there is no session', async () => {
        const { controller } = await loadAll();
        mocks.savedSnapshot.mockResolvedValue(
            savedSnapshotWith(['usr_a', 'usr_b'], 'usr_b')
        );
        mocks.onLogin = () => {
            mocks.session.isLoggedIn = true;
        };
        await expect(
            controller.bootstrapMobileSessionWithAutoLogin()
        ).resolves.toBe('auto-login');
        expect(mocks.loginWithSavedCredential).toHaveBeenCalledWith('usr_b');
    });

    it('falls back to the first saved account when the last used one is gone', async () => {
        const { controller } = await loadAll();
        mocks.savedSnapshot.mockResolvedValue(
            savedSnapshotWith(['usr_a', 'usr_b'], 'usr_removed')
        );
        mocks.onLogin = () => {
            mocks.session.isLoggedIn = true;
        };
        await expect(
            controller.bootstrapMobileSessionWithAutoLogin()
        ).resolves.toBe('auto-login');
        expect(mocks.loginWithSavedCredential).toHaveBeenCalledWith('usr_a');
    });

    it('stays on the login page when nothing is saved', async () => {
        const { controller } = await loadAll();
        mocks.savedSnapshot.mockResolvedValue(savedSnapshotWith([]));
        await expect(
            controller.bootstrapMobileSessionWithAutoLogin()
        ).resolves.toBe('login');
        expect(mocks.loginWithSavedCredential).not.toHaveBeenCalled();
    });

    it('hands over to the challenge panel without calling it a failure', async () => {
        const { controller, authStore } = await loadAll();
        mocks.savedSnapshot.mockResolvedValue(
            savedSnapshotWith(['usr_a'], 'usr_a')
        );
        mocks.onLogin = () => {
            authStore.getState().setChallenge({
                attemptId: 'attempt',
                methods: ['totp'],
                mode: 'totp',
                error: null
            });
        };
        await expect(
            controller.bootstrapMobileSessionWithAutoLogin()
        ).resolves.toBe('challenge');
        expect(authStore.getState().error).toBeNull();
    });

    it('returns to the login page with a hint when recovery fails', async () => {
        const { controller, authStore } = await loadAll();
        mocks.savedSnapshot.mockResolvedValue(
            savedSnapshotWith(['usr_a'], 'usr_a')
        );
        mocks.onLogin = () => {
            authStore.getState().setError('凭据已过期');
        };
        await expect(
            controller.bootstrapMobileSessionWithAutoLogin()
        ).resolves.toBe('login');
        expect(authStore.getState().error).toBe(
            'mobile:auto_login.failed_reason:凭据已过期'
        );
    });

    it('never touches credentials without a host', async () => {
        const { controller } = await loadAll();
        mocks.hostAvailable = false;
        await expect(
            controller.bootstrapMobileSessionWithAutoLogin()
        ).resolves.toBe('login');
        expect(mocks.loginWithSavedCredential).not.toHaveBeenCalled();
        expect(mocks.savedSnapshot).not.toHaveBeenCalled();
    });
});
