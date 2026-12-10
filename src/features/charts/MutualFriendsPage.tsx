import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { Spinner } from '@/ui/shadcn/spinner';

const MutualFriendsPageImpl = lazy(() =>
    import('./MutualFriendsPageImpl').then((module) => ({
        default: module.MutualFriendsPage
    }))
);

function ChartPageFallback() {
    const { t } = useTranslation();

    return (
        <div className="text-muted-foreground flex h-full min-h-0 items-center justify-center gap-2 text-sm">
            <Spinner className="size-4" />
            <span>{t('view.charts.loading.loading_graph')}</span>
        </div>
    );
}

export function MutualFriendsPage() {
    return (
        <AccountBoundPageGate>
            <Suspense fallback={<ChartPageFallback />}>
                <MutualFriendsPageImpl />
            </Suspense>
        </AccountBoundPageGate>
    );
}
