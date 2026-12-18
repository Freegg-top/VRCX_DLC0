// 网易云客户端与程序侧之间的数据类型。
// 形状以 `netease-contract.md` 为准；所有命令返回的是原始 JSON，由 `neteaseClient.ts` 解析。

/** 一首歌。 */
export type NeteaseTrack = {
    id: number;
    name: string;
    /** 别名（含其它语言的译名） */
    alias: string[];
    artists: { id: number; name: string }[];
    album: { id: number; name: string };
    /** 封面地址，可能为空字符串 */
    cover: string;
    /** 时长（毫秒），未知为 0 */
    durationMs: number;
    /** 0 免费；1 VIP；4 付费专辑；8 非会员可听低音质；-1 未知 */
    fee: number;
    /** MV id，0 表示没有 */
    mvId: number;
    /** 热度 0–100 */
    pop: number;
};

export type PlaylistCard = {
    id: number;
    name: string;
    cover: string;
    trackCount: number;
    playCount: number;
    creatorName: string;
};

export type AlbumCard = {
    id: number;
    name: string;
    cover: string;
    artist: { id: number; name: string };
    /** 毫秒时间戳，0 表示未知 */
    publishTime: number;
    songCount: number;
};

export type ArtistCard = {
    id: number;
    name: string;
    cover: string;
    albumCount: number;
    mvCount: number;
    alias: string[];
};

export type ToplistCard = {
    id: number;
    name: string;
    cover: string;
    updateFrequency: string;
    description: string;
};

export type PlaylistInfo = {
    id: number;
    name: string;
    cover: string;
    description: string;
    creator: { id: number; nickname: string };
    tags: string[];
    trackCount: number;
    playCount: number;
    subscribedCount: number;
    shareCount: number;
    /** 全部歌曲 id，按歌单顺序 */
    trackIds: number[];
    /** 首批详情（最多 500 首，按 `trackIds` 顺序） */
    tracks: NeteaseTrack[];
};

export type ArtistInfo = {
    id: number;
    name: string;
    cover: string;
    briefDesc: string;
    alias: string[];
    trackCount: number;
    hotTracks: NeteaseTrack[];
};

export type AlbumInfo = {
    id: number;
    name: string;
    cover: string;
    artist: { id: number; name: string };
    publishTime: number;
    company: string;
    description: string;
    tracks: NeteaseTrack[];
};

export type Comment = {
    id: number;
    content: string;
    /** 毫秒时间戳 */
    time: number;
    likedCount: number;
    user: { id: number; nickname: string; avatar: string };
};

export type LyricWord = { startMs: number; durationMs: number; text: string };

export type LyricLine = {
    timeMs: number;
    text: string;
    translation: string;
    /** 逐字歌词；没有就是 null */
    words: LyricWord[] | null;
};

/** 取播放地址的结果。`reason` 说明拿不到的原因。 */
export type SongUrl = {
    id: number;
    /** 播放地址；拿不到时是空字符串 */
    url: string;
    br: number;
    level: string;
    type: string;
    size: number;
    code: number;
    reason: 'ok' | 'vip' | 'copyright' | 'trial' | 'unknown';
    freeTrial: { startMs: number; endMs: number } | null;
    message: string | null;
};

export type SearchKind = 'track' | 'playlist' | 'artist' | 'album';

export type SearchResult =
    | { kind: 'track'; items: NeteaseTrack[]; total: number; more: boolean }
    | { kind: 'playlist'; items: PlaylistCard[]; total: number; more: boolean }
    | { kind: 'artist'; items: ArtistCard[]; total: number; more: boolean }
    | { kind: 'album'; items: AlbumCard[]; total: number; more: boolean };

export type PersonalFm = { tracks: NeteaseTrack[]; remaining: number };

export type PlaylistCategory = { id: number; name: string };

export type CommentsPage = {
    total: number;
    hot: Comment[];
    comments: Comment[];
    more: boolean;
};

/** 音质。未登录时网易云只给标准音质。 */
export type SongLevel = 'standard' | 'higher' | 'exhigh' | 'lossless' | 'hires';

/** 系统媒体控制发来的动作。 */
export type MediaSessionAction =
    | 'play'
    | 'pause'
    | 'toggle'
    | 'next'
    | 'previous'
    | 'stop'
    | 'seekTo';

export const MEDIA_SESSION_ACTION_EVENT = 'media-session-action';

export const SONG_LEVELS: SongLevel[] = [
    'standard',
    'higher',
    'exhigh',
    'lossless',
    'hires'
];

/** 需要登录的命令在未登录时抛出的错误。 */
export class NeteaseNotLoggedInError extends Error {
    constructor(message = 'netease account is not logged in') {
        super(message);
        this.name = 'NeteaseNotLoggedInError';
    }
}
