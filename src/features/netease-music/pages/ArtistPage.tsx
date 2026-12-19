// 歌手页：歌手信息 + 「播放热门」+ 热门歌曲 + 专辑横排。

import { useTranslation } from 'react-i18next';

import { fetchArtist, fetchArtistAlbums } from '../client/neteaseClient';
import { AlbumCardRow } from './CardGrid';
import { usePageResource } from './hooks/usePageResource';
import { PageHeader } from './PageHeader';
import {
    CardRowSkeleton,
    DetailHeaderSkeleton,
    LoginRequired,
    PAGE_CLASS,
    PageEmpty,
    PageError,
    SectionBody,
    SectionHeader,
    TrackListSkeleton,
    type PageActions
} from './shared';
import { TrackTable } from './TrackTable';

const ALBUM_LIMIT = 50;

export function ArtistPage({
    actions,
    artistId
}: {
    actions: PageActions;
    artistId: number;
}) {
    const { t } = useTranslation();
    const artist = usePageResource(`artist:${artistId}`, () =>
        fetchArtist(artistId)
    );
    const albums = usePageResource(`artist-albums:${artistId}`, () =>
        fetchArtistAlbums(artistId, 0, ALBUM_LIMIT)
    );

    const info = artist.data;
    const hotTracks = info?.hotTracks ?? [];
    const albumItems = albums.data?.albums ?? [];

    return (
        <div className={PAGE_CLASS}>
            {artist.status === 'loading' ? (
                <>
                    <DetailHeaderSkeleton />
                    <TrackListSkeleton rows={10} />
                </>
            ) : null}
            {artist.status === 'login' ? (
                <LoginRequired onLogin={actions.onLogin} />
            ) : null}
            {artist.status === 'error' ? (
                <PageError message={artist.error} onRetry={artist.reload} />
            ) : null}
            {artist.status === 'ready' && info ? (
                <>
                    <PageHeader
                        cover={info.cover}
                        coverAlt={info.name}
                        coverShape="circle"
                        coverSize="md"
                        title={info.name}
                        aliases={info.alias}
                        meta={[
                            {
                                label: t('view.netease_client.meta_tracks'),
                                value: info.trackCount
                            },
                            {
                                label: t('view.netease_client.meta_albums'),
                                value: albumItems.length
                            }
                        ]}
                        description={info.briefDesc}
                        playLabel={t('view.netease_client.play_hot')}
                        actionsDisabled={hotTracks.length === 0}
                        onPlayAll={() =>
                            actions.onPlayAll
                                ? actions.onPlayAll(hotTracks)
                                : actions.onPlay(hotTracks, 0)
                        }
                        onPlayNext={() => actions.onPlayNext(hotTracks)}
                        onVrchatLink={() => actions.onVrchatLink(hotTracks)}
                    />

                    <section className="flex min-w-0 flex-col gap-3">
                        <SectionHeader
                            title={t('view.netease_client.artist_hot_songs')}
                        />
                        {hotTracks.length === 0 ? (
                            <PageEmpty
                                message={t('view.netease_client.empty_tracks')}
                            />
                        ) : (
                            <TrackTable
                                tracks={hotTracks}
                                currentTrackId={actions.currentTrackId}
                                playing={actions.playing}
                                onPlay={(index) => {
                                    const track = hotTracks[index];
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
                        )}
                    </section>

                    <section className="flex min-w-0 flex-col gap-3">
                        <SectionHeader
                            title={t('view.netease_client.artist_albums')}
                        />
                        <SectionBody
                            status={albums.status}
                            error={albums.error}
                            isEmpty={albumItems.length === 0}
                            emptyMessage={t('view.netease_client.empty_albums')}
                            skeleton={<CardRowSkeleton count={6} />}
                            onRetry={albums.reload}
                            onLogin={actions.onLogin}
                        >
                            <AlbumCardRow
                                ariaLabel={t(
                                    'view.netease_client.artist_albums'
                                )}
                                albums={albumItems}
                                onOpen={actions.onOpenAlbum}
                            />
                        </SectionBody>
                    </section>
                </>
            ) : null}
        </div>
    );
}
