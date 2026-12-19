// 专辑页：专辑信息 + 「播放全部」+ 歌曲列表。

import { useTranslation } from 'react-i18next';

import { fetchAlbum } from '../client/neteaseClient';
import { usePageResource } from './hooks/usePageResource';
import { PageHeader } from './PageHeader';
import {
    DetailHeaderSkeleton,
    formatDate,
    LoginRequired,
    PAGE_CLASS,
    PageEmpty,
    PageError,
    TrackListSkeleton,
    type PageActions
} from './shared';
import { TrackTable } from './TrackTable';

export function AlbumPage({
    actions,
    albumId
}: {
    actions: PageActions;
    albumId: number;
}) {
    const { t } = useTranslation();
    const album = usePageResource(`album:${albumId}`, () =>
        fetchAlbum(albumId)
    );

    const info = album.data;
    const tracks = info?.tracks ?? [];
    const publishDate = info ? formatDate(info.publishTime) : '';

    return (
        <div className={PAGE_CLASS}>
            {album.status === 'loading' ? (
                <>
                    <DetailHeaderSkeleton />
                    <TrackListSkeleton rows={10} />
                </>
            ) : null}
            {album.status === 'login' ? (
                <LoginRequired onLogin={actions.onLogin} />
            ) : null}
            {album.status === 'error' ? (
                <PageError message={album.error} onRetry={album.reload} />
            ) : null}
            {album.status === 'ready' && info ? (
                <>
                    <PageHeader
                        cover={info.cover}
                        coverAlt={info.name}
                        title={info.name}
                        meta={[
                            {
                                label: t('view.netease_client.meta_artist'),
                                value:
                                    info.artist.id > 0 ? (
                                        <button
                                            type="button"
                                            className="text-(--ne-text) transition-colors hover:text-(--ne-accent) hover:underline"
                                            data-testid="ne-album-artist"
                                            onClick={() =>
                                                actions.onOpenArtist(
                                                    info.artist.id
                                                )
                                            }
                                        >
                                            {info.artist.name}
                                        </button>
                                    ) : (
                                        info.artist.name
                                    )
                            },
                            ...(publishDate
                                ? [
                                      {
                                          label: t(
                                              'view.netease_client.meta_publish_time'
                                          ),
                                          value: publishDate
                                      }
                                  ]
                                : []),
                            ...(info.company
                                ? [
                                      {
                                          label: t(
                                              'view.netease_client.meta_company'
                                          ),
                                          value: info.company
                                      }
                                  ]
                                : [])
                        ]}
                        description={info.description}
                        actionsDisabled={tracks.length === 0}
                        onPlayAll={() =>
                            actions.onPlayAll
                                ? actions.onPlayAll(tracks)
                                : actions.onPlay(tracks, 0)
                        }
                        onPlayNext={() => actions.onPlayNext(tracks)}
                        onVrchatLink={() => actions.onVrchatLink(tracks)}
                    />
                    {tracks.length === 0 ? (
                        <PageEmpty
                            message={t('view.netease_client.empty_tracks')}
                        />
                    ) : (
                        <TrackTable
                            tracks={tracks}
                            currentTrackId={actions.currentTrackId}
                            playing={actions.playing}
                            onPlay={(index) => {
                                const track = tracks[index];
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
                </>
            ) : null}
        </div>
    );
}
