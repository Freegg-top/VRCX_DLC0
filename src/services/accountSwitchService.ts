import { type SavedCredentialRecord } from '@/repositories/authRepository';
import { toast } from '@/services/toastService';
import {
    DEMO_ACCOUNT_BUILD_ENABLED,
    isDemoAccountUserId
} from '@/shared/accounts/demoAccount';
import { useRuntimeStore } from '@/state/runtimeStore';

import { loginAccount } from './accountLoginService';
import { executeSavedCredentialLogin } from './authExecutionService';
import { enterDemoAccountWithFeedback } from './demoAccountService';
import i18n from './i18nService';

function savedAccountId(entry: SavedCredentialRecord): string {
    return typeof entry.user?.id === 'string' ? entry.user.id : '';
}

export function partitionSavedAccounts(
    accounts: SavedCredentialRecord[],
    currentUserId: string | null
): {
    switchable: SavedCredentialRecord[];
    requiresLogin: SavedCredentialRecord[];
} {
    const switchable: SavedCredentialRecord[] = [];
    const requiresLogin: SavedCredentialRecord[] = [];
    for (const entry of accounts) {
        if (
            entry.hasLoginCredentials ||
            (currentUserId !== null && savedAccountId(entry) === currentUserId)
        ) {
            switchable.push(entry);
        } else {
            requiresLogin.push(entry);
        }
    }
    return { switchable, requiresLogin };
}

/**
 * 没有保存凭据的账号：打开软件内的「添加账号」对话框并预填该账号。
 *
 * 登录页已不存在（登录 = 软件内对话框），因此不再走「登出 → 跳登录页预填」：
 * 多账号最终形态里所有账号平级，上线另一个账号不需要把当前账号下线。
 */
async function openLoginForSavedAccount(
    entry: SavedCredentialRecord
): Promise<void> {
    const userId = savedAccountId(entry);
    if (!userId) {
        return;
    }
    try {
        await loginAccount(userId);
    } catch (error) {
        toast.add({
            type: 'error',
            title:
                error instanceof Error && error.message
                    ? error.message
                    : i18n.t(
                          'view.auth.toast.failed_to_restore_the_saved_account'
                      )
        });
    }
}

export async function activateSavedAccount(
    entry: SavedCredentialRecord
): Promise<void> {
    const targetId = savedAccountId(entry);
    if (
        !targetId ||
        targetId === useRuntimeStore.getState().auth.currentUserId
    ) {
        return;
    }
    // 示例账号不连接真实 VRChat 会话：切换到它只走 `app__demo_account_enter`
    // （Rust 端 `app__vrchat_auth_session_start` 不处理示例账号，没有真实凭据可登录）。
    // 官方构建（未设置 VITE_DEMO_ACCOUNT=1）不提供进入示例会话的入口。
    if (isDemoAccountUserId(targetId)) {
        if (DEMO_ACCOUNT_BUILD_ENABLED) {
            await enterDemoAccountWithFeedback();
        }
        return;
    }
    if (!entry.hasLoginCredentials) {
        await openLoginForSavedAccount(entry);
        return;
    }

    try {
        await executeSavedCredentialLogin(entry);
    } catch (error) {
        const message =
            error instanceof Error && error.message
                ? error.message
                : i18n.t('view.auth.toast.failed_to_restore_the_saved_account');
        toast.add({ type: 'error', title: message });
    }
}
