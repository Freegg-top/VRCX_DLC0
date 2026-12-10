import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

const HotWorldsPageImpl = lazy(() =>
    import('./HotWorldsPageImpl').then((module) => ({
        default: module.HotWorldsPage
    }))
);

function HotWorldsPageFallback() {
    const { t } = useTranslation();

    return (
        <div className="text-muted-foreground flex h-full min-h-0 items-center justify-center gap-2 text-sm">
            <Spinner className="size-4" />
            <span>{t('common.loading')}</span>
        </div>
    );
}

export function HotWorldsPage() {
    return (
        <Suspense fallback={<HotWorldsPageFallback />}>
            <HotWorldsPageImpl />
        </Suspense>
    );
}
