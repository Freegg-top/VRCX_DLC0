// freegg 网站「生成播放链接」与网易云页共用的纯逻辑：类型、选项表、请求体与错误读取。
// 这里不碰任何运行时环境（网络、剪贴板、i18n）。
//
// 原来的「歌单/单曲解析」页已删除：扫码绑定、平台来源、歌单解析那些函数跟着页面一起
// 删掉了；生成链接相关的常量与函数、网易云页要用的状态读取原样保留。

export type MusicPlatformId = 'netease' | 'qq' | 'kuwo' | 'migu';
export type MusicKind = 'playlist' | 'song' | 'album';
export type MusicOutputMode = 'lite' | 'videolite' | 'lyric';
export type MusicQuality = 'standard' | 'higher' | 'exhigh' | 'lossless';
export type MusicOrder = 'list' | 'shuffle';

export type MusicAccount = {
    uid: string;
    nickname: string;
    avatar: string;
    vipType?: number;
    invalid?: boolean;
};

export type MusicPlatformState = {
    bound: boolean;
    account: MusicAccount | null;
};

export type MusicSource = {
    id: string;
    /** 服务器给的平台名（中文），本地化缺 key 时兜底用。 */
    label: string;
    needsBinding: boolean;
    kinds: MusicKind[];
};

export type MusicState = {
    logged_in: boolean;
    enabled: boolean;
    bound: boolean;
    account: MusicAccount | null;
    platforms: Partial<Record<MusicPlatformId, MusicPlatformState>>;
    sources: MusicSource[];
    /** 服务器在功能未启用时附带的提示。 */
    message?: string;
};

export type MusicGenerateResult = {
    /** 相对地址，需要补上网站域名。 */
    url: string;
    mode: MusicOutputMode;
    quality: MusicQuality;
    order: MusicOrder;
    platform: string;
    track_total: number;
    expanded_total: number;
    ttl_days: number;
    /** 过期时间（秒级时间戳）。 */
    expires_at: number;
    warning?: string;
};

export type MusicOption<T extends string> = {
    value: T;
    labelKey: string;
};

export const MUSIC_MODE_OPTIONS: readonly MusicOption<MusicOutputMode>[] = [
    { value: 'lite', labelKey: 'view.freegg_music.mode_lite' },
    { value: 'videolite', labelKey: 'view.freegg_music.mode_videolite' },
    { value: 'lyric', labelKey: 'view.freegg_music.mode_lyric' }
];

export const MUSIC_QUALITY_OPTIONS: readonly MusicOption<MusicQuality>[] = [
    { value: 'standard', labelKey: 'view.freegg_music.quality_standard' },
    { value: 'higher', labelKey: 'view.freegg_music.quality_higher' },
    { value: 'exhigh', labelKey: 'view.freegg_music.quality_exhigh' },
    { value: 'lossless', labelKey: 'view.freegg_music.quality_lossless' }
];

export const MUSIC_ORDER_OPTIONS: readonly MusicOption<MusicOrder>[] = [
    { value: 'list', labelKey: 'view.freegg_music.order_list' },
    { value: 'shuffle', labelKey: 'view.freegg_music.order_shuffle' }
];

/** 默认音质与网站保持一致（极高）。 */
export const DEFAULT_MUSIC_QUALITY: MusicQuality = 'exhigh';

/** 视频模式固定用标准音质，界面上要跟着禁用音质选择。 */
export function isVideoMode(mode: MusicOutputMode): boolean {
    return mode !== 'lite';
}

export function resolveQuality(
    mode: MusicOutputMode,
    quality: MusicQuality
): MusicQuality {
    return isVideoMode(mode) ? 'standard' : quality;
}

export const MUSIC_API_PATHS = {
    me: '/api/local/me',
    state: '/api/music/state',
    neteaseQrNew: '/api/music/qr/new',
    qqQrNew: '/api/music/qq/qr/new',
    neteaseBindCookie: '/api/music/bind/netease',
    qqBindCookie: '/api/music/bind/qq',
    unbind: '/api/music/unbind',
    generate: '/api/music/generate'
} as const;

export type MusicGenerateInput = {
    pid: string;
    platform: string;
    kind: MusicKind;
    mode: MusicOutputMode;
    quality: MusicQuality;
    order: MusicOrder;
};

export type MusicGenerateBody = {
    pid: string;
    platform: string;
    kind: MusicKind;
    mode: MusicOutputMode;
    quality: MusicQuality;
    order?: MusicOrder;
};

/** 生成播放链接的请求体：顺序只有打乱时才带，其余交给服务器默认值。 */
export function buildGenerateBody(
    input: MusicGenerateInput
): MusicGenerateBody {
    const body: MusicGenerateBody = {
        pid: input.pid,
        platform: input.platform,
        kind: input.kind,
        mode: input.mode,
        quality: resolveQuality(input.mode, input.quality)
    };
    if (input.order === 'shuffle') {
        body.order = 'shuffle';
    }
    return body;
}

export type MusicApiErrorInfo = {
    status: number;
    message: string;
};

/**
 * 读出 `FreeggApiError` 的状态码与服务器文案。
 * 按 `name` 判定而不是 `instanceof`，这样测试里替换掉接口层也能用。
 */
export function readApiError(error: unknown): MusicApiErrorInfo | null {
    if (!(error instanceof Error) || error.name !== 'FreeggApiError') {
        return null;
    }
    const status = (error as { status?: unknown }).status;
    // 网站没有给出说明（只剩状态码，如网关超时 522）时交回空文案，让界面改用通用提示。
    const message = /^HTTP \d+$/.test(error.message) ? '' : error.message;
    return {
        status: typeof status === 'number' ? status : 0,
        message
    };
}

export function getPlatformState(
    state: MusicState | null,
    id: string
): MusicPlatformState | null {
    const platforms = state?.platforms;
    if (!platforms) {
        return null;
    }
    const platform = (
        platforms as Record<string, MusicPlatformState | undefined>
    )[id];
    return platform ?? null;
}
