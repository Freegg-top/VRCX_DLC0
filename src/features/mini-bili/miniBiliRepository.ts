// B 站命令的类型化封装。
//
// 程序侧返回的是 B 站网页接口的原始 JSON（字段是下划线风格，且经常缺字段），
// 这里统一收敛成 camelCase 的界面类型，hook 与视图不再碰 `unknown`。

import {
    commands,
    type BiliQrNew,
    type BiliSessionSummary
} from '@/platform/tauri/bindings';
import { isRecord } from '@/shared/utils/record';

import {
    parseDurationSeconds,
    type BiliMessageCategory
} from './miniBiliModel';

type RawRecord = Record<string, unknown>;

function record(value: unknown): RawRecord | null {
    return isRecord(value) ? value : null;
}

function list(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed ? trimmed : null;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value);
    }
    return null;
}

function num(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) {
            return parsed;
        }
    }
    return null;
}

function bool(value: unknown): boolean {
    if (typeof value === 'boolean') {
        return value;
    }
    return (num(value) ?? 0) > 0;
}

function seconds(value: unknown): number | null {
    return parseDurationSeconds(value);
}

// ───────────────────────── 会话与登录 ─────────────────────────

// 会话与二维码的结构由程序侧生成，直接沿用生成的类型
export type { BiliQrNew, BiliSessionSummary };

export type BiliQrStatus =
    | 'waiting'
    | 'scanned'
    | 'confirmed'
    | 'expired'
    | 'unknown';

export type BiliQrPollResult = {
    status: BiliQrStatus;
    code: number;
    session: BiliSessionSummary | null;
};

export type BiliProfile = {
    uname: string | null;
    mid: number | null;
    face: string | null;
    level: number | null;
    vip: boolean;
    money: number | null;
};

const QR_STATUSES: readonly BiliQrStatus[] = [
    'waiting',
    'scanned',
    'confirmed',
    'expired',
    'unknown'
];

/** 本地保存的登录态（不发网络请求）。 */
export async function biliSessionGet(): Promise<BiliSessionSummary> {
    return commands.biliSessionGet();
}

/** 退出登录：只清本机保存的 cookie 与昵称。 */
export async function biliLogout(): Promise<void> {
    await commands.biliLogout();
}

/** 申请一张新的登录二维码。 */
export async function biliQrNew(): Promise<BiliQrNew> {
    const code = await commands.biliQrNew();
    if (!code.qrcodeKey || !code.qrImageDataUrl) {
        throw new Error('bili:bad_response: 二维码数据不完整');
    }
    return code;
}

/** 查询扫码状态；`confirmed` 时带上登录后的会话。 */
export async function biliQrPoll(input: {
    qrcodeKey: string;
}): Promise<BiliQrPollResult> {
    const raw = await commands.biliQrPoll(input.qrcodeKey);
    const status = QR_STATUSES.find((candidate) => candidate === raw.status);
    return {
        status: status ?? 'unknown',
        code: raw.code,
        session: raw.session ?? null
    };
}

/** 已登录用户的资料，用来刷新头像与等级。 */
export async function biliNav(): Promise<BiliProfile> {
    const raw = record(await commands.biliNav());
    const levelInfo = record(raw?.level_info);
    return {
        uname: text(raw?.uname),
        mid: num(raw?.mid),
        face: text(raw?.face),
        level: num(levelInfo?.current_level) ?? num(raw?.level),
        vip: bool(raw?.vipStatus),
        money: num(raw?.money)
    };
}

// ───────────────────────── 视频 ─────────────────────────

export type BiliVideoPage = {
    page: number;
    part: string;
    cid: number;
    duration: number | null;
};

export type BiliVideoStat = {
    view: number | null;
    danmaku: number | null;
    like: number | null;
    coin: number | null;
    favorite: number | null;
    share: number | null;
};

export type BiliVideoDetail = {
    bvid: string;
    aid: number | null;
    title: string;
    desc: string;
    pic: string | null;
    ownerName: string;
    ownerMid: number | null;
    /** UP 主头像（接口没给时为 null，界面退回占位图标）。 */
    ownerFace: string | null;
    duration: number | null;
    pubdate: number | null;
    cid: number;
    pages: BiliVideoPage[];
    stat: BiliVideoStat;
};

export type BiliDurl = {
    url: string;
    size: number | null;
    length: number | null;
};

export type BiliPlayUrls = {
    durl: BiliDurl[];
    quality: number | null;
    /** 接口声明支持的清晰度（`accept_quality`），一般从高到低。 */
    acceptQuality: number[];
    /** 与 `accept_quality` 一一对应的清晰度名称。 */
    acceptDescription: string[];
    /** 这次响应里真正带 DASH 视频轨的清晰度。 */
    dashQualityIds: number[];
};

/** 视频详情：分 P 列表与统计数据都从这里来。 */
export async function biliVideoDetail(input: {
    bvid: string;
}): Promise<BiliVideoDetail> {
    const raw = record(await commands.biliVideoDetail(input.bvid));
    const owner = record(raw?.owner);
    const stat = record(raw?.stat);
    const pages = list(raw?.pages)
        .map((entry) => {
            const page = record(entry);
            return {
                page: num(page?.page) ?? 0,
                part: text(page?.part) ?? '',
                cid: num(page?.cid) ?? 0,
                duration: seconds(page?.duration)
            };
        })
        .filter((page) => page.cid > 0);
    const cid = num(raw?.cid) ?? pages[0]?.cid ?? 0;
    if (cid <= 0) {
        throw new Error('bili:bad_response: 视频详情缺少 cid');
    }
    return {
        bvid: text(raw?.bvid) ?? input.bvid,
        aid: num(raw?.aid),
        title: text(raw?.title) ?? '',
        desc: text(raw?.desc) ?? '',
        pic: text(raw?.pic),
        ownerName: text(owner?.name) ?? '',
        ownerMid: num(owner?.mid),
        ownerFace: text(owner?.face),
        duration: seconds(raw?.duration),
        pubdate: num(raw?.pubdate),
        cid,
        pages,
        stat: {
            view: num(stat?.view),
            danmaku: num(stat?.danmaku),
            like: num(stat?.like),
            coin: num(stat?.coin),
            favorite: num(stat?.favorite),
            share: num(stat?.share)
        }
    };
}

/**
 * 播放地址。`dash: false` 拿 720P 的 mp4 直链（不登录也能用），
 * `dash: true` 拿 DASH 音视频分流；`quality` 传 null 时由后端取默认档。
 *
 * `acceptQuality` / `acceptDescription` / `dashQualityIds` 给「下载」菜单用：
 * 接口声明支持的清晰度与真正带分流可合并的清晰度并不一致。
 */
export async function biliPlayUrls(input: {
    bvid: string;
    cid: number;
    dash?: boolean;
    quality?: number | null;
}): Promise<BiliPlayUrls> {
    const raw = record(
        await commands.biliPlayUrls(
            input.bvid,
            input.cid,
            input.dash === true,
            input.quality ?? null
        )
    );
    const durl = list(raw?.durl)
        .map((entry) => {
            const item = record(entry);
            return {
                url: text(item?.url) ?? '',
                size: num(item?.size),
                length: num(item?.length)
            };
        })
        .filter((item) => item.url);
    const dash = record(raw?.dash);
    return {
        durl,
        quality: num(raw?.quality),
        acceptQuality: list(raw?.accept_quality)
            .map((entry) => num(entry))
            .filter((id): id is number => id !== null && id > 0),
        acceptDescription: list(raw?.accept_description).map(
            (entry) => text(entry) ?? ''
        ),
        dashQualityIds: list(dash?.video)
            .map((entry) => num(record(entry)?.id))
            .filter((id): id is number => id !== null && id > 0)
    };
}

// ───────────────────────── 历史记录 ─────────────────────────

export type BiliHistoryCursor = {
    viewAt: number;
    business: string | null;
    max: number;
    ps: number;
};

export type BiliHistoryEntry = {
    bvid: string;
    oid: number | null;
    page: number | null;
    business: string | null;
    title: string;
    authorName: string;
    cover: string | null;
    viewAt: number | null;
    badgeText: string | null;
    duration: number | null;
    progress: number | null;
    kid: number | null;
};

export type BiliHistoryPage = {
    cursor: BiliHistoryCursor;
    list: BiliHistoryEntry[];
};

/** 观看历史；翻页时把上一页游标里的 `viewAt` 原样传回来。 */
export async function biliHistory(
    input: {
        viewAt?: number;
        pageSize?: number;
    } = {}
): Promise<BiliHistoryPage> {
    const raw = record(
        await commands.biliHistory(input.viewAt ?? null, input.pageSize ?? null)
    );
    const cursor = record(raw?.cursor);
    return {
        cursor: {
            viewAt: num(cursor?.view_at) ?? 0,
            business: text(cursor?.business),
            max: num(cursor?.max) ?? 0,
            ps: num(cursor?.ps) ?? 0
        },
        list: list(raw?.list)
            .map((entry) => {
                const item = record(entry);
                const history = record(item?.history);
                const badge = record(item?.badge);
                return {
                    bvid: text(history?.bvid) ?? '',
                    oid: num(history?.oid),
                    page: num(history?.page),
                    business: text(history?.business),
                    title: text(item?.title) ?? '',
                    authorName: text(item?.author_name) ?? '',
                    cover: text(item?.cover),
                    viewAt: num(item?.view_at),
                    badgeText: text(badge?.text),
                    duration: seconds(item?.duration),
                    progress: num(item?.progress),
                    kid: num(item?.kid)
                };
            })
            .filter((item) => item.bvid)
    };
}

// ───────────────────────── 收藏夹 ─────────────────────────

export type BiliFavoriteFolder = {
    id: number;
    title: string;
    mediaCount: number;
    cover: string | null;
    favState: number | null;
};

export type BiliFavoriteFolders = {
    list: BiliFavoriteFolder[];
    count: number;
};

export type BiliFavoriteMedia = {
    id: number | null;
    bvid: string;
    title: string;
    cover: string | null;
    duration: number | null;
    upperName: string;
    upperMid: number | null;
    /** 播放数（`cnt_info.display`）。 */
    playCount: number | null;
    /** 收藏数（`cnt_info.collect`）。 */
    collectCount: number | null;
    favTime: number | null;
    attr: number | null;
};

export type BiliFavoriteResources = {
    medias: BiliFavoriteMedia[];
    mediaCount: number | null;
    hasMore: boolean;
};

/** 自己创建的收藏夹列表。 */
export async function biliFavoriteFolders(): Promise<BiliFavoriteFolders> {
    const raw = record(await commands.biliFavoriteFolders());
    return {
        list: list(raw?.list)
            .map((entry) => {
                const folder = record(entry);
                return {
                    id: num(folder?.id) ?? 0,
                    title: text(folder?.title) ?? '',
                    mediaCount: num(folder?.media_count) ?? 0,
                    cover: text(folder?.cover),
                    favState: num(folder?.fav_state)
                };
            })
            .filter((folder) => folder.id > 0),
        count: num(raw?.count) ?? 0
    };
}

/** 某个收藏夹里的视频，按页码翻页。 */
export async function biliFavoriteResources(input: {
    folderId: number;
    page?: number;
    pageSize?: number;
}): Promise<BiliFavoriteResources> {
    const raw = record(
        await commands.biliFavoriteResources(
            input.folderId,
            input.page ?? null,
            input.pageSize ?? null
        )
    );
    const info = record(raw?.info);
    return {
        medias: list(raw?.medias)
            .map((entry) => {
                const media = record(entry);
                const upper = record(media?.upper);
                const cntInfo = record(media?.cnt_info);
                return {
                    id: num(media?.id),
                    bvid: text(media?.bvid) ?? '',
                    title: text(media?.title) ?? '',
                    cover: text(media?.cover),
                    duration: seconds(media?.duration),
                    upperName: text(upper?.name) ?? '',
                    upperMid: num(upper?.mid),
                    playCount: num(cntInfo?.display),
                    collectCount: num(cntInfo?.collect),
                    favTime: num(media?.fav_time),
                    attr: num(media?.attr)
                };
            })
            .filter((media) => media.bvid),
        mediaCount: num(info?.media_count),
        hasMore: bool(raw?.has_more) || bool(info?.has_more)
    };
}

// ───────────────────────── 搜索 / 推荐 / 排行 ─────────────────────────

export type BiliSearchItem = {
    id: number | null;
    aid: number | null;
    bvid: string;
    /** 原始标题，可能含 `<em class="keyword">` 高亮标签。 */
    title: string;
    author: string;
    mid: number | null;
    pic: string | null;
    duration: number | null;
    pubdate: number | null;
    arcurl: string | null;
    view: number | null;
    like: number | null;
    danmaku: number | null;
};

export type BiliSearchPage = {
    result: BiliSearchItem[];
    numResults: number;
    numPages: number;
    page: number;
};

/** 搜索视频；`order` 取 `totalrank|click|pubdate|dm|stow`。 */
export async function biliSearch(input: {
    keyword: string;
    page?: number;
    order?: string;
}): Promise<BiliSearchPage> {
    const raw = record(
        await commands.biliSearch(
            input.keyword,
            input.page ?? null,
            input.order ?? null
        )
    );
    return {
        result: list(raw?.result)
            .map((entry) => {
                const item = record(entry);
                const stat = record(item?.stat);
                return {
                    id: num(item?.id),
                    aid: num(item?.aid),
                    bvid: text(item?.bvid) ?? '',
                    title: text(item?.title) ?? '',
                    author: text(item?.author) ?? '',
                    mid: num(item?.mid),
                    pic: text(item?.pic),
                    duration: seconds(item?.duration),
                    pubdate: num(item?.pubdate),
                    arcurl: text(item?.arcurl),
                    view: num(stat?.view),
                    like: num(stat?.like),
                    danmaku: num(stat?.danmaku)
                };
            })
            .filter((item) => item.bvid),
        numResults: num(raw?.numResults) ?? 0,
        numPages: num(raw?.numPages) ?? 0,
        page: num(raw?.page) ?? input.page ?? 1
    };
}

export type BiliRecommendItem = {
    id: number | null;
    bvid: string;
    cid: number | null;
    title: string;
    pic: string | null;
    duration: number | null;
    ownerName: string;
    ownerMid: number | null;
    view: number | null;
    like: number | null;
    danmaku: number | null;
    reason: string | null;
};

/** 推荐理由有时是字符串、有时是 `{ content }`，统一取成一句文案。 */
function reasonText(value: unknown): string | null {
    if (typeof value === 'string') {
        return text(value);
    }
    const reason = record(value);
    return text(reason?.content);
}

/** 首页推荐；`page` 是刷新批次游标（`fresh_idx`），不是真正的页码。 */
export async function biliRecommend(
    input: {
        page?: number;
        pageSize?: number;
    } = {}
): Promise<BiliRecommendItem[]> {
    const raw = record(
        await commands.biliRecommend(input.page ?? null, input.pageSize ?? null)
    );
    return list(raw?.item)
        .map((entry) => {
            const item = record(entry);
            const owner = record(item?.owner);
            const stat = record(item?.stat);
            return {
                id: num(item?.id),
                bvid: text(item?.bvid) ?? '',
                cid: num(item?.cid),
                title: text(item?.title) ?? '',
                pic: text(item?.pic),
                duration: seconds(item?.duration),
                ownerName: text(owner?.name) ?? '',
                ownerMid: num(owner?.mid),
                view: num(stat?.view),
                like: num(stat?.like),
                danmaku: num(stat?.danmaku),
                reason: reasonText(item?.rcmd_reason)
            };
        })
        .filter((item) => item.bvid);
}

export type BiliRankingItem = {
    aid: number | null;
    bvid: string;
    cid: number | null;
    title: string;
    pic: string | null;
    duration: number | null;
    ownerName: string;
    ownerMid: number | null;
    view: number | null;
    like: number | null;
    reason: string | null;
};

/** 全站排行榜（`rid` 省略或 0 表示全部分区）。 */
export async function biliRanking(
    input: {
        rid?: number;
    } = {}
): Promise<BiliRankingItem[]> {
    const raw = record(await commands.biliRanking(input.rid ?? null));
    return list(raw?.list)
        .map((entry) => {
            const item = record(entry);
            const owner = record(item?.owner);
            const stat = record(item?.stat);
            return {
                aid: num(item?.aid),
                bvid: text(item?.bvid) ?? '',
                cid: num(item?.cid),
                title: text(item?.title) ?? '',
                pic: text(item?.pic),
                duration: seconds(item?.duration),
                ownerName: text(owner?.name) ?? '',
                ownerMid: num(owner?.mid),
                view: num(stat?.view),
                like: num(stat?.like),
                reason: reasonText(item?.rcmd_reason)
            };
        })
        .filter((item) => item.bvid);
}

// ───────────────────────── 评论 ─────────────────────────

export type BiliComment = {
    rpid: number;
    mid: number;
    author: string;
    avatar: string | null;
    level: number | null;
    content: string;
    /** 秒级时间戳。 */
    ctime: number | null;
    likes: number;
    replyCount: number;
    /** 接口自带的楼中楼预览。 */
    replies: BiliComment[];
};

export type BiliCommentsPage = {
    count: number;
    hasMore: boolean;
    replies: BiliComment[];
};

function toComment(value: unknown, depth: number): BiliComment | null {
    const item = record(value);
    if (!item) {
        return null;
    }
    return {
        rpid: num(item.rpid) ?? 0,
        mid: num(item.mid) ?? 0,
        author: text(item.author) ?? '',
        avatar: text(item.avatar),
        level: num(item.level),
        content: text(item.content) ?? '',
        ctime: num(item.ctime),
        likes: num(item.likes) ?? 0,
        replyCount: num(item.replyCount) ?? 0,
        replies:
            depth > 0
                ? list(item.replies)
                      .map((entry) => toComment(entry, depth - 1))
                      .filter((entry): entry is BiliComment => entry !== null)
                : []
    };
}

/** 视频评论；`sort` 取 `hot`（热门）/ `new`（最新）。 */
export async function biliComments(input: {
    bvid: string;
    page?: number;
    sort?: 'hot' | 'new' | null;
}): Promise<BiliCommentsPage> {
    const raw = record(
        await commands.biliComments(
            input.bvid,
            input.page ?? 1,
            input.sort ?? null
        )
    );
    return {
        count: num(raw?.count) ?? 0,
        hasMore: bool(raw?.hasMore),
        replies: list(raw?.replies)
            .map((entry) => toComment(entry, 1))
            .filter((entry): entry is BiliComment => entry !== null)
    };
}

// ───────────────────────── UP 主投稿 ─────────────────────────

export type BiliUploaderVideo = {
    bvid: string;
    title: string;
    cover: string | null;
    duration: number | null;
    play: number | null;
    danmaku: number | null;
    pubdate: number | null;
    description: string;
};

export type BiliUploaderVideosPage = {
    mid: number;
    total: number | null;
    hasMore: boolean;
    videos: BiliUploaderVideo[];
};

/** 某个 UP 主的投稿列表，按页码翻页。 */
export async function biliUploaderVideos(input: {
    mid: number;
    page?: number;
    pageSize?: number;
}): Promise<BiliUploaderVideosPage> {
    const raw = record(
        await commands.biliUploaderVideos(
            input.mid,
            input.page ?? 1,
            input.pageSize ?? null
        )
    );
    return {
        mid: num(raw?.mid) ?? input.mid,
        total: num(raw?.total),
        hasMore: bool(raw?.hasMore),
        videos: list(raw?.videos)
            .map((entry) => {
                const video = record(entry);
                return {
                    bvid: text(video?.bvid) ?? '',
                    title: text(video?.title) ?? '',
                    cover: text(video?.cover),
                    duration: seconds(video?.duration),
                    play: num(video?.play),
                    danmaku: num(video?.danmaku),
                    pubdate: num(video?.pubdate),
                    description: text(video?.description) ?? ''
                };
            })
            .filter((video) => video.bvid)
    };
}

// ───────────────────────── 直播 ─────────────────────────

export type BiliLiveArea = {
    id: number;
    name: string;
    /** 父分区为 null。 */
    parentId: number | null;
};

export type BiliLiveRoom = {
    roomId: number;
    title: string;
    uname: string;
    cover: string | null;
    online: number;
    areaName: string;
    /** 0 未开播，1 直播中，2 轮播。 */
    liveStatus: number;
};

export type BiliLiveRoomsPage = {
    hasMore: boolean;
    rooms: BiliLiveRoom[];
};

export type BiliLiveRoomSort = 'online' | 'live_time';

/** 直播分区：父分区 + 子分区拍平成一张表。 */
export async function biliLiveAreas(): Promise<BiliLiveArea[]> {
    const raw = record(await commands.biliLiveAreas());
    return list(raw?.areas)
        .map((entry) => {
            const area = record(entry);
            return {
                id: num(area?.id) ?? 0,
                name: text(area?.name) ?? '',
                parentId: num(area?.parentId)
            };
        })
        .filter((area) => area.id > 0 && area.name);
}

/** 直播房间列表 / 搜索结果共用的映射：两条命令的返回形状一样。 */
function toLiveRoomsPage(raw: RawRecord | null): BiliLiveRoomsPage {
    return {
        hasMore: bool(raw?.hasMore),
        rooms: list(raw?.rooms)
            .map((entry) => {
                const room = record(entry);
                return {
                    roomId: num(room?.roomId) ?? 0,
                    title: text(room?.title) ?? '',
                    uname: text(room?.uname) ?? '',
                    cover: text(room?.cover),
                    online: num(room?.online) ?? 0,
                    areaName: text(room?.areaName) ?? '',
                    liveStatus: num(room?.liveStatus) ?? 1
                };
            })
            .filter((room) => room.roomId > 0)
    };
}

/** 直播房间列表；`areaId` 传 0 表示全部分区。 */
export async function biliLiveRooms(input: {
    areaId?: number;
    page?: number;
    sort?: BiliLiveRoomSort | null;
}): Promise<BiliLiveRoomsPage> {
    const raw = record(
        await commands.biliLiveRooms(
            input.areaId ?? 0,
            input.page ?? 1,
            input.sort ?? null
        )
    );
    return toLiveRoomsPage(raw);
}

/** 按关键词搜直播间；`page` 从 1 开始，是否还有下一页看 `hasMore`。 */
export async function biliLiveSearch(input: {
    keyword: string;
    page?: number;
}): Promise<BiliLiveRoomsPage> {
    const raw = record(
        await commands.biliLiveSearch(input.keyword, input.page ?? 1)
    );
    return toLiveRoomsPage(raw);
}

// ───────────────────────── 动态 ─────────────────────────

export type BiliDynamicAuthor = {
    mid: number;
    name: string;
    avatar: string | null;
};

export type BiliDynamicVideo = {
    bvid: string;
    title: string;
    cover: string | null;
    duration: number | null;
};

/** 动态的互动数：只读展示，不提供任何互动入口。 */
export type BiliDynamicStats = {
    like: number;
    comment: number;
    forward: number;
};

export type BiliDynamicItem = {
    id: string;
    type: 'video' | 'text' | 'image' | 'other';
    text: string;
    /** 秒级时间戳。 */
    timestamp: number | null;
    author: BiliDynamicAuthor;
    video: BiliDynamicVideo | null;
    images: string[];
    /** 接口没给统计时为 null：这一条不渲染互动数那一行。 */
    stats: BiliDynamicStats | null;
};

export type BiliDynamicsPage = {
    hasMore: boolean;
    nextOffset: string | null;
    items: BiliDynamicItem[];
};

const DYNAMIC_TYPES: readonly BiliDynamicItem['type'][] = [
    'video',
    'text',
    'image',
    'other'
];

/** 关注动态流；需要登录。 */
export async function biliDynamics(
    input: {
        page?: number;
    } = {}
): Promise<BiliDynamicsPage> {
    const raw = record(await commands.biliDynamics(input.page ?? null));
    return {
        hasMore: bool(raw?.hasMore),
        nextOffset: text(raw?.nextOffset),
        items: list(raw?.items)
            .map((entry) => {
                const item = record(entry);
                const author = record(item?.author);
                const video = record(item?.video);
                const stats = record(item?.stats);
                const type = DYNAMIC_TYPES.find(
                    (candidate) => candidate === item?.type
                );
                return {
                    id: text(item?.id) ?? '',
                    type: type ?? 'other',
                    text: text(item?.text) ?? '',
                    timestamp: num(item?.timestamp),
                    author: {
                        mid: num(author?.mid) ?? 0,
                        name: text(author?.name) ?? '',
                        avatar: text(author?.avatar)
                    },
                    video: video
                        ? {
                              bvid: text(video.bvid) ?? '',
                              title: text(video.title) ?? '',
                              cover: text(video.cover),
                              duration: seconds(video.duration)
                          }
                        : null,
                    images: list(item?.images)
                        .map((image) => text(image))
                        .filter((image): image is string => image !== null),
                    stats: stats
                        ? {
                              like: num(stats.like) ?? 0,
                              comment: num(stats.comment) ?? 0,
                              forward: num(stats.forward) ?? 0
                          }
                        : null
                };
            })
            .filter((item) => item.id || item.text || item.video)
    };
}

// ───────────────────────── 消息 ─────────────────────────

export type BiliUnread = {
    reply: number;
    at: number;
    like: number;
    message: number;
    system: number;
};

export type BiliNotification = {
    type: string;
    text: string;
    /** 秒级时间戳。 */
    timestamp: number | null;
    actor: BiliDynamicAuthor | null;
};

export type BiliMessageSummary = {
    unread: BiliUnread;
    total: number;
    notifications: BiliNotification[];
};

/** 未读数与最近通知汇总；需要登录。 */
export async function biliMessageSummary(): Promise<BiliMessageSummary> {
    const raw = record(await commands.biliMessageSummary());
    const unread = record(raw?.unread);
    const notifications = list(raw?.notifications)
        .map((entry) => {
            const item = record(entry);
            const actor = record(item?.actor);
            return {
                type: text(item?.type) ?? 'system',
                text: text(item?.text) ?? '',
                timestamp: num(item?.timestamp),
                actor: actor
                    ? {
                          mid: num(actor.mid) ?? 0,
                          name: text(actor.name) ?? '',
                          avatar: text(actor.avatar)
                      }
                    : null
            };
        })
        .filter((item) => item.text);
    return {
        unread: {
            reply: num(unread?.reply) ?? 0,
            at: num(unread?.at) ?? 0,
            like: num(unread?.like) ?? 0,
            message: num(unread?.message) ?? 0,
            system: num(unread?.system) ?? 0
        },
        total: num(raw?.total) ?? 0,
        notifications
    };
}

// ───────────────────────── 消息中心分类列表 ─────────────────────────

/** 消息指向的视频：有 bvid 才能在软件里点开播放页。 */
export type BiliMessageTarget = {
    bvid: string | null;
    title: string;
};

export type BiliMessageItem = {
    id: string;
    /** 分类名（`reply` / `at` / `like` / `system`）。 */
    type: string;
    text: string;
    /** 秒级时间戳。 */
    timestamp: number | null;
    actor: BiliDynamicAuthor | null;
    target: BiliMessageTarget | null;
    /** 聚合条数（例如「收到的赞」把同一条内容的多赞合成一条）。 */
    count: number | null;
};

export type BiliMessagesPage = {
    hasMore: boolean;
    items: BiliMessageItem[];
};

/** 某个分类的消息列表；`page` 从 1 开始，程序侧按游标逐页前进。 */
export async function biliMessages(input: {
    category: BiliMessageCategory;
    page: number;
}): Promise<BiliMessagesPage> {
    const raw = record(await commands.biliMessages(input.category, input.page));
    return {
        hasMore: bool(raw?.hasMore),
        items: list(raw?.items)
            .map((entry) => {
                const item = record(entry);
                const actor = record(item?.actor);
                const target = record(item?.target);
                return {
                    id: text(item?.id) ?? '',
                    type: text(item?.type) ?? input.category,
                    text: text(item?.text) ?? '',
                    timestamp: num(item?.timestamp),
                    actor: actor
                        ? {
                              mid: num(actor.mid) ?? 0,
                              name: text(actor.name) ?? '',
                              avatar: text(actor.avatar)
                          }
                        : null,
                    target: target
                        ? {
                              bvid: text(target.bvid),
                              title: text(target.title) ?? ''
                          }
                        : null,
                    count: num(item?.count)
                };
            })
            .filter((item) => item.text || item.id)
    };
}
