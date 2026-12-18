// 歌曲列表：所有页面的歌曲列表共用这一个组件。
//
// 固定表头、悬浮整行、双击播放、序号 / 悬浮播放按钮 / 正在播放的跳动竖条、
// 歌名 + 别名 + 标签、歌手与专辑可点、时长，行尾是「下一首播放 / 查看评论 / VRChat 播放链接」。
//
// 仓库里没有虚拟列表依赖：超过 200 行时由调用方分页，`footer` 里放「加载更多」。

import {
    LinkIcon,
    ListPlusIcon,
    MessageSquareIcon,
    PlayIcon,
    VideoIcon
} from 'lucide-react';
import {
    Fragment,
    useRef,
    useState,
    type MouseEvent,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import type { NeteaseTrack } from '../client/types';
import { formatDurationMs, NE_TAG_CLASS } from '../neteaseTheme';

export type TrackTableProps = {
    tracks: NeteaseTrack[];
    currentTrackId: number | null;
    playing: boolean;
    /** 从这一行开始播放整个列表 */
    onPlay: (index: number) => void;
    onPlayNext: (tracks: NeteaseTrack[]) => void;
    onVrchatLink: (tracks: NeteaseTrack[]) => void;
    onOpenArtist: (id: number) => void;
    onOpenAlbum: (id: number) => void;
    onOpenComments: (track: NeteaseTrack) => void;
    /** 「加载更多」/ 加载中 / 没有更多 */
    footer?: ReactNode;
    /** 紧凑版：行高 40px，不显示专辑列（给「新歌速递」用） */
    compact?: boolean;
    /**
     * 表头底色。默认是页面底色；表格放在带底色的卡片里时，
     * 调用方要给一个不透明的底色，否则滚动时行会从表头下面透出来。
     */
    headerClassName?: string;
    /**
     * 只能听试听片段的歌（播放核心取地址时 `reason = "trial"`）。
     * 列表数据里没有这个信息，外壳知道的话可以传进来显示「试听」标签。
     */
    trialTrackIds?: ReadonlySet<number>;
};

// 列宽：操作列 48px、音乐标题自适应、歌手 18%、专辑 22%、时长 70px，行尾操作 96px
const ROW_GRID =
    'grid grid-cols-[48px_minmax(0,1fr)_minmax(0,18%)_minmax(0,22%)_70px_96px] items-center';
// 紧凑版去掉专辑列，歌手列稍微宽一点
const COMPACT_ROW_GRID =
    'grid grid-cols-[48px_minmax(0,1fr)_minmax(0,22%)_70px_92px] items-center';

const LINK_CLASS =
    'text-(--ne-text-2) transition-colors hover:text-(--ne-text) hover:underline';

// 正在播放的三根竖条：纯 CSS 动画，暂停时停住
const BAR_STYLE = `
.ne-track-bars > span {
    animation: ne-track-bar 0.9s ease-in-out infinite;
    transform-origin: bottom;
}
@keyframes ne-track-bar {
    0%, 100% { transform: scaleY(0.35); }
    50% { transform: scaleY(1); }
}
`;

function stopDoubleClick(event: MouseEvent<HTMLElement>) {
    // 行内按钮上的双击不要顺带触发整行播放
    event.stopPropagation();
}

function PlayingBars({
    playing,
    hidden
}: {
    playing: boolean;
    hidden: boolean;
}) {
    return (
        <span
            hidden={hidden}
            className="ne-track-bars flex h-3.5 items-end gap-[2px]"
            data-testid="ne-playing-bars"
            aria-hidden="true"
        >
            {[0, 1, 2].map((bar) => (
                <span
                    key={bar}
                    className="h-full w-[3px] rounded-full bg-(--ne-accent)"
                    style={{
                        animationDelay: `${bar * 0.2}s`,
                        animationPlayState: playing ? 'running' : 'paused'
                    }}
                />
            ))}
        </span>
    );
}

function RowActionButton({
    label,
    testId,
    onClick,
    children
}: {
    label: string;
    testId: string;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            title={label}
            aria-label={label}
            data-testid={testId}
            className="flex size-7 items-center justify-center rounded-(--ne-radius-control) text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text)"
            onClick={(event) => {
                // 单击也不往行上冒：按钮只做自己的事
                event.stopPropagation();
                onClick();
            }}
            onDoubleClick={stopDoubleClick}
        >
            {children}
        </button>
    );
}

function TrackRow({
    track,
    index,
    compact,
    current,
    playing,
    hovered,
    trial,
    onHover,
    onPlay,
    onPlayNext,
    onVrchatLink,
    onOpenArtist,
    onOpenAlbum,
    onOpenComments
}: {
    track: NeteaseTrack;
    index: number;
    compact: boolean;
    current: boolean;
    playing: boolean;
    hovered: boolean;
    trial: boolean;
    onHover: (id: number | null) => void;
    onPlay: (index: number) => void;
    onPlayNext: (tracks: NeteaseTrack[]) => void;
    onVrchatLink: (tracks: NeteaseTrack[]) => void;
    onOpenArtist: (id: number) => void;
    onOpenAlbum: (id: number) => void;
    onOpenComments: (track: NeteaseTrack) => void;
}) {
    const { t } = useTranslation();
    const alias = track.alias.join(' / ');
    const vip = track.fee === 1 || track.fee === 4;
    // 双击播放：两次点击里只要有一次落在行内的按钮上（行尾三个操作、歌手、专辑、
    // 播放按钮），就不算「双击这一行」。浏览器把 dblclick 发到两次点击的公共祖先上，
    // 一次点在按钮、一次点在行里时它照样是行上的 dblclick，按钮自己拦不住。
    // 这里用捕获阶段记录两次点击的落点（按钮在冒泡阶段拦掉点击也不影响）。
    const clicksOnButton = useRef([false, false]);
    const handleClickCapture = (event: MouseEvent<HTMLDivElement>) => {
        const target = event.target;
        const onButton =
            target instanceof Element && target.closest('button') !== null;
        if (event.detail <= 1) {
            clicksOnButton.current = [onButton, false];
        } else if (event.detail === 2) {
            clicksOnButton.current[1] = onButton;
        }
    };
    const handleDoubleClick = () => {
        const blocked = clicksOnButton.current[0] || clicksOnButton.current[1];
        clicksOnButton.current = [false, false];
        if (!blocked) {
            onPlay(index);
        }
    };

    return (
        <div
            role="row"
            data-testid={`ne-track-row-${track.id}`}
            data-current={current ? 'true' : undefined}
            className={`group ${compact ? COMPACT_ROW_GRID : ROW_GRID} ${
                compact ? 'h-10' : 'h-12'
            } rounded-(--ne-radius-control) px-2 transition-colors hover:bg-(--ne-card-hover) ${
                current ? 'bg-(--ne-accent-soft)' : ''
            }`}
            onClickCapture={handleClickCapture}
            onDoubleClick={handleDoubleClick}
            onMouseEnter={() => onHover(track.id)}
            onMouseLeave={() => onHover(null)}
        >
            {/* 操作列：序号 → 悬浮播放按钮；正在播放的那一行是跳动竖条。
                三种内容都留在 DOM 里，只切 `hidden`，鼠标在行内移动时按钮不会因为
                一次 mouseleave 被卸掉再挂回来。 */}
            <div role="cell" className="flex items-center justify-center">
                <span
                    hidden={hovered || current}
                    className="text-xs text-(--ne-text-3) tabular-nums"
                    data-testid={`ne-track-index-${track.id}`}
                >
                    {String(index + 1).padStart(2, '0')}
                </span>
                {current ? (
                    <PlayingBars playing={playing} hidden={hovered} />
                ) : null}
                <button
                    type="button"
                    hidden={!hovered}
                    title={t('view.netease_client.play_this')}
                    aria-label={t('view.netease_client.play_this')}
                    data-testid={`ne-track-play-${track.id}`}
                    className="flex size-7 items-center justify-center rounded-full text-(--ne-accent) transition-colors hover:bg-(--ne-accent-soft)"
                    onClick={() => onPlay(index)}
                >
                    <PlayIcon className="size-4 fill-current" />
                </button>
            </div>

            {/* 音乐标题：歌名 + 别名在左边自适应截断，标签（试听 / MV / VIP）固定在单元格最右端，
                不随歌名长度左右移动；VIP 永远排最后，所以它的位置在每一行都一样 */}
            <div role="cell" className="flex min-w-0 items-center gap-1.5 pr-3">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                        className={`max-w-full min-w-0 shrink-0 truncate text-sm ${
                            current ? 'text-(--ne-accent)' : 'text-(--ne-text)'
                        }`}
                        data-testid={`ne-track-name-${track.id}`}
                    >
                        {track.name}
                    </span>
                    {alias ? (
                        <span className="min-w-0 flex-1 truncate text-xs text-(--ne-text-2)">
                            {alias}
                        </span>
                    ) : null}
                </div>
                {trial ? (
                    <span
                        className={NE_TAG_CLASS}
                        style={{ color: 'var(--ne-vip)' }}
                        data-testid={`ne-track-trial-${track.id}`}
                    >
                        {t('view.netease_client.tag_trial')}
                    </span>
                ) : null}
                {track.mvId > 0 ? (
                    // 没有打开 MV 的入口：只展示图标，按钮保持禁用
                    <button
                        type="button"
                        disabled
                        title={t('view.netease_client.tag_mv')}
                        aria-label={t('view.netease_client.tag_mv')}
                        data-testid={`ne-track-mv-${track.id}`}
                        className="shrink-0 text-(--ne-text-2) disabled:opacity-60"
                    >
                        <VideoIcon className="size-3.5" />
                    </button>
                ) : null}
                {vip ? (
                    <span
                        className={NE_TAG_CLASS}
                        style={{ color: 'var(--ne-vip)' }}
                        data-testid={`ne-track-vip-${track.id}`}
                    >
                        VIP
                    </span>
                ) : null}
            </div>

            {/* 歌手：多位用「 / 」分隔，每位可点 */}
            <div
                role="cell"
                className="min-w-0 truncate pr-3 text-sm text-(--ne-text-2)"
            >
                {track.artists.length === 0 ? (
                    <span className="text-(--ne-text-3)">--</span>
                ) : (
                    track.artists.map((artist, artistIndex) => (
                        <Fragment key={`${artist.id}-${artistIndex}`}>
                            {artistIndex > 0 ? (
                                <span className="px-1 text-(--ne-text-3)">
                                    /
                                </span>
                            ) : null}
                            {artist.id > 0 ? (
                                <button
                                    type="button"
                                    className={LINK_CLASS}
                                    data-testid={`ne-track-artist-${track.id}-${artist.id}`}
                                    onClick={() => onOpenArtist(artist.id)}
                                    onDoubleClick={stopDoubleClick}
                                >
                                    {artist.name}
                                </button>
                            ) : (
                                <span>{artist.name}</span>
                            )}
                        </Fragment>
                    ))
                )}
            </div>

            {/* 专辑：可点 */}
            {compact ? null : (
                <div
                    role="cell"
                    className="min-w-0 truncate pr-3 text-sm text-(--ne-text-2)"
                >
                    {track.album.id > 0 ? (
                        <button
                            type="button"
                            className={LINK_CLASS}
                            data-testid={`ne-track-album-${track.id}`}
                            onClick={() => onOpenAlbum(track.album.id)}
                            onDoubleClick={stopDoubleClick}
                        >
                            {track.album.name}
                        </button>
                    ) : (
                        <span>{track.album.name}</span>
                    )}
                </div>
            )}

            {/* 时长 */}
            <div
                role="cell"
                className="text-right text-xs text-(--ne-text-2) tabular-nums"
            >
                {track.durationMs > 0
                    ? formatDurationMs(track.durationMs)
                    : '--:--'}
            </div>

            {/* 行尾操作：悬浮出现 */}
            <div
                role="cell"
                className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
            >
                <RowActionButton
                    label={t('view.netease_client.play_next')}
                    testId={`ne-track-next-${track.id}`}
                    onClick={() => onPlayNext([track])}
                >
                    <ListPlusIcon className="size-4" />
                </RowActionButton>
                <RowActionButton
                    label={t('view.netease_client.comments')}
                    testId={`ne-track-comments-${track.id}`}
                    onClick={() => onOpenComments(track)}
                >
                    <MessageSquareIcon className="size-4" />
                </RowActionButton>
                <RowActionButton
                    label={t('view.netease_client.vrchat_link')}
                    testId={`ne-track-vrchat-${track.id}`}
                    onClick={() => onVrchatLink([track])}
                >
                    <LinkIcon className="size-4" />
                </RowActionButton>
            </div>
        </div>
    );
}

export function TrackTable({
    tracks,
    currentTrackId,
    playing,
    onPlay,
    onPlayNext,
    onVrchatLink,
    onOpenArtist,
    onOpenAlbum,
    onOpenComments,
    footer,
    compact = false,
    headerClassName,
    trialTrackIds
}: TrackTableProps) {
    const { t } = useTranslation();
    const [hoveredId, setHoveredId] = useState<number | null>(null);
    const gridClass = compact ? COMPACT_ROW_GRID : ROW_GRID;

    return (
        <div className="min-w-0" data-testid="ne-track-table">
            <style>{BAR_STYLE}</style>
            <div role="table" aria-label={t('view.netease_client.track_table')}>
                {/* 表头固定在顶部 */}
                <div role="rowgroup">
                    <div
                        role="row"
                        className={`${gridClass} sticky top-0 z-10 h-9 px-2 text-xs text-(--ne-text-2) ${headerClassName ?? 'bg-(--ne-content)'}`}
                    >
                        <span role="columnheader" className="text-center">
                            #
                        </span>
                        <span role="columnheader">
                            {t('view.netease_client.col_title')}
                        </span>
                        <span role="columnheader">
                            {t('view.netease_client.col_artist')}
                        </span>
                        {compact ? null : (
                            <span role="columnheader">
                                {t('view.netease_client.col_album')}
                            </span>
                        )}
                        <span role="columnheader" className="text-right">
                            {t('view.netease_client.col_duration')}
                        </span>
                        {/* 行尾操作列：不显示文字，但要有名字 */}
                        <span
                            role="columnheader"
                            aria-label={t('view.netease_client.col_actions')}
                        />
                    </div>
                </div>
                <div role="rowgroup">
                    {tracks.map((track, index) => (
                        <TrackRow
                            key={track.id}
                            track={track}
                            index={index}
                            compact={compact}
                            current={track.id === currentTrackId}
                            playing={playing}
                            hovered={hoveredId === track.id}
                            trial={trialTrackIds?.has(track.id) ?? false}
                            onHover={setHoveredId}
                            onPlay={onPlay}
                            onPlayNext={onPlayNext}
                            onVrchatLink={onVrchatLink}
                            onOpenArtist={onOpenArtist}
                            onOpenAlbum={onOpenAlbum}
                            onOpenComments={onOpenComments}
                        />
                    ))}
                </div>
            </div>
            {footer ? <div className="px-2 py-3">{footer}</div> : null}
        </div>
    );
}

/** 列表底部的状态：加载中 / 加载更多 / 重试 / 没有更多。 */
export function TrackTableFooter({
    loading,
    hasMore,
    error,
    onLoadMore,
    showEnd = false
}: {
    loading: boolean;
    hasMore: boolean;
    error: string;
    onLoadMore: () => void;
    /** 已经翻过页、确实到底了才显示「没有更多」 */
    showEnd?: boolean;
}) {
    const { t } = useTranslation();
    if (loading) {
        return (
            <div
                className="flex items-center justify-center gap-2 py-2 text-xs text-(--ne-text-2)"
                data-testid="ne-track-loading-more"
            >
                <Spinner className="size-3.5" />
                {t('view.netease_music.loading')}
            </div>
        );
    }
    if (error) {
        return (
            <div className="flex flex-col items-center gap-2 py-2">
                <p className="text-xs break-words text-(--ne-text-2)">
                    {error}
                </p>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-(--ne-radius-control) border-(--ne-border)"
                    data-testid="ne-track-more-retry"
                    onClick={onLoadMore}
                >
                    {t('view.freegg_music.retry')}
                </Button>
            </div>
        );
    }
    if (hasMore) {
        return (
            <div className="flex justify-center py-2">
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-(--ne-radius-control) border-(--ne-border)"
                    data-testid="ne-track-load-more"
                    onClick={onLoadMore}
                >
                    {t('view.netease_music.load_more')}
                </Button>
            </div>
        );
    }
    if (showEnd) {
        return (
            <p
                className="py-2 text-center text-xs text-(--ne-text-3)"
                data-testid="ne-track-no-more"
            >
                {t('view.netease_client.no_more')}
            </p>
        );
    }
    return null;
}
