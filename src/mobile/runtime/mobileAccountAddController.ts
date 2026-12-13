import { getLoginErrorMessage } from '@/services/authErrorDisplayService';
import i18n from '@/services/i18nService';

import {
    commands,
    type AddAccountStartInput,
    type AddAccountState
} from '../bindings';
import { useMobileAccountAddStore } from '../state/mobileAccountAddStore';
import { useMobileAuthStore } from '../state/mobileAuthStore';
import { hydrateMobileAccountScope } from './mobileAccountScopeController';

/**
 * 「添加账号」控制器。
 *
 * 走**独立会话**的命令面（与主登录链 `app__vrchat_auth_session_*` 完全分开）：
 * - `app__account_add_start`（账号密码 / 设备登录）；
 * - `app__account_add_verify_2fa`（需要 2FA 时）；
 * - `app__account_add_device_poll`（设备登录的阻塞长轮询）；
 * - `app__account_add_cancel`（取消在途尝试）。
 *
 * 后端跑在隔离 cookie jar 的客户端上：**不结束、不切换当前活跃会话**
 * （WS / 实时 / 后台 tick 全程不受影响）。所有成功 / 失败都通过 `AddAccountState`
 * 返回，只有命令本身出错才会抛。
 *
 * 添加成功后：刷新已存凭据快照 + 账号范围水合（新账号出现在切换抽屉里），
 * 退出添加模式；**聚焦状态保持不变**（不会自动聚焦到新账号）。
 *
 * 普通登录链路（`mobileAuthController`）一行未改。
 */

let attemptSeq = 0;
let lastStartInput: AddAccountStartInput | null = null;

function beginAttempt(): number {
    attemptSeq += 1;
    return attemptSeq;
}

function isCurrentAttempt(seq: number): boolean {
    return seq === attemptSeq;
}

function describeFailure(reason: string): string {
    return i18n.t('mobile:accounts.add.error_generic', {
        message: getLoginErrorMessage(
            new Error(reason),
            reason || i18n.t('mobile:login.error_unknown')
        )
    });
}

function describeError(error: unknown): string {
    const fallback = i18n.t('mobile:login.error_unknown');
    if (error instanceof Error && error.message) {
        return i18n.t('mobile:accounts.add.error_generic', {
            message: getLoginErrorMessage(error, error.message)
        });
    }
    return i18n.t('mobile:accounts.add.error_generic', { message: fallback });
}

/** 添加成功后的收尾：刷新凭据快照与账号范围，退出添加模式。 */
async function afterAccountAdded(
    state: Extract<AddAccountState, { status: 'success' }>
): Promise<void> {
    lastStartInput = null;
    const store = useMobileAccountAddStore.getState();
    store.resetInteraction();
    // 退出添加模式：会话门卫把用户送回原页面（当前账号仍然登录）。
    store.setActive(false);
    useMobileAuthStore.getState().setSavedSnapshot(state.snapshot);
    try {
        await hydrateMobileAccountScope();
    } catch (error) {
        // 范围水合失败不影响当前会话；抽屉打开时会再水合一次。
        console.warn('[mobile-account-add] scope hydrate failed:', error);
    }
}

async function handleState(state: AddAccountState, seq: number): Promise<void> {
    if (!isCurrentAttempt(seq)) {
        return;
    }
    const store = useMobileAccountAddStore.getState();
    switch (state.status) {
        case 'success':
            await afterAccountAdded(state);
            return;
        case 'twoFactorRequired':
            store.setDeviceApproval(null);
            store.setChallenge({
                attemptId: state.attemptId,
                methods: state.methods,
                mode: state.mode,
                error: state.error
            });
            return;
        case 'deviceCode':
            store.setChallenge(null);
            store.setDeviceApproval({
                attemptId: state.attemptId,
                verificationUrl: state.verificationUrl,
                expiresAt: state.expiresAt
            });
            void pollDevice(state.attemptId, seq);
            return;
        case 'failed':
            // 干净收尾这次尝试（挑战 / 设备审批都清掉），添加模式保持——用户可以改密码重试或取消。
            store.setChallenge(null);
            store.setDeviceApproval(null);
            store.setError(describeFailure(state.reason));
            return;
        case 'cancelled':
            store.resetInteraction();
            return;
    }
}

/** 设备登录：poll 会一直挂到用户批准 / 过期 / 取消为止。 */
async function pollDevice(attemptId: string, seq: number): Promise<void> {
    try {
        await handleState(
            await commands.appAccountAddDevicePoll({ attemptId }),
            seq
        );
    } catch (error) {
        if (isCurrentAttempt(seq)) {
            useMobileAccountAddStore.getState().setError(describeError(error));
        }
    } finally {
        if (isCurrentAttempt(seq)) {
            useMobileAccountAddStore.getState().setBusy(false);
        }
    }
}

async function startAttempt(input: AddAccountStartInput): Promise<void> {
    const store = useMobileAccountAddStore.getState();
    const seq = beginAttempt();
    lastStartInput = input;
    store.setError(null);
    store.setChallenge(null);
    store.setDeviceApproval(null);
    store.setBusy(true);
    try {
        await handleState(await commands.appAccountAddStart(input), seq);
    } catch (error) {
        if (isCurrentAttempt(seq)) {
            store.setError(describeError(error));
        }
    } finally {
        if (isCurrentAttempt(seq)) {
            store.setBusy(false);
        }
    }
}

/** 进入添加账号模式（从账号切换抽屉进来）。 */
export function enterMobileAccountAddMode(): void {
    const store = useMobileAccountAddStore.getState();
    store.reset();
    store.setActive(true);
}

/** 账号密码方式添加账号。 */
export function startMobileAccountAddWithPassword(input: {
    username: string;
    password: string;
    saveCredentials: boolean;
}): Promise<void> {
    return startAttempt({
        method: 'password',
        username: input.username.trim(),
        password: input.password,
        saveCredentials: input.saveCredentials
    });
}

/** 设备登录方式添加账号。 */
export function startMobileAccountAddWithDevice(): Promise<void> {
    return startAttempt({ method: 'deviceCode' });
}

/** 提交 2FA 验证码；`method` 为空时沿用挑战当前的方式。 */
export async function submitMobileAccountAddTwoFactor(
    code: string,
    method?: string
): Promise<void> {
    const store = useMobileAccountAddStore.getState();
    const challenge = store.challenge;
    if (!challenge) {
        return;
    }
    const seq = beginAttempt();
    store.setBusy(true);
    try {
        await handleState(
            await commands.appAccountAddVerify2fa({
                attemptId: challenge.attemptId,
                method: method || challenge.mode,
                code: code.trim()
            }),
            seq
        );
    } catch (error) {
        if (isCurrentAttempt(seq)) {
            store.setError(describeError(error));
        }
    } finally {
        if (isCurrentAttempt(seq)) {
            store.setBusy(false);
        }
    }
}

/** 取消在途的添加尝试（不退出添加模式）。 */
export async function cancelMobileAccountAdd(): Promise<void> {
    const store = useMobileAccountAddStore.getState();
    const attemptId =
        store.challenge?.attemptId ?? store.deviceApproval?.attemptId ?? '';
    // 先让所有在途回调失效，避免迟到的结果覆盖新状态。
    beginAttempt();
    store.resetInteraction();
    if (!attemptId) {
        return;
    }
    try {
        await commands.appAccountAddCancel({ attemptId });
    } catch (error) {
        console.debug('[mobile-account-add] cancel failed:', error);
    }
}

/**
 * 重新发起添加尝试（邮箱验证码需要一封新邮件：VRChat 只在挑战建立时发送）。
 * 与普通登录一致走「取消 + 重新开始」。
 */
export async function restartMobileAccountAddAttempt(): Promise<void> {
    const input = lastStartInput;
    if (!input) {
        return;
    }
    await cancelMobileAccountAdd();
    await startAttempt(input);
}

/** 退出添加模式：取消在途尝试，回到原状态（当前账号保持登录）。 */
export async function exitMobileAccountAddMode(): Promise<void> {
    await cancelMobileAccountAdd();
    useMobileAccountAddStore.getState().setActive(false);
}
