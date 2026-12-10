// 云端查询页面主体 (移植自旧版 CloudLookupPage.vue):
// license 门控 + 目标输入区 + 目标卡片列表。

import { Cloud } from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import {
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { toast } from '@/services/toastService';
import {
    selectDLCXAvailable,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';

import { CloudLookupLicenseGate } from './components/CloudLookupLicenseGate';
import { CloudLookupTargetCard } from './components/CloudLookupTargetCard';
import { CloudLookupTargetInput } from './components/CloudLookupTargetInput';

export function CloudLookupPageImpl() {
    const { t } = useTranslation();
    const settingsStatus = useDLCXSettingsStore((state) => state.status);
    const licenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const licenseStatus = useDLCXSettingsStore((state) => state.licenseStatus);
    const cloudLookupTargets = useDLCXSettingsStore(
        (state) => state.cloudLookupTargets
    );
    const ensureLoaded = useDLCXSettingsStore((state) => state.ensureLoaded);
    const addCloudLookupTarget = useDLCXSettingsStore(
        (state) => state.addCloudLookupTarget
    );
    const removeCloudLookupTarget = useDLCXSettingsStore(
        (state) => state.removeCloudLookupTarget
    );

    useEffect(() => {
        void ensureLoaded();
    }, [ensureLoaded]);

    const available = selectDLCXAvailable({ licenseKey, licenseStatus });

    const handleAdd = useCallback(
        (userId: string) => {
            void addCloudLookupTarget(userId).then((added) => {
                if (added) {
                    toast.add({
                        type: 'success',
                        title: t('view.feed.cloud_lookup.added_toast')
                    });
                }
            });
        },
        [addCloudLookupTarget, t]
    );

    const handleRemove = useCallback(
        (userId: string) => {
            void removeCloudLookupTarget(userId);
        },
        [removeCloudLookupTarget]
    );

    return (
        <PageScaffold className="gap-4 overflow-y-auto">
            <div className="min-w-0">
                <PageHeader>
                    <PageTitle>{t('view.feed.cloud_lookup.header')}</PageTitle>
                    <PageDescription>
                        {t('view.feed.cloud_lookup.description')}
                    </PageDescription>
                </PageHeader>
            </div>

            {settingsStatus === 'ready' && !available ? (
                <CloudLookupLicenseGate />
            ) : null}

            <section
                className="flex flex-col gap-3 rounded-lg border p-4"
                aria-label={t('view.feed.cloud_lookup.input_label')}
            >
                <CloudLookupTargetInput onAdd={handleAdd} />
            </section>

            {cloudLookupTargets.length === 0 ? (
                <section
                    className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center"
                    data-testid="cloud-lookup-targets-empty"
                >
                    <Cloud className="text-muted-foreground size-6" />
                    <h2 className="text-sm font-semibold">
                        {t('view.feed.cloud_lookup.targets_empty_title')}
                    </h2>
                    <p className="text-muted-foreground max-w-md text-sm">
                        {t('view.feed.cloud_lookup.targets_empty_description')}
                    </p>
                </section>
            ) : (
                <div
                    className="flex min-w-0 flex-col gap-2"
                    data-testid="cloud-lookup-targets"
                >
                    {cloudLookupTargets.map((userId) => (
                        <CloudLookupTargetCard
                            key={userId}
                            userId={userId}
                            available={available}
                            onRemove={handleRemove}
                        />
                    ))}
                </div>
            )}
        </PageScaffold>
    );
}
