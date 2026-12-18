// 搜索结果页的四个页签：单曲 / 歌单 / 歌手 / 专辑。
// 四个页签各存各的结果，切过去再切回来不用重新请求；只有第一次打开时才加载。
// 关键词换了就整份清空，在途的结果按令牌丢弃。

import { useCallback, useEffect, useRef, useState } from 'react';

import { isNotLoggedInError, searchBy } from '../../client/neteaseClient';
import type {
    AlbumCard,
    ArtistCard,
    NeteaseTrack,
    PlaylistCard,
    SearchKind
} from '../../client/types';
import { errorMessage, type PageStatus } from '../shared';

export type SearchTabState<T> = {
    items: T[];
    /** 这个页签是否已经请求过 */
    loaded: boolean;
    /** idle = 还没请求过 */
    status: PageStatus | 'idle';
    error: string;
    more: boolean;
    loadingMore: boolean;
    moreError: string;
};

export type SearchTabs = {
    active: SearchKind;
    setActive: (kind: SearchKind) => void;
    track: SearchTabState<NeteaseTrack>;
    playlist: SearchTabState<PlaylistCard>;
    artist: SearchTabState<ArtistCard>;
    album: SearchTabState<AlbumCard>;
    loadMore: () => void;
    retry: () => void;
};

const EMPTY_TAB: SearchTabState<never> = {
    items: [],
    loaded: false,
    status: 'idle',
    error: '',
    more: false,
    loadingMore: false,
    moreError: ''
};

const KINDS: readonly SearchKind[] = ['track', 'playlist', 'artist', 'album'];

/** 只改非列表字段（状态、错误），四个页签共用的补丁类型。 */
type TabPatch = Partial<Omit<SearchTabState<unknown>, 'items'>>;

function emptyBusy(): Record<SearchKind, boolean> {
    return { track: false, playlist: false, artist: false, album: false };
}

function appendItems<T>(
    prev: SearchTabState<T>,
    items: T[],
    more: boolean,
    append: boolean
): SearchTabState<T> {
    return {
        ...prev,
        items: append ? [...prev.items, ...items] : items,
        more,
        loadingMore: false,
        moreError: '',
        status: 'ready',
        loaded: true,
        error: ''
    };
}

export function useSearchTabs(keyword: string, pageSize = 30): SearchTabs {
    const [active, setActive] = useState<SearchKind>('track');
    const [track, setTrack] = useState<SearchTabState<NeteaseTrack>>(EMPTY_TAB);
    const [playlist, setPlaylist] =
        useState<SearchTabState<PlaylistCard>>(EMPTY_TAB);
    const [artist, setArtist] = useState<SearchTabState<ArtistCard>>(EMPTY_TAB);
    const [album, setAlbum] = useState<SearchTabState<AlbumCard>>(EMPTY_TAB);

    const tokenRef = useRef(0);
    const busyRef = useRef<Record<SearchKind, boolean>>(emptyBusy());

    // 只改非列表字段（状态、错误），四个页签共用
    const patch = useCallback((kind: SearchKind, next: TabPatch) => {
        switch (kind) {
            case 'track':
                setTrack((prev) => ({ ...prev, ...next }));
                break;
            case 'playlist':
                setPlaylist((prev) => ({ ...prev, ...next }));
                break;
            case 'artist':
                setArtist((prev) => ({ ...prev, ...next }));
                break;
            case 'album':
                setAlbum((prev) => ({ ...prev, ...next }));
                break;
        }
    }, []);

    const load = useCallback(
        (kind: SearchKind, offset: number, append: boolean) => {
            if (busyRef.current[kind]) {
                return;
            }
            const token = tokenRef.current;
            busyRef.current[kind] = true;
            patch(
                kind,
                append
                    ? { loadingMore: true, moreError: '' }
                    : { status: 'loading', error: '' }
            );
            void (async () => {
                try {
                    const result = await searchBy(
                        kind,
                        keyword,
                        pageSize,
                        offset
                    );
                    if (tokenRef.current !== token) {
                        return;
                    }
                    const more = result.more && result.items.length > 0;
                    switch (result.kind) {
                        case 'track':
                            setTrack((prev) =>
                                appendItems(prev, result.items, more, append)
                            );
                            break;
                        case 'playlist':
                            setPlaylist((prev) =>
                                appendItems(prev, result.items, more, append)
                            );
                            break;
                        case 'artist':
                            setArtist((prev) =>
                                appendItems(prev, result.items, more, append)
                            );
                            break;
                        case 'album':
                            setAlbum((prev) =>
                                appendItems(prev, result.items, more, append)
                            );
                            break;
                    }
                } catch (error) {
                    if (tokenRef.current !== token) {
                        return;
                    }
                    const message = errorMessage(error);
                    patch(
                        kind,
                        append
                            ? { loadingMore: false, moreError: message }
                            : {
                                  status: isNotLoggedInError(error)
                                      ? 'login'
                                      : 'error',
                                  error: message
                              }
                    );
                } finally {
                    if (tokenRef.current === token) {
                        busyRef.current[kind] = false;
                    }
                }
            })();
        },
        [keyword, pageSize, patch]
    );

    // 关键词换了：令牌 +1（之前在途的结果全部作废），四个页签回到未加载
    useEffect(() => {
        tokenRef.current += 1;
        busyRef.current = emptyBusy();
        setTrack(EMPTY_TAB);
        setPlaylist(EMPTY_TAB);
        setArtist(EMPTY_TAB);
        setAlbum(EMPTY_TAB);
    }, [keyword]);

    const activeTab =
        active === 'track'
            ? track
            : active === 'playlist'
              ? playlist
              : active === 'artist'
                ? artist
                : album;

    // 当前页签从没请求过就加载一次（失败后等用户点重试，不自己反复重试）
    useEffect(() => {
        if (keyword.trim() === '' || activeTab.status !== 'idle') {
            return;
        }
        load(active, 0, false);
    }, [active, activeTab, keyword, load]);

    const loadMore = () => {
        if (
            !activeTab.loaded ||
            !activeTab.more ||
            activeTab.loadingMore ||
            activeTab.status !== 'ready'
        ) {
            return;
        }
        load(active, activeTab.items.length, true);
    };

    const retry = () => {
        if (keyword.trim() === '') {
            return;
        }
        load(active, 0, false);
    };

    return {
        active,
        setActive,
        track,
        playlist,
        artist,
        album,
        loadMore,
        retry
    };
}

/** 四个页签的顺序，页面用它渲染分段控件。 */
export const SEARCH_KINDS = KINDS;
