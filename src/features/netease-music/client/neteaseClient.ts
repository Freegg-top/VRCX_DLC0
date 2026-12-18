// 网易云客户端的接口层：把程序侧命令返回的原始 JSON 解析成带类型的数据。
//
// 所有解析都是防御式的：字段缺失或类型不对时用默认值，不因为个别字段让整页失败。
// 需要登录的命令在未登录时抛 `NeteaseNotLoggedInError`，界面据此提示去登录。

import { commands } from '@/platform/tauri/bindings';
import { onTauriEvent } from '@/platform/tauri/events';

import {
    NeteaseNotLoggedInError,
    type AlbumCard,
    type AlbumInfo,
    type ArtistCard,
    type ArtistInfo,
    type Comment,
    type CommentsPage,
    type LyricLine,
    type MediaSessionAction,
    type NeteaseTrack,
    type PersonalFm,
    type PlaylistCard,
    type PlaylistCategory,
    type PlaylistInfo,
    type SearchKind,
    type SearchResult,
    type SongLevel,
    type SongUrl,
    type ToplistCard,
    MEDIA_SESSION_ACTION_EVENT
} from './types';

function object(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function array(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** 网易云图床有些地址是不加密的 http，在软件里加载不出来：统一换成 https。 */
function imageUrl(value: unknown): string {
    const url = text(value);
    return url.startsWith('http://')
        ? `https://${url.slice('http://'.length)}`
        : url;
}

function number(value: unknown, fallback = 0): number {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : Number.NaN;
    return Number.isFinite(parsed) ? parsed : fallback;
}

function idOf(value: unknown): { id: number; name: string } {
    const record = object(value);
    return { id: number(record?.id), name: text(record?.name) };
}

function textList(value: unknown): string[] {
    return array(value)
        .map(text)
        .filter((item) => item !== '');
}

/** 一行歌词；`words` 有且每项都合法时才保留逐字信息。 */
function lyricLine(value: unknown): LyricLine | null {
    const record = object(value);
    if (!record) {
        return null;
    }
    const rawWords = record.words;
    let words: LyricLine['words'] = null;
    if (Array.isArray(rawWords)) {
        const parsed = rawWords
            .map((item) => {
                const word = object(item);
                return word
                    ? {
                          startMs: number(word.startMs),
                          durationMs: number(word.durationMs),
                          text: typeof word.text === 'string' ? word.text : ''
                      }
                    : null;
            })
            .filter((item): item is NonNullable<typeof item> => item !== null);
        if (parsed.length > 0) {
            words = parsed;
        }
    }
    return {
        timeMs: number(record.timeMs),
        text: typeof record.text === 'string' ? record.text : '',
        translation:
            typeof record.translation === 'string' ? record.translation : '',
        words
    };
}

/** 把原始条目解析成一首歌；没有有效 id 的丢弃。 */
export function toTrack(value: unknown): NeteaseTrack | null {
    const record = object(value);
    if (!record) {
        return null;
    }
    const id = number(record.id);
    if (id <= 0) {
        return null;
    }
    return {
        id,
        name: text(record.name),
        alias: textList(record.alias),
        artists: array(record.artists)
            .map(idOf)
            .filter((artist) => artist.id > 0 || artist.name !== ''),
        album: idOf(record.album),
        cover: imageUrl(record.cover),
        durationMs: Math.max(0, number(record.durationMs)),
        fee: number(record.fee, -1),
        mvId: Math.max(0, number(record.mvId)),
        pop: Math.max(0, number(record.pop))
    };
}

export function toTracks(value: unknown): NeteaseTrack[] {
    return array(value)
        .map(toTrack)
        .filter((track): track is NeteaseTrack => track !== null);
}

function toPlaylistCard(value: unknown): PlaylistCard | null {
    const record = object(value);
    if (!record || number(record.id) <= 0) {
        return null;
    }
    return {
        id: number(record.id),
        name: text(record.name),
        cover: imageUrl(record.cover),
        trackCount: number(record.trackCount),
        playCount: number(record.playCount),
        creatorName: text(record.creatorName)
    };
}

function toAlbumCard(value: unknown): AlbumCard | null {
    const record = object(value);
    if (!record || number(record.id) <= 0) {
        return null;
    }
    return {
        id: number(record.id),
        name: text(record.name),
        cover: imageUrl(record.cover),
        artist: idOf(record.artist),
        publishTime: number(record.publishTime),
        songCount: number(record.songCount)
    };
}

function toArtistCard(value: unknown): ArtistCard | null {
    const record = object(value);
    if (!record || number(record.id) <= 0) {
        return null;
    }
    return {
        id: number(record.id),
        name: text(record.name),
        cover: imageUrl(record.cover),
        albumCount: number(record.albumCount),
        mvCount: number(record.mvCount),
        alias: textList(record.alias)
    };
}

function toToplistCard(value: unknown): ToplistCard | null {
    const record = object(value);
    if (!record || number(record.id) <= 0) {
        return null;
    }
    return {
        id: number(record.id),
        name: text(record.name),
        cover: imageUrl(record.cover),
        updateFrequency: text(record.updateFrequency),
        description: text(record.description)
    };
}

function toComment(value: unknown): Comment | null {
    const record = object(value);
    if (!record || number(record.id) <= 0) {
        return null;
    }
    const user = object(record.user);
    return {
        id: number(record.id),
        content: typeof record.content === 'string' ? record.content : '',
        time: number(record.time),
        likedCount: number(record.likedCount),
        user: {
            id: number(user?.id),
            nickname: text(user?.nickname),
            avatar: imageUrl(user?.avatar)
        }
    };
}

function pagedTotal(raw: Record<string, unknown>, items: unknown[]): number {
    const total = number(raw.total, Number.NaN);
    return Number.isFinite(total) ? total : items.length;
}

/** 命令抛出的错误是不是「未登录」。 */
export function isNotLoggedInError(error: unknown): boolean {
    if (error instanceof NeteaseNotLoggedInError) {
        return true;
    }
    const message =
        typeof error === 'string'
            ? error
            : error instanceof Error
              ? error.message
              : '';
    return /not logged in/i.test(message);
}

async function call<T>(
    run: () => Promise<unknown>,
    parse: (value: unknown) => T
): Promise<T> {
    try {
        return parse(await run());
    } catch (error) {
        if (isNotLoggedInError(error)) {
            throw new NeteaseNotLoggedInError();
        }
        throw error;
    }
}

// ---------------------------------------------------------------------------
// 歌曲
// ---------------------------------------------------------------------------

/** 歌曲详情（按传入顺序；单次最多 500 个 id）。 */
export function fetchTracks(ids: readonly number[]): Promise<NeteaseTrack[]> {
    return call(
        () => commands.neteaseTrackDetail([...ids]),
        (value) => toTracks(object(value)?.tracks)
    );
}

/** 取播放地址。拿不到时 `url` 为空字符串，`reason` 说明原因。 */
export function fetchSongUrl(
    id: number,
    level: SongLevel | null
): Promise<SongUrl> {
    return call(
        () => commands.neteaseSongUrl(id, level),
        (value) => {
            const record = object(value) ?? {};
            const reason = [
                'ok',
                'vip',
                'copyright',
                'trial',
                'unknown'
            ].includes(String(record.reason))
                ? (record.reason as SongUrl['reason'])
                : 'unknown';
            const trial = object(record.freeTrial);
            return {
                id: number(record.id, id),
                url: text(record.url),
                br: number(record.br),
                level: text(record.level),
                type: text(record.type),
                size: number(record.size),
                code: number(record.code),
                reason:
                    reason === 'ok' && !text(record.url) ? 'unknown' : reason,
                freeTrial: trial
                    ? {
                          startMs: number(trial.startMs),
                          endMs: number(trial.endMs)
                      }
                    : null,
                message:
                    typeof record.message === 'string' ? record.message : null
            };
        }
    );
}

/** 歌词（按时间升序）。 */
export function fetchLyricLines(id: number): Promise<LyricLine[]> {
    return call(
        () => commands.neteaseLyricLines(id),
        (value) =>
            array(object(value)?.lines)
                .map(lyricLine)
                .filter((line): line is LyricLine => line !== null)
                .sort((a, b) => a.timeMs - b.timeMs)
    );
}

/** 评论。第一页带热门评论。 */
export function fetchComments(
    id: number,
    page: number,
    limit: number | null = null
): Promise<CommentsPage> {
    return call(
        () => commands.neteaseSongComments(id, page, limit),
        (value) => {
            const record = object(value) ?? {};
            const comments = array(record.comments)
                .map(toComment)
                .filter((item): item is Comment => item !== null);
            return {
                total: number(record.total),
                hot: array(record.hot)
                    .map(toComment)
                    .filter((item): item is Comment => item !== null),
                comments,
                more: record.more === true
            };
        }
    );
}

// ---------------------------------------------------------------------------
// 发现
// ---------------------------------------------------------------------------

export function fetchRecommendPlaylists(
    limit: number | null = null
): Promise<PlaylistCard[]> {
    return call(
        () => commands.neteaseRecommendPlaylists(limit),
        (value) =>
            array(object(value)?.playlists)
                .map(toPlaylistCard)
                .filter((item): item is PlaylistCard => item !== null)
    );
}

export function fetchNewAlbums(
    area: string | null,
    offset: number,
    limit: number
): Promise<{ albums: AlbumCard[]; total: number; more: boolean }> {
    return call(
        () => commands.neteaseNewAlbums(area, offset, limit),
        (value) => {
            const record = object(value) ?? {};
            const albums = array(record.albums)
                .map(toAlbumCard)
                .filter((item): item is AlbumCard => item !== null);
            return {
                albums,
                total: pagedTotal(record, albums),
                more: record.more === true
            };
        }
    );
}

export function fetchNewSongs(
    area: string | null,
    limit: number | null = null
): Promise<NeteaseTrack[]> {
    return call(
        () => commands.neteaseNewSongs(area, limit),
        (value) => toTracks(object(value)?.tracks)
    );
}

export function fetchToplists(): Promise<ToplistCard[]> {
    return call(
        () => commands.neteaseToplists(),
        (value) =>
            array(object(value)?.lists)
                .map(toToplistCard)
                .filter((item): item is ToplistCard => item !== null)
    );
}

export function fetchPlaylistCategories(): Promise<{
    categories: PlaylistCategory[];
    hot: string[];
}> {
    return call(
        () => commands.neteasePlaylistCategories(),
        (value) => {
            const record = object(value) ?? {};
            return {
                categories: array(record.categories)
                    .map((item) => object(item))
                    .filter(
                        (item): item is Record<string, unknown> => item !== null
                    )
                    .map((item) => ({
                        id: number(item.id),
                        name: text(item.name)
                    }))
                    .filter((item) => item.name !== ''),
                hot: textList(record.hot)
            };
        }
    );
}

export function fetchTopPlaylists(
    category: string,
    order: 'hot' | 'new',
    offset: number,
    limit: number
): Promise<{ playlists: PlaylistCard[]; total: number; more: boolean }> {
    return call(
        () => commands.neteaseTopPlaylists(category, order, offset, limit),
        (value) => {
            const record = object(value) ?? {};
            const playlists = array(record.playlists)
                .map(toPlaylistCard)
                .filter((item): item is PlaylistCard => item !== null);
            return {
                playlists,
                total: pagedTotal(record, playlists),
                more: record.more === true
            };
        }
    );
}

export function fetchPlaylistInfo(id: number): Promise<PlaylistInfo> {
    return call(
        () => commands.neteasePlaylistInfo(id),
        (value) => {
            const record = object(value) ?? {};
            const creator = object(record.creator);
            return {
                id: number(record.id, id),
                name: text(record.name),
                cover: imageUrl(record.cover),
                description: text(record.description),
                creator: {
                    id: number(creator?.id),
                    nickname: text(creator?.nickname)
                },
                tags: textList(record.tags),
                trackCount: number(record.trackCount),
                playCount: number(record.playCount),
                subscribedCount: number(record.subscribedCount),
                shareCount: number(record.shareCount),
                trackIds: array(record.trackIds)
                    .map((item) => number(item))
                    .filter((item) => item > 0),
                tracks: toTracks(record.tracks)
            };
        }
    );
}

// ---------------------------------------------------------------------------
// 搜索
// ---------------------------------------------------------------------------

export function searchBy(
    kind: SearchKind,
    keyword: string,
    limit: number | null = null,
    offset: number | null = null
): Promise<SearchResult> {
    return call(
        () => commands.neteaseSearchBy(kind, keyword, limit, offset),
        (value) => {
            const record = object(value) ?? {};
            const rawItems = array(record.items);
            const total = pagedTotal(record, rawItems);
            const more = record.more === true;
            switch (kind) {
                case 'track':
                    return { kind, items: toTracks(rawItems), total, more };
                case 'playlist':
                    return {
                        kind,
                        items: rawItems
                            .map(toPlaylistCard)
                            .filter(
                                (item): item is PlaylistCard => item !== null
                            ),
                        total,
                        more
                    };
                case 'artist':
                    return {
                        kind,
                        items: rawItems
                            .map(toArtistCard)
                            .filter(
                                (item): item is ArtistCard => item !== null
                            ),
                        total,
                        more
                    };
                case 'album':
                    return {
                        kind,
                        items: rawItems
                            .map(toAlbumCard)
                            .filter((item): item is AlbumCard => item !== null),
                        total,
                        more
                    };
            }
        }
    );
}

export function fetchSearchSuggest(keyword: string): Promise<string[]> {
    return call(
        () => commands.neteaseSearchSuggest(keyword),
        (value) => textList(object(value)?.suggestions)
    );
}

// ---------------------------------------------------------------------------
// 歌手、专辑
// ---------------------------------------------------------------------------

export function fetchArtist(id: number): Promise<ArtistInfo> {
    return call(
        () => commands.neteaseArtist(id),
        (value) => {
            const record = object(value) ?? {};
            return {
                id: number(record.id, id),
                name: text(record.name),
                cover: imageUrl(record.cover),
                briefDesc: text(record.briefDesc),
                alias: textList(record.alias),
                trackCount: number(record.trackCount),
                hotTracks: toTracks(record.hotTracks)
            };
        }
    );
}

export function fetchArtistAlbums(
    id: number,
    offset: number,
    limit: number
): Promise<{ albums: AlbumCard[]; more: boolean }> {
    return call(
        () => commands.neteaseArtistAlbums(id, offset, limit),
        (value) => {
            const record = object(value) ?? {};
            return {
                albums: array(record.albums)
                    .map(toAlbumCard)
                    .filter((item): item is AlbumCard => item !== null),
                more: record.more === true
            };
        }
    );
}

export function fetchAlbum(id: number): Promise<AlbumInfo> {
    return call(
        () => commands.neteaseAlbum(id),
        (value) => {
            const record = object(value) ?? {};
            return {
                id: number(record.id, id),
                name: text(record.name),
                cover: imageUrl(record.cover),
                artist: idOf(record.artist),
                publishTime: number(record.publishTime),
                company: text(record.company),
                description: text(record.description),
                tracks: toTracks(record.tracks)
            };
        }
    );
}

// ---------------------------------------------------------------------------
// 需要登录
// ---------------------------------------------------------------------------

/** 私人 FM：每次返回约 3 首。 */
export function fetchPersonalFm(): Promise<PersonalFm> {
    return call(
        () => commands.neteasePersonalFm(),
        (value) => {
            const record = object(value) ?? {};
            return {
                tracks: toTracks(record.tracks),
                remaining: number(record.remaining)
            };
        }
    );
}

// ---------------------------------------------------------------------------
// 系统媒体控制（媒体键、系统播放浮窗、蓝牙耳机按键）
// ---------------------------------------------------------------------------

export function updateMediaSession(input: {
    title: string;
    artist: string | null;
    album: string | null;
    coverUrl: string | null;
    durationMs: number | null;
    positionMs: number | null;
    playing: boolean;
}): Promise<void> {
    return commands
        .appMediaSessionUpdate(
            input.title,
            input.artist,
            input.album,
            input.coverUrl,
            input.durationMs,
            input.positionMs,
            input.playing
        )
        .then(() => undefined);
}

export function updateMediaPlayback(
    playing: boolean,
    positionMs: number
): Promise<void> {
    return commands
        .appMediaSessionPlayback(playing, positionMs)
        .then(() => undefined);
}

export function clearMediaSession(): Promise<void> {
    return commands.appMediaSessionClear().then(() => undefined);
}

/** 订阅系统媒体控制的动作；返回取消订阅函数。 */
export function onMediaSessionAction(
    handler: (action: MediaSessionAction, positionMs: number | null) => void
): () => void {
    let off: (() => void) | null = null;
    void onTauriEvent(MEDIA_SESSION_ACTION_EVENT, (payload: unknown) => {
        const record = object(payload);
        const action = record?.action;
        if (
            action === 'play' ||
            action === 'pause' ||
            action === 'toggle' ||
            action === 'next' ||
            action === 'previous' ||
            action === 'stop' ||
            action === 'seekTo'
        ) {
            const position = record?.positionMs;
            handler(
                action,
                typeof position === 'number' && Number.isFinite(position)
                    ? position
                    : null
            );
        }
    })
        .then((unlisten) => {
            off = unlisten;
        })
        .catch(() => {
            // 不在程序壳里（单测 / 浏览器预览）时没有事件通道，忽略即可。
        });
    return () => {
        off?.();
    };
}

/** 把封面地址换成小尺寸的（网易云图床支持 `?param=宽y高`）。 */
export function coverUrl(cover: string, size: number): string {
    if (cover === '') {
        return '';
    }
    return `${imageUrl(cover)}?param=${size}y${size}`;
}
