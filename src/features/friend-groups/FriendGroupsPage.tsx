import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { Spinner } from '@/ui/shadcn/spinner';

const FriendGroupsPageImpl = lazy(() =>
    import('./FriendGroupsPageImpl').then((module) => ({
        default: module.FriendGroupsPage
    }))
);

function FriendGroupsPageFallback() {
    const { t } = useTranslation();

    return (
        <div className="text-muted-foreground flex h-full min-h-0 items-center justify-center gap-2 text-sm">
            <Spinner className="size-4" />
            <span>{t('common.loading')}</span>
        </div>
    );
}

/**
 * 群组中的好友页（账号绑定页面）。
 *
 * 聚合模式整页不可用（门挡住，页面主体的 hooks 与懒加载模块都不跑）；
 * 聚焦某个账号后显示**该账号**的好友群组。路由与导航项保持可见可点。
 */
export function FriendGroupsPage() {
    return (
        <AccountBoundPageGate>
            <Suspense fallback={<FriendGroupsPageFallback />}>
                <FriendGroupsPageImpl />
            </Suspense>
        </AccountBoundPageGate>
    );
}
