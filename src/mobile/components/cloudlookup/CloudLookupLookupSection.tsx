import { CloudIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

import {
    cancelMobileCloudLookupJob,
    startMobileCloudLookupJob,
    type MobileCloudConfirm
} from '../../runtime/mobileCloudLookupController';
import { useMobileCloudLookupStore } from '../../state/mobileCloudLookupStore';
import { mobileCloudLookupErrorKey } from './cloudLookupModel';
import {
    CloudLookupSectionError,
    CloudLookupSectionShell
} from './CloudLookupSectionShell';

/**
 * 全量回溯工单区块。
 *
 * 口径照桌面 `CloudLookupLookupSection`：二次确认 → 提交工单 → 轮询进度
 * （`scanned / total`）→ 完成后通知历史区块刷新；运行中可「取消」（只停本地轮询），
 * 失败按种类给文案并可重试。
 */
export function CloudLookupLookupSection({
    userId,
    displayName,
    available,
    requestConfirm
}: {
    userId: string;
    displayName: string;
    available: boolean;
    requestConfirm: MobileCloudConfirm;
}) {
    const { t } = useTranslation('mobile');
    const target = useMobileCloudLookupStore(
        (state) => state.targetsById[userId]
    );
    const [expanded, setExpanded] = useState(false);

    const state = target?.lookupState ?? 'idle';
    const errorKind = target?.lookupErrorKind ?? '';
    const submitting = Boolean(target?.lookupSubmitting);
    const progress = target?.lookupProgress ?? null;

    const submit = () => {
        void startMobileCloudLookupJob({
            userId,
            displayName,
            confirm: requestConfirm
        });
    };

    return (
        <CloudLookupSectionShell
            icon={<CloudIcon aria-hidden />}
            title={t('cloudlookup.lookup_title')}
            expanded={expanded}
            onToggle={() => setExpanded((value) => !value)}
            testId={`cloud-lookup-lookup-section-${userId}`}
        >
            {!available ? (
                <p
                    className="text-muted-foreground text-xs leading-relaxed"
                    role="status"
                    data-testid={`cloud-lookup-lookup-unauthorized-${userId}`}
                >
                    {t('cloudlookup.license_required_description')}
                </p>
            ) : null}

            {state === 'running' ? (
                <div
                    className="text-muted-foreground flex min-h-11 flex-wrap items-center gap-2 text-xs"
                    role="status"
                    data-testid={`cloud-lookup-lookup-progress-${userId}`}
                >
                    <Spinner className="size-3.5" />
                    <span>
                        {progress
                            ? t('cloudlookup.lookup_progress', {
                                  scanned: progress.scanned,
                                  total: progress.total
                              })
                            : t('cloudlookup.lookup_running')}
                    </span>
                    <button
                        type="button"
                        onClick={() => cancelMobileCloudLookupJob(userId)}
                        className="min-h-11 underline"
                    >
                        {t('cloudlookup.cancel')}
                    </button>
                </div>
            ) : null}

            {state === 'done' ? (
                <p
                    className="text-muted-foreground text-xs leading-relaxed"
                    role="status"
                    data-testid={`cloud-lookup-lookup-done-${userId}`}
                >
                    {t('cloudlookup.lookup_done')}
                </p>
            ) : null}

            {state === 'cancelled' ? (
                <p
                    className="text-muted-foreground text-xs leading-relaxed"
                    role="status"
                    data-testid={`cloud-lookup-lookup-cancelled-${userId}`}
                >
                    {t('cloudlookup.search_cancelled')}
                </p>
            ) : null}

            <button
                type="button"
                disabled={!available || submitting || state === 'running'}
                onClick={submit}
                data-testid={`cloud-lookup-lookup-submit-${userId}`}
                className="border-border flex min-h-11 items-center justify-center gap-2 self-start rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
            >
                {submitting ? <Spinner className="size-4" /> : null}
                {t('cloudlookup.lookup_submit')}
            </button>

            {errorKind ? (
                <CloudLookupSectionError
                    message={t(mobileCloudLookupErrorKey(errorKind))}
                    retryLabel={t('common.retry')}
                    onRetry={submit}
                    retryDisabled={submitting}
                    testId={`cloud-lookup-lookup-error-${userId}`}
                />
            ) : null}
        </CloudLookupSectionShell>
    );
}
