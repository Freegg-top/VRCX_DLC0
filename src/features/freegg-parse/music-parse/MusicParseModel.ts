// 歌单/单曲解析的纯逻辑：类型、选项表、二维码状态映射与请求构造。
// 这里不碰任何运行时环境（网络、剪贴板、i18n），页面与 hook 只负责展示和取数。

export type MusicPlatformId = 'netease' | 'qq' | 'kuwo' | 'migu';
export type MusicKind = 'playlist' | 'song' | 'album';
export type MusicOutputMode = 'lite' | 'videolite' | 'lyric';
export type MusicQuality = 'standard' | 'higher' | 'exhigh' | 'lossless';
export type MusicOrder = 'list' | 'shuffle';

/** 绑定用的二维码状态；`loading` 只存在于界面，不来自服务器。 */
export type MusicQrStatus =
    | 'loading'
    | 'waiting'
    | 'scanned'
    | 'expired'
    | 'cancelled'
    | 'confirmed'
    | 'failed';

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

export type MusicTrack = {
    id: string;
    name: string;
    artist: string;
    /** 秒。 */
    duration: number;
    cover: string;
    copyrightId?: string;
};

export type MusicPlaylistInfo = {
    id: string;
    name: string;
    cover: string;
    songCount: number;
};

export type MusicParseResult = {
    platform: string;
    kind: MusicKind;
    playlist: MusicPlaylistInfo;
    /** 前 50 首预览。 */
    preview: MusicTrack[];
    /** 完整曲目；单曲解析时服务器不给。 */
    tracks?: MusicTrack[];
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

export const MUSIC_KIND_OPTIONS: readonly MusicOption<MusicKind>[] = [
    { value: 'playlist', labelKey: 'view.freegg_music.kind_playlist' },
    { value: 'song', labelKey: 'view.freegg_music.kind_song' },
    { value: 'album', labelKey: 'view.freegg_music.kind_album' }
];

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

export const MUSIC_QR_STATUS_LABEL_KEYS: Record<MusicQrStatus, string> = {
    loading: 'view.freegg_music.qr_loading',
    waiting: 'view.freegg_music.qr_waiting',
    scanned: 'view.freegg_music.qr_scanned',
    expired: 'view.freegg_music.qr_expired',
    cancelled: 'view.freegg_music.qr_cancelled',
    confirmed: 'view.freegg_music.qr_confirmed',
    failed: 'view.freegg_music.qr_failed'
};

/** 默认音质与网站保持一致（极高）。 */
export const DEFAULT_MUSIC_QUALITY: MusicQuality = 'exhigh';

/** 二维码轮询间隔，与网站一致。 */
export const MUSIC_QR_POLL_INTERVAL_MS = 2500;

const platformLabelKeys: Record<MusicPlatformId, string> = {
    netease: 'view.freegg_music.platform_netease',
    qq: 'view.freegg_music.platform_qq',
    kuwo: 'view.freegg_music.platform_kuwo',
    migu: 'view.freegg_music.platform_migu'
};

/** 需要绑定账号的平台；其余平台（酷我、咪咕）直接可用。 */
export type MusicBindablePlatformId = 'netease' | 'qq';

export const BINDABLE_PLATFORMS: readonly MusicBindablePlatformId[] = [
    'netease',
    'qq'
];

export function isBindablePlatform(id: string): id is MusicBindablePlatformId {
    return id === 'netease' || id === 'qq';
}

export function platformLabelKey(id: string): string | null {
    return platformLabelKeys[id as MusicPlatformId] ?? null;
}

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

/** 网易云扫码状态码：801 等待 / 802 已扫待确认 / 800 过期 / 803 成功 / -1 接口繁忙。 */
export function mapNeteaseQrCode(code: unknown): MusicQrStatus {
    switch (Number(code)) {
        case 801:
            return 'waiting';
        case 802:
            return 'scanned';
        case 800:
            return 'expired';
        case 803:
            return 'confirmed';
        default:
            return 'failed';
    }
}

/** QQ 音乐扫码状态：wait / scanned / expired / cancel / success，其余（no-qm、error）按失败处理。 */
export function mapQqQrCode(code: unknown): MusicQrStatus {
    switch (String(code)) {
        case 'wait':
            return 'waiting';
        case 'scanned':
            return 'scanned';
        case 'expired':
            return 'expired';
        case 'cancel':
            return 'cancelled';
        case 'success':
            return 'confirmed';
        default:
            return 'failed';
    }
}

export function mapQrCode(platform: string, code: unknown): MusicQrStatus {
    return platform === 'qq' ? mapQqQrCode(code) : mapNeteaseQrCode(code);
}

/** 状态需要用户手动换一张二维码。 */
export function isQrDeadEnd(status: MusicQrStatus): boolean {
    return (
        status === 'expired' || status === 'cancelled' || status === 'failed'
    );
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

export function buildQrNewPath(platform: string): string {
    return platform === 'qq'
        ? MUSIC_API_PATHS.qqQrNew
        : MUSIC_API_PATHS.neteaseQrNew;
}

export function buildQrCheckPath(platform: string, token: string): string {
    const query = encodeURIComponent(token);
    return platform === 'qq'
        ? `/api/music/qq/qr/check?sig=${query}`
        : `/api/music/qr/check?key=${query}`;
}

/** 歌单解析：平台由服务器从链接域名判断，这里只带原始输入和类型。 */
export function buildPlaylistPath(input: string, kind: MusicKind): string {
    return `/api/music/playlist?url=${encodeURIComponent(input)}&kind=${kind}`;
}

export function buildBindCookieBody(
    platform: string,
    cookie: string
): Record<string, string> {
    return platform === 'qq' ? { cookie } : { mode: 'cookie', cookie };
}

export function buildUnbindBody(
    platform: string
): Record<string, string> | undefined {
    return platform === 'qq' ? { platform: 'qq' } : undefined;
}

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

/** 401 说明网站登录态没了，要退回登录卡片。 */
export function isUnauthorizedError(error: unknown): boolean {
    return readApiError(error)?.status === 401;
}

export function parseJsonRecord(data: string): Record<string, unknown> | null {
    try {
        const json: unknown = JSON.parse(data);
        return json && typeof json === 'object'
            ? (json as Record<string, unknown>)
            : null;
    } catch {
        // 非 JSON 响应（例如网关的纯文本）：按没有数据处理。
        return null;
    }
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

/** 需要绑定的平台没绑时，这个来源不能选。 */
export function isSourceAvailable(
    state: MusicState | null,
    source: MusicSource
): boolean {
    if (!source.needsBinding) {
        return true;
    }
    return isPlatformBound(state, source.id);
}

export function isPlatformBound(state: MusicState | null, id: string): boolean {
    return getPlatformState(state, id)?.bound === true;
}

/** 网易云和 QQ 音乐都没绑时，页面要直接给出绑定卡片。 */
export function hasBoundPlatform(state: MusicState | null): boolean {
    return BINDABLE_PLATFORMS.some((id) => isPlatformBound(state, id));
}

export function pickSourceId(
    state: MusicState | null,
    preferred: string
): string {
    const sources = state?.sources ?? [];
    const current = sources.find((source) => source.id === preferred);
    if (current && isSourceAvailable(state, current)) {
        return current.id;
    }
    return (
        sources.find((source) => isSourceAvailable(state, source))?.id ??
        sources[0]?.id ??
        ''
    );
}

/** 换来源后类型可能不支持（例如 QQ 音乐没有单曲），回落到第一个可用类型。 */
export function resolveKind(
    source: MusicSource | null,
    kind: MusicKind
): MusicKind {
    if (!source) {
        return kind;
    }
    return source.kinds.includes(kind) ? kind : (source.kinds[0] ?? kind);
}

export function getTrackTotal(result: MusicParseResult): number {
    return result.tracks?.length ?? result.playlist.songCount ?? 0;
}

export function formatTrackDuration(seconds: number): string {
    const total = Number.isFinite(seconds)
        ? Math.max(0, Math.floor(seconds))
        : 0;
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    const padded = (value: number) => String(value).padStart(2, '0');
    return hours > 0
        ? `${hours}:${padded(minutes)}:${padded(rest)}`
        : `${minutes}:${padded(rest)}`;
}
