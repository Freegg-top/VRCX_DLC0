import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appAccountAddStart: vi.fn(),
    appAccountAddVerify2fa: vi.fn(),
    appAccountAddDevicePoll: vi.fn(),
    appAccountAddCancel: vi.fn(),
    // 主登录链：添加账号**绝不能**碰它们。
    appVrchatAuthSessionStart: vi.fn(),
    appVrchatAuthSessionRespond: vi.fn(),
    appVrchatAuthSessionCancel: vi.fn(),
    appVrchatAuthSessionEnd: vi.fn(),
    hydrateMobileAccountScope: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appAccountAddStart: (...args: unknown[]) =>
            mocks.appAccountAddStart(...args),
        appAccountAddVerify2fa: (...args: unknown[]) =>
            mocks.appAccountAddVerify2fa(...args),
        appAccountAddDevicePoll: (...args: unknown[]) =>
            mocks.appAccountAddDevicePoll(...args),
        appAccountAddCancel: (...args: unknown[]) =>
            mocks.appAccountAddCancel(...args),
        appVrchatAuthSessionStart: (...args: unknown[]) =>
            mocks.appVrchatAuthSessionStart(...args),
        appVrchatAuthSessionRespond: (...args: unknown[]) =>
            mocks.appVrchatAuthSessionRespond(...args),
        appVrchatAuthSessionCancel: (...args: unknown[]) =>
            mocks.appVrchatAuthSessionCancel(...args),
        appVrchatAuthSessionEnd: (...args: unknown[]) =>
            mocks.appVrchatAuthSessionEnd(...args)
    }
}));

vi.mock('./mobileAccountScopeController', () => ({
    hydrateMobileAccountScope: () => mocks.hydrateMobileAccountScope()
}));

vi.mock('@/services/authErrorDisplayService', () => ({
    getLoginErrorMessage: (error: unknown, fallback: string) =>
        error instanceof Error && error.message ? error.message : fallback
}));

vi.mock('@/services/i18nService', () => ({
    default: {
        t: (key: string, options?: { message?: string }) =>
            options?.message ? `${key}:${options.message}` : key
    }
}));

type Controller = typeof import('./mobileAccountAddController');
type AddStore = typeof import('../state/mobileAccountAddStore');
type AuthStore = typeof import('../state/mobileAuthStore');

/** 控制器有模块级去重状态；store 必须与控制器来自同一份模块图。 */
async function loadAll(): Promise<{
    controller: Controller;
    addStore: AddStore['useMobileAccountAddStore'];
    authStore: AuthStore['useMobileAuthStore'];
}> {
    vi.resetModules();
    const controller = await import('./mobileAccountAddController');
    const { useMobileAccountAddStore } =
        await import('../state/mobileAccountAddStore');
    const { useMobileAuthStore } = await import('../state/mobileAuthStore');
    return {
        controller,
        addStore: useMobileAccountAddStore,
        authStore: useMobileAuthStore
    };
}

const SNAPSHOT = {
    lastUserLoggedIn: 'usr_new',
    savedCredentialsList: [
        {
            user: { id: 'usr_new', displayName: 'New', username: 'new' },
            loginParams: { username: 'new' },
            hasLoginCredentials: true,
            hasCookies: true
        }
    ],
    autoLoginDelayEnabled: false,
    autoLoginDelaySeconds: 0,
    autoLoginStatus: 'idle',
    autoLoginReason: ''
};

function successState() {
    return {
        status: 'success',
        account: {
            user: { id: 'usr_new', displayName: 'New', username: 'new' },
            hasLoginCredentials: true,
            hasCookies: true,
            endpoint: 'https://api.vrchat.cloud/api/1'
        },
        snapshot: SNAPSHOT
    };
}

function expectNoSessionCommands(): void {
    expect(mocks.appVrchatAuthSessionStart).not.toHaveBeenCalled();
    expect(mocks.appVrchatAuthSessionRespond).not.toHaveBeenCalled();
    expect(mocks.appVrchatAuthSessionCancel).not.toHaveBeenCalled();
    expect(mocks.appVrchatAuthSessionEnd).not.toHaveBeenCalled();
}

describe('mobileAccountAddController', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.hydrateMobileAccountScope.mockResolvedValue(undefined);
    });

    it('adds an account with a password without touching the current session', async () => {
        const { controller, addStore, authStore } = await loadAll();
        mocks.appAccountAddStart.mockResolvedValue(successState());
        controller.enterMobileAccountAddMode();
        expect(addStore.getState().active).toBe(true);

        await controller.startMobileAccountAddWithPassword({
            username: '  new@example.com  ',
            password: 'secret',
            saveCredentials: true
        });

        expect(mocks.appAccountAddStart).toHaveBeenCalledWith({
            method: 'password',
            username: 'new@example.com',
            password: 'secret',
            saveCredentials: true
        });
        // 添加成功：退出添加模式、刷新凭据快照与账号范围。
        expect(addStore.getState().active).toBe(false);
        expect(addStore.getState().busy).toBe(false);
        expect(addStore.getState().error).toBeNull();
        expect(authStore.getState().savedSnapshot).toEqual(SNAPSHOT);
        expect(mocks.hydrateMobileAccountScope).toHaveBeenCalledTimes(1);
        expectNoSessionCommands();
    });

    it('goes through two-factor verification', async () => {
        const { controller, addStore } = await loadAll();
        mocks.appAccountAddStart.mockResolvedValue({
            status: 'twoFactorRequired',
            attemptId: 'attempt-1',
            methods: ['totp', 'emailOtp'],
            mode: 'totp',
            error: null
        });
        mocks.appAccountAddVerify2fa.mockResolvedValue(successState());
        controller.enterMobileAccountAddMode();

        await controller.startMobileAccountAddWithPassword({
            username: 'new',
            password: 'secret',
            saveCredentials: false
        });
        expect(addStore.getState().challenge).toEqual({
            attemptId: 'attempt-1',
            methods: ['totp', 'emailOtp'],
            mode: 'totp',
            error: null
        });
        expect(addStore.getState().active).toBe(true);

        await controller.submitMobileAccountAddTwoFactor('123456', 'totp');

        expect(mocks.appAccountAddVerify2fa).toHaveBeenCalledWith({
            attemptId: 'attempt-1',
            method: 'totp',
            code: '123456'
        });
        expect(addStore.getState().active).toBe(false);
        expect(addStore.getState().challenge).toBeNull();
        expect(mocks.hydrateMobileAccountScope).toHaveBeenCalledTimes(1);
        expectNoSessionCommands();
    });

    it('polls the device login until it succeeds', async () => {
        const { controller, addStore } = await loadAll();
        mocks.appAccountAddStart.mockResolvedValue({
            status: 'deviceCode',
            attemptId: 'attempt-2',
            verificationUrl: 'https://vrchat.com/login/device?code=ABCD',
            expiresAt: Date.now() + 60_000
        });
        mocks.appAccountAddDevicePoll.mockResolvedValue(successState());
        controller.enterMobileAccountAddMode();

        await controller.startMobileAccountAddWithDevice();

        expect(mocks.appAccountAddStart).toHaveBeenCalledWith({
            method: 'deviceCode'
        });
        await vi.waitFor(() =>
            expect(mocks.hydrateMobileAccountScope).toHaveBeenCalledTimes(1)
        );
        expect(mocks.appAccountAddDevicePoll).toHaveBeenCalledWith({
            attemptId: 'attempt-2'
        });
        expect(addStore.getState().active).toBe(false);
        expectNoSessionCommands();
    });

    it('cancels an in-flight attempt and leaves add mode without logging out', async () => {
        const { controller, addStore } = await loadAll();
        mocks.appAccountAddStart.mockResolvedValue({
            status: 'deviceCode',
            attemptId: 'attempt-3',
            verificationUrl: 'https://vrchat.com/login/device?code=ABCD',
            expiresAt: Date.now() + 60_000
        });
        // 长轮询一直挂着，直到取消命令让它收尾。
        let resolvePoll: (value: unknown) => void = () => undefined;
        mocks.appAccountAddDevicePoll.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolvePoll = resolve;
                })
        );
        mocks.appAccountAddCancel.mockResolvedValue({ status: 'cancelled' });
        controller.enterMobileAccountAddMode();
        await controller.startMobileAccountAddWithDevice();
        expect(addStore.getState().deviceApproval?.attemptId).toBe('attempt-3');

        await controller.exitMobileAccountAddMode();

        expect(mocks.appAccountAddCancel).toHaveBeenCalledWith({
            attemptId: 'attempt-3'
        });
        expect(addStore.getState().active).toBe(false);
        expect(addStore.getState().deviceApproval).toBeNull();
        expect(addStore.getState().busy).toBe(false);

        // 迟到的轮询结果不得把界面带回添加模式。
        resolvePoll(successState());
        await Promise.resolve();
        expect(addStore.getState().active).toBe(false);
        expect(mocks.hydrateMobileAccountScope).not.toHaveBeenCalled();
        expectNoSessionCommands();
    });

    it('keeps add mode and shows the reason when the backend reports a failure', async () => {
        const { controller, addStore } = await loadAll();
        mocks.appAccountAddStart.mockResolvedValue({
            status: 'failed',
            reason: '凭据无效',
            kind: 'invalidCredentials'
        });
        controller.enterMobileAccountAddMode();

        await controller.startMobileAccountAddWithPassword({
            username: 'new',
            password: 'wrong',
            saveCredentials: true
        });

        // 干净收尾这次尝试，添加模式保持（用户可以改密码重试或取消）。
        expect(addStore.getState().active).toBe(true);
        expect(addStore.getState().busy).toBe(false);
        expect(addStore.getState().challenge).toBeNull();
        expect(addStore.getState().deviceApproval).toBeNull();
        expect(addStore.getState().error).toBe(
            'mobile:accounts.add.error_generic:凭据无效'
        );
        expect(mocks.hydrateMobileAccountScope).not.toHaveBeenCalled();
        expectNoSessionCommands();
    });

    it('surfaces a command error without leaving add mode', async () => {
        const { controller, addStore } = await loadAll();
        mocks.appAccountAddStart.mockRejectedValue(new Error('offline'));
        controller.enterMobileAccountAddMode();

        await controller.startMobileAccountAddWithPassword({
            username: 'new',
            password: 'secret',
            saveCredentials: true
        });

        expect(addStore.getState().active).toBe(true);
        expect(addStore.getState().busy).toBe(false);
        expect(addStore.getState().error).toBe(
            'mobile:accounts.add.error_generic:offline'
        );
        expectNoSessionCommands();
    });

    it('does nothing when cancelling without an attempt', async () => {
        const { controller, addStore } = await loadAll();
        controller.enterMobileAccountAddMode();

        await controller.cancelMobileAccountAdd();

        expect(mocks.appAccountAddCancel).not.toHaveBeenCalled();
        expect(addStore.getState().active).toBe(true);
    });
});
