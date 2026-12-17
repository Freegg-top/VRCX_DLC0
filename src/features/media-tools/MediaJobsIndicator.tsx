/**
 * 单个处理任务的行内进度：阶段文案 + 进度条，进行中带「取消」。
 * 失败时原样显示后端给的错误文案。
 */

import { XIcon } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IndeterminateProgress } from '@/components/IndeterminateProgress';
import { cn } from '@/lib/utils';
import { toast } from '@/services/toastService';
import { Button } from '@/ui/shadcn/button';
import { Progress } from '@/ui/shadcn/progress';

import { mediaErrorText } from './mediaJobActions';
import {
    isActiveJobStatus,
    jobProgressPercent,
    jobStageLabelKey
} from './mediaJobModel';
import type { MediaJob } from './mediaToolsRepository';
import { cancelJob } from './mediaToolsRepository';

export function MediaJobsIndicator({
    job,
    onUpdated,
    className
}: {
    job: MediaJob;
    /** 取消后的新快照；调用方可以据此更新本地任务表。 */
    onUpdated?: (job: MediaJob) => void;
    className?: string;
}) {
    const { t } = useTranslation();
    const [cancelling, setCancelling] = useState(false);

    const active = isActiveJobStatus(job.status);
    const percent = jobProgressPercent(job);
    const stageKey = jobStageLabelKey(job.stage);

    const handleCancel = useCallback(() => {
        setCancelling(true);
        void cancelJob(job.id)
            .then((updated) => {
                onUpdated?.(updated);
            })
            .catch((cancelError) => {
                toast.add({
                    type: 'error',
                    title:
                        mediaErrorText(cancelError) ||
                        t('common.error.action_failed')
                });
            })
            .finally(() => {
                setCancelling(false);
            });
    }, [job.id, onUpdated, t]);

    return (
        <div
            className={cn('flex min-w-0 flex-col gap-1.5', className)}
            data-testid="media-job-indicator"
        >
            {active ? (
                percent === null ? (
                    <IndeterminateProgress />
                ) : (
                    <Progress value={percent} />
                )
            ) : null}
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span
                    className="text-muted-foreground"
                    data-testid="media-job-stage"
                >
                    {stageKey ? t(stageKey) : job.stage}
                </span>
                {active && percent !== null ? (
                    <span
                        className="text-muted-foreground tabular-nums"
                        data-testid="media-job-percent"
                    >
                        {Math.round(percent)}%
                    </span>
                ) : null}
                {active ? (
                    <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={cancelling}
                        data-testid="media-job-cancel"
                        onClick={handleCancel}
                    >
                        <XIcon data-icon="inline-start" />
                        {t('common.actions.cancel')}
                    </Button>
                ) : null}
            </div>
            {job.status === 'failed' && job.message ? (
                <p
                    className="text-destructive text-xs break-words"
                    data-testid="media-job-error"
                >
                    {job.message}
                </p>
            ) : null}
        </div>
    );
}
