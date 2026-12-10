import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { Spinner } from '@/ui/shadcn/spinner';

const CloudLookupPageImpl = lazy(() =>
    import('./CloudLookupPageImpl').then((module) => ({
        default: module.CloudLookupPageImpl
    }))
);

function CloudLookupPageFallback() {
    const { t } = useTranslation();

    return (
        <div className="text-muted-foreground flex h-full min-h-0 items-center justify-center gap-2 text-sm">
            <Spinner className="size-4" />
            <span>{t('common.loading')}</span>
        </div>
    );
}

/**
 * 云端查询页（账号绑定页面）。
 *
 * 云端查询与目标管理都以某个确定账号的身份进行 —— 聚合态整页不可用
 * （门挡住，懒加载模块与页面主体的 hooks 都不跑）；聚焦某个账号后显示该账号的
 * 云端查询。路由与导航项保持可见可点。
 */
export function CloudLookupPage() {
    return (
        <AccountBoundPageGate>
            <Suspense fallback={<CloudLookupPageFallback />}>
                <CloudLookupPageImpl />
            </Suspense>
        </AccountBoundPageGate>
    );
}
