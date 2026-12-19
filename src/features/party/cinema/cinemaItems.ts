// 点播浮层用到的纯逻辑：把搜索结果 / 视频详情 / 粘贴的链接变成待播清单里的一项。
//
// 两种来源：
//   - 搜索结果与视频详情走小B站自己的接口（`miniBiliRepository`）；
//   - av 号与 b23.tv 短链小B站的命令认不了（`biliVideoDetail` 只收 BV 号），
//     改走「解析链接」用的 freegg 网站接口（`linkParseModel` 的识别与归一化）。

import { freeggPost } from '@/features/freegg-parse/freeggApiRepository';
import {
    BILI_PARSE_PATH,
    buildBiliParseBody,
    detectLink,
    toBiliVideoResult
} from '@/features/link-parse/linkParseModel';
import {
    normalizeImageUrl,
    stripTitleTags
} from '@/features/mini-bili/miniBiliModel';
import type {
    BiliSearchItem,
    BiliVideoDetail
} from '@/features/mini-bili/miniBiliRepository';
import type { WatchItem } from '@/features/party/channel/channelProtocol';

import { createWatchItemUid } from './watchItemUid';

/** 点播浮层里的一条候选视频（还没有清单记录 id）。 */
export type CinemaPick = {
    bvid: string;
    cid: number | null;
    title: string;
    cover: string;
    durationMs: number;
};

/** 候选条目的唯一键：同一个视频的不同分 P 是两条。 */
export function pickKey(pick: CinemaPick): string {
    return `${pick.bvid}:${pick.cid ?? ''}`;
}

/** 候选 → 待播清单条目。`addedBy` 是点播人的 VRChat 用户 ID。 */
export function toWatchItem(pick: CinemaPick, addedBy: string): WatchItem {
    return {
        uid: createWatchItemUid(),
        bvid: pick.bvid,
        cid: pick.cid,
        title: pick.title,
        cover: pick.cover,
        durationMs: pick.durationMs,
        live: false,
        addedBy
    };
}

/** 搜索结果 → 候选（搜索结果不带 cid，播放时再按详情取默认分 P）。 */
export function searchItemToPick(item: BiliSearchItem): CinemaPick {
    return {
        bvid: item.bvid,
        cid: null,
        title: stripTitleTags(item.title),
        cover: normalizeImageUrl(item.pic) ?? '',
        durationMs: Math.max(0, Math.round((item.duration ?? 0) * 1000))
    };
}

function partTitle(title: string, page: number, part: string): string {
    const label = `P${page} ${part}`.trim();
    return title ? `${title} - ${label}` : label;
}

/** 视频详情 → 候选；`page` 是链接里指定的分 P（没指定就用接口给的默认分 P）。 */
export function detailToPick(
    detail: BiliVideoDetail,
    page: number | null
): CinemaPick {
    const wanted =
        page && page > 0
            ? (detail.pages.find((entry) => entry.page === page) ?? null)
            : null;
    const chosen =
        wanted ??
        detail.pages.find((entry) => entry.cid === detail.cid) ??
        null;
    const duration = chosen?.duration ?? detail.duration ?? 0;
    return {
        bvid: detail.bvid,
        cid: chosen?.cid ?? detail.cid,
        title: wanted
            ? partTitle(detail.title, wanted.page, wanted.part)
            : detail.title,
        cover: normalizeImageUrl(detail.pic) ?? '',
        durationMs: Math.max(0, Math.round(duration * 1000))
    };
}

export type CinemaLinkInput = {
    /** 地址里直接带的 BV 号；av 号与 b23.tv 短链为 null，要另外解析。 */
    bvid: string | null;
    /** 链接里的 `?p=N`。 */
    page: number | null;
    /** 交给解析接口的文本（认到地址时只发那一个地址）。 */
    requestInput: string;
};

/** 粘贴的文本是不是一个 B 站视频（链接 / BV 号 / av 号）。 */
export function detectCinemaLink(raw: string): CinemaLinkInput | null {
    const detected = detectLink(raw);
    if (detected.kind !== 'bili-video') {
        return null;
    }
    return {
        bvid: detected.bvid,
        page: detected.page,
        requestInput: detected.requestInput
    };
}

/** av 号 / b23.tv 短链 → 候选（走 freegg 网站的解析接口）。 */
export async function resolveLinkPick(
    requestInput: string,
    page: number | null
): Promise<CinemaPick | null> {
    const parse = (cid: number | null) =>
        freeggPost<unknown>(
            BILI_PARSE_PATH,
            buildBiliParseBody(requestInput, cid),
            false
        );
    const first = toBiliVideoResult(await parse(null));
    if (!first) {
        return null;
    }
    const wanted =
        page && page > 0
            ? (first.pages.find((entry) => entry.page === page) ?? null)
            : null;
    // 链接指定了分P：按那一P的 cid 再解析一次，时长才是那一P的。
    const result =
        wanted && wanted.cid !== first.cid
            ? (toBiliVideoResult(await parse(wanted.cid)) ?? first)
            : first;
    return {
        bvid: result.bvid,
        cid: result.cid,
        title: wanted
            ? partTitle(result.title, wanted.page, wanted.part)
            : result.title,
        cover: normalizeImageUrl(result.cover) ?? '',
        durationMs: Math.max(0, Math.round((result.duration ?? 0) * 1000))
    };
}
