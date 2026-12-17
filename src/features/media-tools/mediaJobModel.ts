/**
 * 处理任务的纯模型层。
 *
 * 类型 / 阶段文案键、进行中判断、进度与过期时间格式化、文件名清洗都放在这里，
 * 不带 IO 与 store 依赖，方便单测。
 */

import type { MediaJob } from './mediaToolsRepository';

export const MEDIA_JOB_KINDS = [
    'merge_dash',
    'transcode',
    'danmaku_burn',
    'music_hls',
    'upload_public',
    'upload_playlist',
    'record_live'
] as const;

export const MEDIA_JOB_STAGES = [
    'queued',
    'starting',
    'recording',
    'downloading',
    'merging',
    'transcoding',
    'fetching_danmaku',
    'preparing',
    'burning',
    'encoding',
    'signing',
    'uploading',
    'completing',
    'completed',
    'failed',
    'cancelled'
] as const;

const KIND_LABEL_KEYS: Record<string, string> = {
    merge_dash: 'view.media_tools.kind_merge_dash',
    transcode: 'view.media_tools.kind_transcode',
    danmaku_burn: 'view.media_tools.kind_danmaku_burn',
    music_hls: 'view.media_tools.kind_music_hls',
    upload_public: 'view.media_tools.kind_upload_public',
    upload_playlist: 'view.media_tools.kind_upload_playlist',
    record_live: 'view.media_tools.kind_record_live'
};

const STAGE_LABEL_KEYS: Record<string, string> = {
    queued: 'view.media_tools.stage_queued',
    starting: 'view.media_tools.stage_starting',
    recording: 'view.media_tools.stage_recording',
    downloading: 'view.media_tools.stage_downloading',
    merging: 'view.media_tools.stage_merging',
    transcoding: 'view.media_tools.stage_transcoding',
    fetching_danmaku: 'view.media_tools.stage_fetching_danmaku',
    preparing: 'view.media_tools.stage_preparing',
    burning: 'view.media_tools.stage_burning',
    encoding: 'view.media_tools.stage_encoding',
    signing: 'view.media_tools.stage_signing',
    uploading: 'view.media_tools.stage_uploading',
    completing: 'view.media_tools.stage_completing',
    completed: 'view.media_tools.stage_completed',
    failed: 'view.media_tools.stage_failed',
    cancelled: 'view.media_tools.stage_cancelled'
};

/** 任务类型的文案键；后端加了新类型时返回 null，界面直接显示原值。 */
export function jobKindLabelKey(kind: string): string | null {
    return KIND_LABEL_KEYS[kind] ?? null;
}

/** 阶段的文案键；同上，陌生阶段原样显示。 */
export function jobStageLabelKey(stage: string): string | null {
    return STAGE_LABEL_KEYS[stage] ?? null;
}

/** 排队与执行中都算「进行中」：只有这时能取消。 */
export function isActiveJobStatus(status: string): boolean {
    return status === 'queued' || status === 'running';
}

/** 产出是公开链接的任务：`message` 里是过期时间（或为空），不给本机链接那套操作。 */
export function isPublicLinkJobKind(kind: string): boolean {
    return kind === 'upload_public' || kind === 'upload_playlist';
}

/**
 * 0..1 的进度 → 0..100；后端没给进度时返回 null，进度条只能空跑。
 *
 * 录制直播没有进度可言（`progress` 恒为 null），界面改显示 `message` 里的时长与体积。
 */
export function jobProgressPercent(
    job: Pick<MediaJob, 'progress'>
): number | null {
    const value = job.progress;
    if (value === null || value === undefined) {
        return null;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
        return null;
    }
    return Math.min(100, Math.max(0, parsed * 100));
}

export function isMp4Path(path: string | null | undefined): boolean {
    return (
        typeof path === 'string' && path.trim().toLowerCase().endsWith('.mp4')
    );
}

/** ISO 时间 → 本机时区的可读时间；解析不了返回 null，界面不显示有效期。 */
export function formatExpiryTime(
    iso: string | null | undefined,
    locale?: string
): string | null {
    if (!iso) {
        return null;
    }
    const time = Date.parse(iso);
    if (!Number.isFinite(time)) {
        return null;
    }
    return new Date(time).toLocaleString(locale || undefined);
}

/** 「转成通用格式」的输出名：去掉原扩展名，换成 `.通用格式.mp4`。 */
export function transcodeFileName(fileName: string): string {
    const name = fileName.trim() || 'video';
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    return `${stem}.通用格式.mp4`;
}

/** 文件名里不能出现的字符：Windows 保留字符与控制字符。 */
// oxlint-disable-next-line no-control-regex -- 文件名里的控制字符就是要匹配出来去掉的
const UNSAFE_FILE_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001F]/g;

/** 去掉保留字符与控制字符，首尾空白也去掉；结果为空时由调用方给兜底名。 */
export function sanitizeFileName(name: string): string {
    return name.replace(UNSAFE_FILE_NAME_CHARS, '').trim();
}
