// 卡片与网格：歌单卡片、专辑卡片、歌手卡片、榜单卡片，以及它们的网格 / 横排容器。
//
// 网格随宽度自适应（每行 4–6 张）；横排容器可以横向滚动，两端有翻页按钮，
// 滚到头还能继续加载下一页（给「新碟上架」用）。

import { ChevronLeftIcon, ChevronRightIcon, PlayIcon } from 'lucide-react';
import {
    Children,
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import type {
    AlbumCard,
    ArtistCard,
    PlaylistCard,
    ToplistCard
} from '../client/types';
import { formatPlayCount } from '../neteaseTheme';
import { CoverImage } from './shared';

const COVER_BOX_CLASS =
    'relative aspect-square w-full overflow-hidden bg-black/80 shadow-(--ne-shadow-card)';

const COVER_IMAGE_CLASS =
    'size-full object-cover transition-transform duration-300 group-hover:scale-105';

const CARD_NAME_CLASS =
    'line-clamp-2 text-sm leading-snug text-(--ne-text) transition-colors group-hover:text-(--ne-accent)';

/** 自适应网格：容器越宽每行越多（4–6 张）。 */
export function CardGrid({
    children,
    className
}: {
    children: ReactNode;
    className?: string;
}) {
    return (
        <div
            className={cn(
                'grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4',
                className
            )}
            data-testid="ne-card-grid"
        >
            {children}
        </div>
    );
}

// ---------------------------------------------------------------------------
// 歌单卡片：方形封面 + 两行名称 + 播放量叠在封面左下
// ---------------------------------------------------------------------------

export function PlaylistCardItem({
    playlist,
    onOpen
}: {
    playlist: PlaylistCard;
    onOpen: (id: number) => void;
}) {
    return (
        <button
            type="button"
            className="group flex min-w-0 flex-col gap-2 text-left"
            data-testid={`ne-playlist-card-${playlist.id}`}
            onClick={() => onOpen(playlist.id)}
        >
            <div className={cn(COVER_BOX_CLASS, 'rounded-(--ne-radius-card)')}>
                <CoverImage
                    cover={playlist.cover}
                    size={320}
                    alt={playlist.name}
                    className={COVER_IMAGE_CLASS}
                />
                {playlist.playCount > 0 ? (
                    <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/60 to-transparent px-2 pt-6 pb-1.5 text-[11px] text-white tabular-nums">
                        <PlayIcon className="size-3 fill-current" />
                        {formatPlayCount(playlist.playCount)}
                    </span>
                ) : null}
            </div>
            <span className={CARD_NAME_CLASS}>{playlist.name}</span>
        </button>
    );
}

export function PlaylistCardGrid({
    playlists,
    onOpen
}: {
    playlists: readonly PlaylistCard[];
    onOpen: (id: number) => void;
}) {
    return (
        <CardGrid>
            {playlists.map((playlist) => (
                <PlaylistCardItem
                    key={playlist.id}
                    playlist={playlist}
                    onOpen={onOpen}
                />
            ))}
        </CardGrid>
    );
}

// ---------------------------------------------------------------------------
// 专辑卡片：封面 + 专辑名 + 歌手
// ---------------------------------------------------------------------------

export function AlbumCardItem({
    album,
    onOpen,
    onOpenArtist
}: {
    album: AlbumCard;
    onOpen: (id: number) => void;
    onOpenArtist?: (id: number) => void;
}) {
    const artistClickable = Boolean(onOpenArtist) && album.artist.id > 0;
    return (
        <div
            className="group flex min-w-0 flex-col gap-2"
            data-testid={`ne-album-card-${album.id}`}
        >
            <button
                type="button"
                className={cn(COVER_BOX_CLASS, 'rounded-(--ne-radius-card)')}
                onClick={() => onOpen(album.id)}
            >
                <CoverImage
                    cover={album.cover}
                    size={320}
                    alt={album.name}
                    className={COVER_IMAGE_CLASS}
                />
            </button>
            <button
                type="button"
                className={cn(CARD_NAME_CLASS, 'text-left')}
                onClick={() => onOpen(album.id)}
            >
                {album.name}
            </button>
            {artistClickable ? (
                <button
                    type="button"
                    className="truncate text-left text-xs text-(--ne-text-2) transition-colors hover:text-(--ne-text)"
                    data-testid={`ne-album-artist-${album.id}`}
                    onClick={() => onOpenArtist?.(album.artist.id)}
                >
                    {album.artist.name}
                </button>
            ) : (
                <span className="truncate text-xs text-(--ne-text-2)">
                    {album.artist.name}
                </span>
            )}
        </div>
    );
}

export function AlbumCardGrid({
    albums,
    onOpen,
    onOpenArtist
}: {
    albums: readonly AlbumCard[];
    onOpen: (id: number) => void;
    onOpenArtist?: (id: number) => void;
}) {
    return (
        <CardGrid>
            {albums.map((album) => (
                <AlbumCardItem
                    key={album.id}
                    album={album}
                    onOpen={onOpen}
                    onOpenArtist={onOpenArtist}
                />
            ))}
        </CardGrid>
    );
}

// ---------------------------------------------------------------------------
// 歌手卡片：圆形头像 + 名称
// ---------------------------------------------------------------------------

export function ArtistCardItem({
    artist,
    onOpen
}: {
    artist: ArtistCard;
    onOpen: (id: number) => void;
}) {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            className="group flex min-w-0 flex-col items-center gap-2 text-center"
            data-testid={`ne-artist-card-${artist.id}`}
            onClick={() => onOpen(artist.id)}
        >
            <div className={cn(COVER_BOX_CLASS, 'rounded-full')}>
                <CoverImage
                    cover={artist.cover}
                    size={320}
                    alt={artist.name}
                    className={COVER_IMAGE_CLASS}
                />
            </div>
            <span className="w-full truncate text-sm text-(--ne-text) transition-colors group-hover:text-(--ne-accent)">
                {artist.name}
            </span>
            <span className="w-full truncate text-xs text-(--ne-text-2)">
                {artist.alias.length > 0
                    ? artist.alias.join(' / ')
                    : t('view.netease_client.artist_album_count', {
                          count: artist.albumCount
                      })}
            </span>
        </button>
    );
}

export function ArtistCardGrid({
    artists,
    onOpen
}: {
    artists: readonly ArtistCard[];
    onOpen: (id: number) => void;
}) {
    return (
        <CardGrid>
            {artists.map((artist) => (
                <ArtistCardItem
                    key={artist.id}
                    artist={artist}
                    onOpen={onOpen}
                />
            ))}
        </CardGrid>
    );
}

// ---------------------------------------------------------------------------
// 榜单卡片：封面 + 名称 + 更新频率
// ---------------------------------------------------------------------------

export function ToplistCardItem({
    toplist,
    onOpen
}: {
    toplist: ToplistCard;
    onOpen: (id: number) => void;
}) {
    return (
        <button
            type="button"
            className="group flex min-w-0 flex-col gap-2 text-left"
            title={toplist.description}
            data-testid={`ne-toplist-card-${toplist.id}`}
            onClick={() => onOpen(toplist.id)}
        >
            <div className={cn(COVER_BOX_CLASS, 'rounded-(--ne-radius-card)')}>
                <CoverImage
                    cover={toplist.cover}
                    size={320}
                    alt={toplist.name}
                    className={COVER_IMAGE_CLASS}
                />
            </div>
            <span className="truncate text-sm text-(--ne-text) transition-colors group-hover:text-(--ne-accent)">
                {toplist.name}
            </span>
            <span className="truncate text-xs text-(--ne-text-2)">
                {toplist.updateFrequency}
            </span>
        </button>
    );
}

export function ToplistCardGrid({
    toplists,
    onOpen
}: {
    toplists: readonly ToplistCard[];
    onOpen: (id: number) => void;
}) {
    return (
        <CardGrid>
            {toplists.map((toplist) => (
                <ToplistCardItem
                    key={toplist.id}
                    toplist={toplist}
                    onOpen={onOpen}
                />
            ))}
        </CardGrid>
    );
}

// ---------------------------------------------------------------------------
// 横排容器：横向滚动 + 两端翻页按钮
// ---------------------------------------------------------------------------

export type CardRowProps = {
    children: ReactNode;
    ariaLabel: string;
    /** 还有下一页（滚到头之后点下一页就加载） */
    hasMore?: boolean;
    loading?: boolean;
    onLoadMore?: () => void;
};

export function CardRow({
    children,
    ariaLabel,
    hasMore = false,
    loading = false,
    onLoadMore
}: CardRowProps) {
    const { t } = useTranslation();
    const scrollerRef = useRef<HTMLDivElement | null>(null);
    const [edges, setEdges] = useState({ start: true, end: true });

    const measure = useCallback(() => {
        const node = scrollerRef.current;
        if (!node) {
            return { start: true, end: true };
        }
        return {
            start: node.scrollLeft <= 1,
            end: node.scrollLeft + node.clientWidth >= node.scrollWidth - 1
        };
    }, []);

    const sync = useCallback(() => {
        const next = measure();
        setEdges((prev) =>
            prev.start === next.start && prev.end === next.end ? prev : next
        );
        return next;
    }, [measure]);

    const handleScroll = useCallback(() => {
        const next = sync();
        if (next.end && hasMore && !loading) {
            onLoadMore?.();
        }
    }, [hasMore, loading, onLoadMore, sync]);

    // 子项变了（多加载出一页）就重新量一次两端的位置
    useEffect(() => {
        sync();
    }, [children, sync]);

    useEffect(() => {
        const onResize = () => {
            sync();
        };
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
        };
    }, [sync]);

    const scrollByPage = (direction: 1 | -1) => {
        const node = scrollerRef.current;
        if (!node) {
            return;
        }
        const distance = Math.max(node.clientWidth * 0.8, 200) * direction;
        // jsdom 里没有 scrollBy，退回直接改 scrollLeft
        if (typeof node.scrollBy === 'function') {
            node.scrollBy({ left: distance, behavior: 'smooth' });
        } else {
            node.scrollLeft += distance;
        }
    };

    const handleNext = () => {
        if (!edges.end) {
            scrollByPage(1);
            return;
        }
        if (hasMore && !loading) {
            onLoadMore?.();
        }
    };

    return (
        <div className="relative min-w-0" data-testid="ne-card-row">
            <div
                ref={scrollerRef}
                aria-label={ariaLabel}
                className="flex [scrollbar-width:none] gap-4 overflow-x-auto pb-2 [&::-webkit-scrollbar]:hidden"
                onScroll={handleScroll}
            >
                {Children.map(children, (child) => (
                    <div className="w-[150px] shrink-0">{child}</div>
                ))}
            </div>
            <button
                type="button"
                aria-label={t('view.netease_client.row_prev')}
                title={t('view.netease_client.row_prev')}
                data-testid="ne-card-row-prev"
                className="absolute top-1/2 -left-3 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full border border-(--ne-border) bg-(--ne-content) text-(--ne-text-2) shadow-(--ne-shadow-card) transition-colors hover:text-(--ne-text) disabled:pointer-events-none disabled:opacity-0"
                disabled={edges.start}
                onClick={() => scrollByPage(-1)}
            >
                <ChevronLeftIcon className="size-4" />
            </button>
            <button
                type="button"
                aria-label={t('view.netease_client.row_next')}
                title={t('view.netease_client.row_next')}
                data-testid="ne-card-row-next"
                className="absolute top-1/2 -right-3 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full border border-(--ne-border) bg-(--ne-content) text-(--ne-text-2) shadow-(--ne-shadow-card) transition-colors hover:text-(--ne-text) disabled:pointer-events-none disabled:opacity-0"
                disabled={edges.end && !hasMore}
                onClick={handleNext}
            >
                {loading ? (
                    <Spinner className="size-3.5" />
                ) : (
                    <ChevronRightIcon className="size-4" />
                )}
            </button>
        </div>
    );
}

/** 专辑横排（带翻页）。 */
export function AlbumCardRow({
    albums,
    onOpen,
    onOpenArtist,
    hasMore,
    loading,
    onLoadMore,
    ariaLabel
}: {
    albums: readonly AlbumCard[];
    onOpen: (id: number) => void;
    onOpenArtist?: (id: number) => void;
    hasMore?: boolean;
    loading?: boolean;
    onLoadMore?: () => void;
    ariaLabel: string;
}) {
    return (
        <CardRow
            ariaLabel={ariaLabel}
            hasMore={hasMore}
            loading={loading}
            onLoadMore={onLoadMore}
        >
            {albums.map((album) => (
                <AlbumCardItem
                    key={album.id}
                    album={album}
                    onOpen={onOpen}
                    onOpenArtist={onOpenArtist}
                />
            ))}
        </CardRow>
    );
}

/** 榜单横排（不翻页加载）。 */
export function ToplistCardRow({
    toplists,
    onOpen,
    ariaLabel
}: {
    toplists: readonly ToplistCard[];
    onOpen: (id: number) => void;
    ariaLabel: string;
}) {
    return (
        <CardRow ariaLabel={ariaLabel}>
            {toplists.map((toplist) => (
                <ToplistCardItem
                    key={toplist.id}
                    toplist={toplist}
                    onOpen={onOpen}
                />
            ))}
        </CardRow>
    );
}
