import { lazy, Suspense } from 'react';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { LoadingState, PageScaffold } from '@/components/layout/PageScaffold';

const ActivityPageImpl = lazy(() =>
    import('./ActivityPageImpl').then((module) => ({
        default: module.ActivityPageImpl
    }))
);

export function ActivityPage() {
    return (
        <AccountBoundPageGate>
            <Suspense
                fallback={
                    <PageScaffold>
                        <LoadingState />
                    </PageScaffold>
                }
            >
                <ActivityPageImpl />
            </Suspense>
        </AccountBoundPageGate>
    );
}
