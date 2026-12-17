/**
 * 「处理任务」页签：任务列表、取消 / 移除，以及已完成任务的产出操作。
 */

import { ListChecksIcon, RefreshCwIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IndeterminateProgress } from '@/components/IndeterminateProgress';
import { EmptyState, LoadingState } from '@/components/layout/PageScaffold';
import { toast } from '@/services/toastService';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Progress } from '@/ui/shadcn/progress';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from '@/ui/shadcn/table';

import {
    mediaErrorText,
    startUpload,
    startUploadPlaylist
} from './mediaJobActions';
import {
    isActiveJobStatus,
    jobKindLabelKey,
    jobProgressPercent,
    jobStageLabelKey
} from './mediaJobModel';
import { MediaJobResultActions } from './MediaJobResultActions';
import { cancelJob, removeJob } from './mediaToolsRepository';
import type { MediaJob } from './mediaToolsRepository';
import { useJobStarter } from './useJobStarter';
import type { MediaJobsController } from './useMediaJobs';

const STATUS_BADGE_VARIANTS: Record<
    string,
    'outline' | 'default' | 'secondary' | 'destructive'
> = {
    queued: 'outline',
    running: 'default',
    completed: 'secondary',
    failed: 'destructive',
    cancelled: 'outline'
};

const EMPTY_VALUE = '—';

export function JobsTab({ mediaJobs }: { mediaJobs: MediaJobsController }) {
    const { t } = useTranslation();
    const {
        jobs,
        loading,
        error,
        refresh,
        upsertJob,
        removeJob: dropJob
    } = mediaJobs;
    const [busyId, setBusyId] = useState<string | null>(null);
    // 整张表共用一份组件守卫：每行都自带一个会在弹窗里套弹窗。
    const { start, dialog } = useJobStarter();

    const reportError = useCallback(
        (actionError: unknown) => {
            toast.add({
                type: 'error',
                title:
                    mediaErrorText(actionError) ||
                    t('common.error.action_failed')
            });
        },
        [t]
    );

    const handleCancel = useCallback(
        (id: string) => {
            setBusyId(id);
            void cancelJob(id)
                .then(upsertJob)
                .catch(reportError)
                .finally(() => {
                    setBusyId(null);
                });
        },
        [reportError, upsertJob]
    );

    const handleRemove = useCallback(
        (id: string) => {
            setBusyId(id);
            void removeJob(id)
                .then(() => {
                    dropJob(id);
                })
                .catch(reportError)
                .finally(() => {
                    setBusyId(null);
                });
        },
        [dropJob, reportError]
    );

    const handlePublish = useCallback(
        (job: MediaJob) => {
            const inputPath = job.outputPath?.trim() ?? '';
            if (!inputPath) {
                return;
            }
            // 歌单上传不碰 ffmpeg：跳过组件守卫，起好之后任务就在这个页签里。
            void start(
                () =>
                    startUploadPlaylist({
                        inputPath,
                        outputName: job.label
                    }),
                { requiresTool: false, openJobs: true }
            ).then((started) => {
                if (started) {
                    upsertJob(started);
                }
            });
        },
        [start, upsertJob]
    );

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
                <div className="ml-auto flex items-center gap-2">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="media-library-jobs-refresh"
                        onClick={() => {
                            void refresh();
                        }}
                    >
                        <RefreshCwIcon data-icon="inline-start" />
                        {t('common.actions.refresh')}
                    </Button>
                </div>
            </div>

            {error ? (
                <p
                    className="text-destructive text-xs"
                    role="alert"
                    data-testid="media-library-jobs-error"
                >
                    {error || t('common.error.failed_to_load_data')}
                </p>
            ) : null}

            {loading && jobs.length === 0 ? (
                <LoadingState variant="panel" />
            ) : null}

            {!loading && jobs.length === 0 && !error ? (
                <EmptyState
                    icon={ListChecksIcon}
                    variant="panel"
                    className="rounded-lg border border-dashed"
                    title={t('view.media_tools.jobs_empty_title')}
                    description={t('view.media_tools.jobs_empty_description')}
                />
            ) : null}

            {jobs.length > 0 ? (
                <Table data-testid="media-library-jobs-table">
                    <TableHeader>
                        <TableRow>
                            <TableHead>
                                {t('view.freegg_music.kind_label')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_tools.column_name')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_tools.column_stage')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_library.column_progress')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_library.column_actions')}
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {jobs.map((job) => {
                            const active = isActiveJobStatus(job.status);
                            const percent = jobProgressPercent(job);
                            const kindKey = jobKindLabelKey(job.kind);
                            const stageKey = jobStageLabelKey(job.stage);
                            const busy = busyId === job.id;
                            return (
                                <TableRow
                                    key={job.id}
                                    data-testid="media-library-job-row"
                                >
                                    <TableCell className="whitespace-normal">
                                        {kindKey ? t(kindKey) : job.kind}
                                    </TableCell>
                                    <TableCell
                                        className="max-w-64"
                                        title={job.outputPath ?? undefined}
                                    >
                                        <span className="block truncate font-medium">
                                            {job.label}
                                        </span>
                                    </TableCell>
                                    <TableCell className="whitespace-normal">
                                        <Badge
                                            variant={
                                                STATUS_BADGE_VARIANTS[
                                                    job.status
                                                ] ?? 'outline'
                                            }
                                        >
                                            {stageKey ? t(stageKey) : job.stage}
                                        </Badge>
                                        {job.status === 'failed' &&
                                        job.message ? (
                                            <p
                                                className="text-destructive mt-1 max-w-64 text-xs break-words"
                                                data-testid="media-library-job-error"
                                            >
                                                {job.message}
                                            </p>
                                        ) : null}
                                    </TableCell>
                                    <TableCell className="w-40">
                                        {active ? (
                                            percent === null ? (
                                                // 没有进度可言的任务（录制直播）：空跑进度条 + 后端给的实时文案。
                                                <div className="flex min-w-0 flex-col gap-1">
                                                    <IndeterminateProgress className="w-32" />
                                                    {job.message ? (
                                                        <span
                                                            className="text-muted-foreground max-w-64 text-xs break-words tabular-nums"
                                                            data-testid="media-library-job-message"
                                                        >
                                                            {job.message}
                                                        </span>
                                                    ) : null}
                                                </div>
                                            ) : (
                                                <Progress
                                                    value={percent}
                                                    className="w-32"
                                                />
                                            )
                                        ) : job.status === 'completed' &&
                                          percent !== null ? (
                                            <span className="text-muted-foreground tabular-nums">
                                                {Math.round(percent)}%
                                            </span>
                                        ) : (
                                            <span className="text-muted-foreground tabular-nums">
                                                {EMPTY_VALUE}
                                            </span>
                                        )}
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex min-w-0 flex-col gap-2">
                                            <div className="flex flex-wrap items-center gap-1">
                                                {active ? (
                                                    <Button
                                                        type="button"
                                                        size="xs"
                                                        variant="outline"
                                                        disabled={busy}
                                                        data-testid="media-library-job-cancel"
                                                        onClick={() =>
                                                            handleCancel(job.id)
                                                        }
                                                    >
                                                        <XIcon data-icon="inline-start" />
                                                        {t(
                                                            'common.actions.cancel'
                                                        )}
                                                    </Button>
                                                ) : null}
                                                {active ? null : (
                                                    <Button
                                                        type="button"
                                                        size="xs"
                                                        variant="ghost"
                                                        disabled={busy}
                                                        data-testid="media-library-job-remove"
                                                        onClick={() =>
                                                            handleRemove(job.id)
                                                        }
                                                    >
                                                        <Trash2Icon data-icon="inline-start" />
                                                        {t(
                                                            'common.actions.remove'
                                                        )}
                                                    </Button>
                                                )}
                                            </div>
                                            {job.status === 'completed' ? (
                                                <MediaJobResultActions
                                                    job={job}
                                                    onUpload={() => {
                                                        void start(() =>
                                                            startUpload({
                                                                path:
                                                                    job.outputPath ??
                                                                    ''
                                                            })
                                                        ).then((started) => {
                                                            if (started) {
                                                                upsertJob(
                                                                    started
                                                                );
                                                            }
                                                        });
                                                    }}
                                                    onPublish={
                                                        job.kind === 'music_hls'
                                                            ? () => {
                                                                  handlePublish(
                                                                      job
                                                                  );
                                                              }
                                                            : undefined
                                                    }
                                                />
                                            ) : null}
                                        </div>
                                    </TableCell>
                                </TableRow>
                            );
                        })}
                    </TableBody>
                </Table>
            ) : null}

            {dialog}
        </div>
    );
}
