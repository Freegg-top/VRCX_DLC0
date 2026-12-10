import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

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

export function FriendGroupsPage() {
    return (
        <Suspense fallback={<FriendGroupsPageFallback />}>
            <FriendGroupsPageImpl />
        </Suspense>
    );
}
