/**
 * 「视频/直播解析」的纯模型层。
 *
 * 平台 / 模式的取值、链接自动识别、请求与播放地址的拼装、时长与体积的格式化
 * 都放在这里，不带任何 IO / store 依赖，方便单测。
 * 接口口径照 freegg 网站（`https://egg.freegg.top/#/bili`）的页面源码。
 */

import type { ParseHistoryUpsert } from '@/features/media-library/mediaTransferRepository';
import { isRecord } from '@/shared/utils/record';

export type ParsePlatform = 'bili' | 'douyin' | 'douyu' | 'huya';
export type ParseMode = 'video' | 'live';

export type ParseTarget = {
    platform: ParsePlatform;
    mode: ParseMode;
};

/** 点播只支持 B 站与抖音；斗鱼 / 虎牙只有直播间。 */
export const VIDEO_PLATFORMS: readonly ParsePlatform[] = ['bili', 'douyin'];
export const LIVE_PLATFORMS: readonly ParsePlatform[] = [
    'bili',
    'douyin',
    'douyu',
    'huya'
];

export function platformsForMode(mode: ParseMode): readonly ParsePlatform[] {
    return mode === 'video' ? VIDEO_PLATFORMS : LIVE_PLATFORMS;
}

/** 切模式后原平台不在新模式里（例如斗鱼切到点播）时回落到 B 站。 */
export function resolvePlatform(
    platform: ParsePlatform,
    mode: ParseMode
): ParsePlatform {
    return platformsForMode(mode).includes(platform) ? platform : 'bili';
}

const BILI_BVID_PATTERN = /BV[0-9A-Za-z]{10}/;
const BILI_AV_PATTERN = /av\d{1,15}/i;
const DOUYIN_VIDEO_PATH_PATTERN = /\/(?:video|note)\/\d+/i;

/**
 * 按链接文本预选平台与模式。
 *
 * 只在文本能唯一确定目标时才改写选择；纯房间号这类含糊输入原样返回
 * `fallback`，由用户自己选。
 */
export function detectTarget(
    input: string,
    fallback: ParseTarget
): ParseTarget {
    const text = input.trim();
    if (!text) {
        return fallback;
    }
    if (
        text.includes('b23.tv') ||
        BILI_BVID_PATTERN.test(text) ||
        BILI_AV_PATTERN.test(text)
    ) {
        return { platform: 'bili', mode: 'video' };
    }
    if (text.includes('live.bilibili.com') || text.includes('room_id=')) {
        return { platform: 'bili', mode: 'live' };
    }
    if (text.includes('v.douyin.com') || DOUYIN_VIDEO_PATH_PATTERN.test(text)) {
        return { platform: 'douyin', mode: 'video' };
    }
    if (text.includes('live.douyin.com')) {
        return { platform: 'douyin', mode: 'live' };
    }
    if (text.includes('douyu.com')) {
        return { platform: 'douyu', mode: 'live' };
    }
    if (text.includes('huya.com')) {
        return { platform: 'huya', mode: 'live' };
    }
    return fallback;
}

export type ParseRequest =
    | { method: 'GET'; path: string }
    | {
          method: 'POST';
          path: string;
          body: { input: string; cid: number | null };
      };

/**
 * 四个解析接口的分发，顺序与网站一致：
 * 抖音点播 → 直播间 → B 站直播 → B 站点播（只有它要 POST，且带分P的 cid）。
 */
export function buildParseRequest(
    target: ParseTarget,
    input: string,
    cid: number | null = null
): ParseRequest {
    const encoded = encodeURIComponent(input);
    if (target.platform === 'douyin' && target.mode === 'video') {
        return {
            method: 'GET',
            path: `/api/live/douyin/video?input=${encoded}`
        };
    }
    if (target.platform !== 'bili') {
        return {
            method: 'GET',
            path: `/api/live/${target.platform}/room?input=${encoded}`
        };
    }
    if (target.mode === 'live') {
        return { method: 'GET', path: `/api/bili/live/info?room=${encoded}` };
    }
    return {
        method: 'POST',
        path: '/api/bili/parse',
        body: { input, cid: cid ?? null }
    };
}

/** 抖音视频的播放地址：直链要带抖音 Referer，只能走网站的中转。 */
export function buildDouyinStreamPath(input: string): string {
    return `/api/live/douyin/vstream?input=${encodeURIComponent(input)}`;
}

/** 直播的稳定地址：粘到 VRChat 播放器里的就是它。 */
export function buildStablePath(platform: string, input: string): string {
    return `/api/live/${platform}/stable?input=${encodeURIComponent(input)}`;
}

const EMPTY_VALUE = '—';

/** 秒 → `m:ss` / `h:mm:ss`；拿不到时长时给一个占位。 */
export function formatDuration(seconds: number | null | undefined): string {
    if (seconds === null || seconds === undefined) {
        return EMPTY_VALUE;
    }
    const total = Math.floor(Number(seconds));
    if (!Number.isFinite(total) || total < 0) {
        return EMPTY_VALUE;
    }
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    const pad = (value: number) => String(value).padStart(2, '0');
    return hours > 0
        ? `${hours}:${pad(minutes)}:${pad(rest)}`
        : `${minutes}:${pad(rest)}`;
}

/** 字节 → `xx.x MB`；B 站没给体积时给一个占位。 */
export function formatSize(bytes: number | null | undefined): string {
    if (bytes === null || bytes === undefined) {
        return EMPTY_VALUE;
    }
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) {
        return EMPTY_VALUE;
    }
    return `${(value / 1048576).toFixed(1)} MB`;
}

/** 抖音点播：播放走中转地址，`playUrl` 只作展示备用。 */
export type DouyinVideoData = {
    videoId?: string | null;
    title?: string | null;
    owner?: string | null;
    cover?: string | null;
    duration?: number | null;
    playUrl?: string | null;
    input?: string | null;
};

/** 抖音 / 斗鱼 / 虎牙直播间；斗鱼、虎牙只保证 roomId 与 status。 */
export type LiveRoomData = {
    platform?: string | null;
    roomId?: string | null;
    title?: string | null;
    owner?: string | null;
    cover?: string | null;
    live?: boolean | null;
    status?: string | null;
    streamUrl?: string | null;
    input?: string | null;
    areaName?: string | null;
    note?: string | null;
};

/** B 站直播间；未开播也是 200，靠 `live` / `liveStatus` 区分。 */
export type BiliLiveInfoData = {
    roomId?: string | null;
    title?: string | null;
    owner?: string | null;
    areaName?: string | null;
    /** 0 未开播，1 直播中，2 轮播。 */
    liveStatus?: number | null;
    live?: boolean | null;
    qn?: number | null;
    qnLabel?: string | null;
    streamError?: string | null;
    stableUrl?: string | null;
};

export type BiliVideoPage = {
    page?: number | null;
    part?: string | null;
    cid?: number | null;
    duration?: number | null;
};

export type BiliVideoData = {
    bvid?: string | null;
    title?: string | null;
    cover?: string | null;
    owner?: string | null;
    duration?: number | null;
    pages?: BiliVideoPage[] | null;
    currentCid?: number | null;
    quality?: number | null;
    qualityLabel?: string | null;
    play?: {
        url?: string | null;
        size?: number | null;
        remoteProxy?: string | null;
    } | null;
};

type ParseResultBase = {
    /** 发起这次解析用的原始输入，回放地址的兜底参数。 */
    input: string;
    platform: ParsePlatform;
    mode: ParseMode;
};

export type ParseResult =
    | (ParseResultBase & { kind: 'douyin-video'; data: DouyinVideoData })
    | (ParseResultBase & { kind: 'live-room'; data: LiveRoomData })
    | (ParseResultBase & { kind: 'bili-live'; data: BiliLiveInfoData })
    | (ParseResultBase & { kind: 'bili-video'; data: BiliVideoData });

/** 网站成功响应的外壳是 `{ success: true, data }`，这里只取 `data`。 */
export function unwrapData(response: unknown): Record<string, unknown> | null {
    if (!isRecord(response) || !isRecord(response.data)) {
        return null;
    }
    return response.data;
}

/** 把 `data` 按请求目标归到对应的结果分支；形状不对时返回 null。 */
export function toParseResult(
    target: ParseTarget,
    data: Record<string, unknown> | null,
    input: string
): ParseResult | null {
    if (!data) {
        return null;
    }
    const base = {
        input,
        platform: target.platform,
        mode: target.mode
    };
    if (target.platform === 'douyin' && target.mode === 'video') {
        return { ...base, kind: 'douyin-video', data: data as DouyinVideoData };
    }
    if (target.platform !== 'bili') {
        return { ...base, kind: 'live-room', data: data as LiveRoomData };
    }
    if (target.mode === 'live') {
        return { ...base, kind: 'bili-live', data: data as BiliLiveInfoData };
    }
    return { ...base, kind: 'bili-video', data: data as BiliVideoData };
}

/**
 * 把解析结果压成一条「解析历史」。
 *
 * 稳定键（bvid / 房间号 / 视频 id）缺失时返回 null：后端按
 * `(kind, platform, itemKey)` 去重，没有键就无从判断是不是同一条。
 */
export function buildParseHistoryRow(
    result: ParseResult
): ParseHistoryUpsert | null {
    const { input, platform } = result;
    if (result.kind === 'bili-video') {
        const data = result.data;
        if (!data.bvid) {
            return null;
        }
        const currentPage = (data.pages ?? []).find(
            (page) => page.cid === data.currentCid
        );
        return {
            kind: 'video',
            platform: 'bili',
            itemKey: data.bvid,
            input,
            title: data.title ?? '',
            owner: data.owner ?? '',
            coverUrl: data.cover ?? '',
            extra: JSON.stringify({
                playUrl: data.play?.url ?? undefined,
                page: currentPage?.page ?? undefined
            })
        };
    }
    if (result.kind === 'douyin-video') {
        const data = result.data;
        if (!data.videoId) {
            return null;
        }
        return {
            kind: 'video',
            platform: 'douyin',
            itemKey: data.videoId,
            input,
            title: data.title ?? '',
            owner: data.owner ?? '',
            coverUrl: data.cover ?? '',
            extra: JSON.stringify({ playUrl: data.playUrl ?? undefined })
        };
    }
    if (result.kind === 'bili-live') {
        const data = result.data;
        if (!data.roomId) {
            return null;
        }
        return {
            kind: 'live',
            platform: 'bili',
            itemKey: data.roomId,
            input,
            title: data.title ?? '',
            owner: data.owner ?? '',
            coverUrl: '',
            extra: JSON.stringify({ stableUrl: data.stableUrl ?? undefined })
        };
    }
    // 抖音 / 斗鱼 / 虎牙直播间：稳定地址与界面上复制的那条一致。
    const data = result.data;
    if (!data.roomId) {
        return null;
    }
    return {
        kind: 'live',
        platform,
        itemKey: data.roomId,
        input,
        title: data.title ?? '',
        owner: data.owner ?? '',
        coverUrl: data.cover ?? '',
        extra: JSON.stringify({
            stableUrl: buildStablePath(
                data.platform || platform,
                data.input || input
            )
        })
    };
}
