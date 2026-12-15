import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { links } from '@/shared/constants/link';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileTextField } from '../components/MobileTextField';
import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import {
    MOBILE_WEBVIEW_TARGET_MAJOR,
    getWebViewMajorVersion,
    hasTauriHost,
    openExternalLink
} from '../platform';
import {
    cancelMobileAccountAdd,
    exitMobileAccountAddMode,
    restartMobileAccountAddAttempt,
    startMobileAccountAddWithDevice,
    startMobileAccountAddWithPassword,
    submitMobileAccountAddTwoFactor
} from '../runtime/mobileAccountAddController';
import {
    cancelActiveAttempt,
    loginWithPassword,
    loginWithSavedCredential,
    restartLoginAttempt,
    startDeviceLogin,
    submitTwoFactorCode
} from '../runtime/mobileAuthController';
import { refreshMobileVrcStatus } from '../runtime/mobileRuntimeBridge';
import { useMobileAccountAddStore } from '../state/mobileAccountAddStore';
import { useMobileAuthStore } from '../state/mobileAuthStore';

const TOUCH_BUTTON_CLASS = 'h-12 w-full rounded-xl text-base';

/** 面板文案键：普通登录用 `login.*`，添加账号用 `accounts.add.*`。 */
type PanelKeys = {
    twoFactorTitle: string;
    twoFactorHint: string;
    twoFactorSubmit: string;
    twoFactorVerifying: string;
    deviceTitle: string;
    deviceHint: string;
    deviceWaiting: string;
    deviceExpiresAt: string;
    deviceCancel: string;
    openVerificationLink: string;
};

const LOGIN_PANEL_KEYS: PanelKeys = {
    twoFactorTitle: 'login.two_factor_title',
    twoFactorHint: 'login.two_factor_hint',
    twoFactorSubmit: 'login.two_factor_submit',
    twoFactorVerifying: 'login.two_factor_verifying',
    deviceTitle: 'login.device_login_title',
    deviceHint: 'login.device_login_hint',
    deviceWaiting: 'login.device_waiting',
    deviceExpiresAt: 'login.device_expires_at',
    deviceCancel: 'login.device_cancel',
    openVerificationLink: 'login.open_verification_link'
};

const ADD_PANEL_KEYS: PanelKeys = {
    twoFactorTitle: 'accounts.add.two_factor_title',
    twoFactorHint: 'accounts.add.two_factor_hint',
    twoFactorSubmit: 'accounts.add.two_factor_submit',
    twoFactorVerifying: 'accounts.add.two_factor_verifying',
    deviceTitle: 'accounts.add.device_login_title',
    deviceHint: 'accounts.add.device_login_hint',
    deviceWaiting: 'accounts.add.device_waiting',
    deviceExpiresAt: 'accounts.add.device_expires_at',
    deviceCancel: 'accounts.add.device_cancel',
    openVerificationLink: 'accounts.add.open_verification_link'
};

type ChallengeLike = {
    attemptId: string;
    methods: string[];
    mode: string;
    error: string | null;
};

type DeviceApprovalLike = {
    attemptId: string;
    verificationUrl: string;
    expiresAt: number;
};

/**
 * 网络层失败（请求根本没发出去 / 握手失败）的特征词。
 *
 * 后端现在会把死因链一起带回来（`connect: error sending request for url (…): dns error: …`），
 * 但原文对用户没有意义：这里换成一句人话 + 可展开的原始详情（`SettingsFailure`），
 * 详情里通常能看出是 DNS / 连接被拒 / 证书 / 超时。
 */
const NETWORK_FAILURE_PATTERN =
    /error sending request|error trying to connect|dns error|tcp connect error|invalid peer certificate|certificate verify|peer certificate|timed out|timeout|Network is unreachable|Connection refused|failed to lookup address/i;

function LoginBanner({ message }: { message: string }) {
    const { t } = useTranslation('mobile');
    if (NETWORK_FAILURE_PATTERN.test(message)) {
        return (
            <SettingsFailure
                message={t('login.error_network')}
                detail={message}
            />
        );
    }
    return (
        <p className="border-destructive/40 bg-destructive/10 text-destructive rounded-xl border px-3 py-2 text-sm">
            {message}
        </p>
    );
}

/**
 * 两步验证面板。
 *
 * 普通登录与「添加账号」共用同一套 UI：数据与回调由调用方传入
 * （普通登录传 `mobileAuthStore` + 主登录链；添加模式传添加 store + 独立会话命令）。
 */
function TwoFactorPanel({
    busy,
    challenge,
    error,
    keys,
    onSubmit,
    onResend,
    onCancel
}: {
    busy: boolean;
    challenge: ChallengeLike | null;
    error: string | null;
    keys: PanelKeys;
    onSubmit: (code: string, method: string) => void;
    onResend: () => void;
    onCancel: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [code, setCode] = useState('');
    const [codeError, setCodeError] = useState('');
    const [method, setMethod] = useState(challenge?.mode ?? 'totp');

    useEffect(() => {
        setMethod(challenge?.mode ?? 'totp');
        setCode('');
        setCodeError('');
    }, [challenge?.attemptId, challenge?.mode]);

    if (!challenge) {
        return null;
    }

    const methods = challenge.methods.length
        ? challenge.methods
        : [challenge.mode];
    const canResend = methods.includes('emailOtp');

    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        if (!code.trim()) {
            setCodeError(t('login.error_code_required'));
            return;
        }
        setCodeError('');
        onSubmit(code, method);
    };

    return (
        <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
            <div className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold">
                    {t(keys.twoFactorTitle)}
                </h2>
                <p className="text-muted-foreground text-sm">
                    {t(keys.twoFactorHint)}
                </p>
            </div>

            {methods.length > 1 ? (
                <div className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground text-sm font-medium">
                        {t('login.two_factor_method')}
                    </span>
                    <div className="flex flex-wrap gap-2">
                        {methods.map((candidate) => (
                            <button
                                key={candidate}
                                type="button"
                                onClick={() => setMethod(candidate)}
                                aria-pressed={method === candidate}
                                className={cn(
                                    'min-h-11 rounded-full border px-4 text-sm',
                                    method === candidate
                                        ? 'border-primary bg-primary text-primary-foreground'
                                        : 'border-border text-foreground'
                                )}
                            >
                                {t(
                                    `login.two_factor_method_${candidate}`,
                                    candidate
                                )}
                            </button>
                        ))}
                    </div>
                </div>
            ) : null}

            <MobileTextField
                label={t('login.two_factor_code')}
                value={code}
                onChange={setCode}
                placeholder={t('login.two_factor_code_placeholder')}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={12}
                error={codeError}
                autoFocus
            />

            {challenge.error ? <LoginBanner message={challenge.error} /> : null}
            {error ? <LoginBanner message={error} /> : null}

            <Button
                type="submit"
                className={TOUCH_BUTTON_CLASS}
                disabled={busy}
            >
                {busy ? (
                    <>
                        <Spinner />
                        {t(keys.twoFactorVerifying)}
                    </>
                ) : (
                    t(keys.twoFactorSubmit)
                )}
            </Button>

            <div className="flex gap-2">
                {canResend ? (
                    <Button
                        type="button"
                        variant="outline"
                        className="h-11 flex-1 rounded-xl"
                        disabled={busy}
                        onClick={onResend}
                    >
                        {t('login.two_factor_resend')}
                    </Button>
                ) : null}
                <Button
                    type="button"
                    variant="ghost"
                    className="h-11 flex-1 rounded-xl"
                    disabled={busy}
                    onClick={onCancel}
                >
                    {t('common.cancel')}
                </Button>
            </div>
        </form>
    );
}

/**
 * 设备登录面板（普通登录与「添加账号」共用同一套 UI，数据与回调由调用方传入）。
 */
function DeviceApprovalPanel({
    busy,
    approval,
    error,
    keys,
    onCancel
}: {
    busy: boolean;
    approval: DeviceApprovalLike | null;
    error: string | null;
    keys: PanelKeys;
    onCancel: () => void;
}) {
    const { t } = useTranslation('mobile');

    if (!approval) {
        return null;
    }

    const expiresAt = new Date(approval.expiresAt);
    const expiresLabel = Number.isNaN(expiresAt.getTime())
        ? ''
        : expiresAt.toLocaleTimeString();

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold">{t(keys.deviceTitle)}</h2>
                <p className="text-muted-foreground text-sm">
                    {t(keys.deviceHint)}
                </p>
            </div>

            <p className="border-border bg-muted/40 text-muted-foreground rounded-xl border px-3 py-2 text-xs break-all">
                {approval.verificationUrl}
            </p>

            <Button
                type="button"
                className={TOUCH_BUTTON_CLASS}
                onClick={() => void openExternalLink(approval.verificationUrl)}
            >
                {t(keys.openVerificationLink)}
            </Button>

            <div className="text-muted-foreground flex items-center gap-2 text-sm">
                <Spinner />
                <span>{t(keys.deviceWaiting)}</span>
            </div>
            {expiresLabel ? (
                <p className="text-muted-foreground text-xs">
                    {t(keys.deviceExpiresAt, { time: expiresLabel })}
                </p>
            ) : null}

            {error ? <LoginBanner message={error} /> : null}

            <Button
                type="button"
                variant="ghost"
                className="h-11 w-full rounded-xl"
                disabled={busy}
                onClick={onCancel}
            >
                {t(keys.deviceCancel)}
            </Button>
        </div>
    );
}

export function LoginPage() {
    const { t } = useTranslation('mobile');
    const busy = useMobileAuthStore((state) => state.busy);
    const error = useMobileAuthStore((state) => state.error);
    const bootError = useMobileAuthStore((state) => state.bootError);
    const challenge = useMobileAuthStore((state) => state.challenge);
    const deviceApproval = useMobileAuthStore((state) => state.deviceApproval);
    const savedSnapshot = useMobileAuthStore((state) => state.savedSnapshot);
    const vrcStatus = useRuntimeStore(
        useShallow((state) => ({
            status: state.vrcStatus.status,
            indicator: state.vrcStatus.indicator
        }))
    );

    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [saveCredentials, setSaveCredentials] = useState(true);
    const [formErrors, setFormErrors] = useState<{
        username?: string;
        password?: string;
    }>({});

    // 添加账号模式：只在「已登录 + 抽屉点进来」时成立（会话丢了就回到普通登录）。
    const isLoggedIn = useSessionStore((state) => state.isLoggedIn);
    const addActive = useMobileAccountAddStore((state) => state.active);
    const addMode = addActive && isLoggedIn;
    const addBusy = useMobileAccountAddStore((state) => state.busy);
    const addError = useMobileAccountAddStore((state) => state.error);
    const addChallenge = useMobileAccountAddStore((state) => state.challenge);
    const addDeviceApproval = useMobileAccountAddStore(
        (state) => state.deviceApproval
    );

    const activeBusy = addMode ? addBusy : busy;
    const activeError = addMode ? addError : error;
    const activeChallenge = addMode ? addChallenge : challenge;
    const activeDeviceApproval = addMode ? addDeviceApproval : deviceApproval;
    const panelKeys = addMode ? ADD_PANEL_KEYS : LOGIN_PANEL_KEYS;

    // 离开登录页（系统返回键 / 退出添加模式）时放弃在途的添加尝试，
    // 免得后台还挂着一个独立会话的长轮询。当前账号的会话不受影响。
    useEffect(() => {
        if (!addMode) {
            return undefined;
        }
        return () => {
            void exitMobileAccountAddMode();
        };
    }, [addMode]);

    const hostAvailable = hasTauriHost();
    const savedAccounts = savedSnapshot?.savedCredentialsList ?? [];
    const serverStatusKnown = Boolean(vrcStatus.status);
    const serverStatusLabel = serverStatusKnown
        ? vrcStatus.indicator === 'none'
            ? t('login.server_status_ok')
            : t('login.server_status_degraded')
        : t('login.server_status_unknown');
    const [statusRetrying, setStatusRetrying] = useState(false);
    // 系统 WebView 的 Chromium 主版本（读不到为 null）；低于编译目标时给一条更新提示。
    const webViewMajor = getWebViewMajorVersion();

    const retryServerStatus = () => {
        if (statusRetrying) {
            return;
        }
        setStatusRetrying(true);
        void refreshMobileVrcStatus().finally(() => setStatusRetrying(false));
    };

    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        const nextErrors: { username?: string; password?: string } = {};
        if (!username.trim()) {
            nextErrors.username = t('login.error_username_required');
        }
        if (!password) {
            nextErrors.password = t('login.error_password_required');
        }
        setFormErrors(nextErrors);
        if (nextErrors.username || nextErrors.password) {
            return;
        }
        if (addMode) {
            void startMobileAccountAddWithPassword({
                username,
                password,
                saveCredentials
            });
            return;
        }
        void loginWithPassword({ username, password, saveCredentials });
    };

    const showForm = !activeChallenge && !activeDeviceApproval;

    return (
        <div className="mobile-scroll flex h-full min-h-0 flex-1 flex-col">
            <div
                className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 pb-8"
                style={{ paddingTop: 'calc(var(--mobile-safe-top) + 2rem)' }}
            >
                <div className="flex flex-col gap-1">
                    <h1 className="text-2xl font-semibold">
                        {t(addMode ? 'accounts.add.title' : 'login.title')}
                    </h1>
                    <p className="text-muted-foreground text-sm">
                        {t(
                            addMode ? 'accounts.add.subtitle' : 'login.subtitle'
                        )}
                    </p>
                </div>

                {!hostAvailable ? (
                    <p className="border-border bg-muted/40 text-muted-foreground rounded-xl border px-3 py-2 text-xs">
                        {t('login.error_host_unavailable')}
                    </p>
                ) : null}
                {bootError && !addMode ? (
                    <LoginBanner message={bootError} />
                ) : null}

                {activeChallenge ? (
                    <TwoFactorPanel
                        busy={activeBusy}
                        challenge={activeChallenge}
                        error={activeError}
                        keys={panelKeys}
                        onSubmit={(code, method) => {
                            if (addMode) {
                                void submitMobileAccountAddTwoFactor(
                                    code,
                                    method
                                );
                                return;
                            }
                            void submitTwoFactorCode(code, method);
                        }}
                        onResend={() => {
                            if (addMode) {
                                void restartMobileAccountAddAttempt();
                                return;
                            }
                            void restartLoginAttempt();
                        }}
                        onCancel={() => {
                            if (addMode) {
                                void cancelMobileAccountAdd();
                                return;
                            }
                            void cancelActiveAttempt();
                        }}
                    />
                ) : activeDeviceApproval ? (
                    <DeviceApprovalPanel
                        busy={activeBusy}
                        approval={activeDeviceApproval}
                        error={activeError}
                        keys={panelKeys}
                        onCancel={() => {
                            if (addMode) {
                                void cancelMobileAccountAdd();
                                return;
                            }
                            void cancelActiveAttempt();
                        }}
                    />
                ) : null}

                {showForm ? (
                    <>
                        <form
                            className="flex flex-col gap-4"
                            onSubmit={handleSubmit}
                        >
                            <MobileTextField
                                label={t('login.username')}
                                value={username}
                                onChange={setUsername}
                                placeholder={t('login.username_placeholder')}
                                autoComplete="username"
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                                error={formErrors.username}
                            />
                            <MobileTextField
                                label={t('login.password')}
                                value={password}
                                onChange={setPassword}
                                type="password"
                                placeholder={t('login.password_placeholder')}
                                autoComplete="current-password"
                                error={formErrors.password}
                            />

                            <label className="flex min-h-11 items-center gap-3">
                                <input
                                    type="checkbox"
                                    checked={saveCredentials}
                                    onChange={(event) =>
                                        setSaveCredentials(event.target.checked)
                                    }
                                    className="border-input size-5 rounded"
                                />
                                <span className="text-sm">
                                    {t('login.save_credentials')}
                                </span>
                            </label>

                            {activeError ? (
                                <LoginBanner message={activeError} />
                            ) : null}

                            <Button
                                type="submit"
                                className={TOUCH_BUTTON_CLASS}
                                disabled={activeBusy}
                            >
                                {activeBusy ? (
                                    <>
                                        <Spinner />
                                        {t(
                                            addMode
                                                ? 'accounts.add.submitting'
                                                : 'login.submitting'
                                        )}
                                    </>
                                ) : (
                                    t(
                                        addMode
                                            ? 'accounts.add.submit'
                                            : 'login.submit'
                                    )
                                )}
                            </Button>
                        </form>

                        <Button
                            type="button"
                            variant="outline"
                            className={TOUCH_BUTTON_CLASS}
                            disabled={activeBusy}
                            onClick={() => {
                                if (addMode) {
                                    void startMobileAccountAddWithDevice();
                                    return;
                                }
                                void startDeviceLogin();
                            }}
                        >
                            {t(
                                addMode
                                    ? 'accounts.add.device_login'
                                    : 'login.device_login'
                            )}
                        </Button>

                        {addMode ? (
                            // 添加模式：退出即回到原状态（当前账号保持登录）。
                            <Button
                                type="button"
                                variant="ghost"
                                className={TOUCH_BUTTON_CLASS}
                                disabled={activeBusy}
                                onClick={() => void exitMobileAccountAddMode()}
                            >
                                {t('accounts.add.cancel')}
                            </Button>
                        ) : null}

                        {!addMode && savedAccounts.length ? (
                            <section className="flex flex-col gap-2">
                                <h2 className="text-muted-foreground text-sm font-medium">
                                    {t('login.saved_accounts')}
                                </h2>
                                <ul className="flex flex-col gap-2">
                                    {savedAccounts.map((entry) => (
                                        <li
                                            key={entry.user.id}
                                            className="border-border flex min-h-12 items-center gap-3 rounded-xl border px-3"
                                        >
                                            <span className="min-w-0 flex-1 truncate text-sm">
                                                {entry.user.displayName ||
                                                    entry.user.username ||
                                                    entry.user.id}
                                            </span>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                className="h-11 rounded-xl px-4"
                                                disabled={activeBusy}
                                                onClick={() =>
                                                    void loginWithSavedCredential(
                                                        entry.user.id
                                                    )
                                                }
                                            >
                                                {t('login.saved_account_login')}
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ) : null}

                        <div className="text-muted-foreground flex justify-between gap-3 text-sm">
                            <button
                                type="button"
                                className="min-h-11 underline-offset-4 hover:underline"
                                onClick={() =>
                                    void openExternalLink(links.vrchatPassword)
                                }
                            >
                                {t('login.forgot_password')}
                            </button>
                            <button
                                type="button"
                                className="min-h-11 underline-offset-4 hover:underline"
                                onClick={() =>
                                    void openExternalLink(links.vrchatRegister)
                                }
                            >
                                {t('login.register')}
                            </button>
                        </div>
                    </>
                ) : null}

                {serverStatusKnown ? (
                    <p className="text-muted-foreground mt-auto pt-4 text-center text-xs">
                        {t('login.server_status', {
                            status: serverStatusLabel
                        })}
                    </p>
                ) : (
                    // 拿不到状态（多半是连不上 status.vrchat.com）时不要只写「未知」：
                    // 给出真相 + 一个能点的重试。
                    <button
                        type="button"
                        disabled={statusRetrying}
                        onClick={retryServerStatus}
                        className="text-muted-foreground mt-auto flex min-h-11 w-full items-center justify-center pt-4 text-center text-xs disabled:opacity-60"
                    >
                        {statusRetrying
                            ? t('login.server_status_retrying')
                            : t('login.server_status_failed')}
                    </button>
                )}

                {webViewMajor !== null &&
                webViewMajor < MOBILE_WEBVIEW_TARGET_MAJOR ? (
                    // 老内核缺新接口（已用 polyfills 补齐常用的），更新 WebView 才是根治。
                    <p className="text-muted-foreground pt-1 text-center text-xs leading-relaxed">
                        {t('login.webview_old', { version: webViewMajor })}
                    </p>
                ) : null}
            </div>
        </div>
    );
}
