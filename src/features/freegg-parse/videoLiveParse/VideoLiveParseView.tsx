import {
    ClockIcon,
    CopyIcon,
    DownloadIcon,
    ExternalLinkIcon,
    FlameIcon,
    HardDriveIcon,
    RadioIcon,
    SparklesIcon,
    UploadIcon,
    UserIcon
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';

import { IndeterminateProgress } from '@/components/IndeterminateProgress';
import { EmptyState } from '@/components/layout/PageScaffold';
import {
    findJobByUrl,
    formatProgressText,
    formatSpeed,
    isActiveDownloadStatus,
    progressPercent
} from '@/features/media-library/mediaLibraryModel';
import {
    cancelDownload,
    getServerUrlFor,
    resumeDownload,
    revealDownload,
    startDownload
} from '@/features/media-library/mediaTransferRepository';
import { useMediaDownloadJobs } from '@/features/media-library/useMediaDownloadJobs';
import {
    startBiliMerge,
    startDanmakuBurn,
    startRecordLive,
    startUpload
} from '@/features/media-tools/mediaJobActions';
import {
    isMp4Path,
    sanitizeFileName
} from '@/features/media-tools/mediaJobModel';
import { MediaJobResultActions } from '@/features/media-tools/MediaJobResultActions';
import { MediaJobsIndicator } from '@/features/media-tools/MediaJobsIndicator';
import type { MediaJob } from '@/features/media-tools/mediaToolsRepository';
import { useJobStarter } from '@/features/media-tools/useJobStarter';
import { useMediaJobs } from '@/features/media-tools/useMediaJobs';
import {
    useVrchatLinkChain,
    type VrchatLinkChainInput
} from '@/features/media-tools/useVrchatLinkChain';
import { VrchatLinkChainPanel } from '@/features/media-tools/VrchatLinkChainPanel';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import type { MediaDownloadStatus } from '@/platform/tauri/bindings';
import { copyTextToClipboard } from '@/services/clipboardService';
import { openExternalLink } from '@/services/entityMediaService';
import { toast } from '@/services/toastService';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Card, CardContent } from '@/ui/shadcn/card';
import { Input } from '@/ui/shadcn/input';
import { Progress } from '@/ui/shadcn/progress';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';
import { Spinner } from '@/ui/shadcn/spinner';

import { freeggUrl } from '../freeggApiRepository';
import { useVideoLiveParse } from './useVideoLiveParse';
import {
    buildDouyinStreamPath,
    buildStablePath,
    formatDuration,
    formatSize,
    platformsForMode,
    type BiliLiveInfoData,
    type BiliVideoData,
    type DouyinVideoData,
    type LiveRoomData,
    type ParseMode,
    type ParsePlatform
} from './VideoLiveParseModel';

/** 网站上的同款页面，解析失败或想看原版时从这里打开。 */
const WEBSITE_URL = 'https://egg.freegg.top/#/bili';

const MODE_LABEL_KEYS: Record<ParseMode, string> = {
    video: 'view.freegg_video.mode_video',
    live: 'view.freegg_video.mode_live'
};

const PLATFORM_LABEL_KEYS: Record<ParsePlatform, string> = {
    bili: 'view.freegg_video.platform_bili',
    douyin: 'view.freegg_video.platform_douyin',
    douyu: 'view.freegg_video.platform_douyu',
    huya: 'view.freegg_video.platform_huya'
};

function SegmentedButtons<T extends string>({
    items,
    value,
    testIdPrefix,
    onChange
}: {
    items: readonly { value: T; label: string }[];
    value: T;
    testIdPrefix: string;
    onChange: (value: T) => void;
}) {
    return (
        <div className="bg-muted/60 flex w-fit items-center gap-0.5 rounded-lg p-0.5">
            {items.map((item) => (
                <Button
                    key={item.value}
                    type="button"
                    size="sm"
                    variant={item.value === value ? 'default' : 'ghost'}
                    aria-pressed={item.value === value}
                    data-testid={`${testIdPrefix}-${item.value}`}
                    onClick={() => onChange(item.value)}
                >
                    {item.label}
                </Button>
            ))}
        </div>
    );
}

/** 封面 + 标题 + 一行元信息（UP 主 / 时长 / 体积）+ 徽标；时长与体积传 null 时显示占位，不传则整项不显示。 */
function ResultHeader({
    cover,
    title,
    owner,
    duration,
    size,
    badges
}: {
    cover?: string | null;
    title?: string | null;
    owner?: string | null;
    duration?: number | null;
    size?: number | null;
    badges?: ReactNode;
}) {
    return (
        <div className="flex min-w-0 gap-3">
            {cover ? (
                <img
                    className="bg-muted h-20 w-32 shrink-0 rounded-md border object-cover"
                    src={cover}
                    alt={title || ''}
                    loading="lazy"
                />
            ) : null}
            <div className="flex min-w-0 flex-col gap-1.5">
                <p className="line-clamp-2 text-sm font-medium break-words">
                    {title || '—'}
                </p>
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {owner ? (
                        <span className="flex items-center gap-1">
                            <UserIcon className="size-3.5" />
                            {owner}
                        </span>
                    ) : null}
                    {duration === undefined ? null : (
                        <span className="flex items-center gap-1">
                            <ClockIcon className="size-3.5" />
                            {formatDuration(duration)}
                        </span>
                    )}
                    {size === undefined ? null : (
                        <span className="flex items-center gap-1">
                            <HardDriveIcon className="size-3.5" />
                            {formatSize(size)}
                        </span>
                    )}
                </div>
                {badges ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                        {badges}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

/** 一条可复制的地址：左边原样显示，右边复制，下面跟一句说明。 */
function CopyLinkRow({
    url,
    label,
    hint
}: {
    url: string;
    label: string;
    hint?: string;
}) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex min-w-0 items-center gap-2">
                <code
                    className="bg-muted/50 min-w-0 flex-1 truncate rounded-md border px-2 py-1 text-xs"
                    title={url}
                    data-testid="video-live-parse-link"
                >
                    {url}
                </code>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="video-live-parse-copy"
                    onClick={() => {
                        void copyTextToClipboard(url, {
                            successMessage: t('view.freegg_parse.copied'),
                            errorMessage: t('view.freegg_parse.copy_failed')
                        });
                    }}
                >
                    <CopyIcon data-icon="inline-start" />
                    {label}
                </Button>
            </div>
            {hint ? (
                <p className="text-muted-foreground text-xs">{hint}</p>
            ) : null}
        </div>
    );
}

/** 结果卡片里的播放器；解析出来的视频不带字幕轨，所以关掉 a11y 的字幕检查。 */
function ResultVideo({ src }: { src: string }) {
    return (
        // oxlint-disable-next-line jsx-a11y/media-has-caption -- 解析结果没有字幕轨可给
        <video
            className="bg-muted aspect-video w-full rounded-lg"
            controls
            preload="metadata"
            src={src}
        />
    );
}

/**
 * 结果卡片里的下载条：点「下载」起任务，进行中显示进度与「取消」，
 * 完成后提示并给出可复制到 VRChat 播放器的本机链接。
 */
function VideoDownloadRow({
    url,
    fileName,
    referer
}: {
    url: string;
    fileName: string;
    referer?: string;
}) {
    const { t } = useTranslation();
    const { jobs, jobsById, upsertJob } = useMediaDownloadJobs();
    const [jobId, setJobId] = useState<string | null>(null);
    const [starting, setStarting] = useState(false);
    const statusRef = useRef<MediaDownloadStatus | null>(null);

    const tracked = jobId ? (jobsById.get(jobId) ?? null) : null;
    // 页面重开后接不上 jobId，退回按地址找（进行中的优先）。
    const job = tracked ?? findJobByUrl(jobs, url);
    const inFlight =
        job !== null &&
        (isActiveDownloadStatus(job.status) || job.status === 'paused');

    useEffect(() => {
        // 只对本次点「下载」起的任务报完成 / 失败，免得重开页面时重复弹提示。
        if (!tracked || statusRef.current === tracked.status) {
            return;
        }
        statusRef.current = tracked.status;
        if (tracked.status === 'completed') {
            toast.add({
                type: 'success',
                title: t('view.freegg_video.download_done', {
                    name: tracked.fileName
                }),
                actionProps: {
                    children: t('view.media_library.open_folder'),
                    onClick: () => {
                        void revealDownload(tracked.id);
                    }
                }
            });
        } else if (tracked.status === 'failed') {
            toast.add({
                type: 'error',
                title: t('view.freegg_video.download_failed'),
                description: tracked.error ?? undefined
            });
        }
    }, [t, tracked]);

    const reportError = useCallback(
        (error: unknown) => {
            toast.add({
                type: 'error',
                title: userFacingErrorMessage(
                    error,
                    t('common.error.action_failed')
                )
            });
        },
        [t]
    );

    const handleStart = useCallback(async () => {
        setStarting(true);
        statusRef.current = null;
        try {
            const started = await startDownload({
                url,
                fileName,
                referer: referer ?? null
            });
            upsertJob(started);
            setJobId(started.id);
            toast.add({
                type: 'info',
                title: t('view.freegg_video.download_started', {
                    name: started.fileName
                })
            });
        } catch (startError) {
            toast.add({
                type: 'error',
                title: t('view.freegg_video.download_failed'),
                description: userFacingErrorMessage(
                    startError,
                    t('common.error.action_failed')
                )
            });
        } finally {
            setStarting(false);
        }
    }, [fileName, referer, t, upsertJob, url]);

    const handleCancel = useCallback(
        (id: string) => {
            void cancelDownload(id).then(upsertJob).catch(reportError);
        },
        [reportError, upsertJob]
    );

    const handleResume = useCallback(
        (id: string) => {
            void resumeDownload(id).then(upsertJob).catch(reportError);
        },
        [reportError, upsertJob]
    );

    const handleCopyLocalLink = useCallback(
        (name: string) => {
            void getServerUrlFor(name)
                .then((localUrl) =>
                    copyTextToClipboard(localUrl, {
                        successMessage: t('view.freegg_parse.copied'),
                        errorMessage: t('view.freegg_parse.copy_failed')
                    })
                )
                .catch(reportError);
        },
        [reportError, t]
    );

    if (!url) {
        return null;
    }

    if (inFlight && job) {
        return (
            <div
                className="flex min-w-0 flex-col gap-1.5"
                data-testid="video-live-parse-download-progress"
            >
                {progressPercent(job) === null ? (
                    <IndeterminateProgress />
                ) : (
                    <Progress value={progressPercent(job)} />
                )}
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                    <span>
                        {job.status === 'paused'
                            ? t('view.media_library.status_paused')
                            : t('view.freegg_video.downloading')}
                    </span>
                    <span>{formatProgressText(job)}</span>
                    <span>{formatSpeed(job.bytesPerSecond)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {job.status === 'paused' ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="video-live-parse-download-resume"
                            onClick={() => handleResume(job.id)}
                        >
                            {t('view.media_library.resume')}
                        </Button>
                    ) : null}
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="video-live-parse-download-cancel"
                        onClick={() => handleCancel(job.id)}
                    >
                        {t('view.freegg_video.cancel')}
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-wrap items-center gap-2">
            <Button
                type="button"
                size="sm"
                disabled={starting}
                data-testid="video-live-parse-download"
                onClick={() => {
                    void handleStart();
                }}
            >
                <DownloadIcon data-icon="inline-start" />
                {t('view.freegg_video.download')}
            </Button>
            {job?.status === 'completed' ? (
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="video-live-parse-copy-local-link"
                    onClick={() => handleCopyLocalLink(job.fileName)}
                >
                    {t('view.freegg_video.copy_local_link')}
                </Button>
            ) : null}
        </div>
    );
}

/**
 * 直播结果上的「录制直播」：起录制任务并跳到「处理任务」页签。
 *
 * 用户在任务列表里点「取消」就是停止录制，停止后任务给出本机 mp4。
 * 直播地址用的是页面上的那条稳定地址（网站中转），不需要 Referer。
 */
function RecordLiveButton({ url, title }: { url: string; title: string }) {
    const { t } = useTranslation();
    const { start, dialog } = useJobStarter();
    const [starting, setStarting] = useState(false);

    const handleStart = useCallback(async () => {
        if (!url || starting) {
            return;
        }
        setStarting(true);
        try {
            await start(
                () =>
                    startRecordLive({
                        videoUrl: url,
                        referer: null,
                        fileName: sanitizeFileName(title) || 'live'
                    }),
                { openJobs: true }
            );
        } finally {
            setStarting(false);
        }
    }, [start, starting, title, url]);

    return (
        <>
            <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={starting}
                data-testid="video-live-parse-record-live"
                onClick={() => {
                    void handleStart();
                }}
            >
                {starting ? (
                    <Spinner data-icon="inline-start" />
                ) : (
                    <RadioIcon data-icon="inline-start" />
                )}
                {t('view.media_tools.record_live')}
            </Button>
            {dialog}
        </>
    );
}

function DouyinVideoResult({
    data,
    input
}: {
    data: DouyinVideoData;
    input: string;
}) {
    const { t } = useTranslation();
    // 直链要带抖音 Referer，播放器里放不了，统一走网站的中转地址。
    const streamUrl = freeggUrl(buildDouyinStreamPath(data.input || input));
    return (
        <div className="flex flex-col gap-3" data-testid="result-douyin-video">
            <ResultHeader
                cover={data.cover}
                title={data.title}
                owner={data.owner}
                duration={data.duration}
            />
            <ResultVideo src={streamUrl} />
            <CopyLinkRow
                url={streamUrl}
                label={t('view.freegg_video.copy_link')}
                hint={t('view.freegg_video.hint_vrchat')}
            />
            <VideoDownloadRow
                url={streamUrl}
                fileName={`${data.title || 'video'}.mp4`}
            />
        </div>
    );
}

function LiveRoomResult({
    data,
    input,
    platform
}: {
    data: LiveRoomData;
    input: string;
    platform: ParsePlatform;
}) {
    const { t } = useTranslation();
    const stableUrl = freeggUrl(
        buildStablePath(data.platform || platform, data.input || input)
    );
    return (
        <div className="flex flex-col gap-3" data-testid="result-live-room">
            <ResultHeader
                cover={data.cover}
                title={data.title}
                owner={data.owner}
                badges={
                    <>
                        {data.status ? (
                            <Badge
                                variant={data.live ? 'default' : 'secondary'}
                            >
                                {data.status}
                            </Badge>
                        ) : null}
                        {data.areaName ? (
                            <Badge variant="outline">{data.areaName}</Badge>
                        ) : null}
                    </>
                }
            />
            {data.note ? (
                <p className="text-muted-foreground text-xs">{data.note}</p>
            ) : null}
            <CopyLinkRow
                url={stableUrl}
                label={t('view.freegg_parse.copy')}
                hint={t('view.freegg_video.hint_vrchat')}
            />
            {data.live !== false ? (
                <div className="flex flex-wrap items-center gap-2">
                    <RecordLiveButton
                        url={stableUrl}
                        title={data.title || ''}
                    />
                </div>
            ) : null}
        </div>
    );
}

function BiliLiveResult({ data }: { data: BiliLiveInfoData }) {
    const { t } = useTranslation();
    const live = data.live === true;
    return (
        <div className="flex flex-col gap-3" data-testid="result-bili-live">
            <ResultHeader
                title={data.title}
                owner={data.owner}
                badges={
                    <>
                        {live ? null : (
                            <Badge variant="secondary">
                                {t('view.freegg_video.not_live')}
                            </Badge>
                        )}
                        {data.liveStatus === 2 ? (
                            <Badge variant="outline">
                                {t('view.freegg_video.carousel')}
                            </Badge>
                        ) : null}
                        {data.areaName ? (
                            <Badge variant="outline">{data.areaName}</Badge>
                        ) : null}
                        {live && data.qnLabel ? (
                            <Badge variant="secondary">{data.qnLabel}</Badge>
                        ) : null}
                    </>
                }
            />
            {data.streamError ? (
                <p className="text-destructive text-xs">{data.streamError}</p>
            ) : null}
            {live && data.stableUrl ? (
                <>
                    <CopyLinkRow
                        url={freeggUrl(data.stableUrl)}
                        label={t('view.freegg_parse.copy')}
                        hint={t('view.freegg_video.hint_vrchat')}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                        <RecordLiveButton
                            url={freeggUrl(data.stableUrl)}
                            title={data.title || ''}
                        />
                    </div>
                </>
            ) : null}
        </div>
    );
}

function pageLabel(page: {
    page?: number | null;
    part?: string | null;
}): string {
    return `P${page.page ?? ''} ${page.part ?? ''}`.trim();
}

/**
 * B 站结果卡片上的本机处理入口：升 1080P、弹幕烧录、上传公开链接。
 *
 * 「弹幕烧录」与「上传公开链接」要等这个视频有了本地文件（下载完成或合并完成）才出现；
 * 合并任务的输出名就是 `<标题>.mp4`，页面重开后靠它接上之前的任务。
 */
function BiliMediaToolsRow({ data }: { data: BiliVideoData }) {
    const { t } = useTranslation();
    const { start, dialog } = useJobStarter();
    const downloads = useMediaDownloadJobs();
    const { jobs, byId, upsertJob } = useMediaJobs();
    const chain = useVrchatLinkChain();
    const [jobId, setJobId] = useState<string | null>(null);
    const [starting, setStarting] = useState(false);

    const bvid = data.bvid ?? '';
    const cid = data.currentCid ?? data.pages?.[0]?.cid ?? null;
    const title = data.title || 'video';
    const playUrl = data.play?.url ?? '';

    const downloadJob = findJobByUrl(downloads.jobs, playUrl);
    const mergeJob = jobs.find(
        (job) =>
            job.kind === 'merge_dash' &&
            job.status === 'completed' &&
            job.label === `${title}.mp4`
    );
    const localPath =
        downloadJob?.status === 'completed'
            ? downloadJob.targetPath
            : (mergeJob?.outputPath ?? null);

    const tracked = jobId ? (byId.get(jobId) ?? null) : null;

    /** 解析结果里没有分流信息：任务链先试合并，起不来再退回这条直链。 */
    const resolveChainInput = useCallback(
        (withDanmaku: boolean): VrchatLinkChainInput => ({
            bvid,
            cid: cid as number,
            title,
            withDanmaku,
            plainUrl: playUrl || null
        }),
        [bvid, cid, playUrl, title]
    );

    const handleStart = useCallback(
        async (action: () => Promise<MediaJob>) => {
            setStarting(true);
            try {
                const started = await start(action);
                if (started) {
                    // 不等事件：起任务的返回值就是第一条快照，先盖进本地表。
                    upsertJob(started);
                    setJobId(started.id);
                }
            } finally {
                setStarting(false);
            }
        },
        [start, upsertJob]
    );

    // 没有 bvid 就没法向 B 站要分流，整行入口都不给。
    if (!bvid) {
        return null;
    }

    return (
        <div
            className="flex min-w-0 flex-col gap-2"
            data-testid="video-live-parse-media-tools"
        >
            <div className="flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={starting || cid === null}
                    data-testid="video-live-parse-merge-1080p"
                    onClick={() => {
                        if (cid === null) {
                            return;
                        }
                        void handleStart(() =>
                            startBiliMerge({ bvid, cid, title })
                        );
                    }}
                >
                    <SparklesIcon data-icon="inline-start" />
                    {t('view.media_tools.upgrade_1080p')}
                </Button>
                {localPath && cid !== null ? (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={starting}
                        data-testid="video-live-parse-burn-danmaku"
                        onClick={() => {
                            if (cid === null) {
                                return;
                            }
                            void handleStart(() =>
                                startDanmakuBurn({
                                    inputPath: localPath,
                                    cid,
                                    title
                                })
                            );
                        }}
                    >
                        <FlameIcon data-icon="inline-start" />
                        {t('view.media_tools.burn_danmaku')}
                    </Button>
                ) : null}
                {localPath && isMp4Path(localPath) ? (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={starting}
                        data-testid="video-live-parse-upload-public"
                        onClick={() => {
                            void handleStart(() =>
                                startUpload({ path: localPath })
                            );
                        }}
                    >
                        <UploadIcon data-icon="inline-start" />
                        {t('view.media_tools.upload_public_link')}
                    </Button>
                ) : null}
            </div>

            {tracked ? (
                <MediaJobsIndicator job={tracked} onUpdated={upsertJob} />
            ) : null}
            {tracked?.status === 'completed' ? (
                <MediaJobResultActions
                    job={tracked}
                    onUpload={() => {
                        if (!localPath) {
                            return;
                        }
                        void handleStart(() =>
                            startUpload({ path: localPath })
                        );
                    }}
                />
            ) : null}
            {/* 一键「下载 → 弹幕烧录 → 上传」，结果直接贴进 VRChat 播放器。 */}
            <VrchatLinkChainPanel
                chain={chain}
                resolveInput={resolveChainInput}
                disabled={cid === null}
                testId="video-live-parse-vrchat-link"
            />
            {dialog}
        </div>
    );
}

function BiliVideoResult({
    data,
    loading,
    onSelectPage
}: {
    data: BiliVideoData;
    loading: boolean;
    onSelectPage: (cid: number) => void;
}) {
    const { t } = useTranslation();
    const pages = data.pages ?? [];
    const playUrl = data.play?.url ?? '';
    const currentPage =
        pages.find((page) => page.cid === data.currentCid) ?? pages[0];
    return (
        <div className="flex flex-col gap-3" data-testid="result-bili-video">
            <ResultHeader
                cover={data.cover}
                title={data.title}
                owner={data.owner}
                duration={data.duration}
                size={data.play?.size}
                badges={
                    data.qualityLabel ? (
                        <Badge variant="secondary">{data.qualityLabel}</Badge>
                    ) : null
                }
            />
            {pages.length > 1 ? (
                <div className="flex min-w-0 items-center gap-2">
                    <span className="text-muted-foreground shrink-0 text-xs">
                        {t('view.freegg_video.page_label')}
                    </span>
                    <Select
                        value={String(data.currentCid ?? '')}
                        disabled={loading}
                        onValueChange={(next) => {
                            if (next) {
                                onSelectPage(Number(next));
                            }
                        }}
                    >
                        <SelectTrigger
                            size="sm"
                            className="min-w-48"
                            aria-label={t('view.freegg_video.page_label')}
                            data-testid="video-live-parse-page-select"
                        >
                            <SelectValue>
                                {currentPage ? pageLabel(currentPage) : ''}
                            </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectGroup>
                                {pages.map((page) => (
                                    <SelectItem
                                        key={String(page.cid)}
                                        value={String(page.cid)}
                                    >
                                        {pageLabel(page)}
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                </div>
            ) : null}
            {playUrl ? <ResultVideo src={playUrl} /> : null}
            {playUrl ? (
                <CopyLinkRow
                    url={playUrl}
                    label={t('view.freegg_video.copy_direct_link')}
                    hint={t('view.freegg_video.direct_link_temporary')}
                />
            ) : null}
            {playUrl ? (
                // B 站直链要带站内 Referer 才会给流，下载器里补上。
                <VideoDownloadRow
                    url={playUrl}
                    fileName={`${data.title || 'video'}.mp4`}
                    referer="https://www.bilibili.com/"
                />
            ) : null}
            <BiliMediaToolsRow data={data} />
        </div>
    );
}

export function VideoLiveParseView() {
    const { t } = useTranslation();
    const {
        input,
        platform,
        mode,
        loading,
        result,
        error,
        setInputText,
        selectPlatform,
        selectMode,
        submit,
        selectPage,
        paste
    } = useVideoLiveParse();

    return (
        <div className="flex min-w-0 flex-col gap-4">
            <Card className="shrink-0">
                <CardContent className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <SegmentedButtons
                            items={(['video', 'live'] as const).map(
                                (value) => ({
                                    value,
                                    label: t(MODE_LABEL_KEYS[value])
                                })
                            )}
                            value={mode}
                            testIdPrefix="video-live-parse-mode"
                            onChange={selectMode}
                        />
                        <SegmentedButtons
                            items={platformsForMode(mode).map((value) => ({
                                value,
                                label: t(PLATFORM_LABEL_KEYS[value])
                            }))}
                            value={platform}
                            testIdPrefix="video-live-parse-platform"
                            onChange={selectPlatform}
                        />
                        <Button
                            type="button"
                            variant="link"
                            size="sm"
                            className="text-muted-foreground ml-auto h-auto p-0 text-xs"
                            data-testid="video-live-parse-open-website"
                            onClick={() => {
                                void openExternalLink(WEBSITE_URL);
                            }}
                        >
                            {t('view.freegg_parse.open_on_website')}
                            <ExternalLinkIcon data-icon="inline-end" />
                        </Button>
                    </div>

                    <form
                        className="flex min-w-0 flex-wrap items-center gap-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            submit();
                        }}
                    >
                        <Input
                            className="min-w-40 flex-1"
                            value={input}
                            placeholder={t(
                                'view.freegg_video.input_placeholder'
                            )}
                            aria-label={t(
                                'view.freegg_video.input_placeholder'
                            )}
                            data-testid="video-live-parse-input"
                            onChange={(event) => {
                                setInputText(event.target.value);
                            }}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            data-testid="video-live-parse-paste"
                            onClick={() => {
                                void paste();
                            }}
                        >
                            {t('view.freegg_parse.paste')}
                        </Button>
                        <Button
                            type="submit"
                            disabled={loading || !input.trim()}
                            data-testid="video-live-parse-submit"
                        >
                            {loading ? (
                                <Spinner data-icon="inline-start" />
                            ) : null}
                            {t('view.freegg_parse.parse')}
                        </Button>
                    </form>

                    {error ? (
                        <p
                            className="text-destructive text-xs"
                            role="alert"
                            data-testid="video-live-parse-error"
                        >
                            {error}
                        </p>
                    ) : null}
                </CardContent>
            </Card>

            {result ? (
                <Card className="min-w-0">
                    <CardContent className="flex min-w-0 flex-col gap-3">
                        {loading ? (
                            <div className="text-muted-foreground flex items-center gap-2 text-xs">
                                <Spinner className="size-3.5" />
                                {t('view.freegg_video.parsing')}
                            </div>
                        ) : null}
                        {result.kind === 'douyin-video' ? (
                            <DouyinVideoResult
                                data={result.data}
                                input={result.input}
                            />
                        ) : null}
                        {result.kind === 'live-room' ? (
                            <LiveRoomResult
                                data={result.data}
                                input={result.input}
                                platform={result.platform}
                            />
                        ) : null}
                        {result.kind === 'bili-live' ? (
                            <BiliLiveResult data={result.data} />
                        ) : null}
                        {result.kind === 'bili-video' ? (
                            <BiliVideoResult
                                data={result.data}
                                loading={loading}
                                onSelectPage={selectPage}
                            />
                        ) : null}
                    </CardContent>
                </Card>
            ) : null}

            {!result && loading ? (
                <Card>
                    <CardContent className="text-muted-foreground flex items-center gap-2 text-sm">
                        <Spinner />
                        {t('view.freegg_video.parsing')}
                    </CardContent>
                </Card>
            ) : null}

            {!result && !loading && !error ? (
                <EmptyState
                    icon={RadioIcon}
                    variant="panel"
                    className="rounded-lg border border-dashed"
                    title={t('view.freegg_video.empty_title')}
                    description={t('view.freegg_video.empty_description')}
                />
            ) : null}
        </div>
    );
}
