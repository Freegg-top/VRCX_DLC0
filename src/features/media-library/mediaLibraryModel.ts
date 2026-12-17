/**
 * 「下载管理」的纯模型层。
 *
 * 页签、状态文案键、体积 / 速度 / 进度格式化、相对时间都放在这里，
 * 不带任何 IO 与 store 依赖，方便单测。
 */

import type {
    MediaDownloadJob,
    MediaDownloadStatus
} from '@/platform/tauri/bindings';

export const MEDIA_LIBRARY_TABS = ['history', 'downloads', 'settings'] as const;

export type MediaLibraryTab = (typeof MEDIA_LIBRARY_TABS)[number];

export function isMediaLibraryTab(value: unknown): value is MediaLibraryTab {
    return (
        typeof value === 'string' &&
        (MEDIA_LIBRARY_TABS as readonly string[]).includes(value)
    );
}

export const TAB_LABEL_KEYS: Record<MediaLibraryTab, string> = {
    history: 'view.media_library.tab_history',
    downloads: 'view.media_library.tab_downloads',
    settings: 'view.media_library.tab_settings'
};

const DOWNLOAD_STATUSES: readonly MediaDownloadStatus[] = [
    'queued',
    'downloading',
    'paused',
    'failed',
    'completed',
    'cancelled'
];

export function isDownloadStatus(value: unknown): value is MediaDownloadStatus {
    return (
        typeof value === 'string' &&
        (DOWNLOAD_STATUSES as readonly string[]).includes(value)
    );
}

export const STATUS_LABEL_KEYS: Record<MediaDownloadStatus, string> = {
    queued: 'view.media_library.status_queued',
    downloading: 'view.media_library.status_downloading',
    paused: 'view.media_library.status_paused',
    failed: 'view.media_library.status_failed',
    completed: 'view.media_library.status_completed',
    cancelled: 'view.media_library.status_cancelled'
};

/** 排队与下载中都算「进行中」：后端此时拒绝删记录，只能暂停或取消。 */
export function isActiveDownloadStatus(status: MediaDownloadStatus): boolean {
    return status === 'queued' || status === 'downloading';
}

export type DownloadActionFlags = {
    pause: boolean;
    resume: boolean;
    cancel: boolean;
    reveal: boolean;
    deleteFile: boolean;
    removeRecord: boolean;
};

/** 各状态下能点的操作；进行中的任务不给「删除文件 / 移除记录」，否则后端直接报错。 */
export function downloadActionFlags(
    status: MediaDownloadStatus
): DownloadActionFlags {
    const active = isActiveDownloadStatus(status);
    return {
        pause: active,
        resume: status === 'paused',
        cancel: active || status === 'paused',
        reveal: !active,
        deleteFile: !active,
        removeRecord: !active
    };
}

const PLATFORM_LABEL_KEYS: Record<string, string> = {
    bili: 'view.freegg_video.platform_bili',
    douyin: 'view.freegg_video.platform_douyin',
    douyu: 'view.freegg_video.platform_douyu',
    huya: 'view.freegg_video.platform_huya'
};

/** 平台徽标的文案键；历史里出现陌生平台时返回 null，界面直接显示原值。 */
export function platformLabelKey(platform: string): string | null {
    return PLATFORM_LABEL_KEYS[platform] ?? null;
}

const KIND_LABEL_KEYS: Record<string, string> = {
    video: 'view.media_library.kind_video',
    live: 'view.media_library.kind_live'
};

export function kindLabelKey(kind: string): string | null {
    return KIND_LABEL_KEYS[kind] ?? null;
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** 界面上「拿不到值」时的占位符，整个媒体库共用一个。 */
export const EMPTY_VALUE = '—';

/** 字节 → `12.3 MB`；拿不到数值时给一个占位。 */
export function formatBytes(bytes: number | null | undefined): string {
    if (bytes === null || bytes === undefined) {
        return EMPTY_VALUE;
    }
    const value = Number(bytes);
    if (!Number.isFinite(value) || value < 0) {
        return EMPTY_VALUE;
    }
    if (value < 1024) {
        return `${Math.round(value)} B`;
    }
    let scaled = value / 1024;
    let unit = 1;
    while (scaled >= 1024 && unit < BYTE_UNITS.length - 1) {
        scaled /= 1024;
        unit += 1;
    }
    // 三位数以上再留一位小数会把列撑宽，舍掉。
    return `${scaled.toFixed(scaled >= 100 ? 0 : 1)} ${BYTE_UNITS[unit]}`;
}

/** 每秒字节数 → `1.2 MB/s`；没有速度（未在下载）时给一个占位。 */
export function formatSpeed(bytesPerSecond: number | null | undefined): string {
    if (
        bytesPerSecond === null ||
        bytesPerSecond === undefined ||
        !Number.isFinite(Number(bytesPerSecond)) ||
        Number(bytesPerSecond) < 0
    ) {
        return EMPTY_VALUE;
    }
    return `${formatBytes(bytesPerSecond)}/s`;
}

/** 参与进度计算的最小字段集；单测与汇总都只依赖这三个值。 */
export type DownloadProgressInput = {
    receivedBytes: number;
    totalBytes: number | null | undefined;
    bytesPerSecond: number | null | undefined;
};

/**
 * 总大小是否可用。
 *
 * 分片流（chunked）没有 `Content-Length`，后端给的是 null 或 0；
 * 这两种都按「未知」处理，界面不给百分比，也不拿它算剩余时间。
 */
export function hasKnownTotal(
    job: Pick<DownloadProgressInput, 'totalBytes'>
): boolean {
    const total = job.totalBytes;
    return typeof total === 'number' && Number.isFinite(total) && total > 0;
}

/** 已收字节的安全值：NaN / 负数一律当 0。 */
function safeReceivedBytes(receivedBytes: number): number {
    const received = Number(receivedBytes);
    return Number.isFinite(received) && received > 0 ? received : 0;
}

/** 进度百分比（0–100）；服务端没给总大小（分片流）时返回 null，进度条只能空跑。 */
export function progressPercent(
    job: Pick<MediaDownloadJob, 'receivedBytes' | 'totalBytes'>
): number | null {
    if (!hasKnownTotal(job)) {
        return null;
    }
    return Math.min(
        100,
        (safeReceivedBytes(job.receivedBytes) / Number(job.totalBytes)) * 100
    );
}

/**
 * 进度百分比文案（`42%`）；总大小未知时返回 null。
 *
 * 收尾阶段不提前显示 `100%`：只有真的收完才给满格，
 * 免得用户以为已经下完、结果文件还没落盘。
 */
export function progressPercentText(
    job: Pick<MediaDownloadJob, 'receivedBytes' | 'totalBytes'>
): string | null {
    if (!hasKnownTotal(job)) {
        return null;
    }
    const total = Number(job.totalBytes);
    const received = safeReceivedBytes(job.receivedBytes);
    if (received >= total) {
        return '100%';
    }
    return `${Math.min(99, Math.floor((received / total) * 100))}%`;
}

/** 「已收 / 总量」；总大小未知（null / 0）时只给已收。 */
export function formatProgressText(
    job: Pick<MediaDownloadJob, 'receivedBytes' | 'totalBytes'>
): string {
    const received = formatBytes(job.receivedBytes);
    if (!hasKnownTotal(job)) {
        return received;
    }
    return `${received} / ${formatBytes(job.totalBytes)}`;
}

// ───────────────────────── 速度平滑 ─────────────────────────

/**
 * 速度采样窗口：后端限频 5 次/秒，5 个采样约等于最近一秒。
 * 再少压不住抖动，再多显示就会明显滞后。
 */
export const SPEED_SAMPLE_WINDOW = 5;

function isUsableSpeed(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * 把一条新的速度采样并进滚动窗口。
 *
 * 采样不可用（null / NaN / 负数）时直接清空窗口：宁可显示占位，
 * 也不要拿旧速度冒充当前速度。
 */
export function appendSpeedSample(
    previous: readonly number[],
    speed: number | null | undefined,
    windowSize: number = SPEED_SAMPLE_WINDOW
): number[] {
    if (!isUsableSpeed(speed)) {
        return [];
    }
    const size =
        Number.isFinite(windowSize) && windowSize > 0
            ? Math.floor(windowSize)
            : SPEED_SAMPLE_WINDOW;
    return [...previous, speed].slice(-size);
}

/** 窗口内采样的平均值；窗口为空时返回 null。 */
export function averageSpeed(samples: readonly number[]): number | null {
    const usable = samples.filter(isUsableSpeed);
    if (usable.length === 0) {
        return null;
    }
    return usable.reduce((total, value) => total + value, 0) / usable.length;
}

// ───────────────────────── 时长与剩余时间 ─────────────────────────

export const DURATION_KEYS = {
    seconds: 'view.media_library.duration_seconds',
    minutes: 'view.media_library.duration_minutes',
    hours: 'view.media_library.duration_hours'
} as const;

/** 一段时长：文案键 + 数值，单复数交给 `t()` 的 `count` 处理。 */
export type DurationPart = {
    key: string;
    count: number;
};

/** 视图层传进来的翻译函数；单测里可以塞一个假的。 */
export type TranslateFn = (
    key: string,
    options?: Record<string, unknown>
) => string;

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_HOUR = SECONDS_PER_MINUTE * MINUTES_PER_HOUR;

/**
 * 秒 → 最多两段时长片段（文案键 + 数值），单复数由视图层交给 `t()`。
 *
 * - 拿不到有效秒数（null / NaN / 负数）时返回 null；
 * - 不足 1 分钟只给秒，不足 1 小时给「分 + 秒」，再往上给「时 + 分」；
 * - 尾段为 0 时省掉，「1 分 0 秒」显示成「1 分」。
 */
export function formatDuration(
    seconds: number | null | undefined
): DurationPart[] | null {
    if (
        typeof seconds !== 'number' ||
        !Number.isFinite(seconds) ||
        seconds < 0
    ) {
        return null;
    }
    const total = Math.floor(seconds);
    if (total < SECONDS_PER_MINUTE) {
        return [{ key: DURATION_KEYS.seconds, count: total }];
    }
    if (total < SECONDS_PER_HOUR) {
        const minutes = Math.floor(total / SECONDS_PER_MINUTE);
        const rest = total % SECONDS_PER_MINUTE;
        return rest > 0
            ? [
                  { key: DURATION_KEYS.minutes, count: minutes },
                  { key: DURATION_KEYS.seconds, count: rest }
              ]
            : [{ key: DURATION_KEYS.minutes, count: minutes }];
    }
    const hours = Math.floor(total / SECONDS_PER_HOUR);
    const minutes = Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
    return minutes > 0
        ? [
              { key: DURATION_KEYS.hours, count: hours },
              { key: DURATION_KEYS.minutes, count: minutes }
          ]
        : [{ key: DURATION_KEYS.hours, count: hours }];
}

/** 片段 → 文案；片段之间用空格连接（「1 分 20 秒」/「1 min 20 s」）。 */
export function durationText(
    parts: readonly DurationPart[],
    t: TranslateFn
): string {
    return parts.map((part) => t(part.key, { count: part.count })).join(' ');
}

export const ETA_KEYS = {
    unknown: 'view.media_library.eta_unknown',
    lessThanSecond: 'view.media_library.eta_less_than_second',
    remaining: 'view.media_library.eta_remaining'
} as const;

/** 行内时间那一行的文案键：下载中 / 排队中 / 已结束。 */
export const TIME_LABEL_KEYS = {
    elapsed: 'view.media_library.elapsed',
    waiting: 'view.media_library.waiting',
    taken: 'view.media_library.time_taken'
} as const;

export type EtaLabel =
    | { key: typeof ETA_KEYS.unknown; parts?: undefined }
    | { key: typeof ETA_KEYS.lessThanSecond; parts?: undefined }
    | { key: typeof ETA_KEYS.remaining; parts: DurationPart[] };

/** 还没收完的字节数；总大小未知时返回 null，已收超量时夹到 0。 */
export function remainingBytes(
    job: Pick<DownloadProgressInput, 'receivedBytes' | 'totalBytes'>
): number | null {
    if (!hasKnownTotal(job)) {
        return null;
    }
    return Math.max(
        0,
        Number(job.totalBytes) - safeReceivedBytes(job.receivedBytes)
    );
}

/**
 * 剩余秒数 = 剩余字节 ÷ 速度。
 *
 * 总大小或速度不可用时返回 null，绝不给 `Infinity`：
 * 速度为 0（刚起步 / 卡住）时同样算不出来。
 */
export function remainingSeconds(job: DownloadProgressInput): number | null {
    const remaining = remainingBytes(job);
    if (remaining === null) {
        return null;
    }
    const speed = job.bytesPerSecond;
    if (!isUsableSpeed(speed) || speed <= 0) {
        return null;
    }
    return remaining / speed;
}

/** 秒 → 剩余时间文案档位；拿不到秒数时给「未知」。 */
export function etaFromSeconds(seconds: number | null): EtaLabel {
    if (seconds === null || !Number.isFinite(seconds)) {
        return { key: ETA_KEYS.unknown };
    }
    if (seconds < 1) {
        return { key: ETA_KEYS.lessThanSecond };
    }
    // 向上取整：还剩 1.2 秒时显示 2 秒，别在最后一秒来回跳 0 / 1。
    const parts = formatDuration(Math.ceil(seconds));
    return parts
        ? { key: ETA_KEYS.remaining, parts }
        : { key: ETA_KEYS.unknown };
}

/** 任务的剩余时间文案档位。 */
export function formatEta(job: DownloadProgressInput): EtaLabel {
    return etaFromSeconds(remainingSeconds(job));
}

/** ETA 档位 → 文案；`eta_remaining` 需要把时长片段先翻译好再塞进去。 */
export function etaText(eta: EtaLabel, t: TranslateFn): string {
    if (!eta.parts) {
        return t(eta.key);
    }
    return t(eta.key, { time: durationText(eta.parts, t) });
}

/**
 * 秒数 → 纯时长文案（不带「剩余」前缀），给汇总行这类自己带前缀的地方用。
 *
 * 拿不到秒数时给占位符；不足 1 秒给「不足 1 秒」。
 */
export function durationLabel(
    seconds: number | null | undefined,
    t: TranslateFn
): string {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
        return EMPTY_VALUE;
    }
    if (seconds < 1) {
        return t(ETA_KEYS.lessThanSecond);
    }
    const parts = formatDuration(Math.ceil(seconds));
    return parts ? durationText(parts, t) : EMPTY_VALUE;
}

/**
 * 两个时间戳之间的秒数。
 *
 * 任一时间戳无效时返回 null；结束早于开始（本机时钟比后端快）时夹到 0。
 */
export function secondsBetween(startMs: number, endMs: number): number | null {
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
        return null;
    }
    return Math.max(0, (endMs - startMs) / 1000);
}

/** 平均速度 = 已收字节 ÷ 用时；用时未知 / 为 0 / 一个字节都没收到时返回 null。 */
export function averageDownloadSpeed(
    receivedBytes: number,
    seconds: number | null | undefined
): number | null {
    if (
        typeof seconds !== 'number' ||
        !Number.isFinite(seconds) ||
        seconds <= 0
    ) {
        return null;
    }
    const received = safeReceivedBytes(receivedBytes);
    return received > 0 ? received / seconds : null;
}

// ───────────────────────── 汇总、筛选与排序 ─────────────────────────

export type DownloadsSummary = {
    /** 进行中（排队 + 下载中）的任务数。 */
    activeCount: number;
    /** 进行中任务的速度之和；一个已知速度都没有时为 null。 */
    totalSpeed: number | null;
    /** 进行中任务是否全部已知总大小；否则界面不显示「最长剩余」这一段。 */
    totalsKnown: boolean;
    /** 最慢收完的那个任务还要多久；总大小或速度未知时为 null。 */
    longestRemainingSeconds: number | null;
};

/**
 * 汇总行要用的三个数。
 *
 * 「最长剩余」只在所有进行中任务都已知总大小时才给：
 * 只要有一个任务连总量都不知道，这个数字就没有意义。
 */
export function summarizeActiveDownloads(
    active: readonly DownloadProgressInput[]
): DownloadsSummary {
    const speeds = active
        .map((job) => job.bytesPerSecond)
        .filter(isUsableSpeed);
    const totalSpeed =
        speeds.length > 0
            ? speeds.reduce((total, value) => total + value, 0)
            : null;

    const totalsKnown = active.length > 0 && active.every(hasKnownTotal);
    let longestRemainingSeconds: number | null = null;
    if (totalsKnown) {
        let longest = 0;
        let allKnown = true;
        for (const job of active) {
            const seconds = remainingSeconds(job);
            if (seconds === null) {
                allKnown = false;
                break;
            }
            longest = Math.max(longest, seconds);
        }
        longestRemainingSeconds = allKnown ? longest : null;
    }

    return {
        activeCount: active.length,
        totalSpeed,
        totalsKnown,
        longestRemainingSeconds
    };
}

export const DOWNLOAD_FILTERS = ['all', 'active', 'completed'] as const;

export type DownloadFilter = (typeof DOWNLOAD_FILTERS)[number];

export const DOWNLOAD_FILTER_LABEL_KEYS: Record<DownloadFilter, string> = {
    all: 'view.media_library.filter_all',
    active: 'view.media_library.filter_active',
    // 「已完成」与状态徽标同文，复用同一个键。
    completed: 'view.media_library.status_completed'
};

export function isDownloadFilter(value: unknown): value is DownloadFilter {
    return (
        typeof value === 'string' &&
        (DOWNLOAD_FILTERS as readonly string[]).includes(value)
    );
}

/** 任务是否已经结束（不会再变）：完成 / 失败 / 取消。 */
export function isTerminalDownloadStatus(status: MediaDownloadStatus): boolean {
    return (
        status === 'completed' || status === 'failed' || status === 'cancelled'
    );
}

/** 「进行中」与模型里的定义保持一致：排队 + 下载中。 */
export function matchesDownloadFilter(
    job: Pick<MediaDownloadJob, 'status'>,
    filter: DownloadFilter
): boolean {
    if (filter === 'active') {
        return isActiveDownloadStatus(job.status);
    }
    if (filter === 'completed') {
        return job.status === 'completed';
    }
    return true;
}

/** 展示顺序：下载中 → 排队 / 暂停 → 已完成 → 失败 / 取消；同档按创建时间倒序。 */
const DISPLAY_RANK: Record<MediaDownloadStatus, number> = {
    downloading: 0,
    queued: 1,
    paused: 1,
    completed: 2,
    failed: 3,
    cancelled: 3
};

export function sortDownloadsForDisplay(
    jobs: readonly MediaDownloadJob[]
): MediaDownloadJob[] {
    return [...jobs].sort((left, right) => {
        const rank = DISPLAY_RANK[left.status] - DISPLAY_RANK[right.status];
        if (rank !== 0) {
            return rank;
        }
        return right.createdAt - left.createdAt;
    });
}

export type RelativeTimePart = {
    key: string;
    /** 配合 `key` 的数值（分钟 / 小时 / 天）；「刚刚」这类不带数值。 */
    value?: number;
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * ISO 时间 → 相对时间。
 *
 * 返回文案键而不是成品文案：单位（分钟 / 小时 / 天）要跟着界面语言走，
 * 所以由视图层拿 `key` 去翻译。
 */
export function toRelativeTime(
    createdAt: string,
    now: number = Date.now()
): RelativeTimePart {
    const time = Date.parse(createdAt);
    if (!Number.isFinite(time)) {
        return { key: 'view.media_library.time_unknown' };
    }
    const elapsed = now - time;
    if (elapsed < MINUTE_MS) {
        // 时间戳比本机时钟快（时区或时钟偏差）时同样按「刚刚」处理。
        return { key: 'view.media_library.time_just_now' };
    }
    if (elapsed < HOUR_MS) {
        return {
            key: 'view.media_library.time_minutes_ago',
            value: Math.floor(elapsed / MINUTE_MS)
        };
    }
    if (elapsed < DAY_MS) {
        return {
            key: 'view.media_library.time_hours_ago',
            value: Math.floor(elapsed / HOUR_MS)
        };
    }
    return {
        key: 'view.media_library.time_days_ago',
        value: Math.floor(elapsed / DAY_MS)
    };
}

/** 按创建时间倒序（新的在前）。 */
export function sortJobsByCreatedAtDesc(
    jobs: readonly MediaDownloadJob[]
): MediaDownloadJob[] {
    return [...jobs].sort((left, right) => right.createdAt - left.createdAt);
}

/**
 * 找出某个地址对应的任务：先看进行中的，再看已完成的。
 * 结果卡片据此在重新打开页面后也能接上之前的下载。
 */
export function findJobByUrl(
    jobs: readonly MediaDownloadJob[],
    url: string
): MediaDownloadJob | null {
    if (!url) {
        return null;
    }
    const matches = jobs.filter((job) => job.url === url);
    return (
        matches.find((job) => isActiveDownloadStatus(job.status)) ??
        matches.find((job) => job.status === 'completed') ??
        null
    );
}
