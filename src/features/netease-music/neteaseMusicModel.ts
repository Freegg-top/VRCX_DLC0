// 网易云页面的纯逻辑：类型、时长与歌词解析、播放地址与错误码映射、生成请求体。
// 这里不碰任何运行时环境（网络、剪贴板、i18n），页面与 hook 只负责展示和取数。

import {
    readApiError,
    resolveQuality,
    type MusicOrder,
    type MusicOutputMode,
    type MusicQuality
} from '@/features/freegg-parse/music-parse/MusicParseModel';

import type { NeteaseTrack } from './client/types';
import { joinArtistNames } from './neteaseTheme';
import type { NeteaseQueueItem } from './player/playerTypes';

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
type NeteaseQrStatus =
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
const NETEASE_QR_STATUS_LABEL_KEYS: Record<NeteaseQrStatus, string> = {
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
// 错误

type NeteaseErrorKind =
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
function neteaseErrorKind(error: unknown): NeteaseErrorKind {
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
// 生成播放链接

type NeteaseGenerateKind = 'song' | 'playlist';

/** 单曲 / 平台歌单：网站按 id 直接取，不需要先建歌单。 */
export type NeteaseSingleTarget = {
    kind: NeteaseGenerateKind;
    id: number;
    name: string;
};

/**
 * 当前播放列表：自选歌曲网站不认，得先把队列建成一张自选歌单，再按歌单生成。
 *
 * `tracks` 是打开对话框那一刻的队列快照（数组与记录都是新对象），之后队列怎么变
 * 都不影响这一次生成；`current` 是同一时刻正在播放的歌（「仅当前播放的歌曲」用）。
 */
export type NeteaseQueueTarget = {
    kind: 'queue';
    tracks: NeteaseQueueItem[];
    current: NeteaseTrack | null;
};

export type NeteaseGenerateTarget = NeteaseSingleTarget | NeteaseQueueTarget;

type NeteaseGenerateBody = {
    pid: string;
    platform: 'netease';
    kind: NeteaseGenerateKind;
    mode: MusicOutputMode;
    quality: MusicQuality;
    order?: MusicOrder;
};

type NeteaseGenerateInput = {
    target: NeteaseSingleTarget;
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

//------------------------------------------------------------------------------
// 整张队列：自选歌单（`/api/music/lists`）+ 按歌单生成

/** 网站自选歌单里的一首曲目。 */
export type NeteaseListTrack = {
    /** 歌曲 id，字符串。 */
    id: string;
    name: string;
    /** 多位歌手用「 / 」连接，与界面上显示的一致。 */
    artist: string;
    cover: string;
    /** 时长（秒）。 */
    duration: number;
    platform: 'netease';
};

/** 每张自选歌单最多 300 首（与网站一致）。 */
export const NETEASE_LIST_MAX_TRACKS = 300;

/** 网站只认正整数 id；其它的一律丢掉，免得本地的首数和网站实际收录的对不上。 */
function listTrackId(id: unknown): string {
    const text = String(id ?? '').trim();
    return /^[1-9]\d*$/.test(text) ? text : '';
}

/** 歌名：没有名字时退到别名（与界面上的 `trackTitle` 一致）。 */
function listTrackName(track: NeteaseTrack): string {
    const name = typeof track.name === 'string' ? track.name.trim() : '';
    if (name !== '') {
        return name;
    }
    const alias = Array.isArray(track.alias) ? track.alias : [];
    return typeof alias[0] === 'string' ? alias[0].trim() : '';
}

/** 时长：毫秒 → 秒（网站按秒存）。 */
function listTrackSeconds(durationMs: unknown): number {
    const ms = Number(durationMs);
    if (!Number.isFinite(ms) || ms <= 0) {
        return 0;
    }
    return Math.round(ms / 1000);
}

/**
 * 队列 → 网站自选歌单的曲目。
 *
 * 同一首歌在队列里出现多次时只保留第一处（网站也只留一份）；顺序按队列顺序。
 * 返回的都是新对象，不改调用方手里的记录。
 */
export function toNeteaseListTracks(
    tracks: readonly NeteaseQueueItem[]
): NeteaseListTrack[] {
    const seen = new Set<string>();
    const list: NeteaseListTrack[] = [];
    for (const track of tracks) {
        const id = listTrackId(track.id);
        if (id === '' || seen.has(id)) {
            continue;
        }
        seen.add(id);
        const artists = Array.isArray(track.artists) ? track.artists : [];
        list.push({
            id,
            name: listTrackName(track),
            artist: joinArtistNames(artists.map((artist) => artist.name)),
            cover: typeof track.cover === 'string' ? track.cover : '',
            duration: listTrackSeconds(track.durationMs),
            platform: 'netease'
        });
    }
    return list;
}

/** 新建的自选歌单叫什么：`VRCX_DLC0 · 当前播放 · 2026-12-18 09:30`（用户本地时间）。 */
export function neteaseQueueListName(now: Date = new Date()): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    return `VRCX_DLC0 · 当前播放 · ${date} ${time}`;
}

export type NeteaseListCreateBody = {
    op: 'create';
    name: string;
};

export type NeteaseListAddBody = {
    op: 'add';
    id: number;
    tracks: NeteaseListTrack[];
};

export type NeteaseListDeleteBody = {
    op: 'delete';
    id: number;
};

export type NeteaseQueueGenerateBody = {
    list_id: number;
    mode: MusicOutputMode;
    quality: MusicQuality;
    order: MusicOrder;
};

type NeteaseQueueGenerateInput = {
    listId: number;
    mode: MusicOutputMode;
    quality: MusicQuality;
    order: MusicOrder;
};

/** 第一步：新建一张空的自选歌单。 */
export function buildNeteaseListCreateBody(
    name: string
): NeteaseListCreateBody {
    return { op: 'create', name };
}

/** 第二步：把曲目灌进刚建的歌单。 */
export function buildNeteaseListAddBody(
    listId: number,
    tracks: readonly NeteaseListTrack[]
): NeteaseListAddBody {
    return { op: 'add', id: listId, tracks: [...tracks] };
}

/** 第三步：按歌单生成播放链接（模式 / 音质 / 顺序照样由请求体决定）。 */
export function buildNeteaseQueueGenerateBody(
    input: NeteaseQueueGenerateInput
): NeteaseQueueGenerateBody {
    return {
        list_id: input.listId,
        mode: input.mode,
        // 视频模式固定标准音质，与单曲 / 歌单生成保持一致
        quality: resolveQuality(input.mode, input.quality),
        order: input.order
    };
}

/** 清理：生成失败时把刚建的歌单删掉，别占掉账号下 20 张的名额。 */
export function buildNeteaseListDeleteBody(
    listId: number
): NeteaseListDeleteBody {
    return { op: 'delete', id: listId };
}

export type NeteaseListCreateResult = {
    list?: { id?: number };
};

export type NeteaseListAddResult = {
    added?: number;
};

export type NeteaseListDeleteResult = {
    deleted?: number;
};

/** 网站账号下的自选歌单已满（每账号最多 20 张）：`create` 会直接报错。 */
export function isCustomListLimitError(error: unknown): boolean {
    const info = readApiError(error);
    return info !== null && info.message.includes('自选歌单最多');
}
