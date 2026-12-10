import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { ACCOUNT_ADDED_FADE_MS } from '@/components/accounts/accountAddedFade';
import {
    cancelAccountAdd,
    pollAccountAddDeviceCode,
    resolveAccountAddTwoFactorKind,
    startAccountAdd,
    verifyAccountAddTwoFactor,
    type AccountAddTwoFactorKind,
    type AddAccountState,
    type AddedAccount,
    type SavedAuthSnapshot
} from '@/services/accountAddService';
import { writeAccountRealtimeEnabled } from '@/services/accountRealtimeService';
import { reloadAccountRegistry } from '@/services/accountRegistryService';
import { getLoginErrorMessage } from '@/services/authErrorDisplayService';
import { restoreRemovedAccount } from '@/services/removedAccountsService';
import { toast } from '@/services/toastService';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useModalStore } from '@/state/modalStore';

export type AddAccountTab = 'password' | 'qr';

/** 终步（账号已添加）的在线 / 离线选择。 */
export type AddAccountFinalChoice = 'online' | 'offline';

type AddAccountFieldErrors = {
    username: string;
    password: string;
};

type AddAccountChallenge = {
    attemptId: string;
    /** 提交验证码时使用的 method：`twoFactorRequired.methods` 的首个可用项。 */
    method: string;
    /** 文案种类：由 method 归一（totp / emailOtp）。 */
    kind: AccountAddTwoFactorKind;
};

type AddAccountDevicePending = {
    attemptId: string;
    verificationUrl: string;
    expiresAt: number;
};

/** 终步待确认的添加结果（账号已在 Rust 侧落库，只差在线 / 离线选择）。 */
type AddAccountFinalStep = {
    account: AddedAccount;
    snapshot: SavedAuthSnapshot;
};

const CODE_PATTERN = /^\d{6}$/;
const FADE_CLEAR_BUFFER_MS = 120;
/** 失败兜底文案：按阶段区分（密码 / 验证码 / 扫码）。 */
const PASSWORD_ERROR_KEY = 'accounts.add.error.login_failed';
const CODE_ERROR_KEY = 'accounts.add.error.code_invalid';
const DEVICE_ERROR_KEY = 'accounts.add.error.device_failed';

/**
 * 「添加账号」对话框的表单级控制器。
 *
 * 刻意不复用登录页的 useLoginPageState：那里面绑着已保存账号列表、代理设置、
 * 语言切换、备份恢复等页面级职责，搬进 shell 级对话框代价远大于收益。
 * 这里只保留对话框需要的最小流程：发起登录 →（必要时）原地 2FA → 成功/失败。
 */
export function useAddAccountController() {
    const { t } = useTranslation();
    const open = useAccountAddDialogStore((state) => state.open);
    const setOpen = useAccountAddDialogStore((state) => state.setOpen);
    /** 预填目标（重新登录）：用户名锁定 + 顶部文案切换由它驱动。 */
    const prefill = useAccountAddDialogStore((state) => state.prefill);
    const markAccountAdded = useAccountAddDialogStore(
        (state) => state.markAccountAdded
    );
    const clearRecentlyAdded = useAccountAddDialogStore(
        (state) => state.clearRecentlyAdded
    );
    // 用户视角的账号列表：输入期提示「该账号已在列表中」与成功后的文案分流都用它。
    const registryAccounts = useAccountRegistryStore((state) => state.accounts);

    const [tab, setTab] = useState<AddAccountTab>('password');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [saveCredentials, setSaveCredentials] = useState(true);
    const [fieldErrors, setFieldErrors] = useState<AddAccountFieldErrors>({
        username: '',
        password: ''
    });
    const [error, setError] = useState('');
    const [challenge, setChallenge] = useState<AddAccountChallenge | null>(
        null
    );
    const [code, setCode] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [devicePending, setDevicePending] =
        useState<AddAccountDevicePending | null>(null);
    /**
     * 终步（账号已添加）：登录成功后先让用户选在线 / 离线，再走收尾。
     * 预填（重新登录）流程不进入这一步 —— 账号已存在，有自己的在线开关。
     */
    const [finalStep, setFinalStep] = useState<AddAccountFinalStep | null>(
        null
    );
    const [finalChoice, setFinalChoice] =
        useState<AddAccountFinalChoice>('online');

    // 每次发起/取消都会推进 runId：过期的异步结果直接丢弃，避免关窗后写状态。
    const runIdRef = useRef(0);
    const attemptIdRef = useRef<string | null>(null);
    const fadeTimerRef = useRef<number | null>(null);
    const confirmingFinalRef = useRef(false);

    /**
     * 输入的用户名是否已经命中列表里的账号。
     *
     * 登录前就能比对，因此可以提前告知「继续将刷新其凭据」而不阻止添加。
     * 注意：VRChat 也接受邮箱登录，邮箱与列表里的用户名对不上时不会提示。
     */
    const existingAccount = useMemo(() => {
        const candidate = username.trim().toLowerCase();
        if (!candidate) {
            return false;
        }
        return registryAccounts.some(
            (account) => account.username.trim().toLowerCase() === candidate
        );
    }, [registryAccounts, username]);

    const reset = useCallback(() => {
        runIdRef.current += 1;
        attemptIdRef.current = null;
        // 预填打开（重新登录）：用户名带初始值并锁定；常规打开预填为 null。
        const prefill = useAccountAddDialogStore.getState().prefill;
        setTab('password');
        setUsername(prefill?.username ?? '');
        setPassword('');
        setSaveCredentials(true);
        setFieldErrors({ username: '', password: '' });
        setError('');
        setChallenge(null);
        setCode('');
        setSubmitting(false);
        setDevicePending(null);
        setFinalStep(null);
        setFinalChoice('online');
    }, []);

    useEffect(() => {
        if (open) {
            reset();
        }
    }, [open, prefill, reset]);

    /**
     * 放弃 Rust 侧的尝试：界面已经回到可交互态，这里只负责让在途请求/长轮询收尾，
     * 失败不影响用户继续操作。
     */
    const cancelOnHost = useCallback(async (attemptId: string | null) => {
        if (!attemptId) {
            return;
        }
        try {
            await cancelAccountAdd(attemptId);
        } catch (cancelError) {
            console.warn(
                'Failed to cancel the add-account attempt:',
                cancelError
            );
        }
    }, []);

    useEffect(() => {
        return () => {
            if (fadeTimerRef.current !== null) {
                window.clearTimeout(fadeTimerRef.current);
            }
            // 卸载时放弃在途尝试，避免 Rust 侧继续挂着长轮询。
            void cancelOnHost(attemptIdRef.current);
        };
    }, [cancelOnHost]);

    const busy = submitting || challenge !== null || devicePending !== null;

    /** 已知 VRChat 原文走登录页同一套文案映射，其余按阶段给本地化兜底。 */
    const describeReason = useCallback(
        (reason: string, fallbackKey: string) => {
            const mapped = getLoginErrorMessage(new Error(reason), '');
            return mapped && mapped !== reason ? mapped : t(fallbackKey);
        },
        [t]
    );

    const describeFailure = useCallback(
        (
            state: Extract<AddAccountState, { status: 'failed' }>,
            fallbackKey: string
        ) => {
            if (state.kind === 'deviceCodeExpired') {
                return t('accounts.add.error.expired');
            }
            return describeReason(state.reason, fallbackKey);
        },
        [describeReason, t]
    );

    const completeSuccess = useCallback(
        async (account: AddedAccount, snapshot: SavedAuthSnapshot) => {
            const userId = account.user.id;
            // 添加前列表里就有这个账号 → 文案走「已更新」；两种情况都重载 + 淡入，
            // 因为重复添加会刷新该账号的凭据，列表与头像需要跟着更新。
            // （成功状态里的 snapshot 是添加之后的权威结果，必然包含刚加入的账号，
            //   不能拿来判断「是否重复添加」。）
            const alreadyListed = Boolean(
                useAccountRegistryStore.getState().accountsById[userId]
            );
            // 展示资料以 Rust 快照里的凭据条目为准，缺失时回落命令返回的账号概要。
            const saved = snapshot.savedCredentialsList.find(
                (entry) => entry.user?.id === userId
            );
            const user = saved?.user ?? account.user;
            const name = user.displayName || user.username || userId;
            attemptIdRef.current = null;
            // 设计稿顺序：先关对话框 → 账号区插入新头像 → toast。
            setOpen(false);
            markAccountAdded(userId);
            // 重新添加一个曾被「从列表移除」的账号 = 恢复显示：凭据已由登录重建，
            // 这里把 id 从移除名单里摘掉（必须早于重载，否则它会被继续过滤掉）。
            try {
                await restoreRemovedAccount(userId);
            } catch (restoreError) {
                console.warn(
                    'Failed to clear the removed account flag:',
                    restoreError
                );
            }
            try {
                await reloadAccountRegistry();
            } catch (reloadError) {
                // 注册表刷新失败只影响列表展示，不影响「已添加」的结果。
                console.warn(
                    'Failed to reload the account registry after adding an account:',
                    reloadError
                );
            }
            toast.add({
                type: alreadyListed ? 'info' : 'success',
                title: t(
                    alreadyListed
                        ? 'accounts.add.toast.updated'
                        : 'accounts.add.toast.added',
                    { name }
                )
            });
            if (fadeTimerRef.current !== null) {
                window.clearTimeout(fadeTimerRef.current);
            }
            fadeTimerRef.current = window.setTimeout(() => {
                fadeTimerRef.current = null;
                clearRecentlyAdded();
            }, ACCOUNT_ADDED_FADE_MS + FADE_CLEAR_BUFFER_MS);
        },
        [clearRecentlyAdded, markAccountAdded, setOpen, t]
    );

    /**
     * 终步确认：按选择决定是否把新账号切成离线，然后走原收尾链。
     *
     * - 选「在线」：什么都不写 —— 后端默认在线，且登录成功时已恢复通道；
     * - 选「离线」：显式写一次开关 false。写失败只弹 toast，不阻塞关窗：
     *   账号已经添加成功，用户之后还能从账号右键菜单改回在线。
     */
    const confirmFinalStep = useCallback(async () => {
        const pending = finalStep;
        if (!pending || confirmingFinalRef.current) {
            return;
        }
        confirmingFinalRef.current = true;
        const userId = pending.account.user.id;
        setSubmitting(true);
        try {
            if (finalChoice === 'offline') {
                try {
                    const saved = await writeAccountRealtimeEnabled(
                        userId,
                        false
                    );
                    useAccountRealtimeStore
                        .getState()
                        .setEnabled(userId, saved);
                } catch (offlineError) {
                    console.warn(
                        'Failed to take the new account offline:',
                        offlineError
                    );
                    toast.add({
                        type: 'error',
                        title: t('accounts.add.final_step.offline_failed')
                    });
                }
            }
            await completeSuccess(pending.account, pending.snapshot);
        } finally {
            confirmingFinalRef.current = false;
            setSubmitting(false);
            setFinalStep(null);
            setFinalChoice('online');
        }
    }, [completeSuccess, finalChoice, finalStep, t]);

    const applyState = useCallback(
        async (state: AddAccountState, fallbackKey: string) => {
            if (state.status === 'deviceCode') {
                // 仍待批准（只会出现在长轮询里）：刷新二维码信息，由调用方继续轮询。
                attemptIdRef.current = state.attemptId;
                setDevicePending({
                    attemptId: state.attemptId,
                    verificationUrl: state.verificationUrl,
                    expiresAt: state.expiresAt
                });
                return;
            }
            if (state.status === 'twoFactorRequired') {
                // 进入 2FA 前先收掉扫码等待态，避免过期定时器把 2FA 尝试取消掉。
                setDevicePending(null);
                const method = state.methods[0];
                if (!method) {
                    // Rust 没给出任何可用方式：直接行内报错，避免提交空 method 卡死。
                    setChallenge(null);
                    setCode('');
                    setError(
                        describeReason(
                            '2FA is required but no supported method was returned.',
                            PASSWORD_ERROR_KEY
                        )
                    );
                    return;
                }
                attemptIdRef.current = state.attemptId;
                setChallenge({
                    attemptId: state.attemptId,
                    method,
                    kind: resolveAccountAddTwoFactorKind(method)
                });
                setCode('');
                // 验证码错误时 Rust 会带着 error 回到本状态，供用户原地重试。
                setError(
                    state.error
                        ? describeReason(state.error, CODE_ERROR_KEY)
                        : ''
                );
                return;
            }
            if (state.status === 'success') {
                setChallenge(null);
                setDevicePending(null);
                // 预填（重新登录）：账号已存在且自带在线开关，直接收尾。
                if (useAccountAddDialogStore.getState().prefill) {
                    await completeSuccess(state.account, state.snapshot);
                    return;
                }
                // 新账号：先让用户选在线 / 离线，再收尾（原地切换，不弹新窗口）。
                setFinalStep({
                    account: state.account,
                    snapshot: state.snapshot
                });
                setFinalChoice('online');
                return;
            }
            if (state.status === 'cancelled') {
                // 尝试被取消（主动取消 / 被新尝试取代）：回到可交互的表单态。
                setChallenge(null);
                setDevicePending(null);
                setCode('');
                return;
            }
            // failed 是终态：Rust 已清空隔离 cookie、尝试不可继续，
            // 回到表单并给行内错误，避免停在无法重试的 2FA 视图里。
            setChallenge(null);
            setDevicePending(null);
            setCode('');
            setError(describeFailure(state, fallbackKey));
        },
        [completeSuccess, describeFailure, describeReason]
    );

    const submitPassword = useCallback(
        async (event?: FormEvent<HTMLFormElement>) => {
            event?.preventDefault();
            if (busy) {
                return;
            }

            const nextErrors: AddAccountFieldErrors = {
                username: username.trim()
                    ? ''
                    : t('accounts.add.validation.username_required'),
                password: password
                    ? ''
                    : t('accounts.add.validation.password_required')
            };
            setFieldErrors(nextErrors);
            if (nextErrors.username || nextErrors.password) {
                return;
            }

            runIdRef.current += 1;
            const runId = runIdRef.current;
            setError('');
            setSubmitting(true);
            try {
                const state = await startAccountAdd({
                    method: 'password',
                    username,
                    password,
                    saveCredentials
                });
                if (runIdRef.current !== runId) {
                    return;
                }
                await applyState(state, PASSWORD_ERROR_KEY);
            } catch (submitError) {
                if (runIdRef.current !== runId) {
                    return;
                }
                setError(
                    describeReason(
                        submitError instanceof Error ? submitError.message : '',
                        PASSWORD_ERROR_KEY
                    )
                );
            } finally {
                if (runIdRef.current === runId) {
                    setSubmitting(false);
                }
            }
        },
        [
            applyState,
            busy,
            describeReason,
            password,
            saveCredentials,
            t,
            username
        ]
    );

    /**
     * 扫码流程：start 立即返回 deviceCode（二维码 + 过期时间）→ 展示二维码 →
     * `pollAccountAddDeviceCode` 阻塞长轮询到批准 / 过期 / 拒绝。
     * 轮询期间用户取消时由 `cancelOnHost` 通知 Rust，长轮询会以 cancelled 收尾。
     */
    const startQr = useCallback(async () => {
        if (busy) {
            return;
        }

        runIdRef.current += 1;
        const runId = runIdRef.current;
        setError('');
        setDevicePending(null);
        setSubmitting(true);
        try {
            const started = await startAccountAdd({ method: 'deviceCode' });
            if (runIdRef.current !== runId) {
                return;
            }
            if (started.status !== 'deviceCode') {
                await applyState(started, DEVICE_ERROR_KEY);
                return;
            }
            attemptIdRef.current = started.attemptId;
            setDevicePending({
                attemptId: started.attemptId,
                verificationUrl: started.verificationUrl,
                expiresAt: started.expiresAt
            });

            let state = await pollAccountAddDeviceCode(started.attemptId);
            // Rust 若返回新的 deviceCode（尝试被换成新的二维码），刷新后继续轮询，
            // 避免界面停在过期的二维码上。
            while (
                state.status === 'deviceCode' &&
                runIdRef.current === runId
            ) {
                attemptIdRef.current = state.attemptId;
                setDevicePending({
                    attemptId: state.attemptId,
                    verificationUrl: state.verificationUrl,
                    expiresAt: state.expiresAt
                });
                state = await pollAccountAddDeviceCode(state.attemptId);
            }
            if (runIdRef.current !== runId) {
                return;
            }
            await applyState(state, DEVICE_ERROR_KEY);
        } catch (startError) {
            if (runIdRef.current !== runId) {
                return;
            }
            setDevicePending(null);
            setError(
                describeReason(
                    startError instanceof Error ? startError.message : '',
                    DEVICE_ERROR_KEY
                )
            );
        } finally {
            if (runIdRef.current === runId) {
                setSubmitting(false);
            }
        }
    }, [applyState, busy, describeReason]);

    const verifyCode = useCallback(
        async (value?: string) => {
            if (!challenge || submitting) {
                return;
            }
            const candidate = (value ?? code).trim();
            if (!CODE_PATTERN.test(candidate)) {
                setError(t('accounts.add.validation.code_invalid'));
                return;
            }

            runIdRef.current += 1;
            const runId = runIdRef.current;
            setError('');
            setSubmitting(true);
            try {
                const state = await verifyAccountAddTwoFactor({
                    attemptId: challenge.attemptId,
                    method: challenge.method,
                    code: candidate
                });
                if (runIdRef.current !== runId) {
                    return;
                }
                await applyState(state, CODE_ERROR_KEY);
            } catch (verifyError) {
                if (runIdRef.current !== runId) {
                    return;
                }
                setError(
                    describeReason(
                        verifyError instanceof Error ? verifyError.message : '',
                        CODE_ERROR_KEY
                    )
                );
            } finally {
                if (runIdRef.current === runId) {
                    setSubmitting(false);
                }
            }
        },
        [applyState, challenge, code, describeReason, submitting, t]
    );

    /** 放弃当前登录流程，回到表单（2FA 视图的「返回」与扫码失败后的重试前都走这里）。 */
    const cancelAttempt = useCallback(async () => {
        const attemptId = attemptIdRef.current;
        runIdRef.current += 1;
        attemptIdRef.current = null;
        setChallenge(null);
        setCode('');
        setDevicePending(null);
        setSubmitting(false);
        setError('');
        await cancelOnHost(attemptId);
    }, [cancelOnHost]);

    const closeNow = useCallback(() => {
        const attemptId = attemptIdRef.current;
        attemptIdRef.current = null;
        setOpen(false);
        void cancelOnHost(attemptId);
        reset();
    }, [cancelOnHost, reset, setOpen]);

    /** 关闭请求：登录流程进行中需要用户确认。 */
    const requestClose = useCallback(async () => {
        if (finalStep) {
            // 账号已经在 Rust 侧添加成功：关窗等同确认当前选择，
            // 不能把「已添加但没写移除名单 / 没重载注册表」丢在半路。
            await confirmFinalStep();
            return;
        }
        if (!busy) {
            closeNow();
            return;
        }
        const result = await useModalStore.getState().confirm({
            title: t('accounts.add.confirm_cancel.title'),
            description: t('accounts.add.confirm_cancel.description'),
            confirmText: t('accounts.add.confirm_cancel.confirm'),
            cancelText: t('accounts.add.confirm_cancel.cancel')
        });
        if (!result.ok) {
            return;
        }
        closeNow();
    }, [busy, closeNow, confirmFinalStep, finalStep, t]);

    const selectTab = useCallback(
        (next: AddAccountTab) => {
            if (busy || next === tab) {
                return;
            }
            setTab(next);
            setError('');
            if (next === 'qr') {
                void startQr();
            }
        },
        [busy, startQr, tab]
    );

    // 二维码过期后 Rust 侧的长轮询会返回 deviceCodeExpired；这里提前把界面切回
    // 可重试状态，并取消尝试，避免长轮询一直挂着。
    useEffect(() => {
        if (!devicePending) {
            return;
        }
        const expire = () => {
            const attemptId = attemptIdRef.current;
            runIdRef.current += 1;
            attemptIdRef.current = null;
            setDevicePending(null);
            setSubmitting(false);
            setError(t('accounts.add.error.expired'));
            void cancelOnHost(attemptId);
        };
        const remaining = devicePending.expiresAt - Date.now();
        if (remaining <= 0) {
            expire();
            return;
        }
        const timer = window.setTimeout(expire, remaining);
        return () => window.clearTimeout(timer);
    }, [cancelOnHost, devicePending, t]);

    const updateUsername = useCallback((value: string) => {
        setUsername(value);
        setFieldErrors((current) =>
            current.username ? { ...current, username: '' } : current
        );
    }, []);

    const updatePassword = useCallback((value: string) => {
        setPassword(value);
        setFieldErrors((current) =>
            current.password ? { ...current, password: '' } : current
        );
    }, []);

    return {
        open,
        tab,
        busy,
        submitting,
        error,
        /**
         * 预填目标（重新登录）：非 null 时用户名锁定、顶部文案改为
         * 「正在刷新 {name} 的凭据。当前会话不受影响。」
         */
        prefill,
        form: {
            username,
            password,
            saveCredentials,
            fieldErrors,
            /** 输入的用户名已命中列表里的账号：提示会刷新凭据，但不阻止添加。 */
            existingAccount,
            setUsername: updateUsername,
            setPassword: updatePassword,
            setSaveCredentials,
            submit: submitPassword
        },
        challenge: {
            pending: challenge,
            code,
            setCode,
            verify: verifyCode,
            back: cancelAttempt
        },
        qr: {
            pending: devicePending,
            retry: startQr
        },
        /**
         * 终步（账号已添加）：登录成功后原地切换到在线 / 离线选择。
         * 预填（重新登录）流程不会出现这一步。
         */
        finalStep: {
            pending: finalStep !== null,
            choice: finalChoice,
            setChoice: setFinalChoice,
            confirm: confirmFinalStep
        },
        selectTab,
        requestClose
    };
}
