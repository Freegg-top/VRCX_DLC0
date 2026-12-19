// 测试公共部分：程序侧命令的 mock、假数据、IntersectionObserver 桩。
//
// 各测试文件自己写 `vi.mock('@/platform/tauri/bindings', ...)`，工厂里引用这里的
// `bindingsMock()`；这样命令 mock 在测试文件和工厂之间是同一份。

import { vi } from 'vitest';

import type {
    AlbumCard,
    AlbumInfo,
    ArtistCard,
    ArtistInfo,
    NeteaseTrack,
    PlaylistCard,
    PlaylistInfo,
    ToplistCard
} from '../client/types';
import type { PageActions } from './shared';

export const commandMocks = {
    neteaseTrackDetail: vi.fn(),
    neteaseSongUrl: vi.fn(),
    neteaseLyricLines: vi.fn(),
    neteaseSongComments: vi.fn(),
    neteasePersonalFm: vi.fn(),
    neteaseRecommendPlaylists: vi.fn(),
    neteaseNewAlbums: vi.fn(),
    neteaseNewSongs: vi.fn(),
    neteaseToplists: vi.fn(),
    neteasePlaylistCategories: vi.fn(),
    neteaseTopPlaylists: vi.fn(),
    neteasePlaylistInfo: vi.fn(),
    neteaseSearchBy: vi.fn(),
    neteaseSearchSuggest: vi.fn(),
    neteaseArtist: vi.fn(),
    neteaseArtistAlbums: vi.fn(),
    neteaseAlbum: vi.fn()
};

export function bindingsMock() {
    return { commands: commandMocks };
}

export function eventsMock() {
    return {
        onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
    };
}

export function resetCommandMocks() {
    for (const mock of Object.values(commandMocks)) {
        mock.mockReset();
    }
}

// ---------------------------------------------------------------------------
// 假数据
// ---------------------------------------------------------------------------

export function makeTrack(overrides: Partial<NeteaseTrack> = {}): NeteaseTrack {
    return {
        id: 1,
        name: '晴天',
        alias: [],
        artists: [{ id: 11, name: '周杰伦' }],
        album: { id: 21, name: '叶惠美' },
        cover: 'https://img.example/cover.jpg',
        durationMs: 269_000,
        fee: 0,
        mvId: 0,
        pop: 80,
        ...overrides
    };
}

export function makePlaylistCard(
    overrides: Partial<PlaylistCard> = {}
): PlaylistCard {
    return {
        id: 100,
        name: '每日推荐歌单',
        cover: 'https://img.example/playlist.jpg',
        trackCount: 30,
        playCount: 123_456,
        creatorName: '小明',
        ...overrides
    };
}

export function makeAlbumCard(overrides: Partial<AlbumCard> = {}): AlbumCard {
    return {
        id: 200,
        name: '新专辑',
        cover: 'https://img.example/album.jpg',
        artist: { id: 11, name: '周杰伦' },
        publishTime: 1_700_000_000_000,
        songCount: 12,
        ...overrides
    };
}

export function makeArtistCard(
    overrides: Partial<ArtistCard> = {}
): ArtistCard {
    return {
        id: 11,
        name: '周杰伦',
        cover: 'https://img.example/artist.jpg',
        albumCount: 20,
        mvCount: 5,
        alias: [],
        ...overrides
    };
}

export function makeToplistCard(
    overrides: Partial<ToplistCard> = {}
): ToplistCard {
    return {
        id: 300,
        name: '飙升榜',
        cover: 'https://img.example/toplist.jpg',
        updateFrequency: '每天更新',
        description: '热度飙升最快的歌',
        ...overrides
    };
}

export function makePlaylistInfo(
    overrides: Partial<PlaylistInfo> = {}
): PlaylistInfo {
    return {
        id: 100,
        name: '我的歌单',
        cover: 'https://img.example/playlist.jpg',
        description: '歌单简介',
        creator: { id: 7, nickname: '小明' },
        tags: ['流行'],
        trackCount: 1,
        playCount: 12_345,
        subscribedCount: 678,
        shareCount: 9,
        trackIds: [1],
        tracks: [makeTrack()],
        ...overrides
    };
}

export function makeArtistInfo(
    overrides: Partial<ArtistInfo> = {}
): ArtistInfo {
    return {
        id: 11,
        name: '周杰伦',
        cover: 'https://img.example/artist.jpg',
        briefDesc: '歌手简介',
        alias: [],
        trackCount: 100,
        hotTracks: [makeTrack()],
        ...overrides
    };
}

export function makeAlbumInfo(overrides: Partial<AlbumInfo> = {}): AlbumInfo {
    return {
        id: 200,
        name: '叶惠美',
        cover: 'https://img.example/album.jpg',
        artist: { id: 11, name: '周杰伦' },
        publishTime: 1_700_000_000_000,
        company: '杰威尔音乐',
        description: '专辑简介',
        tracks: [makeTrack()],
        ...overrides
    };
}

// ---------------------------------------------------------------------------
// 页面动作
// ---------------------------------------------------------------------------

export function createActions(
    overrides: Partial<PageActions> = {}
): PageActions {
    return {
        onOpenPlaylist: vi.fn(),
        onOpenArtist: vi.fn(),
        onOpenAlbum: vi.fn(),
        onOpenSearch: vi.fn(),
        onPlay: vi.fn(),
        onPlayAll: vi.fn(),
        onPlayNext: vi.fn(),
        onVrchatLink: vi.fn(),
        onOpenComments: vi.fn(),
        currentTrackId: null,
        playing: false,
        loggedIn: true,
        onLogin: vi.fn(),
        ...overrides
    };
}

// ---------------------------------------------------------------------------
// IntersectionObserver 桩（jsdom 里没有）
// ---------------------------------------------------------------------------

type ObserverRecord = {
    callback: IntersectionObserverCallback;
    targets: Element[];
};

const observers = new Set<ObserverRecord>();

/** 装上桩；之后用 `triggerIntersect()` 手动触发（要包在 `act()` 里）。 */
export function installIntersectionObserver() {
    class StubIntersectionObserver {
        private readonly record: ObserverRecord;

        constructor(callback: IntersectionObserverCallback) {
            this.record = { callback, targets: [] };
            observers.add(this.record);
        }

        observe(target: Element) {
            this.record.targets.push(target);
        }

        unobserve(target: Element) {
            this.record.targets = this.record.targets.filter(
                (item) => item !== target
            );
        }

        disconnect() {
            observers.delete(this.record);
        }

        takeRecords() {
            return [];
        }
    }
    vi.stubGlobal('IntersectionObserver', StubIntersectionObserver);
}

export function triggerIntersect(visible = true) {
    for (const record of observers) {
        record.callback(
            record.targets.map(
                (target) => ({ isIntersecting: visible, target }) as never
            ),
            {} as never
        );
    }
}

export function clearIntersectionObservers() {
    observers.clear();
}

/** 未登录时命令抛出的错误。 */
export function notLoggedInError() {
    return new Error('netease account is not logged in');
}
