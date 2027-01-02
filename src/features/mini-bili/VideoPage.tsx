// 播放页：铺满内容宽度的 16:9 播放器 + 标题 / UP 主 / 数据 / 简介 / 操作 + 评论区。
//
// 播放器画在一个吸顶锚点里：滚评论时视频一直在；滚过大播放器之后
// 收成一条吸顶小栏（左小窗 + 标题 + 「返回」），滚回顶部再展开（见 `useStickyPlayer`）。
// 只读：不发弹幕、不点赞、不投币、不收藏、不关注。

import {
    ArrowLeftIcon,
    ClapperboardIcon,
    DownloadIcon,
    ExternalLinkIcon,
    Link2Icon,
    ListPlusIcon,
    TriangleAlertIcon,
    UploadIcon,
    UserIcon
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type RefObject
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { BackgroundPlaybackToggle } from '@/features/media-auto-pause/MediaAutoPausedPlaceholder';
import { startDownload } from '@/features/media-library/mediaTransferRepository';
import {
    BILI_REFERER,
    mediaErrorText,
    startBiliMerge,
    startUpload
} from '@/features/media-tools/mediaJobActions';
import { isMp4Path } from '@/features/media-tools/mediaJobModel';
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
import type { WatchItem } from '@/features/party/channel/channelProtocol';
import { channelErrorTextKey } from '@/features/party/channel/channelSelectors';
import {
    CHANNEL_ROUTE,
    CINEMA_ROUTE,
    useChannelStore
} from '@/features/party/channel/channelStore';
import { cinemaOriginState } from '@/features/party/cinema/cinemaOrigin';
import { createWatchItemUid } from '@/features/party/cinema/watchItemUid';
// 控制器只在用户点击时才加载：小B站的页面（和它们的单测）不应该因为「送进放映厅」
// 这个按钮就背上整个频道会话层和网易云播放器。
import { runChannelAction } from '@/features/party/shell/controller';
import { cn } from '@/lib/utils';
import { openExternalLink } from '@/services/entityMediaService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger
} from '@/ui/shadcn/collapsible';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/shadcn/popover';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';
import { Spinner } from '@/ui/shadcn/spinner';

import { CommentsPanel } from './CommentsPanel';
import {
    buildDownloadQualities,
    formatCount,
    formatPubDate,
    normalizeImageUrl,
    type BiliDownloadQuality
} from './miniBiliModel';
import {
    biliPlayUrls,
    biliVideoDetail,
    type BiliVideoDetail
} from './miniBiliRepository';
import { BiliPlayer } from './player/BiliPlayer';
import type {
    MiniBiliDetailTarget,
    MiniBiliErrorText,
    MiniBiliUploaderTarget
} from './useMiniBili';
import { useStickyPlayer } from './useStickyPlayer';

const BILI_VIDEO_PAGE = 'https://www.bilibili.com/video/';

function pageLabel(page: { page: number; part: string }) {
    return `P${page.page || ''} ${page.part || ''}`.trim();
}

export function VideoPage({
    target,
    loggedIn,
    onBack,
    onCopyLink,
    onOpenUploader,
    pendingLink,
    describeError,
    scrollRef,
    reloadNonce = 0,
    playRequestNonce = 0
}: {
    target: MiniBiliDetailTarget;
    /** B 站是否已登录：决定「下载」菜单里 720P 以上的档位能不能选。 */
    loggedIn: boolean;
    /** 「返回」：回到上一个列表与它之前的滚动位置。 */
    onBack: () => void;
    onCopyLink: (target: MiniBiliDetailTarget) => void;
    onOpenUploader: (target: MiniBiliUploaderTarget) => void;
    pendingLink: string | null;
    describeError: (error: unknown) => MiniBiliErrorText;
    /** 页面自己的滚动容器：吸顶与「滚过播放器」的判定都挂在它上面。 */
    scrollRef: RefObject<HTMLElement | null>;
    /** 悬浮控件的「刷新」：变一次就重新拉详情与播放地址。 */
    reloadNonce?: number;
    /** 外部提示上的「播放」请求计数。 */
    playRequestNonce?: number;
}) {
    const { t, i18n } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const confirm = useModalStore((state) => state.confirm);
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);

    const [detail, setDetail] = useState<BiliVideoDetail | null>(null);
    const [cid, setCid] = useState<number | null>(null);
    const [playUrl, setPlayUrl] = useState<string | null>(null);
    /** 进度式直链的清晰度档位：没有分流时它可以走下载管理。 */
    const [playQuality, setPlayQuality] = useState<number | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [playLoading, setPlayLoading] = useState(false);
    const [error, setError] = useState<MiniBiliErrorText>(null);
    const [descOpen, setDescOpen] = useState(false);
    // 记住「从这个页面起的最新任务」；换了视频就不算。
    const [tracked, setTracked] = useState<{
        bvid: string;
        id: string;
    } | null>(null);
    const [starting, setStarting] = useState(false);
    // 「下载」菜单：打开时才去拉清晰度列表
    const [menuOpen, setMenuOpen] = useState(false);
    const [qualities, setQualities] = useState<BiliDownloadQuality[] | null>(
        null
    );
    const [qualitiesLoading, setQualitiesLoading] = useState(false);
    const [qualitiesError, setQualitiesError] =
        useState<MiniBiliErrorText>(null);
    const { start, dialog } = useJobStarter();
    const { jobs, byId, upsertJob } = useMediaJobs();
    const chain = useVrchatLinkChain();
    const { anchorRef, spacerRef, compact, offset } =
        useStickyPlayer(scrollRef);

    const bvid = target.bvid;
    const title = detail?.title || 'video';
    const ownerFace = normalizeImageUrl(detail?.ownerFace);

    /**
     * 外部目标（`detailTarget`）带来的分P。
     *
     * - 详情回来后优先按它选（那一P确实存在才用），否则用接口给的默认分P；
     * - 外部目标换了（同一个 BV 换分P、或重新打开同一P）：详情不用重拉，只把选中的分P对齐过去；
     * - 用户在页面里自己换的分P不动。
     */
    const targetRef = useRef(target);
    const appliedTargetRef = useRef<MiniBiliDetailTarget | null>(null);
    useEffect(() => {
        targetRef.current = target;
    }, [target]);

    const applyTargetCid = useCallback((pages: BiliVideoDetail['pages']) => {
        const requested = targetRef.current.cid;
        if (
            requested &&
            requested > 0 &&
            pages.some((page) => page.cid === requested)
        ) {
            setCid(requested);
            return true;
        }
        return false;
    }, []);

    const trackedJob =
        tracked && tracked.bvid === bvid
            ? (byId.get(tracked.id) ?? null)
            : null;
    // 合并任务的输出名是 `<标题>.mp4`，重开页面时靠它找到之前的本机文件。
    const mergedJob = jobs.find(
        (job) =>
            job.kind === 'merge_dash' &&
            job.status === 'completed' &&
            job.label === `${title}.mp4`
    );
    const localPath =
        trackedJob?.kind === 'merge_dash' && trackedJob.status === 'completed'
            ? trackedJob.outputPath
            : (mergedJob?.outputPath ?? null);

    const handleStart = async (action: () => Promise<MediaJob>) => {
        setStarting(true);
        try {
            const started = await start(action);
            if (started) {
                // 不等事件：起任务的返回值就是第一条快照，先盖进本地表。
                upsertJob(started);
                setTracked({ bvid, id: started.id });
            }
        } finally {
            setStarting(false);
        }
    };

    // 打开时拉详情（分 P、统计、简介都在这里）
    useEffect(() => {
        if (!bvid) {
            return;
        }
        let active = true;
        setDetail(null);
        setCid(null);
        setPlayUrl(null);
        setPlayQuality(null);
        setError(null);
        setQualities(null);
        setQualitiesError(null);
        setMenuOpen(false);
        setDetailLoading(true);
        const load = async () => {
            try {
                const data = await biliVideoDetail({ bvid });
                if (!active) {
                    return;
                }
                setDetail(data);
                // 外部指定了分P且它存在：按它选；否则用接口给的默认分P。
                if (!applyTargetCid(data.pages)) {
                    setCid(data.cid);
                }
                // 简介短的直接展开，长的留给用户自己点开
                setDescOpen(data.desc.length <= 120);
            } catch (loadError) {
                if (!active) {
                    return;
                }
                setError(describeError(loadError));
            } finally {
                if (active) {
                    setDetailLoading(false);
                }
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [applyTargetCid, bvid, describeError, reloadNonce]);

    // 外部目标换了：详情已经在了就不用重拉，只把选中的分P对齐过去。
    useEffect(() => {
        if (target === appliedTargetRef.current) {
            return;
        }
        appliedTargetRef.current = target;
        if (!detail || detail.bvid !== bvid) {
            // 详情还没回来（或手里的是另一个视频的）：加载完成时按最新的目标选。
            return;
        }
        if (!applyTargetCid(detail.pages)) {
            setCid(detail.cid);
        }
    }, [applyTargetCid, bvid, detail, target]);

    // 详情或分 P 变化后拉 720P 的 mp4 直链
    useEffect(() => {
        if (!bvid || !cid) {
            return;
        }
        let active = true;
        setPlayUrl(null);
        setPlayQuality(null);
        setPlayLoading(true);
        const load = async () => {
            try {
                const play = await biliPlayUrls({ bvid, cid, dash: false });
                if (!active) {
                    return;
                }
                const url = play.durl[0]?.url ?? null;
                setPlayUrl(url);
                setPlayQuality(play.quality ?? null);
                if (!url) {
                    setError('');
                }
            } catch (loadError) {
                if (!active) {
                    return;
                }
                setError(describeError(loadError));
            } finally {
                if (active) {
                    setPlayLoading(false);
                }
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [bvid, cid, describeError, reloadNonce]);

    /** 清晰度列表（声明支持 + 真正有 DASH 分流的）；不碰组件状态，菜单与任务链共用。 */
    const fetchQualities = useCallback(async () => {
        const play = await biliPlayUrls({
            bvid,
            cid: cid as number,
            dash: true,
            quality: null
        });
        return buildDownloadQualities({
            acceptQuality: play.acceptQuality ?? [],
            acceptDescription: play.acceptDescription ?? [],
            dashQualityIds: play.dashQualityIds ?? [],
            progressiveQuality: playQuality,
            loggedIn
        });
    }, [bvid, cid, loggedIn, playQuality]);

    /** 拉「下载」菜单要用的清晰度列表（声明支持 + 真正有 DASH 分流的）。 */
    const loadQualities = useCallback(async () => {
        if (!bvid || !cid || qualitiesLoading) {
            return;
        }
        setQualitiesLoading(true);
        setQualitiesError(null);
        try {
            setQualities(await fetchQualities());
        } catch (loadError) {
            setQualities(null);
            setQualitiesError(describeError(loadError));
        } finally {
            setQualitiesLoading(false);
        }
    }, [bvid, cid, describeError, fetchQualities, qualitiesLoading]);

    /**
     * 「生成 VRChat 播放链接」的入参：拿当前能选的最好一档。
     *
     * 清晰度列表拉不到时不给 `hasDash`，任务链会先试合并、起不来再退回直链下载。
     */
    const resolveChainInput = useCallback(
        async (withDanmaku: boolean): Promise<VrchatLinkChainInput> => {
            const list = await fetchQualities().catch(() => null);
            const best = list?.find((quality) => !quality.disabled) ?? null;
            return {
                bvid,
                cid: cid as number,
                title,
                withDanmaku,
                plainUrl: playUrl,
                quality: best?.id ?? null,
                hasDash: best ? best.hasDash : undefined
            };
        },
        [bvid, cid, fetchQualities, playUrl, title]
    );

    const handleMenuOpenChange = (next: boolean) => {
        setMenuOpen(next);
        if (next && qualities === null) {
            void loadQualities();
        }
    };

    /** 没有分流的档位：直接用进度式直链走下载管理。 */
    const handlePlainDownload = async () => {
        if (!playUrl || starting) {
            return;
        }
        setStarting(true);
        try {
            const started = await startDownload({
                url: playUrl,
                fileName: `${title}.mp4`,
                referer: BILI_REFERER
            });
            toast.add({
                type: 'info',
                title: t('view.freegg_video.download_started', {
                    name: started.fileName ?? `${title}.mp4`
                })
            });
        } catch (downloadError) {
            toast.add({
                type: 'error',
                title:
                    mediaErrorText(downloadError) ||
                    t('common.error.action_failed')
            });
        } finally {
            setStarting(false);
        }
    };

    const handleChooseQuality = (quality: BiliDownloadQuality) => {
        setMenuOpen(false);
        if (quality.disabled) {
            return;
        }
        if (!quality.hasDash) {
            void handlePlainDownload();
            return;
        }
        if (!cid) {
            return;
        }
        void handleStart(() =>
            startBiliMerge({ bvid, cid, title, quality: quality.id })
        );
    };

    const stats = detail
        ? [
              {
                  key: 'view',
                  label: t('view.mini_bili.stat_view'),
                  value: formatCount(detail.stat.view, i18n.language)
              },
              {
                  key: 'like',
                  label: t('view.mini_bili.stat_like'),
                  value: formatCount(detail.stat.like, i18n.language)
              },
              {
                  key: 'coin',
                  label: t('view.mini_bili.stat_coin'),
                  value: formatCount(detail.stat.coin, i18n.language)
              },
              {
                  key: 'favorite',
                  label: t('view.mini_bili.stat_favorite'),
                  value: formatCount(detail.stat.favorite, i18n.language)
              }
          ]
        : [];
    const pages = detail?.pages ?? [];
    const currentPage = pages.find((page) => page.cid === cid) ?? null;
    const pubDate = formatPubDate(detail?.pubdate, i18n.language);

    /**
     * 把当前视频送进频道放映厅：`playNow` = 加进去并立刻播放，否则只排进待播清单。
     *
     * 两种情况都先二次确认：没在频道里时确认后才跳频道页；在频道里时确认后才
     * 点播，成功后直接跳到放映厅页（视频在那儿播），返回按钮能回到这个页面。
     */
    const handleCinema = async (playNow: boolean) => {
        if (!useChannelStore.getState().channel) {
            const confirmed = await confirm({
                title: t('view.channel.cinema.confirm_join_title'),
                description: t('view.channel.cinema.confirm_join_description'),
                confirmText: t('view.channel.cinema.go_to_channel'),
                cancelText: t('dialog.alertdialog.cancel')
            });
            if (!confirmed.ok) {
                return;
            }
            navigate(CHANNEL_ROUTE);
            return;
        }
        const item: WatchItem = {
            uid: createWatchItemUid(),
            bvid,
            cid: cid ?? null,
            title:
                currentPage && pages.length > 1
                    ? `${detail?.title || bvid} - ${pageLabel(currentPage)}`
                    : detail?.title || bvid,
            cover: normalizeImageUrl(detail?.pic) ?? '',
            durationMs: Math.max(
                0,
                Math.round(
                    (currentPage?.duration ?? detail?.duration ?? 0) * 1000
                )
            ),
            live: false,
            addedBy: myUserId ?? ''
        };
        const confirmed = await confirm({
            title: t(
                playNow
                    ? 'view.channel.cinema.confirm_play_title'
                    : 'view.channel.cinema.confirm_queue_title'
            ),
            description: t(
                playNow
                    ? 'view.channel.cinema.confirm_play_description'
                    : 'view.channel.cinema.confirm_queue_description',
                { title: item.title }
            ),
            confirmText: t('dialog.alertdialog.ok'),
            cancelText: t('dialog.alertdialog.cancel')
        });
        if (!confirmed.ok) {
            return;
        }
        const result = await runChannelAction((controller) =>
            controller.enqueueWatchItems([item], playNow)
        );
        if (result?.ok) {
            navigate(CINEMA_ROUTE, {
                state: cinemaOriginState(
                    `${location.pathname}${location.search}`
                )
            });
        } else {
            toast.add({
                type: 'error',
                title: t(channelErrorTextKey(result?.code ?? 'unknown'))
            });
        }
    };

    return (
        <div
            className="flex min-w-0 flex-col gap-4"
            data-testid="mini-bili-video-page"
        >
            {/*
              吸顶锚点：零高度、始终吸在滚动区域顶部。播放器画在它里面的绝对定位层上，
              用 translateY 抵消滚动：没滚过大播放器时就像普通内容一样随页面滚动，
              滚过之后固定在顶部并收成小栏（见 useStickyPlayer）。
              播放器不重建，播放不打断；锚点本身不拦点击。
            */}
            <div
                ref={anchorRef}
                className="pointer-events-none sticky top-0 z-30 h-0 w-full"
                data-testid="mini-bili-video-player"
                data-compact={compact}
            >
                <div
                    className={cn(
                        'absolute inset-x-0 top-0',
                        compact ? 'h-24' : 'aspect-video'
                    )}
                    style={{ transform: `translateY(${offset}px)` }}
                >
                    <div
                        className={cn(
                            'pointer-events-auto',
                            compact
                                ? 'flex h-24 items-center gap-3 rounded-(--bili-radius-card) bg-(--bili-surface) px-3 shadow-(--bili-shadow-sticky)'
                                : 'absolute inset-0'
                        )}
                        data-testid={
                            compact ? 'mini-bili-video-compact' : undefined
                        }
                    >
                        <div
                            className={cn(
                                'overflow-hidden rounded-(--bili-radius-media) bg-black',
                                compact ? 'w-40 shrink-0' : 'size-full'
                            )}
                        >
                            {playUrl ? (
                                <BiliPlayer
                                    src={playUrl}
                                    poster={detail?.pic ?? null}
                                    cid={cid}
                                    bvid={bvid}
                                    title={title}
                                    compact={compact}
                                    playRequestNonce={playRequestNonce}
                                    onOpenUploader={
                                        detail?.ownerMid
                                            ? () =>
                                                  onOpenUploader({
                                                      mid: detail.ownerMid as number,
                                                      name:
                                                          detail.ownerName ?? ''
                                                  })
                                            : undefined
                                    }
                                />
                            ) : (
                                <div className="flex aspect-video w-full items-center justify-center">
                                    {playLoading ? (
                                        <Spinner className="text-muted-foreground size-6" />
                                    ) : null}
                                </div>
                            )}
                        </div>

                        {compact ? (
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                                <p className="line-clamp-2 min-w-0 flex-1 text-sm leading-5 font-medium break-words">
                                    {detail?.title ||
                                        t('view.mini_bili.detail_title')}
                                </p>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="shrink-0"
                                    data-testid="mini-bili-video-compact-back"
                                    onClick={onBack}
                                >
                                    <ArrowLeftIcon data-icon="inline-start" />
                                    {t('view.mini_bili.uploader_back')}
                                </Button>
                            </div>
                        ) : null}
                    </div>
                </div>
            </div>
            {/* 16:9 占位盒：在文档流里占着大播放器的位置，不拦点击 */}
            <div
                ref={spacerRef}
                aria-hidden="true"
                className="pointer-events-none aspect-video w-full"
            />

            <div className="flex min-w-0 flex-col gap-3 px-1">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="-ml-1"
                        data-testid="mini-bili-video-back"
                        onClick={onBack}
                    >
                        <ArrowLeftIcon data-icon="inline-start" />
                        {t('view.mini_bili.uploader_back')}
                    </Button>
                    <BackgroundPlaybackToggle
                        testId="bili-video-background-playback"
                        compact
                    />
                </div>

                {detailLoading ? (
                    <div
                        className="text-muted-foreground flex items-center gap-2 text-sm"
                        data-testid="mini-bili-video-loading"
                    >
                        <Spinner />
                        {t('view.mini_bili.detail_loading')}
                    </div>
                ) : null}

                {error !== null ? (
                    <p
                        className="text-destructive flex items-start gap-1.5 text-xs break-words"
                        role="alert"
                        data-testid="mini-bili-video-error"
                    >
                        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="min-w-0">
                            {error || t('view.freegg_music.error_generic')}
                        </span>
                    </p>
                ) : null}

                <h2
                    className="text-xl leading-7 font-medium break-words"
                    data-testid="mini-bili-video-title"
                >
                    {detail?.title || t('view.mini_bili.detail_title')}
                </h2>

                {detail ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-3">
                        <Avatar className="size-10 shrink-0">
                            {ownerFace ? (
                                <AvatarImage
                                    src={ownerFace}
                                    alt={detail.ownerName}
                                    referrerPolicy="no-referrer"
                                />
                            ) : null}
                            <AvatarFallback>
                                <UserIcon className="size-4" />
                            </AvatarFallback>
                        </Avatar>
                        <div className="flex min-w-0 flex-col">
                            {detail.ownerName ? (
                                detail.ownerMid ? (
                                    <button
                                        type="button"
                                        className="focus-visible:ring-ring max-w-full truncate rounded-xs text-left text-sm font-medium outline-none hover:text-(--bili-accent) focus-visible:ring-2"
                                        data-testid="mini-bili-video-owner"
                                        onClick={() => {
                                            if (!detail.ownerMid) {
                                                return;
                                            }
                                            onOpenUploader({
                                                mid: detail.ownerMid,
                                                name: detail.ownerName
                                            });
                                        }}
                                    >
                                        {detail.ownerName}
                                    </button>
                                ) : (
                                    <span className="truncate text-sm font-medium">
                                        {detail.ownerName}
                                    </span>
                                )
                            ) : null}
                            {pubDate ? (
                                <span className="text-muted-foreground text-xs tabular-nums">
                                    {pubDate}
                                </span>
                            ) : null}
                        </div>
                    </div>
                ) : null}

                {stats.length ? (
                    <dl
                        className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs"
                        data-testid="mini-bili-video-stats"
                    >
                        {stats.map((stat) => (
                            <div
                                key={stat.key}
                                className="flex items-center gap-1"
                            >
                                <dt>{stat.label}</dt>
                                <dd className="text-foreground tabular-nums">
                                    {stat.value || '0'}
                                </dd>
                            </div>
                        ))}
                    </dl>
                ) : null}

                {pages.length > 1 ? (
                    <div className="flex min-w-0 items-center gap-2">
                        <span className="text-muted-foreground shrink-0 text-xs">
                            {t('view.mini_bili.detail_pages')}
                        </span>
                        <Select
                            value={String(cid ?? '')}
                            disabled={playLoading}
                            onValueChange={(next) => {
                                const parsed = Number(next);
                                if (Number.isFinite(parsed) && parsed > 0) {
                                    setCid(parsed);
                                }
                            }}
                        >
                            <SelectTrigger
                                size="sm"
                                className="min-w-48"
                                aria-label={t('view.mini_bili.detail_pages')}
                                data-testid="mini-bili-video-pages"
                            >
                                <SelectValue>
                                    {currentPage ? pageLabel(currentPage) : ''}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                <SelectGroup>
                                    {pages.map((page) => (
                                        <SelectItem
                                            key={page.cid}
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

                {detail?.desc ? (
                    <Collapsible open={descOpen} onOpenChange={setDescOpen}>
                        <CollapsibleTrigger
                            type="button"
                            className="text-muted-foreground hover:text-foreground text-xs"
                            data-testid="mini-bili-video-desc-toggle"
                        >
                            {descOpen
                                ? t('view.mini_bili.detail_desc_collapse')
                                : t('view.mini_bili.detail_desc_expand')}
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                            <p className="text-muted-foreground mt-1 text-sm leading-6 break-words whitespace-pre-line">
                                {detail.desc}
                            </p>
                        </CollapsibleContent>
                    </Collapsible>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        variant="default"
                        size="sm"
                        disabled={!bvid}
                        data-testid="mini-bili-video-copy"
                        onClick={() => onCopyLink({ bvid, cid })}
                    >
                        {pendingLink === bvid ? (
                            <Spinner data-icon="inline-start" />
                        ) : (
                            <Link2Icon data-icon="inline-start" />
                        )}
                        {t('view.mini_bili.copy_play_link')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!bvid}
                        data-testid="mini-bili-video-cinema-play"
                        onClick={() => {
                            void handleCinema(true);
                        }}
                    >
                        <ClapperboardIcon data-icon="inline-start" />
                        {t('view.channel.bili.play_in_cinema')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!bvid}
                        data-testid="mini-bili-video-cinema-queue"
                        onClick={() => {
                            void handleCinema(false);
                        }}
                    >
                        <ListPlusIcon data-icon="inline-start" />
                        {t('view.channel.bili.add_to_cinema_queue')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!bvid}
                        data-testid="mini-bili-video-open"
                        onClick={() => {
                            void openExternalLink(`${BILI_VIDEO_PAGE}${bvid}`);
                        }}
                    >
                        <ExternalLinkIcon data-icon="inline-start" />
                        {t('view.mini_bili.open_in_browser')}
                    </Button>
                    <Popover
                        open={menuOpen}
                        onOpenChange={handleMenuOpenChange}
                    >
                        <PopoverTrigger
                            render={
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={!bvid || !cid || starting}
                                    data-testid="mini-bili-video-download"
                                />
                            }
                        >
                            {starting ? (
                                <Spinner data-icon="inline-start" />
                            ) : (
                                <DownloadIcon data-icon="inline-start" />
                            )}
                            {t('view.freegg_video.download')}
                        </PopoverTrigger>
                        <PopoverContent
                            align="start"
                            className="w-64 gap-1 rounded-(--bili-radius-popover) p-1 shadow-(--bili-shadow-popover)"
                            data-testid="mini-bili-download-menu"
                        >
                            <p className="text-muted-foreground px-2 py-1 text-xs">
                                {t('view.mini_bili.download_menu_title')}
                            </p>

                            {qualitiesLoading ? (
                                <p className="text-muted-foreground flex items-center gap-2 px-2 py-1.5 text-xs">
                                    <Spinner className="size-3.5" />
                                    {t('view.mini_bili.loading')}
                                </p>
                            ) : null}

                            {qualitiesError !== null ? (
                                <div className="flex flex-col items-start gap-1.5 px-2 py-1.5">
                                    <p className="text-destructive text-xs break-words">
                                        {qualitiesError ||
                                            t(
                                                'view.freegg_music.error_generic'
                                            )}
                                    </p>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="xs"
                                        data-testid="mini-bili-download-retry"
                                        onClick={() => {
                                            void loadQualities();
                                        }}
                                    >
                                        {t('view.freegg_music.retry')}
                                    </Button>
                                </div>
                            ) : null}

                            {!qualitiesLoading &&
                            qualitiesError === null &&
                            qualities !== null &&
                            !qualities.length ? (
                                <p className="text-muted-foreground px-2 py-1.5 text-xs">
                                    {t('view.mini_bili.download_empty')}
                                </p>
                            ) : null}

                            {qualities?.map((quality) => (
                                <button
                                    key={quality.id}
                                    type="button"
                                    disabled={quality.disabled}
                                    className="hover:bg-muted focus-visible:ring-ring flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-60"
                                    data-testid={`mini-bili-download-quality-${quality.id}`}
                                    data-disabled={quality.disabled}
                                    onClick={() => {
                                        handleChooseQuality(quality);
                                    }}
                                >
                                    <span className="truncate">
                                        {quality.label}
                                    </span>
                                    {quality.reasonKey ? (
                                        <span className="text-muted-foreground shrink-0 text-xs">
                                            {t(quality.reasonKey)}
                                        </span>
                                    ) : null}
                                </button>
                            ))}
                        </PopoverContent>
                    </Popover>
                    {localPath && isMp4Path(localPath) ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={starting}
                            data-testid="mini-bili-video-upload-public"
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

                {trackedJob ? (
                    <MediaJobsIndicator
                        job={trackedJob}
                        onUpdated={upsertJob}
                    />
                ) : null}
                {trackedJob?.status === 'completed' ? (
                    <MediaJobResultActions
                        job={trackedJob}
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
                    disabled={!bvid || !cid}
                    testId="mini-bili-vrchat-link"
                />

                {bvid ? (
                    <CommentsPanel
                        key={bvid}
                        bvid={bvid}
                        aid={detail?.aid ?? 0}
                    />
                ) : null}
            </div>

            {/* 安装对话框放在页面外层：它自己也是一个弹窗，嵌套渲染没必要。 */}
            {dialog}
        </div>
    );
}
