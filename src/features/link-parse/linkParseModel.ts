/**
 * 「解析链接」弹窗的纯模型层：链接识别、请求路径、结果归一化与「解析历史」行。
 *
 * 不碰 IO / i18n / store，方便单测；取数与状态在 `useLinkParse.ts`。
 * B 站与抖音走 freegg 网站的匿名接口（口径与网站一致），网易云走软件自己的
 * 匿名命令（`netease__*`，歌单详情与歌曲详情都不需要登录）。
 */

import type { ParseHistoryUpsert } from '@/features/media-library/mediaTransferRepository';
import type { NeteaseTrack } from '@/features/netease-music/client/types';
import { isRecord } from '@/shared/utils/record';

// ───────────────────────── 链接识别 ─────────────────────────

/** 认得出是哪个平台、但功能已经下线的链接。 */
export type UnsupportedReason = 'douyin-video' | 'live-platform' | 'unknown';

export type DetectedLink =
    | {
          kind: 'bili-video';
          /** 用户提交的原始输入（原样记进解析历史）。 */
          input: string;
          /** 实际发给解析接口的文本：认到地址时只发那一个地址。 */
          requestInput: string;
          /** 地址里直接带的 BV 号；av 号与 b23.tv 短链要等服务器解析。 */
          bvid: string | null;
          /** 链接里的 `?p=N`；解析时按它选分P。 */
          page: number | null;
          /** b23.tv 短链：点播解析认不出时改按直播间再试一次。 */
          shortLink: boolean;
      }
    | {
          kind: 'bili-live';
          input: string;
          requestInput: string;
          /** 地址里带的房间号。 */
          roomId: string;
      }
    | { kind: 'douyin-live'; input: string; requestInput: string }
    | { kind: 'netease-song'; input: string; id: number }
    | { kind: 'netease-playlist'; input: string; id: number }
    /** 网易云短链：软件里拿不到跳转目标，只能请用户先在浏览器里展开。 */
    | { kind: 'netease-shortlink'; input: string; url: string }
    | { kind: 'unsupported'; input: string; reason: UnsupportedReason };

/**
 * 候选地址：分享文案里常带标题、口令与标点，这里只把像地址的片段挑出来。
 *
 * 协议可以缺省（`b23.tv/abc`），也可以是任意协议 —— 之后用 `new URL` 只放行
 * http / https；主机名之后交给精确匹配，不靠「文本里包含某个域名」判断。
 */
const URL_CANDIDATE_PATTERN =
    /(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?(?:[^\s"'<>@/]*@)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?::\d{1,5})?(?:\/[^\s"'<>]*)?/g;
const TRAILING_PUNCTUATION = /[)\]}>,.!?;:'"，。！？；：、）】》」』]+$/;

const BILI_BVID_PATTERN = /BV[0-9A-Za-z]{10}/;
/** av 号前面不能紧挨着字母数字，免得把普通单词里的 `av5` 当成视频号。 */
const BILI_AV_PATTERN = /(?:^|[^0-9A-Za-z])av(\d{1,15})(?!\d)/i;
const BILI_LIVE_PATH_PATTERN = /^\/(?:h5\/)?(\d{1,12})\/?$/;
const BILI_ROOM_ID_PATTERN = /[?&]room_id=(\d{1,12})(?![\d])/;
const PAGE_PATTERN = /[?&]p=(\d{1,4})(?!\d)/;
const ROOM_NUMBER_PATTERN = /^\d{1,12}$/;
const DIGITS_ONLY_PATTERN = /^\d+$/;

const NETEASE_HOSTS: ReadonlySet<string> = new Set([
    'music.163.com',
    'y.music.163.com'
]);
const NETEASE_SHORT_LINK_HOSTS: ReadonlySet<string> = new Set([
    '163cn.tv',
    'www.163cn.tv'
]);
const BILI_LIVE_HOSTS: ReadonlySet<string> = new Set(['live.bilibili.com']);
const BILI_VIDEO_HOSTS: ReadonlySet<string> = new Set([
    'bilibili.com',
    'www.bilibili.com',
    'm.bilibili.com'
]);
const B23_HOSTS: ReadonlySet<string> = new Set(['b23.tv', 'www.b23.tv']);
const DOUYIN_LIVE_HOSTS: ReadonlySet<string> = new Set(['live.douyin.com']);
const DOUYIN_SHORT_VIDEO_HOSTS: ReadonlySet<string> = new Set(['v.douyin.com']);
const DOUYIN_VIDEO_HOSTS: ReadonlySet<string> = new Set([
    'douyin.com',
    'www.douyin.com'
]);
const DOUYIN_SHARE_HOSTS: ReadonlySet<string> = new Set([
    'iesdouyin.com',
    'www.iesdouyin.com'
]);

function unsupported(
    input: string,
    reason: UnsupportedReason
): DetectedLink & { kind: 'unsupported' } {
    return { kind: 'unsupported', input, reason };
}

function isHostOrSubdomain(host: string, domain: string): boolean {
    return host === domain || host.endsWith(`.${domain}`);
}

/** 文本里的候选地址，按出现顺序；只保留 http / https 且能解析的。 */
function urlCandidates(text: string): URL[] {
    const candidates: URL[] = [];
    for (const token of text.match(URL_CANDIDATE_PATTERN) ?? []) {
        const trimmed = token.replace(TRAILING_PUNCTUATION, '');
        if (!trimmed) {
            continue;
        }
        const withScheme = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(trimmed)
            ? trimmed
            : `https://${trimmed}`;
        let url: URL;
        try {
            url = new URL(withScheme);
        } catch {
            continue;
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            continue;
        }
        candidates.push(url);
    }
    return candidates;
}

/** 正整数且在安全整数范围内；`123abc`、超大的 id 都判为无效。 */
function toPositiveId(raw: string | null): number | null {
    if (raw === null || !DIGITS_ONLY_PATTERN.test(raw)) {
        return null;
    }
    const value = Number(raw);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** 网易云的页面类型：路径或 hash 里的 `song` / `playlist` 段。 */
function neteaseKind(url: URL): 'song' | 'playlist' | null {
    const segments = [
        ...url.pathname.split('/'),
        ...url.hash.replace(/^#/, '').split(/[/?]/)
    ]
        .filter(Boolean)
        .map((segment) => segment.toLowerCase());
    if (segments.includes('song')) {
        return 'song';
    }
    if (segments.includes('playlist')) {
        return 'playlist';
    }
    return null;
}

/** 网易云的 id：查询串优先，其次 hash 里的查询串（`#/song?id=123`）。 */
function neteaseId(url: URL): number | null {
    const fromQuery = toPositiveId(url.searchParams.get('id'));
    if (fromQuery !== null) {
        return fromQuery;
    }
    const hash = url.hash;
    const hashQuery = hash.includes('?')
        ? hash.slice(hash.indexOf('?') + 1)
        : '';
    return toPositiveId(new URLSearchParams(hashQuery).get('id'));
}

/** 查询串里的 `room_id`（B 站直播接口的地址用）。 */
function biliRoomIdFromQuery(url: URL): string | null {
    const raw = url.searchParams.get('room_id');
    return raw && /^\d{1,12}$/.test(raw) ? raw : null;
}

/** B 站直播间号：路径里的房间号优先，其次查询串里的 `room_id`。 */
function biliRoomId(url: URL): string | null {
    const fromPath = url.pathname.match(BILI_LIVE_PATH_PATTERN)?.[1];
    return fromPath ?? biliRoomIdFromQuery(url);
}

/** 按精确主机名给一个候选地址归类；主机名不认识时返回 null（看下一个候选）。 */
function classifyCandidate(url: URL, input: string): DetectedLink | null {
    const host = url.hostname.toLowerCase();
    const href = url.href;

    if (NETEASE_HOSTS.has(host)) {
        const kind = neteaseKind(url);
        const id = neteaseId(url);
        if (kind === 'song' && id !== null) {
            return { kind: 'netease-song', input, id };
        }
        if (kind === 'playlist' && id !== null) {
            return { kind: 'netease-playlist', input, id };
        }
        // 网易云上别的页面（专辑、歌手等）或 id 不合法：认不出，不再看后面的地址。
        return unsupported(input, 'unknown');
    }

    if (NETEASE_SHORT_LINK_HOSTS.has(host)) {
        return { kind: 'netease-shortlink', input, url: href };
    }

    if (BILI_LIVE_HOSTS.has(host)) {
        const roomId = biliRoomId(url);
        return roomId
            ? { kind: 'bili-live', input, requestInput: roomId, roomId }
            : unsupported(input, 'unknown');
    }

    if (BILI_VIDEO_HOSTS.has(host)) {
        if (!/^\/video\//i.test(url.pathname)) {
            // B 站上别的页面（专栏、动态等）：认不出。
            return unsupported(input, 'unknown');
        }
        return {
            kind: 'bili-video',
            input,
            requestInput: href,
            bvid: url.pathname.match(BILI_BVID_PATTERN)?.[0] ?? null,
            page: toPositiveId(url.searchParams.get('p')),
            shortLink: false
        };
    }

    if (B23_HOSTS.has(host)) {
        return {
            kind: 'bili-video',
            input,
            requestInput: href,
            bvid: url.pathname.match(BILI_BVID_PATTERN)?.[0] ?? null,
            page: null,
            shortLink: true
        };
    }

    if (DOUYIN_LIVE_HOSTS.has(host)) {
        if (!/^\/[^/]+/.test(url.pathname)) {
            return unsupported(input, 'unknown');
        }
        return { kind: 'douyin-live', input, requestInput: href };
    }

    if (DOUYIN_SHORT_VIDEO_HOSTS.has(host)) {
        return unsupported(input, 'douyin-video');
    }

    if (DOUYIN_VIDEO_HOSTS.has(host)) {
        return /^\/(?:video|note)\/[^/]+/.test(url.pathname)
            ? unsupported(input, 'douyin-video')
            : unsupported(input, 'unknown');
    }

    if (DOUYIN_SHARE_HOSTS.has(host)) {
        return /^\/share\/(?:video|note)\/[^/]+/.test(url.pathname)
            ? unsupported(input, 'douyin-video')
            : unsupported(input, 'unknown');
    }

    if (
        isHostOrSubdomain(host, 'douyu.com') ||
        isHostOrSubdomain(host, 'huya.com')
    ) {
        return unsupported(input, 'live-platform');
    }

    // B 站直播接口的地址（`api.live.bilibili.com/...?room_id=123`）：只看查询串，
    // 别的 B 站子域名（空间、动态等）不算直播间。
    if (isHostOrSubdomain(host, 'live.bilibili.com')) {
        const roomId = biliRoomIdFromQuery(url);
        if (roomId) {
            return { kind: 'bili-live', input, requestInput: roomId, roomId };
        }
    }

    return null;
}

/**
 * 按输入文本判断它属于哪一类。
 *
 * 先按出现顺序看候选地址：第一个认得的主机名决定结果（同一段文字里既有视频又有
 * 直播时，谁写在前面算谁）。没有任何地址可认时，再按整段文本里的裸 BV / av 号、
 * `room_id=` 与纯房间号判断。
 */
export function detectLink(raw: string): DetectedLink {
    const input = raw.trim();

    for (const url of urlCandidates(input)) {
        const detected = classifyCandidate(url, input);
        if (detected) {
            return detected;
        }
    }

    const bvid = input.match(BILI_BVID_PATTERN)?.[0] ?? null;
    const av = bvid ? null : (input.match(BILI_AV_PATTERN)?.[1] ?? null);
    if (bvid || av) {
        const page = toPositiveId(input.match(PAGE_PATTERN)?.[1] ?? null);
        return {
            kind: 'bili-video',
            input,
            requestInput: input,
            bvid,
            page,
            shortLink: false
        };
    }

    const roomId = input.match(BILI_ROOM_ID_PATTERN)?.[1] ?? null;
    if (roomId) {
        return { kind: 'bili-live', input, requestInput: roomId, roomId };
    }

    if (ROOM_NUMBER_PATTERN.test(input)) {
        return { kind: 'bili-live', input, requestInput: input, roomId: input };
    }

    return unsupported(input, 'unknown');
}

// ───────────────────────── 请求 ─────────────────────────

export const BILI_PARSE_PATH = '/api/bili/parse';

export function buildBiliParseBody(
    input: string,
    cid: number | null
): { input: string; cid: number | null } {
    return { input, cid };
}

export function buildBiliLiveInfoPath(room: string): string {
    return `/api/bili/live/info?room=${encodeURIComponent(room)}`;
}

export function buildDouyinRoomPath(input: string): string {
    return `/api/live/douyin/room?input=${encodeURIComponent(input)}`;
}

/** 直播的稳定播放链接（网站侧路径）：粘一次长期有效。 */
export function buildBiliLiveStablePath(roomId: string): string {
    return `/api/bili/live?room=${encodeURIComponent(roomId)}`;
}

export function buildDouyinLiveStablePath(input: string): string {
    return `/api/live/douyin/stable?input=${encodeURIComponent(input)}`;
}

// ───────────────────────── 结果 ─────────────────────────

export type BiliVideoPageInfo = {
    page: number;
    part: string;
    cid: number;
};

export type BiliVideoResult = {
    kind: 'bili-video';
    bvid: string;
    cid: number | null;
    title: string;
    cover: string | null;
    owner: string;
    /** 秒。 */
    duration: number | null;
    pages: BiliVideoPageInfo[];
    /** 720P 的 mp4 直链（带时效）。 */
    playUrl: string;
};

export type BiliLiveResult = {
    kind: 'bili-live';
    roomId: string;
    title: string;
    owner: string;
    areaName: string | null;
    /** 0 未开播，1 直播中，2 轮播。 */
    liveStatus: number;
    live: boolean;
    /** 直播中但取流失败的原因（付费房、编码不支持等）。 */
    streamError: string | null;
    stablePath: string;
};

export type DouyinLiveResult = {
    kind: 'douyin-live';
    roomId: string;
    title: string;
    owner: string;
    cover: string | null;
    live: boolean;
    stablePath: string;
};

export type NeteaseSongResult = {
    kind: 'netease-song';
    id: number;
    track: NeteaseTrack;
};

export type NeteasePlaylistResult = {
    kind: 'netease-playlist';
    id: number;
    name: string;
    cover: string | null;
    creator: string;
    trackCount: number;
};

export type LinkParseResult =
    | BiliVideoResult
    | BiliLiveResult
    | DouyinLiveResult
    | NeteaseSongResult
    | NeteasePlaylistResult;

function text(value: unknown): string {
    if (typeof value === 'string') {
        return value.trim();
    }
    // 房间号在接口里有时是数字（B 站直播），统一成字符串。
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value);
    }
    return '';
}

function number(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

/** 网站成功响应的外壳是 `{ success: true, data }`，这里只取 `data`。 */
export function unwrapData(response: unknown): Record<string, unknown> | null {
    if (!isRecord(response) || !isRecord(response.data)) {
        return null;
    }
    return response.data;
}

/** B 站点播：没有 bvid 或播放直链时整条丢掉（界面退回失败提示）。 */
export function toBiliVideoResult(response: unknown): BiliVideoResult | null {
    const data = unwrapData(response);
    if (!data) {
        return null;
    }
    const bvid = text(data.bvid);
    const playUrl = text(isRecord(data.play) ? data.play.url : null);
    if (!bvid || !playUrl) {
        return null;
    }
    const pages = (Array.isArray(data.pages) ? data.pages : [])
        .map((entry) => {
            const page = isRecord(entry) ? entry : null;
            return {
                page: number(page?.page) ?? 0,
                part: text(page?.part),
                cid: number(page?.cid) ?? 0
            };
        })
        .filter((page) => page.cid > 0);
    return {
        kind: 'bili-video',
        bvid,
        cid: number(data.currentCid),
        title: text(data.title),
        cover: text(data.cover) || null,
        owner: text(data.owner),
        duration: number(data.duration),
        pages,
        playUrl
    };
}

/** B 站直播间：未开播也是 200，靠 `liveStatus` 区分。 */
export function toBiliLiveResult(response: unknown): BiliLiveResult | null {
    const data = unwrapData(response);
    if (!data) {
        return null;
    }
    const roomId = text(data.roomId);
    if (!roomId) {
        return null;
    }
    const liveStatus = number(data.liveStatus) ?? (data.live === true ? 1 : 0);
    return {
        kind: 'bili-live',
        roomId,
        title: text(data.title),
        owner: text(data.owner),
        areaName: text(data.areaName) || null,
        liveStatus,
        live: data.live === true || liveStatus === 1,
        streamError: text(data.streamError) || null,
        stablePath: buildBiliLiveStablePath(roomId)
    };
}

/** 抖音直播间：稳定链接按发给接口的输入拼（服务器认的是链接或房间号）。 */
export function toDouyinLiveResult(
    response: unknown,
    input: string
): DouyinLiveResult | null {
    const data = unwrapData(response);
    if (!data) {
        return null;
    }
    const roomId = text(data.roomId);
    if (!roomId) {
        return null;
    }
    return {
        kind: 'douyin-live',
        roomId,
        title: text(data.title),
        owner: text(data.owner),
        cover: text(data.cover) || null,
        live: data.live === true,
        stablePath: buildDouyinLiveStablePath(input)
    };
}

/**
 * 把一次成功的解析压成一条「解析历史」（字段口径与旧「视频/直播解析」页一致）。
 *
 * 后端按 `(kind, platform, itemKey)` 去重更新：同一条视频 / 直播间再解析一次就是
 * 更新那一条。网易云不在历史里（历史表只有视频 / 直播两类平台），返回 null。
 */
export function buildParseHistoryRow(
    result: LinkParseResult,
    input: string
): ParseHistoryUpsert | null {
    if (result.kind === 'bili-video') {
        const currentPage = result.pages.find(
            (page) => page.cid === result.cid
        );
        return {
            kind: 'video',
            platform: 'bili',
            itemKey: result.bvid,
            input,
            title: result.title,
            owner: result.owner,
            coverUrl: result.cover ?? '',
            extra: JSON.stringify({
                playUrl: result.playUrl,
                page: currentPage?.page
            })
        };
    }
    if (result.kind === 'bili-live') {
        return {
            kind: 'live',
            platform: 'bili',
            itemKey: result.roomId,
            input,
            title: result.title,
            owner: result.owner,
            coverUrl: '',
            extra: JSON.stringify({ stableUrl: result.stablePath })
        };
    }
    if (result.kind === 'douyin-live') {
        return {
            kind: 'live',
            platform: 'douyin',
            itemKey: result.roomId,
            input,
            title: result.title,
            owner: result.owner,
            coverUrl: result.cover ?? '',
            extra: JSON.stringify({ stableUrl: result.stablePath })
        };
    }
    return null;
}

const EMPTY_VALUE = '—';

/** 秒 → `m:ss` / `h:mm:ss`；拿不到时长时给一个占位。 */
export function formatDuration(seconds: number | null): string {
    if (seconds === null || !Number.isFinite(seconds) || seconds < 0) {
        return EMPTY_VALUE;
    }
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    const pad = (value: number) => String(value).padStart(2, '0');
    return hours > 0
        ? `${hours}:${pad(minutes)}:${pad(rest)}`
        : `${minutes}:${pad(rest)}`;
}
