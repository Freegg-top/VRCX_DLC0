import {
    commands,
    type AuthenticatedRuntimeSession
} from '@/platform/tauri/bindings';
import { PlatformCommandError } from '@/platform/tauri/errors';
import { isDemoAccountUserId } from '@/shared/accounts/demoAccount';
import { isRecord } from '@/shared/utils/record';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { reloadAccountRegistry } from './accountRegistryService';
import {
    beginAuthAttempt,
    ensureCurrentAuthAttempt,
    isAuthAttemptSupersededError,
    type AuthAttempt
} from './authAttempt';
import {
    replayDeferredAuthenticatedRuntimePhaseSnapshots,
    resetAuthenticatedRuntimeMirror
} from './authenticatedRuntimeService';
import {
    logoutFromReactShell,
    logoutWithoutConfirmation,
    resetAccountState,
    resetCurrentUserRuntimeAuth,
    setCurrentUserRuntimeAuth,
    setSignedOutSessionState,
    toAuthUserRecord
} from './authExecutionService';
import { refreshSavedAuthSnapshot } from './authSnapshotService';
import { bootstrapFriendRoster } from './friendBootstrapService';
import i18n from './i18nService';
import { resetBackendRealtimeProjectionState } from './runtime-event-bridge/backendRealtimeProjection';
import { refreshRuntimeSessionState } from './runtimeSessionStateService';
import { bootstrapAuthenticatedSession } from './sessionBootstrapService';
import { toast } from './toastService';
import { loadVrchatConfigSnapshot } from './vrchatConfigService';

/**
 * 示例账号（demo account）的会话入口。
 *
 * 示例数据与会话由 Rust 端 `app__demo_account_enter` / `app__demo_account_exit`
 * 负责（注册示例账号、写入示例好友 / 动态 / 活动、切换内部会话）。前端只做两件事：
 * 1. 调用命令，并把返回当「成功 / 失败」处理（失败提示「示例账号暂时无法启动」+ 后端原因）；
 * 2. 成功后把前端会话状态切到与登录成功一致（`sessionPhase = ready` /
 *    `isLoggedIn = true` / 当前用户 = 示例账号），但**不**连接 VRChat 实时通道。
 *
 * 示例账号没有真实 VRChat 会话：后端会话投影置空 / 实时通道断开都不算「登录失效」，
 * 相关判定在 backendRuntimeSessionResumeService / authSessionRecoveryService 里
 * 对示例账号做了豁免（见各自注释）。
 */

const TAURI_COMMAND_FAILURE_PREFIX = /^Tauri command failed:\s*\S+:\s*/;

/** 从命令错误里取用户可读的后端原因（去掉平台层拼上的命令前缀）。 */
function commandErrorDetail(error: unknown): string {
    if (error instanceof PlatformCommandError) {
        const cause = error.cause;
        if (isRecord(cause) && typeof cause.message === 'string') {
            const text = cause.message.trim();
            if (text) {
                return text;
            }
        }
    }
    const raw =
        typeof error === 'string'
            ? error
            : error instanceof Error
              ? error.message
              : String(error ?? '');
    const trimmed = raw.trim();
    if (!trimmed) {
        return '';
    }
    return trimmed.replace(TAURI_COMMAND_FAILURE_PREFIX, '').trim() || trimmed;
}

function reportFailure(error: unknown, title: string): void {
    const detail = commandErrorDetail(error);
    toast.add({
        type: 'error',
        title,
        description: detail || undefined
    });
}

/** 当前是否处于示例账号会话（同步判定）。 */
export function isDemoAccountActive(): boolean {
    return isDemoAccountUserId(useRuntimeStore.getState().auth.currentUserId);
}

/**
 * 把前端会话切到示例账号（与登录成功后一致的「已登录 / 就绪」观感）。
 *
 * 当前用户、接口地址、实时通道地址都用 Rust 端返回的会话（`session.currentUser`
 * 是完整的示例用户信息，带 `friends` / `onlineFriends` / `offlineFriends` 名单）：
 * 好友列表的加载命令按这三个名单整理名册，只传编号和昵称会得到不完整的名册。
 */
export async function enterDemoAccount(): Promise<void> {
    // 先登记这次登录尝试：等待命令期间如果用户换成了别的账号，迟到的示例会话结果会被作废。
    const attempt = beginAuthAttempt();
    const state = await commands.appDemoAccountEnter();
    // 后端在示例会话建立失败时返回 failed（而不是抛错），这里要当成失败处理
    if (state.status !== 'authenticated') {
        throw new Error(
            state.status === 'failed'
                ? state.reason
                : `Demo account session was not established (status: ${state.status}).`
        );
    }
    await applyDemoSession(state.session, attempt);
}

async function applyDemoSession(
    session: AuthenticatedRuntimeSession,
    attempt: AuthAttempt
): Promise<void> {
    ensureCurrentAuthAttempt(attempt);
    const user = toAuthUserRecord(session);
    // 从真实账号切过来时先清掉上一会话的界面态（与 executeLoginAttempt 一致）。
    if (useRuntimeStore.getState().auth.currentUserId) {
        resetAccountState();
    }
    useAccountAddDialogStore.getState().setOpen(false);
    useAccountScopeStore.getState().restoreMergedView();
    resetAuthenticatedRuntimeMirror();
    resetBackendRealtimeProjectionState();
    setCurrentUserRuntimeAuth(user, {
        endpoint: session.endpoint,
        websocket: session.websocket
    });
    useRuntimeStore
        .getState()
        .setStartupTask('auth', 'completed', 'Entered the demo account.');
    try {
        await bootstrapAuthenticatedSession(user, attempt);
    } catch (error) {
        if (!isAuthAttemptSupersededError(error)) {
            console.warn(
                'Failed to bootstrap the demo account session:',
                error
            );
        }
    }
    await Promise.all([
        refreshSavedAuthSnapshot().catch((error: unknown) => {
            console.warn(
                'Failed to refresh the saved auth snapshot for the demo account:',
                error
            );
        }),
        loadVrchatConfigSnapshot().catch((error: unknown) => {
            console.warn(
                'Failed to load the VRChat config snapshot for the demo account:',
                error
            );
        }),
        reloadAccountRegistry().catch((error: unknown) => {
            console.warn(
                'Failed to reload the account registry after entering the demo account:',
                error
            );
        }),
        refreshRuntimeSessionState().catch((error: unknown) => {
            console.warn(
                'Failed to refresh the runtime session state after entering the demo account:',
                error
            );
        })
    ]);
    // 示例会话在后端几乎瞬间就绪：带着好友名单的那次「登录步骤状态」通知发出时，
    // 界面可能还没登记好当前会话而被暂存。会话登记好之后先补放一次；补放后名册
    // 通常已经完整，只有还不完整时才主动再拉一遍（避免多余的加载闪烁）。
    ensureCurrentAuthAttempt(attempt);
    replayDeferredAuthenticatedRuntimePhaseSnapshots();
    const roster = useFriendRosterStore.getState();
    const expectedCount = Array.isArray(user.friends) ? user.friends.length : 0;
    const rosterComplete =
        roster.currentUserId === session.userId &&
        Object.keys(roster.friendsById).length >= Math.max(expectedCount, 1);
    if (rosterComplete) {
        return;
    }
    try {
        await bootstrapFriendRoster({
            userId: session.userId,
            endpoint: session.endpoint,
            websocket: session.websocket,
            currentUserSnapshot: user
        });
    } catch (error) {
        if (!isAuthAttemptSupersededError(error)) {
            console.warn('Failed to load the demo friend roster:', error);
        }
    }
}

/**
 * 退出示例账号：Rust 端结束示例会话（示例账号仍留在账号列表里），
 * 前端回到「没有账号登录」的状态（欢迎界面由注册表 / 当前用户推导）。
 */
export async function exitDemoAccount(): Promise<void> {
    // 先登记这次尝试：等待命令期间如果用户又进入了别的账号，迟到的退出结果不再覆盖界面。
    const attempt = beginAuthAttempt();
    await commands.appDemoAccountExit();
    ensureCurrentAuthAttempt(attempt);
    await applySignedOutAfterDemo();
}

async function applySignedOutAfterDemo(): Promise<void> {
    resetAccountState();
    resetCurrentUserRuntimeAuth();
    setSignedOutSessionState();
    resetAuthenticatedRuntimeMirror();
    resetBackendRealtimeProjectionState();
    useAccountScopeStore.getState().restoreMergedView();
    useAccountAddDialogStore.getState().setOpen(false);
    useRuntimeStore
        .getState()
        .setStartupTask('auth', 'completed', 'Exited the demo account.');
    await Promise.all([
        refreshSavedAuthSnapshot().catch((error: unknown) => {
            console.warn(
                'Failed to refresh the saved auth snapshot after exiting the demo account:',
                error
            );
        }),
        reloadAccountRegistry().catch((error: unknown) => {
            console.warn(
                'Failed to reload the account registry after exiting the demo account:',
                error
            );
        }),
        refreshRuntimeSessionState().catch((error: unknown) => {
            console.warn(
                'Failed to refresh the runtime session state after exiting the demo account:',
                error
            );
        })
    ]);
}

/** 带错误提示的进入示例账号（欢迎卡 / 账号菜单 / 账号列表共用）。 */
export async function enterDemoAccountWithFeedback(): Promise<boolean> {
    try {
        await enterDemoAccount();
        return true;
    } catch (error) {
        // 被更新的登录尝试取代时不提示（用户已经换成了别的账号）。
        if (!isAuthAttemptSupersededError(error)) {
            reportFailure(error, i18n.t('accounts.demo.enter_failed'));
        }
        return false;
    }
}

/** 带错误提示的退出示例账号（提示条 / 账号菜单共用）。 */
export async function exitDemoAccountWithFeedback(): Promise<boolean> {
    try {
        await exitDemoAccount();
        return true;
    } catch (error) {
        reportFailure(error, i18n.t('accounts.demo.exit_failed'));
        return false;
    }
}

/**
 * 账号菜单里的「退出登录」：示例账号下改为退出示例账号（不走真实会话结束命令），
 * 其余情况保持原有带确认的登出流程。
 */
export function logoutOrExitDemo(): Promise<boolean> {
    if (isDemoAccountActive()) {
        return exitDemoAccountWithFeedback();
    }
    return logoutFromReactShell();
}

/** 无确认登出路径（隐私锁定界面）：示例账号下同样改为退出示例账号。 */
export function logoutWithoutConfirmationOrExitDemo(): Promise<boolean> {
    if (isDemoAccountActive()) {
        return exitDemoAccountWithFeedback();
    }
    return logoutWithoutConfirmation();
}
