// 歌单页：歌单信息 + 操作行 + 歌曲列表。
// 歌单超过首批（最多 500 首）时，滚动到底自动用 `fetchTracks` 按 `trackIds` 取下一批。

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { fetchPlaylistInfo, fetchTracks } from '../client/neteaseClient';
import type { NeteaseTrack } from '../client/types';
import { formatPlayCount } from '../neteaseTheme';
import { useInfiniteScroll } from './hooks/useInfiniteScroll';
import { usePageResource } from './hooks/usePageResource';
import { PageHeader } from './PageHeader';
import {
    DetailHeaderSkeleton,
    errorMessage,
    LoginRequired,
    PAGE_CLASS,
    PageEmpty,
    PageError,
    TrackListSkeleton,
    type PageActions
} from './shared';
import { TrackTable, TrackTableFooter } from './TrackTable';

/** `netease__track_detail` 单次最多 500 个 id。 */
const TRACK_BATCH_SIZE = 500;

export function PlaylistPage({
    actions,
    playlistId
}: {
    actions: PageActions;
    playlistId: number;
}) {
    const { t } = useTranslation();
    const info = usePageResource(`playlist:${playlistId}`, () =>
        fetchPlaylistInfo(playlistId)
    );

    // 首批之外追加的批次
    const [extraTracks, setExtraTracks] = useState<NeteaseTrack[]>([]);
    /** 追加批次已经取走的 id 数 */
    const [consumed, setConsumed] = useState(0);
    const [batchLoading, setBatchLoading] = useState(false);
    const [batchError, setBatchError] = useState('');
    const tokenRef = useRef(0);
    const busyRef = useRef(false);

    // 换歌单：上一张追加的内容清掉，在途的批次结果作废
    useEffect(() => {
        tokenRef.current += 1;
        busyRef.current = false;
        setExtraTracks([]);
        setConsumed(0);
        setBatchLoading(false);
        setBatchError('');
    }, [playlistId]);

    const data = info.data;
    // 首批覆盖的是 trackIds 的前 500 个（查不到的 id 不会出现在返回里）
    const firstBatchSize = data
        ? Math.min(TRACK_BATCH_SIZE, data.trackIds.length)
        : 0;
    const nextIds = data
        ? data.trackIds.slice(
              firstBatchSize + consumed,
              firstBatchSize + consumed + TRACK_BATCH_SIZE
          )
        : [];
    const tracks = data ? [...data.tracks, ...extraTracks] : [];

    const loadNextBatch = useCallback(() => {
        if (!data || busyRef.current) {
            return;
        }
        const ids = data.trackIds.slice(
            firstBatchSize + consumed,
            firstBatchSize + consumed + TRACK_BATCH_SIZE
        );
        if (ids.length === 0) {
            return;
        }
        const token = tokenRef.current;
        busyRef.current = true;
        setBatchLoading(true);
        setBatchError('');
        void (async () => {
            try {
                const batch = await fetchTracks(ids);
                if (tokenRef.current !== token) {
                    return;
                }
                setExtraTracks((prev) => [...prev, ...batch]);
                setConsumed((prev) => prev + ids.length);
            } catch (error) {
                if (tokenRef.current !== token) {
                    return;
                }
                setBatchError(errorMessage(error));
            } finally {
                if (tokenRef.current === token) {
                    busyRef.current = false;
                    setBatchLoading(false);
                }
            }
        })();
    }, [consumed, data, firstBatchSize]);

    const sentinelRef = useInfiniteScroll({
        enabled: nextIds.length > 0,
        loading: batchLoading,
        onLoadMore: loadNextBatch
    });

    return (
        <div className={PAGE_CLASS}>
            {info.status === 'loading' ? (
                <>
                    <DetailHeaderSkeleton />
                    <TrackListSkeleton rows={10} />
                </>
            ) : null}
            {info.status === 'login' ? (
                <LoginRequired onLogin={actions.onLogin} />
            ) : null}
            {info.status === 'error' ? (
                <PageError message={info.error} onRetry={info.reload} />
            ) : null}
            {info.status === 'ready' && data ? (
                <>
                    <PageHeader
                        cover={data.cover}
                        coverAlt={data.name}
                        title={data.name}
                        creator={{
                            name: data.creator.nickname,
                            // 没有用户主页：点创建者就按昵称搜一下
                            onClick: () =>
                                actions.onOpenSearch(data.creator.nickname)
                        }}
                        tags={data.tags}
                        meta={[
                            {
                                label: t('view.netease_client.meta_tracks'),
                                value: data.trackCount || data.trackIds.length
                            },
                            {
                                label: t('view.netease_client.meta_play_count'),
                                value: formatPlayCount(data.playCount)
                            },
                            {
                                label: t(
                                    'view.netease_client.meta_subscribe_count'
                                ),
                                value: formatPlayCount(data.subscribedCount)
                            },
                            {
                                label: t(
                                    'view.netease_client.meta_share_count'
                                ),
                                value: formatPlayCount(data.shareCount)
                            }
                        ]}
                        description={data.description}
                        actionsDisabled={tracks.length === 0}
                        onPlayAll={() =>
                            actions.onPlayAll
                                ? actions.onPlayAll(tracks)
                                : actions.onPlay(tracks, 0)
                        }
                        onPlayNext={() => actions.onPlayNext(tracks)}
                        onVrchatLink={() => {
                            if (actions.onVrchatPlaylistLink) {
                                actions.onVrchatPlaylistLink(
                                    data.id,
                                    data.name
                                );
                                return;
                            }
                            actions.onVrchatLink(tracks);
                        }}
                    />
                    {tracks.length === 0 ? (
                        <PageEmpty
                            message={t(
                                'view.netease_client.empty_playlist_tracks'
                            )}
                        />
                    ) : (
                        <>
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
                                footer={
                                    <TrackTableFooter
                                        loading={batchLoading}
                                        hasMore={nextIds.length > 0}
                                        error={batchError}
                                        onLoadMore={loadNextBatch}
                                        showEnd={
                                            consumed > 0 && nextIds.length === 0
                                        }
                                    />
                                }
                            />
                            <div ref={sentinelRef} className="h-px" />
                        </>
                    )}
                </>
            ) : null}
        </div>
    );
}
