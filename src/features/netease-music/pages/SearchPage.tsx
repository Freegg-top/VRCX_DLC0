// 搜索结果页：四个页签（单曲 / 歌单 / 歌手 / 专辑）。
// 单曲用 TrackTable +「加载更多」；其余用卡片网格，滚动到底自动加载。
// 切换页签时保留各自的加载结果（见 `useSearchTabs`）。

import { useTranslation } from 'react-i18next';

import type { SearchKind } from '../client/types';
import { AlbumCardGrid, ArtistCardGrid, PlaylistCardGrid } from './CardGrid';
import { useInfiniteScroll } from './hooks/useInfiniteScroll';
import { useSearchTabs } from './hooks/useSearchTabs';
import {
    CardGridSkeleton,
    PAGE_CLASS,
    PageEmpty,
    SectionBody,
    SegmentedControl,
    TrackListSkeleton,
    type PageActions,
    type PageStatus,
    type SegmentedOption
} from './shared';
import { TrackTable, TrackTableFooter } from './TrackTable';

const TAB_LABEL_KEYS: { value: SearchKind; labelKey: string }[] = [
    { value: 'track', labelKey: 'view.netease_client.tab_track' },
    { value: 'playlist', labelKey: 'view.netease_client.tab_playlist' },
    { value: 'artist', labelKey: 'view.netease_client.tab_artist' },
    { value: 'album', labelKey: 'view.netease_client.tab_album' }
];

export function SearchPage({
    actions,
    keyword
}: {
    actions: PageActions;
    keyword: string;
}) {
    const { t } = useTranslation();
    const tabs = useSearchTabs(keyword);
    const activeTab = tabs[tabs.active];
    const isTrack = tabs.active === 'track';

    // 只有卡片页签自动加载；单曲页签是「加载更多」按钮
    const sentinelRef = useInfiniteScroll({
        enabled: !isTrack && activeTab.more,
        loading: activeTab.loadingMore,
        onLoadMore: tabs.loadMore
    });

    const tabOptions: SegmentedOption<SearchKind>[] = TAB_LABEL_KEYS.map(
        (option) => ({ value: option.value, label: t(option.labelKey) })
    );
    // 页签刚切过来、请求还没发出去的那一帧按加载中算
    const status: PageStatus =
        activeTab.status === 'idle' ? 'loading' : activeTab.status;
    const hasKeyword = keyword.trim() !== '';

    return (
        <div className={PAGE_CLASS}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <h1
                    className="min-w-0 truncate text-2xl font-bold text-(--ne-text)"
                    data-testid="ne-search-title"
                >
                    {t('view.netease_client.search_title', { keyword })}
                </h1>
                <SegmentedControl
                    value={tabs.active}
                    options={tabOptions}
                    ariaLabel={t('view.netease_client.search_tabs')}
                    onChange={tabs.setActive}
                />
            </div>

            {!hasKeyword ? (
                <PageEmpty
                    message={t('view.netease_client.search_empty_keyword')}
                />
            ) : (
                <>
                    <SectionBody
                        status={status}
                        error={activeTab.error}
                        isEmpty={activeTab.items.length === 0}
                        emptyMessage={t(
                            'view.netease_client.search_no_result',
                            {
                                keyword
                            }
                        )}
                        skeleton={
                            isTrack ? (
                                <TrackListSkeleton rows={10} />
                            ) : (
                                <CardGridSkeleton count={12} />
                            )
                        }
                        onRetry={tabs.retry}
                        onLogin={actions.onLogin}
                    >
                        {isTrack ? (
                            <TrackTable
                                tracks={tabs.track.items}
                                currentTrackId={actions.currentTrackId}
                                playing={actions.playing}
                                onPlay={(index) => {
                                    const track = tabs.track.items[index];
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
                                        loading={tabs.track.loadingMore}
                                        hasMore={tabs.track.more}
                                        error={tabs.track.moreError}
                                        onLoadMore={tabs.loadMore}
                                    />
                                }
                            />
                        ) : tabs.active === 'playlist' ? (
                            <PlaylistCardGrid
                                playlists={tabs.playlist.items}
                                onOpen={actions.onOpenPlaylist}
                            />
                        ) : tabs.active === 'artist' ? (
                            <ArtistCardGrid
                                artists={tabs.artist.items}
                                onOpen={actions.onOpenArtist}
                            />
                        ) : (
                            <AlbumCardGrid
                                albums={tabs.album.items}
                                onOpen={actions.onOpenAlbum}
                                onOpenArtist={actions.onOpenArtist}
                            />
                        )}
                    </SectionBody>

                    {!isTrack && activeTab.items.length > 0 ? (
                        <>
                            <div ref={sentinelRef} className="h-px" />
                            {activeTab.loadingMore ? (
                                <p
                                    className="py-2 text-center text-xs text-(--ne-text-2)"
                                    data-testid="ne-search-loading-more"
                                >
                                    {t('view.netease_music.loading')}
                                </p>
                            ) : null}
                            {activeTab.moreError ? (
                                <p
                                    className="py-2 text-center text-xs break-words text-(--ne-text-2)"
                                    data-testid="ne-search-more-error"
                                >
                                    {activeTab.moreError}
                                </p>
                            ) : null}
                        </>
                    ) : null}
                </>
            )}
        </div>
    );
}
