// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const registryMocks = vi.hoisted(() => ({
    ensureAccountRegistryLoaded: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    startAccountSyncStatusWatch: vi.fn(() => () => {}),
    removeAccountFromList: vi.fn(() => Promise.resolve(true)),
    setDefaultAccount: vi.fn(() => Promise.resolve())
}));

// 恢复路径：重新添加曾被「从列表移除」的账号时，成功链要把 id 从移除名单摘掉。
const removedAccountsMocks = vi.hoisted(() => ({
    restoreRemovedAccount: vi.fn(() => Promise.resolve([]))
}));

const toastMocks = vi.hoisted(() => ({
    add: vi.fn(() => 'toast-id'),
    close: vi.fn()
}));

// 真实 Rust 契约：四个命令全部走 bindings，不再有服务层 mock。
const commandMocks = vi.hoisted(() => ({
    appAccountAddStart: vi.fn(),
    appAccountAddVerify2fa: vi.fn(),
    appAccountAddDevicePoll: vi.fn(),
    appAccountAddCancel: vi.fn(),
    // 终步「离线」：写一次账号实时通道开关。
    appAccountRealtimeSettingsSet: vi.fn()
}));

vi.mock('react-i18next', () => ({
    // 账号聚合卡片会经由示例账号服务加载 i18nService，它启动时要挂 initReactI18next。
    initReactI18next: {
        type: '3rdParty',
        init: () => {}
    },
    useTranslation: () => ({
        // 带参数时把参数拼进返回值，便于断言「第 N 个账号」与「已添加 {名字}」。
        t: (key: string, options?: Record<string, unknown>) =>
            options ? `${key}:${JSON.stringify(options)}` : key,
        i18n: { language: 'en', changeLanguage: () => Promise.resolve() },
        ready: true
    })
}));

vi.mock('@/services/accountRegistryService', () => registryMocks);

vi.mock('@/services/removedAccountsService', () => removedAccountsMocks);

vi.mock('@/services/toastService', () => ({ toast: toastMocks }));

vi.mock('@/services/authErrorDisplayService', () => ({
    // 模拟登录页的已知文案映射表：命中返回 i18n 键，未命中原样返回。
    getLoginErrorMessage: (error: unknown, fallbackMessage: string) => {
        if (!(error instanceof Error) || !error.message) {
            return fallbackMessage;
        }
        return error.message === 'Invalid Username/Email or Password'
            ? 'view.auth.toast.invalid_credentials'
            : error.message;
    }
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: vi.fn(),
    userImage: vi.fn(() => '')
}));

vi.mock('react-router', () => ({
    useNavigate: () => vi.fn()
}));

vi.mock('@/services/accountLoginService', () => ({
    loginAccount: vi.fn(() => Promise.resolve())
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

import { AccountCluster } from '@/components/accounts/AccountCluster';
import { commands } from '@/platform/tauri/bindings';
import type {
    AddAccountState,
    AddedAccount,
    SavedAuthSnapshot,
    SavedCredentialUser
} from '@/platform/tauri/bindings';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { AddAccountDialog } from './AddAccountDialog';

// input-otp 挂载后用 document.elementFromPoint 定位光标，jsdom 没有实现。
if (typeof document.elementFromPoint !== 'function') {
    Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: () => null
    });
}

function record(
    userId: string,
    overrides: Partial<AccountRecord> = {}
): AccountRecord {
    return {
        userId,
        displayName: userId.toUpperCase(),
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        ...overrides
    };
}

function addedAccount(
    userId: string,
    overrides: Partial<AddedAccount> = {}
): AddedAccount {
    return {
        user: {
            id: userId,
            displayName: 'Tester',
            username: 'tester',
            iconUrl: null
        },
        hasLoginCredentials: true,
        hasCookies: true,
        endpoint: 'https://api.vrchat.cloud/api/1',
        ...overrides
    };
}

function savedSnapshot(users: SavedCredentialUser[]): SavedAuthSnapshot {
    return {
        lastUserLoggedIn: 'usr_self',
        savedCredentialsList: users.map((user) => ({
            user,
            loginParams: { username: user.username ?? '' },
            hasLoginCredentials: true,
            hasCookies: true
        })),
        autoLoginDelayEnabled: false,
        autoLoginDelaySeconds: 0,
        autoLoginStatus: 'not-configured',
        autoLoginReason: ''
    };
}

function twoFactorRequired(
    methods: string[],
    error: string | null = null
): AddAccountState {
    return {
        status: 'twoFactorRequired',
        attemptId: 'attempt-1',
        methods,
        mode: methods[0] ?? 'totp',
        error
    };
}

function seedRegistry(accounts: AccountRecord[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts,
        identities: accounts.map((account, index) => ({
            userId: account.userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: account.displayName.slice(0, 2).toUpperCase(),
            abbreviationKind: 'latin' as const
        })),
        order: accounts.map((account) => account.userId)
    });
}

function openDialog() {
    useAccountAddDialogStore.getState().setOpen(true);
    return render(<AddAccountDialog />);
}

/** 预填打开：loginAccount（重新登录）入口，用户名锁定。 */
function openDialogPrefilled() {
    useAccountAddDialogStore.getState().openPrefilled({
        userId: 'usr_other',
        displayName: 'Other',
        username: 'usr_other'
    });
    return render(<AddAccountDialog />);
}

function fillPasswordForm(username: string, password: string) {
    fireEvent.change(document.querySelector('#account-add-username')!, {
        target: { value: username }
    });
    fireEvent.change(document.querySelector('#account-add-password')!, {
        target: { value: password }
    });
}

function submitPasswordForm() {
    fireEvent.submit(
        document.querySelector('#account-add-username')!.closest('form')!
    );
}

function openQrTab() {
    fireEvent.click(screen.getByRole('tab', { name: 'accounts.add.tab_qr' }));
}

/** 终步（账号已添加）的确认按钮。 */
function confirmFinalStep() {
    fireEvent.click(
        screen.getByRole('button', {
            name: 'accounts.add.final_step.confirm'
        })
    );
}

/** 等待终步出现（登录成功后的在线 / 离线选择）。 */
async function waitForFinalStep() {
    await waitFor(() => {
        expect(
            document.querySelector('[data-account-add-final-step]')
        ).not.toBeNull();
    });
}

const DEVICE_STATE: AddAccountState = {
    status: 'deviceCode',
    attemptId: 'attempt-qr',
    verificationUrl: 'https://vrchat.com/home/launch?uri=vrchat%3A%2F%2Fauth',
    expiresAt: Date.now() + 120_000
};

describe('AddAccountDialog', () => {
    beforeEach(() => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        seedRegistry([
            record('usr_self', { session: 'active', displayName: 'Current' }),
            record('usr_other')
        ]);
        vi.mocked(commands.appAccountAddStart).mockReset();
        vi.mocked(commands.appAccountAddVerify2fa).mockReset();
        vi.mocked(commands.appAccountAddDevicePoll).mockReset();
        vi.mocked(commands.appAccountRealtimeSettingsSet)
            .mockReset()
            .mockImplementation(
                async (ownerUserId: string, enabled: boolean) => ({
                    ownerUserId,
                    enabled
                })
            );
        vi.mocked(commands.appAccountAddCancel)
            .mockReset()
            .mockResolvedValue({ status: 'cancelled' });
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        useAccountAddDialogStore.getState().setOpen(false);
        useAccountAddDialogStore.getState().clearRecentlyAdded();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountRealtimeStore.getState().resetAccountRealtime();
        registryMocks.reloadAccountRegistry.mockReset();
        registryMocks.reloadAccountRegistry.mockImplementation(() =>
            Promise.resolve()
        );
        removedAccountsMocks.restoreRemovedAccount.mockReset();
        removedAccountsMocks.restoreRemovedAccount.mockImplementation(() =>
            Promise.resolve([])
        );
        toastMocks.add.mockClear();
    });

    it('renders the dialog with the account intro, both tabs and the password form', () => {
        openDialog();

        expect(screen.getByText('accounts.add.title')).toBeTruthy();
        const intro = document.querySelector('[data-account-add-intro]');
        // N 来自注册表：已有 2 个账号 → 正在添加第 3 个。
        expect(intro?.textContent).toContain('accounts.add.intro:{"index":3}');
        expect(intro?.textContent).toContain('accounts.add.current_prefix');
        expect(intro?.textContent).toContain('Current');
        expect(intro?.textContent).toContain('accounts.add.current_suffix');

        expect(
            screen.getByRole('tab', { name: 'accounts.add.tab_password' })
        ).toBeTruthy();
        expect(
            screen.getByRole('tab', { name: 'accounts.add.tab_qr' })
        ).toBeTruthy();

        expect(document.querySelector('#account-add-username')).not.toBeNull();
        expect(document.querySelector('#account-add-password')).not.toBeNull();
        expect(
            document.querySelector('#account-add-save-credentials')
        ).not.toBeNull();
        expect(
            screen.getByRole('button', { name: 'accounts.add.login' })
        ).toBeTruthy();
        // 没有命中已有账号时不显示「已在列表」提示。
        expect(
            document.querySelector('[data-account-add-existing-hint]')
        ).toBeNull();
    });

    it('sends the password login through the real start command', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'success',
            account: addedAccount('usr_new'),
            snapshot: savedSnapshot([
                { id: 'usr_new', displayName: 'Tester', username: 'tester' }
            ])
        });
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();

        await waitFor(() => {
            expect(commands.appAccountAddStart).toHaveBeenCalledWith({
                method: 'password',
                username: 'tester',
                password: 'secret',
                saveCredentials: true
            });
        });
    });

    it('switches to the 6-digit code input in place when two-factor verification is required', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue(
            twoFactorRequired(['totp'])
        );
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();

        await waitFor(() => {
            expect(
                document.querySelector('[data-account-add-challenge="totp"]')
            ).not.toBeNull();
        });
        // 原地切换：账号密码表单被替换，对话框保持打开。
        expect(document.querySelector('#account-add-username')).toBeNull();
        expect(useAccountAddDialogStore.getState().open).toBe(true);
        expect(screen.getByText('accounts.add.two_factor.totp')).toBeTruthy();
        expect(document.querySelector('input[data-input-otp]')).not.toBeNull();
    });

    it('tells email codes apart from authenticator codes', async () => {
        // VRChat 的邮箱验证码有两种命名（otp / emailOtp），都归到邮箱文案。
        vi.mocked(commands.appAccountAddStart).mockResolvedValue(
            twoFactorRequired(['otp'])
        );
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();

        await waitFor(() => {
            expect(
                document.querySelector(
                    '[data-account-add-challenge="emailOtp"]'
                )
            ).not.toBeNull();
        });
        expect(
            screen.getByText('accounts.add.two_factor.emailOtp')
        ).toBeTruthy();
    });

    it('verifies with the first available method and retries in place when the code is rejected', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue(
            twoFactorRequired(['totp', 'otp'])
        );
        vi.mocked(commands.appAccountAddVerify2fa).mockResolvedValue(
            twoFactorRequired(
                ['totp', 'otp'],
                'The two-factor code is invalid.'
            )
        );
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();
        await waitFor(() => {
            expect(
                document.querySelector('[data-account-add-challenge="totp"]')
            ).not.toBeNull();
        });

        fireEvent.change(document.querySelector('input[data-input-otp]')!, {
            target: { value: '123456' }
        });

        await waitFor(() => {
            expect(commands.appAccountAddVerify2fa).toHaveBeenCalledWith({
                attemptId: 'attempt-1',
                method: 'totp',
                code: '123456'
            });
        });
        // 验证码错误：停留在 2FA 视图并给行内错误，可以原地重试。
        await waitFor(() => {
            expect(
                document.querySelector('[data-account-add-error]')?.textContent
            ).toContain('accounts.add.error.code_invalid');
        });
        expect(
            document.querySelector('[data-account-add-challenge="totp"]')
        ).not.toBeNull();
        expect(useAccountAddDialogStore.getState().open).toBe(true);
    });

    it('keeps the dialog open and shows an inline error when the login fails', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'failed',
            reason: 'Invalid Username/Email or Password',
            kind: 'invalidCredentials'
        });
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();

        await waitFor(() => {
            expect(
                document.querySelector('[data-account-add-error]')
            ).not.toBeNull();
        });
        // 已知 VRChat 原文走登录页同一套文案映射。
        expect(
            document.querySelector('[data-account-add-error]')?.textContent
        ).toContain('view.auth.toast.invalid_credentials');
        expect(useAccountAddDialogStore.getState().open).toBe(true);
        expect(registryMocks.reloadAccountRegistry).not.toHaveBeenCalled();
    });

    it('returns to the form with an inline error when verification fails for good', async () => {
        // Rust 侧 failed 是终态（隔离 cookie 已清空），不能停在无法重试的 2FA 视图。
        vi.mocked(commands.appAccountAddStart).mockResolvedValue(
            twoFactorRequired(['totp'])
        );
        vi.mocked(commands.appAccountAddVerify2fa).mockResolvedValue({
            status: 'failed',
            reason: 'The login attempt is no longer valid.',
            kind: 'other'
        });
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();
        await waitFor(() => {
            expect(
                document.querySelector('[data-account-add-challenge="totp"]')
            ).not.toBeNull();
        });

        fireEvent.change(document.querySelector('input[data-input-otp]')!, {
            target: { value: '123456' }
        });

        await waitFor(() => {
            expect(
                document.querySelector('[data-account-add-error]')?.textContent
            ).toContain('accounts.add.error.code_invalid');
        });
        expect(
            document.querySelector('[data-account-add-challenge]')
        ).toBeNull();
        expect(document.querySelector('#account-add-username')).not.toBeNull();
        expect(useAccountAddDialogStore.getState().open).toBe(true);
    });

    it('asks for confirmation before closing while a login flow is in progress', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue(
            twoFactorRequired(['totp'])
        );
        const confirm = vi
            .spyOn(useModalStore.getState(), 'confirm')
            .mockResolvedValue({ ok: false, reason: 'cancel' });
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();
        await waitFor(() => {
            expect(
                document.querySelector('[data-account-add-challenge="totp"]')
            ).not.toBeNull();
        });

        // 流程进行中：点取消先弹确认，用户放弃关闭 → 对话框保持打开。
        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.cancel' })
        );
        await waitFor(() => {
            expect(confirm).toHaveBeenCalled();
        });
        expect(useAccountAddDialogStore.getState().open).toBe(true);
        expect(commands.appAccountAddCancel).not.toHaveBeenCalled();

        // 用户确认取消 → 关闭并让 Rust 放弃当前登录尝试。
        confirm.mockResolvedValue({ ok: true, reason: 'ok' });
        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.cancel' })
        );
        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        expect(commands.appAccountAddCancel).toHaveBeenCalledWith({
            attemptId: 'attempt-1'
        });
    });

    it('closes the dialog, refreshes the registry and flags the new avatar on success', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'success',
            // 命令返回的账号概要没有展示资料时，以快照里的凭据条目为准。
            account: addedAccount('usr_new', {
                user: {
                    id: 'usr_new',
                    displayName: null,
                    username: null,
                    iconUrl: null
                }
            }),
            snapshot: savedSnapshot([
                { id: 'usr_new', displayName: 'Tester', username: 'tester' }
            ])
        });
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();

        // 登录成功先停在终步（在线 / 离线选择），确认后才收尾。
        await waitForFinalStep();
        expect(useAccountAddDialogStore.getState().open).toBe(true);
        expect(registryMocks.reloadAccountRegistry).not.toHaveBeenCalled();

        confirmFinalStep();

        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
        expect(useAccountAddDialogStore.getState().recentlyAddedUserId).toBe(
            'usr_new'
        );
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'success',
                title: 'accounts.add.toast.added:{"name":"Tester"}'
            })
        );
    });

    it('shows the final step with online preselected and writes no switch for it', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'success',
            account: addedAccount('usr_new'),
            snapshot: savedSnapshot([
                { id: 'usr_new', displayName: 'Tester', username: 'tester' }
            ])
        });
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();

        await waitForFinalStep();
        // 标题切到「账号已添加」，表单与二维码页签整体退场。
        expect(screen.getByText('accounts.add.final_step.title')).toBeTruthy();
        expect(document.querySelector('#account-add-username')).toBeNull();
        expect(
            screen.getByText('accounts.add.final_step.online_hint')
        ).toBeTruthy();
        expect(
            screen.getByText('accounts.add.final_step.offline_hint')
        ).toBeTruthy();
        // 默认选中「在线」。
        expect(
            screen
                .getByRole('radio', {
                    name: 'accounts.add.final_step.online_label'
                })
                .getAttribute('aria-checked')
        ).toBe('true');
        expect(
            screen
                .getByRole('radio', {
                    name: 'accounts.add.final_step.offline_label'
                })
                .getAttribute('aria-checked')
        ).toBe('false');

        confirmFinalStep();

        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        // 选在线：后端默认在线且已恢复通道，不写开关。
        expect(commands.appAccountRealtimeSettingsSet).not.toHaveBeenCalled();
    });

    it('takes the new account offline when the offline card is chosen', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'success',
            account: addedAccount('usr_new'),
            snapshot: savedSnapshot([
                { id: 'usr_new', displayName: 'Tester', username: 'tester' }
            ])
        });
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();
        await waitForFinalStep();

        fireEvent.click(
            screen.getByRole('radio', {
                name: 'accounts.add.final_step.offline_label'
            })
        );
        confirmFinalStep();

        await waitFor(() => {
            expect(commands.appAccountRealtimeSettingsSet).toHaveBeenCalledWith(
                'usr_new',
                false
            );
        });
        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        // 开关镜像同步给账号区 / 右键菜单。
        expect(useAccountRealtimeStore.getState().enabledByUserId.usr_new).toBe(
            false
        );
    });

    it('still finishes the flow when the offline switch write fails', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'success',
            account: addedAccount('usr_new'),
            snapshot: savedSnapshot([
                { id: 'usr_new', displayName: 'Tester', username: 'tester' }
            ])
        });
        vi.mocked(commands.appAccountRealtimeSettingsSet).mockRejectedValue(
            new Error('settings write failed')
        );
        openDialog();

        fillPasswordForm('tester', 'secret');
        submitPasswordForm();
        await waitForFinalStep();

        fireEvent.click(
            screen.getByRole('radio', {
                name: 'accounts.add.final_step.offline_label'
            })
        );
        confirmFinalStep();

        // 写失败只弹 toast，不阻塞关窗：账号已经添加成功。
        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'error',
                title: 'accounts.add.final_step.offline_failed'
            })
        );
        expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
    });

    it('clears the removed flag before reloading so a removed account comes back', async () => {
        // 恢复路径：账号曾被「从列表移除」（隐藏 + 凭据已删），重新登录成功即
        // 凭据重建 + 从移除名单摘掉 —— 摘掉必须早于重载，否则它会被继续过滤。
        const order: string[] = [];
        removedAccountsMocks.restoreRemovedAccount.mockImplementation(
            async () => {
                order.push('restore');
                return [];
            }
        );
        registryMocks.reloadAccountRegistry.mockImplementation(async () => {
            order.push('reload');
        });
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'success',
            account: addedAccount('usr_removed'),
            snapshot: savedSnapshot([
                {
                    id: 'usr_removed',
                    displayName: 'Removed',
                    username: 'removed'
                }
            ])
        });
        openDialog();

        fillPasswordForm('removed', 'secret');
        submitPasswordForm();

        await waitForFinalStep();
        confirmFinalStep();

        await waitFor(() => {
            expect(
                removedAccountsMocks.restoreRemovedAccount
            ).toHaveBeenCalledWith('usr_removed');
        });
        expect(order).toEqual(['restore', 'reload']);
        // 被移除的账号不在注册表里 → 文案走「已添加」而不是「已更新」。
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'success',
                title: 'accounts.add.toast.added:{"name":"Removed"}'
            })
        );
    });

    it('hints that an existing account will be refreshed and reports it as updated', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'success',
            account: addedAccount('usr_other'),
            snapshot: savedSnapshot([
                {
                    id: 'usr_self',
                    displayName: 'Current',
                    username: 'usr_self'
                },
                { id: 'usr_other', displayName: 'Other', username: 'usr_other' }
            ])
        });
        openDialog();

        fillPasswordForm('usr_other', 'secret');
        // 输入期就提示：不阻止添加，但告知会刷新凭据。
        expect(
            document.querySelector('[data-account-add-existing-hint]')
                ?.textContent
        ).toContain('accounts.add.hint.already_in_list');

        submitPasswordForm();

        await waitForFinalStep();
        confirmFinalStep();

        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        // 重复添加会刷新凭据：照样重载 + 淡入，文案走「已更新」。
        expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
        expect(useAccountAddDialogStore.getState().recentlyAddedUserId).toBe(
            'usr_other'
        );
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'info',
                title: 'accounts.add.toast.updated:{"name":"Other"}'
            })
        );
    });

    it('prefills and locks the username for a credential refresh', () => {
        openDialogPrefilled();

        // 顶部文案切换为「正在刷新 {名字} 的凭据。当前会话不受影响。」，
        // 常规的「第 N 个账号」引导与「当前账号」行都退场。
        const intro = document.querySelector('[data-account-add-intro]');
        expect(intro?.textContent).toContain(
            'accounts.add.intro_refresh:{"name":"Other"}'
        );
        expect(intro?.textContent).not.toContain('accounts.add.intro:');
        expect(intro?.textContent).not.toContain('accounts.add.current_prefix');

        // 用户名预填 + 锁定（disabled），密码仍可输入。
        const usernameInput = document.querySelector(
            '#account-add-username'
        ) as HTMLInputElement;
        expect(usernameInput.value).toBe('usr_other');
        expect(usernameInput.disabled).toBe(true);
        expect(
            document.querySelector('[data-account-add-username-locked]')
        ).not.toBeNull();
        const passwordInput = document.querySelector(
            '#account-add-password'
        ) as HTMLInputElement;
        expect(passwordInput.disabled).toBe(false);
    });

    it('refreshes the credentials of the prefilled account and reports it as updated', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue({
            status: 'success',
            account: addedAccount('usr_other'),
            snapshot: savedSnapshot([
                {
                    id: 'usr_self',
                    displayName: 'Current',
                    username: 'usr_self'
                },
                { id: 'usr_other', displayName: 'Other', username: 'usr_other' }
            ])
        });
        openDialogPrefilled();

        // 用户名已锁定：只输入密码即可提交（重新登录场景的常态）。
        fireEvent.change(document.querySelector('#account-add-password')!, {
            target: { value: 'new-secret' }
        });
        submitPasswordForm();

        await waitFor(() => {
            expect(commands.appAccountAddStart).toHaveBeenCalledWith({
                method: 'password',
                username: 'usr_other',
                password: 'new-secret',
                saveCredentials: true
            });
        });
        // 成功链与重复添加一致：关窗 + 重载 + 淡入 + 「已更新」。
        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        // 预填（重新登录）跳过终步：账号已存在，有自己的在线开关。
        expect(
            document.querySelector('[data-account-add-final-step]')
        ).toBeNull();
        expect(commands.appAccountRealtimeSettingsSet).not.toHaveBeenCalled();
        expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
        expect(useAccountAddDialogStore.getState().recentlyAddedUserId).toBe(
            'usr_other'
        );
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'info',
                title: 'accounts.add.toast.updated:{"name":"Other"}'
            })
        );
    });

    it('returns to an unlocked form when reopened from the regular entry', () => {
        openDialogPrefilled();
        useAccountAddDialogStore.getState().setOpen(false);
        cleanup();
        openDialog();

        // 常规打开：顶部文案回到「第 N 个账号」，用户名可编辑且为空。
        const intro = document.querySelector('[data-account-add-intro]');
        expect(intro?.textContent).toContain('accounts.add.intro:');
        const usernameInput = document.querySelector(
            '#account-add-username'
        ) as HTMLInputElement;
        expect(usernameInput.value).toBe('');
        expect(usernameInput.disabled).toBe(false);
        expect(
            document.querySelector('[data-account-add-username-locked]')
        ).toBeNull();
    });

    it('shows the device QR code and waits for the blocking poll on the scan tab', async () => {
        let resolvePoll: ((state: AddAccountState) => void) | undefined;
        vi.mocked(commands.appAccountAddStart).mockResolvedValue(DEVICE_STATE);
        vi.mocked(commands.appAccountAddDevicePoll).mockImplementation(
            () =>
                new Promise<AddAccountState>((resolve) => {
                    resolvePoll = resolve;
                })
        );
        openDialog();

        openQrTab();

        await waitFor(() => {
            expect(screen.getByText('accounts.add.qr.hint')).toBeTruthy();
        });
        // 二维码本体（qrcode.react 会带 <title>），与等待态的 Spinner 区分开。
        expect(
            document.querySelector('[data-account-add-qr] svg title')
        ).not.toBeNull();
        // 倒计时由 Rust 返回的 expiresAt 驱动。
        expect(screen.getByText(/^device_login\.expires_in:/)).toBeTruthy();
        expect(commands.appAccountAddStart).toHaveBeenCalledWith({
            method: 'deviceCode'
        });
        // start 立即返回二维码，随后由阻塞长轮询等待批准结果。
        expect(commands.appAccountAddDevicePoll).toHaveBeenCalledWith({
            attemptId: 'attempt-qr'
        });
        expect(useAccountAddDialogStore.getState().open).toBe(true);

        // 用户在 VRChat App 里批准后，长轮询返回 success。
        await act(async () => {
            resolvePoll?.({
                status: 'success',
                account: addedAccount('usr_new'),
                snapshot: savedSnapshot([
                    { id: 'usr_new', displayName: 'Tester', username: 'tester' }
                ])
            });
        });
        // 扫码成功同样进入终步，确认后才收尾。
        await waitForFinalStep();
        confirmFinalStep();
        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
    });

    it('cancels the device poll on the host when the user closes the dialog', async () => {
        let resolvePoll: ((state: AddAccountState) => void) | undefined;
        vi.mocked(commands.appAccountAddStart).mockResolvedValue(DEVICE_STATE);
        vi.mocked(commands.appAccountAddDevicePoll).mockImplementation(
            () =>
                new Promise<AddAccountState>((resolve) => {
                    resolvePoll = resolve;
                })
        );
        const confirm = vi
            .spyOn(useModalStore.getState(), 'confirm')
            .mockResolvedValue({ ok: true, reason: 'ok' });
        openDialog();

        openQrTab();
        await waitFor(() => {
            expect(screen.getByText('accounts.add.qr.hint')).toBeTruthy();
        });

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.cancel' })
        );
        await waitFor(() => {
            expect(confirm).toHaveBeenCalled();
        });
        await waitFor(() => {
            expect(useAccountAddDialogStore.getState().open).toBe(false);
        });
        // 轮询期间取消：必须同时通知 Rust，否则长轮询会一直挂着。
        expect(commands.appAccountAddCancel).toHaveBeenCalledWith({
            attemptId: 'attempt-qr'
        });

        // Rust 侧的长轮询以 cancelled 收尾，过期结果不会写回已关闭的对话框。
        await act(async () => {
            resolvePoll?.({ status: 'cancelled' });
        });
        expect(
            useAccountAddDialogStore.getState().recentlyAddedUserId
        ).toBeNull();
        expect(toastMocks.add).not.toHaveBeenCalled();
    });

    it('shows the expired error and a retry button when the device poll reports an expired code', async () => {
        vi.mocked(commands.appAccountAddStart).mockResolvedValue(DEVICE_STATE);
        vi.mocked(commands.appAccountAddDevicePoll).mockResolvedValue({
            status: 'failed',
            reason: 'The QR code expired before the login was approved.',
            kind: 'deviceCodeExpired'
        });
        openDialog();

        openQrTab();

        await waitFor(() => {
            expect(
                document.querySelector('[data-account-add-error]')?.textContent
            ).toContain('accounts.add.error.expired');
        });
        expect(
            screen.getByRole('button', { name: 'accounts.add.qr.retry' })
        ).toBeTruthy();
        expect(useAccountAddDialogStore.getState().open).toBe(true);
    });
});

describe('添加账号入口', () => {
    beforeEach(() => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        seedRegistry([record('usr_self', { session: 'active' })]);
    });

    afterEach(() => {
        cleanup();
        useAccountAddDialogStore.getState().setOpen(false);
        useAccountAddDialogStore.getState().clearRecentlyAdded();
        useAccountRegistryStore.getState().resetAccountRegistry();
    });

    it('opens the dialog from the sidebar account area [+] entry', () => {
        render(<AccountCluster />);

        expect(useAccountAddDialogStore.getState().open).toBe(false);
        fireEvent.click(document.querySelector('[data-account-cluster-add]')!);
        expect(useAccountAddDialogStore.getState().open).toBe(true);
    });

    it('fades in the avatar that was just added', () => {
        render(<AccountCluster />);

        const avatarButton = document.querySelector(
            '[data-account-cluster-item="usr_self"]'
        );
        expect(avatarButton?.className).not.toContain('fade-in');

        act(() => {
            useAccountAddDialogStore.getState().markAccountAdded('usr_self');
        });
        expect(
            document.querySelector('[data-account-cluster-item="usr_self"]')
                ?.className
        ).toContain('fade-in');
    });
});
