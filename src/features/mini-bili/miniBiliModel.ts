// B站页面的纯函数：标题清洗、时长 / 数字 / 日期格式化、页签与排序映射，
// 以及各接口条目 → 统一卡片视图模型的归一化。hook 与界面只读这里的结果。

import type {
    BiliDynamicItem,
    BiliFavoriteMedia,
    BiliHistoryEntry,
    BiliHistoryPage,
    BiliLiveArea,
    BiliProfile,
    BiliRankingItem,
    BiliRecommendItem,
    BiliSearchItem,
    BiliSearchPage,
    BiliSessionSummary,
    BiliUploaderVideo
} from './miniBiliRepository';

// ───────────────────────── 分区与页签 ─────────────────────────

/** 页面顶部的分区：视频 / 直播 / 动态 / 消息。 */
export const MINI_BILI_SECTIONS = [
    'video',
    'live',
    'dynamic',
    'message'
] as const;

export type MiniBiliSection = (typeof MINI_BILI_SECTIONS)[number];

export const MINI_BILI_SECTION_LABEL_KEYS: Record<MiniBiliSection, string> = {
    video: 'view.mini_bili.section_video',
    live: 'view.mini_bili.section_live',
    dynamic: 'view.mini_bili.section_dynamic',
    message: 'view.mini_bili.section_message'
};

export function isMiniBiliSection(value: unknown): value is MiniBiliSection {
    return (
        typeof value === 'string' &&
        (MINI_BILI_SECTIONS as readonly string[]).includes(value)
    );
}

/** 需要登录才能看的分区：动态与消息。 */
export const LOGIN_ONLY_SECTIONS: readonly MiniBiliSection[] = [
    'dynamic',
    'message'
];

export function sectionNeedsLogin(section: MiniBiliSection): boolean {
    return LOGIN_ONLY_SECTIONS.includes(section);
}

// ───────────────────────── 页签与排序 ─────────────────────────

export const MINI_BILI_TABS = [
    'recommend',
    'ranking',
    'search',
    'history',
    'favorites'
] as const;

export type MiniBiliTab = (typeof MINI_BILI_TABS)[number];

export const MINI_BILI_TAB_LABEL_KEYS: Record<MiniBiliTab, string> = {
    recommend: 'view.mini_bili.tab_recommend',
    ranking: 'view.mini_bili.tab_ranking',
    search: 'view.mini_bili.tab_search',
    history: 'view.mini_bili.tab_history',
    favorites: 'view.mini_bili.tab_favorites'
};

export function isMiniBiliTab(value: unknown): value is MiniBiliTab {
    return (
        typeof value === 'string' &&
        (MINI_BILI_TABS as readonly string[]).includes(value)
    );
}

/** 需要登录才能看的页签：历史记录与收藏夹。 */
export const LOGIN_ONLY_TABS: readonly MiniBiliTab[] = ['history', 'favorites'];

export function tabNeedsLogin(tab: MiniBiliTab): boolean {
    return LOGIN_ONLY_TABS.includes(tab);
}

export type MiniBiliSearchOrder =
    | 'totalrank'
    | 'click'
    | 'pubdate'
    | 'dm'
    | 'stow';

export const MINI_BILI_SEARCH_ORDERS: readonly MiniBiliSearchOrder[] = [
    'totalrank',
    'click',
    'pubdate',
    'dm',
    'stow'
];

export const MINI_BILI_SEARCH_ORDER_LABEL_KEYS: Record<
    MiniBiliSearchOrder,
    string
> = {
    totalrank: 'view.mini_bili.order_totalrank',
    click: 'view.mini_bili.order_click',
    pubdate: 'view.mini_bili.order_pubdate',
    dm: 'view.mini_bili.order_dm',
    stow: 'view.mini_bili.order_stow'
};

export function isMiniBiliSearchOrder(
    value: unknown
): value is MiniBiliSearchOrder {
    return (
        typeof value === 'string' &&
        (MINI_BILI_SEARCH_ORDERS as readonly string[]).includes(value)
    );
}

export type MiniBiliLiveSort = 'online' | 'live_time';

export const MINI_BILI_LIVE_SORTS: readonly MiniBiliLiveSort[] = [
    'online',
    'live_time'
];

export const MINI_BILI_LIVE_SORT_LABEL_KEYS: Record<MiniBiliLiveSort, string> =
    {
        online: 'view.mini_bili.live_sort_online',
        live_time: 'view.mini_bili.live_sort_live_time'
    };

export function isMiniBiliLiveSort(value: unknown): value is MiniBiliLiveSort {
    return (
        typeof value === 'string' &&
        (MINI_BILI_LIVE_SORTS as readonly string[]).includes(value)
    );
}

/** 未读消息的类型与文案键，顺序即界面上的展示顺序。 */
export const MINI_BILI_UNREAD_ITEMS = [
    { key: 'reply', labelKey: 'view.mini_bili.unread_reply' },
    { key: 'at', labelKey: 'view.mini_bili.unread_at' },
    { key: 'like', labelKey: 'view.mini_bili.unread_like' },
    { key: 'message', labelKey: 'view.mini_bili.unread_message' },
    { key: 'system', labelKey: 'view.mini_bili.unread_system' }
] as const;

export type MiniBiliUnreadKey = (typeof MINI_BILI_UNREAD_ITEMS)[number]['key'];

// ───────────────────────── 消息中心 ─────────────────────────

/** 消息中心的四个分类（与程序侧的 `bili__messages` 一一对应），顺序即页签顺序。 */
export const MINI_BILI_MESSAGE_CATEGORIES = [
    'reply',
    'like',
    'at',
    'system'
] as const;

export type BiliMessageCategory = (typeof MINI_BILI_MESSAGE_CATEGORIES)[number];

export function isBiliMessageCategory(
    value: unknown
): value is BiliMessageCategory {
    return (
        typeof value === 'string' &&
        (MINI_BILI_MESSAGE_CATEGORIES as readonly string[]).includes(value)
    );
}

/** 消息中心页签的文案键。 */
export const MINI_BILI_MESSAGE_TAB_LABEL_KEYS: Record<
    BiliMessageCategory,
    string
> = {
    reply: 'view.mini_bili.message_tab_reply',
    at: 'view.mini_bili.message_tab_at',
    like: 'view.mini_bili.message_tab_like',
    system: 'view.mini_bili.message_tab_system'
};

/** 私信只在浏览器里看：软件内不拉会话，也不提供发消息入口。 */
export const BILI_WHISPER_URL = 'https://message.bilibili.com/#/whisper';

// ───────────────────────── 动态筛选 ─────────────────────────

/** 动态流的客户端筛选：全部 / 视频 / 图文 / 纯文本。 */
export const MINI_BILI_DYNAMIC_FILTERS = [
    { key: 'all', labelKey: 'view.mini_bili.live_area_all' },
    { key: 'video', labelKey: 'view.mini_bili.section_video' },
    { key: 'image', labelKey: 'view.mini_bili.dynamic_filter_image' },
    { key: 'text', labelKey: 'view.mini_bili.dynamic_filter_text' }
] as const;

export type MiniBiliDynamicFilter =
    (typeof MINI_BILI_DYNAMIC_FILTERS)[number]['key'];

export function isMiniBiliDynamicFilter(
    value: unknown
): value is MiniBiliDynamicFilter {
    return (
        typeof value === 'string' &&
        (MINI_BILI_DYNAMIC_FILTERS as readonly { key: string }[]).some(
            (item) => item.key === value
        )
    );
}

/**
 * 一条动态按内容归类：带视频 → 视频，带图 → 图文，剩下的是纯文本。
 * 不看接口给的 `type`：它偶尔和内容对不上（图片在 opus 里时尤其明显）。
 */
export function dynamicKind(
    item: Pick<BiliDynamicItem, 'type' | 'video' | 'images'>
): Exclude<MiniBiliDynamicFilter, 'all'> {
    if (item.video?.bvid || item.type === 'video') {
        return 'video';
    }
    if (item.images.length) {
        return 'image';
    }
    return 'text';
}

/** 按筛选挑出动态；`all` 原样返回。 */
export function filterDynamics(
    items: readonly BiliDynamicItem[],
    filter: MiniBiliDynamicFilter
): BiliDynamicItem[] {
    if (filter === 'all') {
        return [...items];
    }
    return items.filter((item) => dynamicKind(item) === filter);
}

// ───────────────────────── 直播分区与稳定地址 ─────────────────────────

/** 父分区（`parentId` 为 null 的那些）。 */
export function parentLiveAreas(
    areas: readonly BiliLiveArea[]
): BiliLiveArea[] {
    return areas.filter((area) => area.parentId === null);
}

/** 某个父分区下的子分区。 */
export function childLiveAreas(
    areas: readonly BiliLiveArea[],
    parentId: number
): BiliLiveArea[] {
    return areas.filter((area) => area.parentId === parentId);
}

/**
 * B 站直播间的稳定地址（网站侧路径）。
 *
 * 注意：`VideoLiveParseModel.buildStablePath(platform, input)` 拼的是
 * `/api/live/<平台>/stable?input=…`，那是抖音 / 斗鱼 / 虎牙的口径；B 站直播走的是
 * 网站直接返回的 `stableUrl`，形如 `/api/bili/live?room=<房间号>`
 * （见 `VideoLiveParseView` 的 `BiliLiveResult` 与其测试）。这里只拼路径，
 * 完整地址由界面用 `freeggUrl()` 补上域名。
 */
export function buildBiliLiveStablePath(roomId: number): string {
    return `/api/bili/live?room=${Math.floor(roomId)}`;
}

/** 直播间在 B 站网页上的地址。 */
export function buildBiliLiveRoomUrl(roomId: number): string {
    return `https://live.bilibili.com/${Math.floor(roomId)}`;
}

/** UP 主主页在 B 站网页上的地址。 */
export function buildBiliSpaceUrl(mid: number): string {
    return `https://space.bilibili.com/${Math.floor(mid)}`;
}

// ───────────────────────── 下载清晰度 ─────────────────────────

/** B 站清晰度档位：64 = 720P，74 = 720P60，80 起为 1080P 及以上。 */
export const BILI_QUALITY_720P = 64;
export const BILI_QUALITY_720P60 = 74;

export type BiliDownloadQuality = {
    id: number;
    label: string;
    /** 这个清晰度在响应里带 DASH 分流，可以走合并任务。 */
    hasDash: boolean;
    /** 没有分流，但等于进度式直链的清晰度：改走下载管理。 */
    progressive: boolean;
    disabled: boolean;
    /** 不可选的原因（i18n 键），可选时为 null。 */
    reasonKey: string | null;
};

/** 720P 以上的档位需要登录 B 站才有分流。 */
export function qualityNeedsLogin(qualityId: number): boolean {
    return qualityId > BILI_QUALITY_720P60;
}

/**
 * 「下载」菜单的条目：接口声明支持的清晰度里，哪些真能下、哪些要登录。
 *
 * - 有 DASH 分流 → 走合并任务；
 * - 没有分流但等于进度式直链的清晰度 → 走下载管理；
 * - 720P 以上且没登录 → 置灰，理由是「需要登录 B 站」；
 * - 其余既没分流也不是直链档 → 置灰，理由是「暂无该清晰度」。
 */
export function buildDownloadQualities(input: {
    acceptQuality: readonly number[];
    acceptDescription: readonly string[];
    dashQualityIds: readonly number[];
    /** 进度式直链（`durl`）的清晰度，没有直链时传 null。 */
    progressiveQuality: number | null;
    loggedIn: boolean;
}): BiliDownloadQuality[] {
    const dashIds = new Set(input.dashQualityIds);
    const seen = new Set<number>();
    const items: BiliDownloadQuality[] = [];
    input.acceptQuality.forEach((id, index) => {
        if (!Number.isFinite(id) || id <= 0 || seen.has(id)) {
            return;
        }
        seen.add(id);
        const label = (input.acceptDescription[index] ?? '').trim();
        const hasDash = dashIds.has(id);
        const progressive =
            !hasDash &&
            input.progressiveQuality !== null &&
            input.progressiveQuality === id;
        const needsLogin = !input.loggedIn && qualityNeedsLogin(id);
        let reasonKey: string | null = null;
        if (needsLogin) {
            reasonKey = 'view.mini_bili.quality_login_required';
        } else if (!hasDash && !progressive) {
            reasonKey = 'view.mini_bili.quality_unavailable';
        }
        items.push({
            id,
            label: label || `${id}`,
            hasDash,
            progressive,
            disabled: reasonKey !== null,
            reasonKey
        });
    });
    return items;
}

// ───────────────────────── 标题清洗 ─────────────────────────

export type TitleSegment = {
    text: string;
    highlight: boolean;
};

const KEYWORD_TAG_SOURCE = '<em[^>]*>([\\s\\S]*?)</em>';
const ANY_TAG_SOURCE = '<[^>]*>';

const HTML_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' '
};

/** 搜索结果的标题里带 HTML 实体（`&amp;` 等），解码后才是用户看到的文字。 */
export function decodeHtmlEntities(value: string): string {
    return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body: string) => {
        if (body.startsWith('#')) {
            const hex = body[1]?.toLowerCase() === 'x';
            const code = Number.parseInt(
                hex ? body.slice(2) : body.slice(1),
                hex ? 16 : 10
            );
            if (!Number.isFinite(code) || code <= 0) {
                return match;
            }
            try {
                return String.fromCodePoint(code);
            } catch {
                return match;
            }
        }
        return HTML_ENTITIES[body.toLowerCase()] ?? match;
    });
}

function plainText(raw: string): string {
    return decodeHtmlEntities(raw.replace(new RegExp(ANY_TAG_SOURCE, 'g'), ''))
        .replace(/\s+/g, ' ')
        .trim();
}

/** 去掉搜索结果标题里的标签，得到纯文本。 */
export function stripTitleTags(raw: string | null | undefined): string {
    return plainText(String(raw ?? ''));
}

/**
 * 把标题按 `<em class="keyword">` 拆成「普通 / 命中」片段，界面据此做高亮；
 * 标签一律不渲染成 HTML，避免注入。
 */
export function splitTitleHighlight(
    raw: string | null | undefined
): TitleSegment[] {
    const source = String(raw ?? '');
    const segments: TitleSegment[] = [];
    let cursor = 0;
    for (const match of source.matchAll(new RegExp(KEYWORD_TAG_SOURCE, 'g'))) {
        const index = match.index ?? 0;
        const before = plainText(source.slice(cursor, index));
        if (before) {
            segments.push({ text: before, highlight: false });
        }
        const hit = plainText(match[1] ?? '');
        if (hit) {
            segments.push({ text: hit, highlight: true });
        }
        cursor = index + match[0].length;
    }
    const tail = plainText(source.slice(cursor));
    if (tail) {
        segments.push({ text: tail, highlight: false });
    }
    return segments;
}

// ───────────────────────── 数字与时间 ─────────────────────────

/** 兼容接口混着给的秒数（数字）与 `12:34` 文本。 */
export function parseDurationSeconds(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
    }
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }
    if (trimmed.includes(':')) {
        const parts = trimmed.split(':').map(Number);
        if (parts.some((part) => !Number.isFinite(part) || part < 0)) {
            return null;
        }
        return parts.reduce((total, part) => total * 60 + part, 0);
    }
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0
        ? Math.floor(seconds)
        : null;
}

/** 封面角标上的时长：`mm:ss` 或 `h:mm:ss`。 */
export function formatDuration(seconds: unknown): string {
    const total = parseDurationSeconds(seconds);
    if (total === null) {
        return '';
    }
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    const pad = (value: number) => String(value).padStart(2, '0');
    return hours > 0
        ? `${hours}:${pad(minutes)}:${pad(rest)}`
        : `${minutes}:${pad(rest)}`;
}

function trimDecimal(value: number): string {
    return value.toFixed(1).replace(/\.0$/, '');
}

/** 中文界面按「万 / 亿」缩写，其它语言按 K / M 缩写。 */
export function formatCount(
    value: number | null | undefined,
    language = 'zh-CN'
): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return '';
    }
    const amount = Math.max(0, Math.floor(value));
    if (/^(zh|ja|ko)/i.test(language)) {
        if (amount >= 100_000_000) {
            return `${trimDecimal(amount / 100_000_000)}亿`;
        }
        if (amount >= 10_000) {
            return `${trimDecimal(amount / 10_000)}万`;
        }
    } else {
        if (amount >= 1_000_000) {
            return `${trimDecimal(amount / 1_000_000)}M`;
        }
        if (amount >= 1_000) {
            return `${trimDecimal(amount / 1_000)}K`;
        }
    }
    return String(amount);
}

/** 发布时间（秒级时间戳）→ 本地化的年月日。 */
export function formatPubDate(
    epochSeconds: number | null | undefined,
    language = 'zh-CN'
): string {
    if (
        typeof epochSeconds !== 'number' ||
        !Number.isFinite(epochSeconds) ||
        epochSeconds <= 0
    ) {
        return '';
    }
    const date = new Date(epochSeconds * 1000);
    try {
        return new Intl.DateTimeFormat(language, {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(date);
    } catch {
        // 语言码不被 Intl 支持时退回 ISO 日期
        return date.toISOString().slice(0, 10);
    }
}

/** 评论 / 通知的时间：本地化的「年月日 时:分」。 */
export function formatDateTime(
    epochSeconds: number | null | undefined,
    language = 'zh-CN'
): string {
    if (
        typeof epochSeconds !== 'number' ||
        !Number.isFinite(epochSeconds) ||
        epochSeconds <= 0
    ) {
        return '';
    }
    const date = new Date(epochSeconds * 1000);
    try {
        return new Intl.DateTimeFormat(language, {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        }).format(date);
    } catch {
        // 语言码不被 Intl 支持时退回 ISO 时间
        return date.toISOString().slice(0, 16).replace('T', ' ');
    }
}

/** B 站封面常给 `//` 或 `http://` 地址，统一补成 https 以免被混合内容拦掉。 */
export function normalizeImageUrl(
    url: string | null | undefined
): string | null {
    const trimmed = String(url ?? '').trim();
    if (!trimmed) {
        return null;
    }
    if (trimmed.startsWith('//')) {
        return `https:${trimmed}`;
    }
    if (trimmed.startsWith('http://')) {
        return `https://${trimmed.slice('http://'.length)}`;
    }
    return trimmed;
}

/** 历史记录的观看进度（0~1），没有进度或时长时返回 null。 */
export function progressRatio(
    progress: number | null | undefined,
    duration: number | null | undefined
): number | null {
    if (
        typeof progress !== 'number' ||
        typeof duration !== 'number' ||
        !Number.isFinite(progress) ||
        !Number.isFinite(duration) ||
        progress <= 0 ||
        duration <= 0
    ) {
        return null;
    }
    return Math.min(1, progress / duration);
}

// ───────────────────────── 错误 ─────────────────────────

export type BiliErrorKind =
    | 'not_logged_in'
    | 'blocked'
    | 'risk_control'
    | 'api_error'
    | 'bad_response'
    | 'http_error'
    | 'unknown';

const BILI_ERROR_KINDS: readonly BiliErrorKind[] = [
    'not_logged_in',
    'blocked',
    'risk_control',
    'api_error',
    'bad_response',
    'http_error'
];

export type BiliErrorInfo = {
    kind: BiliErrorKind;
    /** 去掉 `bili:xxx:` 前缀后 B 站自己的说明；没有可显示的文案时为 null。 */
    message: string | null;
};

function errorText(error: unknown): string {
    if (error instanceof Error) {
        return String(error.message ?? '').trim();
    }
    if (typeof error === 'string') {
        return error.trim();
    }
    if (error && typeof error === 'object' && 'message' in error) {
        return String((error as { message: unknown }).message ?? '').trim();
    }
    return '';
}

/** 程序侧的错误消息带 `bili:类型: 说明` 前缀，这里拆成类型与可直接显示的说明。 */
export function readBiliError(error: unknown): BiliErrorInfo {
    const raw = errorText(error);
    const match = /^bili:([a-z_]+)\s*:?\s*/i.exec(raw);
    if (!match) {
        return { kind: 'unknown', message: raw || null };
    }
    const kind =
        BILI_ERROR_KINDS.find(
            (candidate) => candidate === match[1].toLowerCase()
        ) ?? 'unknown';
    const message = raw.slice(match[0].length).trim();
    return { kind, message: message || null };
}

/** 登录态失效：本地会话要清掉并回到登录卡片。 */
export function isNotLoggedInError(error: unknown): boolean {
    return readBiliError(error).kind === 'not_logged_in';
}

// ───────────────────────── 卡片视图模型 ─────────────────────────

export type MiniBiliCard = {
    key: string;
    bvid: string;
    /** 搜索 / 历史 / 收藏的条目没有 cid，解析播放地址前要先去详情里取。 */
    cid: number | null;
    title: string;
    titleSegments: TitleSegment[];
    cover: string | null;
    duration: number | null;
    author: string;
    mid: number | null;
    views: number | null;
    likes: number | null;
    /** 历史记录上的「已看完」等徽标文案。 */
    badge: string | null;
    /** 历史记录的观看进度（秒）。 */
    progress: number | null;
    /** 推荐理由，例如「已关注」。 */
    reason: string | null;
};

type CardInput = {
    bvid: string;
    cid?: number | null;
    title?: string | null;
    cover?: string | null;
    duration?: number | null;
    author?: string | null;
    mid?: number | null;
    views?: number | null;
    likes?: number | null;
    badge?: string | null;
    progress?: number | null;
    reason?: string | null;
};

function toCard(input: CardInput): MiniBiliCard | null {
    const bvid = String(input.bvid ?? '').trim();
    if (!bvid) {
        return null;
    }
    const title = stripTitleTags(input.title);
    const titleSegments = splitTitleHighlight(input.title);
    return {
        key: bvid,
        bvid,
        cid: typeof input.cid === 'number' && input.cid > 0 ? input.cid : null,
        title,
        titleSegments: titleSegments.length
            ? titleSegments
            : title
              ? [{ text: title, highlight: false }]
              : [],
        cover: normalizeImageUrl(input.cover),
        duration: parseDurationSeconds(input.duration),
        author: String(input.author ?? '').trim(),
        mid: input.mid ?? null,
        views: input.views ?? null,
        likes: input.likes ?? null,
        badge: String(input.badge ?? '').trim() || null,
        progress: input.progress ?? null,
        reason: String(input.reason ?? '').trim() || null
    };
}

function toCards(cards: readonly (MiniBiliCard | null)[]): MiniBiliCard[] {
    return cards.filter((card): card is MiniBiliCard => card !== null);
}

export function toRecommendCards(
    items: readonly BiliRecommendItem[]
): MiniBiliCard[] {
    return toCards(
        items.map((item) =>
            toCard({
                bvid: item.bvid,
                cid: item.cid,
                title: item.title,
                cover: item.pic,
                duration: item.duration,
                author: item.ownerName,
                mid: item.ownerMid,
                views: item.view,
                likes: item.like,
                reason: item.reason
            })
        )
    );
}

export function toRankingCards(
    items: readonly BiliRankingItem[]
): MiniBiliCard[] {
    return toCards(
        items.map((item) =>
            toCard({
                bvid: item.bvid,
                cid: item.cid,
                title: item.title,
                cover: item.pic,
                duration: item.duration,
                author: item.ownerName,
                mid: item.ownerMid,
                views: item.view,
                likes: item.like,
                reason: item.reason
            })
        )
    );
}

export function toSearchCards(
    items: readonly BiliSearchItem[]
): MiniBiliCard[] {
    return toCards(
        items.map((item) =>
            toCard({
                bvid: item.bvid,
                title: item.title,
                cover: item.pic,
                duration: item.duration,
                author: item.author,
                mid: item.mid,
                views: item.view,
                likes: item.like
            })
        )
    );
}

export function toHistoryCards(
    items: readonly BiliHistoryEntry[]
): MiniBiliCard[] {
    return toCards(
        items.map((item) =>
            toCard({
                bvid: item.bvid,
                title: item.title,
                cover: item.cover,
                duration: item.duration,
                author: item.authorName,
                views: null,
                likes: null,
                badge: item.badgeText,
                progress: item.progress
            })
        )
    );
}

export function toFavoriteCards(
    items: readonly BiliFavoriteMedia[]
): MiniBiliCard[] {
    return toCards(
        items.map((item) =>
            toCard({
                bvid: item.bvid,
                title: item.title,
                cover: item.cover,
                duration: item.duration,
                author: item.upperName,
                mid: item.upperMid,
                views: item.playCount,
                likes: item.collectCount
            })
        )
    );
}

/** UP 主主页的投稿列表：没有 cid，点开详情时再去取。 */
export function toUploaderCards(
    items: readonly BiliUploaderVideo[]
): MiniBiliCard[] {
    return toCards(
        items.map((item) =>
            toCard({
                bvid: item.bvid,
                title: item.title,
                cover: item.cover,
                duration: item.duration,
                views: item.play,
                likes: null
            })
        )
    );
}

/** 「加载更多」时把新条目接到后面，同一个 bvid 只保留第一次出现的那条。 */
export function mergeCards(
    current: readonly MiniBiliCard[],
    incoming: readonly MiniBiliCard[]
): MiniBiliCard[] {
    const seen = new Set(current.map((card) => card.bvid));
    const merged = [...current];
    for (const card of incoming) {
        if (seen.has(card.bvid)) {
            continue;
        }
        seen.add(card.bvid);
        merged.push(card);
    }
    return merged;
}

// ───────────────────────── 分页 ─────────────────────────
/** 历史记录用游标翻页：返回下一次要传的 `viewAt`，没有下一页时返回 null。 */
export function nextHistoryViewAt(page: BiliHistoryPage): number | null {
    if (!page.list.length) {
        return null;
    }
    const { viewAt, max } = page.cursor;
    if (!Number.isFinite(viewAt) || viewAt <= 0) {
        return null;
    }
    if (!Number.isFinite(max) || max <= 0) {
        return null;
    }
    return viewAt;
}

/** 搜索按页码翻页：返回下一页页码，没有下一页时返回 null。 */
export function nextSearchPage(page: BiliSearchPage): number | null {
    const current = page.page > 0 ? page.page : 1;
    if (!Number.isFinite(page.numPages) || page.numPages <= current) {
        return null;
    }
    return current + 1;
}

// ───────────────────────── 会话 ─────────────────────────

/** 用 nav 的资料补全本地会话里的空字段（头像、等级）。 */
export function mergeSessionProfile(
    session: BiliSessionSummary,
    profile: BiliProfile
): BiliSessionSummary {
    return {
        loggedIn: true,
        uid: profile.mid ?? session.uid,
        uname: profile.uname ?? session.uname,
        face: profile.face ?? session.face,
        vip: profile.vip || session.vip,
        level: profile.level ?? session.level
    };
}
