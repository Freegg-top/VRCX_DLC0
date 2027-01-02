import { PlayIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/layout/PageScaffold';
import { enterDemoAccountWithFeedback } from '@/services/demoAccountService';
import {
    DEMO_ACCOUNT_BUILD_ENABLED,
    isDemoAccountUserId
} from '@/shared/accounts/demoAccount';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';

/**
 * 是否处于「一个账号都没有」的首次使用态。
 *
 * 判据：注册表已水合（未水合前不判定，避免启动闪烁），且
 * - 账号数为 0；或
 * - 注册表里只剩示例账号，且当前没有登录示例账号（退出示例账号后回到欢迎卡，
 *   可再次试用或添加真实账号）。
 *
 * 正在使用示例账号时不算首次使用态（界面是登录成功后的主界面）。
 */
export function useHasNoSavedAccounts(): boolean {
    const hydrated = useAccountRegistryStore((state) => state.hydrated);
    const accounts = useAccountRegistryStore((state) => state.accounts);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    if (!hydrated) {
        return false;
    }
    if (isDemoAccountUserId(currentUserId)) {
        return false;
    }
    if (accounts.length === 0) {
        return true;
    }
    return accounts.every((account) => isDemoAccountUserId(account.userId));
}

/**
 * 首次使用的欢迎卡（主内容区居中）。
 *
 * 登录页已不存在：没有任何保存账号时，主界面用这张卡引导用户
 * 打开软件内的「添加账号」对话框（shell 级模态，不跳路由）；
 * 旁边提供「试用示例账号」次要入口（进入示例账号，不登录 VRChat）。
 */
export function NoAccountsWelcome() {
    const { t } = useTranslation();
    const [enteringDemo, setEnteringDemo] = useState(false);

    async function handleEnterDemo() {
        setEnteringDemo(true);
        try {
            await enterDemoAccountWithFeedback();
        } finally {
            setEnteringDemo(false);
        }
    }

    return (
        <div
            data-vrcx-0-surface="no-accounts-welcome"
            className="flex h-full min-h-0 w-full items-center justify-center overflow-y-auto p-6"
        >
            <EmptyState
                className="max-w-md"
                title={t('accounts.welcome.title')}
                description={t('accounts.welcome.description')}
            >
                <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button
                        type="button"
                        size="lg"
                        data-account-welcome-add=""
                        onClick={() => {
                            useAccountAddDialogStore.getState().setOpen(true);
                        }}
                    >
                        <PlusIcon data-icon="inline-start" />
                        {t('accounts.welcome.add_account')}
                    </Button>
                    {DEMO_ACCOUNT_BUILD_ENABLED ? (
                        <Button
                            type="button"
                            size="lg"
                            variant="outline"
                            data-account-welcome-demo=""
                            disabled={enteringDemo}
                            onClick={() => void handleEnterDemo()}
                        >
                            <PlayIcon data-icon="inline-start" />
                            {t('accounts.welcome.try_demo')}
                        </Button>
                    ) : null}
                </div>
            </EmptyState>
        </div>
    );
}
