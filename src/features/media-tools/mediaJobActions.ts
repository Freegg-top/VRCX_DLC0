/**
 * 起处理任务的纯动作层：挑流、拼入参、识别错误。
 *
 * 这里不碰 React，界面通过 `useJobStarter` 调进来。
 * 后端文案（中文或英文）原样透出，只剥掉命令桥套上的那一层前缀。
 */

import { isRecord } from '@/shared/utils/record';

import type {
    BiliDash,
    BiliDashVideoTrack,
    MediaJob,
    MediaSong
} from './mediaToolsRepository';
import { getBiliDash, getBiliSession, startJob } from './mediaToolsRepository';

export const TOOL_MISSING_TOKEN = 'media:tool_missing';
export const WEBSITE_LOGIN_TOKEN = '请先登录';
export const BILI_LOGIN_REQUIRED_CODE = 'bili_login_required';
export const BILI_NO_STREAM_CODE = 'bili_no_stream';
export const TOOL_INSTALL_CANCELLED_CODE = 'media_tool_install_cancelled';
const BILI_NOT_LOGGED_IN_TOKEN = 'bili:not_logged_in';
const COMMAND_PREFIX = /^Tauri command failed:\s*[^:]+:\s*/;

/** B 站 CDN 的分流要带站内 Referer 才会给流。 */
export const BILI_REFERER = 'https://www.bilibili.com/';

const H264_CODEC_ID = 7;

export type MusicHlsMode = 'audio' | 'cover' | 'lyric';
export type MusicHlsQuality = 'standard' | 'higher' | 'exhigh' | 'lossless';

export type DashStreamPick = {
    videoUrl: string;
    audioUrl: string;
    height: number;
};

/** 带 `code` 的界面错误：界面按 code 决定怎么提示，不靠匹配文案。 */
function actionError(code: string, message: string): Error {
    const error = new Error(message);
    (error as Error & { code: string }).code = code;
    return error;
}

function errorCode(error: unknown): string | null {
    if (!isRecord(error) || typeof error.code !== 'string') {
        return null;
    }
    return error.code;
}

/**
 * 取出可以直接显示的错误文案。
 *
 * 命令桥会把错误包成 `Tauri command failed: <命令>: <后端文案>`，
 * 原始文案在结构化 payload（`error.cause`）里，优先取它。
 */
export function mediaErrorText(error: unknown): string {
    if (typeof error === 'string') {
        return error.trim();
    }
    if (error instanceof Error) {
        const cause = error.cause;
        if (
            isRecord(cause) &&
            typeof cause.message === 'string' &&
            cause.message.trim()
        ) {
            return cause.message.trim();
        }
        return error.message.trim().replace(COMMAND_PREFIX, '');
    }
    if (isRecord(error) && typeof error.message === 'string') {
        return error.message.trim().replace(COMMAND_PREFIX, '');
    }
    return '';
}

/** ffmpeg 还没装：任务不会被排队，界面要先弹安装对话框。 */
export function isToolMissingError(error: unknown): boolean {
    return mediaErrorText(error).includes(TOOL_MISSING_TOKEN);
}

/** 网站账号没登录（上传公开链接会用到）。 */
export function isWebsiteLoginRequired(error: unknown): boolean {
    return mediaErrorText(error).includes(WEBSITE_LOGIN_TOKEN);
}

export function isBiliLoginRequired(error: unknown): boolean {
    return errorCode(error) === BILI_LOGIN_REQUIRED_CODE;
}

/** B 站没给可用的音视频分流（多半是登录态或大会员权限不够）。 */
export function isBiliNoStreamError(error: unknown): boolean {
    return errorCode(error) === BILI_NO_STREAM_CODE;
}

/** 用户在安装对话框里点了取消：调用方静默收场，不弹错误。 */
export function isToolInstallCancelled(error: unknown): boolean {
    return errorCode(error) === TOOL_INSTALL_CANCELLED_CODE;
}

export function toolInstallCancelledError(): Error {
    return actionError(
        TOOL_INSTALL_CANCELLED_CODE,
        'media:tool_install_cancelled'
    );
}

function trackUrl(track: {
    baseUrl?: string | null;
    base_url?: string | null;
}): string {
    return (track.baseUrl || track.base_url || '').trim();
}

function trackHeight(track: BiliDashVideoTrack): number {
    const height = Number(track.height);
    return Number.isFinite(height) && height > 0 ? height : 0;
}

function trackBandwidth(track: { bandwidth?: number | null }): number {
    const bandwidth = Number(track.bandwidth);
    return Number.isFinite(bandwidth) && bandwidth > 0 ? bandwidth : 0;
}

/** 取「更好」的那一条；`isBetter(a, b)` 为真时 a 胜出，平手保留先到的。 */
function pickBetter<T>(
    items: readonly T[],
    isBetter: (left: T, right: T) => boolean
): T {
    return items.reduce((best, item) => (isBetter(item, best) ? item : best));
}

/**
 * 从 DASH 分流里挑一条视频轨与一条音频轨。
 *
 * 视频优先 H.264（HEVC 在部分播放器里放不出来），且不超过 `maxHeight`；
 * 上限之内一条都没有时退而求其次取最矮的一条，绝不因为超限就完全不能合并。
 * 音频取码率最高的一条。两条都缺时返回 null。
 */
export function pickDashStreams(
    dash: BiliDash,
    maxHeight = 1080
): DashStreamPick | null {
    const videos = (dash?.video ?? []).filter((track) => trackUrl(track));
    const audios = (dash?.audio ?? []).filter((track) => trackUrl(track));
    if (videos.length === 0 || audios.length === 0) {
        return null;
    }

    const withinCap = videos.filter((track) => trackHeight(track) <= maxHeight);
    const pool =
        withinCap.length > 0
            ? withinCap
            : [
                  pickBetter(
                      videos,
                      (left, right) => trackHeight(left) < trackHeight(right)
                  )
              ];
    const h264 = pool.filter(
        (track) => Number(track.codecid) === H264_CODEC_ID
    );
    const candidates = h264.length > 0 ? h264 : pool;

    // 先比高度，高度相同再比码率。
    const video = pickBetter(candidates, (left, right) => {
        const height = trackHeight(left) - trackHeight(right);
        if (height !== 0) {
            return height > 0;
        }
        return trackBandwidth(left) > trackBandwidth(right);
    });
    const audio = pickBetter(
        audios,
        (left, right) => trackBandwidth(left) > trackBandwidth(right)
    );
    return {
        videoUrl: trackUrl(video),
        audioUrl: trackUrl(audio),
        height: trackHeight(video)
    };
}

/**
 * B 站音视频合并：取分流、合并成一个 mp4。未登录时抛 `bili_login_required`。
 *
 * `quality` 指定清晰度档位（对应 `dash.video[].id`）：只有该档有分流时才起任务，
 * 没有就抛 `bili_no_stream`，绝不悄悄换成别的档位。不传则按默认规则挑最高的一档。
 */
export async function startBiliMerge(input: {
    bvid: string;
    cid: number;
    title: string;
    quality?: number | null;
}): Promise<MediaJob> {
    const session = await getBiliSession();
    if (!session?.loggedIn) {
        throw actionError(BILI_LOGIN_REQUIRED_CODE, BILI_NOT_LOGGED_IN_TOKEN);
    }

    let dash: BiliDash;
    try {
        dash = await getBiliDash(input.bvid, input.cid);
    } catch (error) {
        // 读会话之后登录态才失效：同样按「去登录」处理。
        if (mediaErrorText(error).includes(BILI_NOT_LOGGED_IN_TOKEN)) {
            throw actionError(
                BILI_LOGIN_REQUIRED_CODE,
                BILI_NOT_LOGGED_IN_TOKEN
            );
        }
        throw error;
    }

    const quality = input.quality ?? null;
    const picked =
        quality === null
            ? pickDashStreams(dash)
            : pickDashStreams({
                  video: (dash.video ?? []).filter(
                      (track) => Number(track.id) === quality
                  ),
                  audio: dash.audio
              });
    if (!picked) {
        throw actionError(
            BILI_NO_STREAM_CODE,
            'bili:no_stream: 没有可用的音视频流'
        );
    }
    return startJob({
        kind: 'merge_dash',
        videoUrl: picked.videoUrl,
        audioUrl: picked.audioUrl,
        referer: BILI_REFERER,
        fileName: `${input.title || 'video'}.mp4`
    });
}

/** 把 B 站弹幕烧进已有的本地 mp4。 */
export function startDanmakuBurn(input: {
    inputPath: string;
    cid: number;
    title: string;
}): Promise<MediaJob> {
    return startJob({
        kind: 'danmaku_burn',
        inputPath: input.inputPath,
        cid: input.cid,
        fileName: `${input.title || 'video'}.弹幕.mp4`
    });
}

export function startTranscode(input: {
    inputPath: string;
    fileName: string;
}): Promise<MediaJob> {
    return startJob({
        kind: 'transcode',
        inputPath: input.inputPath,
        fileName: input.fileName
    });
}

/** 上传 mp4 换 3 小时有效的公开链接；需要已登录网站账号。 */
export function startUpload(input: { path: string }): Promise<MediaJob> {
    return startJob({ kind: 'upload_public', path: input.path });
}

/**
 * 把烧录好的歌单目录发布成 3 小时有效的公开 m3u8 链接；需要已登录网站账号。
 *
 * `inputPath` 是 `music_hls` 任务的产出目录，`outputName` 沿用任务名。
 * 这个任务不碰 ffmpeg，调用方要跳过组件守卫。
 */
export function startUploadPlaylist(input: {
    inputPath: string;
    outputName: string;
}): Promise<MediaJob> {
    return startJob({
        kind: 'upload_playlist',
        inputPath: input.inputPath,
        outputName: input.outputName
    });
}

/** 录制直播到本机 mp4；用户点「取消」（停止）之后任务才收尾并给出文件。 */
export function startRecordLive(input: {
    videoUrl: string;
    fileName: string;
    referer?: string | null;
}): Promise<MediaJob> {
    return startJob({
        kind: 'record_live',
        videoUrl: input.videoUrl,
        referer: input.referer ?? null,
        fileName: input.fileName
    });
}

export function startMusicHls(input: {
    outputName: string;
    mode: MusicHlsMode;
    quality: MusicHlsQuality;
    songs: MediaSong[];
}): Promise<MediaJob> {
    return startJob({
        kind: 'music_hls',
        outputName: input.outputName,
        mode: input.mode,
        quality: input.quality,
        songs: input.songs
    });
}
