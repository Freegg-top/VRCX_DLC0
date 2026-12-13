import i18n from '@/services/i18nService';
import { useSessionStore } from '@/state/sessionStore';

import { commands } from '../bindings';
import { useMobileAuthStore } from '../state/mobileAuthStore';
import {
    bootstrapMobileSession,
    loginWithSavedCredential
} from './mobileAuthController';
import { isMobileHostAvailable } from './mobileHost';

/**
 * 冷启动会话引导（含自动登录）。
 *
 * 口径：
 * - 后端**已有会话** → 直接恢复进应用（沿用 `bootstrapMobileSession` 的
 *   「订阅事件 + 取运行时组合快照」链路），不停在登录页；
 * - 确实没有会话 → 用**已存凭据**自动登录一次（不碰账号密码：只走
 *   `mode: 'savedCredential'`），多个已存账号时按桌面口径选默认账号
 *   （上次使用的账号 `lastUserLoggedIn`；它不在列表里时取列表第一个），**不弹选择器**；
 * - 自动登录需要用户介入（2FA / 设备审批）→ 停在登录页，由登录页的挑战面板接手；
 * - 自动登录失败（cookie 失效等）→ 退回登录页并给出提示，**不卡在启动页**。
 *
 * 不改 `mobileAuthController`：这里只在它外面多走一步「没有会话时用已存凭据再试一次」。
 */

export type MobileBootstrapOutcome =
    | 'restored'
    | 'auto-login'
    | 'login'
    | 'challenge';

let bootstrapPromise: Promise<MobileBootstrapOutcome> | null = null;

/** 幂等：并发调用（StrictMode 双挂载）共享同一次引导，不会起两次登录尝试。 */
export function bootstrapMobileSessionWithAutoLogin(): Promise<MobileBootstrapOutcome> {
    bootstrapPromise ??= runBootstrap().finally(() => {
        bootstrapPromise = null;
    });
    return bootstrapPromise;
}

/** 测试用：丢掉进行中的引导。 */
export function resetMobileSessionBootstrap(): void {
    bootstrapPromise = null;
}

function isLoggedIn(): boolean {
    return useSessionStore.getState().isLoggedIn;
}

/** 默认账号：上次使用的账号；它不在已存列表里时取列表第一个。 */
async function resolveDefaultSavedAccount(): Promise<string> {
    const cached = useMobileAuthStore.getState().savedSnapshot;
    const snapshot =
        cached ??
        (await commands.appVrchatAuthSavedSnapshotGet().catch(() => null));
    const credentials = (snapshot?.savedCredentialsList ?? []).filter(
        (credential) => String(credential?.user?.id ?? '').trim()
    );
    if (!credentials.length) {
        return '';
    }
    const lastUserId = String(snapshot?.lastUserLoggedIn ?? '').trim();
    const last = credentials.find(
        (credential) => String(credential.user.id).trim() === lastUserId
    );
    return String((last ?? credentials[0]).user.id).trim();
}

async function runBootstrap(): Promise<MobileBootstrapOutcome> {
    // 本地视觉自检（假数据已就位）与无宿主预览：只走原有引导，不碰登录。
    if (useMobileAuthStore.getState().previewMock || !isMobileHostAvailable()) {
        await bootstrapMobileSession();
        return isLoggedIn() ? 'restored' : 'login';
    }

    await bootstrapMobileSession();
    if (isLoggedIn()) {
        return 'restored';
    }

    const userId = await resolveDefaultSavedAccount();
    if (!userId) {
        // 没有任何已存凭据：正常落到登录页。
        return 'login';
    }

    await loginWithSavedCredential(userId);
    if (isLoggedIn()) {
        return 'auto-login';
    }

    const next = useMobileAuthStore.getState();
    if (next.challenge || next.deviceApproval) {
        // 需要用户介入（2FA / 设备审批）：交给登录页的挑战面板，不算失败。
        return 'challenge';
    }

    // 恢复失败：把后端原因带进登录页的提示里。
    const reason = String(next.error ?? '').trim();
    useMobileAuthStore
        .getState()
        .setError(
            reason
                ? i18n.t('mobile:auto_login.failed_reason', { reason })
                : i18n.t('mobile:auto_login.failed')
        );
    return 'login';
}
