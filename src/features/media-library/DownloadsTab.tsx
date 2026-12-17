import {
    DownloadIcon,
    FilmIcon,
    FolderOpenIcon,
    PauseIcon,
    PlayIcon,
    RefreshCwIcon,
    RotateCcwIcon,
    Trash2Icon,
    XIcon
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IndeterminateProgress } from '@/components/IndeterminateProgress';
import { EmptyState, LoadingState } from '@/components/layout/PageScaffold';
import { startTranscode } from '@/features/media-tools/mediaJobActions';
import { transcodeFileName } from '@/features/media-tools/mediaJobModel';
import { useJobStarter } from '@/features/media-tools/useJobStarter';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { useNowMs } from '@/lib/useNowMs';
import type { MediaDownloadJob } from '@/platform/tauri/bindings';
import { toast } from '@/services/toastService';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/ui/shadcn/alert-dialog';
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
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';

import {
    averageDownloadSpeed,
    downloadActionFlags,
    DOWNLOAD_FILTER_LABEL_KEYS,
    DOWNLOAD_FILTERS,
    durationLabel,
    durationText,
    EMPTY_VALUE,
    etaText,
    formatBytes,
    formatDuration,
    formatEta,
    formatProgressText,
    formatSpeed,
    isActiveDownloadStatus,
    isDownloadFilter,
    matchesDownloadFilter,
    progressPercent,
    progressPercentText,
    secondsBetween,
    sortDownloadsForDisplay,
    STATUS_LABEL_KEYS,
    summarizeActiveDownloads,
    TIME_LABEL_KEYS,
    type DownloadFilter
} from './mediaLibraryModel';
import {
    cancelDownload,
    listDownloads,
    pauseDownload,
    removeDownload,
    resumeDownload,
    revealDownload,
    startDownload
} from './mediaTransferRepository';
import { useDownloadEndTimes, useSmoothedSpeeds } from './useDownloadTelemetry';
import type { MediaDownloadJobsController } from './useMediaDownloadJobs';

const STATUS_BADGE_VARIANTS = {
    queued: 'outline',
    downloading: 'default',
    paused: 'secondary',
    failed: 'destructive',
    completed: 'secondary',
    cancelled: 'outline'
} as const;

function isJob(value: unknown): value is MediaDownloadJob {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as MediaDownloadJob).id === 'string'
    );
}

/** 行内时间那一行用哪个文案键：排队中算等待，下载中算已用时，结束后算用时。 */
function timeLabelKey(job: MediaDownloadJob): string {
    if (job.status === 'queued') {
        return TIME_LABEL_KEYS.waiting;
    }
    if (isActiveDownloadStatus(job.status)) {
        return TIME_LABEL_KEYS.elapsed;
    }
    return TIME_LABEL_KEYS.taken;
}

type DownloadRowProps = {
    job: MediaDownloadJob;
    /** 平滑后的速度；非下载中的任务为 null。 */
    speed: number | null;
    /** 看着它结束的时刻；没看着结束的任务为 null。 */
    endedAtMs: number | null;
    nowMs: number;
    onAction: (action: () => Promise<unknown>) => void;
    onRemove: (id: string, deleteFile: boolean) => void;
    onRequestDelete: (job: MediaDownloadJob) => void;
    onTranscode: (job: MediaDownloadJob) => void;
    onRetry: (job: MediaDownloadJob) => void;
};

function DownloadRow({
    job,
    speed,
    endedAtMs,
    nowMs,
    onAction,
    onRemove,
    onRequestDelete,
    onTranscode,
    onRetry
}: DownloadRowProps) {
    const { t } = useTranslation();
    const flags = downloadActionFlags(job.status);
    const active = isActiveDownloadStatus(job.status);
    const percent = progressPercent(job);
    const percentText = progressPercentText(job);

    // 结束的任务冻结在结束时刻；没看着结束的任务不给用时。
    const takenSeconds =
        endedAtMs === null ? null : secondsBetween(job.createdAt, endedAtMs);
    const elapsedSeconds = active
        ? secondsBetween(job.createdAt, nowMs)
        : takenSeconds;
    const timeParts =
        elapsedSeconds === null ? null : formatDuration(elapsedSeconds);
    const timeText = timeParts
        ? t(timeLabelKey(job), { time: durationText(timeParts, t) })
        : null;

    // 已完成的任务给平均速度（用时未知时没有），其余非下载中的状态一律占位。
    const shownSpeed =
        job.status === 'downloading'
            ? speed
            : job.status === 'completed'
              ? averageDownloadSpeed(job.receivedBytes, takenSeconds)
              : null;
    const etaLine = active
        ? etaText(
              formatEta({
                  receivedBytes: job.receivedBytes,
                  totalBytes: job.totalBytes,
                  bytesPerSecond: speed
              }),
              t
          )
        : null;

    return (
        <TableRow data-testid="media-library-download-row">
            <TableCell className="max-w-64" title={job.targetPath}>
                <span className="block truncate font-medium">
                    {job.fileName}
                </span>
            </TableCell>
            <TableCell className="tabular-nums">
                <span
                    className="block"
                    data-testid="media-library-download-size"
                >
                    {formatProgressText(job)}
                </span>
                {timeText ? (
                    <span
                        className="text-muted-foreground block text-xs"
                        data-testid="media-library-download-time"
                    >
                        {timeText}
                    </span>
                ) : null}
            </TableCell>
            <TableCell className="w-40">
                <div className="flex items-center gap-2">
                    {percent === null ? (
                        // 总大小未知：进行中的任务只能空跑，结束的任务不再画条。
                        active ? (
                            <IndeterminateProgress className="w-24" />
                        ) : null
                    ) : (
                        <Progress value={percent} className="w-24" />
                    )}
                    {percentText ? (
                        <span
                            className="text-muted-foreground text-xs tabular-nums"
                            data-testid="media-library-download-percent"
                        >
                            {percentText}
                        </span>
                    ) : null}
                </div>
            </TableCell>
            <TableCell className="tabular-nums">
                <span
                    className="block"
                    data-testid="media-library-download-speed"
                >
                    {formatSpeed(shownSpeed)}
                </span>
                {etaLine ? (
                    <span
                        className="text-muted-foreground block text-xs"
                        data-testid="media-library-download-eta"
                    >
                        {etaLine}
                    </span>
                ) : null}
            </TableCell>
            <TableCell className="whitespace-normal">
                <Badge variant={STATUS_BADGE_VARIANTS[job.status]}>
                    {t(STATUS_LABEL_KEYS[job.status])}
                </Badge>
                {job.status === 'paused' ? (
                    <p
                        className="text-muted-foreground mt-1 max-w-64 text-xs"
                        data-testid="media-library-download-paused-note"
                    >
                        {t('view.media_library.paused_received', {
                            size: formatBytes(job.receivedBytes)
                        })}
                    </p>
                ) : null}
                {job.error ? (
                    <p
                        className="text-destructive mt-1 max-w-64 text-xs break-words"
                        data-testid="media-library-download-error"
                    >
                        {job.error}
                    </p>
                ) : null}
            </TableCell>
            <TableCell>
                <div className="flex items-center gap-1">
                    {flags.pause ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            data-testid="media-library-download-pause"
                            onClick={() => {
                                onAction(() => pauseDownload(job.id));
                            }}
                        >
                            <PauseIcon data-icon="inline-start" />
                            {t('view.media_library.pause')}
                        </Button>
                    ) : null}
                    {flags.resume ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            data-testid="media-library-download-resume"
                            onClick={() => {
                                onAction(() => resumeDownload(job.id));
                            }}
                        >
                            <PlayIcon data-icon="inline-start" />
                            {t('view.media_library.resume')}
                        </Button>
                    ) : null}
                    {flags.cancel ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            data-testid="media-library-download-cancel"
                            onClick={() => {
                                onAction(() => cancelDownload(job.id));
                            }}
                        >
                            <XIcon data-icon="inline-start" />
                            {t('common.actions.cancel')}
                        </Button>
                    ) : null}
                    {job.status === 'failed' ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            data-testid="media-library-download-retry"
                            onClick={() => {
                                onRetry(job);
                            }}
                        >
                            <RotateCcwIcon data-icon="inline-start" />
                            {t('common.action.retry')}
                        </Button>
                    ) : null}
                    {flags.reveal ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            data-testid="media-library-download-reveal"
                            onClick={() => {
                                onAction(() => revealDownload(job.id));
                            }}
                        >
                            <FolderOpenIcon data-icon="inline-start" />
                            {t('view.media_library.open_location')}
                        </Button>
                    ) : null}
                    {job.status === 'completed' ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            data-testid="media-library-download-transcode"
                            onClick={() => {
                                onTranscode(job);
                            }}
                        >
                            <FilmIcon data-icon="inline-start" />
                            {t('view.media_tools.transcode_common')}
                        </Button>
                    ) : null}
                    {flags.deleteFile ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="text-destructive"
                            data-testid="media-library-download-delete-file"
                            onClick={() => onRequestDelete(job)}
                        >
                            <Trash2Icon data-icon="inline-start" />
                            {t('view.media_library.delete_file')}
                        </Button>
                    ) : null}
                    {flags.removeRecord ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            data-testid="media-library-download-remove-record"
                            onClick={() => onRemove(job.id, false)}
                        >
                            {t('view.media_library.remove_record')}
                        </Button>
                    ) : null}
                </div>
            </TableCell>
        </TableRow>
    );
}

export function DownloadsTab({
    downloads
}: {
    downloads: MediaDownloadJobsController;
}) {
    const { t } = useTranslation();
    const { jobs, mergeJobs, removeJob, upsertJob } = downloads;
    const { start: startMediaJob, dialog: mediaToolDialog } = useJobStarter();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [pendingDelete, setPendingDelete] = useState<MediaDownloadJob | null>(
        null
    );
    const [filter, setFilter] = useState<DownloadFilter>('all');

    const speeds = useSmoothedSpeeds(jobs);
    const endTimes = useDownloadEndTimes(jobs);
    // 只有进行中的任务需要走秒的时钟；全结束了就不必每秒重渲染一次。
    const hasLiveRows = useMemo(
        () => jobs.some((job) => isActiveDownloadStatus(job.status)),
        [jobs]
    );
    const nowMs = useNowMs({ active: hasLiveRows });

    const visibleJobs = useMemo(
        () =>
            sortDownloadsForDisplay(
                jobs.filter((job) => matchesDownloadFilter(job, filter))
            ),
        [jobs, filter]
    );

    const summary = useMemo(
        () =>
            summarizeActiveDownloads(
                jobs
                    .filter((job) => isActiveDownloadStatus(job.status))
                    .map((job) => ({
                        receivedBytes: job.receivedBytes,
                        totalBytes: job.totalBytes,
                        bytesPerSecond: speeds.get(job.id) ?? null
                    }))
            ),
        [jobs, speeds]
    );

    const load = useCallback(async () => {
        setLoading(true);
        try {
            mergeJobs(await listDownloads());
            setError(null);
        } catch (loadError) {
            setError(
                userFacingErrorMessage(
                    loadError,
                    t('common.error.failed_to_load_data')
                )
            );
        } finally {
            setLoading(false);
        }
    }, [mergeJobs, t]);

    useEffect(() => {
        void load();
    }, [load]);

    /** 暂停 / 继续 / 取消会返回新的任务快照，直接盖进本地 Map；打开位置没有返回值。 */
    const runAction = useCallback(
        async (action: () => Promise<unknown>) => {
            try {
                const result = await action();
                if (isJob(result)) {
                    upsertJob(result);
                }
            } catch (actionError) {
                toast.add({
                    type: 'error',
                    title: userFacingErrorMessage(
                        actionError,
                        t('common.error.action_failed')
                    )
                });
            }
        },
        [t, upsertJob]
    );

    const handleRemove = useCallback(
        (id: string, deleteFile: boolean) => {
            void runAction(async () => {
                await removeDownload(id, deleteFile);
                removeJob(id);
            });
        },
        [removeJob, runAction]
    );

    /** 失败的任务按原地址与文件名重新排队；后端会给出新的任务快照。 */
    const handleRetry = useCallback(
        (job: MediaDownloadJob) => {
            void runAction(() =>
                startDownload({ url: job.url, fileName: job.fileName })
            );
        },
        [runAction]
    );

    const handleTranscode = useCallback(
        (job: MediaDownloadJob) => {
            void startMediaJob(() =>
                startTranscode({
                    inputPath: job.targetPath,
                    fileName: transcodeFileName(job.fileName)
                })
            );
        },
        [startMediaJob]
    );

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
                <ToggleGroup
                    variant="outline"
                    size="sm"
                    value={[filter]}
                    aria-label={t('view.media_library.downloads_filter_label')}
                    onValueChange={(next) => {
                        const value = next[0];
                        if (isDownloadFilter(value)) {
                            setFilter(value);
                        }
                    }}
                >
                    {DOWNLOAD_FILTERS.map((value) => (
                        <ToggleGroupItem
                            key={value}
                            value={value}
                            className="text-xs"
                            data-testid={`media-library-downloads-filter-${value}`}
                        >
                            {t(DOWNLOAD_FILTER_LABEL_KEYS[value])}
                        </ToggleGroupItem>
                    ))}
                </ToggleGroup>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                    {summary.activeCount > 0 ? (
                        <p
                            className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs tabular-nums"
                            data-testid="media-library-downloads-summary"
                        >
                            <span>
                                {t('view.media_library.summary_active_count', {
                                    count: summary.activeCount
                                })}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                                {t('view.media_library.summary_total_speed', {
                                    speed:
                                        summary.totalSpeed === null
                                            ? EMPTY_VALUE
                                            : formatSpeed(summary.totalSpeed)
                                })}
                            </span>
                            {summary.totalsKnown ? (
                                <>
                                    <span aria-hidden="true">·</span>
                                    <span>
                                        {t(
                                            'view.media_library.summary_longest_remaining',
                                            {
                                                time: durationLabel(
                                                    summary.longestRemainingSeconds,
                                                    t
                                                )
                                            }
                                        )}
                                    </span>
                                </>
                            ) : null}
                        </p>
                    ) : null}
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="media-library-downloads-refresh"
                        onClick={() => {
                            void load();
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
                    data-testid="media-library-downloads-error"
                >
                    {error}
                </p>
            ) : null}

            {loading && jobs.length === 0 ? (
                <LoadingState variant="panel" />
            ) : null}

            {!loading && jobs.length === 0 && !error ? (
                <EmptyState
                    icon={DownloadIcon}
                    variant="panel"
                    className="rounded-lg border border-dashed"
                    title={t('view.media_library.downloads_empty_title')}
                    description={t(
                        'view.media_library.downloads_empty_description'
                    )}
                />
            ) : null}

            {jobs.length > 0 && visibleJobs.length === 0 ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="media-library-downloads-filter-empty"
                >
                    {t('view.media_library.downloads_filter_empty')}
                </p>
            ) : null}

            {visibleJobs.length > 0 ? (
                <Table data-testid="media-library-downloads-table">
                    <TableHeader>
                        <TableRow>
                            <TableHead>
                                {t('view.media_library.column_file')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_library.column_size')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_library.column_progress')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_library.column_speed')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_library.column_status')}
                            </TableHead>
                            <TableHead>
                                {t('view.media_library.column_actions')}
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {visibleJobs.map((job) => (
                            <DownloadRow
                                key={job.id}
                                job={job}
                                speed={speeds.get(job.id) ?? null}
                                endedAtMs={endTimes.get(job.id) ?? null}
                                nowMs={nowMs}
                                onAction={(action) => {
                                    void runAction(action);
                                }}
                                onRemove={handleRemove}
                                onRequestDelete={setPendingDelete}
                                onTranscode={handleTranscode}
                                onRetry={handleRetry}
                            />
                        ))}
                    </TableBody>
                </Table>
            ) : null}

            <AlertDialog
                open={pendingDelete !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setPendingDelete(null);
                    }
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('view.media_library.delete_file_title')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('view.media_library.delete_file_description', {
                                name: pendingDelete?.fileName ?? ''
                            })}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>
                            {t('common.actions.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction
                            variant="destructive"
                            data-testid="media-library-download-delete-confirm"
                            onClick={() => {
                                if (pendingDelete) {
                                    handleRemove(pendingDelete.id, true);
                                }
                                setPendingDelete(null);
                            }}
                        >
                            {t('view.media_library.delete_file')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {mediaToolDialog}
        </div>
    );
}
