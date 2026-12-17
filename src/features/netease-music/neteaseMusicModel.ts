// 网易云页面的纯逻辑：类型、时长与歌词解析、播放地址与错误码映射、生成请求体。
// 这里不碰任何运行时环境（网络、剪贴板、i18n），页面与 hook 只负责展示和取数。

import {
    formatTrackDuration,
    resolveQuality,
    type MusicOrder,
    type MusicOutputMode,
    type MusicQuality
} from '@/features/freegg-parse/music-parse/MusicParseModel';
import { sanitizeFileName } from '@/features/media-tools/mediaJobModel';

//------------------------------------------------------------------------------
// 程序侧返回的数据形状

export type NeteaseSession = {
    loggedIn: boolean;
    /** 未登录时程序侧给 0，统一按「没有」处理。 */
    uid: number | null;
    nickname: string;
    avatarUrl: string;
    vipType: number;
};

export type NeteaseSong = {
    id: number;
    name: string;
    artists: string[];
    album: string;
    picUrl: string;
    durationMs: number;
};

export type NeteasePlaylist = {
    id: number;
    name: string;
    coverImgUrl: string;
    trackCount: number;
    creatorNickname: string;
    subscribed: boolean;
};

export type NeteasePlaylistDetail = {
    id: number;
    name: string;
    coverImgUrl: string;
    trackCount: number;
    tracks: NeteaseSong[];
};

export type NeteaseSongUrl = {
    id: number;
    url: string;
    br: number;
    level: string;
    code: number;
};

export type NeteaseSearchResult = {
    songs: NeteaseSong[];
    songCount: number;
};

export type NeteaseMyPlaylists = {
    created: NeteasePlaylist[];
    collected: NeteasePlaylist[];
};

export type NeteaseDailyRecommend = {
    date: string;
    songs: NeteaseSong[];
};

export type NeteaseLyric = {
    original: string;
    translation: string;
};

/** 程序侧已经把网易云的状态码翻译成了状态名。 */
export type NeteaseQrStatus =
    | 'waiting'
    | 'scanned'
    | 'confirmed'
    | 'expired'
    | 'unknown';

export type NeteaseQrPoll = {
    status: NeteaseQrStatus;
    code: number;
    session: NeteaseSession | null;
};

/** 扫码轮询间隔，与网易云网页端一致。 */
export const NETEASE_QR_POLL_INTERVAL_MS = 2500;

/** 搜索分页大小，与程序侧默认值一致。 */
export const NETEASE_SEARCH_PAGE_SIZE = 30;

/** 试听用极高音质：够用，也避免无损地址在浏览器里放不出来。 */
export const NETEASE_PREVIEW_LEVEL = 'exhigh';

//------------------------------------------------------------------------------
// 展示用的小工具

/** 毫秒 → `m:ss` / `h:mm:ss`；复用歌单解析页的秒格式化，保持两处一致。 */
export function formatSongDuration(durationMs: number): string {
    const ms = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
    return formatTrackDuration(Math.floor(ms / 1000));
}

export function formatArtists(artists: readonly string[]): string {
    return artists
        .map((artist) => artist.trim())
        .filter(Boolean)
        .join(' / ');
}

export function hasMoreSearchResults(loaded: number, total: number): boolean {
    return loaded < total;
}

/** 程序侧偶尔给 0 / 缺字段，统一补成界面能直接用的形状。 */
export function normalizeSession(raw: unknown): NeteaseSession {
    const record =
        raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const uid = Number(record.uid);
    const vipType = Number(record.vipType);
    return {
        loggedIn: record.loggedIn === true,
        uid: Number.isFinite(uid) && uid > 0 ? uid : null,
        nickname: typeof record.nickname === 'string' ? record.nickname : '',
        avatarUrl: typeof record.avatarUrl === 'string' ? record.avatarUrl : '',
        vipType: Number.isFinite(vipType) ? vipType : 0
    };
}

//------------------------------------------------------------------------------
// 二维码状态

export function normalizeQrStatus(status: unknown): NeteaseQrStatus {
    switch (status) {
        case 'waiting':
        case 'scanned':
        case 'confirmed':
        case 'expired':
            return status;
        default:
            return 'unknown';
    }
}

/** 界面上的二维码状态：`loading` / `failed` 只存在于本地，不来自程序侧。 */
export type NeteaseQrUiStatus = 'loading' | 'failed' | NeteaseQrStatus;

/** 状态文案：等待 / 已扫 / 过期 / 失败复用歌单解析页的 key。 */
export const NETEASE_QR_STATUS_LABEL_KEYS: Record<NeteaseQrStatus, string> = {
    waiting: 'view.freegg_music.qr_waiting',
    scanned: 'view.freegg_music.qr_scanned',
    confirmed: 'view.freegg_music.qr_scanned',
    expired: 'view.freegg_music.qr_expired',
    unknown: 'view.netease_music.qr_unknown'
};

export const NETEASE_QR_UI_LABEL_KEYS: Record<NeteaseQrUiStatus, string> = {
    loading: 'view.freegg_music.qr_loading',
    failed: 'view.freegg_music.qr_failed',
    waiting: NETEASE_QR_STATUS_LABEL_KEYS.waiting,
    scanned: NETEASE_QR_STATUS_LABEL_KEYS.scanned,
    confirmed: NETEASE_QR_STATUS_LABEL_KEYS.confirmed,
    expired: NETEASE_QR_STATUS_LABEL_KEYS.expired,
    unknown: NETEASE_QR_STATUS_LABEL_KEYS.unknown
};

/** 过期 / 取码失败后二维码作废，只能让用户手动换一张。 */
export function isQrDeadEnd(status: NeteaseQrUiStatus): boolean {
    return status === 'expired' || status === 'failed';
}

//------------------------------------------------------------------------------
// 播放地址

export type NeteasePreviewState =
    | 'playable'
    | 'no_copyright'
    | 'vip_only'
    | 'unavailable';

/** 网易云播放地址的状态码：200 可播 / 404 无版权 / 104853 仅 VIP。 */
export const NETEASE_SONG_URL_CODES = {
    ok: 200,
    noCopyright: 404,
    vipOnly: 104853
} as const;

export function mapSongUrlState(
    item: Pick<NeteaseSongUrl, 'url' | 'code'> | null | undefined
): NeteasePreviewState {
    if (!item) {
        return 'unavailable';
    }
    if (item.code === NETEASE_SONG_URL_CODES.noCopyright) {
        return 'no_copyright';
    }
    if (item.code === NETEASE_SONG_URL_CODES.vipOnly) {
        return 'vip_only';
    }
    return item.code === NETEASE_SONG_URL_CODES.ok && Boolean(item.url)
        ? 'playable'
        : 'unavailable';
}

//------------------------------------------------------------------------------
// 整张歌单下载

/** 一次向网易云要地址的歌曲数；整张歌单分批取，免得单个请求太大。 */
export const NETEASE_SONG_URL_BATCH = 100;

/** 整单下载用的音质：标准音质体积不大，下起来也快。 */
export const NETEASE_DOWNLOAD_LEVEL = 'standard';

/** 认得出来的音频扩展名；地址里没有其中之一时按 mp3 存。 */
const AUDIO_EXTENSIONS: readonly string[] = [
    'mp3',
    'flac',
    'm4a',
    'wav',
    'ogg',
    'aac'
];

export const DEFAULT_AUDIO_EXTENSION = '.mp3';

/** 按固定大小把 id 切成一批一批；空列表得到空数组。 */
export function chunkSongIds(
    ids: readonly number[],
    size: number = NETEASE_SONG_URL_BATCH
): number[][] {
    const step =
        Number.isFinite(size) && size > 0
            ? Math.floor(size)
            : NETEASE_SONG_URL_BATCH;
    const chunks: number[][] = [];
    for (let index = 0; index < ids.length; index += step) {
        chunks.push(ids.slice(index, index + step));
    }
    return chunks;
}

/** 地址的路径部分（丢掉查询串与锚点）；不是绝对地址时按 `?` / `#` 之前的内容算。 */
function urlPath(url: string): string {
    try {
        return new URL(url).pathname;
    } catch {
        return url.split(/[?#]/)[0] ?? '';
    }
}

/** 播放地址 → 文件扩展名：只认路径最后一段里的音频扩展名，认不出给 `.mp3`。 */
export function audioExtensionFromUrl(url: string): string {
    const path = urlPath(url.trim());
    const segment = path.slice(path.lastIndexOf('/') + 1);
    const dot = segment.lastIndexOf('.');
    if (dot <= 0) {
        return DEFAULT_AUDIO_EXTENSION;
    }
    const extension = segment.slice(dot + 1).toLowerCase();
    return AUDIO_EXTENSIONS.includes(extension)
        ? `.${extension}`
        : DEFAULT_AUDIO_EXTENSION;
}

/** 下载文件名：`<两位序号>. <歌名> - <歌手 / 歌手>`，后面接地址里的扩展名。 */
export function buildDownloadFileName(
    index: number,
    song: Pick<NeteaseSong, 'name' | 'artists'>,
    url: string
): string {
    const order = String(index + 1).padStart(2, '0');
    const name = song.name.trim();
    // 歌手之间的「/」不能出现在文件名里：换成全角斜线，多位歌手仍然分得清。
    const artists = formatArtists(song.artists).replace(/\s*\/\s*/g, '／');
    // 没有歌手时不留一个孤零零的「-」。
    const joined = artists
        ? `${order}. ${name} - ${artists}`
        : `${order}. ${name}`;
    const base = sanitizeFileName(joined).trim();
    return `${base}${audioExtensionFromUrl(url)}`;
}

//------------------------------------------------------------------------------
// 错误

export type NeteaseErrorKind =
    | 'not_logged_in'
    | 'no_copyright'
    | 'vip_only'
    | 'error'
    | 'unknown';

const ERROR_KINDS: readonly NeteaseErrorKind[] = [
    'not_logged_in',
    'no_copyright',
    'vip_only',
    'error'
];

function errorText(error: unknown): string {
    if (error instanceof Error) {
        return error.message ?? '';
    }
    return typeof error === 'string' ? error : '';
}

/**
 * 程序侧的错误前缀是 `netease:<kind>:`，但命令桥会先套一层
 * `Tauri command failed: <命令名>`，所以按「包含」匹配而不是开头。
 */
export function neteaseErrorKind(error: unknown): NeteaseErrorKind {
    const text = errorText(error);
    return (
        ERROR_KINDS.find((kind) => text.includes(`netease:${kind}`)) ??
        'unknown'
    );
}

/** 网易云登录态失效：清掉本地会话，回登录卡片。 */
export function isSessionExpiredError(error: unknown): boolean {
    return neteaseErrorKind(error) === 'not_logged_in';
}

/**
 * 取前缀之后的服务端文案。程序侧自己拼的报错是英文内部信息（含 HTTP 状态、
 * JSON 解析失败等），直接给用户看没有意义，只有网易云返回的中文提示才原样显示。
 */
export function neteaseErrorMessage(error: unknown): string {
    const text = errorText(error);
    const kind = neteaseErrorKind(error);
    if (kind === 'unknown') {
        return /\p{Script=Han}/u.test(text) ? text.trim() : '';
    }
    const marker = `netease:${kind}`;
    const index = text.lastIndexOf(marker);
    const message = text.slice(index + marker.length).replace(/^[:\s]+/, '');
    return /\p{Script=Han}/u.test(message) ? message.trim() : '';
}

//------------------------------------------------------------------------------
// 歌词

export type LyricLine = {
    timeMs: number;
    text: string;
};

export type MergedLyricLine = {
    timeMs: number;
    original: string;
    translation: string | null;
};

/** `[mm:ss]` / `[mm:ss.xx]` / `[mm:ss.xxx]`；`[ti:…]` 这类元信息标签不会命中。 */
const LRC_TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

/** 一行里可以带多个时间标签（重复段），每个标签都要展开成一行。 */
export function parseLrc(text: string): LyricLine[] {
    const lines: LyricLine[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const tags = [...rawLine.matchAll(LRC_TIME_TAG)];
        if (tags.length === 0) {
            continue;
        }
        const content = rawLine.replace(LRC_TIME_TAG, '').trim();
        if (!content) {
            continue;
        }
        for (const tag of tags) {
            const minutes = Number(tag[1]);
            const seconds = Number(tag[2]);
            const fraction = tag[3] ?? '';
            const fractionMs =
                fraction.length === 0
                    ? 0
                    : Number(fraction) * 10 ** (3 - fraction.length);
            lines.push({
                timeMs: minutes * 60_000 + seconds * 1000 + fractionMs,
                text: content
            });
        }
    }
    return lines.sort((left, right) => left.timeMs - right.timeMs);
}

/** 按时间戳把翻译贴到原词上；只有翻译的行也保留，免得译文比原词多时丢句。 */
export function mergeLyricLines(
    original: readonly LyricLine[],
    translation: readonly LyricLine[]
): MergedLyricLine[] {
    const byTime = new Map<number, MergedLyricLine>();
    for (const line of original) {
        byTime.set(line.timeMs, {
            timeMs: line.timeMs,
            original: line.text,
            translation: null
        });
    }
    for (const line of translation) {
        const existing = byTime.get(line.timeMs);
        if (existing) {
            existing.translation = line.text;
            continue;
        }
        byTime.set(line.timeMs, {
            timeMs: line.timeMs,
            original: '',
            translation: line.text
        });
    }
    return [...byTime.values()].sort(
        (left, right) => left.timeMs - right.timeMs
    );
}

export function parseLyricLines(lyric: NeteaseLyric): MergedLyricLine[] {
    return mergeLyricLines(
        parseLrc(lyric.original),
        parseLrc(lyric.translation)
    );
}

//------------------------------------------------------------------------------
// 生成播放链接

export type NeteaseGenerateKind = 'song' | 'playlist';

export type NeteaseGenerateTarget = {
    kind: NeteaseGenerateKind;
    id: number;
    name: string;
};

export type NeteaseGenerateBody = {
    pid: string;
    platform: 'netease';
    kind: NeteaseGenerateKind;
    mode: MusicOutputMode;
    quality: MusicQuality;
    order?: MusicOrder;
};

export type NeteaseGenerateInput = {
    target: NeteaseGenerateTarget;
    mode: MusicOutputMode;
    quality: MusicQuality;
    order: MusicOrder;
};

/** 单曲没有播放顺序；视频模式由 `resolveQuality` 固定成标准音质。 */
export function buildNeteaseGenerateBody(
    input: NeteaseGenerateInput
): NeteaseGenerateBody {
    const body: NeteaseGenerateBody = {
        // 网站按字符串处理 id（歌单/单曲解析页同样传字符串）。
        pid: String(input.target.id),
        platform: 'netease',
        kind: input.target.kind,
        mode: input.mode,
        quality: resolveQuality(input.mode, input.quality)
    };
    if (input.target.kind === 'playlist') {
        body.order = input.order;
    }
    return body;
}

export type NeteaseGenerateResult = {
    /** 相对地址，需要补上网站域名。 */
    url: string;
    ttl_days: number;
    expires_at: number;
    track_total: number;
    warning?: string;
};
