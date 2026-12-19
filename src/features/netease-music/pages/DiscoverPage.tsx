// 发现音乐：每日推荐入口、推荐歌单、新碟上架、新歌速递、排行榜。

import { ChevronRightIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    fetchNewAlbums,
    fetchNewSongs,
    fetchRecommendPlaylists,
    fetchToplists
} from '../client/neteaseClient';
import type { AlbumCard, NeteaseTrack } from '../client/types';
import { AlbumCardRow, PlaylistCardGrid, ToplistCardRow } from './CardGrid';
import { usePagedList } from './hooks/usePagedList';
import { usePageResource } from './hooks/usePageResource';
import {
    CardGridSkeleton,
    CardRowSkeleton,
    PAGE_CLASS,
    SectionBody,
    SectionHeader,
    SegmentedControl,
    TrackListSkeleton,
    type PageActions,
    type SegmentedOption
} from './shared';
import { TrackTable } from './TrackTable';

/** 新歌速递的地区：null（全部）之外的取值与命令约定一致。 */
type NewSongArea = 'ALL' | 'ZH' | 'EA' | 'KR' | 'JP';

const AREA_LABEL_KEYS: { value: NewSongArea; labelKey: string }[] = [
    { value: 'ALL', labelKey: 'view.netease_client.area_all' },
    { value: 'ZH', labelKey: 'view.netease_client.area_zh' },
    { value: 'EA', labelKey: 'view.netease_client.area_ea' },
    { value: 'KR', labelKey: 'view.netease_client.area_kr' },
    { value: 'JP', labelKey: 'view.netease_client.area_jp' }
];

const NEW_ALBUM_PAGE_SIZE = 12;
const NEW_SONG_LIMIT = 30;

/** 每日推荐入口：左边是今天的日号，右边是一句说明。 */
function DailyBanner({ actions }: { actions: PageActions }) {
    const { t } = useTranslation();
    // 今天几号：进页面时取一次就够
    const [now] = useState(() => new Date());
    const day = now.getDate();
    const month = now.getMonth() + 1;
    // 已登录点进去看每日推荐；没登录先登录
    const onClick = actions.loggedIn ? actions.onOpenDaily : actions.onLogin;
    const content = (
        <>
            <div className="flex size-16 shrink-0 flex-col items-center justify-center rounded-(--ne-radius-card) bg-(--ne-accent) text-white">
                <span
                    className="text-2xl leading-none font-bold tabular-nums"
                    data-testid="ne-daily-day"
                >
                    {day}
                </span>
                <span className="mt-1 text-[11px] leading-none opacity-90">
                    {t('view.netease_client.daily_month', { month })}
                </span>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
                <span className="text-base font-bold text-(--ne-text)">
                    {t('view.netease_client.daily_title')}
                </span>
                <span className="truncate text-xs text-(--ne-text-2)">
                    {actions.loggedIn
                        ? t('view.netease_client.daily_hint')
                        : t('view.netease_client.daily_login_hint')}
                </span>
            </div>
            {onClick ? (
                <ChevronRightIcon className="ml-auto size-4 shrink-0 text-(--ne-text-3)" />
            ) : null}
        </>
    );
    const boxClass =
        'flex w-full min-w-0 items-center gap-4 rounded-(--ne-radius-card) bg-(--ne-card) px-4 py-3 text-left shadow-(--ne-shadow-card) transition-colors';
    if (!onClick) {
        return (
            <div className={boxClass} data-testid="ne-daily-banner">
                {content}
            </div>
        );
    }
    return (
        <button
            type="button"
            className={`${boxClass} hover:bg-(--ne-card-hover)`}
            data-testid="ne-daily-banner"
            onClick={onClick}
        >
            {content}
        </button>
    );
}

/** 新歌速递：左右两栏，每栏一个可滚动的紧凑歌曲列表。 */
function NewSongs({
    actions,
    songs
}: {
    actions: PageActions;
    songs: NeteaseTrack[];
}) {
    const half = Math.ceil(songs.length / 2);
    const columns = [
        { offset: 0, tracks: songs.slice(0, half) },
        { offset: half, tracks: songs.slice(half) }
    ].filter((column) => column.tracks.length > 0);

    return (
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
            {columns.map((column) => (
                <div
                    key={column.offset}
                    className="max-h-[440px] min-w-0 overflow-y-auto rounded-(--ne-radius-card) bg-(--ne-card) p-2"
                >
                    <TrackTable
                        compact
                        // 列表放在带底色的卡片里，表头要用同样颜色但不能透明
                        headerClassName="bg-[color-mix(in_oklab,var(--foreground)_4%,var(--background))]"
                        tracks={column.tracks}
                        currentTrackId={actions.currentTrackId}
                        playing={actions.playing}
                        onPlay={(index) => {
                            const track = column.tracks[index];
                            if (track) {
                                actions.onPlay([track], 0);
                            }
                        }}
                        onPlayNext={actions.onPlayNext}
                        onVrchatLink={actions.onVrchatLink}
                        onOpenArtist={actions.onOpenArtist}
                        onOpenAlbum={actions.onOpenAlbum}
                        onOpenComments={actions.onOpenComments}
                    />
                </div>
            ))}
        </div>
    );
}

export function DiscoverPage({ actions }: { actions: PageActions }) {
    const { t } = useTranslation();
    const [area, setArea] = useState<NewSongArea>('ALL');

    const recommend = usePageResource('recommend', () =>
        fetchRecommendPlaylists(12)
    );
    const albums = usePagedList<AlbumCard>({
        key: 'new-albums',
        pageSize: NEW_ALBUM_PAGE_SIZE,
        load: async (offset, limit) => {
            const page = await fetchNewAlbums(null, offset, limit);
            return { items: page.albums, more: page.more };
        }
    });
    const newSongs = usePageResource(`new-songs:${area}`, () =>
        fetchNewSongs(area === 'ALL' ? null : area, NEW_SONG_LIMIT)
    );
    const toplists = usePageResource('toplists', fetchToplists);

    const areaOptions: SegmentedOption<NewSongArea>[] = AREA_LABEL_KEYS.map(
        (option) => ({ value: option.value, label: t(option.labelKey) })
    );
    const songs = newSongs.data ?? [];

    return (
        <div className={PAGE_CLASS}>
            <DailyBanner actions={actions} />

            <section className="flex min-w-0 flex-col gap-3">
                <SectionHeader
                    title={t('view.netease_client.section_recommend')}
                />
                <SectionBody
                    status={recommend.status}
                    error={recommend.error}
                    isEmpty={recommend.data?.length === 0}
                    emptyMessage={t('view.netease_client.empty_playlists')}
                    skeleton={<CardGridSkeleton count={6} />}
                    onRetry={recommend.reload}
                    onLogin={actions.onLogin}
                >
                    <PlaylistCardGrid
                        playlists={recommend.data ?? []}
                        onOpen={actions.onOpenPlaylist}
                    />
                </SectionBody>
            </section>

            <section className="flex min-w-0 flex-col gap-3">
                <SectionHeader
                    title={t('view.netease_client.section_new_albums')}
                />
                <SectionBody
                    status={albums.status}
                    error={albums.error}
                    isEmpty={albums.items.length === 0}
                    emptyMessage={t('view.netease_client.empty_albums')}
                    skeleton={<CardRowSkeleton count={6} />}
                    onRetry={albums.reload}
                    onLogin={actions.onLogin}
                >
                    <AlbumCardRow
                        ariaLabel={t('view.netease_client.section_new_albums')}
                        albums={albums.items}
                        onOpen={actions.onOpenAlbum}
                        onOpenArtist={actions.onOpenArtist}
                        hasMore={albums.more}
                        loading={albums.loadingMore}
                        onLoadMore={albums.loadMore}
                    />
                </SectionBody>
            </section>

            <section className="flex min-w-0 flex-col gap-3">
                <SectionHeader
                    title={t('view.netease_client.section_new_songs')}
                    action={
                        <SegmentedControl
                            value={area}
                            options={areaOptions}
                            ariaLabel={t('view.netease_client.area_label')}
                            onChange={setArea}
                        />
                    }
                />
                <SectionBody
                    status={newSongs.status}
                    error={newSongs.error}
                    isEmpty={songs.length === 0}
                    emptyMessage={t('view.netease_client.empty_tracks')}
                    skeleton={<TrackListSkeleton rows={8} />}
                    onRetry={newSongs.reload}
                    onLogin={actions.onLogin}
                >
                    <NewSongs actions={actions} songs={songs} />
                </SectionBody>
            </section>

            <section className="flex min-w-0 flex-col gap-3">
                <SectionHeader
                    title={t('view.netease_client.section_toplists')}
                />
                <SectionBody
                    status={toplists.status}
                    error={toplists.error}
                    isEmpty={toplists.data?.length === 0}
                    emptyMessage={t('view.netease_client.empty_toplists')}
                    skeleton={<CardRowSkeleton count={6} />}
                    onRetry={toplists.reload}
                    onLogin={actions.onLogin}
                >
                    <ToplistCardRow
                        ariaLabel={t('view.netease_client.section_toplists')}
                        toplists={toplists.data ?? []}
                        onOpen={actions.onOpenPlaylist}
                    />
                </SectionBody>
            </section>
        </div>
    );
}
