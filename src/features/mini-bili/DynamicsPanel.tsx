// 动态分区：关注流里的图文 / 视频动态。
//
// 卡片只读：互动数只是展示（来自接口的 `stats`），没有点赞 / 转发 / 评论入口；
// 图片点开是放大预览，视频卡片点开进播放页，UP 主名字点开进 UP 主主页。

import {
    MessageSquareIcon,
    PlayIcon,
    Share2Icon,
    ThumbsUpIcon,
    TriangleAlertIcon,
    UserIcon
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import { Dialog, DialogContent, DialogTitle } from '@/ui/shadcn/dialog';
import { Spinner } from '@/ui/shadcn/spinner';

import { BiliChip } from './BiliSegmented';
import {
    BILI_CARD_CLASS,
    BILI_MEDIA_CLASS,
    BILI_SEGMENT_LIST_CLASS
} from './biliTheme';
import { ListFooter } from './ListFooter';
import {
    filterDynamics,
    formatCount,
    formatDateTime,
    formatDuration,
    MINI_BILI_DYNAMIC_FILTERS,
    normalizeImageUrl,
    type MiniBiliDynamicFilter
} from './miniBiliModel';
import type { BiliDynamicItem } from './miniBiliRepository';
import type { MiniBiliListState, MiniBiliUploaderTarget } from './useMiniBili';

function DynamicCard({
    item,
    onOpenVideo,
    onOpenUploader,
    onPreview
}: {
    item: BiliDynamicItem;
    onOpenVideo: (bvid: string) => void;
    onOpenUploader: (target: MiniBiliUploaderTarget) => void;
    onPreview: (src: string) => void;
}) {
    const { t, i18n } = useTranslation();
    const time = formatDateTime(item.timestamp, i18n.language);
    const authorName = item.author.name || t('view.mini_bili.unknown_user');
    const avatar = normalizeImageUrl(item.author.avatar);
    const video = item.video;
    const stats = item.stats;

    return (
        <article
            className={cn('flex min-w-0 flex-col gap-3 p-4', BILI_CARD_CLASS)}
            data-testid="mini-bili-dynamic"
        >
            <div className="flex min-w-0 items-center gap-2.5">
                <Avatar className="size-9 shrink-0">
                    {avatar ? (
                        <AvatarImage
                            src={avatar}
                            alt={authorName}
                            referrerPolicy="no-referrer"
                        />
                    ) : null}
                    <AvatarFallback>
                        <UserIcon className="size-4" />
                    </AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-col">
                    {item.author.mid > 0 ? (
                        <button
                            type="button"
                            className="focus-visible:ring-ring max-w-full truncate rounded-xs text-left text-sm font-medium outline-none hover:text-(--bili-accent) focus-visible:ring-2"
                            data-testid="mini-bili-dynamic-author"
                            onClick={() => {
                                onOpenUploader({
                                    mid: item.author.mid,
                                    name: authorName
                                });
                            }}
                        >
                            {authorName}
                        </button>
                    ) : (
                        <span className="min-w-0 truncate text-sm font-medium">
                            {authorName}
                        </span>
                    )}
                    {time ? (
                        <span className="text-muted-foreground text-xs tabular-nums">
                            {time}
                        </span>
                    ) : null}
                </div>
            </div>

            {item.text ? (
                <p className="text-[15px] leading-6 break-words whitespace-pre-line">
                    {item.text}
                </p>
            ) : null}

            {item.images.length ? (
                <div
                    className="grid max-w-[480px] grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2"
                    data-testid="mini-bili-dynamic-images"
                >
                    {item.images.map((image) => {
                        const src = normalizeImageUrl(image);
                        if (!src) {
                            return null;
                        }
                        return (
                            <button
                                key={src}
                                type="button"
                                className={cn(
                                    'group focus-visible:ring-ring relative aspect-square w-full focus-visible:ring-2 focus-visible:outline-none',
                                    BILI_MEDIA_CLASS
                                )}
                                aria-label={t(
                                    'view.mini_bili.dynamic_image_preview'
                                )}
                                data-testid="mini-bili-dynamic-image"
                                onClick={() => {
                                    onPreview(src);
                                }}
                            >
                                <img
                                    className="size-full object-cover"
                                    src={src}
                                    alt=""
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                />
                            </button>
                        );
                    })}
                </div>
            ) : null}

            {video && video.bvid ? (
                <button
                    type="button"
                    className={cn(
                        'group focus-visible:ring-ring flex min-w-0 items-center gap-3 rounded-(--bili-radius-card) p-2 text-left outline-none hover:bg-(--bili-surface-hover) focus-visible:ring-2',
                        'bg-(--bili-surface-raised)'
                    )}
                    data-testid="mini-bili-dynamic-video"
                    onClick={() => {
                        onOpenVideo(video.bvid);
                    }}
                >
                    <div
                        className={cn(
                            'relative aspect-video w-40 shrink-0',
                            BILI_MEDIA_CLASS
                        )}
                    >
                        {normalizeImageUrl(video.cover) ? (
                            <img
                                className="size-full object-cover"
                                src={normalizeImageUrl(video.cover) ?? ''}
                                alt={video.title}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                            />
                        ) : null}
                        {formatDuration(video.duration) ? (
                            <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[11px] leading-4 text-white tabular-nums">
                                {formatDuration(video.duration)}
                            </span>
                        ) : null}
                        <span className="absolute inset-0 flex items-center justify-center">
                            <PlayIcon className="size-6 text-white drop-shadow" />
                        </span>
                    </div>
                    <span className="line-clamp-2 min-w-0 text-sm break-words">
                        {video.title}
                    </span>
                </button>
            ) : null}

            {stats ? (
                <div
                    className="text-muted-foreground flex items-center gap-4 text-xs"
                    data-testid="mini-bili-dynamic-stats"
                >
                    <span
                        className="flex items-center gap-1 tabular-nums"
                        aria-label={t('view.mini_bili.dynamic_stat_forward')}
                    >
                        <Share2Icon className="size-3.5" />
                        {formatCount(stats.forward, i18n.language) || '0'}
                    </span>
                    <span
                        className="flex items-center gap-1 tabular-nums"
                        aria-label={t('view.mini_bili.comments_title')}
                    >
                        <MessageSquareIcon className="size-3.5" />
                        {formatCount(stats.comment, i18n.language) || '0'}
                    </span>
                    <span
                        className="flex items-center gap-1 tabular-nums"
                        aria-label={t('view.mini_bili.stat_like')}
                    >
                        <ThumbsUpIcon className="size-3.5" />
                        {formatCount(stats.like, i18n.language) || '0'}
                    </span>
                </div>
            ) : null}
        </article>
    );
}

export function DynamicsPanel({
    state,
    onLoadMore,
    onReload,
    onOpenVideo,
    onOpenUploader
}: {
    state: MiniBiliListState<BiliDynamicItem>;
    onLoadMore: () => void;
    onReload: () => void;
    onOpenVideo: (bvid: string) => void;
    onOpenUploader: (target: MiniBiliUploaderTarget) => void;
}) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<MiniBiliDynamicFilter>('all');
    const [preview, setPreview] = useState<string | null>(null);

    const items = useMemo(
        () => filterDynamics(state.items, filter),
        [filter, state.items]
    );
    const filteredOut = state.items.length > 0 && items.length === 0;

    return (
        <div
            className="flex min-w-0 flex-col gap-3"
            data-testid="mini-bili-dynamics"
        >
            <div
                className={BILI_SEGMENT_LIST_CLASS}
                role="group"
                aria-label={t('view.mini_bili.dynamic_filter_label')}
            >
                {MINI_BILI_DYNAMIC_FILTERS.map((item) => (
                    <BiliChip
                        key={item.key}
                        active={filter === item.key}
                        data-testid={`mini-bili-dynamic-filter-${item.key}`}
                        onClick={() => {
                            setFilter(item.key);
                        }}
                    >
                        {t(item.labelKey)}
                    </BiliChip>
                ))}
            </div>

            {state.loading && !state.items.length ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-xs"
                    data-testid="mini-bili-dynamics-loading"
                >
                    <Spinner className="size-3.5" />
                    {t('view.mini_bili.loading')}
                </p>
            ) : null}

            {!state.loading && !state.items.length && state.error === null ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="mini-bili-dynamics-empty"
                >
                    {t('view.mini_bili.empty_dynamic')}
                </p>
            ) : null}

            {state.error !== null && !state.items.length ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <p
                        className="text-destructive flex min-w-0 items-start gap-1.5 text-xs break-words"
                        role="alert"
                        data-testid="mini-bili-dynamics-error"
                    >
                        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="min-w-0">
                            {state.error ||
                                t('view.freegg_music.error_generic')}
                        </span>
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid="mini-bili-dynamics-retry"
                        onClick={onReload}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                </div>
            ) : null}

            {filteredOut ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="mini-bili-dynamics-filter-empty"
                >
                    {t('view.mini_bili.dynamic_filter_empty')}
                </p>
            ) : null}

            {items.map((item) => (
                <DynamicCard
                    key={item.id || `${item.timestamp ?? ''}`}
                    item={item}
                    onOpenVideo={onOpenVideo}
                    onOpenUploader={onOpenUploader}
                    onPreview={setPreview}
                />
            ))}

            {state.items.length ? (
                <ListFooter
                    loading={state.loading}
                    loadingMore={state.loadingMore}
                    error={state.error}
                    hasMore={state.hasMore}
                    itemCount={state.items.length}
                    onLoadMore={onLoadMore}
                    testId="mini-bili-dynamics-sentinel"
                />
            ) : null}

            {/* 图片放大预览：只是看图，不提供任何操作 */}
            <Dialog
                open={preview !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setPreview(null);
                    }
                }}
            >
                <DialogContent
                    className="max-w-[min(92vw,1200px)] rounded-(--bili-radius-popover) p-2 sm:max-w-[min(92vw,1200px)]"
                    data-testid="mini-bili-dynamic-lightbox"
                >
                    <DialogTitle className="sr-only">
                        {t('view.mini_bili.dynamic_image_preview')}
                    </DialogTitle>
                    {preview ? (
                        <img
                            className="max-h-[80vh] w-full rounded-(--bili-radius-media) object-contain"
                            src={preview}
                            alt=""
                            referrerPolicy="no-referrer"
                        />
                    ) : null}
                </DialogContent>
            </Dialog>
        </div>
    );
}
