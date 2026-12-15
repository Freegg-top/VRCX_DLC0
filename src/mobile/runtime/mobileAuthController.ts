import { getLoginErrorMessage } from '@/services/authErrorDisplayService';
import {
    resetCurrentUserRuntimeAuth,
    setCurrentUserRuntimeAuth,
    setSignedOutSessionState,
    toAuthUserRecord
} from '@/services/authExecutionService';
import i18n from '@/services/i18nService';
import { useSessionStore } from '@/state/sessionStore';

import {
    commands,
    type AuthenticatedRuntimeSession,
    type LoginSessionStartInput,
    type LoginSessionState,
    type SavedAuthSnapshot
} from '../bindings';
import { useMobileAuthStore } from '../state/mobileAuthStore';
import {
    hydrateMobileRuntime,
    refreshMobileVrcStatus,
    startMobileRuntimeBridge
} from './mobileRuntimeBridge';

/**
 * 移动端登录控制器。
 *
 * 桌面登录链（`authExecutionService`）把 2FA 弹窗、toast、窗口闪烁、遥测都揉在
 * 一起，且直接吃桌面 bindings。手机端按触屏重做交互，因此这里只保留命令级流程，
 * 命令一律从 `@/mobile/bindings` 取：
 *
 *   appVrchatAuthSessionStart    → 账号密码 / 已存凭据 / 设备登录
 *   appVrchatAuthSessionRespond  → 提交 2FA 验证码 / 等待设备批准（长轮询）
 *   appVrchatAuthSessionCancel   → 取消当前尝试（同时用于「重发邮件验证码」）
 *   appVrchatAuthSavedSnapshotGet / appVrchatAuthSessionEnd
 *
 * 「是否已登录」由后端会话投影决定（`sessionStore`），这里不直接改它。
 */

let attemptSeq = 0;
let lastStartInput: LoginSessionStartInput | null = null;

function beginAttempt(): number {
    attemptSeq += 1;
    return attemptSeq;
}

function isCurrentAttempt(seq: number): boolean {
    return seq === attemptSeq;
}

function describeError(error: unknown): string {
    const fallback = i18n.t('mobile:login.error_unknown');
    if (error instanceof Error && error.message) {
        return i18n.t('mobile:login.error_generic', {
            message: getLoginErrorMessage(error, error.message)
        });
    }
    return i18n.t('mobile:login.error_generic', { message: fallback });
}

function describeFailure(reason: string): string {
    return i18n.t('mobile:login.error_generic', {
        message: getLoginErrorMessage(
            new Error(reason),
            reason || i18n.t('mobile:login.error_unknown')
        )
    });
}

async function refreshSavedSnapshot(): Promise<void> {
    try {
        useMobileAuthStore
            .getState()
            .setSavedSnapshot(await commands.appVrchatAuthSavedSnapshotGet());
    } catch (error) {
        console.warn('[mobile-auth] saved snapshot failed:', error);
    }
}

/**
 * 按登录结果把会话立起来（照桌面 `finalizeSuccessfulLogin` →
 * `setCurrentUserRuntimeAuth` + `bootstrapAuthenticatedSession`）。
 */
function applyAuthenticatedSession(session: AuthenticatedRuntimeSession): void {
    setCurrentUserRuntimeAuth(toAuthUserRecord(session), {
        endpoint: session.endpoint,
        websocket: session.websocket
    });
    useSessionStore.getState().setSessionState({
        isLoggedIn: true,
        isFriendsLoaded: false,
        isFavoritesLoaded: false,
        sessionPhase: 'ready'
    });
}

/**
 * 登录成功后的收尾。
 *
 * **不能只靠「再取一次后端组合快照」**：登录进行中前端处于 `authenticating` 阶段，
 * 共享的 `applyAuthenticatedSessionProjection` 在这个阶段会**故意不应用**投影
 * （它等登录流程自己收尾）。桌面是登录流程自己把 `isLoggedIn` 置真；手机端之前
 * 没做这一步，于是 2FA 走完后永远停在登录页（2026-12-14 真机实测；无 2FA 的密码
 * 登录只是因为相位还没切过去才侥幸能用）。所以这里先按登录结果立会话，再补水合。
 */
async function afterAuthenticated(
    session: AuthenticatedRuntimeSession,
    _snapshot: SavedAuthSnapshot | null | undefined
): Promise<void> {
    applyAuthenticatedSession(session);
    try {
        await hydrateMobileRuntime();
    } catch (error) {
        // 会话投影事件仍可能把会话带回来；这里只提示，不把登录判成失败。
        console.warn('[mobile-auth] runtime hydration failed:', error);
    }
    if (!useSessionStore.getState().isLoggedIn) {
        // 快照里的投影若滞后（还没带上会话），上面的水合会把刚立起来的会话打回登出；
        // 以登录结果为准再立一次。
        applyAuthenticatedSession(session);
    }
    await refreshSavedSnapshot();
}

async function handleLoginState(
    state: LoginSessionState,
    seq: number
): Promise<void> {
    if (!isCurrentAttempt(seq)) {
        return;
    }
    const store = useMobileAuthStore.getState();

    switch (state.status) {
        case 'authenticated':
            lastStartInput = null;
            store.setChallenge(null);
            store.setDeviceApproval(null);
            store.setError(null);
            await afterAuthenticated(state.session, state.snapshot);
            return;
        case 'challenge':
            store.setDeviceApproval(null);
            store.setChallenge({
                attemptId: state.attemptId,
                methods: state.methods,
                mode: state.mode,
                error: state.error
            });
            return;
        case 'deviceApproval':
            store.setChallenge(null);
            store.setDeviceApproval({
                attemptId: state.attemptId,
                verificationUrl: state.verificationUrl,
                expiresAt: state.expiresAt
            });
            void awaitDeviceApproval(state.attemptId, seq);
            return;
        case 'failed':
            store.setChallenge(null);
            store.setDeviceApproval(null);
            store.setError(describeFailure(state.reason));
            await refreshSavedSnapshot();
            return;
        case 'cancelled':
            store.resetInteraction();
            await refreshSavedSnapshot();
            return;
    }
}

/** 设备登录：respond 会一直挂到用户批准 / 过期 / 取消为止。 */
async function awaitDeviceApproval(
    attemptId: string,
    seq: number
): Promise<void> {
    try {
        const next = await commands.appVrchatAuthSessionRespond({
            attemptId,
            method: '',
            code: ''
        });
        await handleLoginState(next, seq);
    } catch (error) {
        if (isCurrentAttempt(seq)) {
            useMobileAuthStore.getState().setError(describeError(error));
        }
    }
}

async function startAttempt(input: LoginSessionStartInput): Promise<void> {
    const store = useMobileAuthStore.getState();
    const seq = beginAttempt();
    lastStartInput = input;
    store.setError(null);
    store.setChallenge(null);
    store.setDeviceApproval(null);
    store.setBusy(true);
    try {
        const state = await commands.appVrchatAuthSessionStart(input);
        await handleLoginState(state, seq);
    } catch (error) {
        if (isCurrentAttempt(seq)) {
            useMobileAuthStore.getState().setError(describeError(error));
        }
    } finally {
        if (isCurrentAttempt(seq)) {
            useMobileAuthStore.getState().setBusy(false);
        }
    }
}

export function loginWithPassword(input: {
    username: string;
    password: string;
    saveCredentials: boolean;
}): Promise<void> {
    return startAttempt({
        mode: 'basic',
        username: input.username.trim(),
        password: input.password,
        saveCredentials: input.saveCredentials
    });
}

export function loginWithSavedCredential(userId: string): Promise<void> {
    return startAttempt({ mode: 'savedCredential', userId });
}

export function startDeviceLogin(): Promise<void> {
    return startAttempt({ mode: 'device' });
}

/** 提交 2FA 验证码；`method` 为空时沿用挑战当前的方式。 */
export async function submitTwoFactorCode(
    code: string,
    method?: string
): Promise<void> {
    const store = useMobileAuthStore.getState();
    const challenge = store.challenge;
    if (!challenge) {
        return;
    }
    const seq = beginAttempt();
    store.setBusy(true);
    try {
        const next = await commands.appVrchatAuthSessionRespond({
            attemptId: challenge.attemptId,
            method: method || challenge.mode,
            code: code.trim()
        });
        await handleLoginState(next, seq);
    } catch (error) {
        if (isCurrentAttempt(seq)) {
            useMobileAuthStore.getState().setError(describeError(error));
        }
    } finally {
        if (isCurrentAttempt(seq)) {
            useMobileAuthStore.getState().setBusy(false);
        }
    }
}

/**
 * 重新发起登录尝试。
 *
 * 邮箱验证码需要一封新邮件：VRChat 只在登录挑战建立时发送，验证命令本身不会补发，
 * 因此和桌面一致走「取消 + 重新开始」。
 */
export async function restartLoginAttempt(): Promise<void> {
    const input = lastStartInput;
    if (!input) {
        return;
    }
    await cancelActiveAttempt();
    await startAttempt(input);
}

/** 取消当前登录尝试（2FA / 设备审批）。 */
export async function cancelActiveAttempt(): Promise<void> {
    const store = useMobileAuthStore.getState();
    const attemptId =
        store.challenge?.attemptId ?? store.deviceApproval?.attemptId ?? '';
    // 先让所有在途回调失效，避免迟到的结果覆盖新状态。
    beginAttempt();
    store.resetInteraction();
    if (!attemptId) {
        return;
    }
    try {
        await commands.appVrchatAuthSessionCancel({ attemptId });
    } catch (error) {
        console.debug('[mobile-auth] cancel failed:', error);
    }
    await refreshSavedSnapshot();
}

export async function logoutMobile(): Promise<void> {
    const store = useMobileAuthStore.getState();
    beginAttempt();
    lastStartInput = null;
    store.setBusy(true);
    try {
        await commands.appVrchatAuthSessionEnd({ kind: 'logout' });
    } catch (error) {
        console.warn('[mobile-auth] logout failed:', error);
    } finally {
        // 后端会推 `authenticatedSessionProjection { session: null }`，
        // 这里同步兜底，避免事件迟到时界面停在已登录态。
        resetCurrentUserRuntimeAuth();
        setSignedOutSessionState();
        store.resetInteraction();
        await refreshSavedSnapshot();
        store.setBusy(false);
    }
}

/**
 * 冷启动：订阅后端事件 → 取一次运行时组合快照（后端已有会话时直接恢复）。
 * 任何一步失败都落到登录页并带出 `bootError`，不把 App 卡在启动屏。
 */
export async function bootstrapMobileSession(): Promise<void> {
    const store = useMobileAuthStore.getState();
    if (store.previewMock) {
        // 本地视觉自检：假数据已经就位，不碰后端。
        store.setBooting(false, null);
        return;
    }
    store.setBooting(true, null);
    let bootError: string | null = null;
    try {
        await startMobileRuntimeBridge();
        try {
            await hydrateMobileRuntime();
        } catch (error) {
            console.warn('[mobile-auth] bootstrap hydration failed:', error);
            bootError = describeError(error);
        }
        await refreshSavedSnapshot();
        void refreshMobileVrcStatus();
    } catch (error) {
        bootError = describeError(error);
    } finally {
        useMobileAuthStore.getState().setBooting(false, bootError);
    }
}
