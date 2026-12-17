// 视频卡片：封面 + 时长 + 标题 + UP 主 + 播放/点赞数。
// 整张卡片可点开播放页；悬浮（或聚焦）时右上角出现「复制播放链接」。

import { Link2Icon, PlayIcon, ThumbsUpIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { BILI_MEDIA_CLASS } from './biliTheme';
import {
    formatCount,
    formatDuration,
    progressRatio,
    type MiniBiliCard
} from './miniBiliModel';

export function VideoCard({
    card,
    pending,
    onOpen,
    onCopyLink,
    onOpenUploader
}: {
    card: MiniBiliCard;
    /** 这个 bvid 的播放链接正在解析中。 */
    pending: boolean;
    onOpen: (card: MiniBiliCard) => void;
    onCopyLink: (card: MiniBiliCard) => void;
    /** 点了 UP 主名字：进 UP 主主页；不传就只显示文字。 */
    onOpenUploader?: (card: MiniBiliCard) => void;
}) {
    const { t, i18n } = useTranslation();

    const duration = formatDuration(card.duration);
    const ratio = progressRatio(card.progress, card.duration);
    const views = formatCount(card.views, i18n.language);
    const likes = formatCount(card.likes, i18n.language);
    const canOpenUploader = Boolean(onOpenUploader) && card.mid !== null;

    return (
        <div
            className="group relative flex min-w-0 flex-col gap-1.5"
            data-testid="mini-bili-card"
            data-bvid={card.bvid}
        >
            <button
                type="button"
                className="focus-visible:ring-ring flex min-w-0 flex-col gap-1.5 rounded-(--bili-radius-card) text-left outline-none focus-visible:ring-2"
                data-testid="mini-bili-card-open"
                onClick={() => onOpen(card)}
            >
                <div
                    className={cn(
                        'relative aspect-video w-full',
                        BILI_MEDIA_CLASS
                    )}
                >
                    {card.cover ? (
                        <img
                            className="size-full object-cover"
                            src={card.cover}
                            alt={card.title}
                            loading="lazy"
                            // B 站图床会按 Referer 防盗链，不带 Referer 才加载得出来
                            referrerPolicy="no-referrer"
                        />
                    ) : null}
                    {duration ? (
                        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[11px] leading-4 text-white tabular-nums">
                            {duration}
                        </span>
                    ) : null}
                    {ratio !== null ? (
                        <span className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
                            <span
                                className="bg-primary block h-full"
                                style={{ width: `${Math.round(ratio * 100)}%` }}
                            />
                        </span>
                    ) : null}
                </div>

                <p className="line-clamp-2 text-sm leading-5 break-words">
                    {card.titleSegments.length ? (
                        card.titleSegments.map((segment, index) => (
                            <span
                                key={`${index}-${segment.text}`}
                                // 主题里 primary 与正文同色，用底色标出命中词才看得出来
                                className={
                                    segment.highlight
                                        ? 'bg-primary/15 rounded-xs px-0.5 font-medium'
                                        : undefined
                                }
                            >
                                {segment.text}
                            </span>
                        ))
                    ) : (
                        <span className="text-muted-foreground">—</span>
                    )}
                </p>
            </button>

            <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                {card.author ? (
                    canOpenUploader ? (
                        <button
                            type="button"
                            className="hover:text-foreground focus-visible:ring-ring max-w-full truncate rounded-xs outline-none focus-visible:ring-2"
                            title={card.author}
                            data-testid="mini-bili-card-author"
                            onClick={() => {
                                onOpenUploader?.(card);
                            }}
                        >
                            {card.author}
                        </button>
                    ) : (
                        <span
                            className="max-w-full truncate"
                            title={card.author}
                        >
                            {card.author}
                        </span>
                    )
                ) : null}
                {views ? (
                    <span className="flex items-center gap-1 tabular-nums">
                        <PlayIcon className="size-3" />
                        {views}
                    </span>
                ) : null}
                {likes ? (
                    <span className="flex items-center gap-1 tabular-nums">
                        <ThumbsUpIcon className="size-3" />
                        {likes}
                    </span>
                ) : null}
                {card.badge ? (
                    <span className="text-foreground/80">{card.badge}</span>
                ) : null}
                {card.reason ? (
                    <span className="text-foreground/80">{card.reason}</span>
                ) : null}
            </div>

            <Button
                type="button"
                variant="secondary"
                size="xs"
                className="absolute top-1.5 right-1.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[pending=true]:opacity-100"
                data-pending={pending}
                data-testid="mini-bili-card-copy"
                onClick={() => onCopyLink(card)}
            >
                {pending ? (
                    <Spinner data-icon="inline-start" />
                ) : (
                    <Link2Icon data-icon="inline-start" />
                )}
                {t('view.mini_bili.copy_play_link')}
            </Button>
        </div>
    );
}
