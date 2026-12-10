import { PlusIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/layout/PageScaffold';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { Button } from '@/ui/shadcn/button';

/**
 * 是否处于「一个账号都没有」的首次使用态。
 *
 * 判据：账号注册表已水合且账号数为 0（注册表未水合前不判定，避免启动闪烁）。
 */
export function useHasNoSavedAccounts(): boolean {
    const hydrated = useAccountRegistryStore((state) => state.hydrated);
    const accountCount = useAccountRegistryStore(
        (state) => state.accounts.length
    );
    return hydrated && accountCount === 0;
}

/**
 * 首次使用的欢迎卡（主内容区居中）。
 *
 * 登录页已不存在：没有任何保存账号时，主界面用这张卡引导用户
 * 打开软件内的「添加账号」对话框（shell 级模态，不跳路由）。
 */
export function NoAccountsWelcome() {
    const { t } = useTranslation();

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
            </EmptyState>
        </div>
    );
}
