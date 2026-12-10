import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

const FriendNetworkPageImpl = lazy(() =>
    import('./FriendNetworkPageImpl').then((module) => ({
        default: module.FriendNetworkPage
    }))
);

function FriendNetworkPageFallback() {
    const { t } = useTranslation();

    return (
        <div className="text-muted-foreground flex h-full min-h-0 items-center justify-center gap-2 text-sm">
            <Spinner className="size-4" />
            <span>{t('common.loading')}</span>
        </div>
    );
}

export function FriendNetworkPage() {
    return (
        <Suspense fallback={<FriendNetworkPageFallback />}>
            <FriendNetworkPageImpl />
        </Suspense>
    );
}
